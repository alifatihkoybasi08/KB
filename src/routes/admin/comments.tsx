// /yonetim/yorumlar: yorumların onayı (Soru-Cevap'ta cevaplara yorum ve yorumlara cevap) ve hocanın yorumlara cevabı.
// Kurallar src/services/comment-moderation.ts'te; cevabın dosyası /yonetim/videolar ve /yonetim/sesler uçlarından
// yüklenir ("yorum" alanıyla).
import { Hono } from "hono";
import { likePattern, pagination } from "../../lib/db.ts";
import { HttpError } from "../../lib/http.ts";
import { signedCommentImageUrl } from "../../lib/media.ts";
import { purgePages } from "../../lib/page-cache.ts";
import {
  applyCommentAction,
  COMMENT_ACTIONS,
  type CommentAction,
  type CommentEdits,
  commentPublicPath,
  loadAdminComment,
} from "../../services/comment-moderation.ts";
import { isCommentStatus } from "../../shared/status.ts";
import type { AppEnv } from "../../types.ts";
import {
  type AdminCommentListItem,
  COMMENTS_PAGE,
  type CommentDraft,
  CommentEditView,
  CommentListView,
  type CommentTab,
} from "../../views/admin/comments.tsx";
import {
  type AdminCtx,
  adminForm,
  checked,
  idParam,
  redirectWith,
  renderAdmin,
  requireAdmin,
  text,
} from "./support.tsx";
import { adminAudioFor, adminVideoFor } from "./videos.tsx";

export const commentRoutes = new Hono<AppEnv>();

const PER_PAGE = 25;

