// Takvim, panel tarafı: hazır gelen türler, kayıt formu (hazır gelen değerler, hatalar, içeriğin adı), kaydetme, taşıma
// ve silme, "Kaydet ve yeni kayıt ekle", ay ve yıl görünümü, hatırlatmalar, içeriğin kendi kaydındaki bölüm, türler,
// canlı yayının kutusu, takvimin yazıları ve önbellek. Saat sabitlenir: bugün 22 Aralık 2026 (Türkiye'de 10.00).
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_MESSAGE } from "../../src/admin/resources.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { CALENDAR_LIMITS } from "../../src/shared/calendar.ts";
import {
  asHtml,
  flashAfter,
  insert,
  insertExam,
  insertVideo,
  type Row,
  submitPanel,
  visibleText,
} from "./guidance-support.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

const NOW = new Date("2026-12-22T07:00:00.000Z");
const CALENDAR = "/yonetim/takvim";
const ENTRIES = "/yonetim/icerik/takvim";
const TYPES = "/yonetim/icerik/takvim-turleri";
const STREAMS = "/yonetim/icerik/canli-yayinlar";
const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

beforeEach(async () => {
  await freshDatabase();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const typeId = async (name: string): Promise<number> =>
  (await env.DB.prepare("SELECT id FROM calendar_types WHERE name = ?").bind(name).first<{ id: number }>())?.id ?? 0;

async function insertEntry(day: string, title: string, fields: Row & { type?: string } = {}): Promise<number> {
  const { type, ...columns } = fields;
  return insert("calendar_entries", { type_id: await typeId(type ?? "Deneme"), day, title, ...columns });
}

const lastEntry = () =>
  env.DB.prepare(
    `SELECT e.day, e.start_time, e.title, e.description, e.status, e.quiz_id, e.note_id, e.video_id, e.book_id, e.link_url,
            t.name AS type
       FROM calendar_entries e JOIN calendar_types t ON t.id = e.type_id ORDER BY e.id DESC LIMIT 1`,
  ).first<Row>();

const entryFields = async (fields: Record<string, string> = {}): Promise<Record<string, string>> => ({
  type_id: String(await typeId("Deneme")),
  day: "2027-01-05",
  start_time: "",
  status: "published",
  title: "Türkçe denemesi",
  content: "",
  link_url: "",
  description: "",
  ...fields,
});

const auditRows = async (): Promise<Row[]> =>
  (await env.DB.prepare("SELECT action, entity FROM audit_log WHERE action LIKE 'resource%' ORDER BY id").all<Row>())
    .results;

const text = async (admin: Browser, path: string): Promise<string> => {
  const response = await admin.get(path);
  expect(response.status, path).toBe(200);
  return visibleText(await response.text());
};
const html = async (admin: Browser, path: string): Promise<string> => (await admin.get(path)).text();
/** Tablodaki bir günün hücresi. */
const cell = (source: string, day: string): string =>
  source.split("<td").find((part) => part.includes(`<time class="cal__num" datetime="${day}"`)) ?? "";

describe("hazır gelen türler", () => {
  it("yedi tür göçle gelir; canlı yayınların yazıldığı tür tektir", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name, tone, content_kind FROM calendar_types ORDER BY sort_order",
    ).all();
    expect(results).toEqual([
      { name: "Deneme", tone: "ink", content_kind: "quiz" },
      { name: "Canlı yayın", tone: "accent", content_kind: "live" },
      { name: "Ders notu", tone: "highlight", content_kind: "note" },
      { name: "Video", tone: "ink-soft", content_kind: "video" },
      { name: "Kitap", tone: "accent-soft", content_kind: "book" },
      { name: "Sınav", tone: "ink-line", content_kind: "" },
      { name: "Diğer", tone: "accent-line", content_kind: "" },
    ]);
    // Aynı içeriğin ikinci türü yazılamaz; hocanın eklediği türlerde (boş) sınır yoktur.
    await expect(insert("calendar_types", { name: "Yayın", tone: "ink", content_kind: "live" })).rejects.toThrow();
    await insert("calendar_types", { name: "Kamp", tone: "ink" });
    await insert("calendar_types", { name: "Buluşma", tone: "ink" });
  });
});

