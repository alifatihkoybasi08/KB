// Ders notları: ana sayfadaki ikiye bölünmüş şerit ve masaüstünde yedi bağlantılı menü.
//
// Örnek veri (seed/ders-notlari.json): üç kategoride dört not. Kendini Dene'de de yayında soru olduğu için ana sayfa
// şeridi ikiye bölünür ve menüde yedi bağlantı vardır.
import { expect, test } from "@playwright/test";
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
