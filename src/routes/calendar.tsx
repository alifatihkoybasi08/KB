// Takvim: içinde bulunulan ay (/takvim), başka bir ay (/takvim/2027-01) ve yıl (/takvim/2027).
//
// Sayfalar herkese aynıdır ve önbelleğe alınır; ay adresin yolundadır (önbellek anahtarı sorgu parametrelerini atar,
// src/lib/page-cache.ts). Menüde bağlantısı yoktur: ana sayfadaki bölümden ve alt bilgiden açılır.
import { type Context, Hono } from "hono";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import {
  firstCalendarMonth,
  istanbulToday,
  loadMonthItems,
  loadYearItems,
  nextCalendarItem,
} from "../services/calendar.ts";
import {
  addMonths,
  CALENDAR_PATH,
  calendarYears,
  monthOf,
  monthPath,
  monthTitle,
  parseCalendarView,
  yearOf,
  yearPath,
} from "../shared/calendar.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { CalendarMonthPage, CalendarYearPage, calendarDescription } from "../views/public/calendar.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

export const calendarRoutes = new Hono<AppEnv>();

async function monthPage(c: Context<AppEnv>, month: string, nowMs: number) {
  const db = c.env.DB;
  const today = istanbulToday(nowMs);
  const [chrome, items, first] = await Promise.all([
    loadChrome(c),
    loadMonthItems(db, month, nowMs),
    firstCalendarMonth(db, today),
  ]);
  const texts = chrome.settings.calendar;
  const last = `${calendarYears(today).last}-12`;
  return renderPublic(
    c,
    chrome,
    {
      title: month === monthOf(today) ? texts.title : `${texts.title}: ${monthTitle(month)}`,
      description: excerpt(calendarDescription(items) || markdownToText(texts.introMd), 160) || undefined,
      path: monthPath(month, today),
      // Kaydı olmayan aylar arama motorlarına kapalıdır (boş sayfa dizine girmesin).
      noindex: items.length === 0,
    },
    <CalendarMonthPage
      texts={texts}
      today={today}
      month={month}
      items={items}
      previous={month > first ? addMonths(month, -1) : null}
      next={month < last ? addMonths(month, 1) : null}
      upcoming={items.length === 0 ? await nextCalendarItem(db, nowMs) : null}
    />,
    { cacheable: true },
  );
}

async function yearPage(c: Context<AppEnv>, year: number, nowMs: number) {
  const db = c.env.DB;
  const today = istanbulToday(nowMs);
  const [chrome, items, first] = await Promise.all([
    loadChrome(c),
    loadYearItems(db, year, nowMs),
    firstCalendarMonth(db, today),
  ]);
  const texts = chrome.settings.calendar;
  return renderPublic(
    c,
    chrome,
    {
      title: `${texts.title}: ${year}`,
      description: excerpt(calendarDescription(items) || markdownToText(texts.introMd), 160) || undefined,
      path: yearPath(year),
      noindex: items.length === 0,
    },
    <CalendarYearPage
      texts={texts}
      today={today}
      year={year}
      items={items}
      previous={year > yearOf(first) ? year - 1 : null}
      next={year < calendarYears(today).last ? year + 1 : null}
      upcoming={items.length === 0 ? await nextCalendarItem(db, nowMs) : null}
    />,
    { cacheable: true },
  );
}

calendarRoutes.get(CALENDAR_PATH, (c) => {
  const nowMs = Date.now();
  return monthPage(c, monthOf(istanbulToday(nowMs)), nowMs);
});

calendarRoutes.get(`${CALENDAR_PATH}/:period{[0-9]{4}(?:-[0-9]{2})?}`, (c) => {
  const nowMs = Date.now();
  const view = parseCalendarView(c.req.param("period"), istanbulToday(nowMs));
  if (!view) throw new HttpError(404);
  return view.kind === "month" ? monthPage(c, view.month, nowMs) : yearPage(c, view.year, nowMs);
});
