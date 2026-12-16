// Cevap dosyaları (Soru-Cevap): hocanın yüklediği videolar (answer_videos) ve ses kayıtları (answer_audios). Depodaki
// anahtarlar, depo kullanımı, imzalı adresler, sunma (Range) ve yarıda kalan yüklemelerin temizliği. Dosyalar UPLOADS
// kovasında (kapalı) durur; Worker sunar. Bir sorunun en çok bir cevap dosyası olur (src/services/videos.ts). Hocanın bir
// yoruma cevabının dosyası da aynı tablolarda, comment_id ile durur (yorum başına en çok bir dosya); comment_id boş olan
// satır sorunun kendi cevap dosyasıdır.
//
// Depo (R2) ile veritabanı arasındaki kurallar src/lib/storage.ts'dekilerle aynıdır, bir farkla: yükleme süren
// dosyanın satırı (status = 'uploading') dosyalarının "kullanılmazsa silinecek" işaretidir. Satır, depoya bir şey
// yazılmadan önce eklenir. Yükleme tamamlanmazsa ya da tamamlanıp veritabanına yazılamazsa bakım görevi
// (cleanupStaleMediaUploads) çok parçalı yüklemeyi iptal eder, dosyaları siler ve satırı kaldırır.
import type { Context } from "hono";
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { parseByteRange, STORAGE_LIMIT_BYTES, type StorageUsage, type VideoStatus } from "../shared/video.ts";
import type { AppEnv } from "../types.ts";
import { hmacBase64Url, randomBytes, timingSafeEqual, toHex } from "./crypto.ts";
import { nowIso } from "./db.ts";
import { HttpError } from "./http.ts";
import { discardAudioFilesStatements, discardVideoFilesStatements, purge, returnedObjects } from "./storage.ts";
import { COMMENT_PHOTO_PREFIX, QUESTION_PHOTO_PREFIX } from "./visitor-photos.ts";

export const VIDEO_PREFIX = "videolar/";
export const AUDIO_PREFIX = "sesler/";

