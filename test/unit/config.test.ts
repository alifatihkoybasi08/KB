import { describe, expect, it } from "vitest";
import devVarsExample from "../../.dev.vars.example?raw";
import type { Bindings } from "../../src/bindings.ts";
import { PLACEHOLDER, parseConfig } from "../../src/config.ts";
import { DAILY_CRON, LIVE_CRON, QUEUE_CRON } from "../../src/crons.ts";
import wranglerSource from "../../wrangler.jsonc?raw";
import { parseJsonc } from "../jsonc.ts";

/** .dev.vars biçimi: "AD=değer" satırları; "#" ile başlayan satırlar yorumdur. */
function parseDevVars(source: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=(.*)$/.exec(line);
    if (match?.[1]) vars[match[1]] = (match[2] ?? "").trim();
  }
  return vars;
}

interface DurableObjectSettings {
  durable_objects?: { bindings: { name: string; class_name: string }[] };
  migrations?: { tag: string; new_sqlite_classes?: string[] }[];
}

interface WranglerConfig extends DurableObjectSettings {
  vars: Record<string, string>;
  triggers: { crons: string[] };
  env: {
    production: DurableObjectSettings & {
      vars: Record<string, string>;
      triggers: { crons: string[] };
      routes?: { pattern: string; custom_domain?: boolean }[];
      workers_dev?: boolean;
      preview_urls?: boolean;
    };
  };
}

const wrangler = parseJsonc(wranglerSource) as WranglerConfig;
const fakeBindings = { DB: {}, UPLOADS: {}, MEDIA: {}, ASSETS: {} } as unknown as Bindings;
const SECRET = "x".repeat(48);
/** "npm run setup"ın .dev.vars dosyasını oluşturduğu örnek (HASH_SECRET boş; kurulum rastgele doldurur). */
const localSecrets = parseDevVars(devVarsExample);

