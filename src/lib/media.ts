// Görsellerin saklanması ve sunulması.
//   MEDIA   (herkese açık): kitap/video kapakları, sayfa görselleri, yayınlanan soru ve çözüm fotoğrafları.
//           Anahtar içerik özetini taşır (dosya değişince adres de değişir), bu yüzden süresiz önbelleğe alınır.
//           Soru ve çözüm fotoğrafları (sorular/) hariç: yayından kalkınca ya da soru silinince en geç bir saatte
//           hiçbir yerden açılmamaları için kenar önbelleğine yazılmaz, tarayıcıda bir saat tutulur (serveMedia).
//   UPLOADS (kapalı)      : öğrenci fotoğraflarının ve çözüm fotoğraflarının asıl kopyaları. Yalnız süreli,
//           imzalı bağlantıyla (takip sayfası, yönetim paneli) açılır. Yorum fotoğrafları da buradadır; yorum
//           yayındayken Worker herkese sunar (/yorum-gorseli/<id>), açık kovaya kopyalanmaz.
import type { Context } from "hono";
import type { AppConfig } from "../config.ts";
import type { AppEnv } from "../types.ts";
import { hmacBase64Url, sha256Hex, timingSafeEqual } from "./crypto.ts";
import type { SanitizedImage } from "./images.ts";

const KEY_RE = /^[a-z0-9][a-z0-9/_.-]{0,199}$/;

export function isSafeKey(key: string): boolean {
  return KEY_RE.test(key) && !key.includes("..") && !key.includes("//");
}

export function mediaUrl(config: AppConfig, key: string | null | undefined): string | null {
  if (!key || !isSafeKey(key)) return null;
  return config.mediaBaseUrl + key;
}

/** Görseli MEDIA'ya verilen anahtarla yazar. Anahtar her yeni dosyada değişmelidir (süresiz önbelleğe alınır). */
export async function putPublicObject(bucket: R2Bucket, key: string, image: SanitizedImage): Promise<void> {
  if (!isSafeKey(key)) throw new Error("Geçersiz medya anahtarı.");
  await bucket.put(key, image.bytes, {
    httpMetadata: { contentType: image.contentType, cacheControl: "public, max-age=31536000, immutable" },
    customMetadata: { width: String(image.width), height: String(image.height) },
  });
}

/** Görseli MEDIA'ya içerik özetli bir anahtarla yazar ve anahtarı döner. */
export async function putPublicImage(bucket: R2Bucket, prefix: string, image: SanitizedImage): Promise<string> {
  const digest = (await sha256Hex(image.bytes)).slice(0, 20);
  const key = `${prefix}/${digest}.${image.extension}`;
  await putPublicObject(bucket, key, image);
  return key;
}

const IMAGE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-site",
};

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

async function objectResponse(
  c: Context<AppEnv>,
  bucket: R2Bucket,
  key: string,
  cacheControl: string,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const object = await bucket.get(key, { onlyIf: c.req.raw.headers });
  if (!object) return c.notFound();
  const contentType = object.httpMetadata?.contentType ?? "";
  if (!ALLOWED_TYPES.has(contentType)) return c.notFound();
  const headers = new Headers({ ...IMAGE_HEADERS, ...extraHeaders });
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", cacheControl);
  headers.set("ETag", object.httpEtag);
  if (!("body" in object) || !object.body) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}

/** Soru ve çözüm fotoğraflarının (ziyaretçinin gönderdiği görseller dahil) MEDIA'daki klasörü. */
const QUESTION_MEDIA_PREFIX = "sorular/";

/**
 * /medya/<anahtar>: herkese açık görseller (kenar önbelleği ile). Soru ve çözüm fotoğrafları kenar önbelleğine hiç
 * uğramaz: önbellekteki kopya yalnız o veri merkezinden silinebilir ve günlerce kalır. Fotoğraf yayından kalkınca ya da
 * soran kişi sorusunu silince yeni istekte hemen açılmaz olmalı (KVKK); tarayıcılardaki kopya en geç bir saatte eskir.
 */