describe("kayıt formu", () => {
  it("takvimdeki günden açılınca gün, içeriğin kaydından açılınca tür ve içerik hazır gelir", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const type = await typeId("Deneme");
    const form = await html(admin, `${ENTRIES}/yeni?gun=2027-01-05&tur=${type}&icerik=quiz%3A${exam}`);
    expect(form).toMatch(/name="day"[^>]*value="2027-01-05"/);
    expect(form).toMatch(new RegExp(`<option value="${type}" selected[^>]*>Deneme`));
    expect(form).toMatch(new RegExp(`<option value="quiz:${exam}" selected[^>]*>Türkçe denemesi`));
    // Gün alanı takvimin yıllarıyla sınırlıdır.
    expect(form).toMatch(/name="day"[^>]*min="2026-01-01"/);
    expect(form).toMatch(/name="day"[^>]*max="2028-12-31"/);
    // "Vazgeç" o günün ayına, gün yoksa içinde bulunulan aya döner.
    expect(form).toContain('href="/yonetim/takvim?gun=2027-01-05">Vazgeç');
    expect(await html(admin, `${ENTRIES}/yeni`)).toContain('href="/yonetim/takvim">Vazgeç');
  });

  it("bozuk ya da tanınmayan hazır değerler yok sayılır", async () => {
    const admin = await signedInAdmin();
    for (const query of ["gun=2027-02-30", "gun=2031-01-01", "tur=999", "icerik=video%3A999", "icerik=%3Cscript%3E"]) {
      const response = await admin.get(`${ENTRIES}/yeni?${query}`);
      expect(response.status, query).toBe(200);
      const form = await response.text();
      expect(form, query).toMatch(/name="day"[^>]*value=""/);
      expect(form, query).not.toMatch(/<option value="(999|video:999)"/);
      expect(form, query).not.toContain("<script>");
    }
  });

  it("kaydedince takvime, kaydın gününe dönülür; işlem kaydı yazılır", async () => {
    const admin = await signedInAdmin();
    const saved = await submitPanel(
      admin,
      `${ENTRIES}/yeni`,
      `${ENTRIES}/yeni`,
      await entryFields({ start_time: "19:30", description: "40 soru\n50 dakika", link_url: "/soru-sor" }),
    );
    const { location, text: flash } = await flashAfter(admin, saved);
    expect(location).toContain("/yonetim/takvim?gun=2027-01-05");
    expect(flash).toContain("Takvim kaydı eklendi.");
    expect(await lastEntry()).toEqual({
      type: "Deneme",
      day: "2027-01-05",
      start_time: "19:30",
      title: "Türkçe denemesi",
      description: "40 soru\n50 dakika",
      status: "published",
      quiz_id: null,
      note_id: null,
      video_id: null,
      book_id: null,
      link_url: "/soru-sor",
    });
    const calendar = await html(admin, location);
    expect(cell(calendar, "2027-01-05")).toContain("cal__cell--marked");
    expect(cell(calendar, "2027-01-05")).toContain("Türkçe denemesi");
    expect(await auditRows()).toEqual([{ action: "resource.create", entity: "calendar_entries" }]);
    expect(await text(admin, "/yonetim/kayitlar")).toContain("Takvim kaydı");
  });

  it("başlık boşsa seçilen içeriğin adı yazılır; uzun ad kısaltılır", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam({ name: "Türkçe denemesi 3" });
    await submitPanel(
      admin,
      `${ENTRIES}/yeni`,
      `${ENTRIES}/yeni`,
      await entryFields({ title: "  ", content: `quiz:${exam}` }),
    );
    expect(await lastEntry()).toMatchObject({ title: "Türkçe denemesi 3", quiz_id: exam, link_url: "" });

    const video = await insertVideo("uzun", `Paragraf ${"uzun ".repeat(35)}`.trim());
    const saved = await submitPanel(
      admin,
      `${ENTRIES}/yeni`,
      `${ENTRIES}/yeni`,
      await entryFields({ title: "", content: `video:${video}` }),
    );
    expect(saved.status).toBe(303);
    const row = await lastEntry();
    expect(row).toMatchObject({ video_id: video, quiz_id: null });
    expect(String(row?.title).length).toBeLessThanOrEqual(CALENDAR_LIMITS.titleMax);
    expect(String(row?.title)).toMatch(/^Paragraf uzun .*…$/);
  });

  it("hatalı form kaydedilmez, girilenler formda kalır", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const cases: [Record<string, string>, string][] = [
      [{ title: "" }, "Başlık yazın ya da aşağıdan bir içerik seçin."],
      [{ content: `quiz:${exam}`, link_url: "/soru-sor" }, "İçerik seçiliyken bağlantı yazılmaz"],
      [{ day: "" }, "Bir gün seçin."],
      [{ day: "2027-02-30" }, "Geçerli bir gün seçin (2026 ile 2028 yılları arasında)."],
      [{ day: "2025-12-31" }, "Geçerli bir gün seçin"],
      [{ day: "2029-01-01" }, "Geçerli bir gün seçin"],
      [{ start_time: "25:00" }, "Saati 20:00 biçiminde yazın."],
      [{ content: "video:999" }, "Listeden bir seçim yapın."],
      [{ content: "baska:1" }, "Listeden bir seçim yapın."],
      [{ link_url: "javascript:alert(1)" }, LINK_MESSAGE],
      [{ type_id: "999" }, "Listeden bir seçim yapın."],
      [{ title: "a".repeat(CALENDAR_LIMITS.titleMax + 1) }, "120"],
    ];
    for (const [fields, message] of cases) {
      const response = await submitPanel(
        admin,
        `${ENTRIES}/yeni`,
        `${ENTRIES}/yeni`,
        await entryFields({ description: "Elle yazılan açıklama", ...fields }),
      );
      const label = JSON.stringify(fields).slice(0, 80);
      expect(response.status, label).toBe(422);
      const body = await response.text();
      const errors = visibleText(body.slice(body.indexOf('<div class="flash')).split("</div>")[0] ?? "");
      expect(errors.toLocaleLowerCase("tr"), label).toContain(message.toLocaleLowerCase("tr"));
      expect(body, label).toContain("Elle yazılan açıklama");
    }
    expect(await lastEntry()).toBeNull();
  });

  it("“Kaydet ve yeni kayıt ekle” aynı tür ve günle yeni form açar", async () => {
    const admin = await signedInAdmin();
    const type = await typeId("Canlı yayın");
    const saved = await submitPanel(admin, `${ENTRIES}/yeni`, `${ENTRIES}/yeni`, {
      ...(await entryFields({ type_id: String(type) })),
      sonra: "yeni",
    });
    const { location, text: flash } = await flashAfter(admin, saved);
    expect(location).toContain(`${ENTRIES}/yeni?`);
    expect(location).toContain(`tur=${type}`);
    expect(location).toContain("gun=2027-01-05");
    expect(flash).toContain("Aynı türde yeni bir kayıt ekleyebilirsiniz.");
    expect(await html(admin, location)).toMatch(/name="day"[^>]*value="2027-01-05"/);
  });

  it("kayıt başka güne taşınır; arada değişen kayıt yazılmaz; silinince takvime dönülür", async () => {
    const admin = await signedInAdmin();
    const id = await insertEntry("2027-01-05", "Türkçe denemesi");
    const page = `${ENTRIES}/${id}`;
    expect(await html(admin, page)).toContain('href="/yonetim/takvim?gun=2027-01-05"');
    const old = await html(admin, page);
    const moved = await submitPanel(admin, page, page, await entryFields({ day: "2027-02-10" }));
    expect((await flashAfter(admin, moved)).location).toContain("/yonetim/takvim?gun=2027-02-10");

    // Eski sürümle gönderilen form 409 alır.
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    const stale = new FormData();
    stale.set("_csrf", hiddenValue(old, "_csrf"));
    stale.set("surum", "2020-01-01T00:00:00.000Z");
    for (const [name, value] of Object.entries(await entryFields({ day: "2027-03-01" }))) stale.set(name, value);
    expect((await admin.post(page, stale)).status).toBe(409);
    expect(await lastEntry()).toMatchObject({ day: "2027-02-10" });

    const removed = await submitPanel(admin, page, `${page}/sil`, { onay: "1" });
    const { location, text: flash } = await flashAfter(admin, removed);
    expect(location).toContain("/yonetim/takvim?gun=2027-02-10");
    expect(flash).toContain("silindi");
    expect(await lastEntry()).toBeNull();
  });

  it("kayıtlar listesinde sıradakiler önce, geçen günler sonra gelir; türe göre süzülür", async () => {
    vi.useRealTimers();
    const admin = await signedInAdmin();
    const day = (offset: number) => new Date(Date.now() + (offset * 24 + 3) * 3_600_000).toISOString().slice(0, 10);
    await insertEntry(day(-3), "Üç gün önce");
    await insertEntry(day(5), "Beş gün sonra", { type: "Ders notu" });
    await insertEntry(day(-1), "Dün", { type: "Ders notu" });
    await insertEntry(day(2), "Öbür gün", { start_time: "19:00" });
    const list = await text(admin, ENTRIES);
    expect(list).toMatch(/Öbür gün.*Beş gün sonra.*Dün.*Üç gün önce/);
    const filtered = await text(admin, `${ENTRIES}?tur=${await typeId("Ders notu")}`);
    expect(filtered).toMatch(/Beş gün sonra.*Dün/);
    expect(filtered).not.toContain("Üç gün önce");
  });
});

