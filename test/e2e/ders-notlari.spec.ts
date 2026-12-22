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

// ---------------------------------------------------------------------------------------------------
// Uzun notların sayfalara bölünmesi. Örnek notlarda uzun tablo, uzun liste ve çok satırlı başlık yoktur: notun metni
// sunucunun yanıtında değiştirilir, sayfanın geri kalanı olduğu gibi kalır.

async function openNoteWith(page: Page, body: string): Promise<void> {
  await page.unrouteAll();
  await page.route("**/ders-notlari/paragrafta-ana-dusunce", async (route) => {
    const response = await route.fetch();
    const original = await response.text();
    const changed = original.replace(
      /(<div class="notebook__body">).*?(<\/div><footer class="notebook__end">)/s,
      (_whole, open: string, close: string) => `${open}${body}${close}`,
    );
    expect(changed).not.toBe(original);
    await route.fulfill({ response, body: changed });
  });
  await page.goto("/ders-notlari/paragrafta-ana-dusunce");
  await expect(page.locator(".notebook--paged")).toBeVisible();
}

/** Bir öğenin sayfalardaki parçaları: kaçıncı sayfada, sayfanın kaçıncı satırında (ikisi de 0'dan), ne genişlikte. */
interface Place {
  page: number;
  line: number;
  width: number;
}

