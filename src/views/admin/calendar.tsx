// Panelde takvim: ay ve yıl görünümü, hatırlatmalar, içeriklerin kaydındaki "Takvim" bölümü ve panelin ana sayfasındaki
// kart. Ay tablosu ve gezinme çubuğu siteyle ortaktır (src/views/calendar.tsx); sitenin renkleriyle görünür
// (.site-colors). Kayıtların formu ortak içerik formudur (src/admin/resources.ts, "takvim").
import {
  adminDayPath,
  adminMonthPath,
  adminYearPath,
  CALENDAR_ADMIN_PATH,
  CALENDAR_ENTRY_PATH,
  newCalendarEntryPath,
} from "../../admin/calendar-paths.ts";
import { contentPath } from "../../admin/content-paths.ts";
import type { ContentKind } from "../../data/content.ts";
import { type CalendarItem, type CalendarReminder, itemsByDay, typesOf } from "../../services/calendar.ts";
import {
  addMonths,
  type CalendarView,
  calendarYears,
  dayAnchor,
  dayTitle,
  isCalendarYear,
  longDayTitle,
  monthName,
  monthOf,
  monthsOfYear,
  monthTitle,
  weekdayName,
  yearOf,
} from "../../shared/calendar.ts";
import { CalendarBar, CalendarLegend, type CalendarStep, MonthTable, TypeTag } from "../calendar.tsx";
import { EmptyRow, StatusBadge } from "./layout.tsx";

const STREAMS_PATH = "/yonetim/icerik/canli-yayinlar";

/** Kaydın paneldeki formu; kendiliğinden yazılan yayında yayının kaydı. */
function itemPath(item: CalendarItem): string {
  return item.entryId === null ? `${STREAMS_PATH}/${item.streamId}` : `${CALENDAR_ENTRY_PATH}/${item.entryId}`;
}

/** Bugün ve sonrasındaki günlerde kayıt ekleme bağlantısı vardır; geçmiş günlerde takvim sade kalır. */
const addHref = (today: string) => (day: string) => (day >= today ? newCalendarEntryPath({ day }) : null);

// ---------------------------------------------------------------------------------------------------------------
// Hatırlatmalar

function ReminderText(props: { reminder: CalendarReminder }) {
  const { item, reason } = props.reminder;
  if (reason === "stream") {
    return (
      <>
        “{item.title}” yayını bugün takvimde, ama Canlı yayınlar bölümünde kaydı yok: ziyaretçi yayına siteden giremez.{" "}
        <a href={`${STREAMS_PATH}/yeni`}>Yayın ekle</a>
      </>
    );
  }
  return (
    <>
      “{item.title}” takvimde {dayTitle(item.day)} gününde, ama “{item.content?.title ?? item.title}” sitede henüz
      görünmüyor.{" "}
      <a href={item.content ? contentPath(item.content.kind, item.content.id) : itemPath(item)}>İçeriği aç</a>
    </>
  );
}

