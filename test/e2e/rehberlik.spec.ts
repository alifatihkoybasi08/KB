// Rehberlik, gerçek tarayıcıda: sınav bitince analiz (soru numaraları öğrencinin gördüğü sırayla, öneriler, "Tamamladım"
// işareti), bütün denemelerin toplamı (hata ve yeniden deneme, silme), betik kapalıyken analiz; panelde denemenin ortak
// metni, gizli kategorisi ve önerisiyle kurulması, biçim düğmeleri ve gizli kategorilerin toplu silinmesi.
//
// Örnek veri (seed/kendini-dene.json, seed/rehberlik.json): "Türkçe denemesi", 15 soru; ilk üçü bir ortak metne bağlı.
// Ana düşünce 3 soruda (1, 4, 6), "de, ki, mi" 2 soruda (12, 13) sorulur.
import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

const EXAM = "/kendini-dene/turkce-denemesi";
const TOTAL = "/kendini-dene/rehberlik";
const STORE = "kb-rehberlik";
const MAIN_IDEA = [1, 4, 6];

/** Örnek denemenin doğru şıkları, sorunun panelindeki sırasıyla (1'den başlar). */
const CORRECT =
  (
    JSON.parse(readFileSync(new URL("../../seed/kendini-dene.json", import.meta.url), "utf8")) as {
      categories: { slug: string; questions: { correct: string }[] }[];
    }
  ).categories
    .find((category) => category.slug === "turkce-denemesi")
    ?.questions.map((question) => question.correct) ?? [];

const exam = (page: Page): Locator => page.locator("[data-quiz-exam]");
const current = (page: Page): Locator => page.locator(".quiz__item--current");
const guidance = (page: Page): Locator => page.locator("[data-guidance]");

/** Öne çıkan konunun kartı (başlıkları CSS büyük harfe çevirir: metin HTML'deki hâliyle karşılaştırılır). */
const topic = (page: Page, name: string): Locator =>
  guidance(page)
    .locator(".guidance-topic")
    .filter({ has: page.locator(".guidance-topic__name", { hasText: name }) });

/**
 * Sınavı çözer: verilen sorular (paneldeki sırasıyla) yanlış ya da boş, ötekiler doğru. Soruların ekrandaki sırasını
 * (paneldeki numaralarıyla) döndürür.
 */
async function solve(page: Page, plan: { wrong: number[]; blank: number[] }): Promise<number[]> {
  await page.goto(EXAM);
  await expect(exam(page)).toHaveClass(/\bquiz-exam--ready\b/);
  await exam(page).getByRole("link", { name: "Sınava başla" }).click();
  const ids = await exam(page)
    .locator("[data-quiz-question]")
    .evaluateAll((items) => items.map((item) => Number((item as HTMLElement).dataset.quizQuestion)));
  // Kimlikler paneldeki sırayla artar.
  const numbers = [...ids].sort((a, b) => a - b);
  const order = ids.map((id) => numbers.indexOf(id) + 1);
  expect(order).toHaveLength(CORRECT.length);
  for (const [index, number] of order.entries()) {
    await expect(current(page).locator(".quiz-card__count")).toHaveText(`Soru ${index + 1} / ${order.length}`);
    const correct = CORRECT[number - 1] ?? "";
    const letter = plan.wrong.includes(number) ? (correct === "A" ? "B" : "A") : correct;
    if (!plan.blank.includes(number)) {
      await current(page)
        .locator("label.quiz-option")
        .nth(letter.charCodeAt(0) - 65)
        .click();
    }
    if (index < order.length - 1) await current(page).getByRole("button", { name: "Sonraki soru" }).click();
  }
  await exam(page).getByRole("button", { name: "Sınavı bitir" }).click();
  await exam(page).locator("[data-exam-confirm]").getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(exam(page).locator("[data-exam-summary]")).toBeVisible();
  return order;
}

