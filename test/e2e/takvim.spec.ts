// Takvim, gerçek tarayıcıda: ziyaretçinin ana sayfadan takvime, günden listeye, aylar ve yıllar arasında gezmesi (geniş
// ekranda kayıtların adı hücrede, telefonda günün kutusu listeye götürür), betiksiz çalışması; panelde boş güne basıp
// kayıt eklemek, "Kaydet ve yeni kayıt ekle", yıl görünümü, silme; türlerin renkleri.
//
// Örnek kayıtlar (seed/takvim.json) demonun kurulduğu güne göre yerleşir: testler günleri ekrandan okur.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

const HOME_SECTION = 'section[aria-labelledby="takvim-baslik"]';

const table = (page: Page): Locator => page.locator(".cal--full");
const cells = (page: Page): Locator => table(page).locator("td.cal__cell");
/** Ay tablosunda bir günün hücresi. */
const dayCell = (page: Page, day: string): Locator =>
  cells(page).filter({ has: page.locator(`time.cal__num[datetime="${day}"]`) });

/**
 * Yıl görünümünde bir güne basar. Geniş ekranda gün kendi yerine götürür; telefonda günler tek tek basılamayacak kadar
 * küçüktür, ayın kartının tamamı o ayı açar.
 */
async function openFromYear(page: Page, isMobile: boolean, day: string): Promise<void> {
  const link = page.locator(`a.cal__day[href$="${day}"]`);
  const card = page.locator(".cal-year .cal-card", { has: link });
  if (isMobile) await card.tap();
  else await card.locator(link).click();
}

/** Bağlantıyla gelinen yer işaretli (:target) ve ekrandadır. */
async function expectTarget(page: Page, id: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`#${id}$`));
  const target = page.locator(`#${id}`);
  await expect(target).toBeInViewport();
  expect(await target.evaluate((element) => element.matches(":target"))).toBe(true);
}

