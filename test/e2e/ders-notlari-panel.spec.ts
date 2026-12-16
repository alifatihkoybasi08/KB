// Panelde ders notu düzenleyicisi (src/client/note-editor.ts): Word'den yapıştırma, araç çubuğu, "Resim ekle" ve
// kaydedilen notun defterde görünüşü.
//
// Yapıştırılan pano gerçekçi bir Word panosudur (test/fixtures/word-paste.ts): HTML'deki resmin adresi bilgisayardaki
// geçici bir dosyadır (file:///), resmin kendisi panonun RTF kopyasındadır. Her proje kendi notunu yazar (adları ayrı).
import { expect, type Page, test } from "@playwright/test";
import { PNG_24x16 } from "../fixtures/images.ts";
import { WORD_EXPECTED_HTML, WORD_HTML, WORD_RTF, WORD_TEXT } from "../fixtures/word-paste.ts";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

const NEW_NOTE = "/yonetim/icerik/ders-notlari/yeni";
const KEY_RE = /data-gorsel="(ders-notlari\/[0-9a-f]{20}\.(?:png|jpg|webp))"/g;

/** Notun metin alanındaki HTML (düzenleyici her değişiklikten kısa süre sonra yazar; form bunu gönderir). */
function bodyValue(page: Page): Promise<string> {
  return page.locator("textarea[data-note-editor]").inputValue();
}

/** Resim anahtarları rastgeledir: yerlerine ANAHTAR yazılır. */
function withoutKeys(html: string): string {
  return html.replace(KEY_RE, 'data-gorsel="ANAHTAR"');
}

function imageKeys(html: string): string[] {
  return [...html.matchAll(KEY_RE)].map((match) => match[1] ?? "");
}

async function pasteFromWord(page: Page): Promise<void> {
  await page.locator(".note-editor__content").click();
  await page.evaluate(
    ({ html, rtf, text }) => {
      const data = new DataTransfer();
      data.setData("text/html", html);
      data.setData("text/rtf", rtf);
      data.setData("text/plain", text);
      const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      document.querySelector(".note-editor__content")?.dispatchEvent(event);
    },
    { html: WORD_HTML, rtf: WORD_RTF, text: WORD_TEXT },
  );
}

