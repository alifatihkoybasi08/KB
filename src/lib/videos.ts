// Cevap videoları (Soru-Cevap, 5. aşama): depodaki anahtarlar, depo kullanımı, imzalı adresler, sunma (Range) ve
// yarıda kalan yüklemelerin temizliği. Videolar ve kapakları UPLOADS kovasında (kapalı) durur; Worker sunar.
//
// Depo (R2) ile veritabanı arasındaki kurallar src/lib/storage.ts'dekilerle aynıdır, bir farkla: yükleme süren
// videonun satırı (status = 'uploading') dosyalarının "kullanılmazsa silinecek" işaretidir. Satır, depoya bir şey
// yazılmadan önce eklenir. Yükleme tamamlanmazsa ya da tamamlanıp veritabanına yazılamazsa bakım görevi
// (cleanupStaleVideoUploads) çok parçalı yüklemeyi iptal eder, dosyaları siler ve satırı kaldırır.
import type { Context } from "hono";
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { parseByteRange, STORAGE_LIMIT_BYTES, type StorageUsage, type VideoStatus } from "../shared/video.ts";
import type { AppEnv } from "../types.ts";
import { hmacBase64Url, randomBytes, timingSafeEqual, toHex } from "./crypto.ts";
import { nowIso } from "./db.ts";
import { HttpError } from "./http.ts";
import { discardVideoFilesStatements, purge, returnedObjects } from "./storage.ts";

export const VIDEO_PREFIX = "videolar/";

export interface AnswerVideoRow {
  id: number;
  question_id: number;
  status: VideoStatus;
  video_key: string;
  poster_key: string | null;
  upload_id: string | null;
  byte_size: number;
  duration_ms: number;
  width: number;
  height: number;
  file_name: string;
  created_at: string;
  ready_at: string | null;
}

/** Sorunun hazır videosu (en çok bir tane). */
export function loadQuestionVideo(db: D1Database, questionId: number): Promise<AnswerVideoRow | null> {
  return db
    .prepare("SELECT * FROM answer_videos WHERE question_id = ? AND status = 'ready'")
    .bind(questionId)
    .first<AnswerVideoRow>();
}

/** Yükleme bu kadar süredir bitmediyse yarıda kalmış sayılır. 160 MB'lık video için çok yavaş bir bağlantıya da yeter. */
export const STALE_UPLOAD_MS = 6 * 60 * 60 * 1000;

/** Yeni video ve kapak anahtarları: rastgele ve tek kullanımlık (src/services/answers.ts'teki fotoğraflar gibi). */
export function newVideoKeys(nowMs = Date.now()): { video: string; poster: string } {
  const month = nowIso(nowMs).slice(0, 7).replace("-", "/");
  return {
    video: `${VIDEO_PREFIX}${month}/${toHex(randomBytes(16))}.mp4`,
    poster: `${VIDEO_PREFIX}${month}/${toHex(randomBytes(16))}.jpg`,
  };
}

/** Kovadaki dosyaların toplam boyutu ve bunların `prefix` ile başlayanlarınınki. */
async function bucketBytes(bucket: R2Bucket, prefix: string): Promise<{ total: number; prefixed: number }> {
  let total = 0;
  let prefixed = 0;
  let cursor: string | undefined;
  // Sayfa başına 1000 dosya; sitenin ölçeğinde birkaç sayfa. Sınır, beklenmedik bir döngüye karşı.
  for (let page = 0; page < 200; page += 1) {
    const listing = await bucket.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const object of listing.objects) {
      total += object.size;
      if (object.key.startsWith(prefix)) prefixed += object.size;
    }
    if (!listing.truncated) break;
    cursor = listing.cursor;
  }
  return { total, prefixed };
}

/**
 * Deponun kullanımı: iki kovadaki bütün dosyalar (ücretsiz alan hesabın bütün kovalarını kapsar) ve süren
 * yüklemelerin ayırdığı alan. Süren yüklemenin parçaları dosya listesinde görünmez; bildirilen boyutu sayılır.
 */
