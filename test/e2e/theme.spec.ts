// Renk teması önizlemesi: yönetim panelindeki "Önizle" bağlantısının açtığı sayfa (?tema=...) o temayla
// çizilir, site içinde gezerken de önizleme sürer; "Önizlemeyi kapat" kayıtlı temaya döner.
import { expect, type Page, test } from "@playwright/test";
import { ASSETS } from "../../src/generated/assets.ts";
import { THEMES, themeOrDefault } from "../../src/shared/themes.ts";
import { watchErrors } from "./support.ts";

function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

async function pageColors(page: Page) {
  return page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    background: getComputedStyle(document.body).backgroundColor,
    text: getComputedStyle(document.body).color,
    logo: getComputedStyle(document.querySelector(".logo") ?? document.body).color,
    mark: getComputedStyle(document.querySelector(".monogram") ?? document.body).color,
    markCircle: getComputedStyle(document.querySelector(".monogram") ?? document.body).backgroundColor,
    favicon: document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute("href"),
  }));
}

test("her tema sayfanın renklerini değiştirir", async ({ page }) => {
  const errors = watchErrors(page);
  for (const theme of THEMES) {
    await page.goto(`/?tema=${theme.id}`);
    expect(await pageColors(page)).toEqual({
      theme: theme.id,
      background: rgb(theme.colors.bg),
      text: rgb(theme.colors.ink),
      // İmza logosu temanın yazı rengiyle çizilir.
      logo: rgb(theme.colors.ink),
      // Alt bilgideki işaret sekme simgesiyle aynı renklerde: mürekkep daire, pastel kalem ucu.
      mark: rgb(theme.colors.highlight),
      markCircle: rgb(theme.colors.ink),
      favicon: ASSETS.favicons[theme.id],
    });
    await expect(page.locator(".theme-preview-bar")).toContainText(`“${theme.name}” teması`);
  }
  expect(errors).toEqual([]);
});

test("önizlemede site içinde gezilir; kapatınca kayıtlı temaya dönülür", async ({ page }) => {
  const errors = watchErrors(page);
  const lavanta = themeOrDefault("lavanta");
  await page.goto("/sorular?tema=lavanta");
  await expect(page.locator(".theme-preview-bar")).toBeVisible();

  // Arama formu da önizlemeyi korur.
  await page.getByRole("searchbox", { name: "Sorularda ara" }).fill("paragraf");
  await page.getByRole("button", { name: "Ara" }).click();
  await expect(page).toHaveURL(/\/sorular\?ara=paragraf&tema=lavanta$/);
  expect((await pageColors(page)).background).toBe(rgb(lavanta.colors.bg));

  // Site içi bağlantılar önizlemeyi taşır; yönetim paneli ve dosya bağlantıları taşımaz.
  await page.goto("/?tema=lavanta");
  await expect(page.getByRole("link", { name: "Önizlemeyi kapat" })).toHaveAttribute("href", "/");
  const internal = await page
    .locator("a[href]:not([data-theme-preview-exit])")
    .evaluateAll((anchors) =>
      anchors.map((a) => a.getAttribute("href") ?? "").filter((href) => href.startsWith("/") && !href.startsWith("//")),
    );
  expect(internal.length).toBeGreaterThan(5);
  for (const href of internal) {
    const path = href.split(/[?#]/)[0] ?? "";
    if (path.startsWith("/yonetim") || /\.[a-z0-9]+$/i.test(path)) expect(href).not.toContain("tema=");
    else expect(href, href).toContain("tema=lavanta");
  }
  await page.locator(".site-footer").getByRole("link", { name: "KVKK Aydınlatma Metni" }).click();
  await expect(page).toHaveURL(/\/kvkk\?tema=lavanta$/);
  expect((await pageColors(page)).theme).toBe("lavanta");

  await page.getByRole("link", { name: "Önizlemeyi kapat" }).click();
  await expect(page).toHaveURL(/\/kvkk$/);
  expect((await pageColors(page)).theme).toBe("lacivert");
  await expect(page.locator(".theme-preview-bar")).toHaveCount(0);
  expect(errors).toEqual([]);
});
