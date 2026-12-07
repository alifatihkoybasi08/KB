// Siteler arası istek sahteciliğine (CSRF) karşı iki katman:
//   1. Durum değiştiren her istekte köken denetimi (Sec-Fetch-Site / Origin / Referer). Başka bir
//      siteden gönderilen form ya da fetch isteği yönetim paneline veya formlara ulaşamaz.
//   2. Formlara gömülen imzalı belirteç: yönetim panelinde oturuma bağlı CSRF belirteci, herkese açık
//      formlarda formun bu site tarafından ve kısa süre önce üretildiğini gösteren zaman damgası.
import { hmacBase64Url, timingSafeEqual } from "./crypto.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isSameOriginRequest(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  const origin = new URL(request.url).origin;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const originHeader = request.headers.get("Origin");
  // "null": tarayıcı kökeni gizlemiş (ör. sayfanın Referrer-Policy'si no-referrer). Karar, tarayıcının kendi
  // bildirdiği Sec-Fetch-Site'a kalır; korumalı çerçeve (sandbox) gibi gerçek yabancı kökenler "cross-site" gelir.
  if (originHeader === "null") return fetchSite === "same-origin";
  if (originHeader !== null) return originHeader === origin;
  const referer = request.headers.get("Referer");
  if (referer) {
    try {
      return new URL(referer).origin === origin;
    } catch {
      return false;
    }
  }
  // Ne Origin ne Referer var: yalnız tarayıcı aynı köken olduğunu açıkça bildiriyorsa kabul edilir.
  return fetchSite === "same-origin";
}

export async function csrfToken(secret: string, sessionId: string): Promise<string> {
  return hmacBase64Url(secret, "csrf", sessionId);
}

export async function verifyCsrfToken(secret: string, sessionId: string, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || token.length === 0 || token.length > 100) return false;
  return timingSafeEqual(await csrfToken(secret, sessionId), token);
}

export type StampResult = "ok" | "invalid" | "too_fast" | "expired";

/** Herkese açık formlara gömülen imzalı zaman damgası: "<saniye>.<imza>". */
export async function createFormStamp(secret: string, purpose: string, nowMs: number = Date.now()): Promise<string> {
  const seconds = Math.floor(nowMs / 1000);
  return `${seconds}.${await hmacBase64Url(secret, `form:${purpose}`, String(seconds))}`;
}

export async function verifyFormStamp(
  secret: string,
  purpose: string,
  stamp: unknown,
  limits: { minSeconds: number; maxSeconds: number },
  nowMs: number = Date.now(),
): Promise<StampResult> {
  if (typeof stamp !== "string" || stamp.length > 100) return "invalid";
  const match = /^(\d{9,11})\.([A-Za-z0-9_-]{20,})$/.exec(stamp);
  if (!match?.[1] || !match[2]) return "invalid";
  const expected = await hmacBase64Url(secret, `form:${purpose}`, match[1]);
  if (!timingSafeEqual(expected, match[2])) return "invalid";
  const age = Math.floor(nowMs / 1000) - Number(match[1]);
  if (age < limits.minSeconds) return "too_fast";
  if (age > limits.maxSeconds) return "expired";
  return "ok";
}
