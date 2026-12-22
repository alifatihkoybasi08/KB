// Takvimin paneldeki adresleri: ay/yıl görünümü (src/routes/admin/calendar.tsx) ve kayıtların formu
// (src/admin/resources.ts, "takvim").
import type { ContentKind } from "../data/content.ts";
import { isDay } from "../shared/calendar.ts";
import { contentValue } from "./content-paths.ts";

export const CALENDAR_ADMIN_PATH = "/yonetim/takvim";
export const CALENDAR_ENTRY_PATH = "/yonetim/icerik/takvim";

export const adminMonthPath = (month: string) => `${CALENDAR_ADMIN_PATH}?ay=${month}`;
export const adminYearPath = (year: number) => `${CALENDAR_ADMIN_PATH}?yil=${year}`;

/** Günün ayı, gün işaretli: kayıttan geri dönülünce ve kaydedince açılır. Gün yoksa içinde bulunulan ay. */
export function adminDayPath(day: unknown): string {
  return typeof day === "string" && isDay(day) ? `${CALENDAR_ADMIN_PATH}?gun=${day}` : CALENDAR_ADMIN_PATH;
}

/** Yeni kayıt formu; verilen değerler formda hazır gelir (resources.ts, "preset"). */
export function newCalendarEntryPath(
  preset: { day?: string | undefined; typeId?: number | undefined; content?: { kind: ContentKind; id: number } } = {},
): string {
  const params = new URLSearchParams();
  if (preset.day) params.set("gun", preset.day);
  if (preset.typeId !== undefined) params.set("tur", String(preset.typeId));
  if (preset.content) params.set("icerik", contentValue(preset.content.kind, preset.content.id));
  const query = params.toString();
  return `${CALENDAR_ENTRY_PATH}/yeni${query ? `?${query}` : ""}`;
}
