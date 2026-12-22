// Erişilebilirlik: sitenin ve panelin bağlantıyla ulaşılan bütün sayfaları gezilir. Her sayfada tek bir h1 vardır,
// başlık sırası atlanmaz (ekran okuyucular sayfayı başlıklardan gezer), form alanlarının adı vardır ve tuzak alan
// ekran okuyucuya görünmez.
import { expect, type Page, test } from "@playwright/test";
import { signInAdmin } from "./support.ts";

/** Sayfanın sorunları: başlık sırası ve adı olmayan form alanları (görünmeyen alanlar dahil). */
async function audit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    // Ekran okuyucunun okuduğu başlıklar: görünmeyen ("visually-hidden") başlıklar sayılır; ekran okuyucudan gizlenen
    // kopyalar (ör. ders notu defterinin sayfaları, aria-hidden) sayılmaz.
    const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
      .filter((element) => element.checkVisibility() && !element.closest('[aria-hidden="true"]'))
      .map((element) => ({
        level: Number(element.tagName.slice(1)),
        text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50),
      }));
    const h1 = headings.filter((heading) => heading.level === 1).length;
    if (h1 !== 1) problems.push(`${h1} tane h1`);
    let previous = 0;
    for (const heading of headings) {
      if (previous && heading.level > previous + 1) {
        problems.push(`h${previous}'den h${heading.level}'e atlama (${heading.text})`);
      }
      previous = heading.level;
    }
    for (const element of document.querySelectorAll("input,select,textarea")) {
      const input = element as HTMLInputElement;
      if (["hidden", "submit", "button", "reset", "image"].includes(input.type)) continue;
      const named =
        (input.labels?.length ?? 0) > 0 ||
        input.getAttribute("aria-label") ||
        input.getAttribute("aria-labelledby") ||
        input.title;
      if (!named) problems.push(`adı olmayan alan: ${input.name || "(adsız)"}#${input.id}`);
    }
    return problems;
  });
}

/** Başlangıç sayfalarından bağlantıları izleyerek gezer; her sayfanın sorunlarını adresiyle döndürür. */
async function crawl(page: Page, start: string[], allow: (path: string) => boolean, limit: number) {
  const seen = new Set<string>();
  const queue = [...start];
  const problems: string[] = [];
  while (queue.length > 0 && seen.size < limit) {
    const path = queue.shift() as string;
    if (seen.has(path)) continue;
    seen.add(path);
    const response = await page.goto(path, { waitUntil: "domcontentloaded" });
    if (!response || !(response.headers()["content-type"] ?? "").includes("text/html")) continue;
    for (const problem of await audit(page)) problems.push(`${path}: ${problem}`);
    const links = await page.$$eval("a[href]", (anchors) => anchors.map((anchor) => anchor.getAttribute("href") ?? ""));
    for (const href of links) {
      if (!href.startsWith("/") || href.startsWith("//")) continue;
      const clean = href.split("#")[0] as string;
      if (clean && allow(clean) && !seen.has(clean)) queue.push(clean);
    }
  }
  return { visited: seen.size, problems };
}

test("sitenin sayfalarında başlık sırası atlanmaz, alanların adı vardır; tuzak alan ekran okuyucuya görünmez", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { visited, problems } = await crawl(
    page,
    ["/", "/kvkk", "/iletisim", "/soru-sor", "/soru-takip", "/sorularim", "/yorum-takip"],
    (path) => !/^\/(yonetim|assets|medya|ses|video\/|api|cikis)/.test(path) && !path.includes("rss"),
    300,
  );
  expect(visited).toBeGreaterThan(30);
  expect(problems).toEqual([]);

  // Tuzak alan (botlar için) formda durur ama ekran okuyucuya ve klavyeye görünmez.
  await page.goto("/iletisim");
  const form = page.locator("form").filter({ has: page.locator('input[name="web_sitesi"]') });
  await expect(form.locator('input[name="web_sitesi"]')).toHaveAttribute("tabindex", "-1");
  await expect(page.getByRole("textbox", { name: /Web siteniz/ })).toHaveCount(0);
  expect(await form.ariaSnapshot()).not.toContain("Web siteniz");
});

test("panelin sayfalarında başlık sırası atlanmaz ve alanların adı vardır", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await signInAdmin(page, testInfo);
  // Takvimin her günü, ayı ve yılı ayrı bağlantıdır (yüzlerce): biri örnek olarak gezilir, ötekiler izlenmez.
  const year = new Date().getFullYear() + 1;
  const { visited, problems } = await crawl(
    page,
    [
      "/yonetim",
      "/yonetim/kilavuz",
      `/yonetim/takvim?yil=${year}`,
      `/yonetim/takvim?gun=${year}-01-15`,
      `/yonetim/icerik/takvim/yeni?gun=${year}-01-15`,
    ],
    (path) => path.startsWith("/yonetim") && !/cikis|indir|disa-aktar|\.csv|\.json|[?&](?:gun|ay|yil)=/.test(path),
    500,
  );
  expect(visited).toBeGreaterThan(50);
  expect(problems).toEqual([]);
});
