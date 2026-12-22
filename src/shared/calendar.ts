// Takvimin ortak kuralları: günler, aylar, adresler ve renkler. Yalnız saf işlevler vardır; veritabanı sorguları
// src/data/calendar.ts, kayıtların ekrana hazırlanması src/services/calendar.ts dosyasındadır.
//
// Gün, Türkiye takvimindeki gündür ve "2027-01-05" biçiminde yazıdır; ay "2027-01" biçimindedir. İkisi de sıralanınca
// zaman sırasına girer, saat dilimiyle kaymaz.

/** Takvimin adresi: içinde bulunulan ay. Öteki aylar /takvim/2027-01, yıllar /takvim/2027 adresindedir. */
export const CALENDAR_PATH = "/takvim";

export const CALENDAR_LIMITS = {
  typeNameMax: 30,
  titleMax: 120,
  descriptionMax: 500,
  linkMax: 500,
  /** Takvimin ilk yılı (sitenin açıldığı yıl): daha eskisi gezilmez, kayıt girilmez. */
  firstYear: 2026,
  /** Bugünün yılından kaç yıl sonrasına kadar gezilebilir ve kayıt girilebilir. */
  yearsAhead: 2,
  /** Ana sayfadaki "sıradakiler" listesinin en az ve en çok uzunluğu (sayısı panelden seçilir). */
  homeItemsMin: 1,
  homeItemsMax: 8,
} as const;

export const MONTH_NAMES = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const;

/** Haftanın günleri, pazartesiden başlayarak. */
export const WEEKDAYS = [
  { name: "Pazartesi", short: "Pzt" },
  { name: "Salı", short: "Sal" },
  { name: "Çarşamba", short: "Çar" },
  { name: "Perşembe", short: "Per" },
  { name: "Cuma", short: "Cum" },
  { name: "Cumartesi", short: "Cmt" },
  { name: "Pazar", short: "Paz" },
] as const;

