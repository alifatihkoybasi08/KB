// Takvimin saf kuralları: günler ve aylar, haftaların dizilişi, adresler, renkler; kayıtlar ile canlı yayınların tek
// listede birleşmesi, bağlantılar, hatırlatmalar; panelde kaydın denetimi, form adresleri ve yazıların ayarı.
import { describe, expect, it } from "vitest";
import migration from "../../migrations/0016_takvim.sql?raw";
import { checkCalendarEntry } from "../../src/admin/calendar-checks.ts";
import { adminDayPath, adminMonthPath, adminYearPath, newCalendarEntryPath } from "../../src/admin/calendar-paths.ts";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import type { CalendarEntryRow, CalendarStreamRow } from "../../src/data/calendar.ts";
import { DEFAULT_SETTINGS, SETTINGS_SCHEMAS } from "../../src/lib/settings.ts";
import {
  calendarItems,
  calendarReminders,
  istanbulToday,
  itemsByDay,
  typesOf,
  upcomingItems,
} from "../../src/services/calendar.ts";
import {
  addMonths,
  CALENDAR_LIMITS,
  CALENDAR_TONES,
  calendarPagesOf,
  calendarYears,
  daysInMonth,
  dayTitle,
  isCalendarDay,
  isDay,
  isTime,
  longDayTitle,
  monthPath,
  monthRange,
  monthsOfYear,
  monthTitle,
  monthWeeks,
  parseCalendarView,
  TONE_LABELS,
  toneOrDefault,
  weekdayName,
  yearPath,
  yearRange,
} from "../../src/shared/calendar.ts";

const TODAY = "2026-12-22";
/** 22 Aralık 2026, Türkiye'de saat 10.00. */
const NOW = Date.parse("2026-12-22T07:00:00.000Z");

describe("günler ve aylar", () => {
  it("yalnız takvimde olan gün ve saat kabul edilir", () => {
    for (const day of ["2026-12-31", "2028-02-29", "2027-01-01"]) expect(isDay(day), day).toBe(true);
    for (const day of [
      "2027-02-29",
      "2027-04-31",
      "2027-13-01",
      "2027-00-10",
      "2027-1-5",
      "05.01.2027",
      "",
      "2027-01",
    ]) {
      expect(isDay(day), day).toBe(false);
    }
    for (const time of ["00:00", "09:30", "23:59"]) expect(isTime(time), time).toBe(true);
    for (const time of ["24:00", "9:30", "12:60", "", "20.00"]) expect(isTime(time), time).toBe(false);
  });

  it("aylar yıl sınırını aşar", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2027-05", 0)).toBe("2027-05");
    expect(addMonths("2027-05", 20)).toBe("2029-01");
    expect(monthsOfYear(2027)).toHaveLength(12);
    expect(monthsOfYear(2027)[8]).toBe("2027-09");
    expect(daysInMonth("2028-02")).toBe(29);
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(yearRange(2027)).toEqual({ from: "2027-01-01", to: "2027-12-31" });
  });

  it("her ayın haftaları pazartesiden pazara yedi gündür; her gün bir kez, kendi sütununda görünür", () => {
    for (const year of [2026, 2027, 2028]) {
      for (const month of monthsOfYear(year)) {
        const weeks = monthWeeks(month);
        const days = weeks.flat().filter((day) => day !== null);
        expect(days, month).toHaveLength(daysInMonth(month));
        expect([...days].sort(), month).toEqual(days);
        for (const week of weeks) {
          expect(week).toHaveLength(7);
          expect(
            week.some((day) => day !== null),
            `${month}: boş hafta`,
          ).toBe(true);
          for (const [column, day] of week.entries()) {
            // Haftanın günü bağımsız yoldan (Intl) doğrulanır.
            if (day === null) continue;
            const name = new Intl.DateTimeFormat("tr-TR", { weekday: "long", timeZone: "UTC" }).format(new Date(day));
            expect(weekdayName(day), day).toBe(name);
            expect(["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"][column]).toBe(name);
          }
        }
      }
    }
  });

  it("ay, gün ve haftanın günü Türkçe yazılır", () => {
    expect(monthTitle("2027-02")).toBe("Şubat 2027");
    expect(dayTitle("2027-01-05")).toBe("5 Ocak");
    expect(longDayTitle("2027-01-05")).toBe("5 Ocak 2027 Salı");
  });

  it("Türkiye'de bugün, UTC gününden üç saat önce değişir", () => {
    expect(istanbulToday(Date.parse("2026-12-31T20:59:59.000Z"))).toBe("2026-12-31");
    expect(istanbulToday(Date.parse("2026-12-31T21:00:00.000Z"))).toBe("2027-01-01");
  });
});

