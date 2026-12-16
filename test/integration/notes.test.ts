// Ders notları: menü ve ana sayfa şeridi, İçindekiler ve not sayfaları, taslak ve gizli kategori, "Google'da
// görünsün" ayarı, site haritası, Sayfa metinleri formu, önbellek ve panel (not kaydı, resim yükleme ve silme).
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { purgeDue } from "../../src/lib/storage.ts";
import { NOTE_IMAGE_GRACE_MS } from "../../src/services/notes.ts";
import { NOTE_LIMITS, sanitizeNoteHtml } from "../../src/shared/notes.ts";
import { fromBase64, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, signedInAdmin } from "./helpers.ts";
import { ask, listKeys, trashCount } from "./media-support.ts";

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

// ---------------------------------------------------------------------------------------------------------------
// Panel

const NOTES_ADMIN = "/yonetim/icerik/ders-notlari";
const UPLOAD_PATH = `${NOTES_ADMIN}/gorsel`;

interface UploadedImage {
  key: string;
  url: string;
  width: number;
  height: number;
}

/** Düzenleyicinin resim yüklemesi (src/client/note-editor.ts → sendImage). */
function uploadImage(admin: Browser, csrf: string, bytes: Uint8Array | null, type = "image/png"): Promise<Response> {
  const form = new FormData();
  form.set("_csrf", csrf);
  if (bytes) form.set("gorsel", new File([bytes], "resim.png", { type }));
  return admin.fetch(UPLOAD_PATH, { method: "POST", body: form, headers: { Accept: "application/json" } });
}

async function uploaded(admin: Browser, csrf: string): Promise<UploadedImage> {
  const response = await uploadImage(admin, csrf, fromBase64(PNG_24x16));
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as UploadedImage;
}

const imageTag = (key: string) => `<img data-gorsel="${key}" width="24" height="16" alt="">`;

async function panelCsrf(admin: Browser): Promise<string> {
  return hiddenValue(await (await admin.get(`${NOTES_ADMIN}/yeni`)).text(), "_csrf");
}

/** Panelde not formunu gönderir: yeni not için `${NOTES_ADMIN}/yeni`, düzenleme için notun adresi. */
async function saveNote(admin: Browser, path: string, fields: Record<string, string>): Promise<Response> {
  const page = await (await admin.get(path)).text();
  const form = new FormData();
  const values: Record<string, string> = {
    _csrf: hiddenValue(page, "_csrf"),
    surum: /name="surum" value="([^"]*)"/.exec(page)?.[1] ?? "",
    category_id: "",
    title: "Paragrafta ana düşünce",
    slug: "",
    summary: "",
    body_html: "<p>Paragrafın özü.</p>",
    status: "published",
    sort_order: "0",
    ...fields,
  };
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return admin.post(path, form);
}

async function deleteRow(admin: Browser, path: string): Promise<Response> {
  const form = new FormData();
  form.set("_csrf", hiddenValue(await (await admin.get(path)).text(), "_csrf"));
  return admin.post(`${path}/sil`, form);
}

async function rowCount(table: "notes" | "note_categories"): Promise<number> {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;
}

