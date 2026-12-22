// Cevaplara yorum: ziyaretçi soru sayfasından yorum yazar (fotoğrafıyla), takip bağlantısıyla izler ve "Sorularım"da
// görür; hoca panelde onaylar, yazıyla ve bir ses kaydıyla cevap verir; başka bir ziyaretçi yoruma cevap yazar.
// Masaüstünde ve telefonda.
import { expect, type Page, test } from "@playwright/test";
import {
  AUDIO_M4A,
  addButton,
  chooseFile,
  inspectMedia,
  mediaField,
  mediaFieldReady,
  openNewQuestion,
} from "./media-support.ts";
import { expectNoHorizontalOverflow, PHOTO, signInAdmin, waitForFormDelay, watchErrors } from "./support.ts";

/** Soru sayfasından yorum formunu açar, doldurur ve gönderir; takip bağlantısını döner. */
async function writeComment(page: Page, link: RegExp, text: string, nickname: string, photo: boolean) {
  await page.getByRole("link", { name: link }).first().click();
  await expect(page).toHaveURL(/\/sorular\/\d+\/yorum/);
  const openedAt = Date.now();
  await expectNoHorizontalOverflow(page);
  await page.locator('textarea[name="yorum"]').fill(text);
  if (photo) {
    await page.locator("#alan-fotograf").setInputFiles(PHOTO);
    await expect(page.locator("[data-previews] img")).toHaveCount(1);
  }
  await page.getByRole("textbox", { name: /^Takma ad/ }).fill(nickname);
  await page.locator('input[name="onay"]').check();
  await waitForFormDelay(openedAt);
  await page.locator('form[data-ask-form] button[type="submit"]').click();
  await expect(page.getByText("Takip bağlantın")).toBeVisible();
  const url = (await page.locator("#takip-baglantisi").textContent())?.trim() ?? "";
  expect(url).toMatch(/\/yorum-takip#[A-Za-z0-9_-]{43}$/);
  return url;
}

/** Paneldeki yorum listesinden yorumu açar ve cevabıyla (istenirse bir ses kaydıyla) birlikte yayınlar. */
async function publishComment(
  page: Page,
  text: string,
  reply: string,
  noun: "Yorum" | "Cevap",
  options: { audio?: boolean } = {},
) {
  await page.goto(`/yonetim/yorumlar?durum=pending&ara=${encodeURIComponent(text.slice(0, 40))}`);
  await page.locator("main a", { hasText: text.slice(0, 40) }).click();
  await expect(page).toHaveURL(/\/yonetim\/yorumlar\/\d+$/);
  await expect(page.locator(".question-original__text")).toHaveText(text);
  await expectNoHorizontalOverflow(page);
  if (reply) await page.locator("#alan-reply_md").fill(reply);
  if (options.audio) {
    // Dosya, ekrandaki yorumun cevabına eklenir; yüklenince düğme pasifleşir (bir yoruma bir dosya).
    await mediaFieldReady(page);
    await chooseFile(page, "Ses kaydı", AUDIO_M4A);
    await expect(mediaField(page).locator("[data-media-done]")).toHaveText("Ses kaydı yüklendi.", { timeout: 60_000 });
    await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");
    // Yazılan cevap, yükleme sırasında formda kalır.
    await expect(page.locator("#alan-reply_md")).toHaveValue(reply);
  }
  await page.getByRole("button", { name: "Yayınla", exact: true }).click();
  await expect(page.locator(".flash")).toContainText(`${noun} yayınlandı.`);
}

test("ziyaretçi yorum yazar, hoca onaylayıp cevap verir; yoruma cevap yazılır, Sorularım'da listelenir", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, paragrafın yardımcı düşüncesi nasıl bulunur? (${project} yorum)`;
  const comment = `Anlatım çok açıktı, ama örnek bir soru daha görmek isterim (${project}).`;
  const reply = `Ben de aynı yerde zorlanıyordum, teşekkürler (${project}).`;
  const errors = watchErrors(page);

  // Hoca soruyu cevaplayıp yayınlar.
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  await page.locator("#alan-answer_md").fill("Yardımcı düşünceler ana düşünceyi açıklar ve destekler.");
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("soru sitede yayınlandı");
  const questionUrl = (await page.getByRole("link", { name: "Sayfayı aç" }).getAttribute("href")) ?? "";
  expect(questionUrl).toMatch(/^\/sorular\/\d+-/);

  // Ziyaretçi: henüz yorum yok; yorum yazar.
  const visitorContext = await browser.newContext();
  const visitor = await visitorContext.newPage();
  const visitorErrors = watchErrors(visitor);
  await visitor.goto(questionUrl);
  const section = visitor.locator("#yorumlar");
  await expect(section.getByRole("heading", { level: 2 })).toHaveText("Yorumlar");
  await expect(section.locator(".comments__empty")).toHaveText("Henüz yorum yok.");
  await expectNoHorizontalOverflow(visitor);
  const tracking = await writeComment(visitor, /^Yorum yaz$/, comment, "Deniz", true);
  await visitor.getByRole("link", { name: "Takip sayfasını aç" }).click();
  await expect(visitor.locator(".track-status .status")).toHaveText("Onay bekliyor");
  await expect(visitor.locator(".comment--own > .comment__body > .comment__text")).toHaveText(comment);
  await expect(visitor.locator(".comment--own .comment__image img")).toBeVisible();
  await expect(visitor).toHaveURL(/\/yorum-takip$/);
  await expectNoHorizontalOverflow(visitor);
  // Durum kutusu ile yorum yazılan sorunun kutusu arasında boşluk var (iki kutu yapışmaz).
  const [notice, target] = await Promise.all([
    visitor.locator("main .notice").first().boundingBox(),
    visitor.locator("main .comment-target").boundingBox(),
  ]);
  expect((target?.y ?? 0) - ((notice?.y ?? 0) + (notice?.height ?? 0))).toBeGreaterThanOrEqual(24);

  // Sorularım: yorum bu cihazda listelenir.
  await visitor.goto("/sorularim");
  const mine = visitor.locator("[data-my-comments-section]");
  await expect(mine).toBeVisible();
  await expect(mine.getByRole("heading", { level: 2 })).toHaveText("Yorumlarım");
  const item = mine.locator("li", { hasText: comment.slice(0, 40) });
  await expect(item.locator(".my-questions__meta")).toContainText("Onay bekliyor");
  await expect(item.getByRole("link", { name: "Durumu gör" })).toHaveAttribute(
    "href",
    `/yorum-takip#${tracking.split("#")[1]}`,
  );
  await expectNoHorizontalOverflow(visitor);

  // Hoca yorumu cevabıyla yayınlar.
  await publishComment(page, comment, "Rica ederim. Yarın **yeni bir örnek** ekleyeceğim.", "Yorum", { audio: true });
  // Panelde dosya yorumun cevabına bağlı görünür.
  await expect(mediaField(page).getByRole("button", { name: "Ses kaydını sil" })).toBeVisible();

  // Sitede: yorum, fotoğrafı ve hocanın cevabı; sayı başlıkta.
  await visitor.goto(questionUrl);
  await expect(section.locator(".comments__count")).toHaveText("(1)");
  const item1 = section.locator(".comments__list > .comment").first();
  const body1 = item1.locator(":scope > .comment__body");
  await expect(body1.locator(":scope > .comment__who strong")).toHaveText("Deniz");
  await expect(body1.locator(":scope > .comment__text")).toHaveText(comment);
  await expect(body1.locator(".comment__image img")).toBeVisible();
  // Hocanın cevabında adı ve metni ayrı durur.
  await expect(body1.locator(".comment-reply .comment__who strong")).toHaveText("Kadir Başar");
  await expect(item1.locator(".comment-reply")).toContainText("Rica ederim. Yarın yeni bir örnek ekleyeceğim.");
  await expect(item1.locator(".comment-reply strong", { hasText: "yeni bir örnek" })).toBeVisible();
  // Ses kaydı cevabın altında, herkese açık adresten çalınır.
  const audio = body1.locator(".comment-reply audio.qa-audio__file");
  await expect(audio).toHaveAttribute("src", /^\/ses\/\d+$/);
  const played = await inspectMedia(audio);
  expect(played.status).toBe(200);
  expect(played.type).toBe("audio/mp4");
  expect(played.duration).toBeGreaterThan(0);
  await expectNoHorizontalOverflow(visitor);

  // Sorularım: durum ve hocanın cevabı; "Cevabı gör" takip sayfasını açar.
  await visitor.goto("/sorularim");
  await expect(item.locator(".my-questions__meta")).toContainText("Yayında · Hocanın cevabı var");
  await item.getByRole("link", { name: "Cevabı gör" }).click();
  await expect(visitor.locator(".track-status .status")).toHaveText("Yayında");
  await expect(visitor.locator(".comment--own .comment-reply")).toContainText("Rica ederim.");

  // Başka bir ziyaretçi yoruma cevap yazar.
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  const otherErrors = watchErrors(other);
  await other.goto(questionUrl);
  // Bağlantının adı ekran okuyucu için kimin yorumuna cevap yazıldığını da söyler.
  await writeComment(other, /^Cevap yaz \(Deniz adlı kişinin yorumuna\)$/, reply, "Ece", false);
  await expect(other.locator("h1")).toHaveText(/Cevabın bana ulaştı/i);
  await publishComment(page, reply, "", "Cevap");

  // Cevap yorumun altında; cevapta "Cevap yaz" yok.
  await visitor.goto(questionUrl);
  await expect(section.locator(".comments__count")).toHaveText("(2)");
  const nested = item1.locator(".comment__replies > .comment");
  await expect(nested).toHaveCount(1);
  await expect(nested.locator(":scope > .comment__body > .comment__text")).toHaveText(reply);
  await expect(nested.locator(".comment__actions")).toHaveCount(0);
  await expectNoHorizontalOverflow(visitor);
  // Cevap, yorumun içinde ve ondan içeride başlar.
  const [outer, inner] = await Promise.all([body1.boundingBox(), nested.boundingBox()]);
  expect(inner?.x ?? 0).toBeGreaterThan((outer?.x ?? 0) + 10);

  expect(errors).toEqual([]);
  expect(visitorErrors).toEqual([]);
  expect(otherErrors).toEqual([]);
  await visitorContext.close();
  await otherContext.close();
});
