// Takvimin ekrana hazırlanması: kayıtlar ile planlanan canlı yayınlar tek listede birleşir.
//
// Canlı yayınlar takvime kendiliğinden yazılır (panelde "Takvimde göster" işaretliyse). Hoca aynı gün için "Canlı yayın"
// türünde bir kayıt da girdiyse ikisi tek kayıt olur: yazılar hocanın kaydından, saat ve bağlantı yayından gelir.
import {
  type CalendarEntryRow,
  type CalendarLiveType,
  type CalendarStreamRow,
  contentEntriesQuery,
  contentTypeQuery,
  entriesQuery,
  firstDayQuery,
  liveTypeQuery,
  streamsQuery,
} from "../data/calendar.ts";
import type { ContentKind } from "../data/content.ts";
import { formatTime, fromIstanbulInput, toIstanbulDate } from "../lib/format.ts";
import {
  CALENDAR_LIMITS,
  type CalendarTone,
  calendarEntryAnchor,
  calendarYears,
  isDay,
  monthOf,
  monthRange,
  toneOrDefault,
  yearOf,
  yearRange,
} from "../shared/calendar.ts";
import { effectiveStatus, LIVE_PATH } from "../shared/live.ts";
import { notePath } from "../shared/notes.ts";
import { bookPath, videoPath } from "../shared/paths.ts";
import { quizPath } from "../shared/quiz.ts";

export interface CalendarLink {
  href: string;
  label: string;
  /** Başka bir siteye gider: yeni sekmede açılır. */
  external: boolean;
}

export interface CalendarItem {
  /** Listedeki yeri: "kayit-12"; kendiliğinden yazılan yayında "yayin-3". */
  key: string;
  day: string;
  time: string;
  title: string;
  description: string;
  type: string;
  tone: CalendarTone;
  /** Ziyaretçinin gördüğü bağlantı; içerik sitede açık değilse yoktur. */
  link: CalendarLink | null;
  /** Hocanın girdiği kaydın numarası; kendiliğinden yazılan yayında null. */
  entryId: number | null;
  /** Kaydın karşılığı olan canlı yayın. */
  streamId: number | null;
  /** "Canlı yayın" türünde. */
  live: boolean;
  /** Kaydın bağlandığı içerik (panelde görünür). */
  content: { kind: ContentKind; id: number; title: string } | null;
  /** Yayın bitmiş: "sıradakiler" listesinde yer almaz. */
  ended: boolean;
  draft: boolean;
  /** Seçilen içerik sitede henüz açık değil (panelde görünür). */
  pending: boolean;
  sort: number;
}

/** Türkiye'de bugün. */
export function istanbulToday(nowMs: number): string {
  return toIstanbulDate(new Date(nowMs).toISOString());
}

/** Gün aralığının (ikisi de dahil) ilk ve son anı, ISO zaman olarak. */
function istanbulRange(range: { from: string; to: string }): { fromIso: string; toIso: string } {
  const fromIso = fromIstanbulInput(`${range.from}T00:00`);
  const lastMinute = fromIstanbulInput(`${range.to}T23:59`);
  if (!fromIso || !lastMinute) throw new Error(`Geçersiz gün aralığı: ${range.from} – ${range.to}`);
  return { fromIso, toIso: new Date(Date.parse(lastMinute) + 59_999).toISOString() };
}

function contentLink(kind: ContentKind, slug: string, exam: boolean): CalendarLink {
  switch (kind) {
    case "quiz":
      return { href: quizPath(slug), label: exam ? "Denemeyi çöz" : "Soruları çöz", external: false };
    case "note":
      return { href: notePath(slug), label: "Notu oku", external: false };
    case "video":
      return { href: videoPath(slug), label: "Videoyu izle", external: false };
    case "book":
      return { href: bookPath(slug), label: "Kitabı incele", external: false };
  }
}

function entryLink(row: CalendarEntryRow): CalendarLink | null {
  if (row.content_kind && row.content_slug) {
    return row.content_visible === 1 ? contentLink(row.content_kind, row.content_slug, row.quiz_mode === "exam") : null;
  }
  if (!row.link_url) return null;
  const external = !row.link_url.startsWith("/");
  return { href: row.link_url, label: external ? "Bağlantıyı aç" : "Sayfayı aç", external };
}

const LIVE_LINK: CalendarLink = { href: LIVE_PATH, label: "Yayın sayfası", external: false };

function entryItem(row: CalendarEntryRow): CalendarItem {
  return {
    key: calendarEntryAnchor(row.id),
    day: row.day,
    time: row.start_time,
    title: row.title,
    description: row.description,
    type: row.type_name,
    tone: toneOrDefault(row.tone),
    link: entryLink(row),
    entryId: row.id,
    streamId: null,
    live: row.type_kind === "live",
    content:
      row.content_kind && row.content_id !== null
        ? { kind: row.content_kind, id: row.content_id, title: row.content_title ?? "" }
        : null,
    ended: false,
    draft: row.status !== "published",
    pending: row.content_visible === 0,
    sort: row.type_sort,
  };
}

