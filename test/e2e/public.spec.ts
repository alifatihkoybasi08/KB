// Herkese açık site: menü, kitaplar, videolar ve soru-cevap, masaüstü ve mobilde.
import { expect, test } from "@playwright/test";
import { TURNSTILE_UNLOADED_TEXT } from "../../src/shared/turnstile.ts";
import { expectNoHorizontalOverflow, openFromMenu, watchErrors } from "./support.ts";

test.beforeEach(async ({ page }) => {
  // Testler dış ağa çıkmaz: YouTube oynatıcısı boş bir sayfayla taklit edilir.
  await page.route(/^https:\/\/(www\.)?youtube(-nocookie)?\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>video</title>" }),
  );
});

test("ana sayfa açılır; menüden bütün bölümlere gidilir", async ({ page, isMobile }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page).toHaveTitle(/Kadir Başar/);
  await expect(page.locator("html")).toHaveAttribute("lang", "tr");
  await expect(page.locator("h1")).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const sections: [string, RegExp][] = [
    ["Hakkımda", /\/hakkimda$/],
    ["Yayınlar", /\/yayinlar$/],
    ["Videolar", /\/videolar$/],
    ["Soru-Cevap", /\/sorular$/],
    // Örnek veride Kendini Dene'de yayında soru var: menüde görünür.
    ["Kendini Dene", /\/kendini-dene$/],
    ["İletişim", /\/iletisim$/],
  ];
  for (const [label, url] of sections) {
    await openFromMenu(page, isMobile, label);
    await expect(page).toHaveURL(url);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(`${isMobile ? ".mobile-nav__panel" : ".site-nav"} [aria-current="page"]`)).toHaveText(
      label,
    );
    await expectNoHorizontalOverflow(page);
  }
  expect(errors).toEqual([]);
});