export interface AnswerVideoRow {
  id: number;
  question_id: number;
  /** Hocanın bir yoruma cevabının dosyasıysa yorum; sorunun kendi cevap dosyasıysa null. */
  comment_id: number | null;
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

export interface AnswerAudioRow {
  id: number;
  question_id: number;
  comment_id: number | null;
  status: VideoStatus;
  audio_key: string;
  upload_id: string | null;
  byte_size: number;
  duration_ms: number;
  file_name: string;
  created_at: string;
  ready_at: string | null;
}

/** Sorunun kendi hazır videosu (en çok bir tane; yorumlara cevapların dosyaları sayılmaz). */
export function loadQuestionVideo(db: D1Database, questionId: number): Promise<AnswerVideoRow | null> {
  return db
    .prepare("SELECT * FROM answer_videos WHERE question_id = ? AND comment_id IS NULL AND status = 'ready'")
    .bind(questionId)
    .first<AnswerVideoRow>();
}

/** Sorunun kendi hazır ses kaydı (en çok bir tane). */
export function loadQuestionAudio(db: D1Database, questionId: number): Promise<AnswerAudioRow | null> {
  return db
    .prepare("SELECT * FROM answer_audios WHERE question_id = ? AND comment_id IS NULL AND status = 'ready'")
    .bind(questionId)
    .first<AnswerAudioRow>();
}

/** Hocanın yoruma cevabının hazır videosu (en çok bir tane). */
export function loadCommentVideo(db: D1Database, commentId: number): Promise<AnswerVideoRow | null> {
  return db
    .prepare("SELECT * FROM answer_videos WHERE comment_id = ? AND status = 'ready'")
    .bind(commentId)
    .first<AnswerVideoRow>();
}

/** Hocanın yoruma cevabının hazır ses kaydı (en çok bir tane). */
export function loadCommentAudio(db: D1Database, commentId: number): Promise<AnswerAudioRow | null> {
  return db
    .prepare("SELECT * FROM answer_audios WHERE comment_id = ? AND status = 'ready'")
    .bind(commentId)
    .first<AnswerAudioRow>();
}

/** Yükleme bu kadar süredir bitmediyse yarıda kalmış sayılır. 160 MB'lık video için çok yavaş bir bağlantıya da yeter. */
export const STALE_UPLOAD_MS = 6 * 60 * 60 * 1000;

function monthFolder(nowMs: number): string {
  return nowIso(nowMs).slice(0, 7).replace("-", "/");
}

/** Yeni video ve kapak anahtarları: rastgele ve tek kullanımlık (src/services/answers.ts'teki fotoğraflar gibi). */
export function newVideoKeys(nowMs = Date.now()): { video: string; poster: string } {
  const month = monthFolder(nowMs);
  return {
    video: `${VIDEO_PREFIX}${month}/${toHex(randomBytes(16))}.mp4`,
    poster: `${VIDEO_PREFIX}${month}/${toHex(randomBytes(16))}.jpg`,
  };
}

/** Yeni ses kaydı anahtarı: rastgele ve tek kullanımlık. Kayıt AAC'li M4A'dır (MP4). */
export function newAudioKey(nowMs = Date.now()): string {
  return `${AUDIO_PREFIX}${monthFolder(nowMs)}/${toHex(randomBytes(16))}.m4a`;
}

/** Kovadaki dosyaların toplam boyutu ve verilen öneklerle başlayanlarınınki (önek başına). */
async function bucketBytes(
  bucket: R2Bucket,
  prefixes: readonly string[],
): Promise<{ total: number; prefixed: number[] }> {
  let total = 0;
  const prefixed = prefixes.map(() => 0);
  let cursor: string | undefined;
  // Sayfa başına 1000 dosya; sitenin ölçeğinde birkaç sayfa. Sınır, beklenmedik bir döngüye karşı.
  for (let page = 0; page < 200; page += 1) {
    const listing = await bucket.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const object of listing.objects) {
      total += object.size;
      const index = prefixes.findIndex((prefix) => object.key.startsWith(prefix));
      if (index >= 0) prefixed[index] = (prefixed[index] ?? 0) + object.size;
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
    bucketBytes(env.UPLOADS, [VIDEO_PREFIX, AUDIO_PREFIX, QUESTION_PHOTO_PREFIX, COMMENT_PHOTO_PREFIX]),
    bucketBytes(env.MEDIA, []),
    env.DB.prepare(
      `SELECT (SELECT COALESCE(SUM(byte_size), 0) FROM answer_videos WHERE status = 'uploading')
            + (SELECT COALESCE(SUM(byte_size), 0) FROM answer_audios WHERE status = 'uploading') AS bytes`,
    ).first<{ bytes: number }>(),
  ]);
  const uploadingBytes = uploading?.bytes ?? 0;
  return {
    usedBytes: uploads.total + media.total + uploadingBytes,
    videoBytes: uploads.prefixed[0] ?? 0,
    audioBytes: uploads.prefixed[1] ?? 0,
    uploadingBytes,
    visitorPhotoBytes: (uploads.prefixed[2] ?? 0) + (uploads.prefixed[3] ?? 0),
    limitBytes: STORAGE_LIMIT_BYTES,
  };
}

// ---------------------------------------------------------------------------------------------------
// Adresler ve imzalı adresler: yayında olmayan sorunun cevap dosyası (takip sayfası, panel).

/** Cevap dosyası: video, videonun kapağı ya da ses kaydı. */
export type MediaFile = "video" | "poster" | "audio";

/** Video ya da ses oynarken tarayıcı parça parça ister; adres dinleme boyunca geçerli kalmalı. */
const SIGNED_MEDIA_SECONDS = 6 * 60 * 60;

export function answerMediaPath(id: number, file: MediaFile): string {
  if (file === "audio") return `/ses/${id}`;
  return file === "video" ? `/video/${id}` : `/video/${id}/kapak`;
}

/**
 * İmzanın konusu: videolar ve ses kayıtları ayrı tablolardadır ve kimlikleri çakışabilir; bir videonun imzası aynı
 * kimlikli ses kaydını açmasın diye ayrı anahtarla imzalanır.
 */
function signatureScope(file: MediaFile): string {
  return file === "audio" ? "ses" : "video";
}

export async function signedMediaUrl(
  config: AppConfig,
  id: number,
  file: MediaFile,
  nowMs = Date.now(),
): Promise<string> {
  const expires = Math.floor(nowMs / 1000) + SIGNED_MEDIA_SECONDS;
  const signature = await hmacBase64Url(config.hashSecret, signatureScope(file), `${id}.${expires}`);
  return `${answerMediaPath(id, file)}?e=${expires}&s=${signature}`;
}