function questionParam(value: string | undefined): number | null {
  const parsed = Number(value ?? "");
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

commentRoutes.get("/", async (c) => {
  const raw = c.req.query("durum") ?? "pending";
  const tab: CommentTab = raw === "hepsi" || isCommentStatus(raw) ? raw : "pending";
  const search = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const questionId = questionParam(c.req.query("soru"));
  const { page, limit, offset } = pagination(c.req.query("sayfa"), PER_PAGE);
  const db = c.env.DB;
  const scope: string[] = [];
  const scopeParams: unknown[] = [];
  if (questionId !== null) {
    scope.push("c.question_id = ?");
    scopeParams.push(questionId);
  }
  if (search) {
    scope.push("(c.body LIKE ? ESCAPE '\\' OR c.public_body LIKE ? ESCAPE '\\')");
    scopeParams.push(likePattern(search), likePattern(search));
  }
  const where = [...scope];
  const params = [...scopeParams];
  if (tab !== "hepsi") {
    where.push("c.status = ?");
    params.push(tab);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const scopeSql = scope.length > 0 ? `WHERE ${scope.join(" AND ")}` : "";
  const [items, total, counts, question] = await db.batch<unknown>([
    db
      .prepare(
        `SELECT c.id, c.question_id, c.parent_id, c.status, c.body, c.created_at,
                CASE WHEN q.public_body <> '' THEN q.public_body ELSE q.body END AS question_text,
                EXISTS (SELECT 1 FROM comment_images ci WHERE ci.comment_id = c.id) AS has_image,
                (trim(c.reply_md) <> ''
                  OR EXISTS (SELECT 1 FROM answer_videos v WHERE v.comment_id = c.id AND v.status = 'ready')
                  OR EXISTS (SELECT 1 FROM answer_audios a WHERE a.comment_id = c.id AND a.status = 'ready')) AS has_reply
           FROM question_comments c JOIN questions q ON q.id = c.question_id ${whereSql}
          ORDER BY ${tab === "pending" ? "c.created_at ASC" : "c.created_at DESC"}, c.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, limit, offset),
    db.prepare(`SELECT COUNT(*) AS total FROM question_comments c ${whereSql}`).bind(...params),
    db
      .prepare(`SELECT c.status, COUNT(*) AS total FROM question_comments c ${scopeSql} GROUP BY c.status`)
      .bind(...scopeParams),
    db
      .prepare(
        "SELECT id, CASE WHEN public_body <> '' THEN public_body ELSE body END AS text FROM questions WHERE id = ?",
      )
      .bind(questionId ?? 0),
  ]);
  const countMap: Record<string, number> = {};
  let all = 0;
  for (const row of (counts?.results ?? []) as { status: string; total: number }[]) {
    countMap[row.status] = row.total;
    all += row.total;
  }
  countMap.hepsi = all;
  const totalRows = ((total?.results ?? [])[0] as { total: number } | undefined)?.total ?? 0;
  return renderAdmin(
    c,
    {
      title: "Yorumlar",
      lead: "Soru-Cevap'ta cevaplara yazılan yorumlar ve yorumlara yazılan cevaplar. Onayladıklarınız sitede görünür; bekleyenler en eskiden yeniye sıralanır.",
    },
    <CommentListView
      tab={tab}
      counts={countMap}
      items={(items?.results ?? []) as AdminCommentListItem[]}
      page={page}
      totalPages={Math.max(1, Math.ceil(totalRows / PER_PAGE))}
      search={search}
      question={((question?.results ?? [])[0] as { id: number; text: string } | undefined) ?? null}
    />,
  );
});

async function editPage(
  c: AdminCtx,
  id: number,
  errors: Record<string, string> = {},
  draft?: Partial<CommentDraft>,
  failStatus: 409 | 422 = 422,
) {
  const admin = requireAdmin(c);
  const loaded = await loadAdminComment(c.env.DB, id);
  if (!loaded) throw new HttpError(404, "Yorum bulunamadı; silinmiş olabilir.");
  const { comment, image, video, audio, replies } = loaded;
  const [imageSrc, adminVideo, adminAudio] = await Promise.all([
    image ? signedCommentImageUrl(c.var.config, image.id) : null,
    video ? adminVideoFor(c, video) : null,
    audio ? adminAudioFor(c, audio) : null,
  ]);
  // Cevaba ses ya da video kaydı bu sayfada yapılır: kamera, mikrofon ve kaydın önizlemesi yalnız burada açılır.
  c.set("csp", { ...c.var.csp, recorder: true });
  return renderAdmin(
    c,
    {
      title: `${comment.parent_id === null ? "Yorum" : "Cevap"} #${comment.id}`,
      lead: "Yazanın özgün metni değişmez; sitede görünecek metni ve cevabınızı formda düzenleyin.",
      actions: (
        <a class="button button--outline button--small" href={COMMENTS_PAGE}>
          ← Listeye dön
        </a>
      ),
      status: Object.keys(errors).length > 0 ? failStatus : 200,
    },
    <CommentEditView
      csrf={admin.csrf}
      comment={comment}
      image={image && imageSrc ? { ...image, src: imageSrc } : null}
      video={adminVideo}
      audio={adminAudio}
      replies={replies}
      publicPath={commentPublicPath(comment)}
      errors={errors}
      draft={draft}
    />,
  );
}

commentRoutes.get("/:id{[0-9]+}", (c) => editPage(c, idParam(c)));

commentRoutes.post("/:id{[0-9]+}", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const form = await adminForm(c);
  const action = text(form, "islem") as CommentAction;
  if (!COMMENT_ACTIONS.includes(action)) throw new HttpError(400, "Bilinmeyen işlem.");

  // Formun açıldığı sürüm: hatalı ya da çakışan gönderimden sonra da aynı sürüm korunur (sorulardaki gibi).
  const draft: CommentDraft = {
    publicBody: text(form, "public_body"),
    nickname: text(form, "nickname"),
    imagePublic: checked(form, "acik_fotograf"),
    replyMd: text(form, "reply_md"),
    version: text(form, "surum"),
  };
  const edits: CommentEdits | null =
    action === "sil"
      ? null
      : {
          publicBody: draft.publicBody,
          nickname: draft.nickname,
          imagePublic: draft.imagePublic,
          replyMd: draft.replyMd,
          expectedUpdatedAt: draft.version || undefined,
        };
  const result = await applyCommentAction(c.env, admin.email, id, action, edits);
  if (!result.ok) {
    if (action === "sil") {
      return redirectWith(c, COMMENTS_PAGE, {
        kind: "error",
        message: Object.values(result.errors)[0] ?? "İşlem yapılamadı.",
      });
    }
    if (result.errors._ && !result.conflict) {
      // Yorum bu arada silinmiş: form yeniden çizilemez.
      return redirectWith(c, COMMENTS_PAGE, { kind: "error", message: result.errors._ });
    }
    return editPage(c, id, result.errors, draft, result.conflict ? 409 : 422);
  }
  if (result.paths.length > 0) {
    c.executionCtx.waitUntil(purgePages(c.var.config.origin, result.paths).catch(() => undefined));
  }
  return redirectWith(c, action === "sil" ? COMMENTS_PAGE : `${COMMENTS_PAGE}/${id}`, {
    kind: "success",
    message: result.message,
  });
});
