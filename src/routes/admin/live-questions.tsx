// /yonetim/icerik/canli-yayinlar/<yayın>/sorular: canlı soruların panel işlemleri (yeni soru, taslağı düzenleme,
// yayınlama, kapatma, silme).
//
// Her işlem panelin oturum ve CSRF korumasından geçen bir form gönderimidir. Canlı sohbet ekranından betikle
// gönderilen işlem JSON cevap alır (sayfa yenilenmez); diğerleri yönlendirme ve bildirimle sonuçlanır ("donus":
// yayının kaydı ya da Canlı sohbet ekranı). İşlemden sonra yayının sohbet odası uyarılır: yeni durum izleyicilere
// hemen gider, kapanan sorunun sonucu odada sayılıp yazılır. Sayfa önbelleği silinmez: soru sayfanın HTML'inde
// değil, sohbet bağlantısındadır.
import { Hono } from "hono";
import { getLiveQuestion, type LiveQuestion, listStreamQuestions } from "../../data/live-questions.ts";
import { getRun } from "../../data/question-sets.ts";
import { HttpError } from "../../lib/http.ts";
import { chatRoom, refreshChatRooms } from "../../services/chat.ts";
import {
  closeLiveQuestion,
  createLiveQuestion,
  deleteLiveQuestion,
  publishLiveQuestion,
  questionLabel,
  updateLiveQuestion,
} from "../../services/live-questions.ts";
import { effectiveStatus, type LiveStatus } from "../../shared/live.ts";
import { OPTION_LETTERS, type QuestionInput, validateQuestion } from "../../shared/live-question.ts";
import type { AppEnv } from "../../types.ts";
import type { Flash } from "../../views/admin/layout.tsx";
import { LiveQuestionForm, type QuestionReturn, questionReturnPath } from "../../views/admin/live-questions.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin, text } from "./support.tsx";

export const liveQuestionRoutes = new Hono<AppEnv>();

const BASE = "/canli-yayinlar/:id{[0-9]+}/sorular";
const QID = ":qid{[0-9]+}";

interface StreamRow {
  id: number;
  title: string;
  status: LiveStatus;
  starts_at: string;
}

async function loadStream(c: AdminCtx, id: number): Promise<StreamRow> {
  const stream = await c.env.DB.prepare("SELECT id, title, status, starts_at FROM live_streams WHERE id = ?")
    .bind(id)
    .first<StreamRow>();
  if (!stream) throw new HttpError(404, "Yayın bulunamadı; silinmiş olabilir.");
  return stream;
}

function isEnded(stream: StreamRow): boolean {
  return effectiveStatus(stream.status, Date.parse(stream.starts_at), Date.now()) === "ended";
}

function backOf(value: string | undefined | null): QuestionReturn {
  return value === "sohbet" ? "sohbet" : "kayit";
}

function wantsJson(c: AdminCtx): boolean {
  return (c.req.header("Accept") ?? "").includes("application/json");
}

/** İşlemin sonucu: betikle gönderildiyse JSON, değilse dönülecek ekrana yönlendirme ve bildirim. */
async function done(
  c: AdminCtx,
  streamId: number,
  back: QuestionReturn,
  flash: Flash,
  status: 200 | 404 | 409 | 422 = flash.kind === "error" ? 422 : 200,
): Promise<Response> {
  if (wantsJson(c)) {
    c.header("Cache-Control", "no-store");
    return c.json({ ok: flash.kind !== "error", kind: flash.kind, message: flash.message }, status);
  }
  return redirectWith(c, questionReturnPath(streamId, back), flash);
}

function inputOf(form: FormData): QuestionInput {
  return {
    kind: text(form, "tur"),
    body: text(form, "soru"),
    options: OPTION_LETTERS.map((_, index) => text(form, `sik_${index}`)),
    correct: text(form, "dogru"),
  };
}

function inputFromQuestion(question: LiveQuestion): QuestionInput {
  return {
    kind: question.kind,
    body: question.body,
    options: OPTION_LETTERS.map((_, index) => question.options[index] ?? ""),
    correct: question.correct === null ? "" : (OPTION_LETTERS[question.correct] ?? ""),
  };
}

async function renderQuestionForm(
  c: AdminCtx,
  stream: StreamRow,
  state: {
    question: LiveQuestion | null;
    values: QuestionInput;
    errors: Record<string, string>;
    back: QuestionReturn;
    version?: string;
    status?: 200 | 409 | 422;
  },
): Promise<Response> {
  const admin = requireAdmin(c);
  const [questions, run] = await Promise.all([listStreamQuestions(c.env.DB, stream.id), getRun(c.env.DB, stream.id)]);
  const anyOpen = questions.some((q) => q.status === "open" && q.id !== state.question?.id);
  return renderAdmin(
    c,
    {
      title: state.question ? "Canlı soruyu düzenle" : "Yeni canlı soru",
      lead: (
        <a href={questionReturnPath(stream.id, state.back)} class="preview-link">
          ← {state.back === "sohbet" ? "Canlı sohbet" : stream.title}
        </a>
      ),
      status: state.status ?? 200,
      ...(Object.keys(state.errors).length > 0 ? { flash: null } : {}),
    },
    <LiveQuestionForm
      csrf={admin.csrf}
      streamId={stream.id}
      question={state.question}
      values={state.values}
      errors={state.errors}
      version={state.version}
      back={state.back}
      canPublish={!isEnded(stream) && run === null}
      running={run !== null}
      anyOpen={anyOpen}
    />,
  );
}

