// Takvimin sitede ve panelde ortak parçaları: ay tablosu, tür etiketi, renk açıklaması ve gezinme çubuğu
// (src/styles/calendar.css). Sitede günler listeye, panelde kayıt formuna götürür; bağlantıları çağıran sayfa verir.
import type { CalendarItem } from "../services/calendar.ts";
import {
  type CalendarTone,
  dayNumber,
  dayTitle,
  longDayTitle,
  monthTitle,
  monthWeeks,
  WEEKDAYS,
} from "../shared/calendar.ts";
import { Icon } from "./icon.tsx";

/** Hücrede adıyla görünen en çok kayıt; fazlası "+2 kayıt" diye günün listesine gider. */
const ITEMS_PER_CELL = 3;

/** Kayıt türünün etiketi: adı, türün rengiyle. */
export function TypeTag(props: { type: string; tone: CalendarTone }) {
  return <span class={`cal-tag tone-${props.tone}`}>{props.type}</span>;
}

/** Renklerin anlamı: ekrandaki kayıt türleri. */
export function CalendarLegend(props: { types: readonly { type: string; tone: CalendarTone }[] }) {
  if (props.types.length === 0) return null;
  return (
    <ul class="cal-legend" aria-label="Renklerin anlamı">
      {props.types.map((item) => (
        <li>
          <span class={`cal-legend__mark tone-${item.tone}`} aria-hidden="true" />
          {item.type}
        </li>
      ))}
    </ul>
  );
}

export interface CalendarStep {
  href: string;
  /** Gidilen ay ya da yıl: "Şubat 2027". */
  title: string;
}

/** Ayın (ya da yılın) adı; önceki, sonraki, bugün ve ay/yıl bağlantıları. */
export function CalendarBar(props: {
  title: string;
  unit: "ay" | "yıl";
  previous: CalendarStep | null;
  next: CalendarStep | null;
  /** İçinde bulunulan ay (yıl) açıkken verilmez. */
  today: string | null;
  monthHref: string;
  yearHref: string;
}) {
  const arrow = (step: CalendarStep | null, label: string, icon: "arrow-left" | "arrow-right") =>
    step ? (
      <a
        class="cal-bar__arrow"
        href={step.href}
        aria-label={`${label} ${props.unit}: ${step.title}`}
        title={step.title}
      >
        <Icon name={icon} />
      </a>
    ) : (
      <span class="cal-bar__arrow cal-bar__arrow--off" aria-hidden="true">
        <Icon name={icon} />
      </span>
    );
  const view = (label: string, href: string, current: boolean) => (
    <a class="cal-bar__view" href={href} aria-current={current ? "page" : undefined}>
      {label}
    </a>
  );
  return (
    <div class="cal-bar" id="takvim">
      <div class="cal-bar__move">
        {arrow(props.previous, "Önceki", "arrow-left")}
        <h2 class="cal-bar__title">{props.title}</h2>
        {arrow(props.next, "Sonraki", "arrow-right")}
      </div>
      <div class="cal-bar__side">
        {props.today ? (
          <a class="cal-bar__today" href={props.today}>
            Bugün
          </a>
        ) : null}
        <nav class="cal-bar__views" aria-label="Takvimin görünümü">
          {view("Ay", props.monthHref, props.unit === "ay")}
          {view("Yıl", props.yearHref, props.unit === "yıl")}
        </nav>
      </div>
    </div>
  );
}

/** Günün ekran okuyucuya söylenen adı: "5 Ocak: Deneme, Türkçe denemesi; Canlı yayın, Soru çözümü". */
function dayLabel(day: string, items: readonly CalendarItem[]): string {
  const names = items.map((item) => `${item.type}, ${item.title}${item.draft ? " (taslak)" : ""}`);
  return `${dayTitle(day)}: ${names.join("; ")}`;
}

export interface MonthTableProps {
  month: string;
  today: string;
  days: ReadonlyMap<string, CalendarItem[]>;
  /** "mini": yalnız günler (ana sayfa, yıl görünümü). "full": geniş ekranda kayıtların adları da hücrede görünür. */
  size: "mini" | "full";
  /** Kaydı olan günün bağlantısı. */
  dayHref: (day: string) => string;
  /** Hücredeki kaydın bağlantısı ("full"). */
  itemHref?: (item: CalendarItem) => string;
  /** Panelde: o güne kayıt ekleme bağlantısı; eklenmeyen günde (geçmiş) null. */
  addHref?: ((day: string) => string | null) | undefined;
  /** Panelde az önce kaydedilen gün. */
  marked?: string | undefined;
}

