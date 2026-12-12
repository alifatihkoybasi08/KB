// Logonun solundaki animasyon: yerleşim (logoyla ve menüyle çakışmaz, rahat sığmadığı genişlikte gizlenir), oynatma
// (sayfa açılınca birkaç tur oynayıp son karede durur, üstüne gelince ya da dokununca yeniden oynar), "hareketi azalt"
// ve panelden dosya değiştirme (Ayarlar → Görünüm).
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ASSETS } from "../../src/generated/assets.ts";
import { JPEG_24x16, WEBP_ANIM_24x16 } from "../fixtures/images.ts";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

/** Animasyonun görünmesi gereken genişlikler (src/styles/site.css): imza logosu yazıdan geniştir. */
const visibleAt = (width: number, signature: boolean) =>
  (width >= 360 && width <= 960) || width >= (signature ? 1250 : 1200);
/** Kutunun boyu: telefonda clamp(44px, 16vw - 8px, 56px), masaüstünde 88 piksel. */
const sizeAt = (width: number) => (width <= 960 ? Math.min(56, Math.max(44, 0.16 * width - 8)) : 88);

const WIDTHS = [
  320, 359, 360, 375, 390, 412, 600, 768, 960, 961, 1024, 1100, 1120, 1121, 1180, 1199, 1200, 1249, 1250, 1280, 1366,
  1440, 1920,
];

async function measure(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect && rect.width > 0
        ? { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height }
        : null;
    };
    const links = Array.from(document.querySelectorAll(".site-nav__link"))
      .map((link) => link.getBoundingClientRect())
      .filter((rect) => rect.width > 0)
      .map((rect) => Math.round(rect.top));
    return {
      mascot: box(".site-header .mascot"),
      logo: box(".site-header .logo"),
      neighbour: box(".site-nav") ?? box(".mobile-nav__toggle"),
      header: box(".site-header__inner"),
      rows: new Set(links).size,
    };
  });
}

/** Bütün genişliklerde üst bölüm: animasyon yalnız rahat sığdığı yerde, logonun solunda ve ortada durur. */
async function checkWidths(page: Page, signature: boolean): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const at = `${width}px, ${signature ? "imza" : "yazı"}`;
    const m = await measure(page);
    if (!m.logo || !m.neighbour || !m.header) throw new Error(`Üst bölüm ölçülemedi (${at}).`);
    expect(Boolean(m.mascot), at).toBe(visibleAt(width, signature));
    const gap = m.neighbour.left - (m.logo.left + m.logo.width);
    expect(gap, at).toBeGreaterThanOrEqual(24);
    if (m.mascot) {
      expect(Math.abs(m.mascot.height - sizeAt(width)), at).toBeLessThanOrEqual(0.5);
      // Yer daralınca kutu küçülebilir; çizim telefonda 44, masaüstünde 88 pikselden küçük kalmaz.
      expect(m.mascot.width, at).toBeGreaterThanOrEqual(width <= 960 ? 44 : 88);
      expect(m.mascot.width, at).toBeLessThanOrEqual(m.mascot.height + 0.5);
      expect(m.logo.left - m.mascot.right, at).toBeGreaterThanOrEqual(width <= 960 ? 7.5 : 13.5);
      expect(m.mascot.left, at).toBeGreaterThanOrEqual(m.header.left - 0.5);
      const middle = (top: number, height: number) => top + height / 2;
      expect(Math.abs(middle(m.mascot.top, m.mascot.height) - middle(m.header.top, m.header.height)), at).toBeLessThan(
        1,
      );
      // Masaüstünde logo ile menü arasında rahat bir boşluk kalır.
      if (width > 960) expect(gap, at).toBeGreaterThanOrEqual(40);
    }
    expect(m.rows, at).toBeLessThanOrEqual(1);
    await expectNoHorizontalOverflow(page);
  }
}

test("animasyon logonun solunda; her genişlikte logo ve menüyle çakışmaz, rahat sığmadığı yerde gizlenir", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, "Genişlikler masaüstü tarayıcısında denenir; telefon görünümü aşağıdaki testte.");
  const errors = watchErrors(page);
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await checkWidths(page, true);

  // Canlıdaki gibi yazı logosu: panelden imza kapatılır, ölçülür, sonra imzaya dönülür.
  const panel = await page.context().newPage();
  await signInAdmin(panel, testInfo);
  const signatureBox = async (on: boolean) => {
    await panel.goto("/yonetim/ayarlar");
    const box = panel.locator("#form-gorunum").getByLabel("Logo olarak imzamı göster", { exact: false });
    await (on ? box.check() : box.uncheck());
    await panel.locator("#form-gorunum").getByRole("button", { name: "Kaydet" }).click();
    await expect(panel.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  };
  await signatureBox(false);
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.locator(".site-header .logo__name")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await checkWidths(page, false);
  } finally {
    await signatureBox(true);
  }
  expect(errors).toEqual([]);
});

