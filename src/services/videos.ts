// Cevap dosyalarının (video ve ses kaydı) panel işlemleri: yüklemeyi başlatma, parça ve kapak yükleme, tamamlama,
// iptal, silme ve liste. Akış (src/client/video-upload.ts): tarayıcı dosyayı çevirir → başlat (soruda başka cevap
// dosyası var mı, depoda yer var mı?) → kapak (yalnız video) → parçalar → tamamla. Depo kuralları src/lib/videos.ts
// başındaki açıklamada.
//
// Bir sorunun en çok bir cevap dosyası olur: hazır bir video ya da hazır bir ses kaydı (depo sahibinin kararı,
// 12 Aralık 2026). Yenisi eskisinin yerine geçmez; önce şimdiki silinir. Kural iki yerde denetlenir: yükleme başlarken
// (anlaşılır uyarı için) ve tamamlanırken, koşullu sorguyla (iki sekmeden aynı anda yükleme yapılsa da yalnız biri
// hazır olur; diğeri iptal edilir ve dosyası silinir).
//
// Hocanın bir yoruma cevabının dosyası da aynı yoldan yüklenir (hedef: yorum). Satırda comment_id dolu olur; question_id
// yorumun sorusudur. Kural aynıdır: bir yoruma en çok bir dosya.
//
// Depodaki boş yer de iki yerde denetlenir: yükleme başlarken (anlaşılır uyarı için) ve yüklemenin satırı yazılırken,
// koşullu sorguyla (storageRoomGuard): aynı anda başlayan iki yükleme ücretsiz alanı birlikte aşamaz.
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
  type StorageUsage,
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

/** Cevap dosyasının sahibi: sorunun kendisi (commentId null) ya da hocanın cevap verdiği yorum. */
export interface MediaTarget {
  questionId: number;
  commentId: number | null;
}

/** Hedefin dosyalarını seçen koşul (answer_videos ya da answer_audios üzerinde, tablo adı yazılmadan). */
function targetWhere(target: MediaTarget): SqlGuard {
  return target.commentId === null
    ? { sql: "question_id = ? AND comment_id IS NULL", params: [target.questionId] }
    : { sql: "comment_id = ?", params: [target.commentId] };
}

/** Soruda zaten bir cevap dosyası varken yeni yükleme başlatılırsa ya da tamamlanırsa. */
export const ONE_FILE_MESSAGES: Record<AnswerMediaKind, string> = {
  video: "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
  audio: "Bu sorunun zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
};

/** Yoruma cevapta zaten bir dosya varken. */
export const COMMENT_ONE_FILE_MESSAGES: Record<AnswerMediaKind, string> = {
  video: "Bu yoruma cevabınızın zaten bir videosu var. Yenisini eklemek için önce şimdikini silin.",
  audio: "Bu yoruma cevabınızın zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
};

function oneFileMessage(kind: AnswerMediaKind, target: MediaTarget): string {
  return (target.commentId === null ? ONE_FILE_MESSAGES : COMMENT_ONE_FILE_MESSAGES)[kind];
}

/** Hedefte (soruda ya da yoruma cevapta) hazır bir cevap dosyası varsa türü. */
export async function existingAnswerMedia(db: D1Database, target: MediaTarget): Promise<AnswerMediaKind | null> {
  const where = targetWhere(target);
  const row = await db
    .prepare(
      `SELECT 'video' AS kind FROM answer_videos WHERE ${where.sql} AND status = 'ready'
       UNION ALL
       SELECT 'audio' AS kind FROM answer_audios WHERE ${where.sql} AND status = 'ready'
       LIMIT 1`,
    )
    .bind(...where.params, ...where.params)
    .first<{ kind: AnswerMediaKind }>();
  return row?.kind ?? null;
}

/** Koşullu sorgularda: hedefte hazır bir cevap dosyası (video ya da ses kaydı) yok. */
function noReadyMedia(target: MediaTarget): SqlGuard {
  const where = targetWhere(target);
  return {
    sql: `NOT EXISTS (SELECT 1 FROM answer_videos WHERE ${where.sql} AND status = 'ready')
      AND NOT EXISTS (SELECT 1 FROM answer_audios WHERE ${where.sql} AND status = 'ready')`,
    params: [...where.params, ...where.params],
  };
}