describe("Panelde ders notları", () => {
  it("resim yükleme: JSON cevap; resim depoya yazılır ve not kaydedilmezse silinmek üzere 24 saat bekler", async () => {
    const admin = await signedInAdmin();
    const page = await (await admin.get(`${NOTES_ADMIN}/yeni`)).text();
    expect(page).toContain("data-note-editor");
    expect(page).toContain(`data-upload-url="${UPLOAD_PATH}"`);
    const csrf = hiddenValue(page, "_csrf");

    const before = Date.now();
    const image = await uploaded(admin, csrf);
    expect(image.key).toMatch(/^ders-notlari\/[0-9a-f]{20}\.png$/);
    expect(image).toMatchObject({ url: `/medya/${image.key}`, width: 24, height: 16 });
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([image.key]);
    const reserved = await env.DB.prepare("SELECT bucket, not_before FROM storage_trash WHERE key = ?")
      .bind(image.key)
      .first<{ bucket: string; not_before: string }>();
    expect(reserved?.bucket).toBe("media");
    const due = Date.parse(reserved?.not_before ?? "");
    expect(due).toBeGreaterThanOrEqual(before + NOTE_IMAGE_GRACE_MS - 1000);
    expect(due).toBeLessThanOrEqual(Date.now() + NOTE_IMAGE_GRACE_MS + 1000);
    // Aynı dosya iki kez yüklenirse iki ayrı resim olur: biri silinince öteki bozulmaz.
    expect((await uploaded(admin, csrf)).key).not.toBe(image.key);

    const empty = await uploadImage(admin, csrf, null);
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ error: "Resim dosyası gelmedi. Tekrar deneyin." });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const notImage = await uploadImage(admin, csrf, svg, "image/svg+xml");
    expect(notImage.status).toBe(422);
    expect(await notImage.json()).toEqual({ error: "Yalnız JPEG, PNG veya WebP görseller kabul edilir." });
    // Panelin güvenlik belirteci olmadan yüklenmez.
    expect((await uploadImage(admin, "yanlis", fromBase64(PNG_24x16))).status).toBe(403);
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toHaveLength(2);
  });

  it("depo doluyken resim yüklenmez: 422 ve açıklama; depoya bir şey yazılmaz", async () => {
    await insertExam();
    const { id: questionId } = await ask();
    // Süren video yüklemelerinin ayırdığı alan da sayılır: 34 × 300 MB > 10 GB.
    await env.DB.batch(
      Array.from({ length: 34 }, (_, index) =>
        env.DB.prepare(
          `INSERT INTO answer_videos (question_id, video_key, upload_id, byte_size, duration_ms, width, height)
           VALUES (?, ?, 'u', 300000000, 1000, 2, 2)`,
        ).bind(questionId, `videolar/deneme/${index}.mp4`),
      ),
    );
    const admin = await signedInAdmin();
    const refused = await uploadImage(admin, await panelCsrf(admin), fromBase64(PNG_24x16));
    expect(refused.status).toBe(422);
    const { error } = (await refused.json()) as { error: string };
    expect(error).toMatch(
      /^Depoda yer yok: resim \d+ B, boş alan 0 B\. Öğrenciler → Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açabilirsiniz\.$/,
    );
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([]);
    expect(await trashCount()).toBe(0);
  });

  it("kayıtta resmin bekleme işareti kalkar; metinden çıkan resim silinir; not silinince resmi de silinir, başka notta geçen kalır", async () => {
    const categoryId = String(await insertCategory());
    const admin = await signedInAdmin();
    const csrf = await panelCsrf(admin);
    const first = await uploaded(admin, csrf);
    const second = await uploaded(admin, csrf);

    const created = await saveNote(admin, `${NOTES_ADMIN}/yeni`, {
      category_id: categoryId,
      body_html: `<h2>Ana düşünce</h2><p>Paragrafın özü.</p><p>${imageTag(first.key)}</p><p>${imageTag(second.key)}</p>`,
    });
    expect(created.status, await created.clone().text()).toBe(303);
    const notePath = created.headers.get("Location") ?? "";
    expect(notePath).toMatch(/^\/yonetim\/icerik\/ders-notlari\/\d+$/);
    expect(await trashCount()).toBe(0);
    const html = await pageOf(new Browser(), "/ders-notlari/paragrafta-ana-dusunce");
    expect(html).toContain(`src="/medya/${first.key}"`);
    expect(html).toContain(`src="/medya/${second.key}"`);

    // İkinci resim metinden çıkınca depodan da silinir.
    const edited = await saveNote(admin, notePath, {
      category_id: categoryId,
      body_html: `<p>Paragrafın özü.</p><p>${imageTag(first.key)}</p>`,
    });
    expect(edited.status, await edited.clone().text()).toBe(303);
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([first.key]);
    expect(await trashCount()).toBe(0);

    // Aynı resim ikinci bir notta da kullanılıyor (panelde bir nottan kopyalanıp ötekine yapıştırıldı).
    const copy = await saveNote(admin, `${NOTES_ADMIN}/yeni`, {
      category_id: categoryId,
      title: "Yardımcı düşünce",
      body_html: `<p>${imageTag(first.key)}</p>`,
    });
    expect(copy.status, await copy.clone().text()).toBe(303);
    expect((await deleteRow(admin, notePath)).status).toBe(303);
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([first.key]);
    expect((await deleteRow(admin, copy.headers.get("Location") ?? "")).status).toBe(303);
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([]);
    expect(await trashCount()).toBe(0);
    expect(await rowCount("notes")).toBe(0);
  });

  it("metinde olup sunucuda bulunmayan resimle not kaydedilmez; kaydedilmeyen notun resmi 24 saat sonra silinir", async () => {
    const categoryId = String(await insertCategory());
    const admin = await signedInAdmin();
    const image = await uploaded(admin, await panelCsrf(admin));
    const missingText = "1 resim sunucuda bulunamadı";

    // Hiç yüklenmemiş bir anahtar.
    const unknown = await saveNote(admin, `${NOTES_ADMIN}/yeni`, {
      category_id: categoryId,
      body_html: `<p>Metin</p><p>${imageTag(IMAGE_KEY)}</p><p>${imageTag(image.key)}</p>`,
    });
    expect(unknown.status).toBe(422);
    expect(await unknown.text()).toContain(missingText);

    // Not kaydedilmeden 24 saat geçti: bakım görevi resmi siler, not artık o resimle kaydedilemez.
    expect(await purgeDue(env, Date.now() + NOTE_IMAGE_GRACE_MS - 60_000)).toBe(0);
    expect(await purgeDue(env, Date.now() + NOTE_IMAGE_GRACE_MS + 60_000)).toBe(1);
    expect(await listKeys(env.MEDIA, "ders-notlari/")).toEqual([]);
    const expired = await saveNote(admin, `${NOTES_ADMIN}/yeni`, {
      category_id: categoryId,
      body_html: `<p>Metin</p><p>${imageTag(image.key)}</p>`,
    });
    expect(expired.status).toBe(422);
    expect(await expired.text()).toContain(missingText);
    expect(await rowCount("notes")).toBe(0);
  });

  it("notun metni zorunlu (boş paragraflar boş sayılır); çok uzun ve çok resimli not kaydedilmez", async () => {
    const categoryId = String(await insertCategory());
    const admin = await signedInAdmin();
    const path = `${NOTES_ADMIN}/yeni`;

    const empty = await saveNote(admin, path, { category_id: categoryId, body_html: "<p></p><p> </p><h2></h2>" });
    expect(empty.status).toBe(422);
    expect(await empty.text()).toContain("Bu alan zorunlu.");

    const long = await saveNote(admin, path, {
      category_id: categoryId,
      body_html: `<p>${"a".repeat(NOTE_LIMITS.bodyMax)}</p>`,
    });
    expect(long.status).toBe(422);
    expect(await long.text()).toContain("Not çok uzun: 100.007 karakter (en çok 100.000). Notu iki ayrı nota bölün.");

    const images = Array.from(
      { length: NOTE_LIMITS.imagesPerNote + 1 },
      (_, index) => `<p>${imageTag(`ders-notlari/${index.toString(16).padStart(20, "0")}.png`)}</p>`,
    );
    const many = await saveNote(admin, path, { category_id: categoryId, body_html: images.join("") });
    expect(many.status).toBe(422);
    expect(await many.text()).toContain("Bir notta en çok 200 resim olabilir (şu an 201).");
    expect(await rowCount("notes")).toBe(0);
  });

  it("notu olan kategori silinemez; notu silinince kategori de silinebilir", async () => {
    const categoryId = await insertCategory();
    const noteId = await insertNote(categoryId);
    const admin = await signedInAdmin();
    const categoryPath = `/yonetim/icerik/ders-notlari-kategoriler/${categoryId}`;
    expect(await (await admin.get(categoryPath)).text()).toContain("Notu olan kategori silinemez");

    const blocked = await deleteRow(admin, categoryPath);
    expect(blocked.headers.get("Location")).toBe(categoryPath);
    expect(await rowCount("note_categories")).toBe(1);
    expect((await deleteRow(admin, `${NOTES_ADMIN}/${noteId}`)).status).toBe(303);
    const removed = await deleteRow(admin, categoryPath);
    expect(removed.headers.get("Location")).toBe("/yonetim/icerik/ders-notlari-kategoriler");
    expect(await rowCount("note_categories")).toBe(0);
  });

  it("panelde not kaydedilince ana sayfa, İçindekiler, not sayfası ve site haritası önbellekten silinir", async () => {
    const categoryId = await insertCategory();
    const noteId = await insertNote(categoryId);
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const paths = ["/", "/ders-notlari", "/ders-notlari/ana-dusunce", "/sitemap.xml"];
    for (const path of paths) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("HIT");
    }

    const saved = await saveNote(admin, `${NOTES_ADMIN}/${noteId}`, {
      category_id: String(categoryId),
      slug: "ana-dusunce",
      body_html: "<p>Yeni metin.</p>",
    });
    expect(saved.status, await saved.clone().text()).toBe(303);
    for (const path of paths) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
    }
    expect(await pageOf(visitor, "/ders-notlari/ana-dusunce")).toContain("Yeni metin.");
  });
});
