// /yonetim/sorular: soru listesi ve cevaplama.
import { Hono } from "hono";
import { likePattern, pagination } from "../../lib/db.ts";
import { deliverPendingEmails } from "../../lib/email.ts";
import { parseClock } from "../../lib/format.ts";
import { HttpError } from "../../lib/http.ts";
import { signedImageUrl } from "../../lib/media.ts";
import { purgePages } from "../../lib/page-cache.ts";
import {
  applyQuestionAction,
  loadAdminQuestion,
  publicPathFor,
  QUESTION_ACTIONS,
  type QuestionAction,
  type QuestionEdits,
} from "../../services/answers.ts";
import { isQuestionStatus, type QuestionStatus } from "../../shared/status.ts";
import type { AppEnv } from "../../types.ts";
import { type AdminQuestionListItem, QuestionEditView, QuestionListView } from "../../views/admin/questions.tsx";
import {
  type AdminCtx,
  adminForm,
  checked,
  files,
  idParam,
  redirectWith,
  renderAdmin,
  requireAdmin,
  text,
} from "./support.tsx";
import { adminAudioFor, adminVideoFor } from "./videos.tsx";

export const questionRoutes = new Hono<AppEnv>();

const PER_PAGE = 25;

questionRoutes.get("/", async (c) => {
  const raw = c.req.query("durum") ?? "pending";
  const tab: QuestionStatus | "hepsi" = raw === "hepsi" || isQuestionStatus(raw) ? raw : "pending";
  const search = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const { page, limit, offset } = pagination(c.req.query("sayfa"), PER_PAGE);
  const db = c.env.DB;
  // Arama sekmelerin sayılarını da daraltır: sekmede yazan sayı, o sekmede aramaya uyan soru sayısıdır.
  const scope: string[] = [];
  const scopeParams: unknown[] = [];
  if (search) {
    scope.push("(q.body LIKE ? ESCAPE '\\' OR q.public_body LIKE ? ESCAPE '\\')");
    scopeParams.push(likePattern(search), likePattern(search));
  }
  const where = [...scope];
  const params = [...scopeParams];
  if (tab !== "hepsi") {
    where.push("q.status = ?");
    params.push(tab);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const scopeSql = scope.length > 0 ? `WHERE ${scope.join(" AND ")}` : "";
  const [items, total, counts] = await db.batch<unknown>([
    db
      .prepare(
        `SELECT q.id, q.status, q.body, e.name AS exam_name, q.created_at, q.answered_at,
                (q.notify_enc IS NOT NULL) AS wants_email,
                (SELECT COUNT(*) FROM question_images qi WHERE qi.question_id = q.id AND qi.kind = 'question') AS image_count
           FROM questions q LEFT JOIN exams e ON e.id = q.exam_id ${whereSql}
          ORDER BY ${tab === "pending" ? "q.created_at ASC" : "q.created_at DESC"}, q.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, limit, offset),
    db.prepare(`SELECT COUNT(*) AS total FROM questions q ${whereSql}`).bind(...params),
    db
      .prepare(`SELECT q.status, COUNT(*) AS total FROM questions q ${scopeSql} GROUP BY q.status`)
      .bind(...scopeParams),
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
      title: "Sorular",
      lead: "Bekleyen sorular en eskiden yeniye sıralanır. Bir soruya tıklayıp cevaplayabilirsiniz.",
    },
    <QuestionListView
      tab={tab}
      counts={countMap}
      items={(items?.results ?? []) as AdminQuestionListItem[]}
      page={page}
      totalPages={Math.max(1, Math.ceil(totalRows / PER_PAGE))}
      search={search}
    />,
  );
});

async function editPage(
  c: AdminCtx,
  id: number,
  errors: Record<string, string> = {},
  draft?: Parameters<typeof QuestionEditView>[0]["draft"],
  failStatus: 409 | 422 = 422,
) {
  const admin = requireAdmin(c);
  const db = c.env.DB;
  const loaded = await loadAdminQuestion(db, id);
  if (!loaded) throw new HttpError(404, "Soru bulunamadı; silinmiş olabilir.");
  const { question, images, video, audio } = loaded;
  const [exams, topics, books, videos, book, comments] = await db.batch<unknown>([
    db.prepare("SELECT id AS value, name AS label FROM exams ORDER BY sort_order, id"),
    db.prepare("SELECT id AS value, name AS label FROM topics ORDER BY sort_order, id"),
    db.prepare("SELECT id AS value, title AS label FROM books ORDER BY sort_order, id"),
    db.prepare(
      `SELECT v.id AS value, COALESCE(s.name || ' · ', '') || v.title AS label
         FROM videos v LEFT JOIN video_series s ON s.id = v.series_id
        ORDER BY s.sort_order IS NULL, s.sort_order, v.series_position, v.id`,
    ),
    db.prepare("SELECT title FROM books WHERE id = ?").bind(question.book_id),
    db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'pending'), 0) AS pending FROM question_comments WHERE question_id = ?",
      )
      .bind(id),
  ]);
  const toOptions = (rows: unknown) =>
    ((rows as { results?: { value: number; label: string }[] } | undefined)?.results ?? []).map((row) => ({
      value: String(row.value),
      label: row.label,
    }));
  const [withUrls, adminVideo, adminAudio] = await Promise.all([
    Promise.all(images.map(async (image) => ({ ...image, src: await signedImageUrl(c.var.config, image.id) }))),
    video ? adminVideoFor(c, video) : null,
    audio ? adminAudioFor(c, audio) : null,
  ]);
  // Cevaba ses ya da video kaydı bu sayfada yapılır: kamera, mikrofon ve kaydın önizlemesi yalnız burada açılır.
  c.set("csp", { ...c.var.csp, recorder: true });
  return renderAdmin(
    c,
    {
      title: `Soru #${question.id}`,
      lead: "Öğrencinin özgün sorusu değişmez; sitede görünecek metni ve cevabınızı formda düzenleyin.",
      actions: (
        <a class="button button--outline button--small" href="/yonetim/sorular">
          ← Listeye dön
        </a>
      ),
      status: Object.keys(errors).length > 0 ? failStatus : 200,
    },
    <QuestionEditView
      csrf={admin.csrf}
      question={question}
      images={withUrls}
      video={adminVideo}
      audio={adminAudio}
      exams={toOptions(exams)}
      topics={toOptions(topics)}
      books={toOptions(books)}
      videos={toOptions(videos)}
      errors={errors}
      draft={draft}
      publicPath={question.status === "published" ? publicPathFor(question) : null}
      bookTitle={((book?.results ?? [])[0] as { title: string } | undefined)?.title ?? null}
      wantsEmail={question.notify_enc !== null}
      comments={
        ((comments?.results ?? [])[0] as { total: number; pending: number } | undefined) ?? { total: 0, pending: 0 }
      }
      studentEmails={c.var.config.email.students}
    />,
  );
}

questionRoutes.get("/:id{[0-9]+}", (c) => editPage(c, idParam(c)));

function optionalId(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

questionRoutes.post("/:id{[0-9]+}", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const form = await adminForm(c);
  const action = text(form, "islem") as QuestionAction;
  if (!QUESTION_ACTIONS.includes(action)) throw new HttpError(400, "Bilinmeyen işlem.");

  let edits: QuestionEdits | null = null;
  const errors: Record<string, string> = {};
  const draft = {
    publicBody: text(form, "public_body"),
    nickname: text(form, "nickname"),
    showNickname: checked(form, "show_nickname"),
    examId: text(form, "exam_id"),
    topicId: text(form, "topic_id"),
    bookId: text(form, "book_id"),
    bookPage: text(form, "book_page"),
    answerMd: text(form, "answer_md"),
    videoId: text(form, "video_id"),
    videoStart: text(form, "video_start"),
    rejectionReason: text(form, "rejection_reason"),
    // Formun açıldığı sürüm: hatalı ya da çakışan gönderimden sonra da aynı sürüm korunur. Böylece "yeniden kaydet"
    // başka bir oturumun yaptığı değişikliği fark ettirmeden ezemez; güncel hâl için sayfa yenilenmelidir.
    version: text(form, "surum") || undefined,
    publicImageIds: form
      .getAll("acik_fotograf")
      .map((value) => Number(value))
      .filter((value) => Number.isSafeInteger(value)),
  };
  if (action !== "sil" && action !== "spam" && action !== "kaldir") {
    const videoStart = draft.videoStart ? parseClock(draft.videoStart) : null;
    if (draft.videoStart && videoStart === null) {
      errors.video_start = "Zamanı dk:sn ya da sa:dk:sn biçiminde yazın (örneğin 12:30 ya da 1:02:03).";
    }
    edits = {
      publicBody: draft.publicBody,
      nickname: draft.nickname,
      showNickname: draft.showNickname,
      examId: optionalId(draft.examId),
      topicId: optionalId(draft.topicId),
      bookId: optionalId(draft.bookId),
      bookPage: draft.bookPage,
      answerMd: draft.answerMd,
      videoId: optionalId(draft.videoId),
      videoStart,
      rejectionReason: draft.rejectionReason,
      publicImageIds: draft.publicImageIds,
      removeAnswerImageIds: form
        .getAll("cevap_fotograf_sil")
        .map((value) => Number(value))
        .filter((value) => Number.isSafeInteger(value)),
      newAnswerImages: files(form, "cevap_fotograf"),
      expectedUpdatedAt: draft.version,
    };
  }
  if (Object.keys(errors).length > 0) return editPage(c, id, errors, draft);

  const result = await applyQuestionAction(c.env, c.var.config, admin.email, id, action, edits);
  if (!result.ok) {
    if (action === "sil" || action === "spam" || action === "kaldir") {
      return redirectWith(c, `/yonetim/sorular/${id}`, {
        kind: "error",
        message: Object.values(result.errors)[0] ?? "İşlem yapılamadı.",
      });
    }
    return editPage(c, id, result.errors, draft, result.conflict ? 409 : 422);
  }
  const paths = [
    "/",
    "/sorular",
    ...[result.publicPath, result.previousPath].filter((path): path is string => Boolean(path)),
  ];
  c.executionCtx.waitUntil(purgePages(c.var.config.origin, paths).catch(() => undefined));
  if (result.emailQueued) c.executionCtx.waitUntil(deliverPendingEmails(c.env, c.var.config, 3).catch(() => undefined));
  const location =
    action === "sil"
      ? "/yonetim/sorular"
      : action === "spam"
        ? "/yonetim/sorular?durum=spam"
        : `/yonetim/sorular/${id}`;
  return redirectWith(c, location, { kind: "success", message: result.message });
});
