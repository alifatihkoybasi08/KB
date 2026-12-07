// Herkese açık site: menü, kitaplar, videolar ve soru-cevap, masaüstü ve mobilde.
import { expect, test } from "@playwright/test";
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