describe("adresler", () => {
  it("takvim ilk yıldan, bugünün yılından iki yıl sonrasına kadar gezilir", () => {
    expect(calendarYears(TODAY)).toEqual({ first: 2026, last: 2028 });
    expect(calendarYears("2030-01-01")).toEqual({ first: 2026, last: 2032 });
    expect(parseCalendarView("2027-01", TODAY)).toEqual({ kind: "month", month: "2027-01" });
    expect(parseCalendarView("2028", TODAY)).toEqual({ kind: "year", year: 2028 });
    for (const bad of ["2025", "2025-12", "2029", "2029-01", "2027-13", "2027-00", "2027-1", "ocak", "", "20271"]) {
      expect(parseCalendarView(bad, TODAY), bad).toBeNull();
    }
    expect(isCalendarDay("2028-12-31", TODAY)).toBe(true);
    for (const bad of ["2029-01-01", "2025-12-31", "2027-02-30", ""])
      expect(isCalendarDay(bad, TODAY), bad).toBe(false);
  });

  it("içinde bulunulan ay takvimin kendi adresindedir", () => {
    expect(monthPath("2026-12", TODAY)).toBe("/takvim");
    expect(monthPath("2027-01", TODAY)).toBe("/takvim/2027-01");
    expect(yearPath(2027)).toBe("/takvim/2027");
  });

  it("günün kaydı değişince ayın ve yılın sayfası da silinir; bozuk günde yalnız takvimin kendisi", () => {
    expect(calendarPagesOf("2027-01-05")).toEqual(["/takvim", "/takvim/2027-01", "/takvim/2027"]);
    expect(calendarPagesOf("2027-02-30")).toEqual(["/takvim"]);
    expect(calendarPagesOf(null)).toEqual(["/takvim"]);
  });

  it("panelin adresleri: gün, tür ve içerik yeni kayıt formunda hazır gelir", () => {
    expect(adminMonthPath("2027-01")).toBe("/yonetim/takvim?ay=2027-01");
    expect(adminYearPath(2027)).toBe("/yonetim/takvim?yil=2027");
    expect(adminDayPath("2027-01-05")).toBe("/yonetim/takvim?gun=2027-01-05");
    expect(adminDayPath(undefined)).toBe("/yonetim/takvim");
    expect(newCalendarEntryPath()).toBe("/yonetim/icerik/takvim/yeni");
    expect(newCalendarEntryPath({ day: "2027-01-05", typeId: 3, content: { kind: "note", id: 12 } })).toBe(
      "/yonetim/icerik/takvim/yeni?gun=2027-01-05&tur=3&icerik=note%3A12",
    );
  });
});

describe("türlerin renkleri", () => {
  // Renklerin gerçekten farklı göründüğü tarayıcı testinde ölçülür (test/e2e/takvim.spec.ts).
  it("veritabanının kabul ettiği renkler ile kodun renkleri ve paneldeki adları birbirini tutar", () => {
    const accepted = /tone IN \(([^)]*)\)/.exec(migration)?.[1]?.match(/[a-z-]+/g);
    expect(accepted).toEqual([...CALENDAR_TONES]);
    expect(Object.keys(TONE_LABELS)).toEqual([...CALENDAR_TONES]);
    expect(new Set(Object.values(TONE_LABELS)).size).toBe(CALENDAR_TONES.length);
  });

  it("tanınmayan renkte ilk renk kullanılır", () => {
    expect(toneOrDefault("accent")).toBe("accent");
    expect(toneOrDefault("mor")).toBe("ink");
    expect(toneOrDefault(undefined)).toBe("ink");
  });
});

