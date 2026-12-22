// Soru-Cevap: cevaplara yorum ve yorumlara cevap, ziyaretçi tarafı: gönderme, takip, silme, sitede gösterilecek dizi
// ve "Sorularım" için durum sorgusu. Kurallar göç 0010'un başında ve docs/MIMARI.md "Yorumlar" bölümünde.
//
// Yorum gönderme, soru göndermeyle aynı korumaları kullanır (src/services/questions.ts): imzalı zaman damgası, tuzak
// alan, Turnstile, tekrar gönderim anahtarı, cihaz ve bağlantı başına günlük sınır, içerik süzgeci. Fotoğraf sunucuda
// yeniden kodlanır (konum gibi üst bilgiler silinir) ve kapalı UPLOADS kovasına yazılır; yayında Worker sunar.
//
// Yorumların iki düzeyi vardır: soruya yazılan yorum ve bir yoruma yazılan cevap (parent_id). Cevaba cevap yazılmaz;
// cevaplar yorumun altında sırayla akar. Yorum silinince cevapları da silinir.
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { randomBytes, sha256Hex, toHex } from "../lib/crypto.ts";
import { errorText, nowIso, type SqlGuard } from "../lib/db.ts";
import { enqueueEmailStatement } from "../lib/email.ts";
import { newCommentEmail } from "../lib/email-templates.ts";
import { ImageError, type SanitizedImage, sanitizeImage } from "../lib/images.ts";
import { commentImagePath, signedCommentImageUrl } from "../lib/media.ts";
import type { Settings } from "../lib/settings.ts";
import {
  discardCommentFilesStatements,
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
import { abortMultipartUploads, answerMediaPath, type MultipartRef, signedMediaUrl } from "../lib/videos.ts";
import {
  COMMENT_PHOTO_PREFIX,
  checkVisitorPhotos,
  photoBytes,
  photoLimitError,
  photoRoomGuard,
  readVisitorPhotoBytes,
  visitorPhotoBytesStatement,
} from "../lib/visitor-photos.ts";
import { CONSENT_VERSION, LIMITS } from "../shared/limits.ts";
import type { CommentStatus, QuestionStatus } from "../shared/status.ts";
import { excerpt } from "../shared/text.ts";
import { publicPathFor } from "./answers.ts";
import { filterFor, IMAGE_MESSAGES, nicknameError, TOKEN_RE } from "./questions.ts";
import { commentTrackingToken } from "./tracking.ts";

/** Takma adı boş bırakılan yorumun sitede görünen adı (sorulardakiyle aynı). */
export const ANONYMOUS_NAME = "Bir öğrenci";

/** Bir soru sayfasında gösterilecek en çok yorum ve cevap (sayfa çok uzamasın; sınır aşılırsa en eskiler görünür). */
export const COMMENTS_PER_PAGE = 300;

export interface CommentInput {
  questionId: number;
  /** Cevap yazılan yorum (yalnız soruya yazılmış yorumlara cevap yazılır); soruya yorumsa null. */
  parentId: number | null;
  body: string;
  nickname: string;
  consent: boolean;
}

export interface CommentContext {
  env: Bindings;
  config: AppConfig;
  settings: Settings;
  idempotencyKey: string;
  ipHash: string | null;
  deviceHash: string | null;
  files: File[];
  nowMs?: number;
}

export type CommentResult =
  | { kind: "created"; token: string; createdAt: string; excerpt: string; notify: boolean }
  | { kind: "repeated"; token: string; createdAt: string; excerpt: string }
  | { kind: "invalid"; errors: Record<string, string> }
  | { kind: "limited"; message: string }
  | { kind: "closed" }
  /** Soru ya da cevap yazılan yorum yayında değil (bu arada kaldırılmış ya da silinmiş olabilir). */
  | { kind: "gone" };

/** Formun alanlarının denetimi (sunucu tarafı; tarayıcıdaki sınırlar aynı değerleri kullanır). */
export function validateComment(input: CommentInput, settings: Settings): Record<string, string> {
  const errors: Record<string, string> = {};
  const filter = filterFor(settings);
  const { bodyMin, bodyMax } = LIMITS.comment;
  if (input.body.length < bodyMin) errors.yorum = `Yorumun en az ${bodyMin} karakter olmalı.`;
  else if (input.body.length > bodyMax) errors.yorum = `Yorumun en çok ${bodyMax} karakter olabilir.`;
  else if (filter.contains(input.body))
    errors.yorum = "Yorumunda uygunsuz bir ifade var. Lütfen düzeltip tekrar gönder.";
  const nickname = nicknameError(input.nickname, filter, LIMITS.comment);
  if (nickname) errors.takma_ad = nickname;
  if (!input.consent) errors.onay = "Devam etmek için aydınlatma metnini okuduğunu onaylamalısın.";
  return errors;
}

async function processImages(files: File[]): Promise<{ images: SanitizedImage[]; error?: string }> {
  const { imagesMax } = LIMITS.comment;
  const { imageMaxBytes } = LIMITS.question;
  if (files.length > imagesMax) return { images: [], error: `En çok ${imagesMax} fotoğraf ekleyebilirsin.` };
  const images: SanitizedImage[] = [];
  for (const file of files) {
    if (file.size > imageMaxBytes) {
      return { images: [], error: `Fotoğraf çok büyük (en çok ${imageMaxBytes / 1024 / 1024} MB).` };
    }
    try {
      images.push(sanitizeImage(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      if (error instanceof ImageError) {
        return { images: [], error: `Fotoğraf yüklenemedi: ${IMAGE_MESSAGES[error.code] ?? error.message}.` };
      }
      throw error;
    }
  }
  return { images };
}

/** Yorum formunun hedefi: yayındaki soru ve (cevapsa) cevap yazılan yayındaki yorum. */
export interface CommentTarget {
  question: { id: number; slug: string; public_body: string };
  parent: { id: number; nickname: string; public_body: string; created_at: string } | null;
}

/** Formun hedefini okur; soru yayında değilse ya da cevap yazılan yorum uygun değilse null. */
export async function loadCommentTarget(
  db: D1Database,
  questionId: number,
  parentId: number | null,
): Promise<CommentTarget | null> {
  const [question, parent] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT id, slug, public_body FROM questions WHERE id = ? AND status = 'published'").bind(questionId),
    db
      .prepare(
        `SELECT id, nickname, public_body, created_at FROM question_comments
          WHERE id = ? AND question_id = ? AND parent_id IS NULL AND status = 'published'`,
      )
      .bind(parentId ?? 0, questionId),
  ]);
  const questionRow = question?.results[0] as CommentTarget["question"] | undefined;
  if (!questionRow) return null;
  const parentRow = parent?.results[0] as CommentTarget["parent"] | undefined;
  if (parentId !== null && !parentRow) return null;
  return { question: questionRow, parent: parentRow ?? null };
}

async function existingByKey(db: D1Database, idempotencyKey: string) {
  return db
    .prepare("SELECT id, body, created_at FROM question_comments WHERE idempotency_key = ?")
    .bind(idempotencyKey)
    .first<{ id: number; body: string; created_at: string }>();
}

/** Günlük yorum sınırı dolunca gösterilen uyarı. */
function commentLimitResult(which: FilledLimit, settings: Settings): CommentResult {
  const messages: Record<FilledLimit, string> = {
    device: `Bir günde en çok ${settings.comments.perDevicePerDay} yorum yazabilirsin. Yarın yeniden yazabilirsin.`,
    cookieless: COOKIELESS_LIMIT_MESSAGE,
    ip: "Bu internet bağlantısından bugün çok sayıda yorum yazıldı. Lütfen yarın tekrar dene.",
  };
  return { kind: "limited", message: messages[which] };
}

/** Yorumun yazılabilmesi için soru (ve cevap yazılıyorsa yorum) yayında olmalı. */
function commentTargetGuard(questionId: number, parentId: number | null): SqlGuard {
  return {
    sql: `EXISTS (SELECT 1 FROM questions WHERE id = ? AND status = 'published')
      AND (? IS NULL OR EXISTS (
            SELECT 1 FROM question_comments p
             WHERE p.id = ? AND p.question_id = ? AND p.parent_id IS NULL AND p.status = 'published'))`,
    params: [questionId, parentId, parentId ?? 0, questionId],
  };
}

export async function submitComment(input: CommentInput, ctx: CommentContext): Promise<CommentResult> {
  const { env, config, settings } = ctx;
  const db = env.DB;
  if (!settings.comments.open) return { kind: "closed" };

  const previous = await existingByKey(db, ctx.idempotencyKey);
  if (previous) {
    return {
      kind: "repeated",
      token: await commentTrackingToken(config, ctx.idempotencyKey),
      createdAt: previous.created_at,
      excerpt: excerpt(previous.body, 120),
    };
  }

  const target = await loadCommentTarget(db, input.questionId, input.parentId);
  if (!target) return { kind: "gone" };
  const errors = validateComment(input, settings);
  if (Object.keys(errors).length > 0) return { kind: "invalid", errors };

  const nowMs = ctx.nowMs ?? Date.now();
  // Sınır gönderim kaydından sayılır: yazan kişi yorumunu silse de gönderimi o gün sayılır (src/lib/submission-log.ts).
  // Burada fotoğraf yüklenmeden uyarmak için bakılır; asıl denetim yorumu yazan toplu işlemdedir.
  const recent = await recentSubmissions(db, "comment", ctx.deviceHash, ctx.ipHash, nowMs);
  const exceeded = exceededLimit(recent, ctx.deviceHash, settings.comments);
  if (exceeded) return commentLimitResult(exceeded, settings);

  const processed = await processImages(ctx.files);
  if (processed.error) return { kind: "invalid", errors: { fotograf: processed.error } };
  // Yorum fotoğrafları da ziyaretçi fotoğraflarının payına ve günlük sınırına sayılır (Ayarlar → Soru alma).
  const photoError = await checkVisitorPhotos(db, processed.images, settings.questions, nowMs);
  if (photoError) return { kind: "invalid", errors: { fotograf: photoError } };

  const createdAt = nowIso(nowMs);
  const month = createdAt.slice(0, 7).replace("-", "/");
  const uploads = processed.images.map((image) => ({
    image,
    key: `${COMMENT_PHOTO_PREFIX}${month}/${toHex(randomBytes(16))}.${image.extension}`,
  }));
  const token = await commentTrackingToken(config, ctx.idempotencyKey);
  const trackingHash = await sha256Hex(token);

  // Fotoğraf önce "kullanılmazsa silinecek" diye işaretlenir, sonra depoya yazılır; yorumu kaydeden toplu işlem işareti
  // kaldırır. Yorum yazılmazsa (soru bu arada yayından kalktıysa) fotoğraf hemen, hata ya da yarıda kalan istekte
  // zamanlanmış görevce silinir.
  const stored: StoredObject[] = uploads.map(({ key }) => ({ bucket: "uploads", key }));
  await reserve(db, stored, nowMs);
  await Promise.all(
    uploads.map(({ image, key }) =>
      env.UPLOADS.put(key, image.bytes, {
        httpMetadata: { contentType: image.contentType },
        customMetadata: { kind: "comment" },
      }),
    ),
  );

  // Yorum yalnız kayıt anında soru (ve cevapsa yorum) hâlâ yayındaysa, günlük sınırlar ve fotoğrafların payı hâlâ izin
  // veriyorsa yazılır; aynı anda gelen gönderimler sınırı birlikte aşamaz. Durumu ölçen üç sorgu yorumu yazan sorgudan
  // hemen önce aynı işlemde çalışır: yorum yazılmazsa nedenini söyler. Diğer sorgular yorumun bu işlemde yazılmasına
  // bağlıdır. Aynı anahtarlı yorum zaten varsa koşul ne olursa olsun yazma denenir ve tekrar gönderim kısıtı bütün işlemi
  // geri alır; böylece "written" yalnız bu işlemin yazdığı yorumu gösterir.
  const adding = photoBytes(processed.images);
  const shown = commentTargetGuard(input.questionId, input.parentId);
  const limits = underDailyLimits("comment", ctx.deviceHash, ctx.ipHash, settings.comments, nowMs);
  const room = photoRoomGuard(adding, settings.questions, nowMs);
  const written: SqlGuard = {
    sql: "EXISTS (SELECT 1 FROM question_comments WHERE idempotency_key = ?)",
    params: [ctx.idempotencyKey],
  };
  const statements: D1PreparedStatement[] = [
    db.prepare(`SELECT ${shown.sql} AS shown`).bind(...shown.params),
    recentSubmissionsStatement(db, "comment", ctx.deviceHash, ctx.ipHash, nowMs),
    visitorPhotoBytesStatement(db, nowMs),
    db
      .prepare(
        `INSERT INTO question_comments (question_id, parent_id, status, nickname, body, public_body, tracking_hash,
                                        idempotency_key, consent_version, created_at, updated_at)
         SELECT ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (${shown.sql} AND ${limits.sql} AND ${room.sql}) OR ${written.sql}`,
      )
      .bind(
        input.questionId,
        input.parentId,
        input.nickname,
        input.body,
        input.body,
        trackingHash,
        ctx.idempotencyKey,
        CONSENT_VERSION,
        createdAt,
        createdAt,
        ...shown.params,
        ...limits.params,
        ...room.params,
        ...written.params,
      ),
    ...uploads.map(({ image, key }) =>
      db
        .prepare(
          `INSERT INTO comment_images (comment_id, upload_key, content_type, width, height, byte_size, created_at)
           SELECT id, ?, ?, ?, ?, ?, ? FROM question_comments WHERE idempotency_key = ?`,
        )
        .bind(key, image.contentType, image.width, image.height, image.bytes.length, createdAt, ctx.idempotencyKey),
    ),
  ];

  const notifyTeacher = settings.comments.notifyTeacher && Boolean(config.email.notifyTo);
  if (notifyTeacher) {
    const mail = newCommentEmail({
      adminUrl: `${config.origin}/yonetim/yorumlar`,
      question: excerpt(target.question.public_body, 120),
      excerpt: excerpt(input.body, 300),
      isReply: input.parentId !== null,
      hasImage: uploads.length > 0,
    });
    statements.push(
      await enqueueEmailStatement(
        db,
        config,
        {
          kind: "new_comment",
          to: config.email.notifyTo,
          questionId: input.questionId,
          commentKey: ctx.idempotencyKey,
          ...mail,
        },
        written,
      ),
    );
  }
  statements.push(
    ...forgetStatements(db, stored, written),
    logSubmissionStatement(db, "comment", ctx.deviceHash, ctx.ipHash, createdAt, written),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    // Kısıt hatası kesindir (hiçbir şey yazılmadı): fotoğraf hemen silinir. Diğer hatalarda işlemin yazılıp
    // yazılmadığı bilinemez; fotoğrafa dokunulmaz, kullanılmayanı zamanlanmış görev siler.
    if (/UNIQUE constraint failed/i.test(errorText(error))) {
      await purge(env, stored);
      const raced = await existingByKey(db, ctx.idempotencyKey);
      if (raced) return { kind: "repeated", token, createdAt: raced.created_at, excerpt: excerpt(raced.body, 120) };
    }
    throw error;
  }
  // Sonuçların ilk üçü ölçüm sorguları, dördüncüsü yorumun kendisi.
  if ((results[3]?.meta.changes ?? 0) === 0) {
    // Yorum yazılmadı: soru (ya da cevap yazılan yorum) bu arada yayından kalktı ya da başka gönderimler sınırı
    // doldurdu. Fotoğraf silinir, neden söylenir.
    await purge(env, stored);
    const row = (index: number) => results[index]?.results[0] as Record<string, unknown> | undefined;
    if (Number(row(0)?.shown ?? 0) !== 1) return { kind: "gone" };
    const filled = exceededLimit(readRecentSubmissions(row(1)), ctx.deviceHash, settings.comments);
    if (filled) return commentLimitResult(filled, settings);
    const photoError = photoLimitError(readVisitorPhotoBytes(row(2)), adding, settings.questions);
    if (photoError) return { kind: "invalid", errors: { fotograf: photoError } };
    throw new Error("Yorum yazılmadı ama nedeni bulunamadı.");
  }
  return { kind: "created", token, createdAt, excerpt: excerpt(input.body, 120), notify: notifyTeacher };
}

// ---------------------------------------------------------------------------------------------------
// Dizinin okunması: soru sayfası (yayındakiler), takip sayfası ve panel aynı satırları kullanır.

/** Bir yorumun satırı: fotoğrafı (en çok bir) ve hocanın cevabının dosyası (en çok bir video ya da ses kaydı). */
export interface CommentRow {
  id: number;
  question_id: number;
  parent_id: number | null;
  status: CommentStatus;
  nickname: string;
  body: string;
  public_body: string;
  created_at: string;
  published_at: string | null;
  reply_md: string;
  replied_at: string | null;
  image_id: number | null;
  image_width: number | null;
  image_height: number | null;
  image_public: number | null;
  video_id: number | null;
  video_width: number | null;
  video_height: number | null;
  video_poster: number | null;
  video_ready_at: string | null;
  audio_id: number | null;
  audio_ready_at: string | null;
}

const COMMENT_COLUMNS = `
  c.id, c.question_id, c.parent_id, c.status, c.nickname, c.body, c.public_body, c.created_at, c.published_at,
  c.reply_md, c.replied_at,
  ci.id AS image_id, ci.width AS image_width, ci.height AS image_height, ci.is_public AS image_public,
  av.id AS video_id, av.width AS video_width, av.height AS video_height, av.poster_key IS NOT NULL AS video_poster,
  av.ready_at AS video_ready_at, aa.id AS audio_id, aa.ready_at AS audio_ready_at`;

const COMMENT_JOINS = `
  LEFT JOIN comment_images ci ON ci.id = (SELECT MIN(x.id) FROM comment_images x WHERE x.comment_id = c.id)
  LEFT JOIN answer_videos av ON av.comment_id = c.id AND av.status = 'ready'
  LEFT JOIN answer_audios aa ON aa.comment_id = c.id AND aa.status = 'ready'`;

/**
 * Yorum satırlarını okur; `where`, question_comments (c) üzerinde bir koşuldur. Sıra: sitede göründükleri an
 * (yayınlandıkları an; yayınlanmamışlarda yazıldıkları an). Sitede görünen tarih de budur: onay süresi görünmez.
 */
export async function commentRows(db: D1Database, where: SqlGuard, limit = COMMENTS_PER_PAGE): Promise<CommentRow[]> {
  const rows = await db
    .prepare(
      `SELECT ${COMMENT_COLUMNS} FROM question_comments c ${COMMENT_JOINS}
        WHERE ${where.sql} ORDER BY coalesce(c.published_at, c.created_at), c.id LIMIT ?`,
    )
    .bind(...where.params, limit)
    .all<CommentRow>();
  return rows.results;
}

/** Sitede görünen yorum koşulu: yorum yayında ve cevapsa bağlı olduğu yorum da yayında (soru ayrıca denetlenir). */
export const VISIBLE_COMMENT_SQL = `c.status = 'published' AND (c.parent_id IS NULL OR EXISTS (
  SELECT 1 FROM question_comments r WHERE r.id = c.parent_id AND r.status = 'published'))`;

/** Sitede (ya da takip sayfasında) gösterilecek bir yorum. */
export interface CommentView {
  id: number;
  name: string;
  /** Sitede yayınlandığı gün; yorumu yazanın kendi görünümünde yazdığı gün. */
  date: string;
  text: string;
  image: { src: string; width: number; height: number } | null;
  /** Hocanın bu yoruma cevabı: yazı, dosya ya da ikisi. */
  reply: {
    markdown: string;
    date: string | null;
    upload: { src: string; poster: string | null; width: number; height: number } | null;
    audio: { src: string } | null;
  } | null;
  /** Yorumun altındaki cevaplar (soruya yazılmış yorumda). */
  replies: CommentView[];
}

export function commentName(row: { nickname: string }): string {
  return row.nickname || ANONYMOUS_NAME;
}

/** Adresler: sitede imzasız (yalnız yayındaki yorumun dosyası açılır), takip sayfasında ve panelde imzalı. */
export type CommentUrls = { kind: "public" } | { kind: "signed"; config: AppConfig; nowMs?: number };

/**
 * Satırı görünüme çevirir. `owner`: yorumu yazan kişinin kendisi (takip sayfası) ya da panel; özgün metni ve "yayında
 * gösterme" denmiş fotoğrafı da görür. Diğer herkes yayındaki metni ve yalnız yayında gösterilen fotoğrafı görür.
 */
export async function toCommentView(row: CommentRow, urls: CommentUrls, owner = false): Promise<CommentView> {
  const signed = urls.kind === "signed";
  const image =
    row.image_id !== null && (owner || row.image_public === 1)
      ? {
          src: signed
            ? await signedCommentImageUrl(urls.config, row.image_id, urls.nowMs)
            : commentImagePath(row.image_id),
          width: row.image_width ?? 1,
          height: row.image_height ?? 1,
        }
      : null;
  const media = async (id: number, file: "video" | "poster" | "audio") =>
    signed ? signedMediaUrl(urls.config, id, file, urls.nowMs) : answerMediaPath(id, file);
  const upload =
    row.video_id !== null
      ? {
          src: await media(row.video_id, "video"),
          poster: row.video_poster ? await media(row.video_id, "poster") : null,
          width: row.video_width ?? 1280,
          height: row.video_height ?? 720,
        }
      : null;
  const audio = row.audio_id !== null ? { src: await media(row.audio_id, "audio") } : null;
  const hasReply = row.reply_md.trim() !== "" || upload !== null || audio !== null;
  // Cevabın günü: hocanın ilk cevap verdiği an (yazı ya da dosya, hangisi önceyse).
  const replyDates = [row.replied_at, row.video_ready_at, row.audio_ready_at]
    .filter((date): date is string => date !== null)
    .sort();
  return {
    id: row.id,
    // Yorumu yazan kendi yorumunda takma adını, takma ad yoksa "Sen" görür (soru takibindeki gibi).
    name: owner ? row.nickname || "Sen" : commentName(row),
    date: owner ? row.created_at : (row.published_at ?? row.created_at),
    text: owner ? row.body : row.public_body,
    image,
    reply: hasReply
      ? {
          markdown: row.reply_md,
          date: replyDates[0] ?? null,
          upload,
          audio,
        }
      : null,
    replies: [],
  };
}

/** Satırları diziye çevirir: soruya yazılan yorumlar ve her birinin altında cevapları (yazıldıkları sırayla). */
export async function buildThreads(rows: CommentRow[], urls: CommentUrls): Promise<CommentView[]> {
  const views = await Promise.all(rows.map((row) => toCommentView(row, urls)));
  const byId = new Map(views.map((view, index) => [rows[index]?.id ?? 0, view]));
  const roots: CommentView[] = [];
  rows.forEach((row, index) => {
    const view = views[index];
    if (!view) return;
    if (row.parent_id === null) roots.push(view);
    else byId.get(row.parent_id)?.replies.push(view);
  });
  return roots;
}

/** Soru sayfasındaki yorumlar: yayındakiler (soru yayında olmalı; sayfanın kendisi bunu denetler). */
export async function publishedComments(db: D1Database, questionId: number): Promise<CommentView[]> {
  const rows = await commentRows(db, { sql: `c.question_id = ? AND ${VISIBLE_COMMENT_SQL}`, params: [questionId] });
  return buildThreads(rows, { kind: "public" });
}

/** Dizideki yorum ve cevapların sayısı. */
export function countComments(threads: CommentView[]): number {
  return threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0);
}

