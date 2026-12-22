import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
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

/** Görünüm formunu gönderir. Tarayıcı gibi: işaretli kutu "1" olarak gider, işaretsiz kutu hiç gitmez. */
async function saveTheme(admin: Browser, theme: string | null, signatureLogo = true): Promise<Response> {
  const page = await (await admin.get("/yonetim/ayarlar")).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", appearanceVersion(page));
  if (theme !== null) form.set("theme", theme);
  if (signatureLogo) form.set("signatureLogo", "1");
  // Logonun solundaki animasyonun kutusu varsayılan olarak işaretlidir (test/integration/mascot.test.ts).
  form.set("mascot", "1");
  return admin.post("/yonetim/ayarlar/gorunum", form);
}

/** Görünüm ayarının kayıtlı hâli: verilen alanlar dışında varsayılan değerler. */
const appearance = (changes: Partial<typeof DEFAULT_SETTINGS.appearance>) =>
  JSON.stringify({ ...DEFAULT_SETTINGS.appearance, ...changes });

describe("renk teması", () => {
  it("varsayılan temayla çizilir: renkler, tarayıcı rengi ve sekme simgesi", async () => {
    const html = await (await new Browser().get("/")).text();
    const lacivert = themeOrDefault("lacivert");
    expect(themeOf(html)).toBe("lacivert");
    expect(html).toContain(`<meta name="theme-color" content="${lacivert.colors.bg}"/>`);
    expect(html).toContain(`<link rel="icon" href="${ASSETS.favicons.lacivert}" type="image/svg+xml"/>`);
    expect(html).toContain(
      `<link rel="icon" href="${ASSETS.appIcons.lacivert.png32}" sizes="32x32" type="image/png"/>`,
    );
    expect(html).toContain(`<link rel="apple-touch-icon" href="${ASSETS.appIcons.lacivert.apple}"/>`);
    expect(html).toContain('<link rel="manifest" href="/site.webmanifest"/>');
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
    expect(home).toContain(`href="${ASSETS.appIcons.lavanta.png32}"`);
    expect(home).toContain(`href="${ASSETS.appIcons.lavanta.apple}"`);
    // Ana ekran bilgisi ve sayfada belirtilmeden istenen simgeler de yeni temadadır.
    const manifest = await (await new Browser().get("/site.webmanifest")).json<{
      theme_color: string;
      icons: { src: string }[];
    }>();
    expect(manifest.theme_color).toBe(themeOrDefault("lavanta").colors.bg);
    expect(manifest.icons[0]?.src).toBe(ASSETS.appIcons.lavanta.png192);
    expect((await new Browser().get("/favicon.ico")).headers.get("Location")).toBe(ASSETS.appIcons.lavanta.png32);
    expect((await new Browser().get("/apple-touch-icon.png")).headers.get("Location")).toBe(
      ASSETS.appIcons.lavanta.apple,
    );

    const row = await env.DB.prepare("SELECT value, updated_by FROM settings WHERE key = 'appearance'").first<{
      value: string;
      updated_by: string;
    }>();
    expect(row).toEqual({
      value: appearance({ theme: "lavanta" }),
      updated_by: "hoca@demo.test",
    });
    const audit = await env.DB.prepare(
      "SELECT action, entity_id FROM audit_log WHERE entity = 'settings' ORDER BY id DESC LIMIT 1",
    ).first();
    expect(audit).toEqual({ action: "settings.update", entity_id: "appearance" });

    const after = await (await admin.get("/yonetim/ayarlar")).text();
    expect(after).toMatch(/value="lavanta" checked=""/);
    expect(after).not.toMatch(/value="lacivert" checked=""/);
    // Panel temanın adını taşır ama kendi renklerini korur: temayı yalnız panelin içindeki takvim kullanır
    // (scopedThemesCss, test/unit/themes.test.ts; ölçümü test/e2e/takvim.spec.ts).
    expect(themeOf(after)).toBe("lavanta");
    expect(after).not.toContain("site-colors");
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

  it("bulunamayan sayfada da önizlemeyi kapatma bağlantısı sitede kalır", async () => {
    const response = await new Browser().get("//example.com?tema=nane");
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain('href="/example.com" data-theme-preview-exit');
    expect(html).not.toContain('href="//example.com"');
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

    const manifest = await visitor.get("/site.webmanifest");
    expect(manifest.headers.get("X-Cache")).toBe("MISS");
    expect((await visitor.get("/site.webmanifest")).headers.get("X-Cache")).toBe("HIT");

    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    expect((await saveTheme(admin, "seftali")).status).toBe(303);

    const fresh = await visitor.get("/");
    expect(fresh.headers.get("X-Cache")).toBe("MISS");
    expect(themeOf(await fresh.text())).toBe("seftali");
    const freshManifest = await visitor.get("/site.webmanifest");
    expect(freshManifest.headers.get("X-Cache")).toBe("MISS");
    expect((await freshManifest.json<{ theme_color: string }>()).theme_color).toBe(themeOrDefault("seftali").colors.bg);
  });
});

describe("üst bölümdeki logo", () => {
  // Çizim ekran okuyucudan gizlidir; bağlantının adı görünmeyen yazıdır.
  const signature =
    '<a class="logo logo--signature" href="/">' +
    '<svg class="logo__signature" viewBox="0 0 737 170" aria-hidden="true" focusable="false">' +
    `<use href="${ASSETS.signature}#imza"></use></svg>` +
    '<span class="visually-hidden">Kadir Başar, ana sayfa</span></a>';
  const checkedBox = 'name="signatureLogo" value="1" checked=""';

  it("varsayılan olarak imzadır; panelde kutu işaretli gelir", async () => {
    for (const path of ["/", "/hakkimda", "/sorular", "/olmayan-sayfa"]) {
      const html = await (await new Browser().get(path)).text();
      expect(html, path).toContain(signature);
      expect(html, path).not.toContain("logo__name");
      expect(html, path).not.toContain("logo__arc");
    }
    const admin = await signedInAdmin();
    expect(await (await admin.get("/yonetim/ayarlar")).text()).toContain(checkedBox);
  });

  it("kutu kaldırılınca site adı ve kısa tanıtım yazıyla görünür; yeniden işaretlenince imza döner", async () => {
    const admin = await signedInAdmin();
    expect((await saveTheme(admin, "lacivert", false)).status).toBe(303);
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'appearance'").first<{ value: string }>();
    expect(row?.value).toBe(appearance({ theme: "lacivert", signatureLogo: false }));
    const text = await (await new Browser().get("/")).text();
    expect(text).not.toContain("logo--signature");
    expect(text).not.toContain(ASSETS.signature);
    // Bağlantının adı görünen yazıdır ve gideceği yer eklenir: sesle kumanda edenler gördüğünü söyler.
    expect(text).toContain('<a class="logo" href="/">');
    expect(text).toContain(
      '<span class="logo__name">Kadir Başar</span><span class="visually-hidden"> (ana sayfa)</span></a>',
    );
    expect(text).toContain(">TÜRKÇE · ALES · DGS</textPath>");
    expect(await (await admin.get("/yonetim/ayarlar")).text()).not.toContain(checkedBox);

    expect((await saveTheme(admin, "lacivert", true)).status).toBe(303);
    expect(await (await new Browser().get("/")).text()).toContain(signature);
  });

  it("logo seçimi olmayan eski kayıtta imza gösterilir, kayıtlı tema korunur", async () => {
    // Canlıdaki kayıt bu alan eklenmeden önce yazıldı: {"theme":"gokyuzu"}.
    await env.DB.prepare(
      "INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('appearance', ?, '2026-12-09T00:00:00.000Z', 'kurulum')",
    )
      .bind(JSON.stringify({ theme: "gokyuzu" }))
      .run();
    const html = await (await new Browser().get("/")).text();
    expect(themeOf(html)).toBe("gokyuzu");
    expect(html).toContain(signature);
  });
});