/**
 * Yükleme formundaki hedef: yorum verildiyse yorumun kendisi (sorusu yorumdan okunur), yoksa soru. Yorum bulunamazsa
 * 404.
 */
export async function resolveMediaTarget(
  db: D1Database,
  input: { questionId: number; commentId: number | null },
): Promise<MediaTarget> {
  if (input.commentId === null) return { questionId: input.questionId, commentId: null };
  const comment = await db
    .prepare("SELECT question_id FROM question_comments WHERE id = ?")
    .bind(input.commentId)
    .first<{ question_id: number }>();
  // Yorum, ekrandaki soruya ait olmalı (sayfa eskiyse ya da istek elle yazıldıysa yanlış hedefe dosya eklenmesin).
  if (!comment || comment.question_id !== input.questionId) {
    throw new HttpError(404, "Yorum bulunamadı; silinmiş olabilir.");
  }
  return { questionId: comment.question_id, commentId: input.commentId };
}

interface UploadingRow {
  id: number;
  question_id: number;
  comment_id: number | null;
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
      `SELECT id, question_id, comment_id, ${key} AS key, ${poster}, upload_id, byte_size, file_name
         FROM ${table} WHERE id = ? AND status = 'uploading'`,
    )
    .bind(id)
    .first<UploadingRow>();
}

function discardFiles(db: D1Database, kind: AnswerMediaKind, where: SqlGuard) {
  return kind === "video" ? discardVideoFilesStatements(db, where) : discardAudioFilesStatements(db, where);
}

/** Depo sayımı: kovalardaki dosyaların toplamı ve sayımın başladığı an. */
interface StorageCount {
  usage: StorageUsage;
  /** Sayıma başlamadan önceki an: bundan sonra tamamlanan yüklemeler listede olmayabilir. */
  countedAt: string;
}

async function countStorage(env: Bindings): Promise<StorageCount> {
  const countedAt = nowIso();
  return { usage: await storageUsage(env), countedAt };
}

/**
 * Yüklemenin satırını yazan sorgunun koşulu: kovalardaki dosyalar (yükleme başında sayıldı), süren yüklemeler, sayım
 * başladıktan sonra tamamlananlar ve bu dosya ücretsiz alanı aşmıyor. Süren yüklemeler satırı yazan sorguda sayılır:
 * aynı anda başlayan iki yükleme alanı birlikte aşamaz. Sayım sırasında tamamlanan yükleme hem listede hem burada
 * sayılabilir (fazla sayım; koşul tutmazsa depo yeniden sayılır), hiçbirinde sayılmaması olmaz.
 */
function storageRoomGuard(count: StorageCount, size: number): SqlGuard {
  const listed = count.usage.usedBytes - count.usage.uploadingBytes;
  return {
    sql: `? + ?
      + (SELECT COALESCE(SUM(byte_size), 0) FROM answer_videos WHERE status = 'uploading' OR ready_at >= ?)
      + (SELECT COALESCE(SUM(byte_size), 0) FROM answer_audios WHERE status = 'uploading' OR ready_at >= ?) <= ?`,
    params: [listed, size, count.countedAt, count.countedAt, STORAGE_LIMIT_BYTES],
  };
}

function noRoom(kind: AnswerMediaKind, size: number, usage: StorageUsage): HttpError {
  return new HttpError(
    422,
    `Depoda yer yok: ${kind === "video" ? "video" : "ses kaydı"} ${formatBytes(size)}, boş alan ${formatBytes(storageFree(usage))}. ` +
      "Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açabilirsiniz.",
  );
}

/**
 * Yüklemenin satırını depoda yer varsa yazar ve kimliğini döner. Koşul tutmazsa (bu arada başka bir yükleme başladı ya
 * da sayım sırasında biten yükleme iki kez sayıldı) depo yeniden sayılır: yer yoksa uyarılır, varsa bir kez daha denenir.
 */
async function insertWithRoom(
  env: Bindings,
  kind: AnswerMediaKind,
  size: number,
  first: StorageCount,
  insert: (room: SqlGuard) => D1PreparedStatement,
): Promise<number> {
  let count = first;
  for (let attempt = 0; ; attempt += 1) {
    const row = await insert(storageRoomGuard(count, size)).first<{ id: number }>();
    if (row) return row.id;
    count = await countStorage(env);
    if (attempt >= 1 || count.usage.usedBytes + size > STORAGE_LIMIT_BYTES) throw noRoom(kind, size, count.usage);
  }
}

