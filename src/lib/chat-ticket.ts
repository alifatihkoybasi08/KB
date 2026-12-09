// Sohbet bileti: izleyici Turnstile doğrulamasını geçip takma adını seçince verilen, kısa ömürlü ve imzalı
// belge. Bilet sohbet bağlantısı üzerinden odaya gönderilir; oda imzayı, süreyi, yayını ve cihazı denetleyip
// izleyiciyi o takma adla sohbete alır. Bilet kişiyi değil cihazı (rastgele cihaz çerezinin özetini) taşır.
//
// Biçim: base64url(JSON) + "." + base64url(HMAC-SHA-256(HASH_SECRET, "chat-ticket:" + base64url(JSON)))
import { LIMITS } from "../shared/limits.ts";
import { base64UrlDecode, base64UrlEncode, hmacBase64Url, timingSafeEqual } from "./crypto.ts";

const PURPOSE = "chat-ticket";
const DEVICE_RE = /^[0-9a-f]{64}$/;

export interface ChatTicket {
  /** Yayın numarası. */
  s: number;
  /** Cihaz özeti (HMAC). */
  d: string;
  /** Takma ad (denetimden geçmiş hâli). */
  n: string;
  /** Geçerliliğin bittiği an (ms). */
  x: number;
}

export async function createChatTicket(
  secret: string,
  input: { streamId: number; deviceHash: string; nickname: string },
  nowMs: number = Date.now(),
): Promise<string> {
  const payload: ChatTicket = {
    s: input.streamId,
    d: input.deviceHash,
    n: input.nickname,
    x: nowMs + LIMITS.chat.ticketMs,
  };
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  return `${body}.${await hmacBase64Url(secret, PURPOSE, body)}`;
}

/** İmzası doğru ve süresi dolmamış biletin içeriği; değilse null. */
export async function readChatTicket(
  secret: string,
  value: string,
  nowMs: number = Date.now(),
): Promise<ChatTicket | null> {
  if (value.length > 1024) return null;
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra !== undefined) return null;
  if (!timingSafeEqual(await hmacBase64Url(secret, PURPOSE, body), signature)) return null;
  const bytes = base64UrlDecode(body);
  if (!bytes) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { s, d, n, x } = data as Record<string, unknown>;
  if (!Number.isSafeInteger(s) || typeof d !== "string" || !DEVICE_RE.test(d) || typeof n !== "string") return null;
  if (typeof x !== "number" || !Number.isFinite(x) || x <= nowMs) return null;
  return { s: s as number, d, n, x };
}