describe("ay ve yıl görünümü", () => {
  it("taslaklar da görünür; kayda basınca formu, boş güne basınca yeni kayıt açılır", async () => {
    const admin = await signedInAdmin();
    const id = await insertEntry("2026-12-28", "Türkçe denemesi", { start_time: "19:00" });
    const draft = await insertEntry("2026-12-29", "Duyurulmadı", { status: "draft" });
    await insertEntry("2026-12-10", "Geçen kayıt");
    const page = await html(admin, CALENDAR);
    expect(cell(page, "2026-12-28")).toContain(`href="${ENTRIES}/${id}"`);
    expect(cell(page, "2026-12-29")).toContain(`cal__item tone-ink cal__item--draft" href="${ENTRIES}/${draft}"`);
    expect(cell(page, "2026-12-30")).toContain(`href="${ENTRIES}/yeni?gun=2026-12-30"`);
    expect(cell(page, "2026-12-22")).toContain(`href="${ENTRIES}/yeni?gun=2026-12-22"`);
    // Geçen güne kayıt ekleme bağlantısı yoktur.
    expect(cell(page, "2026-12-21")).not.toContain("/yeni");
    expect(cell(page, "2026-12-10")).not.toContain("/yeni");
    // Ayın listesi: gün, saat, kayıt, tür ve durum.
    const list = visibleText(page.slice(page.indexOf('<section class="calendar-list"')));
    expect(list).toMatch(/28 Aralık Pazartesi 19:00 Türkçe denemesi Deneme Yayında Bu güne ekle/);
    expect(list).toMatch(/29 Aralık Salı — Duyurulmadı Deneme Taslak/);
    // Takvim sitenin temasıyla çizilir.
    expect(page).toContain('data-theme="lacivert"');
    expect(page).toContain('<section class="site-colors"');
    expect(page).toContain('href="/takvim" target="_blank"');
  });

  it("başka ay, yıl ve gün adresten açılır; bozuk adreste içinde bulunulan ay görünür", async () => {
    const admin = await signedInAdmin();
    await insertEntry("2027-01-05", "Ocak denemesi");
    const january = await html(admin, `${CALENDAR}?ay=2027-01`);
    expect(january).toContain("Ocak denemesi");
    expect(january).toContain(`href="${CALENDAR}?ay=2027-02"`);
    expect(january).toContain('href="/takvim/2027-01" target="_blank"');
    expect(cell(january, "2027-01-05")).not.toContain("cal__cell--marked");
    const marked = await html(admin, `${CALENDAR}?gun=2027-01-05`);
    expect(cell(marked, "2027-01-05")).toContain("cal__cell--marked");
    // İşaretli gün, üstteki "Yeni takvim kaydı" düğmesinde de hazır gelir.
    expect(marked).toContain(`button button--small" href="${ENTRIES}/yeni?gun=2027-01-05"`);

    const year = await html(admin, `${CALENDAR}?yil=2027`);
    expect(year.match(/<table class="cal cal--mini"/g)).toHaveLength(12);
    expect(year).toContain(`href="${CALENDAR}?gun=2027-01-05"`);
    expect(year).toContain(`href="${ENTRIES}/yeni?gun=2027-06-15"`);
    expect(year).toContain('href="/takvim/2027" target="_blank"');

    for (const query of ["ay=2029-01", "ay=2027-13", "yil=2025", "yil=abc", "gun=2027-02-30", "gun=2031-01-01"]) {
      expect(await html(admin, `${CALENDAR}?${query}`), query).toContain("Aralık 2026");
    }
    // Takvimin ilk ve son ayı.
    expect(await html(admin, `${CALENDAR}?ay=2026-01`)).not.toContain('aria-label="Önceki ay');
    expect(await html(admin, `${CALENDAR}?ay=2028-12`)).not.toContain('aria-label="Sonraki ay');
  });

  it("oturum açılmadan görünmez", async () => {
    const response = await new Browser().get(CALENDAR);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toContain("/yonetim/giris");
  });

  it("canlı yayın takvimde kendiliğinden görünür, kaydına götürür", async () => {
    const admin = await signedInAdmin();
    const stream = await insert("live_streams", {
      title: "Paragraf gecesi",
      source_id: "abcdefghijk",
      starts_at: "2026-12-25T17:00:00.000Z",
    });
    const page = await html(admin, CALENDAR);
    expect(cell(page, "2026-12-25")).toContain(`href="${STREAMS}/${stream}"`);
    expect(visibleText(page)).toMatch(/25 Aralık Cuma 20:00 Paragraf gecesi Canlı yayın Canlı yayınlardan gelir/);
  });
});