test("sınav bitince eksik konular önerileriyle çıkar; bütün denemelerin toplamı tarayıcıda birikir ve silinir", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto(EXAM);
  await expect(exam(page).locator("[data-exam-start] .quiz-start__text")).toContainText(
    "Sınavın sonunda hangi konulara çalışman gerektiğini de görürsün.",
  );
  // Gizli kategori sınav sayfasında yazmaz.
  expect(await page.content()).not.toContain("Ana düşünce");

  const order = await solve(page, { wrong: [1, 4, 12], blank: [6] });
  // Ortak metnin soruları karışık sırada da art arda ve kendi sıralarıyla gelir.
  const first = order.indexOf(1);
  expect(order.slice(first, first + 3)).toEqual([1, 2, 3]);

  const report = guidance(page);
  await expect(report).toBeVisible();
  await expect(report.locator(".guidance__title")).toHaveText("Rehberlik analizi");
  await expect(report.locator(".guidance__weakest")).toContainText("En çok zorlandığın ana konu: Paragraf");
  await expect(report.locator(".guidance-topic__name").first()).toHaveText("1. Ana düşünce");
  const main = topic(page, "Ana düşünce");
  await expect(main.locator(".guidance-topic__count")).toContainText("3 soruda 2 yanlış, 1 boş");
  // Soru numaraları öğrencinin gördüğü sıradadır ve o soruya götürür.
  const seen = MAIN_IDEA.map((number) => order.indexOf(number) + 1).sort((a, b) => a - b);
  await expect(main.locator("[data-guidance-questions]")).toHaveText(seen.join(", "));
  await main.locator("[data-guidance-question]").first().click();
  await expect(page.locator(".quiz__item:target .quiz-card__count")).toHaveText(`Soru ${seen[0]} / ${order.length}`);
  await expect(page.locator(".quiz__item:target")).toBeInViewport();
  await expectNoHorizontalOverflow(page);

  // Öneriler: ders notu ve hocanın kısa notu. "Tamamladım" işareti bu tarayıcıda kalır.
  const note = main.locator('.guidance-item[data-guidance-item^="note-"]');
  await expect(note.locator("a")).toHaveAttribute("href", "/ders-notlari/paragrafta-ana-dusunce");
  await expect(note.locator(".guidance-item__note")).toHaveText("Önce bunu oku.");
  const done = note.getByRole("button", { name: "Tamamladım" });
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(note).toHaveClass(/guidance-item--done/);
  // Öneri başka konuda da varsa onun düğmesi de işaretlenir; sayfa yenilenince işaret durur.
  await page.reload();
  await expect(done).toHaveAttribute("aria-pressed", "true");

  // Eksiği olan öteki konular satırlardadır; numaraları açılınca görünür.
  await expect(report.locator(".guidance-rows, .guidance-topic").first()).toBeVisible();
  await expect(topic(page, "“de”, “ki” ve “mi”nin yazımı").locator(".guidance-topic__count")).toContainText(
    "2 soruda 1 yanlış",
  );

  // Bütün denemelerin toplamı.
  await report.getByRole("link", { name: "Bütün denemelerinin analizi" }).click();
  await expect(page).toHaveURL(new RegExp(`${TOTAL}$`));
  await expect(page.locator("h1")).toHaveText("Rehberlik");
  await expect(report.locator(".guidance__title")).toHaveText("En çok zorlandığın konular");
  await expect(main.locator(".guidance-topic__count")).toHaveText("3 soruda 2 yanlış, 1 boş");
  await expect(done).toHaveAttribute("aria-pressed", "true");
  const exams = page.locator("[data-guidance-exams]");
  await expect(exams.locator(".guidance-exam")).toHaveCount(1);
  await expect(exams.getByRole("link", { name: "Türkçe denemesi" })).toHaveAttribute("href", EXAM);
  await expect(exams.locator(".guidance-exam__rate")).toHaveText("%73 doğru");
  await expectNoHorizontalOverflow(page);

  // Silme: önce sorulur; "Vazgeç" hiçbir şeyi değiştirmez.
  const dialog = page.locator("[data-guidance-confirm]");
  await page.getByRole("button", { name: "Analiz bilgilerimi sil" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  await expect(dialog).toBeHidden();
  await expect(exams).toBeVisible();
  await page.getByRole("button", { name: "Analiz bilgilerimi sil" }).click();
  await dialog.getByRole("button", { name: "Analiz bilgilerimi sil" }).click();
  await expect(page.locator("[data-guidance-empty]")).toBeVisible();
  await expect(page.getByRole("link", { name: "Denemelere git" })).toBeFocused();
  await expect(exams).toBeHidden();
  await expect(report).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith("kb-reh")))).toEqual(
    [],
  );
  expect(errors).toEqual([]);
});

