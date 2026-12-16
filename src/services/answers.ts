// Yönetim panelinde soruların cevaplanması, yayınlanması, reddedilmesi ve silinmesi.
//
// Kurallar:
//   * Öğrencinin özgün metni (body) hiçbir zaman değişmez; yayınlanacak metin (public_body) düzenlenebilir.
//   * Öğrenci fotoğrafları yalnız öğretmen "yayında göster" dediyse ve soru yayınlanırsa herkese açık
//     depoya (MEDIA) kopyalanır. Soru yayından kalkınca, reddedilince ya da silinince kopya silinir.
//   * E-posta bildirimi yalnız ilk cevapta (ya da redde) bir kez gönderilir; adres aynı toplu işlemde silinir.
//   * Kayıt sürüm denetimlidir: form açıldıktan sonra soru başka bir oturumda değiştirildiyse hiçbir şey yazılmaz.
//
// Depo (R2) ile veritabanı arasındaki sıra (ayrıntı: lib/storage.ts):
//   1. Yeni dosyalar (çözüm fotoğrafları, açık kopyalar) her denemede yeni, rastgele bir anahtarla ve önceden
//      "kullanılmazsa silinecek" diye işaretlenerek yazılır.
//   2. Veritabanı değişikliği tek toplu işlemde (batch) yazılır: yeni dosyaların işareti kaldırılır, artık
//      kullanılmayan eski dosyalar "silinecek" diye işaretlenir.
//   3. Başarıda eski dosyalar hemen silinir; sürüm çakışmasında yeni yazılanlar silinir. Arada kalan her şeyi
//      (hata, yarıda kalan istek) zamanlanmış görev tamamlar. Veritabanı hiçbir anda olmayan bir dosyayı göstermez.
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { decryptJson, randomBytes, toHex } from "../lib/crypto.ts";
import { errorText, nextVersion, type SqlGuard } from "../lib/db.ts";
import { enqueueEmailStatement } from "../lib/email.ts";
import { questionAnsweredEmail, questionRejectedEmail } from "../lib/email-templates.ts";
import { formatClock } from "../lib/format.ts";
import { ImageError, type SanitizedImage, sanitizeImage } from "../lib/images.ts";
import { markdownToText } from "../lib/markdown.ts";
import { putPublicObject } from "../lib/media.ts";
import {
  discardAnswerMediaStatements,
  discardCommentImageFilesStatements,
  discardImageFilesStatements,
  discardStatements,
  forgetStatements,
  purge,
  reserve,
  returnedObjects,
  type StoredObject,
} from "../lib/storage.ts";
import {
  type AnswerAudioRow,
  type AnswerVideoRow,
  abortMultipartUploads,
  loadQuestionAudio,
  loadQuestionVideo,
  questionMediaUploads,
} from "../lib/videos.ts";
import { LIMITS } from "../shared/limits.ts";
import type { QuestionStatus } from "../shared/status.ts";
import { excerpt, foldForSearch, slugify } from "../shared/text.ts";
import { notifyAad, trackingToken } from "./tracking.ts";

export type QuestionAction = "kaydet" | "yayinla" | "ozel" | "reddet" | "spam" | "sil" | "kaldir";

export const QUESTION_ACTIONS: readonly QuestionAction[] = [
  "kaydet",
  "yayinla",
  "ozel",
  "reddet",
  "spam",
  "sil",
  "kaldir",
];

export interface AdminQuestionRow {
  id: number;
  status: QuestionStatus;
  exam_id: number | null;
  topic_id: number | null;
  book_id: number | null;
  book_page: string;
  nickname: string;
  show_nickname: number;
  body: string;
  public_body: string;
  slug: string;
  answer_md: string;
  answer_video_id: number | null;
  answer_video_start: number | null;
  rejection_reason: string;
  tracking_hash: string;
  idempotency_key: string;
  notify_enc: string | null;
  answered_by: string;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
  published_at: string | null;
  like_count: number;
  dislike_count: number;
}

