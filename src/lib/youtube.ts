// YouTube yardımcıları: bağlantıdan video kimliği çıkarma ve oynatma listelerinin günlük eşitlemesi.
// Eşitleme YouTube Data API v3 ile yapılır (YOUTUBE_API_KEY gizli değeri gerekir; günlük ücretsiz kota
// 10.000 birim, bir eşitleme birkaç birim harcar). Öğretmenin panelde değiştirdiği başlık ve açıklamalar
// eşitlemede ezilmez; yalnız yeni videolar eklenir ve süre/özgün başlık bilgisi güncellenir.
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { slugify } from "../shared/text.ts";
import { auditStatement } from "./audit.ts";
import { nowIso } from "./db.ts";
import { ImageError, sanitizeImage } from "./images.ts";
import { putPublicImage } from "./media.ts";

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function parseYouTubeId(input: string): string | null {
  const value = input.trim();
  if (ID_RE.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let candidate: string | null = null;
  if (host === "youtu.be") candidate = url.pathname.slice(1).split("/")[0] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    if (url.pathname === "/watch") candidate = url.searchParams.get("v");
    else {
      const match = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname);
      candidate = match?.[1] ?? null;
    }
  }
  return candidate && ID_RE.test(candidate) ? candidate : null;
}

/** Bağlantıdaki başlangıç zamanı (t=90, t=1m30s, start=90) -> saniye. */
export function parseYouTubeStart(input: string): number | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const raw = url.searchParams.get("t") ?? url.searchParams.get("start");
  if (!raw) return null;
  if (/^\d+s?$/.test(raw)) return Number.parseInt(raw, 10);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!match || raw === "") return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

export function watchUrl(youtubeId: string, startSeconds?: number | null): string {
  return `https://www.youtube.com/watch?v=${youtubeId}${startSeconds ? `&t=${startSeconds}s` : ""}`;
}

export function embedUrl(youtubeId: string, startSeconds?: number | null): string {
  const params = new URLSearchParams({ autoplay: "1", rel: "0", modestbranding: "1" });
  if (startSeconds) params.set("start", String(startSeconds));
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?${params.toString()}`;
}

/** YouTube kapak görselini indirip MEDIA'ya yazar. İndirilemezse null (sayfa yedek kapak gösterir). */
export async function storeThumbnail(
  bucket: R2Bucket,
  youtubeId: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  if (!ID_RE.test(youtubeId)) return null;
  try {
    const response = await fetcher(`https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const image = sanitizeImage(bytes);
    return await putPublicImage(bucket, "videolar", image);
  } catch (error) {
    if (!(error instanceof ImageError)) console.error(JSON.stringify({ msg: "thumbnail_failed", youtubeId }));
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------
// Oynatma listesi eşitlemesi

interface PlaylistItemsResponse {
  nextPageToken?: string;
  items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string }; snippet?: { position?: number } }[];
}

interface VideosResponse {
  items?: {
    id: string;
    snippet?: { title?: string; publishedAt?: string };
    contentDetails?: { duration?: string };
    status?: { privacyStatus?: string; embeddable?: boolean };
  }[];
}

function parseIsoDuration(value: string | undefined): number | null {
  const match = value ? /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value) : null;
  if (!match) return null;
  return (
    Number(match[1] ?? 0) * 86400 + Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0)
  );
}

async function getJson<T>(url: string, fetcher: typeof fetch): Promise<T> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`YouTube API ${response.status}`);
  return (await response.json()) as T;
}

export interface SyncSummary {
  playlists: number;
  added: number;
  updated: number;
  /** Eşitleme hiç yapılmadıysa nedeni. */
  skipped: string;
  /** Sınıra ulaşıldığı için bazı yeni videolar bir sonraki eşitlemeye kaldı. */
  partial: boolean;
}

// Workers ücretsiz planında tek bir çağrı (istek ya da zamanlanmış görev) en çok 50 dış istek yapabilir ve
// en çok 50 veritabanı sorgusu çalıştırabilir (toplu işlem tek sorgu sayılır). Eşitleme bu yüzden:
//   * YouTube API'si ve kapak indirme için en çok EXTERNAL_FETCH_BUDGET istek yapar,
//   * bir çalışmada en çok MAX_NEW_VIDEOS_PER_RUN yeni video ekler (kalanlar sonraki çalışmada eklenir),
//   * her 50 videoluk sayfa için yalnız iki sorgu çalıştırır (mevcutları okuma + tek toplu yazma) ve en çok
//     QUERY_BUDGET sorguda durur; gece aynı çağrıda çalışan temizlik görevine de pay kalır.
const EXTERNAL_FETCH_BUDGET = 40;
const QUERY_BUDGET = 30;
const MAX_NEW_VIDEOS_PER_RUN = 20;