test("Word'den yapıştırılan not biçimleri ve resmiyle kaydedilir; defterde görünür", async ({
  page,
  isMobile,
}, testInfo) => {
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await page.goto(NEW_NOTE);
  await expect(page.locator(".note-editor__content")).toBeVisible();
  await page.getByLabel("Kategori").selectOption({ label: "Paragraf" });
  await page.getByLabel("Notun adı").fill(`Word denemesi ${testInfo.project.name}`);

  await pasteFromWord(page);
  // Resim RTF kopyasından alınıp yüklenir; bitince metinde anahtarıyla yer alır. Başlıklar, renkler, fosforlu kalem,
  // listeler, ortalanmış ve alıntı paragraflar, tablo ve resim korunur; gizli yazı ve sayfa sonu atılır.
  const status = page.locator(".note-editor__status");
  await expect(status).toContainText("1 resim");
  await expect(status).not.toContainText("yükleniyor");
  await expect.poll(async () => withoutKeys(await bodyValue(page))).toBe(WORD_EXPECTED_HTML);
  await expect(page.locator(".note-editor__message")).toBeHidden();
  await expect(page.locator(".note-editor__content h2")).toHaveText("Paragrafın Yapısı");
  await expect(page.locator(".note-editor__content table th")).toHaveCount(2);
  await expectNoHorizontalOverflow(page);
  if (isMobile) {
    // Telefonda araç çubuğu tek satırdır ve kendi içinde yana kayar.
    const toolbar = await page.locator(".note-editor__toolbar").evaluate((element) => ({
      scroll: element.scrollWidth,
      width: element.clientWidth,
      height: element.clientHeight,
    }));
    expect(toolbar.scroll).toBeGreaterThan(toolbar.width);
    expect(toolbar.height).toBeLessThan(60);
  }
  const [key = ""] = imageKeys(await bodyValue(page));

  await page.getByRole("button", { name: "Not ekle" }).click();
  await expect(page).toHaveURL(/\/yonetim\/icerik\/ders-notlari\/\d+$/);
  await expect(page.getByText("Not eklendi.")).toBeVisible();
  // Yeniden açılan not, düzenleyicide aynı metinle görünür.
  await expect.poll(async () => bodyValue(page)).toBe(WORD_EXPECTED_HTML.replace("ANAHTAR", key));

  const href = (await page.getByRole("link", { name: /^Sitede gör/ }).getAttribute("href")) ?? "";
  expect(href).toBe(`/ders-notlari/word-denemesi-${testInfo.project.name}`);
  await page.goto(href);
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(page.locator(".notebook__title").first()).toHaveText(`Word denemesi ${testInfo.project.name}`);
  const text = page.locator("[data-notebook-source] .notebook__text");
  await expect(text.locator("h2")).toHaveText("Paragrafın Yapısı");
  await expect(text.locator("mark")).toHaveText("Bu cümleyi bulun.");
  await expect(text.locator(`img[src="/medya/${key}"]`)).toHaveCount(1);
  const served = await page.request.get(`/medya/${key}`);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("araç çubuğu: başlık, kalın yazı, “Resim ekle” ve tablo; boş not kaydedilmez", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await page.goto(NEW_NOTE);
  const editor = page.locator(".note-editor__content");
  await expect(editor).toBeVisible();

  // Boş not gönderilirse sunucu "Bu alan zorunlu." der; düzenleyici yerinde kalır.
  await page.getByLabel("Kategori").selectOption({ label: "Paragraf" });
  await page.getByLabel("Notun adı").fill(`Araç çubuğu ${testInfo.project.name}`);
  await page.getByRole("button", { name: "Not ekle" }).click();
  await expect(page.locator(".field__error")).toHaveText("Bu alan zorunlu.");
  await expect(editor).toBeVisible();

  await editor.click();
  await page.getByLabel("Yazı türü").selectOption("2");
  await page.keyboard.type("Ana düşünce");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Paragrafın ");
  await page.getByRole("button", { name: /^Kalın/ }).click();
  await page.keyboard.type("en önemli");
  await page.getByRole("button", { name: /^Kalın/ }).click();
  await page.keyboard.type(" cümlesi.");
  await page.keyboard.press("Enter");

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Resim ekle" }).click();
  await (await chooser).setFiles({ name: "sema.png", mimeType: "image/png", buffer: Buffer.from(PNG_24x16, "base64") });
  await expect(page.locator(".note-editor__status")).toContainText("1 resim");
  await expect(page.locator(".note-editor__status")).not.toContainText("yükleniyor");

  await page.getByRole("button", { name: "Tablo ekle" }).click();
  await page.keyboard.type("Cümle");
  const context = page.locator(".note-editor__context");
  await context.getByRole("button", { name: "Satır ekle" }).click();
  await expect(editor.locator("table tr")).toHaveCount(4);

  await expect
    .poll(async () => {
      const html = await bodyValue(page);
      return [
        html.includes("<h2>Ana düşünce</h2>"),
        html.includes("<p>Paragrafın <strong>en önemli</strong> cümlesi.</p>"),
        imageKeys(html).length === 1 && html.includes('width="24" height="16"'),
        html.includes("<th><p>Cümle</p></th>"),
        (html.match(/<tr>/g) ?? []).length,
      ];
    })
    .toEqual([true, true, true, true, 4]);

  await page.getByRole("button", { name: "Not ekle" }).click();
  await expect(page).toHaveURL(/\/yonetim\/icerik\/ders-notlari\/\d+$/);
  await expect(page.getByText("Not eklendi.")).toBeVisible();
  // Bilerek boş gönderilen not 422 ile döner; tarayıcı bunu konsola yazar. Başka hata olmamalı.
  expect(errors).toEqual(["Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)"]);
});
