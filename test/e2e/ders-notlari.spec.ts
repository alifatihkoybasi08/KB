// Ders notları: ana sayfadaki ikiye bölünmüş şerit, masaüstünde yedi bağlantılı menü ve spiral defterdeki kitap
// (İçindekiler, peş peşe akan notlar, çevirme, adresler, sayfalara bölme, kopyalama ve yazdırma koruması). Paneldeki
// düzenleyici: ders-notlari-panel.spec.ts.
//
// Örnek veri (seed/ders-notlari.json): üç kategoride dört not. Kendini Dene'de de yayında soru olduğu için ana sayfa
// şeridi ikiye bölünür ve menüde yedi bağlantı vardır.
import { expect, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, watchErrors } from "./support.ts";

test("ana sayfa şeridi ikiye bölünür: başlık, yazı ve düğmeler aynı hizada; düğme Ders notlarına götürür", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const quizHalf = page.locator('section[aria-labelledby="kendini-dene-bandi-baslik"]');
  const notesHalf = page.locator('section[aria-labelledby="ders-notlari-bandi-baslik"]');
  await expect(quizHalf.locator("h2")).toHaveText("Yazım yanlışını bulabilir misin?");
  await expect(notesHalf.locator("h2")).toHaveText("Ders notlarım");
  // İki yarımın düğmesi aynı türdedir.
  await expect(quizHalf.locator("a.button")).toHaveClass("button button--ink");
  await expect(notesHalf.locator("a.button")).toHaveClass("button button--ink");

  const measured = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
    const quiz = '[aria-labelledby="kendini-dene-bandi-baslik"]';
    const notes = '[aria-labelledby="ders-notlari-bandi-baslik"]';
    return {
      quiz: box(quiz).toJSON() as DOMRect,
      notes: box(notes).toJSON() as DOMRect,
      quizTitle: box(`${quiz} h2`).bottom,
      notesTitle: box(`${notes} h2`).bottom,
      quizText: box(`${quiz} p`).top,
      notesText: box(`${notes} p`).top,
      quizButton: box(`${quiz} .button`).top,
      notesButton: box(`${notes} .button`).top,
    };
  });
  if (isMobile) {
    // Telefonda alt alta: önce Kendini Dene, sonra Ders notları; ikisi de tam genişlikte.
    expect(measured.notes.top).toBeGreaterThan(measured.quiz.bottom);
    expect(Math.abs(measured.notes.width - measured.quiz.width)).toBeLessThanOrEqual(1);
  } else {
    // Masaüstünde yan yana, eşit genişlikte; başlıklar, yazılar ve düğmeler aynı satırda.
    expect(measured.notes.left).toBeGreaterThanOrEqual(measured.quiz.right - 1);
    expect(Math.abs(measured.notes.width - measured.quiz.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(measured.quizTitle - measured.notesTitle)).toBeLessThanOrEqual(1);
    expect(Math.abs(measured.quizText - measured.notesText)).toBeLessThanOrEqual(1);
    expect(Math.abs(measured.quizButton - measured.notesButton)).toBeLessThanOrEqual(1);
  }
  await expectNoHorizontalOverflow(page);

  await notesHalf.getByRole("link", { name: "Ders Notları" }).click();
  await expect(page).toHaveURL(/\/ders-notlari$/);
  await expect(page.locator("h1")).toHaveText("Ders Notları");
  expect(errors).toEqual([]);
});

