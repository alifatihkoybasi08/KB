// Kendini Dene: ana sayfa şeridi, soruların tek tek çözülmesi, sonuç ve istatistik, alıştırmanın sonu (sayılar, başarı
// yüzdesi, herkesin ortalaması, yanlışların doğruları), sonraki görselin önceden indirilmesi, kaldığı yerden devam,
// deneme sınavı (karışık sıra, soru numaraları, cevabı silme, onay penceresi, sonuç ve net, kaldığı yerden devam, süre
// dolması, sonucun belirlenen zamanda açılması ve sonuç bağlantısı), betik kapalıyken kullanım, panelden görselli soru
// ekleme ve masaüstünde altı bağlantılı menü (yedi bağlantılısı test/e2e/ders-notlari.spec.ts'te).
//
// Örnek veri (seed/kendini-dene.json): "Yazım yanlışları" (alıştırma, 6 soru; doğru cevap, açıklama ve istatistik
// görünür) ve "Yazım kuralları denemesi" (deneme sınavı, 4 soru, 5 dakika, 4 yanlış 1 doğruyu götürür; istatistik
// gösterilmez). Üçüncü kategori "Türkçe denemesi" (15 soru, ortak metinli) test/e2e/rehberlik.spec.ts'te denenir. İki
// proje aynı veritabanını kullanır: sayılar kesin değil, önceki ve sonraki değer karşılaştırılarak denetlenir.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, istanbulInput, signInAdmin, watchErrors } from "./support.ts";

const PRACTICE = "/kendini-dene/yazim-yanlislari";
const EXAM = "/kendini-dene/yazim-kurallari-denemesi";

function quiz(page: Page): Locator {
  return page.locator("[data-quiz]");
}

/** Betiğin gösterdiği soru. */
function current(page: Page): Locator {
  return page.locator(".quiz__item--current");
}

async function openQuiz(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(quiz(page)).toHaveClass(/\bquiz--ready\b/);
}

async function choose(page: Page, option: string): Promise<void> {
  const card = current(page);
  await card.locator("label.quiz-option", { hasText: option }).click();
  await card.getByRole("button", { name: "Cevapla" }).click();
  await expect(card.locator("[data-quiz-result]")).toBeVisible();
}

async function type(page: Page, text: string): Promise<void> {
  const card = current(page);
  await card.locator('input[name="cevap"]').fill(text);
  await card.getByRole("button", { name: "Cevapla" }).click();
  await expect(card.locator("[data-quiz-result]")).toBeVisible();
}

async function next(page: Page, label = "Sonraki soru"): Promise<void> {
  await current(page).getByRole("button", { name: label }).click();
}

/** Sonuçtaki sayılar, etiketleriyle: doğru, yanlış, boş (sınavda net de). */
async function scoreOf(summary: Locator): Promise<Record<string, string>> {
  const items = summary.locator(".quiz-score__item");
  // Bitirilmiş sınavın sayfası yeniden açılınca özet hemen görünür, puan sunucunun yanıtıyla gelir.
  await expect(items.first()).toBeVisible();
  const score: Record<string, string> = {};
  for (const item of await items.all()) {
    score[(await item.locator("dt").textContent()) ?? ""] = (await item.locator("dd").textContent()) ?? "";
  }
  return score;
}

/** Sonucun altındaki satırdaki toplam cevap sayısı. */
async function totalAnswers(page: Page): Promise<number> {
  const line = (await current(page).locator(".quiz-total").textContent()) ?? "";
  const match = /^Toplam cevap: ([\d.]+)/.exec(line.trim());
  if (!match?.[1]) throw new Error(`Toplam satırı okunamadı: ${line}`);
  return Number(match[1].replaceAll(".", ""));
}