async function loadQuestion(c: AdminCtx, streamId: number): Promise<LiveQuestion | null> {
  return getLiveQuestion(c.env.DB, streamId, idParam(c, "qid"));
}

const MISSING: Flash = { kind: "warning", message: "Soru bulunamadı; başka bir oturumda silinmiş olabilir." };
const NOT_DRAFT: Flash = {
  kind: "warning",
  message: "Yayınlanan soru değiştirilemez. Değiştirmek için yeni bir soru yazın.",
};
const ENDED: Flash = { kind: "error", message: "Yayın bittiği için soru yayınlanamaz." };
const RUNNING: Flash = {
  kind: "error",
  message: "Yayında soru seti sürerken başka soru yayınlanamaz. Önce Canlı sohbet ekranından seti bitirin.",
};

// Yeni soru formu.
liveQuestionRoutes.get(`${BASE}/yeni`, async (c) => {
  const stream = await loadStream(c, idParam(c));
  return renderQuestionForm(c, stream, {
    question: null,
    values: { kind: "choice", body: "", options: [], correct: "" },
    errors: {},
    back: backOf(c.req.query("donus")),
  });
});

liveQuestionRoutes.post(`${BASE}/yeni`, async (c) => {
  const admin = requireAdmin(c);
  const stream = await loadStream(c, idParam(c));
  const form = await adminForm(c);
  const back = backOf(text(form, "donus"));
  const values = inputOf(form);
  const publish = text(form, "yayinla") === "1";
  const { value, errors } = validateQuestion(values);
  if (publish && isEnded(stream)) errors._ = ENDED.message;
  if (!value || Object.keys(errors).length > 0) {
    return renderQuestionForm(c, stream, { question: null, values, errors, back, status: 422 });
  }
  const result = await createLiveQuestion(c.env.DB, { streamId: stream.id, value, actor: admin.email, publish });
  if (!result.ok) {
    return renderQuestionForm(c, stream, {
      question: null,
      values,
      errors: {
        _:
          result.reason === "running"
            ? `${RUNNING.message} Soruyu taslak olarak kaydedebilirsiniz.`
            : "Bir yayında en çok 50 soru olabilir. Kullanmadığınız soruları silip tekrar deneyin.",
      },
      back,
      status: 422,
    });
  }
  if (publish) await refreshChatRooms(c.env, [stream.id]);
  return redirectWith(c, questionReturnPath(stream.id, back), {
    kind: "success",
    message: publish ? "Soru yayınlandı; izleyicilerin ekranında." : "Soru taslak olarak kaydedildi.",
  });
});

// Taslağı düzenleme formu (yayınlanan soru değişmez).
liveQuestionRoutes.get(`${BASE}/${QID}`, async (c) => {
  const stream = await loadStream(c, idParam(c));
  const back = backOf(c.req.query("donus"));
  const question = await loadQuestion(c, stream.id);
  if (!question) return redirectWith(c, questionReturnPath(stream.id, back), MISSING);
  if (question.status !== "draft") return redirectWith(c, questionReturnPath(stream.id, back), NOT_DRAFT);
  return renderQuestionForm(c, stream, { question, values: inputFromQuestion(question), errors: {}, back });
});

liveQuestionRoutes.post(`${BASE}/${QID}`, async (c) => {
  const admin = requireAdmin(c);
  const stream = await loadStream(c, idParam(c));
  const form = await adminForm(c);
  const back = backOf(text(form, "donus"));
  const question = await loadQuestion(c, stream.id);
  if (!question) return redirectWith(c, questionReturnPath(stream.id, back), MISSING);
  if (question.status !== "draft") return redirectWith(c, questionReturnPath(stream.id, back), NOT_DRAFT);
  const values = inputOf(form);
  const version = text(form, "surum");
  const publish = text(form, "yayinla") === "1";
  const { value, errors } = validateQuestion(values);
  if (publish && isEnded(stream)) errors._ = ENDED.message;
  if (!value || Object.keys(errors).length > 0) {
    return renderQuestionForm(c, stream, { question, values, errors, back, version, status: 422 });
  }
  const result = await updateLiveQuestion(c.env.DB, {
    streamId: stream.id,
    id: question.id,
    version,
    value,
    actor: admin.email,
    publish,
  });
  if (!result.ok && result.reason === "running") {
    return renderQuestionForm(c, stream, {
      question,
      values,
      errors: { _: `${RUNNING.message} Soruyu taslak olarak kaydedebilirsiniz.` },
      back,
      version,
      status: 422,
    });
  }
  if (!result.ok) {
    // Taslak bu arada değişti (ya da yayınlandı): yazılanlar korunur, form güncel sürümle yeniden kaydedilebilir.
    const current = await loadQuestion(c, stream.id);
    if (!current) return redirectWith(c, questionReturnPath(stream.id, back), MISSING);
    if (current.status !== "draft") return redirectWith(c, questionReturnPath(stream.id, back), NOT_DRAFT);
    return renderQuestionForm(c, stream, {
      question: current,
      values,
      errors: {
        _: "Soru bu sırada başka bir yerden değiştirildi; kaydedilmedi. Yazdıklarınız duruyor: kontrol edip yeniden kaydedin.",
      },
      back,
      version: current.updatedAt,
      status: 409,
    });
  }
  if (publish) await refreshChatRooms(c.env, [stream.id]);
  return redirectWith(c, questionReturnPath(stream.id, back), {
    kind: "success",
    message: publish ? "Soru yayınlandı; izleyicilerin ekranında." : "Taslak kaydedildi.",
  });
});