test("ziyaretçi ana sayfadan takvime geçer; günden listeye iner, aylar ve yıllar arasında gezer", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const home = page.locator(HOME_SECTION);
  await expect(home.locator(".cal--mini")).toHaveCount(1);
  await expect(home.locator(".cal-entry")).toHaveCount(4);
  await expectNoHorizontalOverflow(page);
  // Takvim menüde değil, alt bilgidedir.
  await expect(page.locator(".site-nav a[href='/takvim'], .mobile-nav__panel a[href='/takvim']")).toHaveCount(0);
  await expect(page.locator(".site-footer a[href='/takvim']")).toHaveCount(1);

  // Küçük takvimdeki gün, takvim sayfasındaki yerine götürür.
  const first = (await home.locator(".cal-list__day").first().getAttribute("id")) ?? "";
  expect(first).toMatch(/^gun-\d{4}-\d{2}-\d{2}$/);
  await home.locator(`a.cal__day[href$="#${first}"]`).click();
  await expectTarget(page, first);
  await expect(page.locator("h1")).toHaveText("Takvim");
  await expectNoHorizontalOverflow(page);

  // Geniş ekranda kayıtların adı hücrede yazar ve kaydın yerine götürür; telefonda günün kutusu günün yerine.
  const cell = dayCell(page, first.slice(4));
  if (isMobile) {
    await expect(cell.locator(".cal__item").first()).toBeHidden();
    await cell.locator("a.cal__day").tap();
    await expectTarget(page, first);
  } else {
    await expect(cell.locator("a.cal__day")).toBeHidden();
    const item = cell.locator("a.cal__item").first();
    await expect(item.locator(".cal__title")).toHaveText(
      (await page.locator(`#${first} .cal-entry__title`).first().textContent()) ?? "",
    );
    const target = ((await item.getAttribute("href")) ?? "").slice(1);
    await item.click();
    await expectTarget(page, target);
  }

  // Sonraki ay ve geri: gezinme çubuğu her sayfada aynı yerde, ekranın içinde kalır.
  const bar = page.locator(".cal-bar");
  const current = page.url().replace(/#.*$/, "");
  const title = (await bar.locator(".cal-bar__title").textContent()) ?? "";
  await bar.getByRole("link", { name: /^Sonraki ay: / }).click();
  await expect(page).toHaveURL(/\/takvim(\/\d{4}-\d{2})?#takvim$/);
  await expect(bar.locator(".cal-bar__title")).not.toHaveText(title);
  await expect(bar).toBeInViewport();
  await bar.getByRole("link", { name: `Önceki ay: ${title}` }).click();
  await expect(page).toHaveURL(`${current}#takvim`);
  await expect(bar.locator(".cal-bar__title")).toHaveText(title);

  // Yıl görünümü: on iki ay; oradan yine aynı aya dönülür.
  await bar.getByRole("link", { name: "Yıl", exact: true }).click();
  await expect(page).toHaveURL(/\/takvim\/\d{4}#takvim$/);
  await expect(page.locator(".cal-year .cal--mini")).toHaveCount(12);
  await expectNoHorizontalOverflow(page);
  await openFromYear(page, isMobile, first);
  if (isMobile) await expect(page).toHaveURL(`${current}#takvim`);
  else await expectTarget(page, first);
  await expect(bar.locator(".cal-bar__title")).toHaveText(title);
  expect(errors).toEqual([]);
});

test("aylar arasında gezerken “sonraki” oku yer değiştirmez", async ({ page }) => {
  const places = new Set<string>();
  for (let month = 1; month <= 12; month++) {
    await page.goto(`/takvim/2027-${String(month).padStart(2, "0")}`);
    const box = await page.locator(".cal-bar__move > :last-child").boundingBox();
    places.add(`${Math.round(box?.x ?? -1)},${Math.round(box?.y ?? -1)}`);
    await expectNoHorizontalOverflow(page);
  }
  expect([...places]).toHaveLength(1);
});

test("betik kapalıyken de takvim gezilir", async ({ browser, isMobile }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/takvim");
  await page.getByRole("link", { name: "Yıl", exact: true }).click();
  await expect(page.locator(".cal-year .cal--mini")).toHaveCount(12);
  const day = (await page.locator(".cal-year a.cal__day").first().getAttribute("href")) ?? "";
  await openFromYear(page, isMobile, day);
  await expect(page.locator(".cal-list__day").first()).toBeVisible();
  await context.close();
});

test("hoca takvimde boş güne basıp kayıt ekler; ziyaretçi görür, silinince kalkar", async ({
  page,
  browser,
  isMobile,
}, testInfo) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const flash = page.locator(".flash", { hasNotText: /Yerel demo|Takvimde günü geldi/ });

  // Menüden takvime, sonraki aya geçilir (bugün ayın son günüyse de boş gün bulunsun).
  await page.goto("/yonetim/takvim");
  await page.getByRole("link", { name: /^Sonraki ay: / }).click();
  await expectNoHorizontalOverflow(page);
  const empty = table(page)
    .locator("td.cal__cell:not(.cal__cell--on)")
    .filter({ has: page.locator("a.cal__add") });
  const day = (await empty.last().locator("time").getAttribute("datetime")) ?? "";
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Artıya değil, günün kutusunun boş yerine basmak da yeter.
  const box = await dayCell(page, day).boundingBox();
  const position = { x: 8, y: Math.round((box?.height ?? 20) - 8) };
  if (isMobile) await dayCell(page, day).tap({ position });
  else await dayCell(page, day).click({ position });
  await expect(page).toHaveURL(new RegExp(`/yonetim/icerik/takvim/yeni\\?gun=${day}$`));
  await expect(page.locator('input[name="day"]')).toHaveValue(day);

  // Başlık yazılmadan kaydedilmez; seçilen içeriğin adı başlık olur. Yeni form aynı tür ve günle açılır.
  await page.locator('select[name="type_id"]').selectOption({ label: "Ders notu" });
  await page.getByRole("button", { name: "Takvim kaydı ekle" }).click();
  await expect(page.locator(".field__error")).toContainText("Başlık yazın ya da aşağıdan bir içerik seçin.");
  await expectNoHorizontalOverflow(page);
  await page.locator('select[name="content"]').selectOption({ label: "Büyük harflerin kullanımı" });
  await page.getByRole("button", { name: "Kaydet ve yeni kayıt ekle" }).click();
  await expect(flash).toContainText("Aynı türde yeni bir kayıt ekleyebilirsiniz.");
  await expect(page.locator('input[name="day"]')).toHaveValue(day);
  await expect(page.locator('select[name="type_id"] option:checked')).toHaveText("Ders notu");
  const title = `Kitap imzası ${project}`;
  await page.locator('select[name="type_id"]').selectOption({ label: "Kitap" });
  await page.locator('input[name="start_time"]').fill("14:30");
  await page.locator('input[name="title"]').fill(title);
  await page.locator('textarea[name="description"]').fill("Kitapçıda buluşuyoruz.");
  await page.getByRole("button", { name: "Takvim kaydı ekle" }).click();

  // Takvime, kaydın gününe dönülür; gün işaretlidir.
  await expect(page).toHaveURL(new RegExp(`/yonetim/takvim\\?gun=${day}$`));
  await expect(flash).toContainText("Takvim kaydı eklendi.");
  await expect(dayCell(page, day)).toHaveClass(/cal__cell--marked/);
  if (isMobile) {
    await expect(dayCell(page, day).locator(".cal__count")).toHaveText("2");
    await dayCell(page, day).locator("a.cal__day").tap();
    await expectTarget(page, `gun-${day}`);
  } else {
    await expect(dayCell(page, day).locator(".cal__title")).toHaveText(["Büyük harflerin kullanımı", title]);
    await expect(dayCell(page, day).locator(".cal__time")).toHaveText(["14:30"]);
  }
  await expectNoHorizontalOverflow(page);
  const list = page.locator(".calendar-table");
  await expect(list.locator("tr", { hasText: title })).toContainText("14:30");

  // Yıl görünümünde günün kutusunda kayıt sayısı yazar; oradan ayına dönülür.
  await page.getByRole("link", { name: "Yıl", exact: true }).click();
  const small = page.locator(`.cal-year a.cal__day[href="/yonetim/takvim?gun=${day}"]`);
  await expect(small.locator(".cal__count")).toHaveText("2");
  await expectNoHorizontalOverflow(page);
  await openFromYear(page, isMobile, day);
  await expect(dayCell(page, day)).toHaveClass(isMobile ? /cal__cell--on/ : /cal__cell--marked/);

  // Kaydın formundaki "Sitede gör" ziyaretçinin sayfasındaki yerini açar.
  await list.getByRole("link", { name: title }).click();
  const publicPath = (await page.getByRole("link", { name: /^Sitede gör/ }).getAttribute("href")) ?? "";
  expect(publicPath).toMatch(new RegExp(`^/takvim/${day.slice(0, 7)}#kayit-\\d+$`));
  const visitor = await browser.newContext();
  const site = await visitor.newPage();
  await site.goto(publicPath);
  const entry = site.locator(`#${publicPath.split("#")[1]}`);
  await expect(entry.locator(".cal-entry__title")).toHaveText(title);
  await expect(entry.locator(".cal-entry__text")).toHaveText("Kitapçıda buluşuyoruz.");
  await expect(entry).toBeInViewport();
  await expect(
    site.locator(`#gun-${day}`).getByRole("link", { name: /^Notu oku\s*: Büyük harflerin kullanımı$/ }),
  ).toHaveAttribute("href", "/ders-notlari/buyuk-harflerin-kullanimi");

  // İki kayıt da silinir; ziyaretçinin takviminden kalkar.
  for (const name of [title, "Büyük harflerin kullanımı"]) {
    await page.goto(`/yonetim/takvim?gun=${day}`);
    await list.locator(`tr:has(a[href*="/takvim/"])`, { hasText: name }).getByRole("link", { name }).first().click();
    await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
    await expect(page).toHaveURL(new RegExp(`/yonetim/takvim\\?gun=${day}$`));
    await expect(flash).toContainText("silindi");
  }
  await expect(dayCell(page, day)).not.toHaveClass(/cal__cell--on/);
  await site.reload();
  await expect(site.locator(`#gun-${day}`)).toHaveCount(0);
  await visitor.close();
  // Hatalı form (422) tarayıcının konsoluna yazılır; başka hata olmaz.
  expect(errors.filter((error) => !error.includes("422"))).toEqual([]);
});

test("türlerin yedi rengi birbirinden farklıdır; panelde sitenin temasıyla görünür", async ({ page }, testInfo) => {
  /** Etiketin görünüşü: dolgu, yazı ve çerçeve rengi. */
  const look = (tag: Locator) =>
    tag.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.backgroundColor, style.color, style.boxShadow].join(" | ");
    });
  await page.goto("/");
  const sitePaper = await page
    .locator(HOME_SECTION)
    .locator(".cal-card")
    .evaluate((card) => getComputedStyle(card).backgroundColor);
  const deneme = page.locator(HOME_SECTION).locator(".cal-tag.tone-ink").first();
  await expect(deneme).toHaveText("Deneme");
  const siteLook = await look(deneme);

  await signInAdmin(page, testInfo);
  await page.goto("/yonetim/icerik/takvim-turleri/yeni");
  const tags = page.locator(".tone-options .cal-tag");
  await expect(tags).toHaveCount(7);
  const looks = await Promise.all((await tags.all()).map(look));
  expect(new Set(looks).size).toBe(7);
  expect(looks[0]).toBe(siteLook);
  // Renge basınca seçilir.
  await tags.nth(2).click();
  await expect(page.locator('input[name="tone"]:checked')).toHaveValue("highlight");
  await expectNoHorizontalOverflow(page);

  // Tema değişince takvimin renkleri değişir, panelin kendi renkleri değişmez.
  await page.goto("/yonetim/takvim");
  const colours = () =>
    page.evaluate(() => {
      const color = (selector: string) =>
        getComputedStyle(document.querySelector(selector) ?? document.body).backgroundColor;
      return {
        arrow: color(".site-colors a.cal-bar__arrow"),
        card: color(".site-colors .cal-card"),
        body: color("body"),
      };
    });
  const before = await colours();
  expect(before.card).toBe(sitePaper);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "adacayi";
  });
  const after = await colours();
  expect(after.arrow).not.toBe(before.arrow);
  expect(after.body).toBe(before.body);
});
