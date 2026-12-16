// Yönetim panelinde yorumların onayı: yayınlama, düzenleme, yayınlamama (yayındaysa yayından kaldırma), silme ve
// hocanın yoruma cevabı. Ziyaretçi tarafı (gönderme, takip, sitede gösterim) src/services/comments.ts'te.
//
// Kurallar:
//   * Yazanın özgün metni (body) değişmez; sitede görünen metin (public_body) ve takma ad düzenlenebilir.
//   * Fotoğraf "Yayında göster" işaretliyse yorumla birlikte sitede görünür (comment_images.is_public). Dosya kapalı
//     kovada durur ve kopyalanmaz; Worker yalnız yorum, sorusu ve (cevapsa) bağlı olduğu yorum yayındayken herkese sunar.
//   * Hocanın cevabı (reply_md) her işlemle birlikte kaydedilir. Cevabın ilk yazıldığı an replied_at'tir; yazı silinirse
//     boşalır. Cevabın dosyası (video ya da ses kaydı) cevap dosyalarıyla aynı yoldan yüklenir (src/services/videos.ts).
//   * Yorum yayından kalkınca altındaki cevaplar da sitede görünmez (kendi durumları değişmez).
//   * Kayıt sürüm denetimlidir (updated_at): form açıldıktan sonra yorum başka bir oturumda değiştirildiyse hiçbir şey
//     yazılmaz (409).
import type { Bindings } from "../bindings.ts";
import { auditStatement } from "../lib/audit.ts";
import { nextVersion, nowIso } from "../lib/db.ts";
import { type AnswerAudioRow, type AnswerVideoRow, loadCommentAudio, loadCommentVideo } from "../lib/videos.ts";
import { LIMITS } from "../shared/limits.ts";
import type { CommentStatus, QuestionStatus } from "../shared/status.ts";
import { publicPathFor } from "./answers.ts";
import { deleteCommentRows } from "./comments.ts";

export type CommentAction = "yayinla" | "kaydet" | "reddet" | "sil";

export const COMMENT_ACTIONS: readonly CommentAction[] = ["yayinla", "kaydet", "reddet", "sil"];

export interface AdminCommentRow {
  id: number;
  question_id: number;
  parent_id: number | null;
  status: CommentStatus;
  nickname: string;
  body: string;
  public_body: string;
  reply_md: string;
  replied_at: string | null;
  replied_by: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  question_status: QuestionStatus;
  question_slug: string;
  /** Sorunun sitede görünen metni (yoksa özgün metni). */
  question_text: string;
  /** Cevapsa bağlı olduğu yorum. */
  parent_status: CommentStatus | null;
  parent_nickname: string | null;
  parent_text: string | null;
}

export interface AdminCommentImage {
  id: number;
  width: number;
  height: number;
  is_public: number;
}

/** Bir yoruma yazılan cevaplar (yorum ekranındaki liste). */
export interface AdminReplyItem {
  id: number;
  status: CommentStatus;
  nickname: string;
  body: string;
  created_at: string;
}

export interface LoadedAdminComment {
  comment: AdminCommentRow;
  image: AdminCommentImage | null;
  /** Hocanın cevabının dosyası: en çok biri var (video ya da ses kaydı). */
  video: AnswerVideoRow | null;
  audio: AnswerAudioRow | null;
  replies: AdminReplyItem[];
}

export async function loadAdminComment(db: D1Database, id: number): Promise<LoadedAdminComment | null> {
  const comment = await db
    .prepare(
      `SELECT c.id, c.question_id, c.parent_id, c.status, c.nickname, c.body, c.public_body, c.reply_md, c.replied_at,
              c.replied_by, c.created_at, c.updated_at, c.published_at,
              q.status AS question_status, q.slug AS question_slug,
              CASE WHEN q.public_body <> '' THEN q.public_body ELSE q.body END AS question_text,
              p.status AS parent_status, p.nickname AS parent_nickname,
              CASE WHEN p.public_body <> '' THEN p.public_body ELSE p.body END AS parent_text
         FROM question_comments c
         JOIN questions q ON q.id = c.question_id
         LEFT JOIN question_comments p ON p.id = c.parent_id
        WHERE c.id = ?`,
    )
    .bind(id)
    .first<AdminCommentRow>();
  if (!comment) return null;
  const [image, video, audio, replies] = await Promise.all([
    db
      .prepare("SELECT id, width, height, is_public FROM comment_images WHERE comment_id = ? ORDER BY id LIMIT 1")
      .bind(id)
      .first<AdminCommentImage>(),
    loadCommentVideo(db, id),
    loadCommentAudio(db, id),
    db
      .prepare(
        "SELECT id, status, nickname, body, created_at FROM question_comments WHERE parent_id = ? ORDER BY created_at, id",
      )
      .bind(id)
      .all<AdminReplyItem>(),
  ]);
  return { comment, image: image ?? null, video, audio, replies: replies.results };
}