liveQuestionRoutes.post(`${BASE}/${QID}/yayinla`, async (c) => {
  const admin = requireAdmin(c);
  const stream = await loadStream(c, idParam(c));
  const form = await adminForm(c);
  const back = backOf(text(form, "donus"));
  const question = await loadQuestion(c, stream.id);
  if (!question) return done(c, stream.id, back, MISSING, 404);
  if (question.status !== "draft") {
    return done(c, stream.id, back, { kind: "warning", message: "Bu soru zaten yayınlanmış." });
  }
  if (isEnded(stream)) return done(c, stream.id, back, ENDED);
  const result = await publishLiveQuestion(c.env.DB, {
    streamId: stream.id,
    id: question.id,
    version: text(form, "surum"),
    label: questionLabel(question.body),
    actor: admin.email,
  });
  if (!result.ok && result.reason === "running") return done(c, stream.id, back, RUNNING);
  if (!result.ok) {
    return done(
      c,
      stream.id,
      back,
      {
        kind: "error",
        message: "Soru bu sırada başka bir yerden değiştirildi; yayınlanmadı. Sayfayı yenileyip tekrar deneyin.",
      },
      409,
    );
  }
  await refreshChatRooms(c.env, [stream.id]);
  return done(c, stream.id, back, { kind: "success", message: "Soru yayınlandı; izleyicilerin ekranında." });
});

liveQuestionRoutes.post(`${BASE}/${QID}/kapat`, async (c) => {
  const admin = requireAdmin(c);
  const stream = await loadStream(c, idParam(c));
  const form = await adminForm(c);
  const back = backOf(text(form, "donus"));
  const question = await loadQuestion(c, stream.id);
  if (!question) return done(c, stream.id, back, MISSING, 404);
  const closed = await closeLiveQuestion(c.env.DB, {
    streamId: stream.id,
    id: question.id,
    label: questionLabel(question.body),
    actor: admin.email,
  });
  if (!closed) {
    return done(c, stream.id, back, {
      kind: "warning",
      message: question.status === "draft" ? "Bu soru henüz yayınlanmadı." : "Bu soru zaten kapanmış.",
    });
  }
  await refreshChatRooms(c.env, [stream.id]);
  return done(c, stream.id, back, { kind: "success", message: "Soru kapandı; izleyiciler sonucu görüyor." });
});

liveQuestionRoutes.post(`${BASE}/${QID}/sil`, async (c) => {
  const admin = requireAdmin(c);
  const stream = await loadStream(c, idParam(c));
  const form = await adminForm(c);
  const back = backOf(text(form, "donus"));
  const question = await loadQuestion(c, stream.id);
  if (!question) return done(c, stream.id, back, { kind: "warning", message: "Soru zaten silinmiş." });
  const removed = await deleteLiveQuestion(c.env.DB, {
    streamId: stream.id,
    id: question.id,
    version: text(form, "surum"),
    label: questionLabel(question.body),
    actor: admin.email,
  });
  if (!removed) {
    return done(
      c,
      stream.id,
      back,
      {
        kind: "error",
        message:
          "Soru bu sırada değişti (yayınlanmış ya da kapanmış olabilir); silinmedi. Sayfayı yenileyip tekrar deneyin.",
      },
      409,
    );
  }
  if (question.status !== "draft") {
    // Odadaki cevaplar da hemen silinir; izleyicilerin ekranındaki soru kalkar. Oda o an ulaşılamazsa cevaplar en
    // çok 24 saat sonra kendiliğinden silinir.
    try {
      await chatRoom(c.env, stream.id).forgetQuestion(stream.id, question.id);
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_forget_failed", stream: stream.id, error: String(error) }));
    }
  }
  return done(c, stream.id, back, { kind: "success", message: "Soru silindi." });
});
