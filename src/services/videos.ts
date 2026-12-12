// Cevap videolarının panel işlemleri: yüklemeyi başlatma, parça ve kapak yükleme, tamamlama, iptal, silme ve liste.
// Akış (src/client/video-upload.ts): tarayıcı videoyu çevirir → başlat (depoda yer var mı?) → kapak → parçalar →
// tamamla. Depo kuralları src/lib/videos.ts başındaki açıklamada.
import type { Bindings } from "../bindings.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nowIso } from "../lib/db.ts";
import { HttpError } from "../lib/http.ts";
import { discardVideoFilesStatements, purge, returnedObjects } from "../lib/storage.ts";
import { type AnswerVideoRow, abortVideoUploads, newVideoKeys, storageUsage } from "../lib/videos.ts";
import type { QuestionStatus } from "../shared/status.ts";
import {
  formatBytes,
  POSTER_MAX_BYTES,
  STORAGE_LIMIT_BYTES,
  storageFree,
  VIDEO_PART_BYTES,
  type VideoFacts,
  type VideoStatus,
  videoFactsError,
  videoPartCount,
  videoPartLength,
} from "../shared/video.ts";
import { publicPathFor } from "./answers.ts";

function uploadingRow(db: D1Database, id: number): Promise<AnswerVideoRow | null> {
  return db
    .prepare("SELECT * FROM answer_videos WHERE id = ? AND status = 'uploading'")
    .bind(id)
    .first<AnswerVideoRow>();
}

const MISSING_UPLOAD = "Yükleme bulunamadı: iptal edilmiş ya da süresi dolmuş olabilir. Videoyu yeniden seçin.";

export interface StartInput extends VideoFacts {
  questionId: number;
  fileName: string;
}

