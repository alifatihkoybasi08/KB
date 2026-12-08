// Canlı yayının kaynağı. Yayının nerede yapıldığı (bugün YouTube) yalnız bu dosyada tanımlıdır; başka bir
// hizmete geçilecekse değişecek tek yer burasıdır:
//   * panelde yayın bağlantısının alanı (ad, açıklama) ve bağlantıdan kimlik çıkarma,
//   * izleme ve sayfaya gömme adresleri, sayfanın İçerik Güvenliği Politikası (çerçeve izni) ihtiyacı,
//   * yayının canlı olup olmadığının ve bittiğinin kaynağa sorulması.
// Veritabanında yalnız kaynaktaki kimlik durur (live_streams.source_id).
import type { AppConfig } from "../config.ts";
import type { CspNeeds } from "../types.ts";
import { parseYouTubeId, watchUrl as youtubeWatchUrl } from "./youtube.ts";

/** Kaynağın bildirdiği durum: henüz başlamadı, canlı, bitti ya da bilinmiyor (yanıt yok, canlı yayın değil). */
export type SourceState = "upcoming" | "live" | "ended" | "unknown";

export interface SourceStatus {
  state: SourceState;
  /** Gerçek başlangıç ve bitiş (ISO 8601, UTC); kaynak bildirmediyse null. */
  startedAt: string | null;
  endedAt: string | null;
}

export interface LiveSource {
  /** Panelde gösterilen ad. */
  name: string;
  inputLabel: string;
  inputHint: string;
  inputPlaceholder: string;
  /** Yapıştırılan bağlantıdan kaynaktaki kimliği çıkarır; tanınmazsa null. */
  parse(input: string): string | null;
  /** Panelde düzenleme formunda gösterilen bağlantı. */
  inputValue(id: string): string;
  /** Kaynağın kendi sitesinde izleme adresi (betik çalışmazsa bağlantı buraya gider). */
  watchUrl(id: string): string;
  /** Sayfaya gömülen oynatıcının adresi. Oynatıcı yalnız ziyaretçi oynat düğmesine basınca yüklenir. */
  embedUrl(id: string): string;
  /** Oynatıcının bulunduğu sayfanın İçerik Güvenliği Politikası ihtiyacı. */
  csp: CspNeeds;
  /** Tek istekte durumu sorulabilecek en çok yayın. */
  batchSize: number;
  /** Durum sorulabilir mi (anahtar tanımlı mı). Sorulamıyorsa yayın panelden bitirilir ya da 12 saatte biter. */
  canCheck(config: AppConfig): boolean;
  /** Yayınların durumunu tek istekte sorar. Yanıtta olmayan kimlik "bilinmiyor" sayılır. */
  fetchStatuses(ids: string[], config: AppConfig, fetcher: typeof fetch): Promise<Map<string, SourceStatus>>;
}

// ---------------------------------------------------------------------------------------------------
// YouTube

interface YouTubeLiveItem {
  id?: string;
  snippet?: { liveBroadcastContent?: string };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string };
}

function isoOrNull(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** YouTube videos.list yanıtındaki bir videonun canlı yayın durumu. */
export function youtubeLiveStatus(item: YouTubeLiveItem): SourceStatus {
  const details = item.liveStreamingDetails ?? {};
  const content = item.snippet?.liveBroadcastContent;
  const startedAt = isoOrNull(details.actualStartTime);
  const endedAt = isoOrNull(details.actualEndTime);
  if (endedAt) return { state: "ended", startedAt, endedAt };
  if (content === "live" || startedAt) return { state: "live", startedAt, endedAt: null };
  if (content === "upcoming") return { state: "upcoming", startedAt: null, endedAt: null };
  return { state: "unknown", startedAt: null, endedAt: null };
}

const YOUTUBE_EMBED = "https://www.youtube-nocookie.com/embed/";
/** videos.list bir istekte en çok 50 kimlik alır; her istek günlük kotadan 1 birim harcar. */
const YOUTUBE_BATCH = 50;

export const YOUTUBE_LIVE: LiveSource = {
  name: "YouTube",
  inputLabel: "YouTube bağlantısı",
  inputHint:
    "YouTube Studio'da yayını “Liste dışı” olarak planlayın ve yayının bağlantısını yapıştırın. Örnek: https://www.youtube.com/live/xl0uTwwuTc4 ya da https://youtu.be/xl0uTwwuTc4",
  inputPlaceholder: "https://www.youtube.com/live/...",
  parse: parseYouTubeId,
  inputValue: (id) => `https://www.youtube.com/live/${id}`,
  watchUrl: (id) => youtubeWatchUrl(id),
  embedUrl: (id) =>
    `${YOUTUBE_EMBED}${id}?${new URLSearchParams({ autoplay: "1", rel: "0", modestbranding: "1", playsinline: "1" })}`,
  csp: { youtube: true },
  batchSize: YOUTUBE_BATCH,
  canCheck: (config) => config.youtubeApiKey !== "",
  async fetchStatuses(ids, config, fetcher) {
    const statuses = new Map<string, SourceStatus>();
    if (ids.length === 0) return statuses;
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet,liveStreamingDetails");
    url.searchParams.set("id", ids.slice(0, YOUTUBE_BATCH).join(","));
    url.searchParams.set("fields", "items(id,snippet/liveBroadcastContent,liveStreamingDetails)");
    url.searchParams.set("key", config.youtubeApiKey);
    const response = await fetcher(url.toString(), { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`YouTube API ${response.status}`);
    const body = (await response.json()) as { items?: YouTubeLiveItem[] };
    for (const item of body.items ?? []) {
      if (typeof item.id === "string") statuses.set(item.id, youtubeLiveStatus(item));
    }
    return statuses;
  },
};

/** Sitenin kullandığı yayın kaynağı. */
export const LIVE_SOURCE: LiveSource = YOUTUBE_LIVE;