/** Günü gelen ama sitede karşılığı olmayan kayıtlar. */
export function CalendarReminders(props: { reminders: readonly CalendarReminder[] }) {
  if (props.reminders.length === 0) return null;
  return (
    <div class="flash flash--warning" role="status">
      <strong>Takvimde günü geldi</strong>
      <ul>
        {props.reminders.map((reminder) => (
          <li>
            <ReminderText reminder={reminder} />
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Ay ve yıl görünümü

/** Listede kaydın durumu: taslak, yayından gelen kayıt, henüz açılmamış içerik. */
function ItemState(props: { item: CalendarItem }) {
  const { item } = props;
  if (item.draft) return <StatusBadge status="draft" label="Taslak" />;
  if (item.entryId === null) return <span class="table__muted">Canlı yayınlardan gelir</span>;
  if (item.pending) return <span class="table__muted">İçerik sitede görünmüyor</span>;
  return <StatusBadge status="published" label="Yayında" />;
}

/** Ayın kayıtları: dar ekranda takvimdeki güne basınca buradaki satırına gidilir. */
function MonthList(props: { month: string; items: readonly CalendarItem[]; today: string }) {
  const { month, items, today } = props;
  if (items.length === 0) {
    return (
      <EmptyRow>
        <p>
          {monthTitle(month)} için kayıt yok.
          {month >= monthOf(today) ? " Eklemek için takvimde bir güne basın." : null}
        </p>
      </EmptyRow>
    );
  }
  const seen = new Set<string>();
  return (
    <div class="table-wrap">
      <table class="table calendar-table">
        <caption class="visually-hidden">{monthTitle(month)} kayıtları</caption>
        <thead>
          <tr>
            <th scope="col">Gün</th>
            <th scope="col">Saat</th>
            <th scope="col">Kayıt</th>
            <th scope="col">Tür</th>
            <th scope="col">Durum</th>
            <th scope="col" class="calendar-table__add">
              <span class="visually-hidden">Yeni kayıt</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const first = !seen.has(item.day);
            seen.add(item.day);
            return (
              <tr id={first ? dayAnchor(item.day) : undefined}>
                <td class="calendar-table__day" data-label="Gün">
                  {dayTitle(item.day)} <span class="table__muted">{weekdayName(item.day)}</span>
                </td>
                <td data-label="Saat">{item.time || <span class="table__muted">—</span>}</td>
                <td class="table__primary">
                  <a href={itemPath(item)}>{item.title}</a>
                </td>
                <td class="site-colors">
                  <TypeTag type={item.type} tone={item.tone} />
                </td>
                <td>
                  <ItemState item={item} />
                </td>
                <td class="table__actions calendar-table__add">
                  {first && item.day >= today ? (
                    <a
                      class="preview-link"
                      href={newCalendarEntryPath({ day: item.day })}
                      aria-label={`${dayTitle(item.day)} gününe kayıt ekle`}
                    >
                      Bu güne ekle
                    </a>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface PageProps {
  today: string;
  items: CalendarItem[];
  /** Az önce kaydedilen ya da formundan dönülen gün. */
  marked: string | undefined;
}

function MonthView(props: PageProps & { month: string }) {
  const { month, today, items } = props;
  const step = (target: string): CalendarStep | null =>
    isCalendarYear(yearOf(target), today) ? { href: adminMonthPath(target), title: monthTitle(target) } : null;
  return (
    <>
      <section class="site-colors" aria-label={monthTitle(month)}>
        <CalendarBar
          title={monthTitle(month)}
          unit="ay"
          previous={step(addMonths(month, -1))}
          next={step(addMonths(month, 1))}
          today={month === monthOf(today) ? null : CALENDAR_ADMIN_PATH}
          monthHref={adminMonthPath(month)}
          yearHref={adminYearPath(yearOf(month))}
        />
        <div class="cal-card">
          <MonthTable
            month={month}
            today={today}
            days={itemsByDay(items)}
            size="full"
            dayHref={(day) => `#${dayAnchor(day)}`}
            itemHref={itemPath}
            addHref={addHref(today)}
            marked={props.marked}
          />
        </div>
        <CalendarLegend types={typesOf(items)} />
      </section>
      <section class="calendar-list" aria-label={`${monthTitle(month)} kayıtları`}>
        <MonthList month={month} items={items} today={today} />
      </section>
    </>
  );
}

function YearView(props: PageProps & { year: number }) {
  const { year, today, items } = props;
  const days = itemsByDay(items);
  const isCurrent = year === yearOf(today);
  const step = (target: number): CalendarStep | null =>
    isCalendarYear(target, today) ? { href: adminYearPath(target), title: String(target) } : null;
  return (
    <section class="site-colors" aria-label={String(year)}>
      <CalendarBar
        title={String(year)}
        unit="yıl"
        previous={step(year - 1)}
        next={step(year + 1)}
        today={isCurrent ? null : adminYearPath(yearOf(today))}
        monthHref={adminMonthPath(isCurrent ? monthOf(today) : monthOf(items[0]?.day ?? `${year}-01-01`))}
        yearHref={adminYearPath(year)}
      />
      <CalendarLegend types={typesOf(items)} />
      <div class="cal-year">
        {monthsOfYear(year).map((month) => {
          const count = items.filter((item) => monthOf(item.day) === month).length;
          return (
            <section class={`cal-card cal-card--month${month === monthOf(today) ? " cal-card--now" : ""}`}>
              <h3 class="cal-card__title">
                <a href={adminMonthPath(month)}>
                  {monthName(month)}
                  <span class="visually-hidden">{` ${year}${count > 0 ? `, ${count} kayıt` : ""}`}</span>
                </a>
              </h3>
              <MonthTable
                month={month}
                today={today}
                days={days}
                size="mini"
                dayHref={adminDayPath}
                addHref={addHref(today)}
              />
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function AdminCalendarView(props: PageProps & { view: CalendarView; reminders: CalendarReminder[] }) {
  const { view, today, items, marked } = props;
  const { first, last } = calendarYears(today);
  return (
    <>
      <CalendarReminders reminders={props.reminders} />
      {view.kind === "month" ? (
        <MonthView month={view.month} today={today} items={items} marked={marked} />
      ) : (
        <YearView year={view.year} today={today} items={items} marked={marked} />
      )}
      <p class="field__hint calendar-note">
        Eklemek için takvimde güne, düzenlemek için kayda basın; {first}–{last} yılları planlanabilir. Canlı yayınlar
        (“Takvimde göster” işaretliyse) kendiliğinden yazılır; aynı gün için “Canlı yayın” türünde bir kayıt girerseniz
        ikisi tek kayıt olur.
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Başka ekranlardaki parçalar

/** Listede tek satırlık kayıt: "5 Ocak 2027 Salı, 20:00". */
const whenText = (item: CalendarItem) => `${longDayTitle(item.day)}${item.time ? `, ${item.time}` : ""}`;

/** Deneme, ders notu, video ve kitabın kaydında: takvimdeki günleri ve "Takvime ekle". */
export function ContentCalendarSection(props: {
  kind: ContentKind;
  id: number;
  items: CalendarItem[];
  typeId: number | undefined;
}) {
  const { items } = props;
  return (
    <section class="form-section panel-section" id="takvim" aria-labelledby="takvim-baslik">
      <h2 class="form-section__title" id="takvim-baslik">
        Takvim
      </h2>
      <p class="field__hint">
        Bunu hangi gün paylaşacağınızı takvime yazın; ziyaretçi önceden görür. Sitede açılınca takvimdeki bağlantısı
        kendiliğinden çıkar.
      </p>
      {items.length === 0 ? (
        <p class="q-empty">Takvimde günü yok.</p>
      ) : (
        <ul class="topic-list topic-list--plain">
          {items.map((item) => (
            <li class="topic-row topic-row--plain">
              <a class="topic-row__name" href={itemPath(item)}>
                {whenText(item)}
              </a>
              <span class="table__muted">
                {item.type}: {item.title}
              </span>
              {item.draft ? <StatusBadge status="draft" label="Taslak" /> : null}
            </li>
          ))}
        </ul>
      )}
      <div class="button-row">
        <a
          class="button button--navy button--small"
          href={newCalendarEntryPath({ typeId: props.typeId, content: { kind: props.kind, id: props.id } })}
        >
          Takvime ekle
        </a>
      </div>
    </section>
  );
}

/** Panelin ana sayfasındaki kart: sıradaki kayıtlar. */
export function CalendarCard(props: { upcoming: readonly CalendarItem[] }) {
  return (
    <section class="card" aria-labelledby="takvim-siradakiler">
      <h2 class="card__title" id="takvim-siradakiler">
        Takvimde sıradakiler
      </h2>
      {props.upcoming.length === 0 ? (
        <p class="table__muted">Bugün ve sonrası için kayıt yok.</p>
      ) : (
        <ul class="list-plain">
          {props.upcoming.map((item) => (
            <li>
              <a href={itemPath(item)}>{item.title}</a>
              <span class="table__muted">
                {whenText(item)}
                {item.draft ? " (taslak)" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p class="card__actions">
        <a class="button button--small" href={CALENDAR_ADMIN_PATH}>
          Takvimi aç
        </a>
      </p>
    </section>
  );
}
