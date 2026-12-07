// Ortam değişkenlerinin doğrulanması. Kural: canlı ortamda eksik, yer tutucu ("DOLDURULACAK") ya da
// güvensiz bir değer varsa yapılandırma geçersiz sayılır ve site bakım yanıtı verir. Yerelde yalnız
// gerçekten çalışmayı engelleyen eksikler hata sayılır.
import type { Bindings } from "./bindings.ts";

export type Environment = "development" | "test" | "production";
export type AdminAuthMode = "dev" | "access";
export type TurnstileMode = "off" | "test" | "on";
export type EmailMode = "outbox" | "cloudflare";

export interface AppConfig {
  environment: Environment;
  isProduction: boolean;
  siteUrl: URL;
  /** "https://kadirbasar.com" biçiminde, sonunda eğik çizgi olmadan. */
  origin: string;
  adminAuthMode: AdminAuthMode;
  adminEmails: ReadonlySet<string>;
  access: { teamDomain: string; audience: string } | null;
  turnstile: { mode: "off" } | { mode: "test" | "on"; siteKey: string; secretKey: string };
  /**
   * students: öğrenciye "sorun cevaplandı" e-postası gönderilir mi. Cloudflare'in ücretsiz planı yalnız
   * hesapta doğrulanmış adreslere (öğretmenin kendi adresi) gönderebilir; öğrencilere göndermek için
   * Workers Paid planı gerekir. Kapalıyken soru formunda e-posta alanı hiç gösterilmez.
   */
  email: { mode: EmailMode; from: string; notifyTo: string; students: boolean };
  /** Herkese açık görsellerin adres öneki; sonu "/" ile biter. */
  mediaBaseUrl: string;
  analyticsToken: string;
  publicCacheSeconds: number;
  hashSecret: string;
  youtubeApiKey: string;
  secureCookies: boolean;
}

export type ConfigResult = { ok: true; config: AppConfig } | { ok: false; errors: string[] };

export const PLACEHOLDER = "DOLDURULACAK";

// Cloudflare'in her zaman geçen Turnstile test anahtarları (belgelenmiş, gizli değildir).
export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";

