// Site simgesi (alt bilgideki işaret, sayfada belirtilmeden istenen simge adresleri), ana ekran bilgisi ve
// ziyaretçi istatistiği betiği.
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { webManifest } from "../../src/lib/web-manifest.ts";
import { Browser, freshDatabase, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const ANALYTICS = { WEB_ANALYTICS_TOKEN: "0123456789abcdef0123456789abcdef" };
const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";

function part(html: string, start: string, end: string): string {
  const from = html.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  return html.slice(from, html.indexOf(end, from) + end.length);
}

describe("alt bilgideki işaret", () => {
  it("harfler yerine kalem ucu: sekme simgesiyle aynı çizim, ekran okuyucuya site adıyla okunur", async () => {
    const html = await (await new Browser().get("/hakkimda")).text();
    const footer = part(html, '<footer class="site-footer">', "</footer>");
    expect(footer).toContain(
      '<a class="monogram" href="/"><svg class="monogram__mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' +
        `<use href="${ASSETS.mark}#kalem-ucu"></use></svg>` +
        `<span class="visually-hidden">${DEFAULT_SETTINGS.site.name}, ana sayfa</span></a>`,
    );
    expect(footer).not.toContain(">KB<");
    expect(footer).not.toContain("aria-label");
  });
});

describe("simge adresleri", () => {
  it("sayfada belirtilmeden istenen simgeler seçili temanın PNG dosyasına yönlenir", async () => {
    const expected: Record<string, string> = {
      "/favicon.ico": ASSETS.appIcons.lacivert.png32,
      "/favicon-32.png": ASSETS.appIcons.lacivert.png32,
      "/apple-touch-icon.png": ASSETS.appIcons.lacivert.apple,
      "/apple-touch-icon-precomposed.png": ASSETS.appIcons.lacivert.apple,
    };
    for (const [path, target] of Object.entries(expected)) {
      const response = await new Browser().get(path);
      // Geçici yönlendirme: tema değişince tarayıcı yeni simgeye gider (kalıcı yönlendirme önbellekte kalırdı).
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Location"), path).toBe(target);
      expect(response.headers.get("Cache-Control"), path).toBe("public, max-age=3600");
    }
  });
});

describe("ana ekran bilgisi", () => {
  it("/site.webmanifest kayıtlı ayarlarla, doğru türde ve önbelleğe alınabilir olarak döner", async () => {
    const response = await new Browser().get("/site.webmanifest");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/manifest+json; charset=utf-8");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.json()).toEqual(webManifest(DEFAULT_SETTINGS));
  });
});

describe("ziyaretçi istatistiği", () => {
  it("anahtar varsa her sayfada Cloudflare'in betiği yüklenir; güvenlik politikası yalnız o zaman izin verir", async () => {
    const visitor = new Browser();
    visitor.envOverride = ANALYTICS;
    for (const path of ["/", "/sorular", "/kvkk", "/olmayan-sayfa"]) {
      const response = await visitor.get(path);
      const html = await response.text();
      expect(html, path).toContain(
        `<script type="module" src="${BEACON}" data-cf-beacon="{&quot;token&quot;:&quot;${ANALYTICS.WEB_ANALYTICS_TOKEN}&quot;}"></script>`,
      );
      const csp = response.headers.get("Content-Security-Policy") ?? "";
      expect(csp, path).toMatch(/script-src 'self' [^;]*https:\/\/static\.cloudflareinsights\.com/);
      expect(csp, path).toMatch(/connect-src 'self' [^;]*https:\/\/cloudflareinsights\.com/);
    }

    const plain = await new Browser().get("/");
    expect(await plain.text()).not.toContain("cloudflareinsights");
    expect(plain.headers.get("Content-Security-Policy")).not.toContain("cloudflareinsights");
  });

  it("yönetim panelinde istatistik betiği yoktur", async () => {
    const admin = await signedInAdmin();
    admin.envOverride = ANALYTICS;
    const response = await admin.get("/yonetim");
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("cloudflareinsights");
  });
});