// ---------------------------------------------------------------------------------------------------
// Takip, silme ve durum sorgusu (yorumu yazan kişi)

export interface TrackedComment {
  id: number;
  status: CommentStatus;
  createdAt: string;
  isReply: boolean;
  /** Yorum yazılan soru: yalnız soru yayındaysa (sayfası ve metninden bir alıntı). */
  question: { path: string; text: string } | null;
  /** Yorumun sitedeki yeri (soru, yorum ve cevapsa bağlı olduğu yorum yayındaysa). */
  publicPath: string | null;
  /** Cevap yazılan yorum (cevapsa; soru ve o yorum yayındaysa). */
  parent: CommentView | null;
  /** Yorumun kendisi: yazanın özgün metniyle, hocanın cevabı ve (yorumsa ve yayındaysa) yayındaki cevaplarıyla. */
  comment: CommentView;
}

export async function findCommentByToken(
  env: Bindings,
  config: AppConfig,
  token: string,
  nowMs = Date.now(),
): Promise<TrackedComment | null> {
  if (!TOKEN_RE.test(token)) return null;
  const trackingHash = await sha256Hex(token);
  const db = env.DB;
  const own = await db
    .prepare(
      `SELECT ${COMMENT_COLUMNS}, q.slug AS question_slug, q.status AS question_status,
              q.public_body AS question_body
         FROM question_comments c JOIN questions q ON q.id = c.question_id ${COMMENT_JOINS}
        WHERE c.tracking_hash = ?`,
    )
    .bind(trackingHash)
    .first<CommentRow & { question_slug: string; question_status: QuestionStatus; question_body: string }>();
  if (!own) return null;
  // Yorumu yazan kendi yorumunu ve hocanın ona cevabını her durumda görür; başkalarının yazdıklarını (bağlı olduğu
  // yorum, gelen cevaplar) yalnız sitede de görünüyorlarsa.
  const questionVisible = own.question_status === "published";
  const urls: CommentUrls = { kind: "signed", config, nowMs };
  const [parentRows, replyRows] = await Promise.all([
    questionVisible && own.parent_id !== null
      ? commentRows(db, { sql: "c.id = ? AND c.status = 'published'", params: [own.parent_id] }, 1)
      : Promise.resolve([]),
    questionVisible && own.parent_id === null && own.status === "published"
      ? commentRows(db, { sql: "c.parent_id = ? AND c.status = 'published'", params: [own.id] })
      : Promise.resolve([]),
  ]);
  const parentRow = parentRows[0];
  const comment = await toCommentView(own, urls, true);
  comment.replies = await Promise.all(replyRows.map((row) => toCommentView(row, urls)));
  const questionPath = publicPathFor({ id: own.question_id, slug: own.question_slug });
  const visible = questionVisible && own.status === "published" && (own.parent_id === null || parentRow !== undefined);
  return {
    id: own.id,
    status: own.status,
    createdAt: own.created_at,
    isReply: own.parent_id !== null,
    question: questionVisible ? { path: questionPath, text: excerpt(own.question_body, 200) } : null,
    publicPath: visible ? `${questionPath}#yorum-${own.id}` : null,
    parent: parentRow ? await toCommentView(parentRow, urls) : null,
    comment,
  };
}

