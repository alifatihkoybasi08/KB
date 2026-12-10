// /yonetim/canli-sohbet: canlı sohbetin moderasyon ekranı ve işlemleri.
//
// Ekranın canlı akışı yönetici bağlantısından gelir (/yonetim/canli-sohbet/<yayın>/baglan; yalnız dinler). Her
// işlem panelin oturum ve CSRF korumasından geçen bir form gönderimidir: betik varsa sayfa yenilenmeden JSON
// cevapla, yoksa yönlendirme ve bildirimle sonuçlanır. Silme, engelleme, engel kaldırma, temizleme ve mod
// değişikliği işlem kaydına yazılır; kayda takma ad ya da mesaj yazılmaz (kişisel veri 24 saatten uzun tutulmaz).
import { Hono } from "hono";
import type { ModerationResult } from "../../chat/room.ts";
import { getCurrentStream, type LiveStream } from "../../data/live.ts";
import { listStreamQuestions } from "../../data/live-questions.ts";
import { listSetsForPicker } from "../../data/question-sets.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../../lib/audit.ts";
import { nextVersion } from "../../lib/db.ts";
import { HttpError } from "../../lib/http.ts";
import { loadSettings } from "../../lib/settings.ts";
import { chatRoom, refreshChatRooms } from "../../services/chat.ts";
import { CHAT_ERROR_MESSAGES, type ChatErrorCode } from "../../shared/chat.ts";
import { LIMITS } from "../../shared/limits.ts";
import { CHAT_MODE_LABELS, effectiveStatus, isChatMode } from "../../shared/live.ts";
import type { AppEnv } from "../../types.ts";
import { ChatModerationEmpty, ChatModerationPage, chatBase } from "../../views/admin/chat.tsx";
import type { Flash } from "../../views/admin/layout.tsx";
import { requireSocketUpgrade, roomRequest } from "../chat.ts";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin, text } from "./support.tsx";

export const chatAdminRoutes = new Hono<AppEnv>();

const TITLE = "Canlı sohbet";

async function loadStream(c: AdminCtx, id: number): Promise<LiveStream> {
  const stream = await c.env.DB.prepare(
    `SELECT id, title, description_md, source_id, starts_at, show_on_home, chat_mode, slow_mode_seconds, status,
            live_at, ended_at, updated_at
       FROM live_streams WHERE id = ?`,
  )
    .bind(id)
    .first<LiveStream>();
  if (!stream) throw new HttpError(404, "Yayın bulunamadı; silinmiş olabilir.");
  return stream;
}

function wantsJson(c: AdminCtx): boolean {
  return (c.req.header("Accept") ?? "").includes("application/json");
}

/** İşlemin sonucu: betikle gönderildiyse JSON, değilse ekrana yönlendirme ve bildirim. */
async function done(
  c: AdminCtx,
  id: number,
  flash: Flash,
  status: 200 | 404 | 409 | 422 = flash.kind === "error" ? 422 : 200,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  if (wantsJson(c)) {
    c.header("Cache-Control", "no-store");
    return c.json({ ok: flash.kind !== "error", kind: flash.kind, message: flash.message, ...extra }, status);
  }
  return redirectWith(c, chatBase(id), flash);
}

function messageId(form: FormData, name: string): number | null {
  const raw = text(form, name);
  return /^[1-9][0-9]{0,15}$/.test(raw) ? Number(raw) : null;
}

const MISSING_MESSAGE = "Mesaj bulunamadı; silinmiş ya da zaten işlenmiş olabilir.";

function moderationFlash(result: ModerationResult, success: string): Flash {
  if (result === "ok") return { kind: "success", message: success };
  if (result === "admin") return { kind: "error", message: "Yönetici mesajını yazan engellenemez." };
  return { kind: "warning", message: MISSING_MESSAGE };
}

async function audit(c: AdminCtx, id: number, action: string, detail: Record<string, unknown> = {}): Promise<void> {
  const admin = requireAdmin(c);
  await auditStatement(c.env.DB, admin.email, action, "live_streams", id, detail).run();
}