/** Yüklemeyi başlatır: soru ve video bilgileri ile depodaki boş yer denetlenir, çok parçalı yükleme açılır. */
export async function startVideoUpload(
  env: Bindings,
  input: StartInput,
): Promise<{ id: number; partBytes: number; parts: number }> {
  const db = env.DB;
  const question = await db
    .prepare("SELECT status FROM questions WHERE id = ?")
    .bind(input.questionId)
    .first<{ status: QuestionStatus }>();
  if (!question) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
  if (question.status === "spam") throw new HttpError(422, "İstenmeyen olarak işaretlenmiş soruya video eklenemez.");
  const factsError = videoFactsError(input);
  if (factsError) throw new HttpError(422, factsError);

  const usage = await storageUsage(env);
  if (usage.usedBytes + input.size > STORAGE_LIMIT_BYTES) {
    throw new HttpError(
      422,
      `Depoda yer yok: video ${formatBytes(input.size)}, boş alan ${formatBytes(storageFree(usage))}. ` +
        "Cevap videoları sayfasından eski videoları silerek yer açabilirsiniz.",
    );
  }

  const keys = newVideoKeys();
  const upload = await env.UPLOADS.createMultipartUpload(keys.video, {
    httpMetadata: { contentType: "video/mp4" },
  });
  try {
    const row = await db
      .prepare(
        `INSERT INTO answer_videos (question_id, status, video_key, poster_key, upload_id, byte_size, duration_ms, width,
                                    height, file_name)
         VALUES (?, 'uploading', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(
        input.questionId,
        keys.video,
        keys.poster,
        upload.uploadId,
        input.size,
        input.durationMs,
        input.width,
        input.height,
        input.fileName.slice(0, 200),
      )
      .first<{ id: number }>();
    if (!row) throw new Error("answer_videos satırı eklenemedi");
    return { id: row.id, partBytes: VIDEO_PART_BYTES, parts: videoPartCount(input.size) };
  } catch (error) {
    await abortVideoUploads(env, [{ video_key: keys.video, upload_id: upload.uploadId }]);
    // Soru bu arada silindiyse yabancı anahtar hatası: kullanıcıya anlaşılır bir yanıt.
    if (String(error).includes("FOREIGN KEY")) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
    throw error;
  }
}

/** Bir parçayı Worker'ın belleğine almadan R2'ye aktarır; parçanın uzunluğu tam olarak beklenen kadar olmalı. */
export async function uploadVideoPart(
  env: Bindings,
  id: number,
  partNumber: number,
  contentLength: number,
  body: ReadableStream | null,
): Promise<{ etag: string }> {
  const row = await uploadingRow(env.DB, id);
  if (!row?.upload_id) throw new HttpError(404, MISSING_UPLOAD);
  const expected = videoPartLength(row.byte_size, partNumber);
  if (expected === 0) throw new HttpError(422, "Geçersiz parça numarası.");
  if (contentLength !== expected || !body) throw new HttpError(422, "Parçanın boyutu beklenenden farklı.");
  const part = await env.UPLOADS.resumeMultipartUpload(row.video_key, row.upload_id).uploadPart(partNumber, body);
  return { etag: part.etag };
}

/** Kapak: videonun bir karesi (JPEG). */
export async function uploadVideoPoster(env: Bindings, id: number, bytes: ArrayBuffer): Promise<void> {
  const row = await uploadingRow(env.DB, id);
  if (!row?.poster_key) throw new HttpError(404, MISSING_UPLOAD);
  const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  if (bytes.byteLength > POSTER_MAX_BYTES || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
    throw new HttpError(422, "Kapak görseli geçersiz.");
  }
  await env.UPLOADS.put(row.poster_key, bytes, { httpMetadata: { contentType: "image/jpeg" } });
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

/** "parcalar" alanı: [{"n": 1, "etag": "..."}, ...]; her parça bir kez ve sırasız gelebilir. */
export function parseUploadedParts(value: string, parts: number): UploadedPart[] | null {
  if (value.length > 20_000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== parts) return null;
  const seen = new Set<number>();
  const result: UploadedPart[] = [];
  for (const item of parsed) {
    const { n, etag } = (item ?? {}) as { n?: unknown; etag?: unknown };
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > parts || seen.has(n)) return null;
    if (typeof etag !== "string" || etag.length === 0 || etag.length > 200) return null;
    seen.add(n);
    result.push({ partNumber: n, etag });
  }
  return result.sort((a, b) => a.partNumber - b.partNumber);
}

function isMp4Header(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
}

export interface CompletedVideo {
  video: AnswerVideoRow;
  /** Soru yayındaysa sayfası (önbellekten silinir). */
  publicPath: string | null;
}

/**
 * Yüklemeyi tamamlar: parçalar birleşir, dosyanın boyutu ve MP4 olduğu denetlenir. Sorunun eski videosu varsa aynı
 * toplu işlemde silinir (dosyaları işaretlenir), yenisi hazır olur.
 */
export async function completeVideoUpload(
  env: Bindings,
  actor: string,
  id: number,
  partsValue: string,
): Promise<CompletedVideo> {
  const db = env.DB;
  const row = await uploadingRow(db, id);
  if (!row?.upload_id) throw new HttpError(404, MISSING_UPLOAD);
  const fail = async (message: string): Promise<never> => {
    await cancelVideoUpload(env, id);
    throw new HttpError(422, message);
  };
  const parts = parseUploadedParts(partsValue, videoPartCount(row.byte_size));
  if (!parts) return fail("Video parçaları eksik; yeniden yükleyin.");

  let size: number;
  try {
    const object = await env.UPLOADS.resumeMultipartUpload(row.video_key, row.upload_id).complete([...parts]);
    size = object.size;
  } catch (error) {
    console.warn(JSON.stringify({ msg: "video_complete_failed", id, error: String(error) }));
    return fail("Video parçaları birleştirilemedi; yeniden yükleyin.");
  }
  const start = await env.UPLOADS.get(row.video_key, { range: { offset: 0, length: 12 } });
  const header = start ? new Uint8Array(await start.arrayBuffer()) : new Uint8Array();
  if (size !== row.byte_size || !isMp4Header(header)) return fail("Yüklenen dosya geçerli bir MP4 videosu değil.");
  const hasPoster = row.poster_key ? (await env.UPLOADS.head(row.poster_key)) !== null : false;

  const now = nowIso();
  const previous = { sql: "question_id = ? AND status = 'ready'", params: [row.question_id] };
  const results = await db.batch([
    ...discardVideoFilesStatements(db, previous),
    db.prepare(`DELETE FROM answer_videos WHERE ${previous.sql}`).bind(...previous.params),
    db
      .prepare(
        `UPDATE answer_videos SET status = 'ready', ready_at = ?, upload_id = NULL,
                poster_key = CASE WHEN ? THEN poster_key ELSE NULL END
          WHERE id = ? AND status = 'uploading'`,
      )
      .bind(now, hasPoster ? 1 : 0, id),
    auditStatement(
      db,
      actor,
      "video.upload",
      "answer_videos",
      id,
      { label: row.file_name || `Soru #${row.question_id}`, question: row.question_id },
      { sql: "EXISTS (SELECT 1 FROM answer_videos WHERE id = ? AND status = 'ready')", params: [id] },
    ),
  ]);
  await purge(env, returnedObjects(results.slice(0, 2)));
  if ((results[3]?.meta.changes ?? 0) === 0) {
    // Satır bu arada silinmiş (soru silindi ya da yükleme iptal edildi): birleşen dosya da silinir.
    await purge(env, [
      { bucket: "uploads", key: row.video_key },
      ...(row.poster_key ? [{ bucket: "uploads" as const, key: row.poster_key }] : []),
    ]);
    throw new HttpError(404, MISSING_UPLOAD);
  }
  const question = await db
    .prepare("SELECT id, slug, status FROM questions WHERE id = ?")
    .bind(row.question_id)
    .first<{ id: number; slug: string; status: QuestionStatus }>();
  return {
    video: {
      ...row,
      status: "ready",
      ready_at: now,
      upload_id: null,
      poster_key: hasPoster ? row.poster_key : null,
    },
    publicPath: question?.status === "published" ? publicPathFor(question) : null,
  };
}

