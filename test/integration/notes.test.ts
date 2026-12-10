// Ders notları: menü ve ana sayfa şeridi, İçindekiler ve not sayfaları, taslak ve gizli kategori, "Google'da
// görünsün" ayarı, site haritası, Sayfa metinleri formu ve önbellek.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { sanitizeNoteHtml } from "../../src/shared/notes.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const texts = DEFAULT_SETTINGS.notes;
const home = DEFAULT_SETTINGS.home;
const NOINDEX = '<meta name="robots" content="noindex, nofollow"/>';
const NOTES_BAND = 'aria-labelledby="ders-notlari-bandi-baslik"';
const QUIZ_BAND = 'aria-labelledby="kendini-dene-bandi-baslik"';
const NAV_LINK = 'href="/ders-notlari"';
const CACHED = { PUBLIC_CACHE_SECONDS: "120" };
const IMAGE_KEY = "ders-notlari/0123456789abcdef0123.png";

const asHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

interface CategoryFields {
  slug: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: number;
}

async function insertCategory(fields: Partial<CategoryFields> = {}): Promise<number> {
  const row: CategoryFields = {
    slug: "paragraf",
    name: "Paragraf",
    description: "Paragrafın yapısı ve anlatım biçimleri.",
    sort_order: 0,
    is_active: 1,
    ...fields,
  };
  const inserted = await env.DB.prepare(
    `INSERT INTO note_categories (slug, name, description, sort_order, is_active)
     VALUES (?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(row.slug, row.name, row.description, row.sort_order, row.is_active)
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

interface NoteFields {
  slug: string;
  title: string;
  summary: string;
  body: string;
  status: "published" | "draft";
  sort_order: number;
}

async function insertNote(categoryId: number, fields: Partial<NoteFields> = {}): Promise<number> {
  const row: NoteFields = {
    slug: "ana-dusunce",
    title: "Paragrafta ana düşünce",
    summary: "Yazarın asıl söylemek istediği.",
    body: "<h2>Ana düşünce</h2><p>Paragrafın <mark>en önemli</mark> cümlesi.</p>",
    status: "published",
    sort_order: 0,
    ...fields,
  };
  const inserted = await env.DB.prepare(
    `INSERT INTO notes (category_id, slug, title, summary, body_html, status, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(categoryId, row.slug, row.title, row.summary, sanitizeNoteHtml(row.body).html, row.status, row.sort_order)
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

async function insertQuizQuestion(): Promise<void> {
  const category = await env.DB.prepare(
    "INSERT INTO quiz_categories (slug, name) VALUES ('yazim', 'Yazım') RETURNING id",
  ).first<{ id: number }>();
  await env.DB.prepare(
    `INSERT INTO quiz_questions (category_id, prompt, option_a, option_b, correct, status)
     VALUES (?, 'Hangisi doğru?', 'herkes', 'herkez', 'A', 'published')`,
  )
    .bind(category?.id ?? 0)
    .run();
}

const pageOf = async (browser: Browser, path: string) => (await browser.get(path)).text();

describe("Ders notları menüde ve ana sayfada", () => {
  it("yayında not yokken menüde ve ana sayfada görünmez; taslak ve gizli kategorideki not sayılmaz", async () => {
    const visitor = new Browser();
    let html = await pageOf(visitor, "/");
    expect(html).not.toContain(NOTES_BAND);
    expect(html).not.toContain("band--highlight");
    expect(html).not.toContain(NAV_LINK);

    const categoryId = await insertCategory();
    const noteId = await insertNote(categoryId, { status: "draft" });
    const hidden = await insertCategory({ slug: "gizli", name: "Gizli kategori", is_active: 0 });
    await insertNote(hidden, { slug: "gizli-not", title: "Gizli not" });
    html = await pageOf(visitor, "/");
    expect(html).not.toContain(NOTES_BAND);
    expect(html).not.toContain(NAV_LINK);

    await env.DB.prepare("UPDATE notes SET status = 'published' WHERE id = ?").bind(noteId).run();
    html = await pageOf(visitor, "/");
    expect(html).toContain(NAV_LINK);
    expect(html).toContain(NOTES_BAND);
    expect(html).toContain(asHtml(home.notesBandTitle));
    expect(html).toContain(asHtml(home.notesBandText));
    expect(html).toContain(`<a class="button button--ink" href="/ders-notlari">${asHtml(home.notesBandButton)}</a>`);
    // Kendini Dene yayında değilken şerit tek parçadır.
    expect(html).toContain('class="container band__split"');
    expect(html).not.toContain(QUIZ_BAND);
  });

  it("Kendini Dene de yayındayken şerit ikiye bölünür: solda Kendini Dene, sağda Ders notları", async () => {
    await insertQuizQuestion();
    let html = await pageOf(new Browser(), "/");
    expect(html).toContain(QUIZ_BAND);
    expect(html).not.toContain(NOTES_BAND);
    expect(html).toContain('class="container band__split"');

    await insertNote(await insertCategory());
    html = await pageOf(new Browser(), "/");
    expect(html).toContain('class="container band__split band__split--two"');
    expect(html.indexOf(QUIZ_BAND)).toBeGreaterThan(0);
    expect(html.indexOf(NOTES_BAND)).toBeGreaterThan(html.indexOf(QUIZ_BAND));
    // İki yarım da aynı düğme türündedir.
    expect(html).toContain(`<a class="button button--ink" href="/kendini-dene">${asHtml(home.quizBandButton)}</a>`);
    expect(html).toContain(`<a class="button button--ink" href="/ders-notlari">${asHtml(home.notesBandButton)}</a>`);
    // Şerit yalnız bir kez vardır; menüde Ders Notları Kendini Dene'den sonra gelir.
    expect(html.split("band--highlight")).toHaveLength(2);
    const nav = html.slice(html.indexOf('href="/kendini-dene"'));
    expect(nav).toContain(NAV_LINK);
  });
});

describe("Ders notları sayfaları", () => {
  it("İçindekiler: not yokken boş ve arama motorlarına kapalı; varken kategoriler ve notlar sırayla", async () => {
    const visitor = new Browser();
    const empty = await visitor.get("/ders-notlari");
    expect(empty.status).toBe(200);
    const emptyHtml = await empty.text();
    expect(emptyHtml).toContain(asHtml(texts.emptyText));
    expect(emptyHtml).toContain(NOINDEX);
    expect(emptyHtml).not.toContain("data-notebook");

    const second = await insertCategory({ slug: "yazim", name: "Yazım kuralları", sort_order: 2 });
    const first = await insertCategory({ sort_order: 1 });
    await insertNote(second, { slug: "buyuk-harf", title: "Büyük harflerin kullanımı" });
    await insertNote(first, { slug: "yardimci-dusunce", title: "Yardımcı düşünce", sort_order: 2 });
    await insertNote(first, { sort_order: 1 });
    await insertNote(first, { slug: "taslak", title: "Taslak not", status: "draft" });

    const html = await pageOf(visitor, "/ders-notlari");
    expect(html).not.toContain(NOINDEX);
    expect(html).toContain("data-notebook");
    expect(html).toContain(`<title>${asHtml(texts.title)}`);
    expect(html).toContain(asHtml(texts.contentsTitle));
    expect(html).toContain("Paragrafın yapısı ve anlatım biçimleri.");
    expect(html).not.toContain("Taslak not");
    const order = ["/ders-notlari/ana-dusunce", "/ders-notlari/yardimci-dusunce", "/ders-notlari/buyuk-harf"].map(
      (path) => html.indexOf(`href="${path}"`),
    );
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Numaralar kategoriler boyunca sürer: ikinci kategorinin listesi 3'ten başlar.
    expect(html).toContain('start="3"');
    // Yazdırma ve kopyalama koruması: yazdırma uyarısı ve defter betiği sayfada.
    expect(html).toContain(asHtml(texts.printText));
    expect(html).toContain("data-no-print");
    expect(html).toMatch(/<script type="module" src="\/assets\/js\/notebook-[A-Z0-9]+\.js"><\/script>/);
  });

  it("not sayfası: başlık, kategori, özet, temizlenmiş metin, görsel ve sonraki not", async () => {
    const categoryId = await insertCategory();
    await insertNote(categoryId, {
      sort_order: 1,
      body: `<h1>Ana düşünce</h1><p onclick="x()">Paragrafın <script>alert(1)</script>özü.</p><img data-gorsel="${IMAGE_KEY}" width="700" height="560" alt="Paragrafın yapısı">`,
    });
    await insertNote(categoryId, { slug: "yardimci-dusunce", title: "Yardımcı düşünce", sort_order: 2 });

    const response = await new Browser().get("/ders-notlari/ana-dusunce");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`<title>${asHtml("Paragrafta ana düşünce")}`);
    expect(html).toContain('<h1 class="notebook__title">Paragrafta ana düşünce</h1>');
    expect(html).toContain('<p class="notebook__category">Paragraf</p>');
    expect(html).toContain("Yazarın asıl söylemek istediği.");
    // Sayfada yalnız temizlenmiş metin vardır; başlık h2'ye iner (sayfanın tek h1'i notun adıdır).
    expect(html).toContain("<h2>Ana düşünce</h2>");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain(`src="/medya/${IMAGE_KEY}"`);
    expect(html).toContain('draggable="false"');
    expect(html).toContain('<meta property="og:type" content="article"/>');
    expect(html).toContain(`/medya/${IMAGE_KEY}`);
    expect(html).toContain(`href="/ders-notlari/yardimci-dusunce"`);
    expect(html).toContain(asHtml(texts.nextNoteLabel));
    expect(html).not.toContain(NOINDEX);
  });

  it("taslak, gizli kategorideki ve bilinmeyen not 404; adres yalnız küçük harf, rakam ve tire", async () => {
    const categoryId = await insertCategory();
    await insertNote(categoryId, { slug: "taslak", status: "draft" });
    const hidden = await insertCategory({ slug: "gizli", is_active: 0 });
    await insertNote(hidden, { slug: "gizli-not" });
    await insertNote(categoryId);
    const visitor = new Browser();
    for (const path of [
      "/ders-notlari/taslak",
      "/ders-notlari/gizli-not",
      "/ders-notlari/olmayan",
      "/ders-notlari/Ana-Dusunce",
      "/ders-notlari/ana_dusunce",
    ]) {
      expect((await visitor.get(path)).status, path).toBe(404);
    }
    expect((await visitor.get("/ders-notlari/ana-dusunce")).status).toBe(200);
  });
});

describe("Google'da görünsün ve site haritası", () => {
  it("açıkken notlar site haritasında; panelden kapatılınca sayfalar arama motorlarına kapanır ve haritadan çıkar", async () => {
    const categoryId = await insertCategory();
    await insertNote(categoryId);
    await insertNote(categoryId, { slug: "taslak", status: "draft" });
    const visitor = new Browser();
    let sitemap = await pageOf(visitor, "/sitemap.xml");
    expect(sitemap).toContain("/ders-notlari</loc>");
    expect(sitemap).toContain("/ders-notlari/ana-dusunce</loc>");
    expect(sitemap).not.toContain("/ders-notlari/taslak");

    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/sayfalar/ders-notlari")).text();
    expect(page).toContain("Google&#39;da görünsün");
    expect(page).toContain(`value="${asHtml(texts.contentsTitle)}"`);
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(page)?.[1] ?? "");
    for (const [name, value] of Object.entries(texts)) {
      if (typeof value === "string") form.set(name, value);
    }
    form.set("contentsTitle", "Konular");
    form.set("pageLabel", "");
    const invalid = await admin.post("/yonetim/sayfalar/ders-notlari", form);
    expect(invalid.status).toBe(422);

    form.set("pageLabel", "Sayfa");
    // "Google'da görünsün" işaretsiz gönderilir.
    const saved = await admin.post("/yonetim/sayfalar/ders-notlari", form);
    expect(saved.status, await saved.clone().text()).toBe(303);

    const index = await pageOf(visitor, "/ders-notlari");
    expect(index).toContain(NOINDEX);
    expect(index).toContain("Konular");
    expect(await pageOf(visitor, "/ders-notlari/ana-dusunce")).toContain(NOINDEX);
    sitemap = await pageOf(visitor, "/sitemap.xml");
    expect(sitemap).not.toContain("/ders-notlari");
    // Menü ve ana sayfa şeridi ayardan etkilenmez: notlar sitede okunur.
    expect(await pageOf(visitor, "/")).toContain(NOTES_BAND);
  });
});

describe("Ders notları önbelleği", () => {
  it("sayfalar önbelleğe alınır; Sayfa metinleri kaydedilince İçindekiler, notlar ve site haritası yenilenir", async () => {
    const categoryId = await insertCategory();
    await insertNote(categoryId);
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;

    for (const path of ["/ders-notlari", "/ders-notlari/ana-dusunce", "/sitemap.xml"]) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("HIT");
    }

    const page = await (await admin.get("/yonetim/sayfalar/ders-notlari")).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(page)?.[1] ?? "");
    for (const [name, value] of Object.entries(texts)) {
      if (typeof value === "string") form.set(name, value);
    }
    form.set("indexable", "1");
    form.set("nextNoteLabel", "Sıradaki not");
    expect((await admin.post("/yonetim/sayfalar/ders-notlari", form)).status).toBe(303);

    for (const path of ["/ders-notlari", "/ders-notlari/ana-dusunce", "/sitemap.xml"]) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
    }
  });
});