export async function serveMedia(c: Context<AppEnv>, key: string): Promise<Response> {
  if (!isSafeKey(key)) return c.notFound();
  if (key.startsWith(QUESTION_MEDIA_PREFIX)) return objectResponse(c, c.env.MEDIA, key, "public, max-age=3600");
  const cache = caches.default;
  const cacheKey = new Request(new URL(c.req.url).toString(), { method: "GET" });
  if (!c.req.header("If-None-Match")) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }
  const response = await objectResponse(c, c.env.MEDIA, key, "public, max-age=31536000, immutable");
  if (response.status === 200) c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

const SIGNED_URL_SECONDS = 60 * 60;

/** Kapalı bir görsel için süreli imzalı adres. */
export async function signedImageUrl(config: AppConfig, imageId: number, nowMs = Date.now()): Promise<string> {
  const expires = Math.floor(nowMs / 1000) + SIGNED_URL_SECONDS;
  const signature = await hmacBase64Url(config.hashSecret, "image", `${imageId}.${expires}`);
  return `/gorsel/${imageId}?e=${expires}&s=${signature}`;
}

export async function verifyImageSignature(
  config: AppConfig,
  imageId: number,
  expires: string | undefined,
  signature: string | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!expires || !signature || !/^\d{10}$/.test(expires) || signature.length > 64) return false;
  if (Number(expires) < Math.floor(nowMs / 1000)) return false;
  const expected = await hmacBase64Url(config.hashSecret, "image", `${imageId}.${expires}`);
  return timingSafeEqual(expected, signature);
}

/** Yorum fotoğrafının adresi (/yorum-gorseli/<id>). İmzasız adres yalnız yorum yayındayken açılır. */
export function commentImagePath(imageId: number): string {
  return `/yorum-gorseli/${imageId}`;
}

/**
 * Yorum fotoğrafı için süreli imzalı adres (takip sayfası, panel). Soru fotoğraflarıyla ayrı tablolarda durdukları ve
 * kimlikleri çakışabildiği için ayrı anahtarla imzalanır: bir soru fotoğrafının imzası aynı kimlikli yorum fotoğrafını
 * açmaz.
 */
export async function signedCommentImageUrl(config: AppConfig, imageId: number, nowMs = Date.now()): Promise<string> {
  const expires = Math.floor(nowMs / 1000) + SIGNED_URL_SECONDS;
  const signature = await hmacBase64Url(config.hashSecret, "comment-image", `${imageId}.${expires}`);
  return `${commentImagePath(imageId)}?e=${expires}&s=${signature}`;
}

export async function verifyCommentImageSignature(
  config: AppConfig,
  imageId: number,
  expires: string | undefined,
  signature: string | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!expires || !signature || !/^\d{10}$/.test(expires) || signature.length > 64) return false;
  if (Number(expires) < Math.floor(nowMs / 1000)) return false;
  const expected = await hmacBase64Url(config.hashSecret, "comment-image", `${imageId}.${expires}`);
  return timingSafeEqual(expected, signature);
}

/**
 * /yorum-gorseli/<id>: yorum fotoğrafı (UPLOADS'tan). Yorum yayındayken herkese açıktır; tarayıcı en çok bir saat
 * saklar, sitenin kenar önbelleğine alınmaz (yorum yayından kalkınca hemen kapanır). Ziyaretçi fotoğrafı olduğu için
 * arama motorlarının görsel aramasına girmez. İmzalı adresle gelindiyse paylaşılan önbelleğe de kapalıdır.
 */
export async function serveCommentImage(
  c: Context<AppEnv>,
  uploadKey: string,
  publicAccess: boolean,
): Promise<Response> {
  if (!isSafeKey(uploadKey)) return c.notFound();
  if (publicAccess) {
    return objectResponse(c, c.env.UPLOADS, uploadKey, "public, max-age=3600", { "X-Robots-Tag": "noindex" });
  }
  return objectResponse(c, c.env.UPLOADS, uploadKey, "private, max-age=3600", {
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
}

/** /gorsel/<id>?e=..&s=..: kapalı görseller. Arama motoru, yönlendiren adresi ve paylaşılan önbellek kapalı. */
export async function serveUpload(c: Context<AppEnv>, uploadKey: string): Promise<Response> {
  if (!isSafeKey(uploadKey)) return c.notFound();
  return objectResponse(c, c.env.UPLOADS, uploadKey, "private, max-age=3600", {
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
}
