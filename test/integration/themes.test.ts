import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { themeOrDefault } from "../../src/shared/themes.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

function themeOf(html: string): string | undefined {
  return /<html lang="tr" data-theme="([a-z]+)"/.exec(html)?.[1];
}

/** Ayarlar sayfasındaki Görünüm formunun sürümü (hiç kaydedilmemişse boş). */
function appearanceVersion(html: string): string {
  const form = html.slice(html.indexOf('id="form-gorunum"'));
  return /name="surum" value="([^"]*)"/.exec(form)?.[1] ?? "";
}

async function saveTheme(admin: Browser, theme: string | null): Promise<Response> {
  const page = await (await admin.get("/yonetim/ayarlar")).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", appearanceVersion(page));
  if (theme !== null) form.set("theme", theme);
  return admin.post("/yonetim/ayarlar/gorunum", form);
}

describe("renk teması", () => {
  it("varsayılan temayla çizilir: renkler, tarayıcı rengi ve sekme simgesi", async () => {
    const html = await (await new Browser().get("/")).text();
    const lacivert = themeOrDefault("lacivert");
    expect(themeOf(html)).toBe("lacivert");
    expect(html).toContain(`<meta name="theme-color" content="${lacivert.colors.bg}"/>`);
    expect(html).toContain(`<link rel="icon" href="${ASSETS.favicons.lacivert}" type="image/svg+xml"/>`);
    expect(html).not.toContain("data-theme-preview");
    expect(html).not.toContain("theme-preview-bar");
  });

  it("yönetici temayı seçer; bütün sayfalar yeni temayla açılır ve işlem kaydedilir", async () => {
    const admin = await signedInAdmin();
    const settingsPage = await (await admin.get("/yonetim/ayarlar")).text();
    expect(settingsPage).toContain('id="form-gorunum"');
    expect(settingsPage.match(/name="theme"/g)?.length).toBe(8);
    expect(settingsPage).toMatch(/value="lacivert" checked=""/);
    expect(settingsPage).toContain('href="/?tema=lavanta"');

    const saved = await saveTheme(admin, "lavanta");
    expect(saved.status, await saved.clone().text()).toBe(303);
    expect(saved.headers.get("Location")).toBe("/yonetim/ayarlar#form-gorunum");

    for (const path of ["/", "/hakkimda", "/sorular", "/soru-sor", "/olmayan-sayfa"]) {
      const html = await (await new Browser().get(path)).text();
      expect(themeOf(html), path).toBe("lavanta");
    }
    const home = await (await new Browser().get("/")).text();
    expect(home).toContain(`<meta name="theme-color" content="${themeOrDefault("lavanta").colors.bg}"/>`);
    expect(home).toContain(`href="${ASSETS.favicons.lavanta}"`);

    const row = await env.DB.prepare("SELECT value, updated_by FROM settings WHERE key = 'appearance'").first<{
      value: string;
      updated_by: string;
    }>();
    expect(row).toEqual({ value: JSON.stringify({ theme: "lavanta" }), updated_by: "hoca@demo.test" });
    const audit = await env.DB.prepare(
      "SELECT action, entity_id FROM audit_log WHERE entity = 'settings' ORDER BY id DESC LIMIT 1",
    ).first();
    expect(audit).toEqual({ action: "settings.update", entity_id: "appearance" });

    const after = await (await admin.get("/yonetim/ayarlar")).text();
    expect(after).toMatch(/value="lavanta" checked=""/);
    expect(after).not.toMatch(/value="lacivert" checked=""/);
    // Yönetim paneli kendi renklerini korur.
    expect(after).not.toContain("data-theme=");
  });

  it("listede olmayan ya da boş tema kaydedilmez", async () => {
    const admin = await signedInAdmin();
    for (const theme of ["kirmizi", "", null]) {
      const response = await saveTheme(admin, theme);
      expect(response.status).toBe(422);
      expect(await response.text()).toContain("Listeden bir tema seçin.");
    }
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'appearance'").first<{
      n: number;
    }>();
    expect(row?.n).toBe(0);
    expect(themeOf(await (await new Browser().get("/")).text())).toBe("lacivert");
  });

  it("?tema ile önizleme: yalnız o sayfa değişir, arama motorlarına ve önbelleğe kapalıdır", async () => {
    const response = await new Browser().get("/sorular?tema=gul");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
    const html = await response.text();
    expect(themeOf(html)).toBe("gul");
    expect(html).toContain('data-theme-preview="gul"');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"/>');
    expect(html).toContain("<strong>Önizleme:</strong> “Gül” teması.");
    expect(html).toContain('<link rel="canonical" href="http://localhost:8787/sorular"/>');
    expect(html).toContain('<a href="/sorular" data-theme-preview-exit="true">Önizlemeyi kapat</a>');

    // Tanınmayan tema yok sayılır: sayfa kayıtlı temayla, önizleme şeridi olmadan çizilir.
    for (const value of ["yok", "LAVANTA", "%3Cb%3E", ""]) {
      const plain = await (await new Browser().get(`/?tema=${value}`)).text();
      expect(themeOf(plain)).toBe("lacivert");
      expect(plain).not.toContain("theme-preview-bar");
      expect(plain).not.toContain('<meta name="robots"');
    }
  });

  it("önizleme önbelleğe karışmaz; tema değişince sayfaların önbellekteki kopyası silinir", async () => {
    const visitor = new Browser();
    visitor.envOverride = CACHED;

    const preview = await visitor.get("/?tema=nane");
    expect(themeOf(await preview.text())).toBe("nane");
    expect(preview.headers.get("X-Cache")).toBeNull();

    const first = await visitor.get("/");
    expect(first.headers.get("X-Cache")).toBe("MISS");
    expect(themeOf(await first.text())).toBe("lacivert");
    const second = await visitor.get("/");
    expect(second.headers.get("X-Cache")).toBe("HIT");
    expect(themeOf(await second.text())).toBe("lacivert");

    const previewAgain = await visitor.get("/?tema=nane");
    expect(previewAgain.headers.get("X-Cache")).toBeNull();
    expect(themeOf(await previewAgain.text())).toBe("nane");
    const ignored = await visitor.get("/?tema=yok");
    expect(ignored.headers.get("X-Cache")).toBe("HIT");
    expect(themeOf(await ignored.text())).toBe("lacivert");

    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    expect((await saveTheme(admin, "seftali")).status).toBe(303);

    const fresh = await visitor.get("/");
    expect(fresh.headers.get("X-Cache")).toBe("MISS");
    expect(themeOf(await fresh.text())).toBe("seftali");
  });
});