/** Süren yüklemeyi iptal eder: çok parçalı yükleme kapanır, kapak silinir, satır kalkar. */
export async function cancelVideoUpload(env: Bindings, id: number): Promise<void> {
  const db = env.DB;
  const row = await uploadingRow(db, id);
  if (!row) return;
  await abortVideoUploads(env, [row]);
  const where = { sql: "id = ? AND status = 'uploading'", params: [id] };
  const results = await db.batch([
    ...discardVideoFilesStatements(db, where),
    db.prepare(`DELETE FROM answer_videos WHERE ${where.sql}`).bind(...where.params),
  ]);
  await purge(env, returnedObjects(results.slice(0, 2)));
}

/**
 * Hazır video, cevaplanmış sorunun cevabındaki tek içerik mi (metin, çözüm fotoğrafı ve YouTube videosu yok)? Öyleyse
 * silinmez: cevap boş kalırdı (cevaplarken de aynı kural: src/services/answers.ts, validateEdits). Koşul answer_videos
 * satırı üzerindedir ve silme sorgularının içinde değerlendirilir: arada başka bir sekmede cevabın metni silinse de
 * kural bozulmaz.
 */
const ONLY_CONTENT_SQL = `answer_videos.status = 'ready' AND EXISTS (
  SELECT 1 FROM questions q
   WHERE q.id = answer_videos.question_id AND q.status IN ('published', 'private') AND trim(q.answer_md) = ''
     AND q.answer_video_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM question_images qi WHERE qi.question_id = q.id AND qi.kind = 'answer'))`;

const ONLY_CONTENT_MESSAGE =
  "Bu video cevabın tek içeriği; silinirse cevap boş kalır. Önce cevaba metin ya da çözüm fotoğrafı ekleyip kaydedin.";

/** Videoyu siler (hazır ya da yarıda kalmış). Silinen videonun sorusunu döner; video yoksa null. */
export async function deleteAnswerVideo(
  env: Bindings,
  actor: string,
  id: number,
): Promise<{ questionId: number; publicPath: string | null } | null> {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT answer_videos.*, q.slug AS question_slug, q.status AS question_status
         FROM answer_videos JOIN questions q ON q.id = answer_videos.question_id WHERE answer_videos.id = ?`,
    )
    .bind(id)
    .first<AnswerVideoRow & { question_slug: string; question_status: QuestionStatus }>();
  if (!row) return null;
  if (row.status === "uploading") await abortVideoUploads(env, [row]);
  const where = { sql: `id = ? AND NOT (${ONLY_CONTENT_SQL})`, params: [id] };
  const results = await db.batch([
    ...discardVideoFilesStatements(db, where),
    db.prepare(`DELETE FROM answer_videos WHERE ${where.sql}`).bind(...where.params),
    auditStatement(
      db,
      actor,
      "video.delete",
      "answer_videos",
      id,
      { label: row.file_name || `Soru #${row.question_id}`, question: row.question_id },
      PREVIOUS_CHANGED,
    ),
  ]);
  await purge(env, returnedObjects(results.slice(0, 2)));
  if ((results[2]?.meta.changes ?? 0) === 0) {
    const kept = await db.prepare("SELECT 1 FROM answer_videos WHERE id = ?").bind(id).first();
    if (kept) throw new HttpError(422, ONLY_CONTENT_MESSAGE);
    return null;
  }
  return {
    questionId: row.question_id,
    publicPath:
      row.status === "ready" && row.question_status === "published"
        ? publicPathFor({ id: row.question_id, slug: row.question_slug })
        : null,
  };
}

export interface VideoListItem {
  id: number;
  status: VideoStatus;
  byte_size: number;
  duration_ms: number;
  file_name: string;
  created_at: string;
  ready_at: string | null;
  question_id: number;
  question_status: QuestionStatus;
  question_text: string;
}

export const VIDEO_ORDERS = {
  yeni: "v.created_at DESC, v.id DESC",
  eski: "v.created_at, v.id",
  buyuk: "v.byte_size DESC, v.id DESC",
} as const;

export type VideoOrder = keyof typeof VIDEO_ORDERS;

export function isVideoOrder(value: string | undefined): value is VideoOrder {
  return value !== undefined && Object.hasOwn(VIDEO_ORDERS, value);
}

export async function listAnswerVideos(db: D1Database, order: VideoOrder): Promise<VideoListItem[]> {
  const rows = await db
    .prepare(
      `SELECT v.id, v.status, v.byte_size, v.duration_ms, v.file_name, v.created_at, v.ready_at,
              q.id AS question_id, q.status AS question_status,
              substr(CASE WHEN q.public_body <> '' THEN q.public_body ELSE q.body END, 1, 140) AS question_text
         FROM answer_videos v JOIN questions q ON q.id = v.question_id
        ORDER BY ${VIDEO_ORDERS[order]} LIMIT 500`,
    )
    .all<VideoListItem>();
  return rows.results;
}
