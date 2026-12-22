// Logonun solundaki animasyon: yerleşim (telefonda ve tablette solda animasyon, ortada logo, sağda menü düğmesi;
// masaüstünde logoyla ve menüyle çakışmaz, rahat sığmadığı genişlikte gizlenir), oynatma (sayfa açılınca birkaç tur
// oynayıp son karede durur, üstüne gelince ya da dokununca yeniden oynar), "hareketi azalt" ve panelden dosya
// değiştirme (Ayarlar → Görünüm).
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ASSETS } from "../../src/generated/assets.ts";
import { JPEG_24x16, WEBP_ANIM_24x16 } from "../fixtures/images.ts";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

/** Üst bölümün hâli: imza ya da yazı logosu; menüde altı ya da yedi bağlantı (Ders Notları da açıkken). */
interface Header {
  signature: boolean;
  crowded: boolean;
}

/**
 * Animasyonun görünmesi gereken genişlikler (src/styles/site.css): telefonda ve tablette her zaman, masaüstünde
 * menüyle arasında yer kaldığında. İmza logosu yazıdan, yedi bağlantılı menü altı bağlantılıdan geniştir.
 */
const visibleAt = (width: number, header: Header) =>
  width <= 960 || width >= (header.signature ? 1250 : 1200) + (header.crowded ? 10 : 0);
/** Kutunun boyu: telefonda clamp(44px, 16vw - 8px, 56px), masaüstünde 88 piksel. */
const sizeAt = (width: number) => (width <= 960 ? Math.min(56, Math.max(44, 0.16 * width - 8)) : 88);

const WIDTHS = [
  320, 344, 359, 360, 375, 390, 412, 430, 600, 768, 960, 961, 1024, 1100, 1120, 1121, 1180, 1199, 1200, 1249, 1250,
  1280, 1366, 1440, 1920,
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

type Measured = Awaited<ReturnType<typeof measure>>;
type Box = NonNullable<Measured["logo"]>;

/**
 * Telefonda ve tablette (960 piksel ve altı) üst bölüm üç sütundur: logo tam ortada, menü düğmesi sağ kenarda,
 * animasyon (varsa) sol kenarda. Logoyla yanındakiler arasında en az 8 piksel kalır.
 */
function expectCentered(logo: Box, header: Box, button: Box, mascot: Box | null, at: string): void {
  const middle = (box: Box) => box.left + box.width / 2;
  expect(Math.abs(middle(logo) - middle(header)), at).toBeLessThanOrEqual(1);
  expect(Math.abs(button.right - header.right), at).toBeLessThanOrEqual(0.5);
  expect(button.left - logo.right, at).toBeGreaterThanOrEqual(7.5);
  if (mascot) {
    expect(Math.abs(mascot.left - header.left), at).toBeLessThanOrEqual(0.5);
    expect(logo.left - mascot.right, at).toBeGreaterThanOrEqual(7.5);
  }
}

/**
 * Bütün genişliklerde üst bölüm. Telefonda ve tablette logo ortada, animasyon solda, menü düğmesi sağda; logo yalnız
 * en dar telefonlarda küçülür. Masaüstünde animasyon yalnız rahat sığdığı yerde, logonun solunda durur.
 */
async function checkWidths(page: Page, header: Header): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".site-nav__link")).toHaveCount(header.crowded ? 7 : 6);
  await expect(page.locator(".site-header .logo__signature")).toHaveCount(header.signature ? 1 : 0);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const at = `${width}px, ${header.signature ? "imza" : "yazı"}, ${header.crowded ? 7 : 6} bağlantı`;
    const m = await measure(page);
    if (!m.logo || !m.neighbour || !m.header) throw new Error(`Üst bölüm ölçülemedi (${at}).`);
    expect(Boolean(m.mascot), at).toBe(visibleAt(width, header));
    const gap = m.neighbour.left - (m.logo.left + m.logo.width);
    if (width <= 960) {
      expectCentered(m.logo, m.header, m.neighbour, m.mascot, at);
      // Logo 360 piksel ve üstünde tam boyundadır (yazı logosunda yay 184, imzada en az 180 piksel).
      if (width >= 360) expect(m.logo.width, at).toBeGreaterThanOrEqual(180);
    } else {
      expect(gap, at).toBeGreaterThanOrEqual(24);
    }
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