const LIVE_TYPE = { name: "Canlı yayın", tone: "accent", sort_order: 20 };

const entry = (id: number, day: string, fields: Partial<CalendarEntryRow> = {}): CalendarEntryRow => ({
  id,
  day,
  start_time: "",
  title: `Kayıt ${id}`,
  description: "",
  status: "published",
  type_name: "Deneme",
  tone: "ink",
  type_kind: "quiz",
  type_sort: 10,
  content_kind: null,
  content_id: null,
  content_title: null,
  content_slug: null,
  content_visible: null,
  quiz_mode: null,
  link_url: "",
  ...fields,
});

const liveEntry = (id: number, day: string, fields: Partial<CalendarEntryRow> = {}) =>
  entry(id, day, { type_name: "Canlı yayın", tone: "accent", type_kind: "live", type_sort: 20, ...fields });

const stream = (id: number, startsAt: string, fields: Partial<CalendarStreamRow> = {}): CalendarStreamRow => ({
  id,
  title: `Yayın ${id}`,
  status: "planned",
  starts_at: startsAt,
  ...fields,
});

const build = (entries: CalendarEntryRow[], streams: CalendarStreamRow[] = [], nowMs = NOW) =>
  calendarItems(entries, streams, LIVE_TYPE, nowMs);

describe("kayıtlar ve canlı yayınlar", () => {
  it("gün, saat ve tür sırasıyla dizilir; saati olmayan kayıt günün başındadır", () => {
    const items = build([
      entry(1, "2027-01-06"),
      entry(2, "2027-01-05", { start_time: "19:00" }),
      entry(3, "2027-01-05", { type_sort: 30 }),
      entry(4, "2027-01-05", { type_sort: 5 }),
      entry(5, "2027-01-05", { start_time: "09:00" }),
    ]);
    expect(items.map((item) => item.entryId)).toEqual([4, 3, 5, 2, 1]);
    expect([...itemsByDay(items)].map(([day, list]) => [day, list.length])).toEqual([
      ["2027-01-05", 4],
      ["2027-01-06", 1],
    ]);
  });

  it("canlı yayın kendi gününde ve saatinde (Türkiye saati) kendiliğinden görünür", () => {
    const [item] = build([], [stream(7, "2026-12-31T21:30:00.000Z")]);
    expect(item).toMatchObject({
      key: "yayin-7",
      day: "2027-01-01",
      time: "00:30",
      title: "Yayın 7",
      type: "Canlı yayın",
      tone: "accent",
      entryId: null,
      streamId: 7,
      link: { href: "/canli-yayin", label: "Yayın sayfası", external: false },
    });
  });

  it("aynı günün “Canlı yayın” kaydı ile yayını tek kayıttır: yazı hocadan, saat ve bağlantı yayından", () => {
    const items = build(
      [
        liveEntry(1, "2026-12-25", {
          title: "Paragraf gecesi",
          start_time: "19:00",
          description: "Sorularını hazırla.",
        }),
      ],
      [stream(7, "2026-12-25T17:00:00.000Z")],
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: "kayit-1",
      title: "Paragraf gecesi",
      description: "Sorularını hazırla.",
      time: "20:00",
      streamId: 7,
      link: { href: "/canli-yayin" },
    });
  });

  it("bir günde iki yayın saat sırasıyla eşleşir; saati yazılmamış kayıt sona kalır", () => {
    const items = build(
      [liveEntry(1, "2026-12-25"), liveEntry(2, "2026-12-25", { start_time: "14:00" })],
      [stream(8, "2026-12-25T17:00:00.000Z"), stream(7, "2026-12-25T11:00:00.000Z")],
    );
    expect(items.map((item) => [item.entryId, item.streamId, item.time])).toEqual([
      [2, 7, "14:00"],
      [1, 8, "20:00"],
    ]);
  });

  it("başka türdeki, başka gündeki ve taslak kayıt yayınla eşleşmez", () => {
    const items = build(
      [entry(1, "2026-12-25"), liveEntry(2, "2026-12-26"), liveEntry(3, "2026-12-25", { status: "draft" })],
      [stream(7, "2026-12-25T17:00:00.000Z")],
    );
    expect(items.filter((item) => item.streamId !== null).map((item) => item.key)).toEqual(["yayin-7"]);
    expect(items).toHaveLength(4);
  });

  it("biten yayın takvimde kalır ama bağlantısı ve “sıradakiler”deki yeri kalkar", () => {
    const later = Date.parse("2026-12-25T18:00:00.000Z");
    const items = build(
      [],
      [
        stream(7, "2026-12-25T17:00:00.000Z", { status: "ended" }),
        stream(8, "2026-12-25T18:30:00.000Z"),
        // Bitirilmemiş ama başlangıcından 12 saat geçmiş yayın da bitmiş sayılır.
        stream(9, "2026-12-25T05:00:00.000Z", { status: "live" }),
      ],
      later,
    );
    expect(items.map((item) => [item.streamId, item.ended, item.link === null])).toEqual([
      [9, true, true],
      [7, true, true],
      [8, false, false],
    ]);
    expect(upcomingItems(items, "2026-12-25").map((item) => item.streamId)).toEqual([8]);
  });

  it("biten yayının kaydında hocanın kendi bağlantısı görünür (ör. yayının videosu)", () => {
    const [item] = build(
      [
        liveEntry(1, "2026-12-21", {
          content_kind: "video",
          content_id: 4,
          content_slug: "paragraf-gecesi",
          content_title: "Paragraf gecesi",
          content_visible: 1,
        }),
      ],
      [stream(7, "2026-12-21T17:00:00.000Z", { status: "ended" })],
    );
    expect(item?.ended).toBe(true);
    expect(item?.link).toEqual({ href: "/videolar/paragraf-gecesi", label: "Videoyu izle", external: false });
  });

  it("“Canlı yayın” türü yoksa yayın kendiliğinden yazılmaz", () => {
    expect(calendarItems([entry(1, "2026-12-25")], [stream(7, "2026-12-25T17:00:00.000Z")], null, NOW)).toHaveLength(1);
  });

  it("bağlantı içeriğin türüne göre adlandırılır; sitede açık olmayan içeriğin bağlantısı çıkmaz", () => {
    const content = (kind: CalendarEntryRow["content_kind"], fields: Partial<CalendarEntryRow> = {}) =>
      build([
        entry(1, "2027-01-05", {
          content_kind: kind,
          content_id: 4,
          content_slug: "ornek",
          content_title: "Örnek",
          content_visible: 1,
          ...fields,
        }),
      ])[0];
    expect(content("quiz", { quiz_mode: "exam" })?.link).toEqual({
      href: "/kendini-dene/ornek",
      label: "Denemeyi çöz",
      external: false,
    });
    expect(content("quiz", { quiz_mode: "practice" })?.link?.label).toBe("Soruları çöz");
    expect(content("note")?.link).toMatchObject({ href: "/ders-notlari/ornek", label: "Notu oku" });
    expect(content("video")?.link).toMatchObject({ href: "/videolar/ornek", label: "Videoyu izle" });
    expect(content("book")?.link).toMatchObject({ href: "/yayinlar/ornek", label: "Kitabı incele" });
    const hidden = content("note", { content_visible: 0 });
    expect(hidden?.link).toBeNull();
    expect(hidden?.pending).toBe(true);
    expect(hidden?.content).toEqual({ kind: "note", id: 4, title: "Örnek" });
  });

  it("elle yazılan adres: site içi aynı sekmede, başka site yeni sekmede açılır", () => {
    const link = (address: string) => build([entry(1, "2027-01-05", { link_url: address })])[0]?.link;
    expect(link("/soru-sor")).toEqual({ href: "/soru-sor", label: "Sayfayı aç", external: false });
    expect(link("https://ornek.com/duyuru")).toEqual({
      href: "https://ornek.com/duyuru",
      label: "Bağlantıyı aç",
      external: true,
    });
    expect(link("")).toBeNull();
  });

  it("renk açıklamasında her tür bir kez, türlerin sırasıyla yazar", () => {
    const items = build(
      [
        entry(1, "2027-01-08", { type_name: "Sınav", tone: "ink-line", type_sort: 60 }),
        entry(2, "2027-01-09"),
        entry(3, "2027-01-10"),
      ],
      [stream(7, "2027-01-04T17:00:00.000Z")],
    );
    expect(typesOf(items)).toEqual([
      { type: "Deneme", tone: "ink", sort: 10 },
      { type: "Canlı yayın", tone: "accent", sort: 20 },
      { type: "Sınav", tone: "ink-line", sort: 60 },
    ]);
  });
});

