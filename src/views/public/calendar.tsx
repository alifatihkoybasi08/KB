// Takvimin ziyaretçi sayfaları: ay (/takvim, /takvim/2027-01), yıl (/takvim/2027) ve ana sayfadaki bölüm.
//
// Betik gerekmez: aylar arasında bağlantıyla gezilir, "bugün" sunucuda işaretlenir. Takvimdeki günler alttaki listede
// kendi yerlerine götürür; ay tablosu ve gezinme çubuğu panelle ortaktır (src/views/calendar.tsx).
import type { Child } from "hono/jsx";
import type { Settings } from "../../lib/settings.ts";
import { type CalendarItem, type HomeCalendar, itemsByDay, typesOf } from "../../services/calendar.ts";
import {
  CALENDAR_PATH,
  dayAnchor,
  dayNumber,
  dayTitle,
  longDayTitle,
  monthName,
  monthOf,
  monthPath,
  monthsOfYear,
  monthTitle,
  weekdayName,
  yearOf,
  yearPath,
} from "../../shared/calendar.ts";
import { CalendarBar, CalendarLegend, type CalendarStep, MonthTable, TypeTag } from "../calendar.tsx";
import { Icon } from "../icon.tsx";
import { type Crumb, ExternalLabel, Markdown, PageHead, SectionHead } from "./components.tsx";

export type CalendarTexts = Settings["calendar"];

/** Aylar arasında gezerken sayfa başa dönmesin: gidilen sayfa gezinme çubuğundan açılır. */
const BAR = "#takvim";

const dayHref = (day: string, today: string) => `${monthPath(monthOf(day), today)}#${dayAnchor(day)}`;
const itemHref = (item: CalendarItem, today: string) => `${monthPath(monthOf(item.day), today)}#${item.key}`;

// ---------------------------------------------------------------------------------------------------------------
// Günlere göre liste

/** Günün kutusu: ayın kaçı büyük, yanında ay ve haftanın günü. */
function DateBlock(props: { day: string; today: string }) {
  const { day } = props;
  return (
    <p class={day === props.today ? "cal-date cal-date--today" : "cal-date"}>
      <time datetime={day}>
        <span class="cal-date__num">{dayNumber(day)}</span>{" "}
        <span class="cal-date__text">
          {monthName(day)}
          <br />
          {weekdayName(day)}
        </span>
      </time>
      {day === props.today ? <span class="cal-date__today">Bugün</span> : null}
    </p>
  );
}

function Entry(props: { item: CalendarItem; brief: boolean }) {
  const { item } = props;
  return (
    <li class="cal-entry" id={item.key}>
      <p class="cal-entry__meta">
        <TypeTag type={item.type} tone={item.tone} />
        {item.time ? <span class="cal-entry__time">{item.time}</span> : null}
      </p>
      <h3 class="cal-entry__title">{item.title}</h3>
      {item.description && !props.brief ? <p class="cal-entry__text">{item.description}</p> : null}
      {item.link ? (
        <a
          class="link-arrow cal-entry__link"
          href={item.link.href}
          target={item.link.external ? "_blank" : undefined}
          rel={item.link.external ? "noopener noreferrer" : undefined}
        >
          {item.link.label}
          <span class="visually-hidden">{`: ${item.title}`}</span>{" "}
          <Icon name={item.link.external ? "external" : "arrow-right"} />
          {item.link.external ? <ExternalLabel /> : null}
        </a>
      ) : null}
    </li>
  );
}