/** Hücredeki bir kayıt: saati ve başlığı, türünün rengiyle. */
function CellItem(props: { item: CalendarItem; href: string }) {
  const { item } = props;
  return (
    <li>
      <a class={`cal__item tone-${item.tone}${item.draft ? " cal__item--draft" : ""}`} href={props.href}>
        {item.time ? <span class="cal__time">{item.time}</span> : null}
        <span class="cal__title">{item.title}</span>
        <span class="visually-hidden">{` (${item.type}${item.draft ? ", taslak" : ""})`}</span>
      </a>
    </li>
  );
}

function DayCell(props: MonthTableProps & { day: string }) {
  const { day, size } = props;
  const items = props.days.get(day) ?? [];
  const first = items[0];
  const number = dayNumber(day);
  const isToday = day === props.today;
  const classes = [
    "cal__cell",
    day < props.today ? "cal__cell--past" : "",
    isToday ? "cal__cell--today" : "",
    first ? "cal__cell--on" : "",
    day === props.marked ? "cal__cell--marked" : "",
  ].filter(Boolean);
  const addTo = props.addHref?.(day) ?? null;
  const add = addTo ? (
    <a
      class="cal__add"
      href={addTo}
      aria-label={`${dayTitle(day)} gününe kayıt ekle`}
      title="Kayıt ekle"
      // Yıl görünümünde yüzlerce boş gün vardır: klavyeyle gezinirken atlanırlar, kayıt ay görünümünden de eklenir.
      tabindex={size === "mini" ? -1 : undefined}
    >
      +
    </a>
  ) : null;
  // Kaydı olan gün: dar ekranda ve küçük takvimde türün renginde bir kutu, listedeki yerine götürür.
  const label = `${dayLabel(day, items)}${isToday ? " (bugün)" : ""}`;
  const tile = first ? (
    <a
      class={`cal__day tone-${first.tone}${items.every((item) => item.draft) ? " cal__day--draft" : ""}`}
      href={props.dayHref(day)}
      aria-label={label}
      title={label}
    >
      {number}
      {items.length > 1 ? (
        <span class="cal__count" aria-hidden="true">
          {items.length}
        </span>
      ) : null}
    </a>
  ) : null;
  const plain = (
    <time class="cal__num" datetime={day}>
      {number}
      {isToday ? <span class="visually-hidden"> (bugün)</span> : null}
    </time>
  );
  if (size === "mini") {
    return (
      <td class={classes.join(" ")}>
        {tile ?? plain}
        {first ? null : add}
      </td>
    );
  }
  const shown = items.length > ITEMS_PER_CELL ? items.slice(0, ITEMS_PER_CELL - 1) : items;
  const rest = items.length - shown.length;
  return (
    <td class={classes.join(" ")}>
      {tile}
      <div class="cal__head">
        {plain}
        {isToday ? (
          <span class="cal__today" aria-hidden="true">
            Bugün
          </span>
        ) : null}
        {add}
      </div>
      {first ? (
        <ul class="cal__items">
          {shown.map((item) => (
            <CellItem item={item} href={props.itemHref?.(item) ?? props.dayHref(day)} />
          ))}
          {rest > 0 ? (
            <li>
              <a class="cal__rest" href={props.dayHref(day)}>
                +{rest} kayıt<span class="visually-hidden">{`, ${longDayTitle(day)}`}</span>
              </a>
            </li>
          ) : null}
        </ul>
      ) : null}
    </td>
  );
}

/** Bir ayın tablosu: haftalar satırlarda, pazartesi ilk sütunda. Komşu ayların günleri boş bırakılır. */
export function MonthTable(props: MonthTableProps) {
  return (
    <table class={`cal cal--${props.size}`}>
      <caption class="visually-hidden">{monthTitle(props.month)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map((weekday) => (
            <th scope="col">
              <abbr title={weekday.name}>{weekday.short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {monthWeeks(props.month).map((week) => (
          <tr>
            {week.map((day) =>
              day === null ? <td class="cal__cell cal__cell--blank" /> : <DayCell {...props} day={day} />,
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