/** Yorumun sitedeki yeri: soru, yorum ve (cevapsa) bağlı olduğu yorum yayındaysa. */
export function commentPublicPath(comment: AdminCommentRow): string | null {
  const visible =
    comment.question_status === "published" &&
    comment.status === "published" &&
    (comment.parent_id === null || comment.parent_status === "published");
  return visible
    ? `${publicPathFor({ id: comment.question_id, slug: comment.question_slug })}#yorum-${comment.id}`
    : null;
}

export interface CommentEdits {
  publicBody: string;
  nickname: string;
  /** Fotoğraf yorumla birlikte sitede görünsün mü (fotoğraf yoksa yok sayılır). */
  imagePublic: boolean;
  replyMd: string;
  /** Formun açıldığı andaki updated_at: arada başka biri değiştirdiyse kayıt reddedilir. */
  expectedUpdatedAt?: string;
}

export type CommentActionResult =
  /** paths: önbellekten silinecek sayfalar (yorumun sorusu yayındaysa sayfası). */
  | { ok: true; message: string; paths: string[] }
  /** conflict: yorum bu arada başka bir oturumda değiştirildi (HTTP 409); diğer hatalar form hatasıdır (422). */
  | { ok: false; errors: Record<string, string>; conflict?: boolean };

const CONFLICT_MESSAGE =
  "Bu yorum, siz sayfayı açtıktan sonra başka bir oturumda değiştirildi; değişiklikleriniz kaydedilmedi. Cevabınızı bir kenara kopyalayıp sayfayı yenileyin.";
const MISSING_MESSAGE = "Yorum bulunamadı; silinmiş olabilir.";

export function validateCommentEdits(edits: CommentEdits, action: CommentAction): Record<string, string> {
  const errors: Record<string, string> = {};
  const { bodyMax, nicknameMax } = LIMITS.comment;
  if (edits.publicBody.length > bodyMax) errors.public_body = `Yorum en çok ${bodyMax} karakter olabilir.`;
  else if (action === "yayinla" && !edits.publicBody.trim()) {
    errors.public_body = "Yayınlanacak yorum metni boş olamaz.";
  }
  if (edits.nickname.length > nicknameMax) errors.nickname = `Takma ad en çok ${nicknameMax} karakter olabilir.`;
  if (edits.replyMd.length > LIMITS.answer.bodyMax) {
    errors.reply_md = `Cevap en çok ${LIMITS.answer.bodyMax} karakter olabilir.`;
  }
  return errors;
}

