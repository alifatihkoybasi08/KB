// Kendini Dene: ana sayfa şeridi, soruların tek tek çözülmesi, sonuç ve istatistik, sonuç özeti, kaldığı yerden devam,
// deneme kategorisi (yalnız doğru mu yanlış mı), betik kapalıyken kullanım, panelden görselli soru ekleme ve
// masaüstünde altı bağlantılı menü (yedi bağlantılısı test/e2e/ders-notlari.spec.ts'te).
//
// Örnek veri (seed/kendini-dene.json): "Yazım yanlışları" (6 soru; doğru cevap, açıklama ve istatistik görünür) ve
// "Yazım kuralları denemesi" (3 soru; yalnız doğru mu yanlış mı görünür). İki proje aynı veritabanını kullanır: sayılar
// kesin değil, önceki ve sonraki değer karşılaştırılarak denetlenir.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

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
  await expect(categories.nth(1)).toContainText("3 soru");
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
  await expect(page).toHaveURL(/#soru-\d+$/);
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
  await expect(summary.locator("h2")).toBeFocused();
  await expect(summary.locator("[data-quiz-score]")).toHaveText("2 / 6 doğru cevap");
  await expect(summary.locator(".quiz-mark")).toHaveCount(6);
  await expect(summary.locator(".quiz-mark--correct")).toHaveCount(2);
  await expect(summary.locator(".quiz-mark--wrong")).toHaveCount(2);
  await expect(summary.locator(".quiz-mark--none")).toHaveCount(2);
  // Ekran okuyucu numarayla birlikte durumu da okur (görünen yalnız numara ve simgedir).
  await expect(summary.locator(".quiz-mark").nth(2)).toHaveAccessibleName(/^Soru 3 ?: Cevaplanmadı$/);

  // Özetten atlanan soruya gidilip cevaplanır; özet yenilenir.
  await summary.locator(".quiz-mark").nth(2).click();
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 3 / 6");
  await expect(current(page).locator("[data-quiz-form]")).toBeVisible();
  await choose(page, "Orijinal yedek parça");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");
  await next(page);
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Yanlış.");
  await next(page);
  await next(page);
  await next(page, "Sonucu gör");
  await expect(summary.locator("[data-quiz-score]")).toHaveText("3 / 6 doğru cevap");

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

test("deneme kategorisinde yalnız doğru mu yanlış mı görünür; bitirilen kategori sonucuyla açılır", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await openQuiz(page, EXAM);
  await expect(current(page).locator(".quiz-card__count")).toHaveText("Soru 1 / 3");
  await expect(current(page).locator(".quiz-card__figure")).toHaveCount(0);
  await expect(current(page).locator(".quiz-card__prompt")).toHaveText(
    "Aşağıdaki cümlelerin hangisinde yazım yanlışı vardır?",
  );
  await choose(page, "Bu konuyu yarın yeniden konuşalım.");
  const card = current(page);
  await expect(card.locator(".quiz-verdict")).toHaveText("Yanlış.");
  await expect(card.locator(".quiz-result--mine")).toContainText("Bu konuyu yarın yeniden konuşalım.");
  // Doğru şık, yüzdeler, toplam ve açıklama gösterilmez.
  await expect(card.locator(".quiz-result--correct")).toHaveCount(0);
  await expect(card.locator(".quiz-result__share")).toHaveCount(0);
  await expect(card.locator(".quiz-total")).toHaveCount(0);
  await expect(card.locator(".quiz-explanation")).toHaveCount(0);

  await next(page);
  await choose(page, "şoför");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");
  await next(page);
  await choose(page, "O'da bizimle gelecek.");
  await expect(current(page).locator(".quiz-verdict")).toHaveText("Doğru!");
  await next(page, "Sonucu gör");
  await expect(quiz(page).locator("[data-quiz-score]")).toHaveText("2 / 3 doğru cevap");

  // Kategoriler sayfasında bitirilen kategorinin düğmesi "Sonucu gör" olur ve özete götürür.
  await page.goto("/kendini-dene");
  const exam = page.locator(".quiz-category", { hasText: "Yazım kuralları denemesi" });
  await exam.getByRole("link", { name: "Sonucu gör" }).click();
  await expect(page).toHaveURL(/\/kendini-dene\/yazim-kurallari-denemesi#sonuc$/);
  await expect(quiz(page).locator("[data-quiz-summary]")).toBeVisible();
  await expect(quiz(page).locator("[data-quiz-score]")).toHaveText("2 / 3 doğru cevap");
  expect(errors).toEqual([]);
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
  await page.getByRole("button", { name: "Soru ekle" }).click();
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
  await expect(site).toHaveURL(new RegExp(`/kendini-dene/${slug}#soru-\\d+$`));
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
