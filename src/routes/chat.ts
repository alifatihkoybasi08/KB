// Canlı sohbetin izleyici uçları: sohbet bağlantısı (WebSocket), takma adla katılım ve canlı soruyu cevaplamadan
// önceki bot doğrulaması. Sohbetin kuralları, mesajlar ve cevaplar sohbet odasındadır (src/chat/room.ts); burada
// bağlantı açılmadan önceki denetimler yapılır.
import type { Context } from "hono";
import { Hono } from "hono";
import { type ChatRole, ROOM_HEADERS } from "../chat/room.ts";
import { getStreamChat, getStreamStatus } from "../data/live.ts";
import { createChatTicket } from "../lib/chat-ticket.ts";
import { clientIp, deviceHash, ensureDeviceHash, formText, ipHash, readForm } from "../lib/forms.ts";
import { HttpError, problemResponse, statusTitle } from "../lib/http.ts";
import { loadSettings } from "../lib/settings.ts";
import { verifyTurnstile } from "../lib/turnstile.ts";
import { chatRoom } from "../services/chat.ts";
import {
  CHAT_JOIN_ACTION,
  CHAT_JOIN_PATH,
  CHAT_SOCKET_PATH,
  cleanNickname,
  NICKNAME_MESSAGES,
  nicknameProblem,
} from "../shared/chat.ts";
import { createContentFilter } from "../shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../shared/content-filter-data.ts";
import { effectiveStatus } from "../shared/live.ts";
import { QUESTION_VERIFY_ACTION, QUESTION_VERIFY_PATH } from "../shared/live-question.ts";
import type { AppEnv } from "../types.ts";

type Ctx = Context<AppEnv>;

export const chatRoutes = new Hono<AppEnv>();

const STREAM_ID_RE = /^[1-9][0-9]{0,11}$/;
/** Katılım formu yalnız takma ad ve doğrulama belirtecini taşır. */
const JOIN_MAX_BYTES = 8 * 1024;

export function streamIdFrom(raw: string | undefined | null): number | null {
  return raw && STREAM_ID_RE.test(raw) ? Number(raw) : null;
}

/**
 * WebSocket bağlantısı yalnız sitenin kendi sayfalarından açılabilir. Tarayıcı bu isteklerde Origin başlığını
 * her zaman gönderir; başka bir site ziyaretçinin çereziyle sohbete bağlanamaz.
 */
export function isOwnOrigin(c: Ctx): boolean {
  return c.req.header("Origin") === new URL(c.req.url).origin;
}

export function requireSocketUpgrade(c: Ctx): void {
  if ((c.req.header("Upgrade") ?? "").toLowerCase() !== "websocket") {
    throw new HttpError(426, "Bu adres yalnız sohbet bağlantısı (WebSocket) kabul eder.", {
      headers: { Upgrade: "websocket" },
    });
  }
  if (!isOwnOrigin(c)) throw new HttpError(403, "Sohbet bağlantısı başka bir siteden açılamaz.");
}

/**
 * Odaya giden bağlantı isteği. Rol, cihaz ve IP özetleri yalnız Worker'ın koyduğu başlıklarla gider; tarayıcının
 * gönderdiği aynı adlı başlıklar atılır. Çerezler ve diğer başlıklar odaya gönderilmez.
 */
export function roomRequest(
  original: Request,
  input: { streamId: number; role: ChatRole; device?: string | null; ip?: string | null },
): Request {
  const headers = new Headers({ Upgrade: "websocket" });
  for (const [name, value] of original.headers) {
    if (name.toLowerCase().startsWith("sec-websocket-")) headers.set(name, value);
  }
  headers.set(ROOM_HEADERS.stream, String(input.streamId));
  headers.set(ROOM_HEADERS.role, input.role);
  if (input.device) headers.set(ROOM_HEADERS.device, input.device);
  if (input.ip) headers.set(ROOM_HEADERS.ip, input.ip);
  return new Request(new URL(original.url).origin + CHAT_SOCKET_PATH, { headers });
}

// İzleyicinin sohbet bağlantısı. Yayın yoksa ya da bittiyse bağlantı açılmaz (tarayıcı durumu saat
// sorgusundan öğrenir). Cihaz çerezi yoksa bağlantı yalnız okumak içindir; katılınca yeniden bağlanılır.
chatRoutes.get(CHAT_SOCKET_PATH, async (c) => {
  requireSocketUpgrade(c);
  const id = streamIdFrom(c.req.query("yayin"));
  if (id === null) throw new HttpError(422, "Yayın numarası geçersiz.");
  const row = await getStreamStatus(c.env.DB, id);
  if (!row) throw new HttpError(404, "Yayın bulunamadı.");
  if (effectiveStatus(row.status, Date.parse(row.starts_at), Date.now()) === "ended") {
    throw new HttpError(410, "Yayın sona erdi; sohbet kapandı.");
  }
  const [device, ip] = await Promise.all([deviceHash(c), ipHash(c)]);
  return chatRoom(c.env, id).fetch(roomRequest(c.req.raw, { streamId: id, role: "viewer", device, ip }));
});