export async function syncYouTube(
  env: Bindings,
  config: AppConfig,
  actor: string,
  fetcher: typeof fetch = fetch,
): Promise<SyncSummary> {
  const summary: SyncSummary = { playlists: 0, added: 0, updated: 0, skipped: "", partial: false };
  if (!config.youtubeApiKey) {
    summary.skipped = "YOUTUBE_API_KEY tanımlı değil.";
    return summary;
  }
  const api = "https://www.googleapis.com/youtube/v3";
  const key = encodeURIComponent(config.youtubeApiKey);
  let fetches = 0;
  let queries = 2; // oynatma listelerini okuma ve sondaki işlem kaydı
  const get = <T>(url: string): Promise<T> => {
    fetches++;
    return getJson<T>(url, fetcher);
  };
  const series = await env.DB.prepare(
    "SELECT id, youtube_playlist_id FROM video_series WHERE youtube_playlist_id IS NOT NULL AND is_active = 1 ORDER BY id",
  ).all<{ id: number; youtube_playlist_id: string }>();

  playlists: for (const item of series.results) {
    const entries: { videoId: string; position: number }[] = [];
    let pageToken = "";
    for (let page = 0; page < 10; page++) {
      if (fetches >= EXTERNAL_FETCH_BUDGET) {
        summary.partial = true;
        break playlists;
      }
      const url = `${api}/playlistItems?part=contentDetails,snippet&maxResults=50&playlistId=${encodeURIComponent(item.youtube_playlist_id)}&key=${key}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
      const data = await get<PlaylistItemsResponse>(url);
      for (const entry of data.items ?? []) {
        const videoId = entry.contentDetails?.videoId;
        if (videoId && ID_RE.test(videoId))
          entries.push({ videoId, position: (entry.snippet?.position ?? entries.length) + 1 });
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    summary.playlists++;

    for (let i = 0; i < entries.length; i += 50) {
      if (fetches >= EXTERNAL_FETCH_BUDGET || queries + 2 > QUERY_BUDGET) {
        summary.partial = true;
        break playlists;
      }
      const batch = entries.slice(i, i + 50);
      const details = await get<VideosResponse>(
        `${api}/videos?part=snippet,contentDetails,status&id=${batch.map((entry) => entry.videoId).join(",")}&key=${key}`,
      );
      const videos = (details.items ?? []).filter(
        (video) => ID_RE.test(video.id) && video.status?.privacyStatus === "public",
      );
      if (videos.length === 0) continue;
      queries += 2;
      const existing = await env.DB.prepare(
        `SELECT id, youtube_id FROM videos WHERE youtube_id IN (${videos.map(() => "?").join(", ")})`,
      )
        .bind(...videos.map((video) => video.id))
        .all<{ id: number; youtube_id: string }>();
      const existingIds = new Map(existing.results.map((row) => [row.youtube_id, row.id]));

      const statements: D1PreparedStatement[] = [];
      const kinds: ("added" | "updated")[] = [];
      const now = nowIso();
      for (const video of videos) {
        const position = batch.find((entry) => entry.videoId === video.id)?.position ?? null;
        const title = (video.snippet?.title ?? video.id).slice(0, 200);
        const duration = parseIsoDuration(video.contentDetails?.duration);
        const publishedAt = video.snippet?.publishedAt ?? null;
        const id = existingIds.get(video.id);
        if (id !== undefined) {
          // Öğretmenin değiştirdiği başlık ve açıklama korunur; yalnız YouTube'daki özgün bilgiler güncellenir.
          statements.push(
            env.DB.prepare(
              `UPDATE videos SET youtube_title = ?, duration_seconds = ?, published_at = COALESCE(published_at, ?),
                      series_position = COALESCE(series_position, ?), updated_at = ?
                WHERE id = ? AND (youtube_title <> ? OR duration_seconds IS NOT ?)`,
            ).bind(title, duration, publishedAt, position, now, id, title, duration),
          );
          kinds.push("updated");
          continue;
        }
        if (summary.added + kinds.filter((kind) => kind === "added").length >= MAX_NEW_VIDEOS_PER_RUN) {
          summary.partial = true;
          continue;
        }
        if (fetches >= EXTERNAL_FETCH_BUDGET) {
          summary.partial = true;
          continue;
        }
        // Kapak veritabanından önce yazılır: kayıt hiçbir an olmayan bir dosyayı göstermez. Toplu yazma
        // başarısız olursa kapak sahipsiz kalır; içerik özetli adı sayesinde sonraki denemede yeniden kullanılır.
        fetches++;
        const thumbnailKey = await storeThumbnail(env.MEDIA, video.id, fetcher);
        const slugBase = slugify(title, 80) || video.id.toLowerCase();
        statements.push(
          env.DB.prepare(
            `INSERT INTO videos (youtube_id, slug, title, youtube_title, series_id, series_position, duration_seconds,
                                 published_at, thumbnail_key, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)
             ON CONFLICT (youtube_id) DO NOTHING`,
          ).bind(
            video.id,
            `${slugBase}-${video.id.toLowerCase().replace(/[^a-z0-9]/g, "")}`.slice(0, 100),
            title,
            title,
            item.id,
            position,
            duration,
            publishedAt,
            thumbnailKey,
            now,
            now,
          ),
        );
        kinds.push("added");
      }
      if (statements.length === 0) continue;
      const results = await env.DB.batch(statements);
      results.forEach((result, index) => {
        summary[kinds[index] ?? "updated"] += result.meta.changes > 0 ? 1 : 0;
      });
    }
  }
  await auditStatement(env.DB, actor, "youtube.sync", "videos", "", { ...summary }).run();
  return summary;
}