export async function verifyMediaSignature(
  config: AppConfig,
  file: MediaFile,
  id: number,
  expires: string | undefined,
  signature: string | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!expires || !signature || !/^\d{10}$/.test(expires) || signature.length > 64) return false;
  if (Number(expires) < Math.floor(nowMs / 1000)) return false;
  const expected = await hmacBase64Url(config.hashSecret, signatureScope(file), `${id}.${expires}`);
  return timingSafeEqual(expected, signature);
}

// ---------------------------------------------------------------------------------------------------
// Sunma

/**
 * Dosya herkese açık mı (1/0): sorusu yayında ve dosya bir yoruma cevabınsa yorum da (cevapsa bağlı olduğu yorum da)
 * yayında. `alias`, answer_videos ya da answer_audios satırının sorgudaki adıdır.
 */
function publicMediaSql(alias: string): string {
  return `(q.status = 'published' AND (${alias}.comment_id IS NULL OR EXISTS (
            SELECT 1 FROM question_comments c
             WHERE c.id = ${alias}.comment_id AND c.status = 'published'
               AND (c.parent_id IS NULL OR EXISTS (
                     SELECT 1 FROM question_comments r WHERE r.id = c.parent_id AND r.status = 'published')))))`;
}

export interface ServableVideo {
  id: number;
  video_key: string;
  poster_key: string | null;
  byte_size: number;
  /** 1: herkese açık (imzasız adresle sunulur); 0: yalnız imzalı adresle. */
  is_public: number;
}

export function findServableVideo(db: D1Database, id: number): Promise<ServableVideo | null> {
  return db
    .prepare(
      `SELECT v.id, v.video_key, v.poster_key, v.byte_size, ${publicMediaSql("v")} AS is_public
         FROM answer_videos v JOIN questions q ON q.id = v.question_id
        WHERE v.id = ? AND v.status = 'ready'`,
    )
    .bind(id)
    .first<ServableVideo>();
}

export interface ServableAudio {
  id: number;
  audio_key: string;
  byte_size: number;
  is_public: number;
}

export function findServableAudio(db: D1Database, id: number): Promise<ServableAudio | null> {
  return db
    .prepare(
      `SELECT a.id, a.audio_key, a.byte_size, ${publicMediaSql("a")} AS is_public
         FROM answer_audios a JOIN questions q ON q.id = a.question_id
        WHERE a.id = ? AND a.status = 'ready'`,
    )
    .bind(id)
    .first<ServableAudio>();
}

const FILE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-site",
};

function matches(header: string | undefined, etag: string): boolean {
  return Boolean(header?.split(",").some((value) => value.trim() === etag || value.trim() === "*"));
}