/** Saati olmayan kayıt günün başında durur. */
function byTime(a: CalendarItem, b: CalendarItem): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  return a.sort - b.sort || (a.entryId ?? 0) - (b.entryId ?? 0);
}

/**
 * Kayıtlar ve yayınlar, gün ve saat sırasıyla tek listede. Bir günün yayınları o günün yayındaki "Canlı yayın" türündeki
 * kayıtlarıyla saat sırasıyla eşleşir; eşleşmeyen yayın kendi kaydıyla görünür. Taslak kayıt eşleşmez: ziyaretçi onu
 * görmez, yayının kendisini görür.
 */
export function calendarItems(
  entries: readonly CalendarEntryRow[],
  streams: readonly CalendarStreamRow[],
  liveType: CalendarLiveType | null,
  nowMs: number,
): CalendarItem[] {
  const items = entries.map(entryItem);
  const waiting = new Map<string, CalendarItem[]>();
  entries.forEach((row, index) => {
    const item = items[index];
    if (!item?.live || item.draft) return;
    waiting.set(row.day, [...(waiting.get(row.day) ?? []), item]);
  });
  // Saati yazılmamış kayıt en sona: saati yazılmış olan, kendi yayınıyla eşleşsin.
  for (const list of waiting.values()) list.sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));

  for (const stream of [...streams].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))) {
    const startsMs = Date.parse(stream.starts_at);
    const day = toIstanbulDate(stream.starts_at);
    if (!isDay(day)) continue;
    const ended = effectiveStatus(stream.status, startsMs, nowMs) === "ended";
    const paired = waiting.get(day)?.shift();
    if (paired) {
      paired.time = formatTime(startsMs);
      paired.streamId = stream.id;
      paired.ended = ended;
      // Yayın bitince kaydın kendi bağlantısı kalır (ör. hocanın sonradan eklediği yayın kaydı).
      if (!ended) paired.link = LIVE_LINK;
      continue;
    }
    if (!liveType) continue;
    items.push({
      key: `yayin-${stream.id}`,
      day,
      time: formatTime(startsMs),
      title: stream.title,
      description: "",
      type: liveType.name,
      tone: toneOrDefault(liveType.tone),
      link: ended ? null : LIVE_LINK,
      entryId: null,
      streamId: stream.id,
      live: true,
      content: null,
      ended,
      draft: false,
      pending: false,
      sort: liveType.sort_order,
    });
  }
  return items.sort(byTime);
}

/** Günlere göre kayıtlar. */
export function itemsByDay(items: readonly CalendarItem[]): Map<string, CalendarItem[]> {
  const days = new Map<string, CalendarItem[]>();
  for (const item of items) days.set(item.day, [...(days.get(item.day) ?? []), item]);
  return days;
}

/** Bugün ve sonrasındaki kayıtlar; biten yayınlar çıkar. */
export function upcomingItems(items: readonly CalendarItem[], today: string): CalendarItem[] {
  return items.filter((item) => item.day >= today && !item.ended);
}

/** Ekrandaki kayıtların türleri (renk açıklaması için), listedeki sırayla. */
export function typesOf(items: readonly CalendarItem[]): { type: string; tone: CalendarTone }[] {
  const types = new Map<string, { type: string; tone: CalendarTone; sort: number }>();
  for (const { type, tone, sort } of items) if (!types.has(type)) types.set(type, { type, tone, sort });
  return [...types.values()].sort((a, b) => a.sort - b.sort || a.type.localeCompare(b.type, "tr"));
}

// ---------------------------------------------------------------------------------------------------------------
// Yükleme

/** Bir sayfada en çok kayıt: bir ayda günde on altı, bir yılda günde beş kayda yeter. */
const MONTH_LIMIT = 500;
const YEAR_LIMIT = 2000;
/** Ana sayfa: içinde bulunulan ayın kayıtları ve sonrakilerin ilkleri. */
const HOME_LIMIT = 120;
/** Sıradaki tek kayıt aranırken: bugünün bitmiş yayınları da sayıldığı için birden çok satır okunur. */
const NEXT_LIMIT = 20;

/** Gün aralığındaki kayıtlar ve yayınlar; drafts: panelde taslaklar da. */
export async function loadCalendarItems(
  db: D1Database,
  range: { from: string; to: string },
  nowMs: number,
  options: { drafts?: boolean; limit?: number } = {},
): Promise<CalendarItem[]> {
  const limit = options.limit ?? MONTH_LIMIT;
  const [entries, streams, liveType] = await db.batch<unknown>([
    entriesQuery(db, range, { drafts: options.drafts ?? false, limit }),
    streamsQuery(db, istanbulRange(range), limit),
    liveTypeQuery(db),
  ]);
  return calendarItems(
    (entries?.results ?? []) as CalendarEntryRow[],
    (streams?.results ?? []) as CalendarStreamRow[],
    ((liveType?.results ?? [])[0] as CalendarLiveType | undefined) ?? null,
    nowMs,
  );
}

export const loadMonthItems = (db: D1Database, month: string, nowMs: number, options: { drafts?: boolean } = {}) =>
  loadCalendarItems(db, monthRange(month), nowMs, options);