describe("hatırlatmalar", () => {
  it("günü gelen ama sitede açılmamış içerik ve yayın kaydı olmayan yayın, takvimde ve panelin ana sayfasında yazar", async () => {
    const admin = await signedInAdmin();
    const video = await insertVideo("taslak", "Taslak video", { status: "draft" });
    await insertEntry("2026-12-20", "Yeni video", { type: "Video", video_id: video });
    await insertEntry("2026-12-22", "Akşam yayını", { type: "Canlı yayın" });
    await insertEntry("2026-12-28", "Türkçe denemesi");
    for (const path of [CALENDAR, "/yonetim"]) {
      const page = await text(admin, path);
      expect(page, path).toContain(
        "“Yeni video” takvimde 20 Aralık gününde, ama “Taslak video” sitede henüz görünmüyor.",
      );
      expect(page, path).toContain("“Akşam yayını” yayını bugün takvimde, ama Canlı yayınlar bölümünde kaydı yok");
    }
    expect(await html(admin, "/yonetim")).toContain(`href="/yonetim/icerik/videolar/${video}">İçeriği aç</a>`);
    // Ana sayfadaki kart: bugün ve sonrası.
    expect(await text(admin, "/yonetim")).toMatch(
      /Takvimde sıradakiler Akşam yayını 22 Aralık 2026 Salı Türkçe denemesi 28 Aralık 2026 Pazartesi Takvimi aç/,
    );

    await env.DB.prepare("UPDATE videos SET status = 'published' WHERE id = ?").bind(video).run();
    await insert("live_streams", {
      title: "Yayın 12",
      source_id: "abcdefghijk",
      starts_at: "2026-12-22T17:00:00.000Z",
    });
    expect(await text(admin, CALENDAR)).not.toContain("Takvimde günü geldi");
  });

  it("kayıt yokken panelin ana sayfası bunu yazar", async () => {
    expect(await text(await signedInAdmin(), "/yonetim")).toContain("Bugün ve sonrası için kayıt yok.");
  });
});

