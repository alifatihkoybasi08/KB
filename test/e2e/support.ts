// Uçtan uca testlerin ortak yardımcıları.
import { expect, type Page } from "@playwright/test";
import { JPEG_24x16 } from "../fixtures/images.ts";

/** Sayfadaki JavaScript hatalarını ve konsol hatalarını toplar; test sonunda boş olmalıdır. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** Sayfa yatayda taşmıyor (mobilde sağa kaydırma çubuğu çıkmıyor). */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Menüden bir bölüme gider (mobilde önce menü açılır). */
export async function openFromMenu(page: Page, isMobile: boolean, label: string): Promise<void> {
  if (isMobile) await page.locator("summary.mobile-nav__toggle").click();
  const nav = page.locator(isMobile ? ".mobile-nav__panel" : ".site-nav");
  await nav.getByRole("link", { name: label, exact: true }).click();
}

export const PHOTO = { name: "soru.jpg", mimeType: "image/jpeg", buffer: Buffer.from(JPEG_24x16, "base64") };

/** Herkese açık formlar, sayfa açıldıktan en az 3 sn sonra gönderilebilir (otomatik gönderimlere karşı). */
export async function waitForFormDelay(openedAt: number): Promise<void> {
  const remaining = 3_300 - (Date.now() - openedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

/** Öğrenci gibi soru gönderir; takip bağlantısını döner. */
export async function askQuestion(page: Page, text: string, options: { photo?: boolean } = {}): Promise<string> {
  await page.goto("/soru-sor");
  const openedAt = Date.now();
  await page.getByLabel("Hangi sınava hazırlanıyorsun?").selectOption("ales");
  await page.getByLabel("Sorun").fill(text);
  if (options.photo) {
    await page.locator("#alan-fotograf").setInputFiles(PHOTO);
    await expect(page.locator("[data-previews] img")).toHaveCount(1);
  }
  await page.getByLabel("Takma ad").fill("Deneme");
  await page.locator('input[name="onay"]').check();
  await waitForFormDelay(openedAt);
  await page.getByRole("button", { name: "Soruyu gönder" }).click();
  await expect(page.getByText("Takip bağlantın")).toBeVisible();
  const url = (await page.locator("#takip-baglantisi").textContent())?.trim() ?? "";
  expect(url).toMatch(/\/soru-takip#[A-Za-z0-9_-]{43}$/);
  return url;
}