test("masaüstünde yedi bağlantılı menü: 1120 px'e kadar açılır menü, daha genişte tek satır", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Telefonda menü her zaman açılır paneldedir.");
  for (const width of [961, 1024, 1120]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ders-notlari");
    await expect(page.locator(".site-nav"), `${width}px`).toBeHidden();
    await page.locator("summary.mobile-nav__toggle").click();
    const panel = page.locator(".mobile-nav__panel");
    await expect(panel.getByRole("link", { name: "Ders Notları", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(panel.getByRole("link", { name: "Kendini Dene", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  for (const width of [1121, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ders-notlari");
    await page.evaluate(() => document.fonts.ready);
    const measured = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
      const logo = box(".site-header .logo__signature");
      const nav = box(".site-nav");
      // "Soru sor" düğmesinin yazısının satır sayısı.
      const text = document.createRange();
      text.selectNodeContents(document.querySelector(".site-nav .button") as Node);
      const buttonRows = new Set(Array.from(text.getClientRects(), (rect) => Math.round(rect.top))).size;
      const links = Array.from(document.querySelectorAll(".site-nav__link")).map((link) =>
        Math.round(link.getBoundingClientRect().top),
      );
      return {
        links: links.length,
        rows: new Set(links).size,
        logo: logo?.width ?? 0,
        gap: (nav?.left ?? 0) - (logo?.right ?? 0),
        buttonRows,
        wanted: Math.min(290, Math.max(230, 0.14 * window.innerWidth + 100)),
      };
    });
    expect(measured.links, `${width}px`).toBe(7);
    expect(measured.rows, `${width}px`).toBe(1);
    expect(measured.buttonRows, `${width}px`).toBe(1);
    expect(Math.abs(measured.logo - measured.wanted), `${width}px`).toBeLessThanOrEqual(1);
    expect(measured.gap, `${width}px`).toBeGreaterThanOrEqual(24);
    await expect(page.locator('.site-nav [aria-current="page"]')).toHaveText("Ders Notları");
    await expectNoHorizontalOverflow(page);
  }
});

/**
 * Defterde görünen bağlantıya tıklar. Defterin her sayfası metnin bir kopyasını taşır; bağlantının yalnız açık
 * sayfadaki kopyası görünür (ötekiler sayfa penceresinin dışındadır). O kopyanın üstüne fareyle basılır.
 */
async function clickInBook(page: Page, label: string): Promise<void> {
  const point = await page.evaluate((text) => {
    for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>(".notebook__book a"))) {
      if (link.textContent?.trim() !== text) continue;
      const box = link.getBoundingClientRect();
      const x = box.left + Math.min(box.width, 60) / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && link.contains(hit)) return { x, y };
    }
    return null;
  }, label);
  if (!point) throw new Error(`Defterde görünen "${label}" bağlantısı yok.`);
  await page.mouse.click(point.x, point.y);
}

/** Defterin durum satırı: "Sayfa 1–2 / 25" (iki yana açık) ya da "Sayfa 1 / 25" (tek sayfa). */
function pageStatus(first: number, perView: number, pages: number): string {
  const last = Math.min(pages, first + perView - 1);
  return `Sayfa ${last > first ? `${first}–${last}` : first} / ${pages}`;
}

/** Açık sayfaların ilki ve kitabın sayfa sayısı (durum satırından). */
async function bookStatus(page: Page): Promise<{ first: number; pages: number }> {
  const text = (await page.locator("[data-notebook-status]").textContent()) ?? "";
  const [, first, pages] = /^Sayfa (\d+)(?:–\d+)? \/ (\d+)$/.exec(text) ?? [];
  if (!first || !pages) throw new Error(`Durum satırı okunamadı: ${text}`);
  return { first: Number(first), pages: Number(pages) };
}

async function openBook(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator(".notebook--paged")).toBeVisible();
}

/** Açık bir sayfada görünenler: numarası, üst kenarındaki yazı, orada başlayan ana konu ve notlar, satır sayısı. */
interface OpenPage {
  number: number;
  running: string;
  chapter: string | null;
  topics: string[];
  lines: number;
}

function openPages(page: Page): Promise<OpenPage[]> {
  return page.evaluate(() => {
    const slots = document.querySelectorAll(".notebook__spread > .notebook__page:not(.notebook__page--blank)");
    return Array.from(slots, (slot) => {
      const view = slot.querySelector(".notebook__window")?.getBoundingClientRect() ?? new DOMRect();
      const starts = (node: Element) => {
        const first = node.getClientRects()[0];
        return first !== undefined && first.left >= view.left - 1 && first.left < view.right - 1;
      };
      const shown = (selector: string) => Array.from(slot.querySelectorAll(selector)).filter(starts);
      const range = document.createRange();
      range.selectNodeContents(slot.querySelector(".notebook__flow") as Node);
      const rows = Array.from(range.getClientRects()).filter(
        (part) => part.width > 0 && part.left >= view.left - 1 && part.left < view.right - 1,
      );
      return {
        number: Number(slot.querySelector(".notebook__number")?.textContent),
        running: slot.querySelector(".notebook__running")?.textContent ?? "",
        chapter: shown(".notebook__chapter")[0]?.textContent ?? null,
        topics: shown("[data-topic] > .notebook__title").map(
          (title) => title.parentElement?.getAttribute("data-topic") ?? "",
        ),
        lines: new Set(rows.map((part) => Math.round(part.top))).size,
      };
    });
  });
}

/** İçindekiler'de yazan sayfa numaraları (asıl metinden). */
const listedPages = (page: Page) =>
  page
    .locator("[data-notebook-source] [data-page-of]")
    .evaluateAll((cells) =>
      cells.map((cell) => ({ slug: cell.getAttribute("data-page-of") ?? "", page: Number(cell.textContent) })),
    );

test("notlar tek kitap olarak peş peşe akar: sayfalar baştan sona sayılır, notlar İçindekiler'de yazan sayfada başlar", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openBook(page, "/ders-notlari");
  await expect(page.locator(".notebook")).toHaveClass(isMobile ? /notebook--single/ : /notebook--spread/);
  const listed = await listedPages(page);
  expect(listed.length).toBeGreaterThanOrEqual(4);
  const next = page.getByRole("button", { name: "Sonraki sayfa" });
  const { pages } = await bookStatus(page);

  // Kitap baştan sona çevrilir.
  const seen: OpenPage[] = await openPages(page);
  while (await next.isEnabled()) {
    await next.click();
    seen.push(...(await openPages(page)));
  }
  expect(seen.map((item) => item.number)).toEqual(Array.from({ length: pages }, (_, index) => index + 1));
  // Hiçbir sayfa boş kalmaz; notlar İçindekiler'deki sırayla ve orada yazan sayfada başlar.
  for (const item of seen) expect(item.lines, `${item.number}. sayfa`).toBeGreaterThan(0);
  expect(seen.flatMap((item) => item.topics.map((slug) => ({ slug, page: item.number })))).toEqual(listed);

  const chapters = seen.filter((item) => item.chapter !== null);
  expect(chapters.slice(0, 3).map((item) => item.chapter)).toEqual(["Sözcükte anlam", "Paragraf", "Yazım kuralları"]);
  // Ana konu yeni sayfadan başlar, ilk notu aynı sayfadadır; adı zaten başlıkta olduğu için üst kenar boştur.
  for (const item of chapters) {
    expect(item.topics.length, `${item.number}. sayfa`).toBeGreaterThan(0);
    expect(item.running, `${item.number}. sayfa`).toBe("");
  }
  // İkinci not yeni sayfa açmaz, birincinin ardından sürer.
  const second = seen.find((item) => item.topics.includes("es-ve-zit-anlamli-sozcukler"));
  expect(second?.chapter).toBeNull();
  expect(second?.running).toBe(
    !isMobile && (second?.number ?? 0) % 2 === 1 ? "Sözcükte anlam" : "Eş ve zıt anlamlı sözcükler",
  );
  await expect(page).toHaveTitle("Büyük harflerin kullanımı | Kadir Başar");
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("İçindekiler'deki ad kitabı o sayfada açar; İçindekiler düğmesi ve tarayıcının geri düğmesi geri götürür", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await openBook(page, "/ders-notlari");
  await expect(page.locator("h1")).toHaveText("Ders Notları");
  await expect(page.locator("[data-notebook-source] .notebook-contents h3").first()).toHaveText("Sözcükte anlam");
  const back = page.getByRole("link", { name: "İçindekiler" });
  await expect(back).toBeHidden();
  const perView = isMobile ? 1 : 2;
  const startOf = (listed: { slug: string; page: number }[], slug: string) =>
    listed.find((item) => item.slug === slug)?.page ?? 0;
  const viewOf = (number: number) => number - ((number - 1) % perView);
  const { pages } = await bookStatus(page);
  const start = startOf(await listedPages(page), "es-ve-zit-anlamli-sozcukler");
  // Sayfanın yeniden yüklenmediği bununla anlaşılır.
  await page.evaluate(() => document.documentElement.setAttribute("data-ayni-sayfa", ""));

  await clickInBook(page, "Eş ve zıt anlamlı sözcükler");
  const status = page.locator("[data-notebook-status]");
  await expect(status).toHaveText(pageStatus(viewOf(start), perView, pages));
  await expect(page).toHaveURL(/\/ders-notlari\/es-ve-zit-anlamli-sozcukler$/);
  await expect(page).toHaveTitle("Eş ve zıt anlamlı sözcükler | Kadir Başar");
  await expect(page.locator(".breadcrumb li")).toHaveText(["Ana sayfa", "Ders Notları", "Eş ve zıt anlamlı sözcükler"]);
  // Notun başlığı açık sayfada işaretlenir; asıl metin (ekran okuyucular için) o nottur.
  await expect(page.locator(".notebook__spread > .notebook__page .is-opened").first()).toHaveText(
    "Eş ve zıt anlamlı sözcükler",
  );
  await expect
    .poll(async () => (await openPages(page)).flatMap((item) => item.topics))
    .toContain("es-ve-zit-anlamli-sozcukler");
  const source = page.getByRole("article", { name: "Eş ve zıt anlamlı sözcükler" });
  await expect(source.locator(".notebook__title")).toHaveText("Eş ve zıt anlamlı sözcükler");
  await expect(source.locator(".notebook__category")).toHaveText("Sözcükte anlam");

  // Sayfa çevrilince adres konunun kaçıncı sayfasında olunduğunu gösterir; ok tuşları da çevirir.
  await page.getByRole("button", { name: "Sonraki sayfa" }).click();
  const second = viewOf(start) + perView;
  await expect(status).toHaveText(pageStatus(second, perView, pages));
  await page.keyboard.press("ArrowLeft");
  await expect(status).toHaveText(pageStatus(viewOf(start), perView, pages));
  await page.keyboard.press("ArrowRight");
  await expect(status).toHaveText(pageStatus(second, perView, pages));

  // İçindekiler düğmesi gelinen notun yazılı olduğu sayfayı açar ve adını işaretler; oradan da başına dönülür.
  await expect(back).toBeVisible();
  const here = page.url();
  await back.click();
  await expect(page).toHaveURL(/\/ders-notlari(#sayfa-\d+)?$/);
  await expect(page).toHaveTitle("Ders Notları | Kadir Başar");
  await expect(page.locator(".breadcrumb li")).toHaveText(["Ana sayfa", "Ders Notları"]);
  await expect(page.getByRole("article", { name: "İçindekiler" })).toHaveCount(1);
  await expect(page.locator(".notebook__spread > .notebook__page a.is-opened").first()).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(here);
  await expect(status).toHaveText(pageStatus(second, perView, pages));
  await page.goBack();
  await expect(page).toHaveURL(/\/ders-notlari$/);
  await expect(status).toHaveText(pageStatus(1, perView, pages));
  await expect(back).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-ayni-sayfa"))).toBe(true);
  expect(errors).toEqual([]);
});

test("notun adresi kitabı o konuda açar; #sayfa-N konunun o sayfasını; son sayfada Sonraki sayfa kapalı", async ({
  page,
  isMobile,
}) => {
  await openBook(page, "/ders-notlari/buyuk-harflerin-kullanimi");
  const perView = isMobile ? 1 : 2;
  const { first, pages } = await bookStatus(page);
  expect(first).toBeGreaterThan(perView);
  expect((await openPages(page)).flatMap((item) => item.topics)).toContain("buyuk-harflerin-kullanimi");
  const start = (await openPages(page)).find((item) => item.topics.includes("buyuk-harflerin-kullanimi"))?.number ?? 0;
  const status = page.locator("[data-notebook-status]");

  // Konunun ikinci sayfası; adres konunun dışına taşarsa son sayfası.
  await page.goto("/ders-notlari/buyuk-harflerin-kullanimi#sayfa-2");
  await page.reload();
  const secondView = start + 1 - (start % perView);
  await expect(status).toHaveText(pageStatus(secondView, perView, pages));
  await page.goto("/ders-notlari/buyuk-harflerin-kullanimi#sayfa-99");
  await expect.poll(async () => (await bookStatus(page)).first).toBeGreaterThanOrEqual(secondView);

  // Sayfadaki başka bir bağlantı ("İçeriğe geç") kitabın yerini değiştirmez.
  const before = await status.textContent();
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#icerik$/);
  await expect(status).toHaveText(before ?? "");

  const next = page.getByRole("button", { name: "Sonraki sayfa" });
  for (let turn = 0; turn < pages && (await next.isEnabled()); turn += 1) await next.click();
  await expect(next).toBeDisabled();
  await expect(status).toHaveText(new RegExp(`${pages} / ${pages}$`));
});

test("klavye: İçindekiler'deki bağlantıya gelince defter o sayfayı açıp işaretler, Enter notu açar", async ({
  page,
}) => {
  await openBook(page, "/ders-notlari");
  const link = page.locator("[data-notebook-source]").getByRole("link", { name: "Büyük harflerin kullanımı" });
  await link.focus();
  await expect(page.locator(".notebook__spread > .notebook__page a.is-focused").first()).toHaveText(
    "Büyük harflerin kullanımı",
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/ders-notlari\/buyuk-harflerin-kullanimi$/);
  // Odak açılan notun metnine geçer.
  await expect(page.getByRole("article", { name: "Büyük harflerin kullanımı" })).toBeFocused();
  await expect(page.locator(".notebook__flow a.is-focused")).toHaveCount(0);
});

test("ekranın boyu değişince okunan yer açık kalır", async ({ page, isMobile }) => {
  test.skip(isMobile, "Masaüstünde pencere daraltılır.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Uzun bölüm: pencere daralınca tarayıcı, artık daha kısa olan yazının sonuna kayar. Bu, sayfa çevirme sayılmamalı.
  await openNoteWith(page, Array.from({ length: 500 }, (_, index) => `<p>${index + 1}. örnek cümle.</p>`).join(""));
  await page.goto("/ders-notlari/paragrafta-ana-dusunce#sayfa-27");
  await expect.poll(async () => (await bookStatus(page)).first).toBeGreaterThan(25);
  // Sol sayfada başlayan ilk cümle: okunan yerin işareti.
  const text = await page.evaluate((note) => {
    const slot = document.querySelector(".notebook__spread > .notebook__page");
    const view = slot?.querySelector(".notebook__window")?.getBoundingClientRect() ?? new DOMRect();
    const lines = Array.from(slot?.querySelectorAll(`${note} p`) ?? []);
    return lines.find((line) => line.getBoundingClientRect().left >= view.left - 1)?.textContent ?? "";
  }, LONG_NOTE);
  expect(Number.parseInt(text, 10)).toBeGreaterThan(350);
  const isShown = () =>
    page.evaluate((wanted) => {
      const slots = document.querySelectorAll(".notebook__spread > .notebook__page");
      return Array.from(slots).some((slot) => {
        const view = slot.querySelector(".notebook__window")?.getBoundingClientRect() ?? new DOMRect();
        return Array.from(slot.querySelectorAll("p")).some((line) => {
          const { left } = line.getBoundingClientRect();
          return line.textContent === wanted && left >= view.left - 1 && left < view.right - 1;
        });
      });
    }, text);
  const notebook = page.locator(".notebook");
  const status = page.locator("[data-notebook-status]");
  const before = (await status.textContent()) ?? "";
  // Okunan yer, sayfa yerine oturunca not edilir.
  await page.waitForTimeout(500);
  for (const [width, height, mode] of [
    [860, 720, /notebook--single/],
    [420, 720, /notebook--single/],
    [1280, 720, /notebook--spread/],
  ] as const) {
    const was = (await status.textContent()) ?? "";
    await page.setViewportSize({ width, height });
    await expect(notebook).toHaveClass(mode);
    // Sayfa sayısı değişince ölçme bitmiştir (420'de satırlar yine tek satırdır, sayı aynı kalabilir: süre beklenir).
    if (width !== 420) await expect(status).not.toHaveText(was);
    await page.waitForTimeout(400);
    await expect.poll(isShown, { message: `${width} piksel` }).toBe(true);
  }
  await expect(status).toHaveText(before);
});

test("kitabın metni alınamazsa defterde yalnız o not vardır, bağlantılar sayfayı yükler", async ({ page }) => {
  await page.route("**/api/ders-notlari/**", (route) => route.abort());
  await openBook(page, "/ders-notlari/buyuk-harflerin-kullanimi");
  expect((await bookStatus(page)).first).toBe(1);
  await expect(page.locator(".notebook__flow").first().locator(".notebook__title")).toHaveText(
    "Büyük harflerin kullanımı",
  );
  await page.getByRole("link", { name: "İçindekiler" }).click();
  await expect(page).toHaveURL(/\/ders-notlari$/);
  await expect(page.locator("h1")).toHaveText("Ders Notları");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  // Kitap ölçülemediği için sayfa numarası da yoktur.
  await expect(page.locator("[data-notebook-source] [data-page-of]").first()).toHaveText("");
  await clickInBook(page, "Gerçek, yan ve mecaz anlam");
  await expect(page).toHaveURL(/\/ders-notlari\/gercek-yan-mecaz-anlam$/);
  await expect(page.locator("h1")).toHaveText("Gerçek, yan ve mecaz anlam");
});

test("defterde metin seçilemez; kopyalama, sağ tık, sürükleme, kaydetme ve yazdırma kapalı", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/ders-notlari/paragrafta-ana-dusunce");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(page.locator(".notebook__book")).toHaveCSS("user-select", "none");
  const prevented = await page.evaluate(() => {
    const root = document.querySelector("[data-notebook]") as HTMLElement;
    const fire = (target: EventTarget, event: Event) => {
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const copy = () => new ClipboardEvent("copy", { bubbles: true, cancelable: true });
    const selection = document.getSelection() as Selection;
    selection.selectAllChildren(root.querySelector(".notebook__text") as Node);
    const copyNote = fire(document, copy());
    // Sayfanın başka yerinden kopyalamak serbesttir.
    selection.selectAllChildren(document.querySelector(".site-footer") as Node);
    const copyFooter = fire(document, copy());
    selection.removeAllRanges();
    const key = (letter: string) =>
      new KeyboardEvent("keydown", { key: letter, ctrlKey: true, bubbles: true, cancelable: true });
    return {
      copyNote,
      copyFooter,
      contextmenu: fire(root, new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
      dragstart: fire(
        root.querySelector("img") as HTMLElement,
        new DragEvent("dragstart", { bubbles: true, cancelable: true }),
      ),
      print: fire(document, key("p")),
      save: fire(document, key("s")),
    };
  });
  expect(prevented).toEqual({
    copyNote: true,
    copyFooter: false,
    contextmenu: true,
    dragstart: true,
    print: true,
    save: true,
  });

  // Tarayıcının menüsünden yazdırılsa da sayfanın yerine yalnız uyarı çıkar.
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-guard")).toHaveText("Ders notları yazdırılamaz. Notları sitede okuyabilirsiniz.");
  await expect(page.locator(".print-guard")).toBeVisible();
  await expect(page.locator("main")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(page.locator(".print-guard")).toBeHidden();
  expect(errors).toEqual([]);
});

test("“Düz yazı” el yazısı yerine sitenin yazı tipini gösterir; tercih bu tarayıcıda saklanır", async ({ page }) => {
  await page.goto("/ders-notlari/paragrafta-ana-dusunce");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  const notebook = page.locator(".notebook");
  await expect(notebook).not.toHaveClass(/notebook--plain/);
  await page.getByRole("button", { name: "Düz yazı" }).click();
  await expect(notebook).toHaveClass(/notebook--plain/);
  await expect(page.getByRole("button", { name: "El yazısı" })).toBeVisible();
  // Sayfalar yeniden bölünür, açık olan not açık kalır.
  await expect
    .poll(async () => (await openPages(page)).flatMap((item) => item.topics))
    .toContain("paragrafta-ana-dusunce");
  await expect(page).toHaveURL(/\/ders-notlari\/paragrafta-ana-dusunce$/);
  await page.reload();
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(notebook).toHaveClass(/notebook--plain/);
  await page.getByRole("button", { name: "El yazısı" }).click();
  await expect(notebook).not.toHaveClass(/notebook--plain/);
});

// ---------------------------------------------------------------------------------------------------
// Uzun notların sayfalara bölünmesi. Örnek notlarda uzun tablo, uzun liste ve çok satırlı başlık yoktur: notun metni
// sunucunun yanıtlarında (not sayfası ve kitabın metni) değiştirilir, kalanı olduğu gibi kalır.

/** Metni değiştirilen not; kategorisinin ilk notudur, yeni sayfanın başında başlar. */
const LONG_NOTE = 'article[data-topic="paragrafta-ana-dusunce"]';

async function openNoteWith(page: Page, body: string): Promise<void> {
  await page.unrouteAll();
  const rewrite = async (url: string, pattern: RegExp) => {
    await page.route(url, async (route) => {
      const response = await route.fetch();
      const original = await response.text();
      const changed = original.replace(pattern, (_whole, open: string, close: string) => `${open}${body}${close}`);
      expect(changed).not.toBe(original);
      await route.fulfill({ response, body: changed });
    });
  };
  await rewrite(
    "**/ders-notlari/paragrafta-ana-dusunce",
    /(<h1 class="notebook__title">.*?<\/h1>).*?(<\/div><\/article>)/s,
  );
  await rewrite(
    "**/api/ders-notlari/**",
    /(data-topic="paragrafta-ana-dusunce"><h3 class="notebook__title">.*?<\/h3>).*?(<\/article>)/s,
  );
  await openBook(page, "/ders-notlari/paragrafta-ana-dusunce");
}

/** Bir öğenin sayfalardaki parçaları: bölümünün kaçıncı sayfasında, kaçıncı satırda (ikisi de 0'dan), ne genişlikte. */
interface Place {
  page: number;
  line: number;
  width: number;
}

/** Defterin ölçüsü ve seçilen öğelerin yerleri (açık sayfalardan, o öğelerin bölümünü gösterenindeki kopyada). */
function measureBook(page: Page, selector: string) {
  return page.evaluate((wanted) => {
    const flows = document.querySelectorAll<HTMLElement>(".notebook__spread > .notebook__page .notebook__flow");
    const flow = Array.from(flows).find((node) => node.querySelector(wanted));
    if (!flow) throw new Error(`Açık sayfaların bölümünde yok: ${wanted}`);
    const style = getComputedStyle(flow);
    const size = (value: string) => Number.parseFloat(value) || 0;
    const box = flow.getBoundingClientRect();
    const line = size(style.lineHeight);
    const column = flow.clientWidth - size(style.paddingLeft) - size(style.paddingRight);
    const step = column + size(style.columnGap);
    const left = box.left + size(style.paddingLeft);
    const top = box.top + size(style.paddingTop);
    return {
      column,
      linesPerPage: Math.round((flow.clientHeight - size(style.paddingTop)) / line),
      places: Array.from(flow.querySelectorAll(wanted), (node) =>
        Array.from(
          node.getClientRects(),
          (part): Place => ({
            page: Math.floor((part.left - left + 1) / step),
            line: Math.round((part.top - top) / line),
            width: part.width,
          }),
        ),
      ),
    };
  }, selector);
}

const listItems = (count: number, label: string) =>
  Array.from({ length: count }, (_, index) => `<li>${label} ${index + 1}</li>`).join("");

test("uzun tablo sayfalara bölünür: sığıyorsa küçültülmez, başlık satırı her sayfada yinelenir; sığmayan küçültülür", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const rows = Array.from({ length: 70 }, (_, index) => `<tr><td>yanlış ${index}</td><td>doğru ${index}</td></tr>`);
  const header = "<thead><tr><th>Hatalı yazım</th><th>Doğru yazım</th></tr></thead>";
  const wideRow = `<tr>${"<td>karşılaştırılamayanlardan</td>".repeat(4)}</tr>`;
  await openNoteWith(
    page,
    `<p>Uzun tablo.</p><table>${header}<tbody>${rows.join("")}</tbody></table>` +
      `<p>Geniş tablo.</p><table><tbody>${wideRow}</tbody></table>`,
  );
  const tables = await measureBook(page, `${LONG_NOTE} table`);
  const heads = await measureBook(page, `${LONG_NOTE} thead`);
  const [long = [], wide = []] = tables.places;
  // Tablo ilk sayfada başlar, en az üç sayfa sürer. Başlık satırı her parçada vardır (Chromium yinelenen satırın yerini
  // hep ilk sayfada bildirir; burada yalnız sayısına bakılır).
  expect(long[0]?.page).toBe(0);
  expect(long.length).toBeGreaterThanOrEqual(3);
  expect(heads.places[0]).toHaveLength(long.length);
  for (const part of [...long, ...wide]) expect(part.width).toBeLessThanOrEqual(tables.column + 1);
  const levels = await page
    .locator(`.notebook__spread > .notebook__page ${LONG_NOTE}`)
    .first()
    .locator("table")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.sik ?? null));
  expect(levels).toEqual([null, expect.stringMatching(/^[123]$/)]);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("pencerenin genişliği kesirliyken uzun bölümün son sayfalarında da yazı yerindedir", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Genişlik masaüstünde seçilir.");
  await page.setViewportSize({ width: 640, height: 750 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openNoteWith(page, Array.from({ length: 500 }, (_, index) => `<p>${index + 1}. örnek cümle.</p>`).join(""));
  // Sayfanın soldan kayması: orada başlayan ilk paragrafın yeri ile pencerenin iç kenarı arasındaki fark.
  const shift = () =>
    page.evaluate((note) => {
      const slot = document.querySelector(".notebook__spread > .notebook__page");
      const view = slot?.querySelector(".notebook__window")?.getBoundingClientRect() ?? new DOMRect();
      const flow = slot?.querySelector(".notebook__flow");
      const indent = flow ? Number.parseFloat(getComputedStyle(flow).paddingLeft) : 0;
      const lines = Array.from(slot?.querySelectorAll(`${note} p`) ?? [], (line) => line.getBoundingClientRect().left);
      const left = lines.find((value) => value > view.left - 20 && value < view.right) ?? Number.NaN;
      return { fraction: view.width % 1, shift: Math.abs(left - view.left - indent) };
    }, LONG_NOTE);
  // Ölçünün kesirli olduğu bir genişlikte denenir; değilse bu test bir şey göstermez.
  expect((await shift()).fraction).toBeGreaterThan(0.05);
  const { first } = await bookStatus(page);
  await page.goto(`/ders-notlari/paragrafta-ana-dusunce#sayfa-28`);
  await expect.poll(async () => (await bookStatus(page)).first).toBe(first + 27);
  expect((await shift()).shift).toBeLessThan(1);
});

test("hücrelerinde liste olan tek satırlık uzun tablo ilk sayfada başlar, sayfadan sayfaya bölünür", async ({
  page,
}) => {
  const cell = (label: string) => `<td><ul>${listItems(40, label)}</ul></td>`;
  await openNoteWith(page, `<p>Giriş.</p><table><tbody><tr>${cell("sol")}${cell("sağ")}</tr></tbody></table>`);
  const { places } = await measureBook(page, `${LONG_NOTE} table`);
  expect(places[0]?.[0]?.page).toBe(0);
  expect(places[0]?.length).toBeGreaterThanOrEqual(2);
});

test("çok satırlı başlık iki sayfaya bölünmez, ardından gelen satırdan da ayrılmaz", async ({ page }) => {
  const title = "Bu başlık bir satıra sığmaz, telefonda dört satır sürer; yine de baştan sona aynı sayfada okunur";
  // Başlıklar sayfanın değişik satırlarına denk gelsin diye her birinin önünde bir öncekinden bir çok satır vardır.
  const parts = Array.from(
    { length: 22 },
    (_, index) => `${"<p>Satır.</p>".repeat(index)}<h2>${title}</h2><p class="orta">Ardından gelen satır.</p>`,
  );
  await openNoteWith(page, parts.join(""));
  const headings = await measureBook(page, `${LONG_NOTE} h2`);
  const following = await measureBook(page, `${LONG_NOTE} h2 + p`);
  expect(headings.places).toHaveLength(22);
  expect(headings.places.map((pieces) => pieces.length)).toEqual(Array(22).fill(1));
  expect(following.places.map((pieces) => pieces[0]?.page)).toEqual(headings.places.map((pieces) => pieces[0]?.page));
});

test("uzun İçindekiler'de notun adı ile açıklaması, kategori ile ilk notu ayrı sayfalara düşmez", async ({ page }) => {
  // İçindekiler'deki kategoriler sekiz kez yinelenir: örnek veride üç kategori, dört not. Panel testleri not eklemiş
  // olabilir; sayılar bu yüzden en az olarak denetlenir. Notların kısa açıklaması panelden açılmış gibidir.
  const rewrite = async (url: string, change: (html: string) => string) => {
    await page.route(url, async (route) => {
      const response = await route.fetch();
      const original = await response.text();
      const changed = change(original);
      expect(changed).not.toBe(original);
      await route.fulfill({ response, body: changed });
    });
  };
  await rewrite("**/ders-notlari", (html) => html.replace('"notebook notebook--brief"', '"notebook"'));
  await rewrite("**/api/ders-notlari/**", (html) =>
    html.replace(/<section class="notebook-contents">.*<\/section>(?=<\/section><section data-name)/s, (list) =>
      list.repeat(8),
    ),
  );
  await openBook(page, "/ders-notlari");
  const pagesOf = async (selector: string) =>
    (await measureBook(page, selector)).places.map((pieces) => pieces.map((piece) => piece.page));
  const notes = await pagesOf(".notebook-contents__list > li");
  expect(notes.length).toBeGreaterThanOrEqual(32);
  expect(notes.every((pages) => pages.length === 1)).toBe(true);
  // Notun sayfa numarası adıyla aynı sayfada ve aynı satırdadır.
  const names = (await measureBook(page, ".notebook-contents__list > li > a")).places.map((pieces) => pieces[0]);
  const numbers = (await measureBook(page, ".notebook-contents__page")).places.map((pieces) => pieces[0]);
  expect(numbers.map((piece) => [piece?.page, piece?.line])).toEqual(names.map((piece) => [piece?.page, piece?.line]));
  const summaries = await pagesOf(".notebook-contents__summary");
  expect(summaries.length).toBeGreaterThanOrEqual(32);
  expect(summaries.map((pages) => pages[0])).toEqual(
    (await pagesOf(".notebook-contents__list > li:has(> .notebook-contents__summary)")).map((pages) => pages[0]),
  );
  const categories = await pagesOf(".notebook-contents > h3");
  expect(categories.length).toBeGreaterThanOrEqual(24);
  expect(categories.at(-1)?.[0]).toBeGreaterThan(3);
  expect(await pagesOf(".notebook-contents__list > li:first-child")).toEqual(categories);
  const descriptions = await pagesOf(".notebook-contents > .notebook__aside");
  expect(descriptions.length).toBeGreaterThanOrEqual(24);
  expect(descriptions).toEqual(await pagesOf(".notebook-contents:has(> .notebook__aside) > h3"));
});

test("telefonda parmakla kaydırmak sayfayı çevirir; sayfa iki parmakla büyütülmüşken çevirmez", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Dokunmatik ekran gerekir.");
  await openBook(page, "/ders-notlari/gercek-yan-mecaz-anlam");
  const status = page.locator("[data-notebook-status]");
  const { first, pages } = await bookStatus(page);
  // Dokunuşun defterin içinde başladığı ve o andaki büyütme sayfada kaydedilir (test boşa geçmesin).
  await page.evaluate(() => {
    document.addEventListener(
      "touchstart",
      (event) => {
        const inside = event.target instanceof Element && event.target.closest(".notebook__book") !== null;
        document.documentElement.dataset.touch = `${inside} ${Math.round(window.visualViewport?.scale ?? 0)}`;
      },
      { passive: true },
    );
  });
  const cdp = await page.context().newCDPSession(page);
  // Dokunma noktaları ekranda görünen kısmın pikseliyle verilir: 2 kat büyütülünce görünen genişlik yarıya iner.
  const swipeLeft = async () => {
    const { width, y } = await page.evaluate(() => {
      const view = window.visualViewport;
      const box = document.querySelector(".notebook__book")?.getBoundingClientRect();
      if (!view || !box) throw new Error("Defter yok.");
      const top = Math.max(box.top, view.offsetTop);
      const bottom = Math.min(box.bottom, view.offsetTop + view.height);
      return { width: view.width, y: (top + bottom) / 2 - view.offsetTop };
    });
    const [start = 0, ...rest] = [0.8, 0.65, 0.5, 0.35].map((ratio) => ratio * width);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: start, y }] });
    for (const x of rest) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const touch = () => page.evaluate(() => document.documentElement.dataset.touch);

  await swipeLeft();
  expect(await touch()).toBe("true 1");
  await expect(status).toHaveText(pageStatus(first + 1, 1, pages));

  // Büyütülmüşken parmak görüntüyü gezdirir. Görüntü sağ kenara dayandıktan sonra da sayfa çevrilmez: parmak artık
  // görüntüyle birlikte gitmez, betik onu kaydırma sanabilirdi.
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  for (let swipe = 0; swipe < 6; swipe += 1) {
    await swipeLeft();
    expect(await touch()).toBe("true 2");
  }
  const room = await page.evaluate(() => {
    const view = window.visualViewport;
    return view ? window.innerWidth - view.offsetLeft - view.width : null;
  });
  expect(room).toBeCloseTo(0, 0);
  await expect(status).toHaveText(pageStatus(first + 1, 1, pages));

  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await swipeLeft();
  expect(await touch()).toBe("true 1");
  await expect(status).toHaveText(pageStatus(first + 2, 1, pages));
});