/** Defterin ölçüsü ve seçilen öğelerin yerleri (ilk sayfa yuvasındaki kopyada; ötekiler onunla aynıdır). */
function measureBook(page: Page, selector: string) {
  return page.evaluate((wanted) => {
    const flow = document.querySelector<HTMLElement>(".notebook__flow");
    if (!flow) throw new Error("Defter kurulmamış.");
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
  const tables = await measureBook(page, "table");
  const heads = await measureBook(page, "thead");
  const [long = [], wide = []] = tables.places;
  // Tablo ilk sayfada başlar, en az üç sayfa sürer. Başlık satırı her parçada vardır (Chromium yinelenen satırın yerini
  // hep ilk sayfada bildirir; burada yalnız sayısına bakılır).
  expect(long[0]?.page).toBe(0);
  expect(long.length).toBeGreaterThanOrEqual(3);
  expect(heads.places[0]).toHaveLength(long.length);
  for (const part of [...long, ...wide]) expect(part.width).toBeLessThanOrEqual(tables.column + 1);
  const levels = await page
    .locator(".notebook__flow")
    .first()
    .locator("table")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.sik ?? null));
  expect(levels).toEqual([null, expect.stringMatching(/^[123]$/)]);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("hücrelerinde liste olan tek satırlık uzun tablo ilk sayfada başlar, sayfadan sayfaya bölünür", async ({
  page,
}) => {
  const cell = (label: string) => `<td><ul>${listItems(40, label)}</ul></td>`;
  await openNoteWith(page, `<p>Giriş.</p><table><tbody><tr>${cell("sol")}${cell("sağ")}</tr></tbody></table>`);
  const { places } = await measureBook(page, "table");
  expect(places[0]?.[0]?.page).toBe(0);
  expect(places[0]?.length).toBeGreaterThanOrEqual(2);
});

test("notun sonundaki bağlantılar son sayfada tek başına kalmaz", async ({ page }) => {
  const list = (count: number) => `<p>Giriş.</p><ul>${listItems(count, "madde")}</ul>`;
  await openNoteWith(page, list(30));
  const first = await measureBook(page, ".notebook__body > ul > li");
  const lastLine = first.places.at(-1)?.at(-1)?.line ?? 0;
  // Son maddesi sayfanın son satırına denk gelen liste: bağlantılar için sayfada yer kalmaz.
  const full = 30 + first.linesPerPage - 1 - lastLine;
  for (const count of [full - 2, full - 1, full]) {
    await openNoteWith(page, list(count));
    const items = await measureBook(page, ".notebook__body > ul > li");
    const links = await measureBook(page, ".notebook__end a");
    expect(items.places, `${count} madde`).toHaveLength(count);
    const lastPage = items.places.at(-1)?.at(-1)?.page;
    expect(lastPage, `${count} madde`).toBeGreaterThan(0);
    for (const link of links.places.flat()) expect(link.page, `${count} madde`).toBe(lastPage);
    // Listenin kutusu yok sayılırken maddeler yerinde kalır: ilk madde ile son madde aynı girintidedir.
    expect(items.places.at(-1)?.[0]?.width).toBeCloseTo(items.places[0]?.[0]?.width ?? 0, 0);
  }
});

test("çok satırlı başlık iki sayfaya bölünmez, ardından gelen satırdan da ayrılmaz", async ({ page }) => {
  const title = "Bu başlık bir satıra sığmaz, telefonda dört satır sürer; yine de baştan sona aynı sayfada okunur";
  // Başlıklar sayfanın değişik satırlarına denk gelsin diye her birinin önünde bir öncekinden bir çok satır vardır.
  const parts = Array.from(
    { length: 22 },
    (_, index) => `${"<p>Satır.</p>".repeat(index)}<h2>${title}</h2><p class="orta">Ardından gelen satır.</p>`,
  );
  await openNoteWith(page, parts.join(""));
  const headings = await measureBook(page, ".notebook__body h2");
  const following = await measureBook(page, ".notebook__body h2 + p");
  expect(headings.places).toHaveLength(22);
  expect(headings.places.map((pieces) => pieces.length)).toEqual(Array(22).fill(1));
  expect(following.places.map((pieces) => pieces[0]?.page)).toEqual(headings.places.map((pieces) => pieces[0]?.page));
});

test("uzun İçindekiler'de notun adı ile açıklaması, kategori ile ilk notu ayrı sayfalara düşmez", async ({ page }) => {
  // Sayfadaki kategoriler sekiz kez yinelenir: örnek veride üç kategori, dört not. Panel testleri not eklemiş olabilir;
  // sayılar bu yüzden en az olarak denetlenir.
  await page.route("**/ders-notlari", async (route) => {
    const response = await route.fetch();
    const original = await response.text();
    const changed = original.replace(
      /<section class="notebook-contents">.*<\/section>(?=<\/div><\/article>)/s,
      (sections) => sections.repeat(8),
    );
    expect(changed).not.toBe(original);
    await route.fulfill({ response, body: changed });
  });
  await page.goto("/ders-notlari");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  const pagesOf = async (selector: string) =>
    (await measureBook(page, selector)).places.map((pieces) => pieces.map((piece) => piece.page));
  const notes = await pagesOf(".notebook-contents__list > li");
  expect(notes.length).toBeGreaterThanOrEqual(32);
  expect(notes.every((pages) => pages.length === 1)).toBe(true);
  const names = await pagesOf(".notebook-contents > h3");
  expect(names.length).toBeGreaterThanOrEqual(24);
  expect(names.at(-1)?.[0]).toBeGreaterThan(3);
  expect(await pagesOf(".notebook-contents__list > li:first-child")).toEqual(names);
  const summaries = await pagesOf(".notebook-contents > .notebook__aside");
  expect(summaries.length).toBeGreaterThanOrEqual(24);
  expect(summaries).toEqual(await pagesOf(".notebook-contents:has(> .notebook__aside) > h3"));
});

test("telefonda parmakla kaydırmak sayfayı çevirir; sayfa iki parmakla büyütülmüşken çevirmez", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Dokunmatik ekran gerekir.");
  await page.goto("/ders-notlari/gercek-yan-mecaz-anlam");
  await expect(page.locator(".notebook--paged")).toBeVisible();
  const status = page.locator("[data-notebook-status]");
  await expect(status).toHaveText(/^Sayfa 1 \//);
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
  await expect(status).toHaveText(/^Sayfa 2 \//);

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
  await expect(status).toHaveText(/^Sayfa 2 \//);

  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await swipeLeft();
  expect(await touch()).toBe("true 1");
  await expect(status).toHaveText(/^Sayfa 3 \//);
});