test("üst bölümde imza logosu: oranı korunur, menüyle çakışmaz, ana sayfaya götürür", async ({ page, isMobile }) => {
  const errors = watchErrors(page);
  await page.goto("/hakkimda");
  const logo = page.getByRole("link", { name: "Kadir Başar, ana sayfa" }).first();
  const drawing = page.locator(".site-header .logo__signature");
  await expect(drawing).toBeVisible();
  // Çizim ayrı bir dosyadan gelir (<use>): dosya yüklenip sembol çizildiğinde genişliği ölçülebilir.
  await expect
    .poll(() => drawing.locator("use").evaluate((element) => (element as SVGGraphicsElement).getBBox().width))
    .toBeGreaterThan(700);

  const href = (await drawing.locator("use").getAttribute("href")) ?? "";
  const file = await page.request.get(href.split("#")[0] ?? "");
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toContain("image/svg+xml");
  const svg = await file.text();
  expect(svg).toContain('<symbol id="imza" viewBox="0 0 737 170">');
  // Rengi dosyada sabit değildir; sayfadaki temadan gelir.
  expect(svg).toContain('fill="currentColor"');
  expect(svg).not.toMatch(/#[0-9a-f]{3,6}\b/i);

  const box = await drawing.boundingBox();
  const header = await page.locator(".site-header__inner").boundingBox();
  const neighbour = await page.locator(isMobile ? ".mobile-nav__toggle" : ".site-nav").boundingBox();
  if (!box || !header || !neighbour) throw new Error("Üst bölüm ölçülemedi.");
  expect(box.width / box.height).toBeCloseTo(737 / 170, 1);
  expect(box.width).toBeGreaterThanOrEqual(isMobile ? 180 : 230);
  expect(box.width).toBeLessThanOrEqual(isMobile ? 250 : 290);
  expect(box.x + box.width).toBeLessThan(neighbour.x - 16);
  expect(Math.abs(box.y + box.height / 2 - (header.y + header.height / 2))).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page);

  await logo.click();
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

/** PNG dosyasının genişliği ve yüksekliği (IHDR bölümünden). */
function pngSize(body: Buffer): string {
  expect(body.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return `${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`;
}

test("alt bilgide kalem ucu işareti; sekme ve ana ekran simgeleri yüklenir, site ana ekrana eklenebilir", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto("/");

  const mark = page.locator(".site-footer .monogram");
  await expect(page.locator(".site-footer").getByRole("link", { name: "Kadir Başar, ana sayfa" })).toBeVisible();
  const box = await mark.boundingBox();
  expect(box?.width).toBe(60);
  expect(box?.height).toBe(60);
  // Çizim ayrı bir dosyadan gelir (<use>): yüklenince ölçülebilir. Uç dairenin içinde boşlukla durur.
  const use = mark.locator("use");
  await expect
    .poll(() => use.evaluate((element) => (element as SVGGraphicsElement).getBBox().width))
    .toBeGreaterThan(40);
  const drawn = await use.evaluate((element) => {
    const { x, y, width, height } = (element as SVGGraphicsElement).getBBox();
    return { x, y, right: x + width, bottom: y + height };
  });
  expect(Math.min(drawn.x, drawn.y)).toBeGreaterThan(10);
  expect(Math.max(drawn.right, drawn.bottom)).toBeLessThan(90);

  // Sayfanın bildirdiği simgeler: tema dosyaları, doğru türde ve boyutta.
  const icons = await page.locator('head link[rel="icon"], head link[rel="apple-touch-icon"]').evaluateAll((links) =>
    links.map((link) => ({
      rel: link.getAttribute("rel"),
      href: link.getAttribute("href") ?? "",
      type: link.getAttribute("type"),
      sizes: link.getAttribute("sizes"),
    })),
  );
  expect(icons.map((icon) => icon.rel)).toEqual(["icon", "icon", "apple-touch-icon"]);
  for (const icon of icons) {
    const response = await page.request.get(icon.href);
    expect(response.status(), icon.href).toBe(200);
    if (icon.type === "image/svg+xml") {
      expect(response.headers()["content-type"]).toContain("image/svg+xml");
      continue;
    }
    expect(response.headers()["content-type"], icon.href).toBe("image/png");
    expect(pngSize(await response.body()), icon.href).toBe(icon.sizes ?? "180x180");
  }

  // Ana ekran bilgisi: Chromium hatasız okur ve siteyi yüklenebilir bulur; simgeleri bildirdiği boyuttadır.
  const client = await page.context().newCDPSession(page);
  const manifest = await client.send("Page.getAppManifest");
  expect(manifest.url).toMatch(/\/site\.webmanifest$/);
  expect(manifest.errors).toEqual([]);
  expect((await client.send("Page.getInstallabilityErrors")).installabilityErrors).toEqual([]);
  const data = JSON.parse(manifest.data ?? "{}") as { icons: { src: string; sizes: string }[] };
  expect(data.icons).toHaveLength(3);
  for (const icon of data.icons) {
    const response = await page.request.get(icon.src);
    expect(response.headers()["content-type"], icon.src).toBe("image/png");
    expect(pngSize(await response.body()), icon.src).toBe(icon.sizes);
  }
  // Chrome'un kendiliğinden açtığı "Uygulamayı yükle" çubuğu gösterilmez.
  const prevented = await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);

  // Sayfada belirtilmeden istenen /favicon.ico seçili temanın PNG simgesine gider.
  const favicon = await page.request.get("/favicon.ico");
  expect(favicon.status()).toBe(200);
  expect(favicon.url()).toMatch(/\/assets\/img\/favicon-lacivert-32-[0-9a-f]{10}\.png$/);
  expect(pngSize(await favicon.body())).toBe("32x32");
  expect(errors).toEqual([]);
});

test("Hakkımda başlığı sayfanın ortasında durur", async ({ page }) => {
  await page.goto("/hakkimda");
  const title = page.locator(".page-head h1");
  await expect(title).toBeVisible();
  // Başlığın kutusu değil yazının kendisi ölçülür: solunda ve sağında eşit boşluk kalır.
  const { left, right, viewport } = await title.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const box = range.getBoundingClientRect();
    return { left: box.left, right: box.right, viewport: document.documentElement.clientWidth };
  });
  expect(Math.abs(left - (viewport - right))).toBeLessThanOrEqual(2);
});