export interface AdminImageRow {
  id: number;
  kind: "question" | "answer";
  upload_key: string;
  media_key: string | null;
  content_type: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  byte_size: number;
  is_public: number;
  sort_order: number;
}

export interface QuestionEdits {
  publicBody: string;
  nickname: string;
  showNickname: boolean;
  examId: number | null;
  topicId: number | null;
  bookId: number | null;
  bookPage: string;
  answerMd: string;
  videoId: number | null;
  videoStart: number | null;
  rejectionReason: string;
  /** Yayında gösterilecek öğrenci fotoğraflarının kimlikleri. */
  publicImageIds: number[];
  /** Silinecek çözüm fotoğraflarının kimlikleri. */
  removeAnswerImageIds: number[];
  newAnswerImages: File[];
  /** Formun açıldığı andaki updated_at: arada başka biri değiştirdiyse kayıt reddedilir. */
  expectedUpdatedAt?: string;
}

export type ActionResult =
  | { ok: true; message: string; publicPath: string | null; previousPath: string | null; emailQueued: boolean }
  /** conflict: soru bu arada başka bir oturumda değiştirildi (HTTP 409); diğer hatalar form hatasıdır (422). */
  | { ok: false; errors: Record<string, string>; conflict?: boolean };

const CONFLICT_MESSAGE =
  "Bu soru, siz sayfayı açtıktan sonra başka bir oturumda değiştirildi; değişiklikleriniz kaydedilmedi. Cevabınızı bir kenara kopyalayıp sayfayı yenileyin.";
const MISSING_MESSAGE = "Soru bulunamadı; silinmiş olabilir.";

export interface LoadedAdminQuestion {
  question: AdminQuestionRow;
  images: AdminImageRow[];
  /** Hocanın yüklediği cevap dosyası: en çok biri var (video ya da ses kaydı). */
  video: AnswerVideoRow | null;
  audio: AnswerAudioRow | null;
}

export async function loadAdminQuestion(db: D1Database, id: number): Promise<LoadedAdminQuestion | null> {
  const question = await db.prepare("SELECT * FROM questions WHERE id = ?").bind(id).first<AdminQuestionRow>();
  if (!question) return null;
  const [images, video, audio] = await Promise.all([
    db
      .prepare("SELECT * FROM question_images WHERE question_id = ? ORDER BY kind DESC, sort_order, id")
      .bind(id)
      .all<AdminImageRow>(),
    loadQuestionVideo(db, id),
    loadQuestionAudio(db, id),
  ]);
  return { question, images: images.results, video, audio };
}

export function publicPathFor(question: { id: number; slug: string }): string {
  return question.slug ? `/sorular/${question.id}-${question.slug}` : `/sorular/${question.id}`;
}

function extensionFor(contentType: AdminImageRow["content_type"]): SanitizedImage["extension"] {
  return contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
}

/**
 * Yeni bir dosya anahtarı: rastgele ve tek kullanımlık. Aynı fotoğraf iki kez yüklense ya da iki oturum aynı anda
 * yayınlasa da anahtarlar çakışmaz (media_key UNIQUE) ve bir isteğin temizliği başka bir isteğin dosyasını silemez.
 */
function newKey(folder: "cevaplar" | "sorular", now: string, extension: SanitizedImage["extension"]): string {
  return `${folder}/${now.slice(0, 7).replace("-", "/")}/${toHex(randomBytes(16))}.${extension}`;
}