describe("içeriğin kendi kaydı", () => {
  it("takvimdeki günleri görünür; “Takvime ekle” türü ve içeriği hazır getirir", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const page = `/yonetim/icerik/kendini-dene-kategoriler/${exam}`;
    expect(await text(admin, page)).toContain("Takvimde günü yok.");
    const id = await insertEntry("2027-01-05", "Üçüncü deneme", {
      quiz_id: exam,
      start_time: "19:00",
      status: "draft",
    });
    const record = await html(admin, page);
    expect(visibleText(record)).toContain("5 Ocak 2027 Salı, 19:00 Deneme: Üçüncü deneme Taslak");
    expect(record).toContain(`href="${ENTRIES}/${id}"`);
    const add = /href="([^"]*)"[^>]*>\s*Takvime ekle/.exec(record)?.[1]?.replaceAll("&amp;", "&") ?? "";
    expect(add).toBe(`${ENTRIES}/yeni?tur=${await typeId("Deneme")}&icerik=quiz%3A${exam}`);
    expect(await html(admin, add)).toMatch(new RegExp(`<option value="quiz:${exam}" selected`));
  });

  it("ders notu, video ve kitabın kaydında da vardır; türü silinmişse yalnız içerik hazır gelir", async () => {
    const admin = await signedInAdmin();
    const category = await insert("note_categories", { slug: "paragraf", name: "Paragraf" });
    const note = await insert("notes", { category_id: category, slug: "not", title: "Not", body_html: "<p>Metin</p>" });
    const video = await insertVideo("video", "Video");
    const book = await insert("books", { slug: "kitap", title: "Kitap" });
    await env.DB.prepare("DELETE FROM calendar_types WHERE name = 'Kitap'").run();
    for (const [path, target] of [
      [`ders-notlari/${note}`, `tur=${await typeId("Ders notu")}&amp;icerik=note%3A${note}`],
      [`videolar/${video}`, `tur=${await typeId("Video")}&amp;icerik=video%3A${video}`],
      [`kitaplar/${book}`, `yeni?icerik=book%3A${book}`],
    ]) {
      expect(await html(admin, `/yonetim/icerik/${path}`), path).toContain(target);
    }
    // Silinirken takvim kaydı da haber verilir.
    await insertEntry("2027-01-05", "Not günü", { type: "Ders notu", note_id: note });
    expect(await text(admin, `/yonetim/icerik/ders-notlari/${note}`)).toContain("1 takvim kaydı");
  });
});