describe("hocaya hatırlatmalar", () => {
  const pending = {
    content_kind: "note",
    content_id: 4,
    content_slug: "ornek",
    content_title: "Örnek",
    content_visible: 0,
  } as const;
  const reasons = (entries: CalendarEntryRow[], streams: CalendarStreamRow[] = []) =>
    calendarReminders(build(entries, streams), TODAY).map(({ item, reason }) => [item.entryId, reason]);

  it("günü gelen ama sitede açılmamış içerik hatırlatılır; gelecekteki, taslak ve açık olan hatırlatılmaz", () => {
    expect(
      reasons([
        entry(1, "2026-12-20", pending),
        entry(2, TODAY, pending),
        entry(3, "2026-12-23", pending),
        entry(4, TODAY, { ...pending, status: "draft" }),
        entry(5, TODAY, { ...pending, content_visible: 1 }),
        entry(6, TODAY),
      ]),
    ).toEqual([
      [1, "content"],
      [2, "content"],
    ]);
  });

  it("bugünkü yayının Canlı yayınlar bölümünde kaydı yoksa hatırlatılır; kaydı ya da kendi adresi varsa hatırlatılmaz", () => {
    expect(reasons([liveEntry(1, TODAY)])).toEqual([[1, "stream"]]);
    expect(reasons([liveEntry(1, TODAY)], [stream(7, "2026-12-22T17:00:00.000Z")])).toEqual([]);
    expect(reasons([liveEntry(1, TODAY, { link_url: "https://ornek.com/yayin" })])).toEqual([]);
    expect(reasons([liveEntry(1, "2026-12-21"), liveEntry(2, "2026-12-23")])).toEqual([]);
    expect(reasons([], [stream(7, "2026-12-22T17:00:00.000Z")])).toEqual([]);
  });
});

