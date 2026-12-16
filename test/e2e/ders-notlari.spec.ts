// Ders notları: ana sayfadaki ikiye bölünmüş şerit, masaüstünde yedi bağlantılı menü, İçindekiler ve spiral defter
// (sayfalara bölme, çevirme, kopyalama ve yazdırma koruması). Paneldeki düzenleyici: ders-notlari-panel.spec.ts.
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

/** Defterin durum satırı: "Sayfa 1–2 / 5" (iki yana açık) ya da "Sayfa 1 / 5" (tek sayfa). */
function pageStatus(first: number, perView: number, pages: number): string {
  const last = Math.min(pages, first + perView - 1);
  return `Sayfa ${last > first ? `${first}–${last}` : first} / ${pages}`;
}

test("İçindekiler'den açılan not deftere bölünür; düğmeyle ve klavyeyle çevrilir, adres sayfayı gösterir", async ({
  page,
  isMobile,
}) => {
  const errors = watchErrors(page);
  await page.goto("/ders-notlari");
  await expect(page.locator("h1")).toHaveText("Ders Notları");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(page.locator("[data-notebook-source] .notebook-contents h3")).toHaveText([
    "Sözcükte anlam",
    "Paragraf",
    "Yazım kuralları",
  ]);
  await clickInBook(page, "Gerçek, yan ve mecaz anlam");
  await expect(page).toHaveURL(/\/ders-notlari\/gercek-yan-mecaz-anlam$/);
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(page.locator(".notebook")).toHaveClass(isMobile ? /notebook--single/ : /notebook--spread/);

  const status = page.locator("[data-notebook-status]");
  const previous = page.getByRole("button", { name: "Önceki sayfa" });
  const next = page.getByRole("button", { name: "Sonraki sayfa" });
  const perView = isMobile ? 1 : 2;
  const pages = Number(/\/ (\d+)$/.exec((await status.textContent()) ?? "")?.[1] ?? 0);
  expect(pages).toBeGreaterThan(perView);
  await expect(status).toHaveText(pageStatus(1, perView, pages));
  await expect(previous).toBeDisabled();

  await next.click();
  await expect(status).toHaveText(pageStatus(1 + perView, perView, pages));
  await expect(page).toHaveURL(new RegExp(`#sayfa-${1 + perView}$`));
  await expect(previous).toBeEnabled();
  await page.keyboard.press("ArrowLeft");
  await expect(status).toHaveText(pageStatus(1, perView, pages));
  await expect(page).toHaveURL(/\/gercek-yan-mecaz-anlam$/);
  await page.keyboard.press("ArrowRight");
  await expect(status).toHaveText(pageStatus(1 + perView, perView, pages));

  // Adresteki #sayfa-N o sayfayı açar; son sayfada "Sonraki sayfa" kapalıdır.
  await page.goto(`/ders-notlari/gercek-yan-mecaz-anlam#sayfa-${pages}`);
  await page.reload();
  const lastFirst = pages - ((pages - 1) % perView);
  await expect(status).toHaveText(pageStatus(lastFirst, perView, pages));
  await expect(next).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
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
  await page.reload();
  await expect(page.locator(".notebook--paged")).toBeVisible();
  await expect(notebook).toHaveClass(/notebook--plain/);
  await page.getByRole("button", { name: "El yazısı" }).click();
  await expect(notebook).not.toHaveClass(/notebook--plain/);
});