function joinProblem(status: number, detail: string, field?: "takma_ad" | "dogrulama"): Response {
  return problemResponse({
    type: "about:blank",
    title: statusTitle(status),
    status,
    detail,
    ...(field ? { errors: { [field]: detail } } : {}),
  });
}

// Takma adla katılım: ad denetlenir, Turnstile doğrulanır ve kısa ömürlü, imzalı bir sohbet bileti verilir.
// Bilet sohbet bağlantısından odaya gönderilir; adın odada boş olup olmadığına oda karar verir.
chatRoutes.post(CHAT_JOIN_PATH, async (c) => {
  const form = await readForm(c, JOIN_MAX_BYTES);
  const id = streamIdFrom(formText(form, "yayin"));
  if (id === null) return joinProblem(422, "Yayın numarası geçersiz.");
  const db = c.env.DB;
  const [row, settings] = await Promise.all([getStreamChat(db, id), loadSettings(db)]);
  if (!row) return joinProblem(404, "Yayın bulunamadı.");
  if (effectiveStatus(row.status, Date.parse(row.starts_at), Date.now()) === "ended") {
    return joinProblem(410, "Yayın sona erdi; sohbet kapandı.");
  }
  if (row.chat_mode === "closed" || row.chat_mode === "admins") {
    return joinProblem(409, row.chat_mode === "closed" ? settings.chat.closedText : settings.chat.adminsText);
  }

  // Ad, doğrulamadan önce denetlenir: ad uygun değilse doğrulama belirteci harcanmaz, yeni adla yeniden kullanılır.
  const nickname = cleanNickname(formText(form, "takma_ad"));
  const filter = createContentFilter(CONTENT_FILTER_DATA, settings.moderation.extraWords);
  const problem = nicknameProblem(nickname, filter, [settings.chat.adminName, settings.site.name]);
  if (problem) return joinProblem(422, NICKNAME_MESSAGES[problem], "takma_ad");

  const config = c.var.config;
  const turnstile = await verifyTurnstile(config, form.get("cf-turnstile-response"), {
    ip: clientIp(c),
    action: CHAT_JOIN_ACTION,
    idempotencyKey: crypto.randomUUID(),
    hostname: config.siteUrl.hostname,
  });
  if (!turnstile.ok) {
    return turnstile.reason === "unavailable"
      ? joinProblem(503, "Bot doğrulaması şu an yapılamıyor. Lütfen biraz sonra tekrar deneyin.")
      : joinProblem(400, "Doğrulama tamamlanamadı. Kutucuğun onaylanmasını bekleyip tekrar deneyin.", "dogrulama");
  }

  const device = await ensureDeviceHash(c);
  const ticket = await createChatTicket(config.hashSecret, { streamId: id, deviceHash: device, nickname });
  c.header("Cache-Control", "no-store");
  return c.json({ ticket, nick: nickname });
});

// Canlı soruyu cevaplamadan önceki bot doğrulaması: sohbete katılmamış izleyici içindir, takma ad istemez. Turnstile
// doğrulanınca takma adsız, kısa ömürlü bir bilet verilir; bilet cevapla birlikte odaya gider ve oda cihazı bu
// yayın için doğrulanmış sayar. Cihaz çerezi yoksa burada yazılır (tarayıcı sonra yeniden bağlanır).
chatRoutes.post(QUESTION_VERIFY_PATH, async (c) => {
  const form = await readForm(c, JOIN_MAX_BYTES);
  const id = streamIdFrom(formText(form, "yayin"));
  if (id === null) return joinProblem(422, "Yayın numarası geçersiz.");
  const row = await getStreamStatus(c.env.DB, id);
  if (!row) return joinProblem(404, "Yayın bulunamadı.");
  if (effectiveStatus(row.status, Date.parse(row.starts_at), Date.now()) === "ended") {
    return joinProblem(410, "Yayın sona erdi.");
  }
  const config = c.var.config;
  const turnstile = await verifyTurnstile(config, form.get("cf-turnstile-response"), {
    ip: clientIp(c),
    action: QUESTION_VERIFY_ACTION,
    idempotencyKey: crypto.randomUUID(),
    hostname: config.siteUrl.hostname,
  });
  if (!turnstile.ok) {
    return turnstile.reason === "unavailable"
      ? joinProblem(503, "Bot doğrulaması şu an yapılamıyor. Lütfen biraz sonra tekrar deneyin.")
      : joinProblem(400, "Doğrulama tamamlanamadı. Kutucuğun onaylanmasını bekleyip tekrar deneyin.", "dogrulama");
  }
  const device = await ensureDeviceHash(c);
  const ticket = await createChatTicket(config.hashSecret, { streamId: id, deviceHash: device, nickname: "" });
  c.header("Cache-Control", "no-store");
  return c.json({ ticket });
});