export async function applyCommentAction(
  env: Bindings,
  actor: string,
  id: number,
  action: CommentAction,
  edits: CommentEdits | null,
  nowMs = Date.now(),
): Promise<CommentActionResult> {
  const db = env.DB;
  const loaded = await loadAdminComment(db, id);
  if (!loaded) return { ok: false, errors: { _: MISSING_MESSAGE } };
  const { comment, image } = loaded;
  const isReply = comment.parent_id !== null;
  const noun = isReply ? "Cevap" : "Yorum";

  if (action === "sil") {
    const result = await deleteCommentRows(env, id, { actor, action: "comment.delete" });
    if (!result.deleted) return { ok: false, errors: { _: MISSING_MESSAGE } };
    return {
      ok: true,
      message:
        result.replies > 0
          ? `Yorum ve ona yazılan ${result.replies} cevap kalıcı olarak silindi.`
          : `${noun} kalıcı olarak silindi.`,
      paths: result.path ? [result.path] : [],
    };
  }

  if (!edits) return { ok: false, errors: { _: "Form verisi eksik." } };
  if (edits.expectedUpdatedAt && edits.expectedUpdatedAt !== comment.updated_at) {
    return { ok: false, conflict: true, errors: { _: CONFLICT_MESSAGE } };
  }
  const errors = validateCommentEdits(edits, action);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const now = nowIso(nowMs);
  const version = nextVersion(comment.updated_at, nowMs);
  const nextStatus: CommentStatus =
    action === "yayinla" ? "published" : action === "reddet" ? "rejected" : comment.status;
  // Sitede görünen tarih yayınlandığı andır; yayındaki yorum yeniden kaydedilince değişmez.
  const publishedAt =
    nextStatus === "published" ? (comment.status === "published" ? (comment.published_at ?? now) : now) : null;
  const hadReply = comment.reply_md.trim() !== "";
  const hasReply = edits.replyMd.trim() !== "";
  const repliedAt = hasReply ? (hadReply ? (comment.replied_at ?? now) : now) : null;
  const repliedBy = hasReply ? (hadReply && comment.replied_by ? comment.replied_by : actor) : "";

  // Sürüm koşulu: yorum satırı hâlâ okunduğu hâlde mi? Fotoğraf sorgusu ondan önce, aynı koşula bağlı çalışır; yorum
  // satırını güncelleyen sorgu en sondadır. Arada başka bir kayıt olduysa hiçbir sorgu bir şey yazmaz.
  const unchanged = "EXISTS (SELECT 1 FROM question_comments WHERE id = ? AND updated_at = ?)";
  const statements: D1PreparedStatement[] = [];
  if (image) {
    statements.push(
      db
        .prepare(`UPDATE comment_images SET is_public = ? WHERE comment_id = ? AND ${unchanged}`)
        .bind(edits.imagePublic ? 1 : 0, id, id, comment.updated_at),
    );
  }
  const auditAction =
    action === "yayinla"
      ? "comment.publish"
      : action === "reddet"
        ? comment.status === "published"
          ? "comment.unpublish"
          : "comment.reject"
        : "comment.save";
  statements.push(
    db
      .prepare(
        `UPDATE question_comments
            SET status = ?, public_body = ?, nickname = ?, reply_md = ?, replied_at = ?, replied_by = ?,
                published_at = ?, updated_at = ?
          WHERE id = ? AND updated_at = ?`,
      )
      .bind(
        nextStatus,
        edits.publicBody,
        edits.nickname,
        edits.replyMd,
        repliedAt,
        repliedBy,
        publishedAt,
        version,
        id,
        comment.updated_at,
      ),
    auditStatement(
      db,
      actor,
      auditAction,
      "question_comments",
      id,
      { status: nextStatus, reply: isReply, ...(hasReply !== hadReply ? { teacherReply: hasReply } : {}) },
      { sql: unchanged, params: [id, version] },
    ),
  );
  const results = await db.batch(statements);
  if ((results[image ? 1 : 0]?.meta.changes ?? 0) === 0) {
    const exists = await db.prepare("SELECT 1 FROM question_comments WHERE id = ?").bind(id).first();
    return exists
      ? { ok: false, conflict: true, errors: { _: CONFLICT_MESSAGE } }
      : { ok: false, errors: { _: MISSING_MESSAGE } };
  }

  // Sorunun sayfası, yorum önceden ya da şimdi yayındaysa değişir (yorum yayından kalkınca cevapları da kalkar).
  const questionPublished = comment.question_status === "published";
  const paths =
    questionPublished && (comment.status === "published" || nextStatus === "published")
      ? [publicPathFor({ id: comment.question_id, slug: comment.question_slug })]
      : [];
  const after: AdminCommentRow = { ...comment, status: nextStatus };
  let message: string;
  if (action === "yayinla") {
    message = `${noun} yayınlandı.`;
    if (!commentPublicPath(after)) {
      message += !questionPublished
        ? " Soru sitede yayında olmadığı için şimdilik görünmüyor."
        : " Cevap yazılan yorum yayında olmadığı için şimdilik görünmüyor.";
    }
  } else if (action === "reddet") {
    message =
      comment.status === "published"
        ? `${noun} yayından kaldırıldı; yazan kişi takip bağlantısında bu durumu görür.`
        : `${noun} yayınlanmadı olarak işaretlendi; yazan kişi takip bağlantısında bu durumu görür.`;
  } else {
    message = "Değişiklikler kaydedildi.";
  }
  return { ok: true, message, paths };
}