export async function storageUsage(env: Bindings): Promise<StorageUsage> {
  const [uploads, media, uploading] = await Promise.all([
    bucketBytes(env.UPLOADS, VIDEO_PREFIX),
    bucketBytes(env.MEDIA, VIDEO_PREFIX),
    env.DB.prepare("SELECT COALESCE(SUM(byte_size), 0) AS bytes FROM answer_videos WHERE status = 'uploading'").first<{
      bytes: number;
    }>(),
  ]);
  const uploadingBytes = uploading?.bytes ?? 0;
  return {
    usedBytes: uploads.total + media.total + uploadingBytes,
    videoBytes: uploads.prefixed,
    uploadingBytes,
    limitBytes: STORAGE_LIMIT_BYTES,
  };
}

// ---------------------------------------------------------------------------------------------------
// İmzalı adresler: yayında olmayan sorunun videosu (takip sayfası, panel).

export type VideoFile = "video" | "poster";

/** Video oynarken tarayıcı parça parça ister; adres izleme boyunca geçerli kalmalı. */
const SIGNED_VIDEO_SECONDS = 6 * 60 * 60;

export function answerVideoPath(id: number, file: VideoFile): string {
  return file === "video" ? `/video/${id}` : `/video/${id}/kapak`;
}

export async function signedVideoUrl(
  config: AppConfig,
  id: number,
  file: VideoFile,
  nowMs = Date.now(),
): Promise<string> {
  const expires = Math.floor(nowMs / 1000) + SIGNED_VIDEO_SECONDS;
  const signature = await hmacBase64Url(config.hashSecret, "video", `${id}.${expires}`);
  return `${answerVideoPath(id, file)}?e=${expires}&s=${signature}`;
}

export async function verifyVideoSignature(
  config: AppConfig,
  id: number,
  expires: string | undefined,
  signature: string | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!expires || !signature || !/^\d{10}$/.test(expires) || signature.length > 64) return false;
  if (Number(expires) < Math.floor(nowMs / 1000)) return false;
  const expected = await hmacBase64Url(config.hashSecret, "video", `${id}.${expires}`);
  return timingSafeEqual(expected, signature);
}

// ---------------------------------------------------------------------------------------------------
// Sunma

export interface ServableVideo {
  id: number;
  video_key: string;
  poster_key: string | null;
  byte_size: number;
  question_status: string;
}

export function findServableVideo(db: D1Database, id: number): Promise<ServableVideo | null> {
  return db
    .prepare(
      `SELECT v.id, v.video_key, v.poster_key, v.byte_size, q.status AS question_status
         FROM answer_videos v JOIN questions q ON q.id = v.question_id
        WHERE v.id = ? AND v.status = 'ready'`,
    )
    .bind(id)
    .first<ServableVideo>();
}

const FILE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-site",
};

function matches(header: string | undefined, etag: string): boolean {
  return Boolean(header?.split(",").some((value) => value.trim() === etag || value.trim() === "*"));
}

/**
 * Videoyu ya da kapağını sunar. Video parça parça (Range, 206) sunulur; tarayıcının oynatıcısı ileri sarınca yalnız
 * gereken bölümü ister. Dosyalar değişmez (yeni video yeni kimlik alır), bu yüzden ETag kimlikten üretilir.
 * `publicAccess`: soru yayında (herkese açık); değilse adres imzalıdır ve paylaşılan önbelleğe girmez.
 */