test("doğrulama kutusu yüklenmezse yerine nedeni yazılır; yüklenirse bir şey yazılmaz", async ({ page }) => {
  // Testlerin sunucusunda bot doğrulaması kapalıdır: kutu, canlı sitedeki biçimiyle iletişim formuna eklenir.
  // Cloudflare'in betiği sayfada yok; yani kutu "yüklenmemiş" durumdadır (ör. bir eklenti betiği engellemiş).
  let serverError = "";
  await page.route(/\/iletisim$/, async (route) => {
    const response = await route.fetch();
    const box = `<div class="field field--full"><div class="cf-turnstile" data-action="iletisim"></div>${serverError}</div>`;
    const html = (await response.text()).replace('<div class="form-actions">', `${box}<div class="form-actions">`);
    await route.fulfill({ response, body: html });
  });
  const errors = watchErrors(page);
  const field = page.locator(".field:has(> .cf-turnstile)");

  await page.goto("/iletisim");
  await expect(field.locator(".field__error")).toHaveText(TURNSTILE_UNLOADED_TEXT);
  await expect(field.locator(".field__error")).toHaveAttribute("role", "alert");

  // Sunucu "onaylanmasını bekleyin" dediyse ve kutu bu kez hiç gelmediyse uyarının yerine nedeni yazılır.
  serverError =
    '<p class="field__error">Doğrulama tamamlanamadı. Kutucuğun onaylanmasını bekleyip tekrar gönderin.</p>';
  await page.goto("/iletisim");
  await expect(field.locator(".field__error")).toHaveText(TURNSTILE_UNLOADED_TEXT);
  await expect(field.locator(".field__error")).toHaveCount(1);

  // Betik yüklendiyse (window.turnstile var) kutuya dokunulmaz.
  serverError = "";
  await page.addInitScript(() => {
    (window as { turnstile?: unknown }).turnstile = {};
  });
  await page.goto("/iletisim");
  await page.waitForFunction(() => document.readyState === "complete");
  await expect(field.locator(".field__error")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("kitap sayfasındaki satın alma bağlantıları yeni sekmede ve güvenli açılır", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/yayinlar");
  await page.locator('main a[href^="/yayinlar/"]').first().click();
  await expect(page).toHaveURL(/\/yayinlar\/[a-z0-9-]+$/);
  const buy = page.locator(".buy a");
  await expect(buy.first()).toBeVisible();
  for (const link of await buy.all()) {
    await expect(link).toHaveAttribute("href", /^https:\/\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("kitap kartında Satın al: birden fazla mağaza varsa seçim penceresi açılır", async ({ page }) => {
  const errors = watchErrors(page);
  // Mağaza sayfaları dış ağa çıkmadan boş bir sayfayla taklit edilir.
  await page
    .context()
    .route(/^https:\/\/(www\.)?(benimhocam|kitapyurdu)\.com\//, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>mağaza</title>" }),
    );
  await page.goto("/yayinlar");
  const card = page
    .locator(".book-card")
    .filter({ has: page.locator("[data-buy-open]") })
    .first();
  const title = ((await card.locator(".book-card__title a").textContent()) ?? "").trim();
  const opener = card.getByRole("link", { name: /^Satın al/ });
  const dialog = page.locator("dialog.buy-dialog[open]");

  await opener.click();
  await expect(dialog).toHaveCount(1);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/\/yayinlar$/);
  await expect(dialog.locator(".buy-dialog__title")).toHaveText(title);
  const stores = dialog.getByRole("link");
  expect(await stores.count()).toBeGreaterThan(1);
  for (const store of await stores.all()) {
    await expect(store).toBeVisible();
    await expect(store).toHaveAttribute("href", /^https:\/\//);
    await expect(store).toHaveAttribute("target", "_blank");
    await expect(store).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expectNoHorizontalOverflow(page);

  // Esc ile kapanır; odak düğmeye döner.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  // Kapat düğmesiyle kapanır.
  await opener.click();
  await dialog.getByRole("button", { name: "Kapat" }).click();
  await expect(dialog).toHaveCount(0);

  // Pencerenin içine tıklamak kapatmaz; karartılmış arka plana tıklamak kapatır.
  await opener.click();
  await dialog.locator(".buy-dialog__title").click();
  await expect(dialog).toHaveCount(1);
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);

  // Mağaza yeni sekmede açılır; ziyaretçi döndüğünde pencere kapanmıştır.
  await opener.click();
  const [store] = await Promise.all([page.context().waitForEvent("page"), stores.first().click()]);
  await store.close();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/yayinlar$/);
  expect(errors).toEqual([]);
});

test("video sitede oynatılır; YouTube'da izleme bağlantısı da vardır", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/videolar");
  await page.locator('main a[href^="/videolar/"]').first().click();
  await expect(page).toHaveURL(/\/videolar\/[a-z0-9-]+$/);
  await expect(page.locator("main a[href^='https://www.youtube.com/watch?v=']").first()).toBeVisible();

  // Oynat düğmesine basılana kadar YouTube'a hiçbir istek gitmez (çerezsiz, hızlı açılış).
  await expect(page.locator("[data-player] iframe")).toHaveCount(0);
  await page.locator("[data-player-button]").first().click();
  await expect(page.locator("[data-player] iframe")).toHaveAttribute(
    "src",
    /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}\?/,
  );
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("soru-cevapta arama yapılır ve cevap okunur", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/sorular");
  await page.getByLabel("Sorularda ara").fill("sözel mantık");
  await page.getByRole("button", { name: "Ara" }).click();
  await expect(page).toHaveURL(/ara=s%C3%B6zel(\+|%20)mant%C4%B1k/);
  const results = page.locator('main a[href^="/sorular/"]');
  await expect(results.first()).toBeVisible();
  await results.first().click();
  await expect(page).toHaveURL(/\/sorular\/\d+-[a-z0-9-]+$/);
  await expect(page.locator("main")).toContainText(/tablo/i);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("yazı tipleri sayfa başında istenir ve birer kez iner; inmeden önceki yedek onlarla aynı genişliktedir", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const fonts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "font") fonts.push(new URL(request.url()).pathname);
  });
  await page.goto("/hakkimda");
  await page.evaluate(() => document.fonts.ready);
  const preloaded = await page
    .locator('link[rel="preload"][as="font"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(preloaded.length).toBeGreaterThanOrEqual(2);
  // Önceden istenen dosya stilin çağırdığıyla aynıdır: yeniden istenmez, boşuna inen dosya da yoktur.
  for (const href of preloaded) expect(fonts.filter((path) => path === href)).toEqual([href]);

  // Yedek (cihazdaki Arial, burada ölçüleri aynı olan Liberation Sans): gövde ve başlık yazısında en çok yüzde 4 fark.
  const ratios = await page.evaluate(() => {
    const width = (text: string, family: string, weight: number, upper: boolean) => {
      const span = document.createElement("span");
      span.textContent = text;
      span.lang = "tr";
      Object.assign(span.style, {
        position: "absolute",
        whiteSpace: "nowrap",
        fontFamily: family,
        fontWeight: String(weight),
        fontSize: "20px",
        textTransform: upper ? "uppercase" : "none",
      });
      document.body.append(span);
      const measured = span.getBoundingClientRect().width;
      span.remove();
      return measured;
    };
    const body =
      "Öğrencilerimin sorularını buradan cevaplıyorum; paragraf, sözcükte anlam ve yazım kuralları için kitaplarıma bakabilirsiniz.";
    const heading = "Yazım yanlışları, ders videoları ve kitaplar";
    return {
      govde: width(body, '"Hanken Yedek"', 500, false) / width(body, '"Hanken Grotesk"', 500, false),
      kalin: width(body, '"Hanken Yedek"', 700, false) / width(body, '"Hanken Grotesk"', 700, false),
      baslik: width(heading, '"Hanken Yedek"', 800, true) / width(heading, '"Hanken Grotesk"', 800, true),
    };
  });
  for (const [name, ratio] of Object.entries(ratios)) {
    expect(ratio, name).toBeGreaterThan(0.96);
    expect(ratio, name).toBeLessThan(1.04);
  }
  expect(errors).toEqual([]);
});