// ---------------------------------------------------------------------------------------------------------------
// Günler ve aylar

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Takvimde olan bir gün mü: "2027-02-29" yoktur. */
export function isDay(value: string): boolean {
  const match = DAY_RE.exec(value);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  // Date, 31 Şubat gibi olmayan günleri sessizce sonraki aya kaydırır; gidiş-dönüş eşit değilse geçersizdir.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Günün saati: "20:00". */
export function isTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function yearOf(dayOrMonth: string): number {
  return Number(dayOrMonth.slice(0, 4));
}

/** Ayın numarası (1–12). */
function monthNumber(month: string): number {
  return Number(month.slice(5, 7));
}

function monthKey(year: number, month: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/** "2026-12" + 1 → "2027-01". */
export function addMonths(month: string, count: number): string {
  const index = yearOf(month) * 12 + (monthNumber(month) - 1) + count;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

export function monthsOfYear(year: number): string[] {
  return MONTH_NAMES.map((_, index) => monthKey(year, index + 1));
}

export function daysInMonth(month: string): number {
  return new Date(Date.UTC(yearOf(month), monthNumber(month), 0)).getUTCDate();
}

/** Ayın ilk ve son günü (ikisi de dahil). */
export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, "0")}` };
}

export function yearRange(year: number): { from: string; to: string } {
  return { from: `${monthKey(year, 1)}-01`, to: `${monthKey(year, 12)}-31` };
}

/** Haftanın günü: 0 pazartesi, 6 pazar. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
}

/** Ayın haftaları: her hafta pazartesiden pazara yedi gün; ayın dışında kalan günler null. */
export function monthWeeks(month: string): (string | null)[][] {
  const count = daysInMonth(month);
  const lead = weekdayIndex(`${month}-01`);
  const weeks: (string | null)[][] = [];
  for (let index = 0; index < lead + count; index += 7) {
    weeks.push(
      WEEKDAYS.map((_, column) => {
        const date = index + column - lead + 1;
        return date < 1 || date > count ? null : `${month}-${String(date).padStart(2, "0")}`;
      }),
    );
  }
  return weeks;
}

// ---------------------------------------------------------------------------------------------------------------
// Yazılar

/** "2027-01" → "Ocak 2027". */
export function monthTitle(month: string): string {
  return `${monthName(month)} ${yearOf(month)}`;
}

/** Ayın (ya da günün ayının) adı: "Ocak". */
export function monthName(dayOrMonth: string): string {
  return MONTH_NAMES[monthNumber(dayOrMonth) - 1] ?? "";
}

export function weekdayName(day: string): string {
  return WEEKDAYS[weekdayIndex(day)]?.name ?? "";
}

/** Ayın kaçı: 5. */
export function dayNumber(day: string): number {
  return Number(day.slice(8, 10));
}

/** "5 Ocak". */
export function dayTitle(day: string): string {
  return `${dayNumber(day)} ${monthName(day)}`;
}

/** "5 Ocak 2027 Salı". */
export function longDayTitle(day: string): string {
  return `${dayTitle(day)} ${yearOf(day)} ${weekdayName(day)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Adresler

/** Takvimin gezilebilen yılları: ilk yıldan, bugünün yılından yearsAhead sonrasına. */
export function calendarYears(today: string): { first: number; last: number } {
  return { first: CALENDAR_LIMITS.firstYear, last: yearOf(today) + CALENDAR_LIMITS.yearsAhead };
}

export function isCalendarYear(year: number, today: string): boolean {
  const { first, last } = calendarYears(today);
  return Number.isInteger(year) && year >= first && year <= last;
}

/** Kayıt girilebilen bir gün mü: takvimde olan ve gezilebilen yıllardan bir gün. */
export function isCalendarDay(value: string, today: string): boolean {
  return isDay(value) && isCalendarYear(yearOf(value), today);
}

export type CalendarView = { kind: "month"; month: string } | { kind: "year"; year: number };

/** Adresteki "2027-01" ya da "2027"; tanınmayan ya da gezilemeyen değerde null. */
export function parseCalendarView(value: string, today: string): CalendarView | null {
  if (MONTH_RE.test(value)) return isCalendarYear(yearOf(value), today) ? { kind: "month", month: value } : null;
  if (/^\d{4}$/.test(value)) {
    return isCalendarYear(Number(value), today) ? { kind: "year", year: Number(value) } : null;
  }
  return null;
}

/** Ayın sayfası; içinde bulunulan ay takvimin kendi adresindedir. */
export function monthPath(month: string, today: string): string {
  return month === monthOf(today) ? CALENDAR_PATH : `${CALENDAR_PATH}/${month}`;
}

export function yearPath(year: number): string {
  return `${CALENDAR_PATH}/${year}`;
}

/** Günün, ay sayfasındaki listede yeri. */
export function dayAnchor(day: string): string {
  return `gun-${day}`;
}

/** Kaydın, ay sayfasındaki listede yeri. */
export function calendarEntryAnchor(id: number): string {
  return `kayit-${id}`;
}

/**
 * Bir günün kaydı değişince önbellekten silinecek takvim sayfaları: takvimin kendisi, günün ayı ve yılı. Ayın kendi
 * adresi de silinir: içinde bulunulan ay iki adresten de açılabilir.
 */
export function calendarPagesOf(day: unknown): string[] {
  if (typeof day !== "string" || !isDay(day)) return [CALENDAR_PATH];
  return [CALENDAR_PATH, `${CALENDAR_PATH}/${monthOf(day)}`, yearPath(yearOf(day))];
}

// ---------------------------------------------------------------------------------------------------------------
// Renkler

/**
 * Kayıt türlerinin renkleri: temanın renklerinden dolu, açık ve çerçeveli yedi görünüm (src/styles/calendar.css). Renk
 * kodu saklanmaz: sitenin teması değişince takvimin renkleri de değişir. Türün adı her yerde yazıyla da görünür.
 */
export const CALENDAR_TONES = [
  "ink",
  "accent",
  "highlight",
  "ink-soft",
  "accent-soft",
  "ink-line",
  "accent-line",
] as const;
export type CalendarTone = (typeof CALENDAR_TONES)[number];

/** Renklerin paneldeki adları; yanlarında örnekleri görünür. */
export const TONE_LABELS: Record<CalendarTone, string> = {
  ink: "Koyu",
  accent: "Vurgu",
  highlight: "Pastel",
  "ink-soft": "Açık",
  "accent-soft": "Açık vurgu",
  "ink-line": "Çerçeveli",
  "accent-line": "Vurgu çerçeveli",
};

export function isCalendarTone(value: unknown): value is CalendarTone {
  return typeof value === "string" && (CALENDAR_TONES as readonly string[]).includes(value);
}

/** Tanınmayan renkte ilk renk döner: takvim hiçbir zaman renksiz çizilmez. */
export function toneOrDefault(value: unknown): CalendarTone {
  return isCalendarTone(value) ? value : CALENDAR_TONES[0];
}
