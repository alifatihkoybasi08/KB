// Türkçe tarih, süre ve sayı biçimleri. Bütün tarihler İstanbul saatine göre gösterilir.
const TIME_ZONE = "Europe/Istanbul";

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});
const dateTimeFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const shortDateTimeFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const longDateFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("tr-TR", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
const numberFormat = new Intl.NumberFormat("tr-TR");

function parse(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string | null | undefined): string {
  const date = parse(value);
  return date ? dateFormat.format(date) : "";
}

export function formatDateTime(value: string | null | undefined): string {
  const date = parse(value);
  return date ? dateTimeFormat.format(date) : "";
}

export function formatShortDateTime(value: string | null | undefined): string {
  const date = parse(value);
  return date ? shortDateTimeFormat.format(date) : "";
}

/** Haftanın günüyle tarih ve saat: "12 Aralık 2026 Cumartesi, 20:00" (canlı yayın saati). */
export function formatLongDateTime(value: string | null | undefined): string {
  const date = parse(value);
  return date ? `${longDateFormat.format(date)}, ${timeFormat.format(date)}` : "";
}

/** Saat ve dakika (İstanbul saati): "20:14". ms: Unix zamanı (milisaniye). */
export function formatTime(ms: number): string {
  return Number.isFinite(ms) ? timeFormat.format(new Date(ms)) : "";
}

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** 2051 -> "34 dk", 4454 -> "1 sa 14 dk". */
export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours === 0) return `${Math.max(minutes, 1)} dk`;
  return minutes === 0 ? `${hours} sa` : `${hours} sa ${minutes} dk`;
}

/** Oynatıcı süresi biçimi: 2051 -> "34:11", 4454 -> "1:14:14". */
export function formatClock(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/**
 * Sayının okunuşundaki son sözcüğe göre ayrılma hâli eki (-den): birler (bir, iki, üç … dokuz) ve onlar (on, yirmi, otuz
 * … doksan; 0: yüz, bin). Örnek: üç → üçten, otuz → otuzdan, kırk → kırktan.
 */
const ONES_FROM = ["", "den", "den", "ten", "ten", "ten", "dan", "den", "den", "dan"];
const TENS_FROM = ["den", "dan", "den", "dan", "tan", "den", "tan", "ten", "den", "dan"];

/**
 * Videodaki bir anın ayrılma hâli: 90 -> "1:30'dan", 63 -> "1:03'ten", 3723 -> "1:02:03'ten". Ek okunuşa uyar ("bir
 * otuz" → otuzdan, "bir sıfır üç" → üçten). Saat yazımındaki gibi sondaki ":00" okunmaz: 600 -> "10:00'dan" (ondan),
 * 3600 -> "1:00:00'den" (birden).
 */
export function formatClockFrom(seconds: number | null | undefined): string {
  const clock = formatClock(seconds);
  if (!clock) return "";
  const groups = clock.split(":").map(Number);
  const spoken = [...groups].reverse().find((group) => group > 0) ?? 0;
  const suffix = spoken % 10 > 0 ? ONES_FROM[spoken % 10] : TENS_FROM[Math.floor(spoken / 10) % 10];
  return `${clock}'${suffix ?? "den"}`;
}

/** ISO 8601 süre (schema.org VideoObject için): 2051 -> "PT34M11S". */
export function isoDuration(seconds: number | null | undefined): string | undefined {
  if (!seconds || seconds <= 0) return undefined;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s ? `${s}S` : ""}`;
}

/**
 * parseClock'un kabul ettiği en uzun süre: 99:59:59. Saat en çok iki hanedir; formatClock'un bu sınıra kadar yazdığı
 * her değer parseClock'tan yeniden geçer (kaydedilen zaman, form açılınca yeniden kaydedilebilmeli).
 */
export const CLOCK_MAX_SECONDS = 99 * 3600 + 59 * 60 + 59;

/** "12:30", "1:02:03" ya da düz saniye ("90") -> saniye; geçersizse ya da 99:59:59'dan uzunsa null. */
export function parseClock(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return seconds <= CLOCK_MAX_SECONDS ? seconds : null;
  }
  const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const [, h, m, s] = match;
  if (Number(m) > 59 || Number(s) > 59) return null;
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
}

/** "ahmet@gmail.com" -> "a***@gmail.com" (yönetim ekranlarında adres göstermeden durum bilgisi için). */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}

// Türkiye 2016'dan beri yıl boyu UTC+3 kullanır (yaz saati uygulaması yok).
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

/** ISO zaman -> <input type="datetime-local"> değeri (İstanbul saati). */
export function toIstanbulInput(value: string | null | undefined): string {
  const date = parse(value);
  return date ? new Date(date.getTime() + ISTANBUL_OFFSET_MS).toISOString().slice(0, 16) : "";
}

/** <input type="datetime-local"> değeri (İstanbul saati) -> ISO zaman; geçersizse null. */
export function fromIstanbulInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00.000Z`);
  // Date, 31 Şubat gibi olmayan günleri sessizce sonraki aya kaydırır; gidiş-dönüş eşit değilse geçersizdir.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 16) !== value) return null;
  return new Date(date.getTime() - ISTANBUL_OFFSET_MS).toISOString();
}

/** ISO zaman -> <input type="date"> değeri (İstanbul günü). */
export function toIstanbulDate(value: string | null | undefined): string {
  return toIstanbulInput(value).slice(0, 10);
}

/** <input type="date"> değeri -> o günün İstanbul saatiyle öğlen 12:00'si (ISO); geçersizse null. */
export function fromIstanbulDate(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? fromIstanbulInput(`${value}T12:00`) : null;
}