export async function serveVideoFile(
  c: Context<AppEnv>,
  video: ServableVideo,
  file: VideoFile,
  publicAccess: boolean,
): Promise<Response> {
  const headers = new Headers(FILE_HEADERS);
  headers.set("Cache-Control", publicAccess ? "public, max-age=3600" : "private, max-age=3600");
  if (!publicAccess) {
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  const etag = `"${file}-${video.id}"`;
  headers.set("ETag", etag);
  const head = c.req.method === "HEAD";

  if (file === "poster") {
    if (!video.poster_key) throw new HttpError(404);
    headers.set("Content-Type", "image/jpeg");
    if (matches(c.req.header("If-None-Match"), etag)) return new Response(null, { status: 304, headers });
    if (head) {
      const meta = await c.env.UPLOADS.head(video.poster_key);
      if (!meta) throw new HttpError(404);
      headers.set("Content-Length", String(meta.size));
      return new Response(null, { status: 200, headers });
    }
    const object = await c.env.UPLOADS.get(video.poster_key);
    if (!object) throw new HttpError(404);
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { status: 200, headers });
  }

  headers.set("Content-Type", "video/mp4");
  headers.set("Accept-Ranges", "bytes");
  const size = video.byte_size;
  const rangeHeader = c.req.header("Range");
  if (!rangeHeader && matches(c.req.header("If-None-Match"), etag)) return new Response(null, { status: 304, headers });
  const ifRange = c.req.header("If-Range");
  const range = ifRange && ifRange !== etag ? null : parseByteRange(rangeHeader, size);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
    headers.set("Content-Length", String(range.length));
  } else {
    headers.set("Content-Length", String(size));
  }
  const status = range ? 206 : 200;
  if (head) {
    if (!(await c.env.UPLOADS.head(video.video_key))) throw new HttpError(404);
    return new Response(null, { status, headers });
  }
  const object = await c.env.UPLOADS.get(video.video_key, range ? { range } : {});
  if (!object || !("body" in object)) throw new HttpError(404);
  return new Response(object.body, { status, headers });
}

// ---------------------------------------------------------------------------------------------------
// Temizlik

/** Çok parçalı yüklemeleri iptal eder. Hata yalnız günlüğe yazılır: R2 yarıda kalan yüklemeyi 7 günde kendisi siler. */
export async function abortVideoUploads(
  env: Bindings,
  rows: readonly { video_key: string; upload_id: string | null }[],
): Promise<void> {
  await Promise.all(
    rows.map(async (row) => {
      if (!row.upload_id) return;
      try {
        await env.UPLOADS.resumeMultipartUpload(row.video_key, row.upload_id).abort();
      } catch (error) {
        console.warn(JSON.stringify({ msg: "video_upload_abort_failed", error: String(error) }));
      }
    }),
  );
}

/** Sorunun süren yüklemeleri: soru silinirken toplu işlemden sonra iptal edilir. */
export async function questionVideoUploads(
  db: D1Database,
  questionId: number,
): Promise<{ video_key: string; upload_id: string | null }[]> {
  const rows = await db
    .prepare("SELECT video_key, upload_id FROM answer_videos WHERE question_id = ? AND status = 'uploading'")
    .bind(questionId)
    .all<{ video_key: string; upload_id: string | null }>();
  return rows.results;
}

/** Bakım görevi: yarıda kalan yüklemeleri iptal eder, dosyalarını siler, satırlarını kaldırır. Sayısını döner. */
export async function cleanupStaleVideoUploads(env: Bindings, nowMs = Date.now(), limit = 5): Promise<number> {
  const db = env.DB;
  const stale = await db
    .prepare(
      `SELECT id, video_key, upload_id FROM answer_videos
        WHERE status = 'uploading' AND created_at <= ? ORDER BY created_at LIMIT ?`,
    )
    .bind(nowIso(nowMs - STALE_UPLOAD_MS), limit)
    .all<{ id: number; video_key: string; upload_id: string | null }>();
  if (stale.results.length === 0) return 0;
  await abortVideoUploads(env, stale.results);
  const ids = stale.results.map((row) => row.id);
  const where = { sql: `id IN (${ids.map(() => "?").join(", ")}) AND status = 'uploading'`, params: ids };
  const results = await db.batch([
    ...discardVideoFilesStatements(db, where, nowMs),
    db.prepare(`DELETE FROM answer_videos WHERE ${where.sql}`).bind(...where.params),
  ]);
  await purge(env, returnedObjects(results.slice(0, 2)));
  return results[2]?.meta.changes ?? 0;
}