describe("yapılandırma", () => {
  it("zamanlanmış görevler wrangler.jsonc ile koddaki sabitlerle aynı", () => {
    const crons = [DAILY_CRON, QUEUE_CRON, LIVE_CRON].sort();
    expect([...wrangler.triggers.crons].sort()).toEqual(crons);
    expect([...wrangler.env.production.triggers.crons].sort()).toEqual(crons);
    // Ücretsiz planda hesap başına en çok 5 zamanlanmış tetikleyici olabilir.
    expect(crons.length).toBeLessThanOrEqual(5);
  });

  it("sohbet odası (Durable Object) yerelde ve canlı ortamda aynı tanımlı; ücretsiz planın desteklediği SQLite sınıfı", () => {
    // Canlı ortam üst düzeyden hiçbir bağlama devralmaz: bağlama ve göç iki yerde de yazılı olmalı.
    for (const scope of [wrangler, wrangler.env.production]) {
      expect(scope.durable_objects?.bindings).toEqual([{ name: "CHAT_ROOMS", class_name: "ChatRoom" }]);
      expect(scope.migrations).toEqual([{ tag: "v1", new_sqlite_classes: ["ChatRoom"] }]);
    }
  });

  it("yerel geliştirme ayarları geçerli (wrangler.jsonc ve .dev.vars örneği)", () => {
    const result = parseConfig({ ...fakeBindings, ...wrangler.vars, ...localSecrets, HASH_SECRET: SECRET });
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("e-posta adresleri ve gizli değerler herkese açık yapılandırma dosyasında durmaz", () => {
    for (const name of ["HASH_SECRET", "ADMIN_EMAILS", "NOTIFY_EMAIL", "TURNSTILE_SECRET_KEY", "YOUTUBE_API_KEY"]) {
      expect(wrangler.vars, name).not.toHaveProperty(name);
      expect(wrangler.env.production.vars, name).not.toHaveProperty(name);
    }
  });

  it("HASH_SECRET olmadan çalışmaz ve kurulum komutunu söyler", () => {
    const result = parseConfig({ ...fakeBindings, ...wrangler.vars, ...localSecrets });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toContain("npm run setup");
  });

  it("canlıda ziyaretçi istatistiği açık: Cloudflare'in verdiği 32 karakterlik anahtar, yerelde kapalı", () => {
    // Anahtar gizli değildir (sayfada herkese görünür); biçimi bozuksa site bakım sayfasına düşer.
    expect(wrangler.env.production.vars.WEB_ANALYTICS_TOKEN).toMatch(/^[0-9a-f]{32}$/);
    expect(wrangler.vars.WEB_ANALYTICS_TOKEN).toBe("");
  });

  it("canlıda gönderen adres alt alan adında: ana alan adının postası Google Workspace'te kalır", () => {
    // Email Routing gönderen adresin alan adında açılmalı; ana alan adında açılırsa MX değişir, Workspace postası durur.
    expect(wrangler.env.production.vars.EMAIL_FROM).toMatch(/^[a-z0-9.-]+@bildirim\.kadirbasar\.com$/);
  });

  it("canlı adresler tutarlı: site ya alan adından ya da (yayın öncesi) workers.dev'den açılır, ikisinden birden değil", () => {
    const production = wrangler.env.production;
    // Sürüm önizleme adresleri Cloudflare Access korumasının dışında kalır: her zaman kapalı.
    expect(production.preview_urls).toBe(false);
    const site = new URL(production.vars.SITE_URL ?? "");
    const routes = production.routes ?? [];
    if (routes.length > 0) {
      // Alan adı bağlıyken workers.dev kapalı: panel Access'i atlayan ikinci bir adresten açılmaz.
      expect(production.workers_dev).toBe(false);
      expect(routes.every((route) => route.custom_domain === true)).toBe(true);
      expect(routes.map((route) => route.pattern)).toContain(site.hostname);
    } else {
      // Yayın öncesi: alan adı bağlı değil; site yalnız Worker'ın workers.dev adresinden açılır.
      expect(production.workers_dev).toBe(true);
      expect(site.hostname).toMatch(/^kadirbasar-production\.[a-z0-9-]+\.workers\.dev$/);
    }
  });

  it("canlı ortam doldurulmamış değerlerle çalışmayı reddeder", () => {
    const result = parseConfig({
      ...fakeBindings,
      ...wrangler.env.production.vars,
      ACCESS_TEAM_DOMAIN: PLACEHOLDER,
      ACCESS_AUD: PLACEHOLDER,
      TURNSTILE_SITE_KEY: PLACEHOLDER,
      STUDENT_EMAIL: PLACEHOLDER,
      HASH_SECRET: SECRET,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const errors = result.errors.join("\n");
      expect(errors).toContain("ACCESS_TEAM_DOMAIN");
      expect(errors).toContain("ACCESS_AUD");
      expect(errors).toContain("TURNSTILE_SITE_KEY");
      expect(errors).toContain("ADMIN_EMAILS");
      expect(errors).toContain("STUDENT_EMAIL");
    }
  });

  it("wrangler.jsonc'deki canlı ayarlar gizli değerler girilmeden çalışmaz", () => {
    const result = parseConfig({ ...fakeBindings, ...wrangler.env.production.vars, MAILER: {} as SendEmail });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const errors = result.errors.join("\n");
      for (const name of ["HASH_SECRET", "ADMIN_EMAILS", "NOTIFY_EMAIL", "TURNSTILE_SECRET_KEY"]) {
        expect(errors).toContain(name);
      }
    }
  });

  it("canlı ortam eksiksiz ayarlarla çalışır; yerel giriş ve kapalı bot doğrulaması kabul edilmez", () => {
    const production = {
      ...fakeBindings,
      ...wrangler.env.production.vars,
      MAILER: {} as SendEmail,
      ACCESS_TEAM_DOMAIN: "kadirbasar.cloudflareaccess.com",
      ACCESS_AUD: "a".repeat(64),
      TURNSTILE_SITE_KEY: "0x4AAAAAAA",
      TURNSTILE_SECRET_KEY: "0x4AAAAAAA-gizli",
      ADMIN_EMAILS: "hoca@ornek.com, yonetici@ornek.com",
      NOTIFY_EMAIL: "hoca@ornek.com",
      STUDENT_EMAIL: "off",
      HASH_SECRET: SECRET,
    };
    const ok = parseConfig(production);
    expect(ok.ok ? [] : ok.errors).toEqual([]);
    if (ok.ok) {
      expect(ok.config.secureCookies).toBe(true);
      expect([...ok.config.adminEmails]).toEqual(["hoca@ornek.com", "yonetici@ornek.com"]);
    }
    expect(parseConfig({ ...production, ADMIN_AUTH_MODE: "dev" }).ok).toBe(false);
    expect(parseConfig({ ...production, TURNSTILE_MODE: "off" }).ok).toBe(false);
    expect(parseConfig({ ...production, SITE_URL: "http://kadirbasar.com" }).ok).toBe(false);
    expect(parseConfig({ ...production, HASH_SECRET: "kisa" }).ok).toBe(false);
    expect(parseConfig({ ...production, MAILER: undefined }).ok).toBe(false);
    expect(parseConfig({ ...production, STUDENT_EMAIL: "evet" }).ok).toBe(false);
    const paid = parseConfig({ ...production, STUDENT_EMAIL: "on" });
    expect(paid.ok && paid.config.email.students).toBe(true);
    expect(ok.ok && ok.config.email.students).toBe(false);
  });
});
