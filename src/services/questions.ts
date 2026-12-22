// Öğrenci tarafındaki soru iş akışı: gönderme, takip, silme ve durum sorgusu.
//
// Takip bağlantısı: formdaki tekrar gönderim anahtarından HMAC ile türetilir (./tracking.ts). Böylece aynı
// form iki kez gönderilirse (sayfa yenileme, çift tıklama) soru ikinci kez kaydedilmez ve kullanıcı aynı
// bağlantıyı yeniden görür. Veritabanında bağlantının yalnız SHA-256 özeti durur.
import type { Bindings } from "../bindings.ts";
import { type AppConfig, isEmail } from "../config.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { encryptJson, randomBytes, sha256Hex, toHex } from "../lib/crypto.ts";
import { errorText, nowIso, type SqlGuard } from "../lib/db.ts";
import { enqueueEmailStatement } from "../lib/email.ts";
import { newQuestionEmail } from "../lib/email-templates.ts";
import { ImageError, type SanitizedImage, sanitizeImage } from "../lib/images.ts";
import { signedImageUrl } from "../lib/media.ts";
import type { Settings } from "../lib/settings.ts";
import {
  discardAnswerMediaStatements,
  discardCommentImageFilesStatements,
  discardImageFilesStatements,
  forgetStatements,
  purge,
  reserve,
  returnedObjects,
  type StoredObject,
} from "../lib/storage.ts";
import {
  COOKIELESS_LIMIT_MESSAGE,
  exceededLimit,
  type FilledLimit,
  logSubmissionStatement,
  readRecentSubmissions,
  recentSubmissions,
  recentSubmissionsStatement,
  underDailyLimits,
} from "../lib/submission-log.ts";
import { abortMultipartUploads, questionMediaUploads, signedMediaUrl } from "../lib/videos.ts";
import {
  checkVisitorPhotos,
  photoBytes,
  photoLimitError,
  photoRoomGuard,
  QUESTION_PHOTO_PREFIX,
  readVisitorPhotoBytes,
  visitorPhotoBytesStatement,
} from "../lib/visitor-photos.ts";
import { createContentFilter } from "../shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../shared/content-filter-data.ts";
import { CONSENT_VERSION, LIMITS } from "../shared/limits.ts";
import type { QuestionStatus } from "../shared/status.ts";
import { excerpt } from "../shared/text.ts";
import { notifyAad, trackingToken } from "./tracking.ts";

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export interface QuestionInput {
  examSlug: string;
  body: string;
  bookSlug: string;
  bookPage: string;
  nickname: string;
  email: string;
  consent: boolean;
}

export interface SubmitContext {
  env: Bindings;
  config: AppConfig;
  settings: Settings;
  idempotencyKey: string;
  ipHash: string | null;
  deviceHash: string | null;
  files: File[];
  nowMs?: number;
}

export type SubmitResult =
  | { kind: "created"; token: string; createdAt: string; excerpt: string; notify: boolean }
  | { kind: "repeated"; token: string; createdAt: string; excerpt: string }
  | { kind: "invalid"; errors: Record<string, string> }
  | { kind: "limited"; message: string }
  | { kind: "closed" };

/** Fotoğraf doğrulama hatalarının öğrenciye gösterilen açıklamaları (soru ve yorum formu). */
export const IMAGE_MESSAGES: Record<string, string> = {
  unsupported: "yalnız JPEG, PNG veya WebP fotoğraf yüklenebilir",
  corrupt: "dosya bozuk görünüyor",
  too_large: "dosya çok büyük",
  too_small: "fotoğraf çok küçük",
  too_many_pixels: "fotoğrafın çözünürlüğü çok yüksek",
};

export function filterFor(settings: Settings) {
  return createContentFilter(CONTENT_FILTER_DATA, settings.moderation.extraWords);
}