/** Dosyaların ortak başlıkları. `publicAccess`: soru yayında; değilse adres imzalıdır ve paylaşılan önbelleğe girmez. */
function fileHeaders(publicAccess: boolean, etag: string): Headers {
  const headers = new Headers(FILE_HEADERS);
  headers.set("Cache-Control", publicAccess ? "public, max-age=3600" : "private, max-age=3600");
  if (!publicAccess) {
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  headers.set("ETag", etag);
  return headers;
}

/**
 * Bir dosyayı parça parça (Range, 206) sunar: tarayıcının oynatıcısı ileri sarınca yalnız gereken bölümü ister.
 * Dosyalar değişmez (yeni dosya yeni kimlik alır), bu yüzden ETag kimlikten üretilir.
 */
async function serveRanged(
  c: Context<AppEnv>,
  headers: Headers,
  file: { key: string; size: number; contentType: string; etag: string },
): Promise<Response> {
  headers.set("Content-Type", file.contentType);
  headers.set("Accept-Ranges", "bytes");
  const { size, etag } = file;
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
  if (c.req.method === "HEAD") {
    if (!(await c.env.UPLOADS.head(file.key))) throw new HttpError(404);
    return new Response(null, { status, headers });
  }
  const object = await c.env.UPLOADS.get(file.key, range ? { range } : {});
  if (!object || !("body" in object)) throw new HttpError(404);
  return new Response(object.body, { status, headers });
}

/** Videoyu ya da kapağını sunar. */
export async function serveVideoFile(
  c: Context<AppEnv>,
  video: ServableVideo,
  file: "video" | "poster",
  publicAccess: boolean,
): Promise<Response> {
  const etag = `"${file}-${video.id}"`;
  const headers = fileHeaders(publicAccess, etag);

  if (file === "poster") {
    if (!video.poster_key) throw new HttpError(404);
    headers.set("Content-Type", "image/jpeg");
    if (matches(c.req.header("If-None-Match"), etag)) return new Response(null, { status: 304, headers });
    if (c.req.method === "HEAD") {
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

  return serveRanged(c, headers, { key: video.video_key, size: video.byte_size, contentType: "video/mp4", etag });
}

/** Ses kaydını sunar (AAC'li M4A). */
export function serveAudioFile(c: Context<AppEnv>, audio: ServableAudio, publicAccess: boolean): Promise<Response> {
  const etag = `"ses-${audio.id}"`;
  return serveRanged(c, fileHeaders(publicAccess, etag), {
    key: audio.audio_key,
    size: audio.byte_size,
    contentType: "audio/mp4",
    etag,
  });
}

// ---------------------------------------------------------------------------------------------------
// Temizlik

/** Süren bir yükleme: depodaki anahtarı ve R2'nin çok parçalı yükleme kimliği. */
export interface MultipartRef {
  key: string;
  upload_id: string | null;
}

/** Çok parçalı yüklemeleri iptal eder. Hata yalnız günlüğe yazılır: R2 yarıda kalan yüklemeyi 7 günde kendisi siler. */
export async function abortMultipartUploads(env: Bindings, rows: readonly MultipartRef[]): Promise<void> {
  await Promise.all(
    rows.map(async (row) => {
      if (!row.upload_id) return;
      try {
        await env.UPLOADS.resumeMultipartUpload(row.key, row.upload_id).abort();
      } catch (error) {
        console.warn(JSON.stringify({ msg: "media_upload_abort_failed", error: String(error) }));
      }
    }),
  );
}

/**
 * Sorunun süren yüklemeleri (video ve ses; yorumlara cevaplarınkiler dahil): soru silinirken toplu işlemden sonra iptal
 * edilir.
 */
export async function questionMediaUploads(db: D1Database, questionId: number): Promise<MultipartRef[]> {
  const rows = await db
    .prepare(
      `SELECT video_key AS key, upload_id FROM answer_videos WHERE question_id = ? AND status = 'uploading'
       UNION ALL
       SELECT audio_key AS key, upload_id FROM answer_audios WHERE question_id = ? AND status = 'uploading'`,
    )
    .bind(questionId, questionId)
    .all<MultipartRef>();
  return rows.results;
}

/** Bir tablonun yarıda kalan yüklemeleri: iptal edilir, dosyaları silinir, satırları kalkar. Sayısını döner. */
async function cleanupStale(
  env: Bindings,
  table: "answer_videos" | "answer_audios",
  nowMs: number,
  limit: number,
): Promise<number> {
  const db = env.DB;
  const keyColumn = table === "answer_videos" ? "video_key" : "audio_key";
  const stale = await db
    .prepare(
      `SELECT id, ${keyColumn} AS key, upload_id FROM ${table}
        WHERE status = 'uploading' AND created_at <= ? ORDER BY created_at LIMIT ?`,
    )
    .bind(nowIso(nowMs - STALE_UPLOAD_MS), limit)
    .all<MultipartRef & { id: number }>();
  if (stale.results.length === 0) return 0;
  await abortMultipartUploads(env, stale.results);
  const ids = stale.results.map((row) => row.id);
  const where = { sql: `id IN (${ids.map(() => "?").join(", ")}) AND status = 'uploading'`, params: ids };
  const discard =
    table === "answer_videos"
      ? discardVideoFilesStatements(db, where, nowMs)
      : discardAudioFilesStatements(db, where, nowMs);
  const results = await db.batch([
    ...discard,
    db.prepare(`DELETE FROM ${table} WHERE ${where.sql}`).bind(...where.params),
  ]);
  await purge(env, returnedObjects(results.slice(0, discard.length)));
  return results[discard.length]?.meta.changes ?? 0;
}

/** Bakım görevi: yarıda kalan video ve ses yüklemelerini temizler. Temizlenen yükleme sayısını döner. */
export async function cleanupStaleMediaUploads(env: Bindings, nowMs = Date.now(), limit = 5): Promise<number> {
  const videos = await cleanupStale(env, "answer_videos", nowMs, limit);
  const audios = await cleanupStale(env, "answer_audios", nowMs, limit);
  return videos + audios;
}