const EMAIL_RE =
  /^[^\s@<>()[\],;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

const cache = new WeakMap<object, ConfigResult>();

export function loadConfig(env: Bindings): ConfigResult {
  const cached = cache.get(env);
  if (cached) return cached;
  const result = parseConfig(env);
  cache.set(env, result);
  return result;
}

export function parseConfig(env: Bindings): ConfigResult {
  const errors: string[] = [];
  const text = (name: keyof Bindings): string => {
    const value = env[name];
    return typeof value === "string" ? value.trim() : "";
  };

  for (const key of Object.keys(env) as (keyof Bindings)[]) {
    if (env[key] === PLACEHOLDER) errors.push(`${key} henüz doldurulmamış ("${PLACEHOLDER}").`);
  }

  const environmentRaw = text("ENVIRONMENT");
  const environment: Environment =
    environmentRaw === "production" || environmentRaw === "test" || environmentRaw === "development"
      ? environmentRaw
      : "production";
  if (environment !== environmentRaw) {
    errors.push(`ENVIRONMENT "development", "test" veya "production" olmalı (gelen: "${environmentRaw}").`);
  }
  const isProduction = environment === "production";

  let siteUrl = new URL("http://localhost:8787");
  try {
    siteUrl = new URL(text("SITE_URL"));
    if (siteUrl.pathname !== "/" || siteUrl.search || siteUrl.hash) errors.push("SITE_URL yalnız köken içermeli.");
    if (isProduction && siteUrl.protocol !== "https:") errors.push("Canlı ortamda SITE_URL https olmalı.");
  } catch {
    errors.push("SITE_URL geçerli bir adres değil.");
  }

  const adminAuthRaw = text("ADMIN_AUTH_MODE");
  const adminAuthMode: AdminAuthMode = adminAuthRaw === "dev" ? "dev" : "access";
  if (adminAuthRaw !== "dev" && adminAuthRaw !== "access") errors.push('ADMIN_AUTH_MODE "dev" veya "access" olmalı.');
  if (isProduction && adminAuthMode !== "access")
    errors.push('Canlı ortamda ADMIN_AUTH_MODE yalnız "access" olabilir.');

  const adminEmails = new Set(
    text("ADMIN_EMAILS")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
  if (adminEmails.size === 0) {
    errors.push(
      isProduction
        ? "ADMIN_EMAILS gizli değeri tanımlı değil: en az bir yönetici e-postası gerekli."
        : 'ADMIN_EMAILS tanımlı değil: "npm run setup" çalıştırın (.dev.vars dosyasına deneme hesaplarını ekler).',
    );
  }
  for (const email of adminEmails) {
    if (!isEmail(email)) errors.push(`ADMIN_EMAILS içinde geçersiz adres: ${email}`);
  }

  let access: AppConfig["access"] = null;
  if (adminAuthMode === "access") {
    const teamDomain = text("ACCESS_TEAM_DOMAIN").toLowerCase();
    const audience = text("ACCESS_AUD").toLowerCase();
    if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain)) {
      errors.push("ACCESS_TEAM_DOMAIN <takim>.cloudflareaccess.com biçiminde olmalı.");
    }
    if (!/^[0-9a-f]{64}$/.test(audience)) errors.push("ACCESS_AUD 64 karakterlik onaltılık bir değer olmalı.");
    access = { teamDomain, audience };
  }

  const turnstileRaw = text("TURNSTILE_MODE");
  let turnstile: AppConfig["turnstile"] = { mode: "off" };
  if (turnstileRaw === "test") {
    turnstile = { mode: "test", siteKey: TURNSTILE_TEST_SITE_KEY, secretKey: TURNSTILE_TEST_SECRET_KEY };
  } else if (turnstileRaw === "on") {
    const siteKey = text("TURNSTILE_SITE_KEY");
    const secretKey = text("TURNSTILE_SECRET_KEY");
    if (!siteKey) errors.push("TURNSTILE_SITE_KEY boş.");
    if (!secretKey) errors.push("TURNSTILE_SECRET_KEY gizli değeri tanımlı değil.");
    turnstile = { mode: "on", siteKey, secretKey };
  } else if (turnstileRaw !== "off") {
    errors.push('TURNSTILE_MODE "off", "test" veya "on" olmalı.');
  }
  if (isProduction && turnstile.mode !== "on") errors.push('Canlı ortamda TURNSTILE_MODE "on" olmalı.');

  const emailModeRaw = text("EMAIL_MODE");
  const emailMode: EmailMode = emailModeRaw === "cloudflare" ? "cloudflare" : "outbox";
  if (emailModeRaw !== "outbox" && emailModeRaw !== "cloudflare")
    errors.push('EMAIL_MODE "outbox" veya "cloudflare" olmalı.');
  const from = text("EMAIL_FROM").toLowerCase();
  const notifyTo = text("NOTIFY_EMAIL").toLowerCase();
  if (!isEmail(from)) errors.push("EMAIL_FROM geçerli bir e-posta adresi değil.");
  if (notifyTo && !isEmail(notifyTo)) errors.push("NOTIFY_EMAIL geçerli bir e-posta adresi değil.");
  if (emailMode === "cloudflare") {
    if (!env.MAILER) errors.push('EMAIL_MODE "cloudflare" için MAILER (send_email) bağlaması gerekli.');
    if (!notifyTo) errors.push("NOTIFY_EMAIL gizli değeri tanımlı değil.");
  }
  const studentEmailRaw = text("STUDENT_EMAIL");
  if (studentEmailRaw !== "on" && studentEmailRaw !== "off") errors.push('STUDENT_EMAIL "on" veya "off" olmalı.');

  let mediaBaseUrl = text("MEDIA_BASE_URL");
  if (mediaBaseUrl) {
    try {
      const url = new URL(mediaBaseUrl);
      if (isProduction && url.protocol !== "https:") errors.push("MEDIA_BASE_URL https olmalı.");
      if (!mediaBaseUrl.endsWith("/")) mediaBaseUrl += "/";
    } catch {
      errors.push("MEDIA_BASE_URL geçerli bir adres değil.");
    }
  } else {
    mediaBaseUrl = "/medya/";
  }

  const analyticsToken = text("WEB_ANALYTICS_TOKEN");
  if (analyticsToken && !/^[0-9a-f]{32}$/i.test(analyticsToken)) errors.push("WEB_ANALYTICS_TOKEN geçersiz.");

  const cacheRaw = text("PUBLIC_CACHE_SECONDS") || "0";
  const publicCacheSeconds = Number(cacheRaw);
  if (!Number.isInteger(publicCacheSeconds) || publicCacheSeconds < 0 || publicCacheSeconds > 3600) {
    errors.push("PUBLIC_CACHE_SECONDS 0 ile 3600 arasında bir tam sayı olmalı.");
  }

  const hashSecret = text("HASH_SECRET");
  if (hashSecret.length < 32) {
    errors.push(
      isProduction
        ? "HASH_SECRET gizli değeri tanımlı değil ya da 32 karakterden kısa."
        : 'HASH_SECRET tanımlı değil: önce "npm run setup" çalıştırın (.dev.vars dosyasını oluşturur).',
    );
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      environment,
      isProduction,
      siteUrl,
      origin: siteUrl.origin,
      adminAuthMode,
      adminEmails,
      access,
      turnstile,
      email: { mode: emailMode, from, notifyTo, students: studentEmailRaw === "on" },
      mediaBaseUrl,
      analyticsToken,
      publicCacheSeconds: Number.isInteger(publicCacheSeconds) ? publicCacheSeconds : 0,
      hashSecret,
      youtubeApiKey: text("YOUTUBE_API_KEY"),
      secureCookies: siteUrl.protocol === "https:",
    },
  };
}