test("telefonda ve tablette logo ortada, animasyon solda, menü sağda; masaüstünde animasyon logonun solunda, rahat sığmadığı yerde gizlenir", async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, "Genişlikler masaüstü tarayıcısında denenir; telefon görünümü aşağıdaki testte.");
  const errors = watchErrors(page);
  // Örnek veride Kendini Dene ve Ders notları ikisi de açık: menüde yedi bağlantı.
  await checkWidths(page, { signature: true, crowded: true });

  const panel = await page.context().newPage();
  await signInAdmin(panel, testInfo);
  const appearanceBox = async (label: string, on: boolean) => {
    await panel.goto("/yonetim/ayarlar");
    const box = panel.locator("#form-gorunum").getByLabel(label, { exact: false });
    await (on ? box.check() : box.uncheck());
    await panel.locator("#form-gorunum").getByRole("button", { name: "Kaydet" }).click();
    await expect(panel.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  };
  // Ders notlarının kategorileri gizlenince menüde altı bağlantı kalır (henüz not yokken canlıdaki gibi).
  const noteCategories = async (visible: boolean) => {
    for (const name of ["Sözcükte anlam", "Paragraf", "Yazım kuralları"]) {
      await panel.goto("/yonetim/icerik/ders-notlari-kategoriler");
      await panel.getByRole("link", { name, exact: true }).click();
      const box = panel.getByLabel("Sitede göster");
      await (visible ? box.check() : box.uncheck());
      await panel.getByRole("button", { name: "Kaydet" }).click();
      await expect(panel.locator(".flash")).toContainText("Değişiklikler kaydedildi.");
    }
  };
  await noteCategories(false);
  try {
    await checkWidths(page, { signature: true, crowded: false });
  } finally {
    await noteCategories(true);
  }

  // Canlıdaki gibi yazı logosu: panelden imza kapatılır, altı ve yedi bağlantıyla ölçülür, sonra imzaya dönülür.
  await appearanceBox("Logo olarak imzamı göster", false);
  try {
    await checkWidths(page, { signature: false, crowded: true });
    await noteCategories(false);
    try {
      await checkWidths(page, { signature: false, crowded: false });
    } finally {
      await noteCategories(true);
    }

    // Animasyon kapalıyken de logo telefonda ve tablette ortada durur.
    await appearanceBox("Logonun solunda animasyonu göster", false);
    try {
      await page.goto("/");
      await expect(page.locator(".site-header .mascot")).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 412, 768]) {
        await page.setViewportSize({ width, height: 800 });
        const m = await measure(page);
        if (!m.logo || !m.neighbour || !m.header) throw new Error(`Üst bölüm ölçülemedi (${width}px).`);
        expectCentered(m.logo, m.header, m.neighbour, null, `${width}px, animasyon kapalı`);
        await expectNoHorizontalOverflow(page);
      }
    } finally {
      await appearanceBox("Logonun solunda animasyonu göster", true);
    }
  } finally {
    await appearanceBox("Logo olarak imzamı göster", true);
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
  // Formda bir de paylaşım görselinin dosya alanı var: animasyonunki etiketinden bulunur.
  const preview = form
    .locator(".image-field")
    .filter({ has: page.getByLabel("Yeni animasyon seç") })
    .locator(".image-field__preview");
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
  await expect(preview).toHaveAttribute("src", /^blob:/);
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
  await expect(preview).toHaveAttribute("alt", "Yüklediğiniz animasyon");
  await form.getByLabel("Sitenin kendi animasyonuna dön").check();
  await form.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await site.goto("/");
  await expect(image).toHaveAttribute("src", ASSETS.mascot.src);
  await expect(form).toContainText("Şu an sitenin kendi animasyonu kullanılıyor.");
  // Bilerek gönderilen JPEG 422 ile döner; tarayıcı bunu konsola yazar. Başka hata olmamalı.
  expect(errors).toEqual(["Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)"]);
});
