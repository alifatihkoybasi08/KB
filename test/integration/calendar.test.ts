// Takvim, ziyaretçi tarafı: ay ve yıl sayfaları, gezinme sınırları, taslak ve sitede açık olmayan içerik, kendiliğinden
// yazılan canlı yayınlar, ana sayfadaki bölüm, alt bilgi ve site haritası, önbellek. Saat sabitlenir: bugün
// 22 Aralık 2026 (Türkiye'de 10.00).
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { insert, type Row, saveSetting, visibleText } from "./guidance-support.ts";
import { Browser, freshDatabase } from "./helpers.ts";

const NOW = new Date("2026-12-22T07:00:00.000Z");
const texts = DEFAULT_SETTINGS.calendar;
const NOINDEX = '<meta name="robots" content="noindex, nofollow"/>';
const HOME_SECTION = 'aria-labelledby="takvim-baslik"';
const FOOTER_LINK = '<a href="/takvim">Takvim</a>';

beforeEach(async () => {
  await freshDatabase();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const typeId = async (name: string): Promise<number> =>
  (await env.DB.prepare("SELECT id FROM calendar_types WHERE name = ?").bind(name).first<{ id: number }>())?.id ?? 0;

/** Takvim kaydı; tür verilmezse "Deneme". */
async function insertEntry(day: string, title: string, fields: Row & { type?: string } = {}): Promise<number> {
  const { type, ...columns } = fields;
  return insert("calendar_entries", { type_id: await typeId(type ?? "Deneme"), day, title, ...columns });
}

const insertStream = (title: string, startsAt: string, fields: Row = {}): Promise<number> =>
  insert("live_streams", { title, source_id: "abcdefghijk", starts_at: startsAt, status: "planned", ...fields });

/** Yayında bir ders notu. */
async function insertNote(slug: string, title: string, fields: Row = {}): Promise<number> {
  const category = await insert("note_categories", { slug: `kategori-${slug}`, name: `Kategori ${title}` });
  return insert("notes", {
    category_id: category,
    slug,
    title,
    body_html: "<p>Metin.</p>",
    status: "published",
    ...fields,
  });
}

const page = async (path: string): Promise<string> => {
  const response = await new Browser().get(path);
  expect(response.status, path).toBe(200);
  return response.text();
};

/** Takvim sayfasının gövdesi (üst ve alt bilgi dışında). */
const main = (html: string): string => /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
/** Günlerin listesi: her günün kutusu, sırasıyla. */
const listedDays = (html: string): string[] =>
  [...html.matchAll(/id="gun-(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1] ?? "");
/** Tablodaki bir günün hücresi. */
const cell = (html: string, day: string): string =>
  html.split("<td").find((part) => part.includes(`<time class="cal__num" datetime="${day}"`)) ?? "";

describe("kayıt yokken", () => {
  it("takvim boş yazısıyla açılır ama hiçbir yerden bağlantı verilmez ve arama motorlarına kapalıdır", async () => {
    const html = await page("/takvim");
    expect(visibleText(main(html))).toContain(texts.emptyText);
    expect(html).toContain(NOINDEX);
    expect(html).not.toContain(FOOTER_LINK);
    expect(await page("/")).not.toContain(HOME_SECTION);
    expect(await page("/sitemap.xml")).not.toContain("/takvim");
  });
});

describe("ay sayfası", () => {
  it("kayıtlar tabloda ve listede görünür; bugünden sonrakiler önce, geçen günler sonda", async () => {
    await insertEntry("2026-12-10", "Geçen haftanın notu", { type: "Ders notu" });
    await insertEntry("2026-12-28", "Türkçe denemesi", {
      start_time: "19:00",
      description: "40 soru, 50 dakika.\nSonuç hemen açılır.",
    });
    await insertEntry("2026-12-28", "<b>Kitap</b> imzası", { type: "Kitap" });
    await insertEntry("2026-12-22", "Bugünün videosu", { type: "Video" });
    await insertEntry("2026-12-29", "Henüz duyurulmayan deneme", { status: "draft" });
    await insertEntry("2027-01-05", "Ocak denemesi");

    const html = await page("/takvim");
    expect(html).not.toContain(NOINDEX);
    expect(html).toContain('<link rel="canonical" href="http://localhost:8787/takvim"/>');
    expect(html).toContain(FOOTER_LINK);
    // Listede bugün ve sonrası önce gelir.
    expect(listedDays(html)).toEqual(["2026-12-22", "2026-12-28", "2026-12-10"]);
    const text = visibleText(main(html));
    expect(text).toMatch(/Bugünün videosu.*Geçen günler.*Geçen haftanın notu/);
    expect(text).toContain("40 soru, 50 dakika. Sonuç hemen açılır.");
    // Başlık HTML olarak yorumlanmaz.
    expect(html).toContain("&lt;b&gt;Kitap&lt;/b&gt; imzası");
    expect(html).not.toContain("<b>Kitap</b>");
    // Taslak ve başka ayın kaydı bu sayfada yoktur.
    expect(html).not.toContain("Henüz duyurulmayan");
    expect(html).not.toContain("Ocak denemesi");

    // Tablo: saati olmayan kayıt önce; bugün, geçmiş ve kayıtsız günler işaretlidir.
    const day = cell(html, "2026-12-28");
    expect(day.indexOf("Kitap")).toBeLessThan(day.indexOf("Türkçe denemesi"));
    expect(day).toContain('<span class="cal__time">19:00</span>');
    expect(day).toContain('aria-label="28 Aralık: Kitap, &lt;b&gt;Kitap&lt;/b&gt; imzası; Deneme, Türkçe denemesi"');
    expect(cell(html, "2026-12-22")).toContain("cal__cell--today");
    expect(cell(html, "2026-12-10")).toContain("cal__cell--past");
    expect(cell(html, "2026-12-29")).not.toContain("cal__cell--on");
    // Ziyaretçinin sayfasında kayıt ekleme bağlantısı yoktur.
    expect(html).not.toContain("cal__add");
    expect(html).not.toContain("/yonetim");
    // Renk açıklaması yalnız bu aydaki türleri yazar.
    expect(visibleText(/<ul class="cal-legend"[\s\S]*?<\/ul>/.exec(html)?.[0] ?? "")).toBe(
      "Deneme Ders notu Video Kitap",
    );
  });

  it("kalabalık günde hücrede iki kayıt ve kalanların sayısı yazar; listede hepsi görünür", async () => {
    for (let index = 1; index <= 5; index++)
      await insertEntry("2026-12-28", `Kayıt ${index}`, { start_time: `1${index}:00` });
    const html = await page("/takvim");
    const day = cell(html, "2026-12-28");
    expect(day.match(/class="cal__item /g)).toHaveLength(2);
    expect(visibleText(`<td${day}`)).toContain("+3 kayıt");
    expect(html.match(/<li class="cal-entry"/g)).toHaveLength(5);
  });

  it("başka ay kendi adresindedir; içinde bulunulan ayın adresi takvimin kendisini gösterir", async () => {
    await insertEntry("2027-01-05", "Ocak denemesi");
    const january = await page("/takvim/2027-01");
    expect(january).toContain("<title>Takvim: Ocak 2027 | Kadir Başar</title>");
    expect(january).toContain('<link rel="canonical" href="http://localhost:8787/takvim/2027-01"/>');
    expect(january).toContain('<meta name="description" content="5 Ocak 2027 Salı: Ocak denemesi"/>');
    expect(january).toContain('href="/takvim#takvim">Bugün</a>');
    expect(await page("/takvim/2026-12")).toContain('<link rel="canonical" href="http://localhost:8787/takvim"/>');
  });

  it("boş ayda sıradaki kaydın yeri gösterilir", async () => {
    const id = await insertEntry("2027-02-14", "Şubat denemesi");
    await insertEntry("2027-01-20", "Taslak", { status: "draft" });
    const html = await page("/takvim/2027-05");
    expect(html).toContain(NOINDEX);
    expect(visibleText(main(html))).toContain(`${texts.emptyText} Sıradaki: 14 Şubat, Şubat denemesi`);
    expect(html).toContain(`href="/takvim/2027-02#kayit-${id}"`);
  });

  it("gezinme, takvimin ilk ayında ve son yılında biter", async () => {
    // Eski kayıt yokken içinde bulunulan aydan geriye gidilmez.
    const now = await page("/takvim");
    expect(now).not.toContain('aria-label="Önceki ay');
    expect(now).toContain('aria-label="Sonraki ay: Ocak 2027"');
    // Eski bir kayıt ya da takvimde görünen eski bir yayın önceki ayları açar (gün Türkiye saatine göredir).
    await insertStream("Eski yayın", "2026-10-31T22:00:00.000Z", { status: "ended" });
    expect(await page("/takvim")).toContain('aria-label="Önceki ay: Kasım 2026"');
    expect(await page("/takvim/2026-11")).not.toContain('aria-label="Önceki ay');
    const last = await page("/takvim/2028-12");
    expect(last).toContain('aria-label="Önceki ay: Kasım 2028"');
    expect(last).not.toContain('aria-label="Sonraki ay');
  });

  it("takvimin dışındaki ve bozuk adresler bulunamaz", async () => {
    for (const path of ["2025", "2025-12", "2029", "2029-01", "2027-13", "2027-00", "2027-1", "ocak", "2027-01-05"]) {
      expect((await new Browser().get(`/takvim/${path}`)).status, path).toBe(404);
    }
  });
});

describe("yıl sayfası", () => {
  it("on iki ay görünür; kaydı olan gün o ayın sayfasındaki yerine götürür", async () => {
    await insertEntry("2027-02-28", "Sınav günü", { type: "Sınav" });
    await insertEntry("2027-02-14", "Şubat denemesi");
    await insertEntry("2026-12-28", "Aralık denemesi");
    const html = await page("/takvim/2027");
    expect(html).toContain("<title>Takvim: 2027 | Kadir Başar</title>");
    expect(html.match(/<table class="cal cal--mini"/g)).toHaveLength(12);
    expect(html).toContain('href="/takvim/2027-02#gun-2027-02-28"');
    expect(html).not.toContain("Aralık denemesi");
    expect(visibleText(main(html))).toMatch(/Şubat 2027, 2 kayıt/);
    // "Ay" görünümü, yılın ilk kaydının ayını açar.
    expect(html).toContain('href="/takvim/2027-02#takvim">Ay</a>');
    expect(html).toContain('aria-label="Önceki yıl: 2026"');
    // İçinde bulunulan ayın günleri takvimin kendi adresindedir.
    expect(await page("/takvim/2026")).toContain('href="/takvim#gun-2026-12-28"');
    expect(await page("/takvim/2028")).toContain(NOINDEX);
  });
});

describe("canlı yayınlar", () => {
  it("planlanan yayın kendi gününde (Türkiye saati) kendiliğinden görünür; kutusu kaldırılınca görünmez", async () => {
    const id = await insertStream("Paragraf gecesi", "2026-12-31T21:30:00.000Z");
    const january = await page("/takvim/2027-01");
    expect(cell(january, "2027-01-01")).toContain("Paragraf gecesi");
    expect(cell(january, "2027-01-01")).toContain('<span class="cal__time">00:30</span>');
    expect(january).toContain('class="link-arrow cal-entry__link" href="/canli-yayin"');
    expect(await page("/")).toContain(HOME_SECTION);
    await env.DB.prepare("UPDATE live_streams SET show_on_calendar = 0 WHERE id = ?").bind(id).run();
    expect(await page("/takvim/2027-01")).not.toContain("Paragraf gecesi</");
    expect(await page("/")).not.toContain(HOME_SECTION);
  });

  it("aynı gün için girilen “Canlı yayın” kaydıyla tek kayıt olur", async () => {
    await insertStream("Yayın 12", "2026-12-25T17:00:00.000Z");
    await insertEntry("2026-12-25", "Paragraf gecesi", { type: "Canlı yayın", description: "Sorularını hazırla." });
    const html = await page("/takvim");
    expect(html.match(/<li class="cal-entry"/g)).toHaveLength(1);
    const text = visibleText(main(html));
    expect(text).toMatch(/Canlı yayın 20:00 Paragraf gecesi Sorularını hazırla\. Yayın sayfası/);
    expect(text).not.toContain("Yayın 12");
  });

  it("biten yayın takvimde bağlantısız kalır; ana sayfa ve alt bilgi onun için açık durmaz", async () => {
    await insertStream("Dünkü yayın", "2026-12-21T17:00:00.000Z", { status: "ended" });
    const html = await page("/takvim");
    expect(html).toContain("Dünkü yayın");
    expect(html).not.toContain('href="/canli-yayin"');
    expect(html).not.toContain(FOOTER_LINK);
    expect(await page("/")).not.toContain(HOME_SECTION);
  });
});

describe("kaydın bağlantısı", () => {
  it("içerik sitede açılana kadar yalnız başlık görünür, açılınca bağlantı kendiliğinden çıkar", async () => {
    const note = await insertNote("ana-dusunce", "Ana düşünce", { status: "draft" });
    const exam = await insert("quiz_categories", { slug: "deneme-3", name: "Deneme 3", mode: "exam" });
    await insertEntry("2026-12-28", "Yeni ders notu", { type: "Ders notu", note_id: note });
    await insertEntry("2026-12-29", "Üçüncü deneme", { quiz_id: exam });
    const before = await page("/takvim");
    expect(before).toContain("Yeni ders notu");
    expect(before).not.toContain("/ders-notlari/ana-dusunce");
    expect(before).not.toContain("/kendini-dene/deneme-3");
    // Ziyaretçiye içeriğin hazır olmadığı yazılmaz.
    expect(visibleText(main(before))).not.toMatch(/taslak|görünmüyor/i);

    await env.DB.prepare("UPDATE notes SET status = 'published' WHERE id = ?").bind(note).run();
    // Deneme, yayında sorusu olunca açılır.
    await insert("quiz_questions", {
      category_id: exam,
      kind: "choice",
      prompt: "Hangisi?",
      option_a: "Bir",
      option_b: "İki",
      correct: "B",
      status: "published",
    });
    const after = visibleText(main(await page("/takvim")));
    expect(after).toContain("Notu oku");
    expect(after).toContain("Denemeyi çöz");
    expect(await page("/takvim")).toContain('href="/kendini-dene/deneme-3"');
  });

  it("içerik silinince kayıt takvimde bağlantısız kalır", async () => {
    const note = await insertNote("ana-dusunce", "Ana düşünce");
    await insertEntry("2026-12-28", "Yeni ders notu", { type: "Ders notu", note_id: note });
    expect(await page("/takvim")).toContain('href="/ders-notlari/ana-dusunce"');
    await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(note).run();
    const html = main(await page("/takvim"));
    expect(html).toContain("Yeni ders notu");
    expect(html).not.toContain("/ders-notlari/");
  });

  it("başka sitenin adresi yeni sekmede açılır", async () => {
    await insertEntry("2026-12-28", "Sınav duyurusu", { type: "Sınav", link_url: "https://ornek.com/duyuru" });
    await insertEntry("2026-12-29", "Soru günü", { type: "Diğer", link_url: "/soru-sor" });
    const html = await page("/takvim");
    expect(html).toMatch(/href="https:\/\/ornek\.com\/duyuru" target="_blank" rel="noopener noreferrer"/);
    expect(html).toMatch(/cal-entry__link" href="\/soru-sor">/);
  });
});

describe("ana sayfa, alt bilgi ve site haritası", () => {
  it("bölümde sıradaki kayıtlar, ayardaki sayı kadar görünür; açıklama yalnız takvim sayfasındadır", async () => {
    await insertEntry("2026-12-15", "Geçen kayıt");
    for (let index = 1; index <= 6; index++) {
      await insertEntry(`2026-12-2${index + 2}`, `Kayıt ${index}`, { description: "Uzun açıklama" });
    }
    const html = await page("/");
    const section = html.slice(html.indexOf(HOME_SECTION)).split("</section>")[0] ?? "";
    expect(visibleText(section)).toContain(texts.homeText);
    expect(section.match(/<li class="cal-entry"/g)).toHaveLength(texts.homeCount);
    expect(section).not.toContain("Uzun açıklama");
    // Küçük takvimde ayın geçen günleri de işaretlidir; gün, takvim sayfasındaki yerine götürür.
    expect(section).toContain('href="/takvim#gun-2026-12-15"');
    expect(html).toContain(FOOTER_LINK);
    const sitemap = await page("/sitemap.xml");
    expect(sitemap).toMatch(/<loc>http:\/\/localhost:8787\/takvim<\/loc><lastmod>\d{4}-\d{2}-\d{2}/);

    await saveSetting("calendar", { ...texts, homeCount: 2, homeTitle: "Planım" });
    const changed = await page("/");
    const small = changed.slice(changed.indexOf(HOME_SECTION)).split("</section>")[0] ?? "";
    expect(small.match(/<li class="cal-entry"/g)).toHaveLength(2);
    expect(visibleText(small)).toContain("Planım");
  });

  it("bölüm panelden kapatılınca kalkar; alt bilgideki bağlantı kalır", async () => {
    await insertEntry("2026-12-28", "Türkçe denemesi");
    await saveSetting("calendar", { ...texts, showOnHome: false, title: "Çalışma takvimi" });
    const html = await page("/");
    expect(html).not.toContain(HOME_SECTION);
    expect(html).toContain('<a href="/takvim">Çalışma takvimi</a>');
  });

  it("bu ay bitmişse küçük takvim sıradaki kaydın ayını gösterir", async () => {
    await insertEntry("2026-12-15", "Geçen kayıt");
    await insertEntry("2027-02-14", "Şubat denemesi");
    const html = await page("/");
    const section = html.slice(html.indexOf(HOME_SECTION)).split("</section>")[0] ?? "";
    expect(visibleText(section)).toContain("Şubat 2027");
    expect(section).toContain('href="/takvim/2027-02#gun-2027-02-14"');
    expect(section).not.toContain("Geçen kayıt");
  });

  it("yalnız taslak ya da geçmiş kayıt varken bölüm ve bağlantı görünmez", async () => {
    await insertEntry("2026-12-28", "Taslak", { status: "draft" });
    await insertEntry("2026-12-15", "Geçen kayıt");
    const html = await page("/");
    expect(html).not.toContain(HOME_SECTION);
    expect(html).not.toContain(FOOTER_LINK);
    expect(await page("/sitemap.xml")).not.toContain("/takvim");
  });

  it("menüde takvim bağlantısı yoktur", async () => {
    await insertEntry("2026-12-28", "Türkçe denemesi");
    const html = await page("/");
    const nav = /<nav class="site-nav"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    const mobile = /<details class="mobile-nav[\s\S]*?<\/details>/.exec(html)?.[0] ?? "";
    for (const menu of [nav, mobile]) {
      expect(menu).toContain('href="/hakkimda"');
      expect(menu).not.toContain("/takvim");
    }
  });
});