// Planlanmış ya da süren yayının ekranı; yayın yoksa boş bilgi.
chatAdminRoutes.get("/", async (c) => {
  const stream = await getCurrentStream(c.env.DB, Date.now());
  if (stream) return c.redirect(chatBase(stream.id), 302);
  return renderAdmin(
    c,
    { title: TITLE, lead: "Yayın sayfasındaki sohbeti buradan yönetirsiniz." },
    <ChatModerationEmpty />,
  );
});

chatAdminRoutes.get("/:id{[0-9]+}", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const [stream, settings, questions, sets] = await Promise.all([
    loadStream(c, id),
    loadSettings(c.env.DB),
    listStreamQuestions(c.env.DB, id),
    listSetsForPicker(c.env.DB),
  ]);
  const snapshot = await chatRoom(c.env, id).snapshot(id);
  const ended = effectiveStatus(stream.status, Date.parse(stream.starts_at), Date.now()) === "ended";
  // Ekran kendi adresine WebSocket bağlantısı açar.
  c.set("csp", { ...c.var.csp, chat: true });
  return renderAdmin(
    c,
    {
      title: TITLE,
      lead: "Mesajları canlı izleyin; onay bekleyenleri onaylayın ya da reddedin, kurala uymayanları silin ya da engelleyin.",
    },
    <ChatModerationPage
      csrf={admin.csrf}
      stream={stream}
      snapshot={snapshot}
      adminName={settings.chat.adminName}
      badge={settings.chat.adminBadge}
      answerLabel={settings.liveQuestion.chatLabel}
      drafts={questions.filter((question) => question.status === "draft")}
      sets={sets}
      ended={ended}
    />,
  );
});

// Yönetici bağlantısı: yalnız dinler (yeni mesajlar, kuyruk, engeller). İşlemler aşağıdaki formlarla yapılır.
chatAdminRoutes.get("/:id{[0-9]+}/baglan", async (c) => {
  requireAdmin(c);
  requireSocketUpgrade(c);
  const id = idParam(c);
  await loadStream(c, id);
  return chatRoom(c.env, id).fetch(roomRequest(c.req.raw, { streamId: id, role: "admin" }));
});

// Sohbet modu ve yavaş mod. Kayıt sürüm koşuluna bağlıdır (yayının kaydı bu arada değiştiyse yazılmaz).
chatAdminRoutes.post("/:id{[0-9]+}/ayarlar", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const form = await adminForm(c);
  const mode = text(form, "mod");
  const slowRaw = text(form, "yavas") || "0";
  const slow = /^[0-9]{1,3}$/.test(slowRaw) ? Number(slowRaw) : Number.NaN;
  const version = text(form, "surum");
  if (!isChatMode(mode)) return done(c, id, { kind: "error", message: "Listeden bir sohbet modu seçin." });
  if (!(slow >= 0 && slow <= 600)) {
    return done(c, id, { kind: "error", message: "Yavaş mod 0 ile 600 saniye arasında olmalı." });
  }
  const db = c.env.DB;
  const updatedAt = nextVersion(version);
  const [result] = await db.batch([
    db
      .prepare(
        "UPDATE live_streams SET chat_mode = ?, slow_mode_seconds = ?, updated_at = ? WHERE id = ? AND updated_at = ?",
      )
      .bind(mode, slow, updatedAt, id, version),
    auditStatement(db, admin.email, "live.chat_settings", "live_streams", id, { mode, slow }, PREVIOUS_CHANGED),
  ]);
  if ((result?.meta.changes ?? 0) === 0) {
    // Betikli ekran, kaydın güncel hâliyle formu yeniler (betiksiz ekran yönlendirmeyle yeniden çizilir).
    const current = await loadStream(c, id);
    return done(
      c,
      id,
      {
        kind: "error",
        message:
          "Yayının kaydı bu sırada başka bir yerden değiştirildi; sohbet modu kaydedilmedi. Ekran güncellendi, tekrar deneyin.",
      },
      409,
      { version: current.updated_at, mode: current.chat_mode, slow: current.slow_mode_seconds },
    );
  }
  await refreshChatRooms(c.env, [id]);
  const slowText = slow > 0 ? `, yavaş mod ${slow} saniye` : "";
  return done(c, id, { kind: "success", message: `Sohbet modu: ${CHAT_MODE_LABELS[mode]}${slowText}.` }, 200, {
    version: updatedAt,
    mode,
    slow,
  });
});