function validateEdits(
  edits: QuestionEdits,
  action: QuestionAction,
  existingAnswerImages: number,
  hasAnswerMedia: boolean,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (edits.publicBody.length > 3000) errors.public_body = "Soru metni en çok 3000 karakter olabilir.";
  if (action === "yayinla" && edits.publicBody.length === 0) errors.public_body = "Yayınlanacak soru metni boş olamaz.";
  if (edits.nickname.length > LIMITS.question.nicknameMax) errors.nickname = "Takma ad en çok 30 karakter olabilir.";
  if (edits.bookPage.length > LIMITS.question.bookPageMax) errors.book_page = "En çok 60 karakter.";
  if (edits.answerMd.length > LIMITS.answer.bodyMax)
    errors.answer_md = `Cevap en çok ${LIMITS.answer.bodyMax} karakter olabilir.`;
  if (edits.rejectionReason.length > LIMITS.answer.rejectionMax) {
    errors.rejection_reason = `Açıklama en çok ${LIMITS.answer.rejectionMax} karakter olabilir.`;
  }
  const answerImages = existingAnswerImages - edits.removeAnswerImageIds.length + edits.newAnswerImages.length;
  if (answerImages > LIMITS.answer.imagesMax)
    errors.answer_images = `En çok ${LIMITS.answer.imagesMax} çözüm fotoğrafı eklenebilir.`;
  if (
    (action === "yayinla" || action === "ozel") &&
    !edits.answerMd.trim() &&
    answerImages <= 0 &&
    edits.videoId === null &&
    !hasAnswerMedia
  ) {
    errors.answer_md = "Cevaplamak için metin, çözüm fotoğrafı, video ya da ses kaydı ekleyin.";
  }
  if (edits.videoStart !== null && edits.videoId === null)
    errors.video_start = "Başlangıç zamanı için önce bir video seçin.";
  return errors;
}