/** Takma adın kuralları (soru ve yorum formu): boşsa hata yok. Hata varsa açıklaması döner. */
export function nicknameError(
  nickname: string,
  filter: ReturnType<typeof filterFor>,
  limits: { nicknameMin: number; nicknameMax: number } = LIMITS.question,
): string | null {
  if (!nickname) return null;
  if (nickname.length < limits.nicknameMin || nickname.length > limits.nicknameMax) {
    return `Takma ad ${limits.nicknameMin}-${limits.nicknameMax} karakter olmalı.`;
  }
  if (/[@/\\<>]|https?:|www\./i.test(nickname) || nickname.includes("\n")) {
    return "Takma ad bağlantı, e-posta ya da özel karakter içeremez.";
  }
  if (filter.contains(nickname)) return "Takma adda uygunsuz bir ifade var.";
  return null;
}

function validateText(input: QuestionInput, settings: Settings): Record<string, string> {
  const errors: Record<string, string> = {};
  const filter = filterFor(settings);
  const { bodyMin, bodyMax, bookPageMax } = LIMITS.question;

  if (input.body.length < bodyMin) errors.soru = `Sorun en az ${bodyMin} karakter olmalı.`;
  else if (input.body.length > bodyMax) errors.soru = `Sorun en çok ${bodyMax} karakter olabilir.`;
  else if (filter.contains(input.body)) errors.soru = "Sorunda uygunsuz bir ifade var. Lütfen düzeltip tekrar gönder.";

  const nickname = nicknameError(input.nickname, filter);
  if (nickname) errors.takma_ad = nickname;
  if (input.bookPage.length > bookPageMax) errors.sayfa = `En çok ${bookPageMax} karakter yazabilirsin.`;
  else if (input.bookPage.includes("\n")) errors.sayfa = "Tek satır olmalı.";
  else if (input.bookPage && filter.contains(input.bookPage)) errors.sayfa = "Bu alanda uygunsuz bir ifade var.";

  // Adres kayıtta küçük harfe çevrilir; "Ali@Gmail.com" gibi yazımlar da geçerlidir.
  if (input.email && (input.email.length > LIMITS.emailMax || !isEmail(input.email.toLowerCase()))) {
    errors.eposta = "Geçerli bir e-posta adresi yaz ya da alanı boş bırak.";
  }
  if (!input.consent) errors.onay = "Devam etmek için aydınlatma metnini okuduğunu onaylamalısın.";
  return errors;
}