const ADMIN_POST_ERRORS: Partial<Record<ChatErrorCode | "missing", string>> = {
  missing: "Yayın bulunamadı; silinmiş olabilir.",
  ended: "Yayın bittiği için sohbete yazılamaz.",
  closed: "Sohbet modu “Yorum kapalı” iken yazılamaz; önce modu değiştirin.",
  empty: "Boş mesaj gönderilemez.",
  long: `Mesaj en çok ${LIMITS.chat.messageMax} karakter olabilir.`,
};

// Yönetici olarak yazma: mesaj yönetici adıyla ve rozetle görünür.
chatAdminRoutes.post("/:id{[0-9]+}/yaz", async (c) => {
  const id = idParam(c);
  const form = await adminForm(c);
  const settings = await loadSettings(c.env.DB);
  const result = await chatRoom(c.env, id).adminPost(id, text(form, "mesaj"), settings.chat.adminName);
  if (!result.ok) {
    const message = ADMIN_POST_ERRORS[result.code] ?? CHAT_ERROR_MESSAGES[result.code as ChatErrorCode];
    return done(
      c,
      id,
      { kind: "error", message: message ?? "Mesaj gönderilemedi." },
      result.code === "missing" ? 404 : 422,
    );
  }
  return done(c, id, { kind: "success", message: "Mesajınız sohbete gönderildi." });
});

chatAdminRoutes.post("/:id{[0-9]+}/onayla", async (c) => {
  const id = idParam(c);
  const target = messageId(await adminForm(c), "mesaj");
  const result = target === null ? "missing" : await chatRoom(c.env, id).approve(id, target);
  return done(c, id, moderationFlash(result, "Mesaj onaylandı; herkese görünüyor."));
});

chatAdminRoutes.post("/:id{[0-9]+}/reddet", async (c) => {
  const id = idParam(c);
  const target = messageId(await adminForm(c), "mesaj");
  const result = target === null ? "missing" : await chatRoom(c.env, id).reject(id, target);
  return done(c, id, moderationFlash(result, "Mesaj reddedildi."));
});

chatAdminRoutes.post("/:id{[0-9]+}/sil", async (c) => {
  const id = idParam(c);
  const target = messageId(await adminForm(c), "mesaj");
  const result = target === null ? "missing" : await chatRoom(c.env, id).remove(id, target);
  if (result === "ok") await audit(c, id, "live.chat_delete");
  return done(c, id, moderationFlash(result, "Mesaj silindi."));
});

chatAdminRoutes.post("/:id{[0-9]+}/engelle", async (c) => {
  const id = idParam(c);
  const target = messageId(await adminForm(c), "mesaj");
  const result = target === null ? "missing" : await chatRoom(c.env, id).block(id, target);
  if (result === "ok") await audit(c, id, "live.chat_block");
  return done(c, id, moderationFlash(result, "İzleyici engellendi; mesajları silindi."));
});

chatAdminRoutes.post("/:id{[0-9]+}/engel-kaldir", async (c) => {
  const id = idParam(c);
  const target = messageId(await adminForm(c), "engel");
  const result = target === null ? "missing" : await chatRoom(c.env, id).unblock(id, target);
  if (result === "ok") await audit(c, id, "live.chat_unblock");
  return done(
    c,
    id,
    result === "ok"
      ? { kind: "success", message: "Engel kaldırıldı." }
      : { kind: "warning", message: "Engel bulunamadı; zaten kaldırılmış olabilir." },
  );
});

chatAdminRoutes.post("/:id{[0-9]+}/temizle", async (c) => {
  const id = idParam(c);
  const removed = await chatRoom(c.env, id).clear(id);
  await audit(c, id, "live.chat_clear", { removed });
  return done(c, id, { kind: "success", message: `Sohbet temizlendi (${removed} mesaj silindi).` });
});