test("ana sayfadaki şerit ve menü Kendini Dene'ye götürür; kategoriler sırayla listelenir", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  // Kendini Dene'de yayında soru varken vurgulu şerit Kendini Dene'yi tanıtır ("Soru sor" menüde ve üst çubukta).
  const band = page.locator('section[aria-labelledby="kendini-dene-bandi-baslik"]');
  await expect(band.locator("h2")).toHaveText("Yazım yanlışını bulabilir misin?");
  await expect(page.locator('section[aria-labelledby="soru-bandi-baslik"]')).toHaveCount(0);
  await band.getByRole("link", { name: "Kendini Dene" }).click();
  await expect(page).toHaveURL(/\/kendini-dene$/);
  await expect(page.locator("h1")).toHaveText("Kendini Dene");

  const categories = page.locator(".quiz-category");
  await expect(categories.nth(0).locator("h2")).toHaveText("Yazım yanlışları");
  await expect(categories.nth(0)).toContainText("6 soru");
  await expect(categories.nth(1).locator("h2")).toHaveText("Yazım kuralları denemesi");
  await expect(categories.nth(1).locator(".quiz-category__count")).toHaveText("4 soru · 5 dakika");
  await expect(categories.nth(0).getByRole("link", { name: "Başla" })).toHaveAttribute("href", PRACTICE);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("sorular tek tek çözülür: doğru şık, açıklama ve istatistik görünür; sonunda sonuç özeti gelir", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openQuiz(page, PRACTICE);
  const items = quiz(page).locator(".quiz__item");
  await expect(items).toHaveCount(6);
  // Bir anda tek soru görünür; sonuç özeti, sonuç alanı ve gezinme düğmeleri gizlidir.
  await expect(quiz(page).locator(".quiz__item:visible")).toHaveCount(1);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 6");
  await expect(quiz(page).locator("[data-quiz-summary]")).toBeHidden();
  await expect(current(page).locator("[data-quiz-result]")).toBeHidden();
  await expect(current(page).locator(".quiz-card__previous")).toHaveCount(0);
  // Sayfa baştan açılır: adrese soru eklenmez, tarayıcı soruya kaymaz; başlık ve açıklama görünür.
  await page.waitForLoadState("load");
  await expect(page).toHaveURL(new RegExp(`${PRACTICE}$`));
  await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(current(page).locator(".quiz-card__prompt")).toHaveText("Görseldeki ifadenin doğru yazımı hangisidir?");

  // Görselin boyutu sayfada yazılıdır: görsel yüklenirken sayfa kaymaz.
  const image = current(page).locator(".quiz-card__figure img");
  await expect(image).toHaveAttribute("alt", "Bir mağazanın camına bantlanmış kırmızı indirim afişi.");
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)))
    .toBeGreaterThan(0);
  const natural = await image.evaluate((img: HTMLImageElement) => `${img.naturalWidth}x${img.naturalHeight}`);
  expect(`${await image.getAttribute("width")}x${await image.getAttribute("height")}`).toBe(natural);

  // 1. soru: yanlış şık. Sonuç kartın içinde açılır, form kapanır; doğru şık, ziyaretçinin şıkkı, yüzdeler, toplam ve
  // açıklama görünür. Odak sonuca taşınır.
  await choose(page, "Herkeze %50 indirim");
  const first = current(page);
  await expect(first.locator("[data-quiz-form]")).toBeHidden();
  await expect(first.locator(".quiz-verdict")).toHaveText("Yanlış.");
  await expect(first.locator(".quiz-verdict")).toBeFocused();
  await expect(page).toHaveURL(/#soru-\d+$/);
  await expect(first.locator(".quiz-result--correct")).toContainText("Herkese %50 indirim");
  await expect(first.locator(".quiz-result--correct .quiz-result__tag")).toHaveText("Doğru cevap");
  await expect(first.locator(".quiz-result--mine")).toContainText("Herkeze %50 indirim");
  await expect(first.locator(".quiz-result--mine .quiz-result__tag")).toHaveText("Senin cevabın");
  const shares = await first.locator(".quiz-result__share").allTextContents();
  expect(shares).toHaveLength(4);
  for (const share of shares) expect(share).toMatch(/^%\d{1,3}$/);
  expect(shares.reduce((sum, share) => sum + Number(share.slice(1)), 0)).toBe(100);
  await expect(first.locator(".quiz-total")).toHaveText(/^Toplam cevap: [\d.]+$/);
  await expect(first.locator(".quiz-explanation h3")).toHaveText("Açıklama");
  await expect(first.locator(".quiz-explanation")).toContainText("Herkes sözcüğü s ile yazılır");

  // 2. soru: doğru şık (doğru cevap ziyaretçinin cevabıdır).
  await next(page);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 2 / 6");
  await expect(current(page).locator(".quiz-card__count")).toBeFocused();
  await choose(page, "Yanlış park edilen araçlar çekilir.");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");
  await expect(current(page).locator(".quiz-result--correct.quiz-result--mine")).toContainText(
    "Yanlış park edilen araçlar çekilir.",
  );

  // Önceki soruya dönülür: sonucu yerinde durur.
  await current(page).getByRole("button", { name: "Önceki soru" }).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 6");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Yanlış.");
  await next(page);
  await next(page);

  // 3. soru atlanır; 4. soru yazarak cevaplanır (yanlış).
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 3 / 6");
  await next(page);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 4 / 6");
  await type(page, "bir kaç");
  const fourth = current(page);
  await expect(fourth.locator(".quiz-verdict")).toHaveText("Yanlış.");
  await expect(fourth.locator(".quiz-text-result dt")).toHaveText(["Senin cevabın", "Doğru cevap"]);
  await expect(fourth.locator(".quiz-text-result dd")).toHaveText(["bir kaç", "birkaç"]);
  await expect(fourth.locator(".quiz-total")).toHaveText(/^Toplam cevap: [\d.]+ · Doğru cevap oranı: %\d{1,3}$/);

  // 5. soru atlanır; 6. soru yazarak cevaplanır (büyük harfle yazılsa da doğru).
  await next(page);
  await next(page);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 6 / 6");
  await type(page, "Hiçbir");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");

  // Sonuç özeti: 4 cevaptan 2'si doğru; cevaplanmayan sorular da listede.
  await next(page, "Sonucu gör");
  const summary = quiz(page).locator("[data-quiz-summary]");
  await expect(summary).toBeVisible();
  await expect(quiz(page).locator(".quiz__item:visible")).toHaveCount(0);
  await expect(page).toHaveURL(/#sonuc$/);
  await expect(summary.locator("#sonuc-baslik")).toBeFocused();
  expect(await scoreOf(summary)).toEqual({ Doğru: "2", Yanlış: "2", Boş: "2" });
  const marks = summary.locator("[data-quiz-marks] .quiz-mark");
  await expect(marks).toHaveCount(6);
  await expect(summary.locator(".quiz-mark--correct")).toHaveCount(2);
  await expect(summary.locator(".quiz-mark--wrong")).toHaveCount(2);
  await expect(summary.locator(".quiz-mark--none")).toHaveCount(2);
  // Ekran okuyucu numarayla birlikte durumu da okur (görünen yalnız numara ve simgedir).
  await expect(marks.nth(2)).toHaveAccessibleName(/^Soru 3 ?: Cevaplanmadı$/);

  // Başarı yüzdesi (altı sorudan ikisi) ve herkesin ortalaması; çubuklar sayılarla aynıdır.
  const mine = summary.locator("[data-quiz-success]");
  await expect(mine.locator("dt")).toHaveText("Senin başarın");
  await expect(mine.locator("[data-quiz-share]")).toHaveText("%33");
  await expect(mine.locator("progress")).toHaveJSProperty("value", 33);
  const everyone = summary.locator(".quiz-compare__row[data-quiz-average]");
  await expect(everyone.locator("dt")).toHaveText("Herkesin ortalaması");
  await expect(everyone.locator("[data-quiz-share]")).toHaveText(/^%\d{1,3}$/);
  const average = Number(((await everyone.locator("[data-quiz-share]").textContent()) ?? "").slice(1));
  await expect(everyone.locator("progress")).toHaveJSProperty("value", average);

  // Yanlışların doğruları: soru numarası, doğru cevap ve ziyaretçinin cevabı. Boş bırakılan sorunun doğrusu yazılmaz.
  const mistakes = summary.locator("[data-quiz-mistakes]");
  await expect(mistakes.locator("h2")).toHaveText("Yanlışlarının doğruları");
  await expect(mistakes.locator(".quiz-mistake")).toHaveCount(2);
  await expect(mistakes.locator(".quiz-mistake__correct")).toHaveText([
    "Doğru cevap: Herkese %50 indirim",
    "Doğru cevap: birkaç",
  ]);
  await expect(mistakes.locator(".quiz-mistake__mine")).toHaveText([
    "Senin cevabın: Herkeze %50 indirim",
    "Senin cevabın: bir kaç",
  ]);
  await expect(mistakes.locator(".quiz-mark").nth(1)).toHaveAccessibleName("Soru 4");
  await expectNoHorizontalOverflow(page);

  // Özetten atlanan soruya gidilip cevaplanır; özet yenilenir.
  await marks.nth(2).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 3 / 6");
  await expect(current(page).locator("[data-quiz-form]")).toBeVisible();
  await choose(page, "Orijinal yedek parça");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");
  await next(page);
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Yanlış.");
  await next(page);
  await next(page);
  await next(page, "Sonucu gör");
  expect(await scoreOf(summary)).toEqual({ Doğru: "3", Yanlış: "2", Boş: "1" });
  await expect(mine.locator("[data-quiz-share]")).toHaveText("%50");
  await expect(mistakes.locator(".quiz-mistake")).toHaveCount(2);

  // Yanlışlar listesindeki numara soruyu sonucuyla açar.
  await mistakes.locator(".quiz-mark").nth(1).click();
  await expect(summary).toBeHidden();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 4 / 6");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Yanlış.");
  await next(page);
  await next(page);
  await next(page, "Sonucu gör");

  // Baştan çöz: cevaplar bu tarayıcıdan silinir, ilk soru boş formla açılır.
  await summary.getByRole("button", { name: "Baştan çöz" }).click();
  await expect(summary).toBeHidden();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 6");
  await expect(current(page).locator("[data-quiz-form]")).toBeVisible();
  await expect(current(page).locator("[data-quiz-result]")).toBeHidden();
  await expect(current(page).locator('input[name="secim"]:checked')).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("kb-kendini-dene:yazim-yanlislari"))).toBeNull();
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("sonuç: ortalama ve yanlışların doğruları gelince sayfa kaymaz; alınamazsa söylenir, yeniden denenir", async ({
  page,
}) => {
  // En dar telefon: doğru, yanlış ve boş yan yana durur, yazılar taşmaz.
  await page.setViewportSize({ width: 320, height: 640 });
  let requests = 0;
  let answer = "fail";
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/kendini-dene/yazim-yanlislari/sonuc", async (route) => {
    requests += 1;
    if (answer === "fail") {
      await route.abort();
      return;
    }
    await held;
    await route.continue();
  });
  const toEnd = async (from: number) => {
    for (let index = from; index < 6; index += 1) await next(page);
    await next(page, "Sonucu gör");
  };
  await openQuiz(page, PRACTICE);
  await choose(page, "Herkeze %50 indirim");
  const summary = quiz(page).locator("[data-quiz-summary]");
  const everyone = summary.locator(".quiz-compare__row[data-quiz-average]");
  const mistakes = summary.locator("[data-quiz-mistakes]");
  const error = summary.locator("[data-quiz-summary-error]");

  // Bağlantı yok: sayılar ve başarı yüzdesi yine görünür, geri kalanın alınamadığı söylenir.
  await toEnd(1);
  await expect(error).toHaveText("Sonucun bir bölümü alınamadı. Lütfen biraz sonra sayfayı yenile.");
  expect(await scoreOf(summary)).toEqual({ Doğru: "0", Yanlış: "1", Boş: "5" });
  await expect(summary.locator("[data-quiz-success] [data-quiz-share]")).toHaveText("%0");
  await expect(everyone).toBeHidden();
  await expect(mistakes).toBeHidden();
  const tops = await summary
    .locator(".quiz-score__item")
    .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await expectNoHorizontalOverflow(page);
  expect(requests).toBe(1);

  // Özet yeniden açılınca yeniden istenir. Yanıt beklenirken ortalamanın yeri ayrılmıştır: gelince üstteki hiçbir şey
  // yer değiştirmez, yanlışların kutusu en alta eklenir.
  answer = "hold";
  await summary.locator("[data-quiz-marks] .quiz-mark").nth(0).click();
  await toEnd(1);
  await expect(everyone.locator("[data-quiz-share]")).toHaveText("…");
  await expect(error).toBeHidden();
  await expect(mistakes).toBeHidden();
  const layout = () =>
    summary
      .locator(".quiz-score, .quiz-compare__row, [data-quiz-marks], [data-quiz-restart]")
      .evaluateAll((parts) => parts.map((part) => Math.round(part.getBoundingClientRect().top)));
  const before = await layout();
  release();
  await expect(mistakes).toBeVisible();
  await expect(everyone.locator("[data-quiz-share]")).toHaveText(/^%\d{1,3}$/);
  expect(await layout()).toEqual(before);
  expect(requests).toBe(2);

  // Aynı cevaplarla özet yeniden açılınca bir daha istenmez; sayfa yenilenince sonuç yeniden gelir.
  await mistakes.locator(".quiz-mark").first().click();
  await toEnd(1);
  await expect(mistakes).toBeVisible();
  expect(requests).toBe(2);
  await page.reload();
  await expect(mistakes.locator(".quiz-mistake__correct")).toHaveText("Doğru cevap: Herkese %50 indirim");
  expect(requests).toBe(3);

  // Hiç cevap yokken yüzde de istek de yoktur.
  await summary.getByRole("button", { name: "Baştan çöz" }).click();
  await toEnd(1);
  expect(await scoreOf(summary)).toEqual({ Doğru: "0", Yanlış: "0", Boş: "6" });
  await expect(summary.locator("[data-quiz-compare]")).toBeHidden();
  await expect(mistakes).toBeHidden();
  expect(requests).toBe(3);
});