describe("türler ve renkler", () => {
  it("canlı yayınların türü ve kaydı olan tür silinemez; ötekiler silinir", async () => {
    const admin = await signedInAdmin();
    await insertEntry("2027-01-05", "Türkçe denemesi");
    const remove = async (name: string) => {
      const page = `${TYPES}/${await typeId(name)}`;
      return flashAfter(admin, await submitPanel(admin, page, `${page}/sil`, { onay: "1" }));
    };
    expect((await remove("Deneme")).text).toContain("Kaydı olan tür silinemez");
    expect((await remove("Canlı yayın")).text).toContain("Canlı yayınlar takvime bu türle yazılır");
    expect((await remove("Kitap")).text).toContain("silindi");
    expect(await typeId("Deneme")).toBeGreaterThan(0);
    expect(await typeId("Canlı yayın")).toBeGreaterThan(0);
    expect(await typeId("Kitap")).toBe(0);
  });

  it("ad ve renk değişince site de değişir; aynı ad ve tanınmayan renk kabul edilmez", async () => {
    const admin = await signedInAdmin();
    await insertEntry("2026-12-28", "Türkçe denemesi");
    const page = `${TYPES}/${await typeId("Deneme")}`;
    const saved = await submitPanel(admin, page, page, {
      name: "Deneme sınavı",
      sort_order: "10",
      tone: "accent-line",
    });
    expect(saved.status, await saved.clone().text()).toBe(303);
    expect(await (await new Browser().get("/takvim")).text()).toContain(
      '<span class="cal-tag tone-accent-line">Deneme sınavı</span>',
    );
    const same = await submitPanel(admin, page, page, { name: "Video", sort_order: "10", tone: "ink" });
    expect(same.status).toBe(422);
    const bad = await submitPanel(admin, page, page, { name: "Deneme", sort_order: "10", tone: "mor" });
    expect(bad.status).toBe(422);
  });

  it("sırası yazılmayan yeni tür sona eklenir; formda renkler örnekleriyle görünür", async () => {
    const admin = await signedInAdmin();
    const form = await html(admin, `${TYPES}/yeni`);
    expect(form.match(/<input type="radio"[^>]* name="tone"/g)).toHaveLength(7);
    expect(form).toContain('class="cal-tag tone-accent-soft"');
    await submitPanel(admin, `${TYPES}/yeni`, `${TYPES}/yeni`, { name: "Kamp", sort_order: "", tone: "highlight" });
    expect(
      await env.DB.prepare("SELECT tone, sort_order, content_kind FROM calendar_types WHERE name = 'Kamp'").first(),
    ).toEqual({
      tone: "highlight",
      sort_order: 71,
      content_kind: "",
    });
    expect(await text(admin, TYPES)).toMatch(/Kamp Pastel 71 0/);
  });
});

