// /yonetim/icerik/canli-yayinlar/<yayın>/soru-seti: soru setini yayında sırayla verme (Canlı sohbet ekranındaki
// "Soru seti" bölümü): başlat, sıradaki soru, duraklat, devam et, bitir. Kurallar src/services/question-runs.ts'de.
//
// Her işlem panelin oturum ve CSRF korumasından geçen bir form gönderimidir. Betikle gönderilen işlem setin yeni
// hâliyle JSON cevap alır (sayfa yenilenmez); betik yoksa Canlı sohbet ekranına yönlendirme ve bildirim. İşlemden sonra
// yayının sohbet odası uyarılır: yeni soru ve kalan süre izleyicilere hemen gider, süreli setin zamanlayıcısı kurulur.
import { Hono } from "hono";
import { getRun } from "../../data/question-sets.ts";
import { refreshChatRooms } from "../../services/chat.ts";
import {
  nextQuestion,
  pauseRun,
  type RunFailure,
  type RunResult,
  resumeRun,
  startRun,
  stopRun,
} from "../../services/question-runs.ts";
import { type QuestionRun, runView } from "../../shared/question-sets.ts";
import type { AppEnv } from "../../types.ts";
import { chatBase } from "../../views/admin/chat.tsx";
import type { Flash } from "../../views/admin/layout.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, requireAdmin, text } from "./support.tsx";

export const questionRunRoutes = new Hono<AppEnv>();

const BASE = "/canli-yayinlar/:id{[0-9]+}/soru-seti";

const FAILURES: Record<RunFailure, Flash> = {
  ended: { kind: "error", message: "Yayın bittiği için soru seti verilemez." },
  set: { kind: "error", message: "Set bulunamadı; silinmiş olabilir. Sayfayı yenileyip başka bir set seçin." },
  empty: {
    kind: "error",
    message: "Bu sette verilebilecek soru yok. Setin sorularını Canlı yayın → Set soruları bölümünde ekleyin.",
  },
  running: { kind: "warning", message: "Bu yayında zaten bir soru seti sürüyor." },
  limit: {
    kind: "error",
    message:
      "Bir yayında en çok 50 soru olabilir; bu setle sınır aşılıyor. Kullanmadığınız soruları yayının kaydından silip tekrar deneyin.",
  },
  none: { kind: "warning", message: "Süren bir soru seti yok; set bitmiş olabilir." },
  conflict: {
    kind: "warning",
    message: "Set bu sırada ilerledi (süre doldu ya da başka bir ekrandan basıldı); ekrandaki hâli güncellendi.",
  },
  timed: { kind: "error", message: "Yalnız süreli set duraklatılabilir." },
};

function wantsJson(c: AdminCtx): boolean {
  return (c.req.header("Accept") ?? "").includes("application/json");
}

/** İşlemin sonucu: betikle gönderildiyse JSON (setin güncel hâliyle), değilse Canlı sohbet ekranına yönlendirme. */
async function finish(c: AdminCtx, streamId: number, result: RunResult, success: string): Promise<Response> {
  let run: QuestionRun | null;
  let flash: Flash;
  let status: 200 | 409 | 422 = 200;
  if (result.ok) {
    run = result.run;
    flash = { kind: "success", message: success };
  } else {
    // Ekran setin güncel hâlini alır (set bu arada ilerlemiş ya da bitmiş olabilir).
    run = await getRun(c.env.DB, streamId);
    flash = FAILURES[result.reason];
    status = result.reason === "conflict" ? 409 : flash.kind === "error" ? 422 : 200;
  }
  if (result.ok || result.reason === "ended" || result.reason === "conflict") await refreshChatRooms(c.env, [streamId]);
  if (wantsJson(c)) {
    c.header("Cache-Control", "no-store");
    return c.json(
      {
        ok: flash.kind !== "error",
        kind: flash.kind,
        message: flash.message,
        run: run ? runView(run, Date.now()) : null,
      },
      status,
    );
  }
  return redirectWith(c, chatBase(streamId), flash);
}

questionRunRoutes.post(`${BASE}/baslat`, async (c) => {
  const admin = requireAdmin(c);
  const streamId = idParam(c);
  const form = await adminForm(c);
  const setId = Number(text(form, "set"));
  if (!Number.isSafeInteger(setId) || setId <= 0) return finish(c, streamId, { ok: false, reason: "set" }, "");
  const result = await startRun(c.env.DB, { streamId, setId, actor: admin.email });
  return finish(c, streamId, result, "Set başladı: ilk soru izleyicilerin ekranında.");
});

questionRunRoutes.post(`${BASE}/sonraki`, async (c) => {
  const admin = requireAdmin(c);
  const streamId = idParam(c);
  const form = await adminForm(c);
  const result = await nextQuestion(c.env.DB, { streamId, version: text(form, "surum"), actor: admin.email });
  const message =
    result.ok && result.run === null
      ? "Sette başka soru kalmadı: yayındaki soru kapandı, set bitti."
      : "Sıradaki soru izleyicilerin ekranında.";
  return finish(c, streamId, result, message);
});

questionRunRoutes.post(`${BASE}/duraklat`, async (c) => {
  requireAdmin(c);
  const streamId = idParam(c);
  await adminForm(c);
  return finish(c, streamId, await pauseRun(c.env.DB, { streamId }), "Set duraklatıldı; süre işlemiyor.");
});

questionRunRoutes.post(`${BASE}/devam`, async (c) => {
  requireAdmin(c);
  const streamId = idParam(c);
  await adminForm(c);
  return finish(c, streamId, await resumeRun(c.env.DB, { streamId }), "Set sürüyor; süre kaldığı yerden işliyor.");
});

questionRunRoutes.post(`${BASE}/bitir`, async (c) => {
  const admin = requireAdmin(c);
  const streamId = idParam(c);
  await adminForm(c);
  return finish(c, streamId, await stopRun(c.env.DB, { streamId, actor: admin.email }), "Set bitti.");
});