/** Animasyonun o anki karesi (ekran görüntüsü). */
async function frame(image: Locator): Promise<string> {
  return (await image.screenshot({ animations: "allow" })).toString("base64");
}

test("sayfa açılınca birkaç tur oynayıp son karede durur; üstüne gelince ya da dokununca yeniden oynar", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const image = page.locator(".site-header .mascot__img");
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", ASSETS.mascot.src);
  await expect(image).toHaveAttribute("alt", "");
  expect(await image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(176);
  if (isMobile) {
    const box = await image.boundingBox();
    expect(box?.height).toBe(56);
  }

  // Sitenin animasyonu iki tur (4 saniye) oynar, sonra son karede durur.
  const start = await frame(image);
  await page.waitForTimeout(ASSETS.mascot.playMs + 800);
  const stopped = await frame(image);
  expect(stopped).not.toBe(start);
  await page.waitForTimeout(1000);
  expect(await frame(image)).toBe(stopped);

  // Üstüne gelince (telefonda dokununca) baştan oynar; oynarken yeniden başlamaz.
  await (isMobile ? image.tap() : image.hover());
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.src)).toMatch(/^blob:/);
  const replaying = await image.evaluate((element: HTMLImageElement) => element.src);
  await page.waitForTimeout(300);
  expect(await frame(image)).not.toBe(stopped);
  await (isMobile ? image.tap() : image.click());
  expect(await image.evaluate((element: HTMLImageElement) => element.src)).toBe(replaying);
  await page.waitForTimeout(ASSETS.mascot.playMs + 800);
  expect(await frame(image)).toBe(stopped);

  // Bir kez daha: yeni bir adresle yeniden oynar, eski adres bırakılır.
  await (isMobile ? image.tap() : image.click());
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.src)).not.toBe(replaying);
  expect(errors).toEqual([]);
});

test("“hareketi azalt” ayarında ilk kare görünür ve yeniden oynatılmaz", async ({ page, isMobile }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const image = page.locator(".site-header .mascot__img");
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.currentSrc))
    .toMatch(new RegExp(`${ASSETS.mascot.still}$`));
  const first = await frame(image);
  await (isMobile ? image.tap() : image.hover());
  await page.waitForTimeout(500);
  expect(await image.evaluate((element: HTMLImageElement) => element.src)).toMatch(/^http/);
  expect(await frame(image)).toBe(first);
  expect(errors).toEqual([]);
});

test("panelden animasyon değiştirilir, uygunsuz dosya reddedilir, sitenin kendi animasyonuna dönülür", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, "Panel akışı bir kez, masaüstünde denenir.");
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await page.goto("/yonetim/ayarlar");
  const form = page.locator("#form-gorunum");
  const preview = form.locator(".image-field__preview");
  await expect(preview).toHaveAttribute("src", ASSETS.mascot.src);
  await expect(form).toContainText("Şu an sitenin kendi animasyonu kullanılıyor.");
  await expect(form.getByLabel("Logonun solunda animasyonu göster")).toBeChecked();

  // Uygunsuz dosya: tarayıcının dosya seçicisi süzer, sunucu da reddeder.
  await form.getByLabel("Yeni animasyon seç").setInputFiles({
    name: "maskot.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(JPEG_24x16, "base64"),
  });
  await form.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash--error")).toContainText("Animasyon için WebP ya da PNG dosyası seçin.");

  // Hareketli WebP: seçilince önizlenir, kaydedilince sitede görünür.
  await page.goto("/yonetim/ayarlar");
  await form.getByLabel("Yeni animasyon seç").setInputFiles({
    name: "maskot.webp",
    mimeType: "image/webp",
    buffer: Buffer.from(WEBP_ANIM_24x16, "base64"),
  });
  await expect(form.locator(".image-field__preview")).toHaveAttribute("src", /^blob:/);
  await form.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  const site = await page.context().newPage();
  await site.goto("/");
  const image = site.locator(".site-header .mascot__img");
  await expect(image).toHaveAttribute("src", /^\/medya\/sayfalar\/[0-9a-f]{12}\/[0-9a-f]{20}\.webp$/);
  await expect(image).toHaveAttribute("data-mascot", "1200");
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(24);
  await expect(site.locator(".site-header .mascot source")).toHaveAttribute("srcset", /^\/medya\/sayfalar\//);

  // Varsayılana dönüş.
  await page.goto("/yonetim/ayarlar");
  await expect(form.locator(".image-field__preview")).toHaveAttribute("alt", "Yüklediğiniz animasyon");
  await form.getByLabel("Sitenin kendi animasyonuna dön").check();
  await form.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await site.goto("/");
  await expect(image).toHaveAttribute("src", ASSETS.mascot.src);
  await expect(form).toContainText("Şu an sitenin kendi animasyonu kullanılıyor.");
  // Bilerek gönderilen JPEG 422 ile döner; tarayıcı bunu konsola yazar. Başka hata olmamalı.
  expect(errors).toEqual(["Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)"]);
});