describe("canlı yayının kaydı", () => {
  it("“Takvimde göster” hazır işaretlidir; kaldırılınca yayın takvime yazılmaz", async () => {
    const admin = await signedInAdmin();
    const form = await html(admin, `${STREAMS}/yeni`);
    expect(form).toMatch(/name="show_on_calendar"[^>]*checked/);
    const fields = {
      title: "Paragraf gecesi",
      source_id: "https://www.youtube.com/live/abcdefghijk",
      starts_at: "2026-12-25T20:00",
      status: "planned",
      description_md: "",
      chat_mode: "approval",
      slow_mode_seconds: "0",
      show_on_home: "1",
    };
    const saved = await submitPanel(admin, `${STREAMS}/yeni`, `${STREAMS}/yeni`, { ...fields, show_on_calendar: "1" });
    expect(saved.status, visibleText(await saved.clone().text()).slice(0, 400)).toBe(303);
    const row = await env.DB.prepare("SELECT id, show_on_calendar FROM live_streams").first<{ id: number }>();
    expect(row).toMatchObject({ show_on_calendar: 1 });
    expect(await (await new Browser().get("/takvim")).text()).toContain("Paragraf gecesi");
    const page = `${STREAMS}/${row?.id}`;
    expect((await submitPanel(admin, page, page, fields)).status).toBe(303);
    expect(await (await new Browser().get("/takvim")).text()).not.toContain("Paragraf gecesi</");
  });
});

describe("yazılar ve önbellek", () => {
  const texts = DEFAULT_SETTINGS.calendar;
  const PAGE = "/yonetim/sayfalar/takvim";
  const textFields = (fields: Record<string, string> = {}): Record<string, string> => ({
    title: texts.title,
    introMd: texts.introMd,
    emptyText: texts.emptyText,
    showOnHome: "1",
    homeTitle: texts.homeTitle,
    homeText: texts.homeText,
    homeCount: String(texts.homeCount),
    ...fields,
  });

  it("yazılar panelden değişir; sayı sınırın dışındaysa kaydedilmez", async () => {
    const admin = await signedInAdmin();
    await insertEntry("2026-12-28", "Türkçe denemesi");
    const saved = await submitPanel(
      admin,
      PAGE,
      PAGE,
      textFields({ title: "Çalışma takvimi", introMd: "Bu ay **çok** çalışıyoruz." }),
    );
    expect(saved.status, await saved.clone().text()).toBe(303);
    const page = await (await new Browser().get("/takvim")).text();
    expect(page).toContain("<h1");
    expect(visibleText(page)).toContain("Çalışma takvimi Bu ay çok çalışıyoruz.");
    expect(page).toContain("<strong>çok</strong>");
    for (const homeCount of ["0", "9"]) {
      const bad = await submitPanel(admin, PAGE, PAGE, textFields({ homeCount }));
      expect(bad.status, homeCount).toBe(422);
      expect(await bad.text()).toContain(asHtml("1 ile 8 arasında"));
    }
  });

  it("kaydetmek, kaydın eski ve yeni ayını, yılını, ana sayfayı ve site haritasını önbellekten siler", async () => {
    const id = await insertEntry("2027-01-05", "Türkçe denemesi");
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const paths = ["/", "/takvim", "/takvim/2027-01", "/takvim/2027-02", "/takvim/2027", "/sitemap.xml", "/kvkk"];
    const states = async () => {
      const result: Record<string, string | null> = {};
      for (const path of paths) result[path] = (await visitor.get(path)).headers.get("X-Cache");
      return result;
    };
    const all = (value: string) => Object.fromEntries(paths.map((path) => [path, value]));
    expect(await states()).toEqual(all("MISS"));
    expect(await states()).toEqual(all("HIT"));
    const page = `${ENTRIES}/${id}`;
    expect((await submitPanel(admin, page, page, await entryFields({ day: "2027-02-10" }))).status).toBe(303);
    expect(await states()).toEqual(all("MISS"));
  });

  it("içerik sitede açılınca takvimin ayı da yenilenir", async () => {
    const video = await insertVideo("yeni-video", "Yeni video", { status: "draft" });
    await insertEntry("2027-02-10", "Yeni video", { type: "Video", video_id: video });
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const month = "/takvim/2027-02";
    expect(await (await visitor.get(month)).text()).not.toContain("/videolar/yeni-video");
    expect((await visitor.get(month)).headers.get("X-Cache")).toBe("HIT");
    const page = `/yonetim/icerik/videolar/${video}`;
    const saved = await submitPanel(admin, page, page, {
      title: "Yeni video",
      slug: "yeni-video",
      youtube_id: "https://youtu.be/vyenivideo0",
      status: "published",
    });
    expect(saved.status, visibleText(await saved.clone().text()).slice(0, 600)).toBe(303);
    const after = await visitor.get(month);
    expect(after.headers.get("X-Cache")).toBe("MISS");
    expect(await after.text()).toContain('href="/videolar/yeni-video"');
  });
});