/** Hedefin (soru ya da yorum) satırı eklenemedi: bu arada silinmiş. */
function missingTarget(target: MediaTarget): HttpError {
  return new HttpError(
    404,
    target.commentId === null ? "Soru bulunamadı; silinmiş olabilir." : "Yorum bulunamadı; silinmiş olabilir.",
  );
}

/**
 * Yükleme başlamadan önceki denetimler: soru (ve yorum), dosyanın bilgileri, hedefte başka cevap dosyası ve depodaki
 * boş yer. Depo sayımı döner: yüklemenin satırı yazılırken yer yeniden denetlenir (insertWithRoom).
 */
async function checkStart(
  env: Bindings,
  kind: AnswerMediaKind,
  target: MediaTarget,
  size: number,
  factsError: string | null,
): Promise<StorageCount> {
  const db = env.DB;
  const question = await db
    .prepare(
      `SELECT q.status, (? IS NULL OR EXISTS (
                SELECT 1 FROM question_comments c WHERE c.id = ? AND c.question_id = q.id)) AS has_target
         FROM questions q WHERE q.id = ?`,
    )
    .bind(target.commentId, target.commentId, target.questionId)
    .first<{ status: QuestionStatus; has_target: number }>();
  if (question?.has_target !== 1) throw missingTarget(target);
  if (question.status === "spam") {
    throw new HttpError(
      422,
      `İstenmeyen olarak işaretlenmiş soruya ${kind === "video" ? "video" : "ses kaydı"} eklenemez.`,
    );
  }
  if (factsError) throw new HttpError(422, factsError);
  const existing = await existingAnswerMedia(db, target);
  if (existing) throw new HttpError(409, oneFileMessage(existing, target));

  const count = await countStorage(env);
  if (count.usage.usedBytes + size > STORAGE_LIMIT_BYTES) throw noRoom(kind, size, count.usage);
  return count;
}

export interface StartInput extends VideoFacts {
  target: MediaTarget;
  fileName: string;
}

export interface StartedUpload {
  id: number;
  partBytes: number;
  parts: number;
}

/** Video yüklemesini başlatır: denetimlerden sonra çok parçalı yükleme açılır. */
export async function startVideoUpload(env: Bindings, input: StartInput): Promise<StartedUpload> {
  const count = await checkStart(env, "video", input.target, input.size, videoFactsError(input));
  const keys = newVideoKeys();
  const upload = await env.UPLOADS.createMultipartUpload(keys.video, {
    httpMetadata: { contentType: "video/mp4" },
  });
  try {
    const id = await insertWithRoom(env, "video", input.size, count, (room) =>
      env.DB.prepare(
        `INSERT INTO answer_videos (question_id, comment_id, status, video_key, poster_key, upload_id, byte_size,
                                    duration_ms, width, height, file_name)
         SELECT ?, ?, 'uploading', ?, ?, ?, ?, ?, ?, ?, ? WHERE ${room.sql} RETURNING id`,
      ).bind(
        input.target.questionId,
        input.target.commentId,
        keys.video,
        keys.poster,
        upload.uploadId,
        input.size,
        input.durationMs,
        input.width,
        input.height,
        input.fileName.slice(0, 200),
        ...room.params,
      ),
    );
    return { id, partBytes: VIDEO_PART_BYTES, parts: videoPartCount(input.size) };
  } catch (error) {
    await abortMultipartUploads(env, [{ key: keys.video, upload_id: upload.uploadId }]);
    // Soru (ya da yorum) bu arada silindiyse yabancı anahtar hatası: kullanıcıya anlaşılır bir yanıt.
    if (String(error).includes("FOREIGN KEY")) throw missingTarget(input.target);
    throw error;
  }
}

export interface AudioStartInput extends AudioFacts {
  target: MediaTarget;
  fileName: string;
}

