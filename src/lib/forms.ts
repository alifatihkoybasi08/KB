// Herkese açık formların ortak denetimleri: gövde boyutu ve türü, tuzak alanı (honeypot), imzalı zaman
// damgası, Turnstile ve cihaz çerezi. İş kuralları (alanların anlamı) ilgili serviste kalır.
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { LIMITS } from "../shared/limits.ts";
import { cleanInput } from "../shared/text.ts";
import { TURNSTILE_UNLOADED_TEXT } from "../shared/turnstile.ts";
import type { AppEnv } from "../types.ts";
import { hmacHex, randomToken } from "./crypto.ts";
import { createFormStamp, verifyFormStamp } from "./csrf.ts";
import { HttpError } from "./http.ts";
import { verifyTurnstile } from "./turnstile.ts";

type Ctx = Context<AppEnv>;

export const DEVICE_COOKIE = "kb_cihaz";
const DEVICE_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * İsteğin gövdesini en çok maxBytes bayt olarak okur ve read ile çözer (form ya da JSON). Content-Length bildirildiyse
 * ona bakılır: gövde bildirilen uzunlukta gelir. Bildirilmediyse (parçalı gönderim) baytlar okunurken sayılır; sınır
 * aşılınca okuma durur ve 413 döner. Sınırı aşan gövde hiçbir zaman bütünüyle belleğe alınmaz.
 */
export async function readBounded<T>(
  request: Request,
  maxBytes: number,
  tooLarge: string | undefined,
  read: (body: Request | Response) => Promise<T>,
): Promise<T> {
  const declared = Number(request.headers.get("Content-Length") ?? "NaN");
  if (Number.isSafeInteger(declared) && declared >= 0) {
    if (declared > maxBytes) throw new HttpError(413, tooLarge);
    return read(request);
  }
  if (!request.body) return read(request);
  let total = 0;
  let exceeded = false;
  const counted = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          exceeded = true;
          controller.error(new HttpError(413, tooLarge));
        } else {
          controller.enqueue(chunk);
        }
      },
    }),
  );
  try {
    return await read(
      new Response(counted, { headers: { "Content-Type": request.headers.get("Content-Type") ?? "" } }),
    );
  } catch (error) {
    if (exceeded) throw new HttpError(413, tooLarge);
    throw error;
  }
}

const parsedForms = new WeakMap<Request, Promise<FormData>>();

/**
 * Form gövdesi (multipart ya da urlencoded), en çok maxBytes bayt. Aynı istekte ikinci çağrı ilk sonucu döner (gövde bir
 * kez okunabilir; panelde güvenlik belirteci ara katmanda, alanlar rotada okunur).
 */
export function readFormBody(request: Request, maxBytes: number, tooLarge: string): Promise<FormData> {
  let parsed = parsedForms.get(request);
  if (!parsed) {
    parsed = readBounded(request, maxBytes, tooLarge, async (body) => {
      try {
        return await body.formData();
      } catch {
        throw new HttpError(400, "Form verisi okunamadı.");
      }
    });
    parsedForms.set(request, parsed);
  }
  return parsed;
}

/** Gövdeyi okur: yalnız form türleri kabul edilir ve boyut sınırı aşılamaz (Content-Length olsa da olmasa da). */
export async function readForm(c: Ctx, maxBytes: number): Promise<FormData> {
  const type = (c.req.header("Content-Type") ?? "").toLowerCase();
  if (!type.startsWith("multipart/form-data") && !type.startsWith("application/x-www-form-urlencoded")) {
    throw new HttpError(415, "Form verisi bekleniyordu.");
  }
  return readFormBody(c.req.raw, maxBytes, "Gönderilen dosyalar çok büyük. Fotoğrafları küçültüp tekrar deneyin.");
}

/** Metin alanı: yoksa ya da dosyaysa boş metin döner; görünmez karakterler temizlenir. */
export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? cleanInput(value) : "";
}

export function formChecked(form: FormData, name: string): boolean {
  return form.get(name) === "1";
}

export function formFiles(form: FormData, name: string): File[] {
  return form.getAll(name).filter((value): value is File => typeof value !== "string" && value.size > 0);
}

export function clientIp(c: Ctx): string {
  return c.req.header("CF-Connecting-IP") ?? "";
}

export async function ipHash(c: Ctx): Promise<string | null> {
  const ip = clientIp(c);
  return ip ? hmacHex(c.var.config.hashSecret, "ip", ip) : null;
}

/**
 * Cihaz çerezi (rastgele kimlik): günlük soru ve yorum sınırı ve bir soruya cihaz başına tek oy için kullanılır, kişiyi
 * tanımlamaz. Çerez yoksa yenisi yazılır; çerezin değeri döner.
 */
