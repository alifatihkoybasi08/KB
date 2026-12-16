// Worker'ın ürettiği her yanıta eklenen güvenlik başlıkları. Statik dosyaların başlıkları
// public/_headers dosyasındadır (scripts/build.mjs üretir).
import type { AppConfig } from "../config.ts";
import type { CspNeeds } from "../types.ts";

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const ANALYTICS_SCRIPT_ORIGIN = "https://static.cloudflareinsights.com";
const ANALYTICS_CONNECT_ORIGIN = "https://cloudflareinsights.com";

/** Sitenin WebSocket kökeni: https -> wss, http -> ws. */
export function socketOrigin(siteUrl: URL): string {
  return `${siteUrl.protocol === "https:" ? "wss:" : "ws:"}//${siteUrl.host}`;
}

export function contentSecurityPolicy(config: AppConfig, needs: CspNeeds): string {
  const scripts = ["'self'"];
  const frames: string[] = [];
  const connect = ["'self'"];
  const images = ["'self'", "data:", "blob:"];
  const media = ["'self'"];

  if (needs.turnstile && config.turnstile.mode !== "off") {
    scripts.push(TURNSTILE_ORIGIN);
    frames.push(TURNSTILE_ORIGIN);
  }
  if (needs.youtube) frames.push(YOUTUBE_EMBED_ORIGIN);
  // 'self' WebSocket adreslerini her tarayıcıda kapsamaz: sitenin kendi wss:// (yerelde ws://) adresi açıkça yazılır.
  if (needs.chat) connect.push(socketOrigin(config.siteUrl));
  // Tarayıcıda yapılan kayıt, yüklenmeden önce blob: adresinden önizlenir.
  if (needs.recorder) media.push("blob:");
  if (config.analyticsToken) {
    scripts.push(ANALYTICS_SCRIPT_ORIGIN);
    connect.push(ANALYTICS_CONNECT_ORIGIN);
  }
  if (/^https?:\/\//.test(config.mediaBaseUrl)) images.push(new URL(config.mediaBaseUrl).origin);

  const directives = [
    "default-src 'self'",
    `script-src ${scripts.join(" ")}`,
    "style-src 'self'",
    `img-src ${images.join(" ")}`,
    `media-src ${media.join(" ")}`,
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    `frame-src ${frames.length > 0 ? frames.join(" ") : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'none'",
  ];
  if (config.secureCookies) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** Kamera ve mikrofon yalnız kayıt yapılan sayfada (kendi kökenine) açılır; başka hiçbir sayfa isteyemez. */
export function permissionsPolicy(needs: CspNeeds): string {
  const device = needs.recorder ? "(self)" : "()";
  return `accelerometer=(), camera=${device}, geolocation=(), gyroscope=(), magnetometer=(), microphone=${device}, payment=(), usb=(), browsing-topics=()`;
}

export function applySecurityHeaders(
  headers: Headers,
  config: AppConfig,
  needs: CspNeeds,
  options: { noindex: boolean },
): void {
  // Görsel yanıtları kendi daha sıkı politikasını taşır (src/lib/media.ts); üzerine yazılmaz.
  if (!headers.has("Content-Security-Policy"))
    headers.set("Content-Security-Policy", contentSecurityPolicy(config, needs));
  headers.set("X-Content-Type-Options", "nosniff");
  if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", permissionsPolicy(needs));
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!headers.has("Cross-Origin-Resource-Policy")) headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("X-Frame-Options", "DENY");
  if (config.isProduction && config.secureCookies) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (options.noindex || !config.isProduction) headers.set("X-Robots-Tag", "noindex, nofollow");
}
