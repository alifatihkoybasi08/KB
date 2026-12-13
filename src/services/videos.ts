// Cevap dosyalarının (video ve ses kaydı) panel işlemleri: yüklemeyi başlatma, parça ve kapak yükleme, tamamlama,
// iptal, silme ve liste. Akış (src/client/video-upload.ts): tarayıcı dosyayı çevirir → başlat (soruda başka cevap
// dosyası var mı, depoda yer var mı?) → kapak (yalnız video) → parçalar → tamamla. Depo kuralları src/lib/videos.ts
// başındaki açıklamada.
//
// Bir sorunun en çok bir cevap dosyası olur: hazır bir video ya da hazır bir ses kaydı (depo sahibinin kararı,
// 12 Aralık 2026). Yenisi eskisinin yerine geçmez; önce şimdiki silinir. Kural iki yerde denetlenir: yükleme başlarken
// (anlaşılır uyarı için) ve tamamlanırken, koşullu sorguyla (iki sekmeden aynı anda yükleme yapılsa da yalnız biri
// hazır olur; diğeri iptal edilir ve dosyası silinir).
import type { Bindings } from "../bindings.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nowIso, type SqlGuard } from "../lib/db.ts";
import { HttpError } from "../lib/http.ts";
import { discardAudioFilesStatements, discardVideoFilesStatements, purge, returnedObjects } from "../lib/storage.ts";
import {
  type AnswerAudioRow,
  type AnswerVideoRow,
  abortMultipartUploads,
  newAudioKey,
  newVideoKeys,
  storageUsage,
} from "../lib/videos.ts";
import type { QuestionStatus } from "../shared/status.ts";
import {
  type AnswerMediaKind,
  type AudioFacts,
  audioFactsError,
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

/** Türlerin tabloları. Sorgulara yalnız bu sabit adlar yazılır. */
const TABLES = {
  video: { table: "answer_videos", key: "video_key", other: "answer_audios" },
  audio: { table: "answer_audios", key: "audio_key", other: "answer_videos" },
} as const;

/** Kullanıcıya gösterilen adlar. */
const NOUNS: Record<AnswerMediaKind, string> = { video: "Video", audio: "Ses kaydı" };

const MISSING_UPLOAD = "Yükleme bulunamadı: iptal edilmiş ya da süresi dolmuş olabilir. Dosyayı yeniden seçin.";

/** Soruda zaten bir cevap dosyası varken yeni yükleme başlatılırsa ya da tamamlanırsa. */
export const ONE_FILE_MESSAGES: Record<AnswerMediaKind, string> = {
  video: "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
  audio: "Bu sorunun zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
};

/** Soruda hazır bir cevap dosyası varsa türü. */
export async function existingAnswerMedia(db: D1Database, questionId: number): Promise<AnswerMediaKind | null> {
  const row = await db
    .prepare(
      `SELECT 'video' AS kind FROM answer_videos WHERE question_id = ? AND status = 'ready'
       UNION ALL
       SELECT 'audio' AS kind FROM answer_audios WHERE question_id = ? AND status = 'ready'
       LIMIT 1`,
    )
    .bind(questionId, questionId)
    .first<{ kind: AnswerMediaKind }>();
  return row?.kind ?? null;
}

/** Koşullu sorgularda: soruda hazır bir cevap dosyası (video ya da ses kaydı) yok. İki parametre: soru, soru. */
const NO_READY_MEDIA_SQL = `NOT EXISTS (SELECT 1 FROM answer_videos WHERE question_id = ? AND status = 'ready')
   AND NOT EXISTS (SELECT 1 FROM answer_audios WHERE question_id = ? AND status = 'ready')`;

interface UploadingRow {
  id: number;
  question_id: number;
  key: string;
  poster_key: string | null;
  upload_id: string | null;
  byte_size: number;
  file_name: string;
}

function uploadingRow(db: D1Database, kind: AnswerMediaKind, id: number): Promise<UploadingRow | null> {
  const { table, key } = TABLES[kind];
  const poster = kind === "video" ? "poster_key" : "NULL AS poster_key";
  return db
    .prepare(
      `SELECT id, question_id, ${key} AS key, ${poster}, upload_id, byte_size, file_name
         FROM ${table} WHERE id = ? AND status = 'uploading'`,
    )
    .bind(id)
    .first<UploadingRow>();
}

function discardFiles(db: D1Database, kind: AnswerMediaKind, where: SqlGuard) {
  return kind === "video" ? discardVideoFilesStatements(db, where) : discardAudioFilesStatements(db, where);
}

/** Yükleme başlamadan önceki denetimler: soru, dosyanın bilgileri, soruda başka cevap dosyası ve depodaki boş yer. */
async function checkStart(
  env: Bindings,
  kind: AnswerMediaKind,
  questionId: number,
  size: number,
  factsError: string | null,
): Promise<void> {
  const db = env.DB;
  const question = await db
    .prepare("SELECT status FROM questions WHERE id = ?")
    .bind(questionId)
    .first<{ status: QuestionStatus }>();
  if (!question) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
  if (question.status === "spam") {
    throw new HttpError(
      422,
      `İstenmeyen olarak işaretlenmiş soruya ${kind === "video" ? "video" : "ses kaydı"} eklenemez.`,
    );
  }
  if (factsError) throw new HttpError(422, factsError);
  const existing = await existingAnswerMedia(db, questionId);
  if (existing) throw new HttpError(409, ONE_FILE_MESSAGES[existing]);

  const usage = await storageUsage(env);
  if (usage.usedBytes + size > STORAGE_LIMIT_BYTES) {
    throw new HttpError(
      422,
      `Depoda yer yok: ${kind === "video" ? "video" : "ses kaydı"} ${formatBytes(size)}, boş alan ${formatBytes(storageFree(usage))}. ` +
        "Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açabilirsiniz.",
    );
  }
}

export interface StartInput extends VideoFacts {
  questionId: number;
  fileName: string;
}

export interface StartedUpload {
  id: number;
  partBytes: number;
  parts: number;
}

/** Video yüklemesini başlatır: denetimlerden sonra çok parçalı yükleme açılır. */
export async function startVideoUpload(env: Bindings, input: StartInput): Promise<StartedUpload> {
  await checkStart(env, "video", input.questionId, input.size, videoFactsError(input));
  const keys = newVideoKeys();
  const upload = await env.UPLOADS.createMultipartUpload(keys.video, {
    httpMetadata: { contentType: "video/mp4" },
  });
  try {
    const row = await env.DB.prepare(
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
    await abortMultipartUploads(env, [{ key: keys.video, upload_id: upload.uploadId }]);
    // Soru bu arada silindiyse yabancı anahtar hatası: kullanıcıya anlaşılır bir yanıt.
    if (String(error).includes("FOREIGN KEY")) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
    throw error;
  }
}

export interface AudioStartInput extends AudioFacts {
  questionId: number;
  fileName: string;
}

/** Ses kaydı yüklemesini başlatır. Kayıt küçüktür (çoğu zaman tek parça); yükleme yolu videonunkiyle aynıdır. */
export async function startAudioUpload(env: Bindings, input: AudioStartInput): Promise<StartedUpload> {
  await checkStart(env, "audio", input.questionId, input.size, audioFactsError(input));
  const key = newAudioKey();
  const upload = await env.UPLOADS.createMultipartUpload(key, { httpMetadata: { contentType: "audio/mp4" } });
  try {
    const row = await env.DB.prepare(
      `INSERT INTO answer_audios (question_id, status, audio_key, upload_id, byte_size, duration_ms, file_name)
       VALUES (?, 'uploading', ?, ?, ?, ?, ?) RETURNING id`,
    )
      .bind(input.questionId, key, upload.uploadId, input.size, input.durationMs, input.fileName.slice(0, 200))
      .first<{ id: number }>();
    if (!row) throw new Error("answer_audios satırı eklenemedi");
    return { id: row.id, partBytes: VIDEO_PART_BYTES, parts: videoPartCount(input.size) };
  } catch (error) {
    await abortMultipartUploads(env, [{ key, upload_id: upload.uploadId }]);
    if (String(error).includes("FOREIGN KEY")) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
    throw error;
  }
}

/** Bir parçayı Worker'ın belleğine almadan R2'ye aktarır; parçanın uzunluğu tam olarak beklenen kadar olmalı. */
export async function uploadMediaPart(
  env: Bindings,
  kind: AnswerMediaKind,
  id: number,
  partNumber: number,
  contentLength: number,
  body: ReadableStream | null,
): Promise<{ etag: string }> {
  const row = await uploadingRow(env.DB, kind, id);
  if (!row?.upload_id) throw new HttpError(404, MISSING_UPLOAD);
  const expected = videoPartLength(row.byte_size, partNumber);
  if (expected === 0) throw new HttpError(422, "Geçersiz parça numarası.");
  if (contentLength !== expected || !body) throw new HttpError(422, "Parçanın boyutu beklenenden farklı.");
  const part = await env.UPLOADS.resumeMultipartUpload(row.key, row.upload_id).uploadPart(partNumber, body);
  return { etag: part.etag };
}

/** Kapak: videonun bir karesi (JPEG). */
export async function uploadVideoPoster(env: Bindings, id: number, bytes: ArrayBuffer): Promise<void> {
  const row = await uploadingRow(env.DB, "video", id);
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

/** Süren yüklemenin satırını kaldırır ve dosyalarını siler (çok parçalı yükleme kapanmış ya da tamamlanmış olmalı). */
async function removeUploadingRow(env: Bindings, kind: AnswerMediaKind, id: number): Promise<void> {
  const db = env.DB;
  const { table } = TABLES[kind];
  const where = { sql: "id = ? AND status = 'uploading'", params: [id] };
  const discard = discardFiles(db, kind, where);
  const results = await db.batch([
    ...discard,
    db.prepare(`DELETE FROM ${table} WHERE ${where.sql}`).bind(...where.params),
  ]);
  await purge(env, returnedObjects(results.slice(0, discard.length)));
}

/** Süren yüklemeyi iptal eder: çok parçalı yükleme kapanır, dosyaları silinir, satır kalkar. */
export async function cancelMediaUpload(env: Bindings, kind: AnswerMediaKind, id: number): Promise<void> {
  const row = await uploadingRow(env.DB, kind, id);
  if (!row) return;
  await abortMultipartUploads(env, [row]);
  await removeUploadingRow(env, kind, id);
}

export interface CompletedVideo {
  video: AnswerVideoRow;
  /** Soru yayındaysa sayfası (önbellekten silinir). */
  publicPath: string | null;
}

export interface CompletedAudio {
  audio: AnswerAudioRow;
  publicPath: string | null;
}

/**
 * Yüklemeyi tamamlar: parçalar birleşir, dosyanın boyutu ve MP4 (videoda MP4, seste M4A) olduğu denetlenir. Soruda
 * bu arada hazır olmuş başka bir cevap dosyası varsa yükleme iptal edilir (409); yoksa dosya hazır olur.
 */
async function completeUpload(
  env: Bindings,
  kind: AnswerMediaKind,
  actor: string,
  id: number,
  partsValue: string,
): Promise<{ row: UploadingRow; readyAt: string; hasPoster: boolean; publicPath: string | null }> {
  const db = env.DB;
  const { table } = TABLES[kind];
  const noun = NOUNS[kind];
  const row = await uploadingRow(db, kind, id);
  if (!row?.upload_id) throw new HttpError(404, MISSING_UPLOAD);
  const fail = async (message: string): Promise<never> => {
    await cancelMediaUpload(env, kind, id);
    throw new HttpError(422, message);
  };
  const parts = parseUploadedParts(partsValue, videoPartCount(row.byte_size));
  if (!parts) return fail(`${noun} parçaları eksik; yeniden yükleyin.`);

  let size: number;
  try {
    const object = await env.UPLOADS.resumeMultipartUpload(row.key, row.upload_id).complete([...parts]);
    size = object.size;
  } catch (error) {
    console.warn(JSON.stringify({ msg: "media_complete_failed", kind, id, error: String(error) }));
    return fail(`${noun} parçaları birleştirilemedi; yeniden yükleyin.`);
  }
  const start = await env.UPLOADS.get(row.key, { range: { offset: 0, length: 12 } });
  const header = start ? new Uint8Array(await start.arrayBuffer()) : new Uint8Array();
  if (size !== row.byte_size || !isMp4Header(header)) {
    return fail(
      kind === "video"
        ? "Yüklenen dosya geçerli bir MP4 videosu değil."
        : "Yüklenen dosya geçerli bir M4A ses kaydı değil.",
    );
  }
  const hasPoster = row.poster_key ? (await env.UPLOADS.head(row.poster_key)) !== null : false;

  const now = nowIso();
  const poster = kind === "video" ? ", poster_key = CASE WHEN ? THEN poster_key ELSE NULL END" : "";
  const update = db
    .prepare(
      `UPDATE ${table} SET status = 'ready', ready_at = ?, upload_id = NULL${poster}
        WHERE id = ? AND status = 'uploading' AND ${NO_READY_MEDIA_SQL}`,
    )
    .bind(now, ...(kind === "video" ? [hasPoster ? 1 : 0] : []), id, row.question_id, row.question_id);
  const results = await db.batch([
    update,
    auditStatement(
      db,
      actor,
      kind === "video" ? "video.upload" : "audio.upload",
      table,
      id,
      { label: row.file_name || `Soru #${row.question_id}`, question: row.question_id },
      { sql: `EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND status = 'ready')`, params: [id] },
    ),
  ]);
  if ((results[0]?.meta.changes ?? 0) === 0) {
    const still = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND status = 'uploading'`).bind(id).first();
    if (still) {
      // Soruya bu arada (başka bir sekmede) başka bir cevap dosyası eklendi: bu yükleme ve dosyası silinir.
      await removeUploadingRow(env, kind, id);
      const existing = await existingAnswerMedia(db, row.question_id);
      throw new HttpError(409, ONE_FILE_MESSAGES[existing ?? kind]);
    }
    // Satır bu arada silinmiş (soru silindi ya da yükleme iptal edildi): birleşen dosya da silinir.
    await purge(env, [
      { bucket: "uploads", key: row.key },
      ...(row.poster_key ? [{ bucket: "uploads" as const, key: row.poster_key }] : []),
    ]);
    throw new HttpError(404, MISSING_UPLOAD);
  }
  const question = await db
    .prepare("SELECT id, slug, status FROM questions WHERE id = ?")
    .bind(row.question_id)
    .first<{ id: number; slug: string; status: QuestionStatus }>();
  return {
    row,
    readyAt: now,
    hasPoster,
    publicPath: question?.status === "published" ? publicPathFor(question) : null,
  };
}

export async function completeVideoUpload(
  env: Bindings,
  actor: string,
  id: number,
  partsValue: string,
): Promise<CompletedVideo> {
  const done = await completeUpload(env, "video", actor, id, partsValue);
  const video = await env.DB.prepare("SELECT * FROM answer_videos WHERE id = ?").bind(id).first<AnswerVideoRow>();
  if (!video) throw new HttpError(404, MISSING_UPLOAD);
  return { video, publicPath: done.publicPath };
}

export async function completeAudioUpload(
  env: Bindings,
  actor: string,
  id: number,
  partsValue: string,
): Promise<CompletedAudio> {
  const done = await completeUpload(env, "audio", actor, id, partsValue);
  const audio = await env.DB.prepare("SELECT * FROM answer_audios WHERE id = ?").bind(id).first<AnswerAudioRow>();
  if (!audio) throw new HttpError(404, MISSING_UPLOAD);
  return { audio, publicPath: done.publicPath };
}

/**
 * Hazır dosya, cevaplanmış sorunun cevabındaki tek içerik mi (metin, çözüm fotoğrafı ve YouTube videosu yok)? Öyleyse
 * silinmez: cevap boş kalırdı (cevaplarken de aynı kural: src/services/answers.ts, validateEdits). Koşul dosyanın
 * satırı üzerindedir ve silme sorgularının içinde değerlendirilir: arada başka bir sekmede cevabın metni silinse de
 * kural bozulmaz.
 */
function onlyContentSql(kind: AnswerMediaKind): string {
  const { table, other } = TABLES[kind];
  return `${table}.status = 'ready' AND EXISTS (
  SELECT 1 FROM questions q
   WHERE q.id = ${table}.question_id AND q.status IN ('published', 'private') AND trim(q.answer_md) = ''
     AND q.answer_video_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM question_images qi WHERE qi.question_id = q.id AND qi.kind = 'answer')
     AND NOT EXISTS (SELECT 1 FROM ${other} o WHERE o.question_id = q.id AND o.status = 'ready'))`;
}

function onlyContentMessage(kind: AnswerMediaKind): string {
  return `Bu ${kind === "video" ? "video" : "ses kaydı"} cevabın tek içeriği; silinirse cevap boş kalır. Önce cevaba metin ya da çözüm fotoğrafı ekleyip kaydedin.`;
}

/** Cevap dosyasını siler (hazır ya da yarıda kalmış). Silinen dosyanın sorusunu döner; dosya yoksa null. */
export async function deleteAnswerMedia(
  env: Bindings,
  kind: AnswerMediaKind,
  actor: string,
  id: number,
): Promise<{ questionId: number; publicPath: string | null } | null> {
  const db = env.DB;
  const { table, key } = TABLES[kind];
  const row = await db
    .prepare(
      `SELECT m.id, m.question_id, m.status, m.${key} AS key, m.upload_id, m.file_name,
              q.slug AS question_slug, q.status AS question_status
         FROM ${table} m JOIN questions q ON q.id = m.question_id WHERE m.id = ?`,
    )
    .bind(id)
    .first<{
      id: number;
      question_id: number;
      status: VideoStatus;
      key: string;
      upload_id: string | null;
      file_name: string;
      question_slug: string;
      question_status: QuestionStatus;
    }>();
  if (!row) return null;
  if (row.status === "uploading") await abortMultipartUploads(env, [row]);
  const where = { sql: `id = ? AND NOT (${onlyContentSql(kind)})`, params: [id] };
  const discard = discardFiles(db, kind, where);
  const results = await db.batch([
    ...discard,
    db.prepare(`DELETE FROM ${table} WHERE ${where.sql}`).bind(...where.params),
    auditStatement(
      db,
      actor,
      kind === "video" ? "video.delete" : "audio.delete",
      table,
      id,
      { label: row.file_name || `Soru #${row.question_id}`, question: row.question_id },
      PREVIOUS_CHANGED,
    ),
  ]);
  await purge(env, returnedObjects(results.slice(0, discard.length)));
  if ((results[discard.length]?.meta.changes ?? 0) === 0) {
    const kept = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).bind(id).first();
    if (kept) throw new HttpError(422, onlyContentMessage(kind));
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

export interface MediaListItem {
  kind: AnswerMediaKind;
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

/** Sıralamalar. İki tabloyu birleştiren sorguda sıralama sütunları ilk SELECT'teki adlarıyla (AS) anılır. */
export const VIDEO_ORDERS = {
  yeni: "created_at DESC, id DESC, kind",
  eski: "created_at, id, kind",
  buyuk: "byte_size DESC, id DESC, kind",
} as const;

export type VideoOrder = keyof typeof VIDEO_ORDERS;

export function isVideoOrder(value: string | undefined): value is VideoOrder {
  return value !== undefined && Object.hasOwn(VIDEO_ORDERS, value);
}

/** Cevap dosyaları sayfası: videolar ve ses kayıtları birlikte. */
export async function listAnswerMedia(db: D1Database, order: VideoOrder): Promise<MediaListItem[]> {
  const question = `q.id AS question_id, q.status AS question_status,
              substr(CASE WHEN q.public_body <> '' THEN q.public_body ELSE q.body END, 1, 140) AS question_text`;
  const rows = await db
    .prepare(
      `SELECT 'video' AS kind, v.id AS id, v.status AS status, v.byte_size AS byte_size, v.duration_ms AS duration_ms,
              v.file_name AS file_name, v.created_at AS created_at, v.ready_at AS ready_at, ${question}
         FROM answer_videos v JOIN questions q ON q.id = v.question_id
       UNION ALL
       SELECT 'audio' AS kind, a.id, a.status, a.byte_size, a.duration_ms, a.file_name, a.created_at, a.ready_at,
              ${question}
         FROM answer_audios a JOIN questions q ON q.id = a.question_id
        ORDER BY ${VIDEO_ORDERS[order]} LIMIT 500`,
    )
    .all<MediaListItem>();
  return rows.results;
}