test("sonraki sorunun görseli, ekrandaki soru çözülürken iner", async ({ page }) => {
  await openQuiz(page, PRACTICE);
  const picture = (index: number) => quiz(page).locator(".quiz__item").nth(index).locator(".quiz-card__figure img");
  const width = (index: number) =>
    picture(index).evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0));
  await expect(picture(1)).toBeHidden();
  await expect.poll(() => width(1)).toBeGreaterThan(0);
  // Yalnız sıradaki görsel önceden iner; daha sonrakiler beklenir (telefonda gereksiz veri harcanmaz).
  await expect(picture(2)).toHaveAttribute("loading", "lazy");
  expect(await width(2)).toBe(0);
  await next(page);
  await expect(picture(1)).toBeVisible();
  await expect.poll(() => width(2)).toBeGreaterThan(0);
});

test("cevaplar tarayıcıda saklanır: kaldığı yerden devam edilir, aynı cihazın cevabı bir kez sayılır", async ({
  page,
  browser,
}) => {
  const errors = watchErrors(page);
  await openQuiz(page, PRACTICE);
  await choose(page, "Herkes'e %50 indirim");
  const total = await totalAnswers(page);
  await expect(current(page).locator(".quiz-note")).toHaveCount(0);

  // Sayfa yenilenince aynı soru sonucuyla açılır; cevap yeniden sayılmaz.
  await page.reload();
  await expect(quiz(page)).toHaveClass(/\bquiz--ready\b/);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 6");
  await expect(current(page).locator(".quiz-result--mine")).toContainText("Herkes'e %50 indirim");
  await expect(current(page).locator(".quiz-note")).toHaveText(
    "Bu soruyu daha önce cevaplamıştın; istatistiğe ilk cevabın sayıldı.",
  );
  expect(await totalAnswers(page)).toBe(total);

  // Kategoriler sayfasında yarıda bırakılan kategori "Devam et" olur ve ilk cevaplanmamış sorudan açılır.
  await page.goto("/kendini-dene");
  const practice = page.locator(".quiz-category", { hasText: "Yazım yanlışları" });
  await expect(practice.locator("[data-quiz-category-start]")).toHaveText("Devam et");
  await expect(
    page.locator(".quiz-category", { hasText: "Yazım kuralları denemesi" }).locator("[data-quiz-category-start]"),
  ).toHaveText("Başla");
  await practice.getByRole("link", { name: "Devam et" }).click();
  await expect(quiz(page)).toHaveClass(/\bquiz--ready\b/);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 2 / 6");

  // Başka bir cihazın cevabı sayılır.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await openQuiz(otherPage, PRACTICE);
  await choose(otherPage, "Herkes'e %50 indirim");
  expect(await totalAnswers(otherPage)).toBe(total + 1);
  await other.close();
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------
// Deneme sınavı

const EXAM_STORE = "kb-kendini-dene-sinav:yazim-kurallari-denemesi";

function exam(page: Page): Locator {
  return page.locator("[data-quiz-exam]");
}

async function openExam(page: Page): Promise<void> {
  await page.goto(EXAM);
  await expect(exam(page)).toHaveClass(/\bquiz-exam--ready\b/);
}

/** Sınavda gösterilen sorunun şıkkını seçer (cevap hemen kaydedilir; "Cevapla" düğmesi yoktur). */
async function pick(page: Page, option: string): Promise<void> {
  await current(page).locator("label.quiz-option", { hasText: option }).click();
  await expect(current(page).locator("label.quiz-option", { hasText: option }).locator("input")).toBeChecked();
}

/** Sınavın sonucundaki sayılar: doğru, yanlış, boş, net. */
function examScore(page: Page): Promise<Record<string, string>> {
  return scoreOf(exam(page).locator("[data-exam-summary]"));
}

test("deneme sınavı: sorular karışık sırayla tek tek gelir; cevaplar silinir, değişir, sınav onayla biter", async ({
  page,
}) => {
  const errors = watchErrors(page);
  // Karışık sıra her denemede rastgeledir; burada sabitlenir (Math.random hep 0: sayfadaki 2., 3., 4. ve 1. soru).
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await openExam(page);
  const start = exam(page).locator("[data-exam-start]");
  await expect(start.locator(".quiz-start__facts li")).toHaveText(["4 soru", "5 dakika"]);
  await expect(start.locator(".quiz-start__rule")).toHaveText("4 yanlış 1 doğruyu götürür.");
  await expect(start.locator(".quiz-start__text")).toContainText("Sorular karışık sırayla gelir.");
  await expect(exam(page).locator("[data-exam-form]")).toBeHidden();
  await expect(exam(page).locator("[data-exam-timer]")).toBeHidden();
  await expectNoHorizontalOverflow(page);

  await start.getByRole("link", { name: "Sınava başla" }).click();
  await expect(start).toBeHidden();
  await expect(exam(page)).toHaveClass(/\bquiz-exam--running\b/);
  await expect(exam(page).locator(".quiz__item:visible")).toHaveCount(1);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 4");
  await expect(current(page).locator(".quiz-card__count")).toBeFocused();
  await expect(current(page).locator(".quiz-card__prompt")).toHaveText(
    "Aşağıdaki sözcüklerden hangisinin yazımı doğrudur?",
  );
  // Kalan süre işler; soru numaraları ve "Sınavı bitir" her soruda görünür.
  const timer = exam(page).locator("[data-exam-timer]");
  await expect(timer).toBeVisible();
  await expect(timer.locator(".quiz-timer__label")).toHaveText("Kalan süre");
  await expect(timer.locator("[data-exam-clock]")).toHaveText(/^[45]:\d\d$/);
  await expect(timer).not.toHaveClass(/quiz-timer--low/);
  const marks = exam(page).locator("[data-exam-map] button");
  await expect(marks).toHaveCount(4);
  await expect(marks.nth(0)).toHaveAttribute("aria-current", "step");
  await expect(marks.nth(0)).toHaveAccessibleName(/^Soru 1 ?: Cevaplanmadı$/);
  await expect(exam(page).getByRole("button", { name: "Sınavı bitir" })).toBeVisible();
  const order = await page.evaluate(
    (key) => (JSON.parse(window.localStorage.getItem(key) ?? "{}") as { order?: string[] }).order ?? [],
    EXAM_STORE,
  );
  const ids = await exam(page)
    .locator("[data-quiz-question]")
    .evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.quizQuestion ?? ""));
  // Kartlar denemenin sırasına dizildi: sayfadaki sıra, saklanan sıradır.
  expect(ids).toEqual(order);
  expect([...order].sort()).toEqual([...ids].sort());

  // 1. soru: doğru şık. Cevap kaydedilir; soru numarası dolar, "Cevabı sil" görünür.
  await expect(current(page).getByRole("button", { name: "Cevabı sil" })).toBeHidden();
  await pick(page, "şoför");
  await expect(marks.nth(0)).toHaveClass(/quiz-exam__mark--answered/);
  await expect(marks.nth(0)).toHaveAccessibleName(/^Soru 1 ?: Cevaplandı$/);
  await expect(current(page).getByRole("button", { name: "Cevabı sil" })).toBeVisible();
  // Sonuç sınav bitmeden gösterilmez.
  await expect(current(page).locator("[data-quiz-result]")).toBeHidden();
  await expect(current(page).locator(".quiz-card__previous")).toHaveCount(0);

  // 2. soru: yanlış şık. Sayfa aşağı kaydırılmışken sonraki soruya geçilir: kalan süre şeridi ekranın üstüne yapışır;
  // yeni sorunun başlığı şeridin altında kalmaz.
  await page.evaluate(() => {
    const card = document.querySelector(".quiz__item--current");
    // Kartın başı ekranın üstünden 20 piksel aşağıda: yapışan şeridin altında.
    if (card) window.scrollTo(0, window.scrollY + card.getBoundingClientRect().top - 20);
  });
  await current(page).getByRole("button", { name: "Sonraki soru" }).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 2 / 4");
  await expect(current(page).locator(".quiz-card__count")).toBeFocused();
  const overlap = await page.evaluate(() => {
    const bar = document.querySelector("[data-exam-timer]")?.getBoundingClientRect();
    const heading = document.querySelector(".quiz__item--current .quiz-card__count")?.getBoundingClientRect();
    return bar && heading ? { barBottom: bar.bottom, headingTop: heading.top } : null;
  });
  expect(overlap?.headingTop ?? 0).toBeGreaterThan((overlap?.barBottom ?? Number.POSITIVE_INFINITY) + 12);
  await expect(marks.nth(1)).toHaveAttribute("aria-current", "step");
  await pick(page, "Sen de bizimle gel.");

  // 3. soru yazarak cevaplanır; Enter sıradaki soruya geçer (sınavı bitirmez).
  await current(page).getByRole("button", { name: "Sonraki soru" }).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 3 / 4");
  const input = current(page).locator("input[type=text]");
  await input.fill("herkes");
  await input.press("Enter");
  await expect(exam(page).locator("[data-exam-confirm]")).not.toHaveAttribute("open", "");
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 4 / 4");
  await expect(marks.nth(2)).toHaveClass(/quiz-exam__mark--answered/);

  // 4. soru: son soruda "Sonraki soru" yoktur; "Sınavı bitir" asıl düğmedir. Cevap verilip silinir.
  await expect(current(page).getByRole("button", { name: "Sonraki soru" })).toHaveCount(0);
  await expect(exam(page).getByRole("button", { name: "Sınavı bitir" })).not.toHaveClass(/button--outline/);
  await pick(page, "Bu konuyu yarın yeniden konuşalım.");
  await expect(marks.nth(3)).toHaveClass(/quiz-exam__mark--answered/);
  await current(page).getByRole("button", { name: "Cevabı sil" }).click();
  await expect(current(page).locator("input:checked")).toHaveCount(0);
  await expect(marks.nth(3)).not.toHaveClass(/quiz-exam__mark--answered/);
  await expect(current(page).getByRole("button", { name: "Cevabı sil" })).toBeHidden();
  await expect(current(page).locator(".quiz-card__count")).toBeFocused();

  // Soru numarasıyla 2. soruya dönülür: cevabı yerinde durur. Sayfa yenilense de sınav kaldığı yerden sürer.
  await marks.nth(1).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 2 / 4");
  await expect(
    current(page).locator("label.quiz-option", { hasText: "Sen de bizimle gel." }).locator("input"),
  ).toBeChecked();
  await expect(exam(page).getByRole("button", { name: "Sınavı bitir" })).toHaveClass(/button--outline/);
  await page.reload();
  await expect(exam(page)).toHaveClass(/\bquiz-exam--running\b/);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 2 / 4");
  await expect(
    current(page).locator("label.quiz-option", { hasText: "Sen de bizimle gel." }).locator("input"),
  ).toBeChecked();
  await expect(marks.nth(0)).toHaveClass(/quiz-exam__mark--answered/);
  await expect(marks.nth(3)).not.toHaveClass(/quiz-exam__mark--answered/);
  await expect(timer).toBeVisible();

  // Sınavı bitir: pencere boş soru sayısını söyler; "Sınava dön" sınava döndürür.
  const dialog = exam(page).locator("[data-exam-confirm]");
  await exam(page).getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toHaveText("Sınavı bitirmek istiyor musun?");
  await expect(dialog.locator("[data-exam-blank]")).toHaveText("Boş bıraktığın soru: 1");
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole("button", { name: "Sınava dön" }).click();
  await expect(dialog).toBeHidden();
  await expect(exam(page).getByRole("button", { name: "Sınavı bitir" })).toBeFocused();
  await expect(exam(page)).toHaveClass(/\bquiz-exam--running\b/);

  await exam(page).getByRole("button", { name: "Sınavı bitir" }).click();
  await dialog.getByRole("button", { name: "Sınavı bitir" }).click();
  const summary = exam(page).locator("[data-exam-summary]");
  await expect(summary).toBeVisible();
  await expect(summary.locator("h2")).toBeFocused();
  await expect(page).toHaveURL(/#sonuc$/);
  await expect(summary.locator("[data-exam-timeup]")).toBeHidden();
  expect(await examScore(page)).toEqual({ Doğru: "2", Yanlış: "1", Boş: "1", Net: "1,75" });
  // Soru numaraları sınavdaki sırayla: doğru, yanlış, doğru, boş.
  const results = summary.locator(".quiz-mark");
  await expect(results).toHaveCount(4);
  for (const [index, state] of ["correct", "wrong", "correct", "none"].entries()) {
    await expect(results.nth(index)).toHaveClass(new RegExp(`quiz-mark--${state}`));
  }
  await expect(results.nth(3)).toHaveAccessibleName(/^Soru 4 ?: Cevaplanmadı$/);

  // Sorular sonuçlarıyla alt alta: doğru cevap ve açıklama görünür; istatistik ve "daha önce cevaplamıştın" notu yok.
  await expect(exam(page).locator("[data-exam-review]")).toHaveText("Cevapların");
  const cards = exam(page).locator(".quiz__item");
  await expect(cards.filter({ visible: true })).toHaveCount(4);
  await expect(timer).toBeHidden();
  await expect(exam(page).locator(".quiz-card__fieldset:visible, .quiz-card__field:visible")).toHaveCount(0);
  await expect(exam(page).locator("[data-exam-map]")).toBeHidden();
  const second = cards.nth(1);
  await expect(second.locator(".quiz-card__count")).toHaveText("Soru 2 / 4");
  await expect(second.locator(".quiz-verdict")).toHaveText("Yanlış.");
  await expect(second.locator(".quiz-result--correct")).toContainText("O'da bizimle gelecek.");
  await expect(second.locator(".quiz-result--mine")).toContainText("Sen de bizimle gel.");
  await expect(second.locator(".quiz-explanation")).toContainText("Bağlaç olan de her zaman ayrı yazılır");
  await expect(cards.nth(2).locator(".quiz-text-result dd")).toHaveText(["herkes", "herkes"]);
  await expect(cards.nth(3).locator(".quiz-verdict")).toHaveText("Cevaplanmadı");
  await expect(cards.nth(3).locator(".quiz-result--correct")).toContainText("Herkez sınav sonucunu merak ediyordu.");
  await expect(exam(page).locator(".quiz-result__share")).toHaveCount(0);
  await expect(exam(page).locator(".quiz-total")).toHaveCount(0);
  await expect(exam(page).locator(".quiz-note")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // Bitirilen sınavın sayfası sonucuyla açılır; kategoriler sayfasında düğmesi "Sonucu gör" olur.
  await page.reload();
  await expect(summary).toBeVisible();
  await expect.poll(() => examScore(page)).toEqual({ Doğru: "2", Yanlış: "1", Boş: "1", Net: "1,75" });
  // Adreste sonuç yoksa eklenmez: sayfa baştan açılır, başlık görünür.
  await page.goto(EXAM);
  await expect(summary).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${EXAM}$`));
  await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
  await page.goto("/kendini-dene");
  const card = page.locator(".quiz-category", { hasText: "Yazım kuralları denemesi" });
  await card.getByRole("link", { name: "Sonucu gör" }).click();
  await expect(page).toHaveURL(/\/kendini-dene\/yazim-kurallari-denemesi#sonuc$/);
  await expect(summary).toBeVisible();

  // Baştan çöz: sınavın kaydı silinir, giriş yeniden görünür.
  await summary.getByRole("button", { name: "Baştan çöz" }).click();
  await expect(exam(page).locator("[data-exam-start]")).toBeVisible();
  await expect(summary).toBeHidden();
  await expect(exam(page).locator("[data-exam-form]")).toBeHidden();
  expect(await page.evaluate((key) => window.localStorage.getItem(key), EXAM_STORE)).toBeNull();
  await expect(exam(page).getByRole("link", { name: "Sınava başla" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("deneme sınavında süre dolunca cevaplar kilitlenir ve kendiliğinden gönderilir", async ({ page }) => {
  const errors = watchErrors(page);
  // Saat sahtedir (süre beklemeden ilerletilir); sıra sabitlenir (ilk soru sayfadaki 2. soru).
  await page.clock.install();
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await openExam(page);
  await exam(page).getByRole("link", { name: "Sınava başla" }).click();
  await pick(page, "şoför");
  const timer = exam(page).locator("[data-exam-timer]");
  await page.clock.fastForward("04:30");
  await expect(timer.locator("[data-exam-clock]")).toHaveText("0:30");
  // Son dakikada sayaç uyarı rengine döner.
  await expect(timer).toHaveClass(/quiz-timer--low/);
  await page.clock.fastForward("00:31");
  const summary = exam(page).locator("[data-exam-summary]");
  await expect(summary).toBeVisible();
  await expect(summary.locator("[data-exam-timeup]")).toHaveText("Süre doldu; cevapların gönderildi.");
  expect(await examScore(page)).toEqual({ Doğru: "1", Yanlış: "0", Boş: "3", Net: "1" });
  await expect(timer).toBeHidden();
  // Sayfa yenilense de sonuç (ve sürenin dolduğu) görünür.
  await page.reload();
  await expect(summary).toBeVisible();
  await expect(summary.locator("[data-exam-timeup]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("deneme sınavında sonuç belirlenen zamanda açılır; sonuç bağlantısı başka tarayıcıda da açılır", async ({
  page,
  browser,
}, testInfo) => {
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const name = `Zamanlı deneme ${project}`;
  const slug = `zamanli-deneme-${project}`;

  // Öğretmen: sonucu iki gün sonra açılacak bir deneme sınavı ve bir soru.
  await page.goto("/yonetim/icerik/kendini-dene-kategoriler/yeni");
  await page.locator('input[name="name"]').fill(name);
  await expect(page.locator('input[name="slug"]')).toHaveValue(slug);
  await page.locator('select[name="mode"]').selectOption("exam");
  await page.locator('input[name="results_at"]').fill(istanbulInput(2 * 24 * 60 * 60 * 1000));
  await page.locator('input[name="sort_order"]').fill("98");
  await page.getByRole("button", { name: "Kategori ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Kategori eklendi.");
  const categoryPage = page.url();
  await page.goto("/yonetim/icerik/kendini-dene/yeni");
  await page.locator('select[name="category_id"]').selectOption({ label: name });
  await page.locator('textarea[name="prompt"]').fill("Hangisinin yazımı doğrudur?");
  await page.locator('input[name="option_a"]').fill("herkes");
  await page.locator('input[name="option_b"]').fill("herkez");
  await page.locator('select[name="correct"]').selectOption("A");
  await page.locator('textarea[name="explanation_md"]').fill("Doğru yazım **herkes**tir.");
  // Deneme sınavının sorusu gizli kategorisi olmadan yayınlanmaz (test/e2e/rehberlik.spec.ts).
  await page.locator('select[name="guidance_topic_id"]').selectOption({ label: "Yazımı karıştırılan sözcükler" });
  await page.getByRole("button", { name: "Soru ekle", exact: true }).click();
  await expect(page.locator(".flash")).toContainText("Soru eklendi.");
  const questionPage = page.url();

  // Ziyaretçi: girişte sonucun zamanı yazar; sınav bitince sonuç yerine "Cevapların kaydedildi" gelir.
  const visitor = await browser.newContext();
  const site = await visitor.newPage();
  const siteErrors = watchErrors(site);
  await site.goto(`/kendini-dene/${slug}`);
  await expect(exam(site)).toHaveClass(/\bquiz-exam--ready\b/);
  await expect(exam(site).locator(".quiz-start__rule")).toContainText("Sonuçların açıklanacağı zaman: ");
  await expect(exam(site).locator(".quiz-start__text")).not.toContainText("sınavı bitirince görünür");
  await exam(site).getByRole("link", { name: "Sınava başla" }).click();
  await pick(site, "herkes");
  await exam(site).getByRole("button", { name: "Sınavı bitir" }).click();
  await exam(site).locator("[data-exam-confirm]").getByRole("button", { name: "Sınavı bitir" }).click();
  const pending = exam(site).locator("[data-exam-pending]");
  const summary = exam(site).locator("[data-exam-summary]");
  await expect(pending).toBeVisible();
  await expect(pending.locator("h2")).toHaveText("Cevapların kaydedildi");
  await expect(pending.locator("h2")).toBeFocused();
  await expect(pending.locator("[data-exam-results-at]")).toHaveText(/^\d{1,2} \S+ \d{4} \S+, \d\d:\d\d$/);
  await expect(pending).toContainText("O zaman bu sayfayı bu tarayıcıda yeniden aç");
  await expect(summary).toBeHidden();
  await expect(exam(site).locator("[data-exam-form]")).toBeHidden();
  await expect(exam(site).locator(".quiz-score")).toHaveCount(0);
  await expect(exam(site).locator("[data-exam-guidance]")).toBeHidden();
  const link = (await pending.locator("[data-exam-link]").textContent()) ?? "";
  expect(link).toMatch(new RegExp(`/kendini-dene/${slug}#cevaplarim:secim-\\d+=A$`));
  await expectNoHorizontalOverflow(site);
  // Sayfa yeniden açılınca yine "Cevapların kaydedildi" görünür: sonuç henüz açılmadı.
  await site.reload();
  await expect(pending).toBeVisible();
  await expect(summary).toBeHidden();

  // Öğretmen zamanı öne alır: aynı tarayıcıda sayfa yeniden açılınca sonuç görünür.
  await page.goto(categoryPage);
  await page.locator('input[name="results_at"]').fill(istanbulInput(-2 * 60 * 1000));
  await page.getByRole("button", { name: "Değişiklikleri kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("kaydedildi");
  await site.reload();
  await expect(summary).toBeVisible();
  await expect(pending).toBeHidden();
  expect(await examScore(site)).toEqual({ Doğru: "1", Yanlış: "0", Boş: "0" });
  await expect(exam(site).locator(".quiz-explanation")).toContainText("Doğru yazım herkestir.");
  // Rehberlik analizi de sonuçla birlikte açılır ve toplam analiz için bu tarayıcıda saklanır.
  await expect(exam(site).locator("[data-guidance]")).toContainText("Hiçbir konuda eksiğin yok.");
  const guidanceStore = (target: Page) => target.evaluate(() => localStorage.getItem("kb-rehberlik"));
  expect(await guidanceStore(site)).toContain(`"slug":"${slug}"`);

  // Sonuç bağlantısı başka bir tarayıcıda da sonucu gösterir; o tarayıcıda sınav saklanmaz, adres değişmez.
  const other = await browser.newContext();
  const linked = await other.newPage();
  const linkedErrors = watchErrors(linked);
  await linked.goto(link);
  await expect(exam(linked).locator("[data-exam-summary]")).toBeVisible();
  expect(await examScore(linked)).toEqual({ Doğru: "1", Yanlış: "0", Boş: "0" });
  expect(linked.url()).toBe(link);
  expect(await linked.evaluate((key) => localStorage.getItem(key), `kb-kendini-dene-sinav:${slug}`)).toBeNull();
  // Analiz görünür ama toplam analize katılmaz: bağlantı başkasının olabilir.
  await expect(exam(linked).locator("[data-guidance]")).toBeVisible();
  expect(await guidanceStore(linked)).toBeNull();
  // "Baştan çöz" sınavı bu tarayıcının kendi kaydıyla açar: sınavın girişi.
  await exam(linked).getByRole("button", { name: "Baştan çöz" }).click();
  await expect(linked).toHaveURL(new RegExp(`/kendini-dene/${slug}$`));
  await expect(exam(linked).locator("[data-exam-start]")).toBeVisible();
  // Açık sayfanın adresine bağlantı yapıştırılınca (yalnız # sonrası değişir) sonuç yeniden açılır.
  await linked.evaluate((hash) => {
    window.location.hash = hash;
  }, new URL(link).hash);
  await expect(exam(linked).locator("[data-exam-summary]")).toBeVisible();
  expect(await examScore(linked)).toEqual({ Doğru: "1", Yanlış: "0", Boş: "0" });
  expect(linkedErrors).toEqual([]);
  await other.close();

  // Temizlik: soru ve kategori silinir.
  await page.goto(questionPage);
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText("silindi.");
  await page.goto(categoryPage);
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText(`“${name}” silindi.`);
  expect(siteErrors).toEqual([]);
  await visitor.close();
  expect(errors).toEqual([]);
});

test("betik kapalıyken deneme sınavının soruları alt alta görünür; sonuç ayrı sayfada gelir", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(EXAM);
  const items = page.locator(".quiz__item");
  await expect(items).toHaveCount(4);
  for (const item of await items.all()) await expect(item).toBeVisible();
  await expect(page.locator("[data-exam-summary]")).toBeHidden();
  await expect(page.locator("[data-exam-timer]")).toBeHidden();
  await page.getByRole("link", { name: "Sınava başla" }).click();
  await expect(page).toHaveURL(/#sinav$/);

  await items.nth(0).locator("label.quiz-option", { hasText: "Herkez sınav sonucunu merak ediyordu." }).click();
  await items.nth(1).locator("label.quiz-option", { hasText: "yanlız" }).click();
  await items.nth(3).locator("input[type=text]").fill("herkez");
  await page.getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(page).toHaveURL(/\/kendini-dene\/yazim-kurallari-denemesi\/sinav$/);
  await expect(page.locator(".quiz-score__item--correct dd")).toHaveText("1");
  await expect(page.locator(".quiz-score__item--wrong dd")).toHaveText("2");
  await expect(page.locator(".quiz-score__item--blank dd")).toHaveText("1");
  await expect(page.locator(".quiz-score__item--net dd")).toHaveText("0,5");
  await expect(page.locator(".quiz-summary .quiz-mark")).toHaveCount(4);
  await expect(page.locator(".quiz__item")).toHaveCount(4);
  await expect(page.locator(".quiz__item").nth(2).locator(".quiz-verdict")).toHaveText("Cevaplanmadı");
  await expect(page.locator(".quiz__item").nth(3).locator(".quiz-text-result dd")).toHaveText(["herkez", "herkes"]);
  await expect(page.getByRole("link", { name: "Baştan çöz" })).toHaveAttribute(
    "href",
    "/kendini-dene/yazim-kurallari-denemesi",
  );
  await expectNoHorizontalOverflow(page);
  await context.close();
});

test("betik kapalıyken sorular alt alta listelenir; cevap gönderilince sonuç ayrı sayfada gelir", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(PRACTICE);
  const items = page.locator(".quiz__item");
  await expect(items).toHaveCount(6);
  for (const item of await items.all()) await expect(item).toBeVisible();
  await expect(page.locator("[data-quiz-summary]")).toBeHidden();
  await expect(page.locator("[data-quiz-result]").first()).toBeHidden();
  await expect(page.locator("[data-quiz-nav]").first()).toBeHidden();

  const first = items.first();
  await first.locator("label.quiz-option", { hasText: "Herkese %50 indirim" }).click();
  await first.getByRole("button", { name: "Cevapla" }).click();
  await expect(page).toHaveURL(/\/kendini-dene\/yazim-yanlislari\/\d+\/cevap$/);
  await expect(page.locator(".quiz-verdict")).toHaveText("Doğru!");
  await expect(page.locator(".quiz-result--correct.quiz-result--mine")).toContainText("Herkese %50 indirim");
  await expect(page.locator(".quiz-total")).toHaveText(/^Toplam cevap: [\d.]+$/);
  await expect(page.locator(".quiz-explanation")).toContainText("Herkes sözcüğü s ile yazılır");

  // Sonraki soru, kategorinin sayfasında o sorunun yerine götürür.
  await page.getByRole("link", { name: "Sonraki soru" }).click();
  await expect(page).toHaveURL(/\/kendini-dene\/yazim-yanlislari#soru-\d+$/);
  const target = new URL(page.url()).hash.slice(1);
  await expect(page.locator(`#${target} .quiz-card__count`)).toHaveText("Soru 2 / 6");
  await expectNoHorizontalOverflow(page);
  await context.close();
});

/** Telefonla çekilmiş gibi büyük bir görsel (PNG): tarayıcıda çizilir. */
async function largeImage(page: Page, width: number, height: number): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ w, h }) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext("2d");
      if (!context) return "";
      const gradient = context.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0, "#e8e2d4");
      gradient.addColorStop(1, "#8a7f6c");
      context.fillStyle = gradient;
      context.fillRect(0, 0, w, h);
      context.fillStyle = "#1d2b44";
      context.font = `bold ${Math.round(h / 8)}px sans-serif`;
      context.fillText("PAREKENDE SATIŞ", w / 12, h / 2);
      return canvas.toDataURL("image/png");
    },
    { w: width, h: height },
  );
  return Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
}