test("toplam sayfası: sunucuya ulaşılamazsa uyarı ve “Yeniden dene” çıkar; silinmiş denemenin adı durur", async ({
  page,
}) => {
  // Tarayıcıda iki deneme var: biri sitede duruyor, öteki silinmiş. Gizli kategorinin kimliği panelden öğrenilmez;
  // hazır gelenlerin ilki (göç 0015) kullanılır.
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key ?? "", value ?? ""),
    [
      STORE,
      JSON.stringify({
        exams: [
          { slug: "turkce-denemesi", name: "Eski adı", at: Date.UTC(2026, 11, 20, 9), tallies: [[1, 1, 3, 0]] },
          {
            slug: "kaldirilan-deneme",
            name: "Kaldırılan deneme",
            at: Date.UTC(2026, 11, 1, 9),
            tallies: [[1, 4, 0, 0]],
          },
        ],
      }),
    ],
  );
  await page.route(`**${TOTAL}`, (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.goto(TOTAL);
  const error = page.locator("[data-guidance-error]");
  await expect(error).toBeVisible();
  await expect(error).toContainText("Analizin şu an hazırlanamadı.");
  await expect(page.locator("[data-guidance-status]")).toBeHidden();
  // Denemeler ve silme düğmesi yine görünür.
  const names = page.locator(".guidance-exam__name");
  await expect(names).toHaveText(["Eski adı", "Kaldırılan deneme"]);
  await expect(page.getByRole("button", { name: "Analiz bilgilerimi sil" })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.unroute(`**${TOTAL}`);
  const request = page.waitForRequest((item) => item.method() === "POST" && item.url().endsWith(TOTAL));
  await error.getByRole("button", { name: "Yeniden dene" }).click();
  // Gönderilen: denemelerin kısa adları ve toplanmış sayılar; çerez yok.
  const sent = await request;
  expect(sent.postDataJSON()).toEqual({ exams: ["turkce-denemesi", "kaldirilan-deneme"], tallies: [[1, 5, 3, 0]] });
  expect((await sent.allHeaders()).cookie).toBeUndefined();
  await expect(error).toBeHidden();
  await expect(guidance(page).locator(".guidance-topic__count")).toHaveText("8 soruda 3 yanlış");
  await expect(names).toHaveText(["Türkçe denemesi", "Kaldırılan deneme"]);
  await expect(page.getByRole("link", { name: "Kaldırılan deneme" })).toHaveCount(0);
});

test("betik kapalıyken analiz sonuç sayfasında görünür; toplam sayfası nedenini söyler", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(EXAM);
  await expect(page.locator(".quiz-passage[open]")).toHaveCount(1);
  await page.locator(".quiz__item").first().locator("label.quiz-option").first().click();
  await page.getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(guidance(page).locator(".guidance__title")).toHaveText("Rehberlik analizi");
  await expect(guidance(page).getByRole("button")).toHaveCount(0);
  await expect(guidance(page).getByRole("link", { name: "Bütün denemelerinin analizi" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.goto(TOTAL);
  // Bildirim <noscript> içindedir: Playwright metinle ararken <noscript>'e bakmaz.
  await expect(page.locator("noscript .notice")).toBeVisible();
  await expect(page.locator("noscript .notice")).toContainText("Bu sayfa JavaScript ile çalışır.");
  await context.close();
});

test("hoca denemeyi panelden kurar: ortak metin, biçim düğmeleri, gizli kategori, öneri; öğrenci analizini görür", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const name = `Rehberlik denemesi ${project}`;
  const slug = `rehberlik-denemesi-${project}`;
  const flash = page.locator(".flash", { hasNotText: "Yerel demo" });

  await page.goto("/yonetim/icerik/kendini-dene-kategoriler/yeni?tur=exam");
  await expect(page.locator('select[name="mode"]')).toHaveValue("exam");
  await page.locator('input[name="name"]').fill(name);
  await page.locator('input[name="sort_order"]').fill("99");
  await page.getByRole("button", { name: "Kategori ekle" }).click();
  await expect(flash).toContainText("Kategori eklendi.");
  const categoryPage = page.url();

  // Ortak metin: sözcük seçilip düğmeyle altı çizilir; işlem tarayıcının geri alma geçmişindedir.
  await page.locator("#sorular").getByRole("link", { name: "Ortak metin ekle" }).click();
  await page.locator('input[name="title"]').fill("Okumak (1–2)");
  const body = page.locator('textarea[name="body_md"]');
  await body.fill("Okumak düşünmektir.");
  const select = (field: Locator, part: string) =>
    field.evaluate((element, text) => {
      const control = element as HTMLTextAreaElement;
      control.focus();
      const start = control.value.indexOf(text);
      control.setSelectionRange(start, start + text.length);
    }, part);
  await select(body, "düşünmektir");
  const tools = page.getByRole("group", { name: "Metin: biçim" });
  await tools.getByRole("button", { name: "Altı çizili" }).click();
  await expect(body).toHaveValue("Okumak ++düşünmektir++.");
  await body.press("Control+z");
  await expect(body).toHaveValue("Okumak düşünmektir.");
  await select(body, "Okumak");
  await body.press("Control+b");
  await expect(body).toHaveValue("**Okumak** düşünmektir.");
  await select(body, "düşünmektir");
  await tools.getByRole("button", { name: "Altı çizili" }).click();
  await expect(body).toHaveValue("**Okumak** ++düşünmektir++.");
  await page.getByRole("button", { name: "Ortak metin ekle" }).click();
  await expect(flash).toContainText("Ortak metin eklendi.");
  const passagePage = page.url();

  // Soru: metnin sayfasından gelince kategori ve metin seçilidir. Gizli kategorisi yokken yayınlanmaz.
  await page.locator("#sorular").getByRole("link", { name: "Bu metne soru ekle" }).click();
  const category = page.locator('select[name="category_id"]');
  const passage = page.locator('select[name="passage_id"]');
  await expect(category.locator("option:checked")).toHaveText(name);
  await expect(passage.locator("option:checked")).toHaveText("Okumak (1–2)");
  // Metin listesinde yalnız seçili kategorinin metinleri vardır; kategori değişince boşalır, dönünce yerine gelir.
  await expect(passage.locator("optgroup")).toHaveCount(1);
  await category.selectOption({ label: "Yazım yanlışları" });
  await expect(passage.locator("optgroup")).toHaveCount(0);
  await expect(passage).toHaveValue("");
  await category.selectOption({ label: name });
  await expect(passage.locator("option:checked")).toHaveText("Okumak (1–2)");
  const write = async (prompt: string) => {
    await page.locator('textarea[name="prompt"]').fill(prompt);
    await page.locator('input[name="option_a"]').fill("Okumak yorar.");
    await page.locator('input[name="option_b"]').fill("Okumak düşündürür.");
    await page.locator('select[name="correct"]').selectOption("B");
    await page.locator('textarea[name="explanation_md"]').fill("Metinde okumak düşünmeye benzetilir.");
  };
  await write("Bu parçada anlatılmak istenen hangisidir?");
  await page.getByRole("button", { name: "Kaydet ve yeni soru ekle" }).click();
  await expect(page.locator(".field__error")).toContainText("gizli kategorisi olmadan yayınlanmaz");
  // Bu projenin kendi konusu: öteki projenin önerisiyle karışmasın.
  const hidden = project === "mobil" ? "Anlatım ilkeleri" : "Konu ve başlık";
  await page.locator('select[name="guidance_topic_id"]').selectOption({ label: hidden });
  await page.getByRole("button", { name: "Kaydet ve yeni soru ekle" }).click();
  await expect(flash).toContainText("Soru eklendi. Sıradaki soruyu yazabilirsiniz");
  await expect(category.locator("option:checked")).toHaveText(name);
  await expect(passage.locator("option:checked")).toHaveText("Okumak (1–2)");
  await expect(page.locator('select[name="guidance_topic_id"]')).toHaveValue("");
  await expect(page.locator('textarea[name="prompt"]')).toHaveValue("");
  await write("Bu parçanın konusu hangisidir?");
  await page.locator('select[name="guidance_topic_id"]').selectOption({ label: hidden });
  await page.getByRole("button", { name: "Soru ekle", exact: true }).click();
  await expect(flash).toContainText("Soru eklendi.");

  // Öneri, gizli kategorinin kendi sayfasından eklenir.
  await page.goto(`/yonetim/icerik/gizli-kategoriler?ara=${encodeURIComponent(hidden)}`);
  await page.getByRole("link", { name: hidden, exact: true }).click();
  await page.getByText("Site dışından ya da başka bir sayfadan bağlantı ekle").click();
  await page.locator("#alan-baglanti-baslik").fill(`Kaynak ${project}`);
  await page.locator("#alan-baglanti-adres").fill("/sorular");
  await page.locator("#alan-baglanti-not").fill("Bu konudaki sorulara bak.");
  await page.getByRole("button", { name: "Bağlantı ekle" }).click();
  await expect(flash).toContainText("Öneri eklendi.");
  const advice = page.locator(".advice-item", { hasText: `Kaynak ${project}` });
  await expect(advice).toBeInViewport();
  // Eklenen öneri en başa alınır (hazır gelen örnek öneri varsa onun üstüne).
  const up = advice.getByRole("button", { name: `Yukarı al: Kaynak ${project}` });
  while (await up.isEnabled()) {
    await up.click();
    await expect(flash).toContainText("Önerilerin sırası değişti.");
  }
  await expect(page.locator(".advice-item").first()).toContainText(`Kaynak ${project}`);
  await expectNoHorizontalOverflow(page);
  const topicPage = page.url().replace(/#.*$/, "");

  // Öğrenci: metin iki sorunun üstünde de yazar; iki yanlış konuyu ve öneriyi çıkarır.
  const visitor = await browser.newContext();
  const site = await visitor.newPage();
  const siteErrors = watchErrors(site);
  await site.goto(`/kendini-dene/${slug}`);
  await expect(exam(site)).toHaveClass(/\bquiz-exam--ready\b/);
  await exam(site).getByRole("link", { name: "Sınava başla" }).click();
  for (const last of [false, true]) {
    await expect(current(site).locator(".quiz-passage__text u")).toHaveText("düşünmektir");
    await expect(current(site).locator(".quiz-passage__text strong")).toHaveText("Okumak");
    await current(site).locator("label.quiz-option", { hasText: "Okumak yorar." }).click();
    if (!last) await current(site).getByRole("button", { name: "Sonraki soru" }).click();
  }
  await exam(site).getByRole("button", { name: "Sınavı bitir" }).click();
  await exam(site).locator("[data-exam-confirm]").getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(topic(site, hidden).locator(".guidance-topic__count")).toContainText(
    "2 soruda 2 yanlış · Sorular: 1, 2",
  );
  const link = topic(site, hidden).locator(".guidance-item").first();
  await expect(link).toContainText(`Kaynak ${project}`);
  await expect(link.locator(".guidance-item__note")).toHaveText("Bu konudaki sorulara bak.");
  // Sonuçta alt alta sorularda metin kapalı durur, istenince açılır.
  await expect(exam(site).locator(".quiz-passage[open]")).toHaveCount(0);
  expect(siteErrors).toEqual([]);
  await visitor.close();

  // Genel bakışta deneme seçilince konunun doğru oranı görünür.
  await page.goto("/yonetim/rehberlik");
  await expect(page.locator(".overview")).toContainText(hidden);
  await expectNoHorizontalOverflow(page);

  // Temizlik: öneri, denemenin soruları, ortak metni ve kendisi silinir.
  await page.goto(topicPage);
  await page.getByRole("button", { name: `Öneriyi sil: Kaynak ${project}` }).click();
  await expect(flash).toContainText("önerilerden çıkarıldı.");
  const remove = async () => {
    await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
    await expect(flash).toContainText("silindi");
  };
  for (let left = 2; left > 0; left--) {
    await page.goto(categoryPage);
    await page.locator("#sorular .quiz-row__text").first().click();
    await remove();
  }
  await page.goto(passagePage);
  await remove();
  await page.goto(categoryPage);
  await remove();
  expect(errors.filter((text) => !text.includes("422"))).toEqual([]);
});

test("gizli kategoriler listesinde toplu seçim: sayaç, düğmeler ve silme", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const group = `Deneme konusu ${project}`;
  await page.goto("/yonetim/icerik/rehberlik-ana-konular/yeni");
  await page.locator('input[name="name"]').fill(group);
  await page.getByRole("button", { name: "Ana konu ekle" }).click();
  for (const name of ["Birinci", "İkinci", "Üçüncü"]) {
    await page.goto("/yonetim/icerik/gizli-kategoriler/yeni");
    await page.locator('select[name="group_id"]').selectOption({ label: group });
    await page.locator('input[name="name"]').fill(`${name} ${project}`);
    await page.getByRole("button", { name: "Gizli kategori ekle" }).click();
    await expect(page.locator(".flash", { hasText: "Gizli kategori eklendi." })).toBeVisible();
  }

  await page.goto("/yonetim/icerik/gizli-kategoriler");
  const remove = page.getByRole("button", { name: "Seçilenleri sil" });
  const count = page.locator("[data-bulk-count]");
  await expect(remove).toBeDisabled();
  const all = page.getByRole("checkbox", { name: new RegExp(`^${group}`) });
  const second = page.getByRole("checkbox", { name: `İkinci ${project}` });
  await second.check();
  await expect(count).toHaveText("1 gizli kategori seçildi.");
  // Seçim varken düğmeler ekranın altında görünür kalır; ana konunun kutusu "bir kısmı seçili" durur.
  await expect(remove).toBeInViewport();
  await expect(remove).toBeEnabled();
  expect(await all.evaluate((box) => (box as HTMLInputElement).indeterminate)).toBe(true);
  await expectNoHorizontalOverflow(page);
  await remove.click();
  await expect(page.locator(".flash", { hasText: "1 gizli kategori silindi." })).toBeVisible();
  await expect(second).toHaveCount(0);

  await all.check();
  await expect(count).toHaveText("2 gizli kategori ve 1 ana konu seçildi.");
  await remove.click();
  await expect(page.locator(".flash", { hasText: "2 gizli kategori ve 1 ana konu silindi." })).toBeVisible();
  await expect(all).toHaveCount(0);
  expect(errors).toEqual([]);
});