describe("panelde kaydın denetimi", () => {
  const columns = {
    title: "Türkçe denemesi",
    link_url: "",
    quiz_id: null,
    note_id: null,
    video_id: null,
    book_id: null,
  };

  it("başlık boş kalamaz; içerik ile adres birlikte olmaz", () => {
    expect(checkCalendarEntry(columns)).toEqual({});
    expect(checkCalendarEntry({ ...columns, quiz_id: 3 })).toEqual({});
    expect(checkCalendarEntry({ ...columns, link_url: "/soru-sor" })).toEqual({});
    expect(Object.keys(checkCalendarEntry({ ...columns, title: "" }))).toEqual(["title"]);
    expect(Object.keys(checkCalendarEntry({ ...columns, video_id: 3, link_url: "/soru-sor" }))).toEqual(["link_url"]);
  });
});

describe("takvimin yazıları", () => {
  it("ana sayfada listelenen kayıt sayısı sınırlıdır; sayfa formu panelde vardır", () => {
    const schema = SETTINGS_SCHEMAS.calendar;
    const defaults = DEFAULT_SETTINGS.calendar;
    expect(schema.safeParse(defaults).success).toBe(true);
    expect(schema.safeParse({ ...defaults, homeCount: CALENDAR_LIMITS.homeItemsMax }).success).toBe(true);
    expect(schema.safeParse({ ...defaults, homeCount: CALENDAR_LIMITS.homeItemsMax + 1 }).success).toBe(false);
    expect(schema.safeParse({ ...defaults, homeCount: 0 }).success).toBe(false);
    expect(schema.safeParse({ ...defaults, title: "" }).success).toBe(false);
    expect(findPageForm("takvim")?.key).toBe("calendar");
  });
});
