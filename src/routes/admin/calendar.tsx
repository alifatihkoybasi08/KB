// /yonetim/takvim: takvimin paneldeki ay (?ay=2027-01) ve yıl (?yil=2027) görünümü. ?gun=2027-01-05 o günün ayını, gün
// işaretli açar; kayıt kaydedilince ve silinince buraya dönülür (src/admin/resources.ts, "takvim").
//
// Kayıtların ve türlerin formları ortak içerik rotasındadır (src/routes/admin/content.tsx).
import { Hono } from "hono";
import { newCalendarEntryPath } from "../../admin/calendar-paths.ts";
import { istanbulToday, loadMonthItems, loadPanelCalendar, loadYearItems } from "../../services/calendar.ts";
import {
  type CalendarView,
  isCalendarDay,
  monthOf,
  monthPath,
  parseCalendarView,
  yearPath,
} from "../../shared/calendar.ts";
import type { AppEnv } from "../../types.ts";
import { AdminCalendarView } from "../../views/admin/calendar.tsx";
import { ExternalLabel } from "../../views/public/components.tsx";
import { renderAdmin } from "./support.tsx";

export const calendarAdminRoutes = new Hono<AppEnv>();

calendarAdminRoutes.get("/", async (c) => {
  const db = c.env.DB;
  const nowMs = Date.now();
  const today = istanbulToday(nowMs);
  const day = c.req.query("gun") ?? "";
  const marked = isCalendarDay(day, today) ? day : undefined;
  const view: CalendarView = parseCalendarView(c.req.query("yil") ?? c.req.query("ay") ?? "", today) ?? {
    kind: "month",
    month: monthOf(marked ?? today),
  };
  const [items, { reminders }] = await Promise.all([
    view.kind === "month"
      ? loadMonthItems(db, view.month, nowMs, { drafts: true })
      : loadYearItems(db, view.year, nowMs, { drafts: true }),
    loadPanelCalendar(db, nowMs, 0),
  ]);
  const sitePath = view.kind === "month" ? monthPath(view.month, today) : yearPath(view.year);
  return renderAdmin(
    c,
    {
      title: "Takvim",
      lead: "Hangi gün ne paylaşacağınızı planlayın; ziyaretçi sitede görür.",
      actions: (
        <>
          <a class="preview-link" href={sitePath} target="_blank" rel="noopener">
            Sitede gör <ExternalLabel />
          </a>
          <a class="button button--small" href={newCalendarEntryPath({ day: marked })}>
            Yeni takvim kaydı
          </a>
        </>
      ),
    },
    <AdminCalendarView view={view} today={today} items={items} marked={marked} reminders={reminders} />,
  );
});