async function processImages(files: File[]): Promise<{ images: SanitizedImage[]; error?: string }> {
  const { imagesMax, imageMaxBytes } = LIMITS.question;
  if (files.length > imagesMax) return { images: [], error: `En çok ${imagesMax} fotoğraf ekleyebilirsin.` };
  const images: SanitizedImage[] = [];
  for (const [index, file] of files.entries()) {
    if (file.size > imageMaxBytes) {
      return { images: [], error: `${index + 1}. fotoğraf çok büyük (en çok ${imageMaxBytes / 1024 / 1024} MB).` };
    }
    try {
      images.push(sanitizeImage(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      if (error instanceof ImageError) {
        return {
          images: [],
          error: `${index + 1}. fotoğraf yüklenemedi: ${IMAGE_MESSAGES[error.code] ?? error.message}.`,
        };
      }
      throw error;
    }
  }
  return { images };
}

async function existingByKey(db: D1Database, idempotencyKey: string) {
  return db
    .prepare("SELECT id, body, created_at FROM questions WHERE idempotency_key = ?")
    .bind(idempotencyKey)
    .first<{ id: number; body: string; created_at: string }>();
}

function isUniqueViolation(error: unknown): boolean {
  return /UNIQUE constraint failed/i.test(errorText(error));
}

/** Günlük soru sınırı dolunca gösterilen uyarı. */
function questionLimitResult(which: FilledLimit, settings: Settings): SubmitResult {
  const messages: Record<FilledLimit, string> = {
    device: `Bir günde en çok ${settings.questions.perDevicePerDay} soru gönderebilirsin. Yarın yeni sorularını bekliyorum.`,
    cookieless: COOKIELESS_LIMIT_MESSAGE,
    ip: "Bu internet bağlantısından bugün çok sayıda soru gönderildi. Lütfen yarın tekrar dene.",
  };
  return { kind: "limited", message: messages[which] };
}

export async function submitQuestion(input: QuestionInput, ctx: SubmitContext): Promise<SubmitResult> {
  const { env, config, settings } = ctx;
  const db = env.DB;
  if (!settings.questions.open) return { kind: "closed" };

  const previous = await existingByKey(db, ctx.idempotencyKey);
  if (previous) {
    return {
      kind: "repeated",
      token: await trackingToken(config, ctx.idempotencyKey),
      createdAt: previous.created_at,
      excerpt: excerpt(previous.body, 120),
    };
  }

  const errors = validateText(input, settings);
  const [exam, book] = await db.batch<{ id: number; name: string }>([
    db.prepare("SELECT id, name FROM exams WHERE slug = ? AND is_active = 1").bind(input.examSlug),
    db.prepare("SELECT id, title AS name FROM books WHERE slug = ? AND status = 'published'").bind(input.bookSlug),
  ]);
  const examId = exam?.results[0]?.id ?? null;
  const examName = exam?.results[0]?.name ?? "";
  const bookId = book?.results[0]?.id ?? null;
  if (input.examSlug && examId === null) errors.sinav = "Listeden bir sınav seç.";
  if (input.bookSlug && bookId === null) errors.kitap = "Listeden bir kitap seç.";
  if (Object.keys(errors).length > 0) return { kind: "invalid", errors };

  const nowMs = ctx.nowMs ?? Date.now();
  // Sınır gönderim kaydından sayılır: soran kişi sorusunu silse de gönderimi o gün sayılır (src/lib/submission-log.ts).
  // Burada fotoğraflar yüklenmeden uyarmak için bakılır; asıl denetim soruyu yazan toplu işlemdedir.
  const recent = await recentSubmissions(db, "question", ctx.deviceHash, ctx.ipHash, nowMs);
  const exceeded = exceededLimit(recent, ctx.deviceHash, settings.questions);
  if (exceeded) return questionLimitResult(exceeded, settings);

  const processed = await processImages(ctx.files);
  if (processed.error) return { kind: "invalid", errors: { fotograf: processed.error } };
  const photoError = await checkVisitorPhotos(db, processed.images, settings.questions, nowMs);
  if (photoError) return { kind: "invalid", errors: { fotograf: photoError } };

  const createdAt = nowIso(nowMs);
  const month = createdAt.slice(0, 7).replace("-", "/");
  const uploads = processed.images.map((image) => ({
    image,
    key: `${QUESTION_PHOTO_PREFIX}${month}/${toHex(randomBytes(16))}.${image.extension}`,
  }));

  const token = await trackingToken(config, ctx.idempotencyKey);
  const trackingHash = await sha256Hex(token);
  const notifyEnc = input.email
    ? await encryptJson(config.hashSecret, { email: input.email.toLowerCase() }, notifyAad(trackingHash))
    : null;

  // Fotoğraflar önce "kullanılmazsa silinecek" diye işaretlenir, sonra depoya yazılır; soruyu kaydeden toplu işlem
  // işareti kaldırır. Kayıt yazılamazsa (hata, yarıda kalan istek) dosyaları zamanlanmış görev siler.
  const stored: StoredObject[] = uploads.map(({ key }) => ({ bucket: "uploads", key }));
  await reserve(db, stored, nowMs);
  await Promise.all(
    uploads.map(({ image, key }) =>
      env.UPLOADS.put(key, image.bytes, {
        httpMetadata: { contentType: image.contentType },
        customMetadata: { kind: "question" },
      }),
    ),
  );

  // Soru yalnız günlük sınırlar ve fotoğrafların payı bu toplu işlemde hâlâ izin veriyorsa yazılır; aynı anda gelen
  // gönderimler sınırı birlikte aşamaz. Sınırı ölçen iki sorgu soruyu yazan sorgudan hemen önce aynı işlemde çalışır:
  // soru yazılmazsa hangi sınırın dolduğunu söyler. Diğer sorgular sorunun bu işlemde yazılmasına bağlıdır. Aynı anahtarlı
  // soru zaten varsa koşul ne olursa olsun yazma denenir ve tekrar gönderim kısıtı bütün işlemi geri alır; böylece
  // "written" yalnız bu işlemin yazdığı soruyu gösterir.
  const adding = photoBytes(processed.images);
  const limits = underDailyLimits("question", ctx.deviceHash, ctx.ipHash, settings.questions, nowMs);
  const room = photoRoomGuard(adding, settings.questions, nowMs);
  const written: SqlGuard = {
    sql: "EXISTS (SELECT 1 FROM questions WHERE idempotency_key = ?)",
    params: [ctx.idempotencyKey],
  };
  const statements: D1PreparedStatement[] = [
    recentSubmissionsStatement(db, "question", ctx.deviceHash, ctx.ipHash, nowMs),
    visitorPhotoBytesStatement(db, nowMs),
    db
      .prepare(
        `INSERT INTO questions (status, exam_id, book_id, book_page, nickname, show_nickname, body, public_body,
                                tracking_hash, idempotency_key, notify_enc, consent_version, created_at, updated_at)
         SELECT 'pending', ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (${limits.sql} AND ${room.sql}) OR ${written.sql}`,
      )
      .bind(
        examId,
        bookId,
        input.bookPage,
        input.nickname,
        input.body,
        input.body,
        trackingHash,
        ctx.idempotencyKey,
        notifyEnc,
        CONSENT_VERSION,
        createdAt,
        createdAt,
        ...limits.params,
        ...room.params,
        ...written.params,
      ),
    ...uploads.map(({ image, key }, index) =>
      db
        .prepare(
          `INSERT INTO question_images (question_id, kind, upload_key, content_type, width, height, byte_size, sort_order, created_at)
           SELECT id, 'question', ?, ?, ?, ?, ?, ?, ? FROM questions WHERE idempotency_key = ?`,
        )
        .bind(
          key,
          image.contentType,
          image.width,
          image.height,
          image.bytes.length,
          index,
          createdAt,
          ctx.idempotencyKey,
        ),
    ),
  ];

  const notifyTeacher = settings.questions.notifyTeacher && Boolean(config.email.notifyTo);
  if (notifyTeacher) {
    const mail = newQuestionEmail({
      adminUrl: `${config.origin}/yonetim/sorular`,
      exam: examName,
      excerpt: excerpt(input.body, 300),
      imageCount: uploads.length,
    });
    statements.push(
      await enqueueEmailStatement(
        db,
        config,
        {
          kind: "new_question",
          to: config.email.notifyTo,
          questionKey: ctx.idempotencyKey,
          ...mail,
        },
        written,
      ),
    );
  }

  statements.push(
    ...forgetStatements(db, stored, written),
    logSubmissionStatement(db, "question", ctx.deviceHash, ctx.ipHash, createdAt, written),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    // Kısıt hatası kesindir (hiçbir şey yazılmadı): fotoğraflar hemen silinir. Diğer hatalarda işlemin yazılıp
    // yazılmadığı bilinemez; fotoğraflara dokunulmaz, kullanılmayanları zamanlanmış görev siler.
    if (isUniqueViolation(error)) {
      await purge(env, stored);
      const raced = await existingByKey(db, ctx.idempotencyKey);
      if (raced) return { kind: "repeated", token, createdAt: raced.created_at, excerpt: excerpt(raced.body, 120) };
    }
    throw error;
  }
  // Sonuçların ilk ikisi ölçüm sorguları, üçüncüsü sorunun kendisi.
  if ((results[2]?.meta.changes ?? 0) === 0) {
    // Bu arada başka gönderimler sınırı doldurdu: fotoğraflar silinir, dolan sınır söylenir.
    await purge(env, stored);
    const filled = exceededLimit(
      readRecentSubmissions(results[0]?.results[0] as Record<string, unknown> | undefined),
      ctx.deviceHash,
      settings.questions,
    );
    if (filled) return questionLimitResult(filled, settings);
    const photoError = photoLimitError(
      readVisitorPhotoBytes(results[1]?.results[0] as Record<string, unknown> | undefined),
      adding,
      settings.questions,
    );
    if (photoError) return { kind: "invalid", errors: { fotograf: photoError } };
    throw new Error("Soru yazılmadı ama dolan bir sınır da bulunamadı.");
  }
  return { kind: "created", token, createdAt, excerpt: excerpt(input.body, 120), notify: notifyTeacher };
}

/** Kullanıcının yapıştırdığı bağlantıdan ya da koddan takip anahtarını çıkarır. */
export function parseTrackingInput(value: string): string | null {
  const trimmed = value.trim();
  if (TOKEN_RE.test(trimmed)) return trimmed;
  const hashIndex = trimmed.lastIndexOf("#");
  if (hashIndex >= 0) {
    const candidate = trimmed.slice(hashIndex + 1).trim();
    if (TOKEN_RE.test(candidate)) return candidate;
  }
  return null;
}

export interface TrackedQuestion {
  id: number;
  status: QuestionStatus;
  body: string;
  nickname: string;
  show_nickname: number;
  slug: string;
  answer_md: string;
  answer_video_start: number | null;
  rejection_reason: string;
  created_at: string;
  answered_at: string | null;
  book_page: string;
  book_slug: string | null;
  book_title: string | null;
  video_youtube_id: string | null;
  video_title: string | null;
  video_thumb: string | null;
  images: { id: number; kind: "question" | "answer"; width: number; height: number; src: string }[];
  /** Hocanın yüklediği cevap videosu: imzalı (süreli) adreslerle. */
  upload: { src: string; poster: string | null; width: number; height: number } | null;
  /** Hocanın yüklediği ses kaydı (imzalı adresle). Bir soruda video ya da ses kaydından en çok biri olur. */
  audio: { src: string } | null;
}

export async function findQuestionByToken(
  env: Bindings,
  config: AppConfig,
  token: string,
): Promise<TrackedQuestion | null> {
  if (!TOKEN_RE.test(token)) return null;
  const trackingHash = await sha256Hex(token);
  const question = await env.DB.prepare(
    `SELECT q.id, q.status, q.body, q.nickname, q.show_nickname, q.slug, q.answer_md, q.answer_video_start,
            q.rejection_reason, q.created_at, q.answered_at, q.book_page,
            b.slug AS book_slug, b.title AS book_title,
            v.youtube_id AS video_youtube_id, v.title AS video_title, v.thumbnail_key AS video_thumb,
            av.id AS upload_id, av.width AS upload_width, av.height AS upload_height,
            av.poster_key IS NOT NULL AS upload_poster, aa.id AS audio_id
       FROM questions q
       LEFT JOIN books b ON b.id = q.book_id AND b.status = 'published'
       LEFT JOIN videos v ON v.id = q.answer_video_id
       LEFT JOIN answer_videos av ON av.question_id = q.id AND av.comment_id IS NULL AND av.status = 'ready'
       LEFT JOIN answer_audios aa ON aa.question_id = q.id AND aa.comment_id IS NULL AND aa.status = 'ready'
      WHERE q.tracking_hash = ?`,
  )
    .bind(trackingHash)
    .first<
      Omit<TrackedQuestion, "images" | "upload" | "audio"> & {
        upload_id: number | null;
        upload_width: number | null;
        upload_height: number | null;
        upload_poster: number | null;
        audio_id: number | null;
      }
    >();
  if (!question) return null;
  const images = await env.DB.prepare(
    "SELECT id, kind, width, height FROM question_images WHERE question_id = ? ORDER BY kind DESC, sort_order, id",
  )
    .bind(question.id)
    .all<{ id: number; kind: "question" | "answer"; width: number; height: number }>();
  const withUrls = await Promise.all(
    images.results.map(async (image) => ({ ...image, src: await signedImageUrl(config, image.id) })),
  );
  const { upload_id, upload_width, upload_height, upload_poster, audio_id, ...rest } = question;
  const upload =
    upload_id !== null
      ? {
          src: await signedMediaUrl(config, upload_id, "video"),
          poster: upload_poster ? await signedMediaUrl(config, upload_id, "poster") : null,
          width: upload_width ?? 1280,
          height: upload_height ?? 720,
        }
      : null;
  const audio = audio_id !== null ? { src: await signedMediaUrl(config, audio_id, "audio") } : null;
  return { ...rest, images: withUrls, upload, audio };
}

/** Soran kişinin kendi sorusunu silmesi (KVKK: silme hakkı). Fotoğraflar depodan da silinir. */
export async function deleteQuestionByToken(
  env: Bindings,
  token: string,
): Promise<{ deleted: boolean; wasPublic: boolean; path: string | null }> {
  if (!TOKEN_RE.test(token)) return { deleted: false, wasPublic: false, path: null };
  const trackingHash = await sha256Hex(token);
  const db = env.DB;
  const question = await db
    .prepare("SELECT id, status, slug FROM questions WHERE tracking_hash = ?")
    .bind(trackingHash)
    .first<{ id: number; status: QuestionStatus; slug: string }>();
  if (!question) return { deleted: false, wasPublic: false, path: null };
  const uploads = await questionMediaUploads(db, question.id);
  const discard = [
    // Önce bütün fotoğraflar ve cevap dosyaları (video, ses kaydı) "silinecek" diye işaretlenir (aynı işlemde), sonra
    // satırlar silinir (question_images, answer_videos, answer_audios, yorumlar ve yorumların fotoğrafları soruyla
    // birlikte silinir: ON DELETE CASCADE). Hocanın yorumlara cevaplarının dosyaları da sorunun cevap dosyalarıyladır.
    ...discardImageFilesStatements(db, { sql: "question_id = ?", params: [question.id] }, "all"),
    ...discardCommentImageFilesStatements(db, {
      sql: "comment_id IN (SELECT id FROM question_comments WHERE question_id = ?)",
      params: [question.id],
    }),
    ...discardAnswerMediaStatements(db, { sql: "question_id = ?", params: [question.id] }),
  ];
  const results = await db.batch([
    ...discard,
    db.prepare("DELETE FROM email_outbox WHERE question_id = ? AND status IN ('pending', 'stored')").bind(question.id),
    db.prepare("DELETE FROM questions WHERE id = ?").bind(question.id),
    auditStatement(
      db,
      "soran kişi",
      "question.deleted_by_asker",
      "questions",
      question.id,
      { status: question.status },
      PREVIOUS_CHANGED,
    ),
  ]);
  await purge(env, returnedObjects(results.slice(0, discard.length)));
  await abortMultipartUploads(env, uploads);
  const wasPublic = question.status === "published";
  return {
    deleted: true,
    wasPublic,
    path: wasPublic ? (question.slug ? `/sorular/${question.id}-${question.slug}` : `/sorular/${question.id}`) : null,
  };
}

/** "Sorularım" sayfası için: birden çok takip anahtarının durumu (anahtarlar yanıtta geri dönmez). */
export async function statusesForTokens(
  db: D1Database,
  tokens: string[],
): Promise<({ status: QuestionStatus; answeredAt: string | null } | null)[]> {
  const hashes = await Promise.all(tokens.map((token) => (TOKEN_RE.test(token) ? sha256Hex(token) : null)));
  const valid = hashes.filter((hash): hash is string => hash !== null);
  if (valid.length === 0) return tokens.map(() => null);
  const rows = await db
    .prepare(
      `SELECT tracking_hash, status, answered_at FROM questions WHERE tracking_hash IN (${valid.map(() => "?").join(",")})`,
    )
    .bind(...valid)
    .all<{ tracking_hash: string; status: QuestionStatus; answered_at: string | null }>();
  const byHash = new Map(rows.results.map((row) => [row.tracking_hash, row]));
  return hashes.map((hash) => {
    const row = hash ? byHash.get(hash) : undefined;
    return row ? { status: row.status, answeredAt: row.answered_at } : null;
  });
}