export const loadYearItems = (db: D1Database, year: number, nowMs: number, options: { drafts?: boolean } = {}) =>
  loadCalendarItems(db, yearRange(year), nowMs, { ...options, limit: YEAR_LIMIT });

/** Takvimin ilk ayı: en eski kaydın ayı, eski kayıt yoksa bu ay. "Önceki ay" bağlantısı burada biter. */
export async function firstCalendarMonth(db: D1Database, today: string): Promise<string> {
  const row = await firstDayQuery(db, today).first<{ day: string }>();
  const month = monthOf(row?.day ?? today);
  return yearOf(month) < CALENDAR_LIMITS.firstYear ? `${CALENDAR_LIMITS.firstYear}-01` : month;
}

/** Bugünden sonraki ilk kayıt; yoksa null. Boş bir ayda ziyaretçiye sıradaki kaydın yeri gösterilir. */
export async function nextCalendarItem(db: D1Database, nowMs: number): Promise<CalendarItem | null> {
  const today = istanbulToday(nowMs);
  const range = { from: today, to: yearRange(calendarYears(today).last).to };
  return upcomingItems(await loadCalendarItems(db, range, nowMs, { limit: NEXT_LIMIT }), today)[0] ?? null;
}

export interface HomeCalendar {
  today: string;
  /** Küçük takvimin gösterdiği ay: sıradaki ilk kaydın ayı (çoğunlukla içinde bulunulan ay). */
  month: string;
  /** Bu ayın kayıtları (geçmiş günler dahil). */
  monthItems: CalendarItem[];
  /** Bugün ve sonrasındaki ilk kayıtlar. */
  upcoming: CalendarItem[];
}

/** Ana sayfadaki bölüm; bugün ve sonrası için kayıt yoksa null (bölüm çizilmez). */
export async function loadHomeCalendar(db: D1Database, nowMs: number, count: number): Promise<HomeCalendar | null> {
  const today = istanbulToday(nowMs);
  const range = { from: monthRange(monthOf(today)).from, to: yearRange(calendarYears(today).last).to };
  const items = await loadCalendarItems(db, range, nowMs, { limit: HOME_LIMIT });
  const upcoming = upcomingItems(items, today).slice(0, count);
  const first = upcoming[0];
  if (!first) return null;
  const month = monthOf(first.day);
  return { today, month, monthItems: items.filter((item) => monthOf(item.day) === month), upcoming };
}

// ---------------------------------------------------------------------------------------------------------------
// Panel

export interface CalendarReminder {
  item: CalendarItem;
  /** "content": seçilen içerik sitede açılmamış. "stream": bugünkü yayının Canlı yayınlar bölümünde kaydı yok. */
  reason: "content" | "stream";
}

/** Günü bu kadar gün önceye kadar gelmiş, içeriği hâlâ açılmamış kayıtlar hatırlatılır; daha eskisi unutulmuş sayılır. */
const REMINDER_DAYS = 14;

/**
 * Hocaya hatırlatılacak kayıtlar: ziyaretçi günü gelen denemeyi, notu ya da yayını takvimde görür ama sitede bulamaz.
 * Başka bir adrese bağlanan yayın kaydı (ör. başka bir kanaldaki yayın) sayılmaz.
 */
export function calendarReminders(items: readonly CalendarItem[], today: string): CalendarReminder[] {
  return items.flatMap((item): CalendarReminder[] => {
    if (item.draft || item.day > today) return [];
    if (item.pending) return [{ item, reason: "content" }];
    if (item.live && item.day === today && item.streamId === null && item.link === null && item.content === null) {
      return [{ item, reason: "stream" }];
    }
    return [];
  });
}

/** Panelin ana sayfası: hatırlatmalar ve sıradaki kayıtlar (taslaklar da). */
export async function loadPanelCalendar(
  db: D1Database,
  nowMs: number,
  count: number,
): Promise<{ today: string; reminders: CalendarReminder[]; upcoming: CalendarItem[] }> {
  const today = istanbulToday(nowMs);
  const from = istanbulToday(nowMs - REMINDER_DAYS * 24 * 60 * 60 * 1000);
  const range = { from, to: yearRange(calendarYears(today).last).to };
  const items = await loadCalendarItems(db, range, nowMs, { drafts: true, limit: HOME_LIMIT });
  return { today, reminders: calendarReminders(items, today), upcoming: upcomingItems(items, today).slice(0, count) };
}

/** Bir içeriğin takvimdeki kayıtları (taslaklar da), gün sırasıyla; typeId: içerikten eklenen yeni kaydın türü. */
export async function loadContentCalendar(
  db: D1Database,
  kind: ContentKind,
  id: number,
): Promise<{ items: CalendarItem[]; typeId: number | undefined }> {
  const [entries, types] = await db.batch<unknown>([contentEntriesQuery(db, kind, id), contentTypeQuery(db, kind)]);
  return {
    items: ((entries?.results ?? []) as CalendarEntryRow[]).map(entryItem),
    typeId: ((types?.results ?? [])[0] as { id: number } | undefined)?.id,
  };
}
