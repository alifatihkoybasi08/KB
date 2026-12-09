// Canlı ortamın gizli değerleri girilmeden yayına çıkılırsa site hiçbir sayfayı, formu ya da paneli açmamalı:
// her istek bakım sayfasıyla (503) karşılanır ve yapılandırma ayrıntısı dışarı sızmaz. Zamanlanmış görevler de
// hiçbir şey yapmadan döner: veritabanına, depolara ve e-postaya dokunmaz.
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../../src/bindings.ts";
import { DAILY_CRON, LIVE_CRON, QUEUE_CRON } from "../../src/crons.ts";
import worker from "../../src/index.ts";
import wranglerSource from "../../wrangler.jsonc?raw";
import { parseJsonc } from "../jsonc.ts";

const wrangler = parseJsonc(wranglerSource) as {
  env: { production: { vars: Partial<Bindings> & { SITE_URL: string } } };
};
// İstekler sitenin canlıdaki adresine gider (yayın öncesi workers.dev, sonra kadirbasar.com).
const origin = new URL(wrangler.env.production.vars.SITE_URL).origin;

async function request(path: string, overrides: Partial<Bindings>, method = "GET"): Promise<Response> {
  const headers = new Headers({ "CF-Connecting-IP": "203.0.113.10" });
  if (method === "POST") headers.set("Origin", origin);
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${origin}${path}`, { method, headers, redirect: "manual" }),
    { ...env, ...wrangler.env.production.vars, MAILER: {} as SendEmail, ...overrides } as Bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const noSecrets: Partial<Bindings> = { HASH_SECRET: "", ADMIN_EMAILS: "", NOTIFY_EMAIL: "", TURNSTILE_SECRET_KEY: "" };

// Herkese açık değerler wrangler.jsonc'deki gibidir; yalnız gizli değerler testte verilir. Böylece 503'ün tek
// sebebi eksik gizli değerdir.
const valid: Partial<Bindings> = {
  HASH_SECRET: "x".repeat(48),
  ADMIN_EMAILS: "hoca@ornek.com",
  NOTIFY_EMAIL: "hoca@ornek.com",
  TURNSTILE_SECRET_KEY: "0x4AAAAAAA-gizli",
};

describe("canlı ortamda eksik gizli değer", () => {
  it("bütün değerler varken site açılır (karşılaştırma)", async () => {
    const response = await request("/", valid);
    expect(response.status).toBe(200);
  });

  const cases: [string, string][] = [
    ["GET", "/"],
    ["GET", "/yonetim"],
    ["GET", "/yonetim/giris"],
    ["GET", "/soru-sor"],
    ["POST", "/soru-sor"],
    ["POST", "/iletisim"],
    ["GET", "/medya/deneme.webp"],
  ];

  for (const name of ["HASH_SECRET", "ADMIN_EMAILS", "NOTIFY_EMAIL", "TURNSTILE_SECRET_KEY"] as const) {
    it(`${name} yokken her istek bakım sayfası alır`, async () => {
      for (const [method, path] of cases) {
        const response = await request(path, { ...valid, [name]: "" }, method);
        expect(response.status, `${method} ${path}`).toBe(503);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.getSetCookie()).toEqual([]);
        const body = await response.text();
        expect(body).toContain("Site kısa bir bakımda");
        expect(body).not.toContain(name);
      }
    });
  }

  it("hiçbir gizli değer yokken de ayrıntı sızmaz", async () => {
    const response = await request("/yonetim", noSecrets);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/HASH_SECRET|ADMIN_EMAILS|DOLDURULACAK|ACCESS_AUD/);
  });
});

describe("canlı ortamda eksik gizli değerle zamanlanmış görevler", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Dokunulduğu anda testi düşüren bağlama: görev yapılandırmayı denetlemeden işe başlarsa yakalanır. */
  function untouchable(name: string): never {
    return new Proxy(
      {},
      {
        get() {
          throw new Error(`${name} bağlamasına dokunulmamalı`);
        },
      },
    ) as never;
  }

  for (const cron of [DAILY_CRON, QUEUE_CRON, LIVE_CRON]) {
    it(`"${cron}" görevi hiçbir şey yapmadan döner ve sebebini kayda yazar`, async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const ctx = createExecutionContext();
      const bindings = {
        ...env,
        ...wrangler.env.production.vars,
        ...noSecrets,
        DB: untouchable("DB"),
        UPLOADS: untouchable("UPLOADS"),
        MEDIA: untouchable("MEDIA"),
        MAILER: untouchable("MAILER"),
      } as Bindings;
      await worker.scheduled(createScheduledController({ cron }), bindings, ctx);
      await waitOnExecutionContext(ctx);
      const logged = errors.mock.calls.map((call) => String(call[0]));
      expect(logged.some((line) => line.includes('"msg":"scheduled_config_invalid"'))).toBe(true);
    });
  }
});