/** Yorumların (yorumla birlikte cevaplarının) süren dosya yüklemeleri: silmeden sonra iptal edilir. */
async function commentMediaUploads(db: D1Database, comments: SqlGuard): Promise<MultipartRef[]> {
  const rows = await db
    .prepare(
      `SELECT video_key AS key, upload_id FROM answer_videos WHERE comment_id IN (${comments.sql}) AND status = 'uploading'
       UNION ALL
       SELECT audio_key AS key, upload_id FROM answer_audios WHERE comment_id IN (${comments.sql}) AND status = 'uploading'`,
    )
    .bind(...comments.params, ...comments.params)
    .all<MultipartRef>();
  return rows.results;
}

/**
 * Yorumu (ve yorumsa altındaki cevapları) dosyalarıyla ve kuyrukta bekleyen e-postalarıyla birlikte siler. Dosyalar
 * silmeyle aynı toplu işlemde "silinecek" diye işaretlenir, sonra depodan silinir (src/lib/storage.ts). Sonuçta
 * silinen cevap sayısı ve sorusu yayındaysa sorunun sayfası (önbellekten silinmesi için) döner.
 */
export async function deleteCommentRows(
  env: Bindings,
  id: number,
  audit: { actor: string; action: string },
): Promise<{ deleted: boolean; replies: number; path: string | null }> {
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT c.status, c.parent_id, q.id AS question_id, q.slug AS question_slug, q.status AS question_status,
              (SELECT COUNT(*) FROM question_comments r WHERE r.parent_id = c.id) AS replies
         FROM question_comments c JOIN questions q ON q.id = c.question_id WHERE c.id = ?`,
    )
    .bind(id)
    .first<{
      status: CommentStatus;
      parent_id: number | null;
      question_id: number;
      question_slug: string;
      question_status: QuestionStatus;
      replies: number;
    }>();
  if (!row) return { deleted: false, replies: 0, path: null };
  const family: SqlGuard = { sql: "SELECT id FROM question_comments WHERE id = ? OR parent_id = ?", params: [id, id] };
  const uploads = await commentMediaUploads(db, family);
  const discard = discardCommentFilesStatements(db, family);
  const results = await db.batch([
    ...discard,
    db
      .prepare(`DELETE FROM email_outbox WHERE comment_id IN (${family.sql}) AND status IN ('pending', 'stored')`)
      .bind(...family.params),
    // Cevaplar yorumla birlikte silinir (ON DELETE CASCADE); fotoğraf ve cevap dosyası satırları da.
    db.prepare("DELETE FROM question_comments WHERE id = ?").bind(id),
    auditStatement(
      db,
      audit.actor,
      audit.action,
      "question_comments",
      id,
      { status: row.status, reply: row.parent_id !== null, replies: row.replies },
      PREVIOUS_CHANGED,
    ),
  ]);
  await purge(env, returnedObjects(results.slice(0, discard.length)));
  await abortMultipartUploads(env, uploads);
  const deleted = (results[discard.length + 1]?.meta.changes ?? 0) > 0;
  return {
    deleted,
    replies: deleted ? row.replies : 0,
    path:
      deleted && row.question_status === "published"
        ? publicPathFor({ id: row.question_id, slug: row.question_slug })
        : null,
  };
}

/** Yorumu yazanın kendi yorumunu silmesi (KVKK: silme hakkı). Yoruma gelen cevaplar da silinir. */
export async function deleteCommentByToken(
  env: Bindings,
  token: string,
): Promise<{ deleted: boolean; isReply: boolean; path: string | null }> {
  const none = { deleted: false, isReply: false, path: null };
  if (!TOKEN_RE.test(token)) return none;
  const trackingHash = await sha256Hex(token);
  const row = await env.DB.prepare("SELECT id, parent_id FROM question_comments WHERE tracking_hash = ?")
    .bind(trackingHash)
    .first<{ id: number; parent_id: number | null }>();
  if (!row) return none;
  const result = await deleteCommentRows(env, row.id, {
    actor: "yorumu yazan kişi",
    action: "comment.deleted_by_author",
  });
  return { deleted: result.deleted, isReply: row.parent_id !== null, path: result.path };
}

/** "Sorularım" sayfası için: birden çok yorum takip anahtarının durumu (anahtarlar yanıtta geri dönmez). */
export async function commentStatusesForTokens(
  db: D1Database,
  tokens: string[],
): Promise<({ status: CommentStatus; replied: boolean } | null)[]> {
  const hashes = await Promise.all(tokens.map((token) => (TOKEN_RE.test(token) ? sha256Hex(token) : null)));
  const valid = hashes.filter((hash): hash is string => hash !== null);
  if (valid.length === 0) return tokens.map(() => null);
  const rows = await db
    .prepare(
      `SELECT c.tracking_hash, c.status,
              (trim(c.reply_md) <> ''
                OR EXISTS (SELECT 1 FROM answer_videos v WHERE v.comment_id = c.id AND v.status = 'ready')
                OR EXISTS (SELECT 1 FROM answer_audios a WHERE a.comment_id = c.id AND a.status = 'ready')) AS replied
         FROM question_comments c WHERE c.tracking_hash IN (${valid.map(() => "?").join(",")})`,
    )
    .bind(...valid)
    .all<{ tracking_hash: string; status: CommentStatus; replied: number }>();
  const byHash = new Map(rows.results.map((row) => [row.tracking_hash, row]));
  return hashes.map((hash) => {
    const row = hash ? byHash.get(hash) : undefined;
    return row ? { status: row.status, replied: row.replied === 1 } : null;
  });
}