export async function applyQuestionAction(
  env: Bindings,
  config: AppConfig,
  actor: string,
  id: number,
  action: QuestionAction,
  edits: QuestionEdits | null,
): Promise<ActionResult> {
  const db = env.DB;
  const loaded = await loadAdminQuestion(db, id);
  if (!loaded) return { ok: false, errors: { _: MISSING_MESSAGE } };
  const { question, images } = loaded;
  const previousPath = question.status === "published" ? publicPathFor(question) : null;
  const now = nextVersion(question.updated_at);

  if (action === "sil" || action === "spam") {
    const uploads = await questionMediaUploads(db, id);
    const discard = [
      // Önce bütün dosyalar "silinecek" diye işaretlenir (arada eklenmiş olanlar dahil), sonra satırlar silinir. Cevap
      // dosyalarına hocanın yorumlara cevaplarının dosyaları da girer (aynı question_id).
      ...discardImageFilesStatements(db, { sql: "question_id = ?", params: [id] }, "all"),
      ...discardCommentImageFilesStatements(db, {
        sql: "comment_id IN (SELECT id FROM question_comments WHERE question_id = ?)",
        params: [id],
      }),
      ...discardAnswerMediaStatements(db, { sql: "question_id = ?", params: [id] }),
    ];
    // Sıra: işaretler, e-posta, fotoğraflar, videolar, ses kayıtları, yorumlar, soru, işlem kaydı. İstenmeyen olarak
    // işaretlenen soru silinmez; yorumları (fotoğraflarıyla) silinir.
    const changes = [
      db.prepare("DELETE FROM email_outbox WHERE question_id = ? AND status IN ('pending', 'stored')").bind(id),
      db.prepare("DELETE FROM question_images WHERE question_id = ?").bind(id),
      db.prepare("DELETE FROM answer_videos WHERE question_id = ?").bind(id),
      db.prepare("DELETE FROM answer_audios WHERE question_id = ?").bind(id),
      db.prepare("DELETE FROM question_comments WHERE question_id = ?").bind(id),
    ];
    const results = await db.batch([
      ...discard,
      ...changes,
      action === "sil"
        ? db.prepare("DELETE FROM questions WHERE id = ?").bind(id)
        : db
            .prepare(
              `UPDATE questions SET status = 'spam', notify_enc = NULL, published_at = NULL, search_text = '', updated_at = ?
                WHERE id = ?`,
            )
            .bind(now, id),
      auditStatement(
        db,
        actor,
        action === "sil" ? "question.delete" : "question.spam",
        "questions",
        id,
        {},
        PREVIOUS_CHANGED,
      ),
    ]);
    await purge(env, returnedObjects(results.slice(0, discard.length)));
    await abortMultipartUploads(env, uploads);
    if ((results[discard.length + changes.length]?.meta.changes ?? 0) === 0) {
      return { ok: false, errors: { _: MISSING_MESSAGE } };
    }
    return {
      ok: true,
      message:
        action === "sil"
          ? "Soru, fotoğrafları ve yorumları kalıcı olarak silindi."
          : "Soru istenmeyen olarak işaretlendi; fotoğrafları, cevap dosyası ve yorumları silindi.",
      publicPath: null,
      previousPath,
      emailQueued: false,
    };
  }

  if (action === "kaldir") {
    if (question.status !== "published") return { ok: false, errors: { _: "Soru zaten yayında değil." } };
    const stillPublished = "EXISTS (SELECT 1 FROM questions WHERE id = ? AND status = 'published')";
    const results = await db.batch([
      // Açık kopyalar "silinecek" diye işaretlenir ve satırlardan kaldırılır; hepsi aynı işlemin içinde.
      ...discardImageFilesStatements(db, { sql: `question_id = ? AND ${stillPublished}`, params: [id, id] }, "media"),
      db
        .prepare(`UPDATE question_images SET media_key = NULL WHERE question_id = ? AND ${stillPublished}`)
        .bind(id, id),
      db
        .prepare(
          `UPDATE questions SET status = 'private', published_at = NULL, search_text = '', updated_at = ?
            WHERE id = ? AND status = 'published'`,
        )
        .bind(now, id),
      auditStatement(db, actor, "question.unpublish", "questions", id, {}, PREVIOUS_CHANGED),
    ]);
    if ((results[2]?.meta.changes ?? 0) === 0) {
      return { ok: false, errors: { _: "Soru bu arada yayından kaldırılmış ya da silinmiş; sayfayı yenileyin." } };
    }
    await purge(env, returnedObjects(results.slice(0, 1)));
    return {
      ok: true,
      message: "Soru yayından kaldırıldı. Cevap, soran kişiye takip bağlantısında görünmeye devam ediyor.",
      publicPath: null,
      previousPath,
      emailQueued: false,
    };
  }

  if (!edits) return { ok: false, errors: { _: "Form verisi eksik." } };
  if (edits.expectedUpdatedAt && edits.expectedUpdatedAt !== question.updated_at) {
    return { ok: false, conflict: true, errors: { _: CONFLICT_MESSAGE } };
  }
  const answerImageCount = images.filter((image) => image.kind === "answer").length;
  const errors = validateEdits(edits, action, answerImageCount, loaded.video !== null || loaded.audio !== null);

  // Yeni çözüm fotoğrafları doğrulanır (henüz hiçbir şey yazılmadan).
  const sanitized: SanitizedImage[] = [];
  for (const [index, upload] of edits.newAnswerImages.entries()) {
    try {
      if (upload.size > LIMITS.question.imageMaxBytes) throw new ImageError("too_large", "Dosya çok büyük.");
      sanitized.push(sanitizeImage(new Uint8Array(await upload.arrayBuffer())));
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      errors.answer_images = `${index + 1}. çözüm fotoğrafı kullanılamıyor: ${error.message}`;
    }
  }
  if (edits.videoId !== null) {
    const video = await db
      .prepare("SELECT id, duration_seconds FROM videos WHERE id = ?")
      .bind(edits.videoId)
      .first<{ id: number; duration_seconds: number | null }>();
    if (!video) errors.video_id = "Seçilen video bulunamadı.";
    else if (video.duration_seconds && edits.videoStart !== null && edits.videoStart >= video.duration_seconds) {
      // Süre panelde girildiyse başlangıç videonun içinde olmalı; süre bilinmiyorsa yalnız biçim denetlenir.
      errors.video_start = `Başlangıç, videonun süresinden (${formatClock(video.duration_seconds)}) önce olmalı.`;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const nextStatus: QuestionStatus =
    action === "yayinla"
      ? "published"
      : action === "ozel"
        ? "private"
        : action === "reddet"
          ? "rejected"
          : question.status;
  const isPublic = nextStatus === "published";
  const answering = action === "yayinla" || action === "ozel";
  const firstAnswer = answering && question.answered_at === null;
  const slug = isPublic ? slugify(excerpt(edits.publicBody, 70), 70) : question.slug;
  const searchText = isPublic ? foldForSearch(`${edits.publicBody} ${markdownToText(edits.answerMd)}`) : "";
  // Öğrencinin haber beklediği olay (ilk cevap ya da bekleyen sorunun reddi) gerçekleşince adresi silinir;
  // öğrenci e-postaları kapalıysa (STUDENT_EMAIL=off) e-posta gönderilmeden silinir.
  const settlesNotify =
    question.notify_enc !== null && (firstAnswer || (action === "reddet" && question.status === "pending"));
  const notifies = settlesNotify && config.email.students;

  // Sürüm koşulu: soru satırı hâlâ okunduğu hâlde mi? Toplu işlemdeki bütün sorgular buna bağlıdır ve soru
  // satırını güncelleyen sorgu en sondadır. Arada başka bir kayıt olduysa hiçbir sorgu bir şey yazmaz ve son
  // sorgu 0 satır günceller. (Koşul eski sürüme bakar; yeni sürüm nextVersion ile her zaman ondan büyüktür.)
  // Cevabın tek içeriği yüklenen video ya da ses kaydıysa o dosya da kayıt anında yerinde olmalı (başka bir sekmede
  // silinmiş olabilir).
  const answerImagesAfter = answerImageCount - edits.removeAnswerImageIds.length + edits.newAnswerImages.length;
  const mediaOnly = answering && !edits.answerMd.trim() && answerImagesAfter <= 0 && edits.videoId === null;
  const onlyMedia = !mediaOnly
    ? null
    : loaded.video
      ? { table: "answer_videos", id: loaded.video.id }
      : loaded.audio
        ? { table: "answer_audios", id: loaded.audio.id }
        : null;
  const videoGuard = onlyMedia
    ? ` AND EXISTS (SELECT 1 FROM ${onlyMedia.table} WHERE id = ? AND status = 'ready')`
    : "";
  const videoParams = onlyMedia ? [onlyMedia.id] : [];
  const unchanged: SqlGuard = {
    sql: `EXISTS (SELECT 1 FROM questions WHERE id = ? AND updated_at = ?)${videoGuard}`,
    params: [id, question.updated_at, ...videoParams],
  };

  // 1) Plan: hangi dosyalar yazılacak, hangileri artık kullanılmayacak (henüz hiçbir şey yazılmadan).
  const publicSet = new Set(edits.publicImageIds);
  const removeSet = new Set(edits.removeAnswerImageIds);
  const fresh: StoredObject[] = [];
  const obsolete: StoredObject[] = [];
  const copies: { image: AdminImageRow; key: string }[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const image of images) {
    if (image.kind === "answer" && removeSet.has(image.id)) {
      obsolete.push({ bucket: "uploads", key: image.upload_key });
      if (image.media_key) obsolete.push({ bucket: "media", key: image.media_key });
      statements.push(
        db
          .prepare(`DELETE FROM question_images WHERE id = ? AND question_id = ? AND ${unchanged.sql}`)
          .bind(image.id, id, ...unchanged.params),
      );
      continue;
    }
    const flagged = image.kind === "answer" || publicSet.has(image.id);
    const shown = isPublic && flagged;
    let mediaKey = image.media_key;
    if (shown && !mediaKey) {
      mediaKey = newKey("sorular", now, extensionFor(image.content_type));
      copies.push({ image, key: mediaKey });
      fresh.push({ bucket: "media", key: mediaKey });
    } else if (!shown && mediaKey) {
      obsolete.push({ bucket: "media", key: mediaKey });
      mediaKey = null;
    }
    statements.push(
      db
        .prepare(
          `UPDATE question_images SET is_public = ?, media_key = ? WHERE id = ? AND question_id = ? AND ${unchanged.sql}`,
        )
        .bind(flagged ? 1 : 0, mediaKey, image.id, id, ...unchanged.params),
    );
  }
  let sortOrder = images
    .filter((image) => image.kind === "answer")
    .reduce((max, image) => Math.max(max, image.sort_order + 1), 0);
  const additions = sanitized.map((image) => ({
    image,
    uploadKey: newKey("cevaplar", now, image.extension),
    mediaKey: isPublic ? newKey("sorular", now, image.extension) : null,
  }));
  for (const { image, uploadKey, mediaKey } of additions) {
    fresh.push({ bucket: "uploads", key: uploadKey });
    if (mediaKey) fresh.push({ bucket: "media", key: mediaKey });
    statements.push(
      db
        .prepare(
          `INSERT INTO question_images (question_id, kind, upload_key, media_key, content_type, width, height, byte_size, is_public, sort_order, created_at)
           SELECT ?, 'answer', ?, ?, ?, ?, ?, ?, 1, ?, ? WHERE ${unchanged.sql}`,
        )
        .bind(
          id,
          uploadKey,
          mediaKey,
          image.contentType,
          image.width,
          image.height,
          image.bytes.length,
          sortOrder++,
          now,
          ...unchanged.params,
        ),
    );
  }

  // 2) Yeni dosyalar önce "kullanılmazsa silinecek" diye işaretlenir, sonra depoya yazılır. Buradan sonra bir hata
  //    olursa bu dosyaları zamanlanmış görev siler.
  await reserve(db, fresh);
  for (const { image, key } of copies) {
    const original = await env.UPLOADS.get(image.upload_key);
    if (!original) throw new Error(`Fotoğrafın asıl kopyası depoda bulunamadı: ${image.id}`);
    await putPublicObject(env.MEDIA, key, {
      bytes: new Uint8Array(await original.arrayBuffer()),
      contentType: image.content_type,
      extension: extensionFor(image.content_type),
      width: image.width,
      height: image.height,
    });
  }
  for (const { image, uploadKey, mediaKey } of additions) {
    await env.UPLOADS.put(uploadKey, image.bytes, {
      httpMetadata: { contentType: image.contentType },
      customMetadata: { kind: "answer" },
    });
    if (mediaKey) await putPublicObject(env.MEDIA, mediaKey, image);
  }
  statements.push(...forgetStatements(db, fresh, unchanged), ...discardStatements(db, obsolete, unchanged));

  // 3) E-posta bildirimi: kuyruğa yalnız bu kayıt gerçekten yazılırsa girer; adres soru satırında silinir.
  let emailQueued = false;
  if (notifies && question.notify_enc) {
    const payload = await decryptJson<{ email: string }>(
      config.hashSecret,
      question.notify_enc,
      notifyAad(question.tracking_hash),
    );
    if (payload?.email) {
      const token = await trackingToken(config, question.idempotency_key);
      const trackingUrl = `${config.origin}/soru-takip#${token}`;
      const nickname = edits.nickname || question.nickname;
      const mail =
        action === "reddet"
          ? questionRejectedEmail({ trackingUrl, reason: edits.rejectionReason, nickname })
          : questionAnsweredEmail({
              trackingUrl,
              publicUrl: isPublic ? `${config.origin}${publicPathFor({ id, slug })}` : null,
              nickname,
            });
      statements.push(
        await enqueueEmailStatement(
          db,
          config,
          {
            kind: action === "reddet" ? "question_rejected" : "question_answered",
            to: payload.email,
            questionId: id,
            ...mail,
          },
          unchanged,
        ),
      );
      emailQueued = true;
    }
  }

  // 4) İşlem kaydı ve en sonda, sürüm denetimiyle, soru satırı.
  const auditAction =
    action === "yayinla"
      ? "question.answer_public"
      : action === "ozel"
        ? "question.answer_private"
        : action === "reddet"
          ? "question.reject"
          : "question.save";
  statements.push(auditStatement(db, actor, auditAction, "questions", id, { status: nextStatus }, unchanged));
  statements.push(
    db
      .prepare(
        `UPDATE questions SET status = ?, public_body = ?, nickname = ?, show_nickname = ?, exam_id = ?, topic_id = ?,
                book_id = ?, book_page = ?, answer_md = ?, answer_video_id = ?, answer_video_start = ?,
                rejection_reason = ?, slug = ?, search_text = ?, updated_at = ?, answered_at = ?, answered_by = ?,
                published_at = ?, notify_enc = ${settlesNotify ? "NULL" : "notify_enc"}
          WHERE id = ? AND updated_at = ?${videoGuard}`,
      )
      .bind(
        nextStatus,
        edits.publicBody,
        edits.nickname,
        edits.showNickname ? 1 : 0,
        edits.examId,
        edits.topicId,
        edits.bookId,
        edits.bookPage,
        edits.answerMd,
        edits.videoId,
        edits.videoId === null ? null : edits.videoStart,
        edits.rejectionReason,
        slug,
        searchText,
        now,
        answering ? (question.answered_at ?? now) : question.answered_at,
        answering ? actor : question.answered_by,
        isPublic ? (question.status === "published" && question.published_at ? question.published_at : now) : null,
        id,
        question.updated_at,
        ...videoParams,
      ),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    // Kısıt hatası kesindir (hiçbir şey yazılmadı): yeni dosyalar hemen silinir. Diğer hatalarda (ör. bağlantı
    // koptu) işlemin yazılıp yazılmadığı bilinemez; dosyalara dokunulmaz, işareti kalanları bakım görevi siler.
    if (/FOREIGN KEY constraint failed/.test(errorText(error))) {
      await purge(env, fresh);
      return {
        ok: false,
        conflict: true,
        errors: {
          _: "Seçtiğiniz sınav, konu, kitap ya da video bu arada silinmiş. Sayfayı yenileyip tekrar deneyin.",
        },
      };
    }
    throw error;
  }
  if ((results.at(-1)?.meta.changes ?? 0) === 0) {
    await purge(env, fresh);
    const exists = await db.prepare("SELECT 1 FROM questions WHERE id = ?").bind(id).first();
    return exists
      ? { ok: false, conflict: true, errors: { _: CONFLICT_MESSAGE } }
      : { ok: false, errors: { _: MISSING_MESSAGE } };
  }
  // Kayıt yazıldı: artık hiçbir satırın göstermediği eski dosyalar silinir.
  await purge(env, obsolete);

  const messages: Record<QuestionAction, string> = {
    kaydet: "Değişiklikler kaydedildi.",
    yayinla: "Cevap kaydedildi ve soru sitede yayınlandı.",
    ozel: "Cevap kaydedildi. Yalnız soran kişi takip bağlantısıyla görebilir.",
    reddet: "Soru reddedildi. Açıklama, soran kişiye takip bağlantısında gösterilir.",
    spam: "",
    sil: "",
    kaldir: "",
  };
  return {
    ok: true,
    message: messages[action] + (emailQueued ? " Soran kişiye e-posta bildirimi gönderilecek." : ""),
    publicPath: isPublic ? publicPathFor({ id, slug }) : null,
    previousPath,
    emailQueued,
  };
}