export function ensureDeviceCookie(c: Ctx): string {
  const current = getCookie(c, DEVICE_COOKIE);
  if (current && DEVICE_RE.test(current)) return current;
  const value = randomToken(32);
  setCookie(c, DEVICE_COOKIE, value, {
    path: "/",
    httpOnly: true,
    secure: c.var.config.secureCookies,
    sameSite: "Lax",
    maxAge: 400 * 24 * 60 * 60,
  });
  return value;
}

export async function deviceHash(c: Ctx): Promise<string | null> {
  const value = getCookie(c, DEVICE_COOKIE);
  return value && DEVICE_RE.test(value) ? hmacHex(c.var.config.hashSecret, "device", value) : null;
}

/** Cihaz çerezinin özeti; çerez yoksa (ilk oy) aynı yanıtta yenisi yazılır ve onun özeti döner. */
export async function ensureDeviceHash(c: Ctx): Promise<string> {
  return hmacHex(c.var.config.hashSecret, "device", ensureDeviceCookie(c));
}

export interface FreshForm {
  stamp: string;
  idempotencyKey: string;
}

/** Her form gösteriminde yeni bir zaman damgası ve tekrar gönderim anahtarı üretilir. */
export async function freshForm(c: Ctx, purpose: string): Promise<FreshForm> {
  return { stamp: await createFormStamp(c.var.config.hashSecret, purpose), idempotencyKey: randomToken(18) };
}

export type GuardFailure =
  | { kind: "problem"; status: number; title: string; message: string }
  | { kind: "field"; status: number; field: string; message: string };

/**
 * Bot ve sahte gönderim denetimleri. Başarısızlıkta formu kullanıcının verisiyle yeniden göstermek için
 * neden döner; insan kullanıcı uyarıyı okuyup tekrar gönderebilir.
 */
export async function guardPublicForm(c: Ctx, form: FormData, purpose: string): Promise<GuardFailure | null> {
  const config = c.var.config;
  const honeypot = form.get("web_sitesi");
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    console.warn(JSON.stringify({ msg: "honeypot_filled", purpose, requestId: c.var.requestId }));
    return {
      kind: "problem",
      status: 400,
      title: "Gönderim tamamlanamadı",
      message: "Form beklenmedik bir alan içeriyordu. Lütfen sayfayı yenileyip tekrar deneyin.",
    };
  }
  const stamp = await verifyFormStamp(config.hashSecret, purpose, form.get("damga"), {
    minSeconds: LIMITS.formMinSeconds,
    maxSeconds: LIMITS.formMaxSeconds,
  });
  if (stamp === "too_fast") {
    return {
      kind: "problem",
      status: 400,
      title: "Form çok hızlı gönderildi",
      message: "Lütfen birkaç saniye bekleyip tekrar gönderin.",
    };
  }
  if (stamp === "expired" || stamp === "invalid") {
    return {
      kind: "problem",
      status: 400,
      title: "Formun süresi doldu",
      message: "Form uzun süre açık kaldığı için güvenlik amacıyla yenilendi. Lütfen tekrar gönderin.",
    };
  }
  const turnstile = await verifyTurnstile(config, form.get("cf-turnstile-response"), {
    ip: clientIp(c),
    action: purpose,
    idempotencyKey: crypto.randomUUID(),
    hostname: config.siteUrl.hostname,
  });
  if (!turnstile.ok) {
    // Kutu yüklendiğinde formda doğrulama alanı (cf-turnstile-response) oluşur, onaylanınca dolar. Alan hiç yoksa kutu
    // yüklenmemiştir: "onaylanmasını bekleyin" demek yanıltır.
    if (turnstile.reason === "absent") {
      return { kind: "field", status: 400, field: "dogrulama", message: TURNSTILE_UNLOADED_TEXT };
    }
    if (turnstile.reason === "unavailable") {
      return {
        kind: "problem",
        status: 503,
        title: "Doğrulama hizmetine ulaşılamadı",
        message: "Bot doğrulaması şu an yapılamıyor. Lütfen biraz sonra tekrar deneyin.",
      };
    }
    return {
      kind: "field",
      status: 400,
      field: "dogrulama",
      message: "Doğrulama tamamlanamadı. Kutucuğun onaylanmasını bekleyip tekrar gönderin.",
    };
  }
  return null;
}

/** Tekrar gönderim anahtarı: istemcinin gönderdiği değer biçim olarak doğrulanır. */
export function readIdempotencyKey(form: FormData): string | null {
  const value = form.get("islem");
  return typeof value === "string" && /^[A-Za-z0-9_-]{24}$/.test(value) ? value : null;
}