/** Ses kaydı yüklemesini başlatır. Kayıt küçüktür (çoğu zaman tek parça); yükleme yolu videonunkiyle aynıdır. */
export async function startAudioUpload(env: Bindings, input: AudioStartInput): Promise<StartedUpload> {
  const count = await checkStart(env, "audio", input.target, input.size, audioFactsError(input));
  const key = newAudioKey();
  const upload = await env.UPLOADS.createMultipartUpload(key, { httpMetadata: { contentType: "audio/mp4" } });
  try {
    const id = await insertWithRoom(env, "audio", input.size, count, (room) =>
      env.DB.prepare(
        `INSERT INTO answer_audios (question_id, comment_id, status, audio_key, upload_id, byte_size, duration_ms,
                                    file_name)
         SELECT ?, ?, 'uploading', ?, ?, ?, ?, ? WHERE ${room.sql} RETURNING id`,
      ).bind(
        input.target.questionId,
        input.target.commentId,
        key,
        upload.uploadId,
        input.size,
        input.durationMs,
        input.fileName.slice(0, 200),
        ...room.params,
      ),
    );
    return { id, partBytes: VIDEO_PART_BYTES, parts: videoPartCount(input.size) };
  } catch (error) {
    await abortMultipartUploads(env, [{ key, upload_id: upload.uploadId }]);
    if (String(error).includes("FOREIGN KEY")) throw missingTarget(input.target);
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
  /** Dosya sitede görünüyor mu (soru, yoruma cevabın dosyasıysa yorum da yayında). */
  visible: boolean;
}

export interface CompletedAudio {
  audio: AnswerAudioRow;
  publicPath: string | null;
  visible: boolean;
}

/** Dosyanın etiketi (işlem kaydı ve liste): dosya adı ya da hedefi. */
function mediaLabel(row: { file_name: string; question_id: number; comment_id: number | null }): string {
  if (row.file_name) return row.file_name;
  return row.comment_id === null ? `Soru #${row.question_id}` : `Yorum #${row.comment_id}`;
}

/**
 * Yüklemeyi tamamlar: parçalar birleşir, dosyanın boyutu ve MP4 (videoda MP4, seste M4A) olduğu denetlenir. Hedefte
 * bu arada hazır olmuş başka bir cevap dosyası varsa yükleme iptal edilir (409); yoksa dosya hazır olur.
 */
async function completeUpload(
  env: Bindings,
  kind: AnswerMediaKind,
  actor: string,
  id: number,
  partsValue: string,
): Promise<{ row: UploadingRow; readyAt: string; hasPoster: boolean; publicPath: string | null; visible: boolean }> {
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
  const target: MediaTarget = { questionId: row.question_id, commentId: row.comment_id };
  const free = noReadyMedia(target);
  const poster = kind === "video" ? ", poster_key = CASE WHEN ? THEN poster_key ELSE NULL END" : "";
  const update = db
    .prepare(
      `UPDATE ${table} SET status = 'ready', ready_at = ?, upload_id = NULL${poster}
        WHERE id = ? AND status = 'uploading' AND ${free.sql}`,
    )
    .bind(now, ...(kind === "video" ? [hasPoster ? 1 : 0] : []), id, ...free.params);
  const results = await db.batch([
    update,
    auditStatement(
      db,
      actor,
      kind === "video" ? "video.upload" : "audio.upload",
      table,
      id,
      {
        label: mediaLabel(row),
        question: row.question_id,
        ...(row.comment_id === null ? {} : { comment: row.comment_id }),
      },
      { sql: `EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND status = 'ready')`, params: [id] },
    ),
  ]);
  if ((results[0]?.meta.changes ?? 0) === 0) {
    const still = await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND status = 'uploading'`).bind(id).first();
    if (still) {
      // Hedefe bu arada (başka bir sekmede) başka bir cevap dosyası eklendi: bu yükleme ve dosyası silinir.
      await removeUploadingRow(env, kind, id);
      const existing = await existingAnswerMedia(db, target);
      throw new HttpError(409, oneFileMessage(existing ?? kind, target));
    }
    // Satır bu arada silinmiş (soru silindi ya da yükleme iptal edildi): birleşen dosya da silinir.
    await purge(env, [
      { bucket: "uploads", key: row.key },
      ...(row.poster_key ? [{ bucket: "uploads" as const, key: row.poster_key }] : []),
    ]);
    throw new HttpError(404, MISSING_UPLOAD);
  }
  const question = await db
    .prepare(
      `SELECT q.id, q.slug, q.status, (? IS NULL OR EXISTS (
                SELECT 1 FROM question_comments c
                 WHERE c.id = ? AND c.status = 'published' AND (c.parent_id IS NULL OR EXISTS (
                       SELECT 1 FROM question_comments r WHERE r.id = c.parent_id AND r.status = 'published')))) AS shown
         FROM questions q WHERE q.id = ?`,
    )
    .bind(row.comment_id, row.comment_id, row.question_id)
    .first<{ id: number; slug: string; status: QuestionStatus; shown: number }>();
  const published = question?.status === "published";
  return {
    row,
    readyAt: now,
    hasPoster,
    publicPath: published && question ? publicPathFor(question) : null,
    visible: published && question?.shown === 1,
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
  return { video, publicPath: done.publicPath, visible: done.visible };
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
  return { audio, publicPath: done.publicPath, visible: done.visible };
}

/**
 * Hazır dosya, cevaplanmış sorunun cevabındaki tek içerik mi (metin, çözüm fotoğrafı ve YouTube videosu yok)? Öyleyse
 * silinmez: cevap boş kalırdı (cevaplarken de aynı kural: src/services/answers.ts, validateEdits). Koşul dosyanın
 * satırı üzerindedir ve silme sorgularının içinde değerlendirilir: arada başka bir sekmede cevabın metni silinse de
 * kural bozulmaz. Yoruma cevabın dosyası bu kurala girmez: dosya silinince yalnız yoruma cevap (varsa yazısıyla) kalır.
 */
function onlyContentSql(kind: AnswerMediaKind): string {
  const { table, other } = TABLES[kind];
  return `${table}.comment_id IS NULL AND ${table}.status = 'ready' AND EXISTS (
  SELECT 1 FROM questions q
   WHERE q.id = ${table}.question_id AND q.status IN ('published', 'private') AND trim(q.answer_md) = ''
     AND q.answer_video_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM question_images qi WHERE qi.question_id = q.id AND qi.kind = 'answer')
     AND NOT EXISTS (SELECT 1 FROM ${other} o WHERE o.question_id = q.id AND o.comment_id IS NULL AND o.status = 'ready'))`;
}

function onlyContentMessage(kind: AnswerMediaKind): string {
  return `Bu ${kind === "video" ? "video" : "ses kaydı"} cevabın tek içeriği; silinirse cevap boş kalır. Önce cevaba metin ya da çözüm fotoğrafı ekleyip kaydedin.`;
}

/**
 * Cevap dosyasını siler (hazır ya da yarıda kalmış). Silinen dosyanın sorusunu (yoruma cevabın dosyasıysa yorumu da)
 * döner; dosya yoksa null.
 */
export async function deleteAnswerMedia(
  env: Bindings,
  kind: AnswerMediaKind,
  actor: string,
  id: number,
): Promise<{ questionId: number; commentId: number | null; publicPath: string | null } | null> {
  const db = env.DB;
  const { table, key } = TABLES[kind];
  const row = await db
    .prepare(
      `SELECT m.id, m.question_id, m.comment_id, m.status, m.${key} AS key, m.upload_id, m.file_name,
              q.slug AS question_slug, q.status AS question_status
         FROM ${table} m JOIN questions q ON q.id = m.question_id WHERE m.id = ?`,
    )
    .bind(id)
    .first<{
      id: number;
      question_id: number;
      comment_id: number | null;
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
      {
        label: mediaLabel(row),
        question: row.question_id,
        ...(row.comment_id === null ? {} : { comment: row.comment_id }),
      },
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
    commentId: row.comment_id,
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
  /** Hocanın bir yoruma cevabının dosyasıysa yorum. */
  comment_id: number | null;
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
              v.file_name AS file_name, v.created_at AS created_at, v.ready_at AS ready_at,
              v.comment_id AS comment_id, ${question}
         FROM answer_videos v JOIN questions q ON q.id = v.question_id
       UNION ALL
       SELECT 'audio' AS kind, a.id, a.status, a.byte_size, a.duration_ms, a.file_name, a.created_at, a.ready_at,
              a.comment_id, ${question}
         FROM answer_audios a JOIN questions q ON q.id = a.question_id
        ORDER BY ${VIDEO_ORDERS[order]} LIMIT 500`,
    )
    .all<MediaListItem>();
  return rows.results;
}