/** Kayıtlar, günlerine göre: solda tarih, sağda o günün kayıtları. brief: açıklamalar görünmez (ana sayfa). */
function DayList(props: { items: readonly CalendarItem[]; today: string; brief?: boolean }) {
  return (
    <ol class="cal-list">
      {[...itemsByDay(props.items)].map(([day, items]) => (
        <li class="cal-list__day" id={dayAnchor(day)}>
          <DateBlock day={day} today={props.today} />
          <ul class="cal-list__items">
            {items.map((item) => (
              <Entry item={item} brief={props.brief === true} />
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** Kayıt olmayan ay ya da yıl: panelden yazılan metin ve varsa sıradaki kaydın yeri. */
function EmptyPeriod(props: { texts: CalendarTexts; next: CalendarItem | null; today: string }) {
  const { next, today } = props;
  return (
    <div class="cal-empty">
      <p>{props.texts.emptyText}</p>
      {next ? (
        <a class="link-arrow" href={itemHref(next, today)}>
          Sıradaki: {dayTitle(next.day)}, {next.title} <Icon name="arrow-right" />
        </a>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Sayfalar

function CalendarHead(props: { texts: CalendarTexts; crumb?: string }) {
  const { texts, crumb } = props;
  const crumbs: Crumb[] = crumb
    ? [{ href: "/", label: "Ana sayfa" }, { href: CALENDAR_PATH, label: texts.title }, { label: crumb }]
    : [{ href: "/", label: "Ana sayfa" }, { label: texts.title }];
  return (
    <PageHead title={texts.title} breadcrumb={crumbs}>
      {texts.introMd ? <Markdown source={texts.introMd} top={2} class="page-head__lead cal-intro" /> : null}
    </PageHead>
  );
}

export interface MonthPageProps {
  texts: CalendarTexts;
  today: string;
  month: string;
  items: CalendarItem[];
  /** Önceki ve sonraki ay; takvimin ucunda null. */
  previous: string | null;
  next: string | null;
  /** Ay boşsa bugünden sonraki ilk kayıt. */
  upcoming: CalendarItem | null;
}

export function CalendarMonthPage(props: MonthPageProps) {
  const { texts, today, month, items } = props;
  const isCurrent = month === monthOf(today);
  const step = (target: string | null): CalendarStep | null =>
    target ? { href: `${monthPath(target, today)}${BAR}`, title: monthTitle(target) } : null;
  // İçinde bulunulan ayda geçen günler listenin sonunda kalır: ziyaretçi önce sıradakini görür.
  const past = isCurrent ? items.filter((item) => item.day < today) : [];
  const rest = isCurrent ? items.filter((item) => item.day >= today) : items;
  return (
    <>
      <CalendarHead texts={texts} crumb={isCurrent ? undefined : monthTitle(month)} />
      <section class="section section--calendar">
        <div class="container">
          <CalendarBar
            title={monthTitle(month)}
            unit="ay"
            previous={step(props.previous)}
            next={step(props.next)}
            today={isCurrent ? null : `${CALENDAR_PATH}${BAR}`}
            monthHref={`${monthPath(month, today)}${BAR}`}
            yearHref={`${yearPath(yearOf(month))}${BAR}`}
          />
          <div class="cal-card">
            <MonthTable
              month={month}
              today={today}
              days={itemsByDay(items)}
              size="full"
              dayHref={(day) => `#${dayAnchor(day)}`}
              itemHref={(item) => `#${item.key}`}
            />
          </div>
          <CalendarLegend types={typesOf(items)} />
          {items.length === 0 ? <EmptyPeriod texts={texts} next={props.upcoming} today={today} /> : null}
          {rest.length > 0 ? <DayList items={rest} today={today} /> : null}
          {past.length > 0 ? (
            <div class="cal-past">
              <h2 class="cal-past__title">Geçen günler</h2>
              <DayList items={past} today={today} />
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}

export interface YearPageProps {
  texts: CalendarTexts;
  today: string;
  year: number;
  items: CalendarItem[];
  previous: number | null;
  next: number | null;
  upcoming: CalendarItem | null;
}

export function CalendarYearPage(props: YearPageProps) {
  const { texts, today, year, items } = props;
  const isCurrent = year === yearOf(today);
  const days = itemsByDay(items);
  const counts = new Map<string, number>();
  for (const item of items) counts.set(monthOf(item.day), (counts.get(monthOf(item.day)) ?? 0) + 1);
  // "Ay" görünümü: bu yılda içinde bulunulan ay, başka yılda ilk kaydın ayı.
  const month = isCurrent ? monthOf(today) : monthOf(items[0]?.day ?? `${year}-01-01`);
  const step = (target: number | null): CalendarStep | null =>
    target === null ? null : { href: `${yearPath(target)}${BAR}`, title: String(target) };
  return (
    <>
      <CalendarHead texts={texts} crumb={String(year)} />
      <section class="section section--calendar">
        <div class="container">
          <CalendarBar
            title={String(year)}
            unit="yıl"
            previous={step(props.previous)}
            next={step(props.next)}
            today={isCurrent ? null : `${yearPath(yearOf(today))}${BAR}`}
            monthHref={`${monthPath(month, today)}${BAR}`}
            yearHref={`${yearPath(year)}${BAR}`}
          />
          {items.length === 0 ? <EmptyPeriod texts={texts} next={props.upcoming} today={today} /> : null}
          <CalendarLegend types={typesOf(items)} />
          <div class="cal-year">
            {monthsOfYear(year).map((item) => {
              const count = counts.get(item) ?? 0;
              return (
                <section
                  class={
                    item === monthOf(today) ? "cal-card cal-card--month cal-card--now" : "cal-card cal-card--month"
                  }
                >
                  <h3 class="cal-card__title">
                    <a href={`${monthPath(item, today)}${BAR}`}>
                      {monthName(item)}
                      <span class="visually-hidden">{` ${year}${count > 0 ? `, ${count} kayıt` : ""}`}</span>
                    </a>
                  </h3>
                  <MonthTable
                    month={item}
                    today={today}
                    days={days}
                    size="mini"
                    dayHref={(day) => dayHref(day, today)}
                  />
                </section>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Ana sayfa

/** Ana sayfadaki bölüm: solda ayın küçük takvimi, sağda sıradaki kayıtlar. */
export function HomeCalendarSection(props: { texts: CalendarTexts; calendar: HomeCalendar; children?: Child }) {
  const { texts, calendar } = props;
  const { today, month } = calendar;
  return (
    <section class="section" aria-labelledby="takvim-baslik">
      <div class="container">
        <SectionHead id="takvim-baslik" title={texts.homeTitle} lead={texts.homeText || undefined}>
          <a class="link-arrow" href={CALENDAR_PATH}>
            Bütün takvim <Icon name="arrow-right" />
          </a>
        </SectionHead>
        <div class="cal-home">
          <div class="cal-card cal-card--home">
            <p class="cal-card__title">
              <a href={`${monthPath(month, today)}${BAR}`}>{monthTitle(month)}</a>
            </p>
            <MonthTable
              month={month}
              today={today}
              days={itemsByDay(calendar.monthItems)}
              size="mini"
              dayHref={(day) => dayHref(day, today)}
            />
          </div>
          <DayList items={calendar.upcoming} today={today} brief />
        </div>
      </div>
    </section>
  );
}

/** Sayfanın arama sonuçlarındaki açıklaması: ilk kayıtların günleri ve başlıkları. */
export function calendarDescription(items: readonly CalendarItem[]): string {
  return items
    .slice(0, 4)
    .map((item) => `${longDayTitle(item.day)}: ${item.title}`)
    .join(". ");
}