test("öğretmen panelden kategori ve görselli soru ekler; görsel yüklenmeden önce küçültülür", async ({
  page,
  browser,
}, testInfo) => {
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const name = `Panel denemesi ${project}`;
  const slug = `panel-denemesi-${project}`;

  // Kategori: adres addan üretilir.
  await page.goto("/yonetim/icerik/kendini-dene-kategoriler/yeni");
  await page.locator('input[name="name"]').fill(name);
  await expect(page.locator('input[name="slug"]')).toHaveValue(slug);
  await page.locator('input[name="default_prompt"]').fill("Görseldeki ifadenin doğru yazımı hangisidir?");
  await page.locator('input[name="sort_order"]').fill("99");
  await page.getByRole("button", { name: "Kategori ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Kategori eklendi.");
  const categoryPage = page.url();

  // Soru: büyük görsel tarayıcıda küçültülür (uzun kenarı en çok 1600 piksel) ve JPEG olarak yüklenir.
  await page.goto("/yonetim/icerik/kendini-dene/yeni");
  await page.locator('select[name="category_id"]').selectOption({ label: name });
  const input = page.locator('input[name="image_key"]');
  await expect(input).toHaveAttribute("data-max-edge", "1600");
  await input.setInputFiles({ name: "tabela.png", mimeType: "image/png", buffer: await largeImage(page, 3200, 2400) });
  await expect.poll(() => input.evaluate((field: HTMLInputElement) => field.files?.[0]?.type ?? "")).toBe("image/jpeg");
  expect(await input.evaluate((field: HTMLInputElement) => field.files?.[0]?.name)).toBe("tabela.jpg");
  await page.locator('input[name="image_alt"]').fill("Bir dükkânın camındaki el yazısı ilan.");
  await page.locator('input[name="option_a"]').fill("Toptan ve perakende satış");
  await page.locator('input[name="option_b"]').fill("Toptan ve parekende satış");
  await page.locator('select[name="correct"]').selectOption("A");
  await page.locator('textarea[name="explanation_md"]').fill("Doğru yazım **perakende**dir.");
  await page.getByRole("button", { name: "Soru ekle", exact: true }).click();
  await expect(page.locator(".flash")).toContainText("Soru eklendi.");
  const questionPage = page.url();
  const preview = page.locator("img.image-field__preview");
  await expect
    .poll(() => preview.evaluate((img: HTMLImageElement) => `${img.naturalWidth}x${img.naturalHeight}`))
    .toBe("1600x1200");
  await expect(page.locator("#istatistik")).toContainText("Henüz cevap yok.");
  await expect(page.locator("#istatistik").getByRole("button", { name: "İstatistiği sıfırla" })).toBeDisabled();
  // İstatistik bölümü kaydet düğmelerine yapışmaz: formdan sonraki diğer bölümler gibi araya boşluk girer.
  const gap = await page.locator("#istatistik").evaluate((section) => {
    const form = section.previousElementSibling;
    return form ? section.getBoundingClientRect().top - form.getBoundingClientRect().bottom : null;
  });
  expect(gap).toBeGreaterThanOrEqual(24);

  // Sitede: kategori listelenir, soru kategorinin varsayılan soru metniyle ve küçültülmüş görselle görünür.
  const visitor = await browser.newContext();
  const site = await visitor.newPage();
  const siteErrors = watchErrors(site);
  await site.goto("/kendini-dene");
  const card = site.locator(".quiz-category", { hasText: name });
  await expect(card).toContainText("1 soru");
  await card.getByRole("link", { name: "Başla" }).click();
  await expect(site).toHaveURL(new RegExp(`/kendini-dene/${slug}$`));
  await expect(quiz(site)).toHaveClass(/\bquiz--ready\b/);
  const image = current(site).locator(".quiz-card__figure img");
  await expect(image).toHaveAttribute("width", "1600");
  await expect(image).toHaveAttribute("height", "1200");
  await expect(image).toHaveAttribute("alt", "Bir dükkânın camındaki el yazısı ilan.");
  await expect(current(site).locator(".quiz-card__prompt")).toHaveText("Görseldeki ifadenin doğru yazımı hangisidir?");
  await choose(site, "Toptan ve perakende satış");
  await expect(current(site).locator(".quiz-verdict")).toHaveText("Doğru!");
  await expect(current(site).locator(".quiz-total")).toHaveText("Toplam cevap: 1");
  await expect(current(site).locator(".quiz-explanation")).toContainText("Doğru yazım perakendedir.");

  // Panelde istatistik görünür ve sıfırlanır.
  await page.goto(questionPage);
  const stats = page.locator("#istatistik");
  await expect(stats.locator(".meta-list dd").first()).toHaveText("1");
  await expect(stats.locator(".q-result--correct")).toContainText("%100");
  await stats.getByRole("button", { name: "İstatistiği sıfırla" }).click();
  await expect(page.locator(".flash")).toContainText("İstatistik sıfırlandı.");
  await expect(page).toHaveURL(/#istatistik$/);
  await expect(stats.locator(".meta-list dd").first()).toHaveText("0");

  // Sorusu olan kategori silinemez; soru silinince kategori de silinir ve sayfası kalkar.
  await page.goto(categoryPage);
  await expect(page.locator(".danger-zone")).toContainText("Sorusu olan kategori silinemez");
  await expect(page.getByRole("button", { name: "Kalıcı olarak sil" })).toHaveCount(0);
  await page.goto(questionPage);
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText("silindi.");
  await page.goto(categoryPage);
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText(`“${name}” silindi.`);
  expect(siteErrors).toEqual([]);
  const gone = await visitor.request.get(`/kendini-dene/${slug}`);
  expect(gone.status()).toBe(404);
  await visitor.close();
  expect(errors).toEqual([]);
});

test("masaüstünde altı bağlantılı menü tek satıra sığar; imza logosu küçülmez", async ({ page, isMobile }) => {
  test.skip(isMobile, "Telefonda menü açılır paneldedir.");
  for (const width of [961, 1024, 1100, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/kendini-dene");
    await page.evaluate(() => document.fonts.ready);
    // Örnek veride ders notları da yayında (yedi bağlantı, test/e2e/ders-notlari.spec.ts). Altı bağlantılı menü,
    // sunucunun Ders Notları yokken ürettiği hâline çevrilerek ölçülür.
    await page.evaluate(() => {
      document.querySelector(".site-header")?.classList.remove("site-header--crowded");
      document.querySelector(".site-nav__list")?.classList.remove("site-nav__list--crowded");
      document.querySelector('.site-nav__link[href="/ders-notlari"]')?.parentElement?.remove();
    });
    const measured = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
      const logo = box(".site-header .logo__signature");
      const nav = box(".site-nav");
      const links = Array.from(document.querySelectorAll(".site-nav__link")).map((link) =>
        Math.round(link.getBoundingClientRect().top),
      );
      return {
        links: links.length,
        rows: new Set(links).size,
        logo: logo?.width ?? 0,
        gap: (nav?.left ?? 0) - (logo?.right ?? 0),
        // Logonun genişliği: clamp(230px, 14vw + 100px, 290px) (src/styles/site.css).
        wanted: Math.min(290, Math.max(230, 0.14 * window.innerWidth + 100)),
      };
    });
    expect(measured.links, `${width}px`).toBe(6);
    expect(measured.rows, `${width}px`).toBe(1);
    expect(Math.abs(measured.logo - measured.wanted), `${width}px`).toBeLessThanOrEqual(1);
    expect(measured.gap, `${width}px`).toBeGreaterThanOrEqual(24);
    await expect(page.locator('.site-nav [aria-current="page"]')).toHaveText("Kendini Dene");
    await expectNoHorizontalOverflow(page);
  }
});
