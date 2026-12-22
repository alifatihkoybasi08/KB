// İçerik türleri (kitap, video, sınav...) için ortak liste ve form ekranları. Alanlar src/admin/resources.ts
// tanımlarından çizilir.
import type { Child } from "hono/jsx";
import { pairedFields } from "../../admin/form-layout.ts";
import {
  contentValueOf,
  FILTER_NONE,
  type FieldDef,
  type FormValues,
  type LinkValue,
  type ListFilters,
  type ListResult,
  type LoadedOptions,
  linkRowProblem,
  MAX_LINKS,
  NOTE_IMAGE_UPLOAD_PATH,
  type ResourceDef,
  rowLabel,
  type Usage,
} from "../../admin/resources.ts";
import { MARKDOWN_HINT } from "../../admin/settings-forms.ts";
import type { AppConfig } from "../../config.ts";
import { ASSETS } from "../../generated/assets.ts";
import { formatClock, formatDate, formatShortDateTime } from "../../lib/format.ts";
import { LIVE_SOURCE } from "../../lib/live-source.ts";
import { mediaUrl } from "../../lib/media.ts";
import { istanbulToday } from "../../services/calendar.ts";
import { CALENDAR_TONES, calendarYears, longDayTitle, TONE_LABELS, toneOrDefault } from "../../shared/calendar.ts";
import { NOTE_LIMITS } from "../../shared/notes.ts";
import { excerpt } from "../../shared/text.ts";
import {
  CheckField,
  ExternalLabel,
  SelectField,
  SelectOptions,
  TextAreaField,
  TextField,
} from "../public/components.tsx";
import { AdminPagination, CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";

export function resourcePath(resource: ResourceDef, suffix = ""): string {
  return `/yonetim/icerik/${resource.key}${suffix}`;
}

/** Kayıttan geri dönülen ekran: kaydın kendi ekranı (ör. takvimde kaydın ayı) ya da türünün listesi. */
export function resourceHome(resource: ResourceDef, record: Record<string, unknown>): { href: string; label: string } {
  return resource.home
    ? { href: resource.home.path(record), label: resource.home.label }
    : { href: resourcePath(resource), label: resource.title };
}

// ---------------------------------------------------------------------------------------------------
// Liste

/** Listedeki durum rozetlerinin kısa adları (kitap, video: Yayında/Taslak; canlı yayın: Planlandı/Canlı/Bitti). */
const STATUS_BADGES: Record<string, string> = {
  published: "Yayında",
  draft: "Taslak",
  planned: "Planlandı",
  live: "Canlı",
  ended: "Bitti",
};

function displayValue(field: FieldDef, value: unknown, options: LoadedOptions): Child {
  if (value === null || value === undefined || value === "") return <span class="table__muted">—</span>;
  switch (field.kind) {
    case "select": {
      if (field.name === "status") {
        const label = STATUS_BADGES[String(value)] ?? String(value);
        return <StatusBadge status={String(value)} label={label} />;
      }
      return options[field.name]?.find((option) => option.value === String(value))?.label ?? String(value);
    }
    case "bool":
      if (field.name === "is_active") {
        return value === 1 ? (
          <StatusBadge status="active" label="Görünür" />
        ) : (
          <StatusBadge status="inactive" label="Gizli" />
        );
      }
      return value === 1 ? "Evet" : <span class="table__muted">—</span>;
    case "clock":
      return formatClock(Number(value));
    case "date":
      return formatDate(String(value));
    case "datetime":
      return formatShortDateTime(String(value));
    case "day":
      return longDayTitle(String(value));
    case "content":
      return options[field.name]?.find((option) => option.value === value)?.label ?? "—";
    case "tone": {
      const tone = toneOrDefault(value);
      return <span class={`site-colors cal-tag tone-${tone}`}>{TONE_LABELS[tone]}</span>;
    }
    case "url": {
      try {
        const url = new URL(String(value));
        return (
          <span class="table__muted">
            {excerpt(url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, ""), 48)}
          </span>
        );
      } catch {
        return String(value);
      }
    }
    default:
      return excerpt(String(value), 90);
  }
}

export function ResourceListView(props: {
  config: AppConfig;
  resource: ResourceDef;
  list: ListResult;
  options: LoadedOptions;
  search: string;
  filters: ListFilters;
  /** Duyurularda şu an sitede gösterilen kayıt. */
  liveId?: number | null;
}) {
  const { resource, list } = props;
  const fields = resource.listFields
    .map((name) => resource.fields.find((field) => field.name === name))
    .filter((field): field is FieldDef => Boolean(field));
  const listFilters = resource.listFilters ?? [];
  const href = (page: number) => {
    const params = new URLSearchParams();
    if (props.search) params.set("ara", props.search);
    for (const [param, value] of Object.entries(props.filters)) params.set(param, value);
    if (page > 1) params.set("sayfa", String(page));
    const query = params.toString();
    return resourcePath(resource) + (query ? `?${query}` : "");
  };
  const filtered = Boolean(props.search) || Object.keys(props.filters).length > 0;
  const columns = resource.listColumns ?? [];
  const imageField = resource.listImage
    ? resource.fields.find((field) => field.name === resource.listImage)
    : undefined;

  return (
    <>
      {resource.searchColumns || listFilters.length > 0 ? (
        <form
          class={
            listFilters.length > 1
              ? "admin-search admin-search--filters"
              : listFilters.length === 1
                ? "admin-search admin-search--filter"
                : "admin-search"
          }
          method="get"
          action={resourcePath(resource)}
        >
          {listFilters.map((filter) => (
            <>
              <label class="visually-hidden" for={`suz-${filter.param}`}>
                {filter.label}
              </label>
              <select class="select admin-search__filter" id={`suz-${filter.param}`} name={filter.param}>
                <option value="">{filter.allLabel}</option>
                {filter.noneLabel ? (
                  <option value={FILTER_NONE} selected={props.filters[filter.param] === FILTER_NONE}>
                    {filter.noneLabel}
                  </option>
                ) : null}
                <SelectOptions options={props.options[filter.field] ?? []} value={props.filters[filter.param]} />
              </select>
            </>
          ))}
          {resource.searchColumns ? (
            <>
              <label class="visually-hidden" for="kayit-ara">
                {resource.title} içinde ara
              </label>
              <input
                class="input"
                id="kayit-ara"
                type="search"
                name="ara"
                value={props.search}
                placeholder={resource.searchPlaceholder ?? "Başlıkta ara"}
                maxlength={100}
              />
            </>
          ) : null}
          <button class="button button--navy button--small" type="submit">
            {resource.searchColumns ? "Ara" : "Süz"}
          </button>
          {filtered ? (
            <a class="button button--outline button--small" href={resourcePath(resource)}>
              Temizle
            </a>
          ) : null}
        </form>
      ) : null}
      {list.rows.length === 0 ? (
        <EmptyRow>
          <p>
            {filtered ? "Aramanıza uyan kayıt yok." : `Henüz ${resource.singular.toLocaleLowerCase("tr")} eklenmemiş.`}
          </p>
          {filtered ? null : (
            <p>
              <a class="button button--small" href={resourcePath(resource, "/yeni")}>
                Yeni {resource.singular.toLocaleLowerCase("tr")} ekle
              </a>
            </p>
          )}
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                {imageField ? (
                  <th scope="col">
                    <span class="visually-hidden">Görsel</span>
                  </th>
                ) : null}
                {fields.map((field) => (
                  <th scope="col">{field.listLabel ?? field.label}</th>
                ))}
                {columns.map((column) => (
                  <th scope="col">{column.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => {
                const editHref = resourcePath(resource, `/${String(row.id)}`);
                const imageKey = imageField ? row[imageField.name] : null;
                const src = typeof imageKey === "string" ? mediaUrl(props.config, imageKey) : null;
                return (
                  <tr>
                    {imageField ? (
                      <td class="table__thumb">
                        {src ? (
                          <img
                            class={imageField.image?.wide ? "thumb thumb--wide" : "thumb"}
                            src={src}
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <span class={imageField.image?.wide ? "thumb thumb--wide" : "thumb"} />
                        )}
                      </td>
                    ) : null}
                    {fields.map((field, index) =>
                      index === 0 ? (
                        <td class="table__primary">
                          <a href={editHref}>
                            {resource.label
                              ? rowLabel(resource, row)
                              : excerpt(String(row[field.name] ?? `#${String(row.id)}`), 110)}
                          </a>
                          {props.liveId !== undefined && props.liveId === row.id ? (
                            <>
                              {" "}
                              <StatusBadge status="published" label="Şu an sitede" />
                            </>
                          ) : null}
                        </td>
                      ) : (
                        <td data-label={field.listLabel ?? field.label}>
                          {displayValue(
                            field,
                            field.kind === "content" ? contentValueOf(row) : row[field.name],
                            props.options,
                          )}
                        </td>
                      ),
                    )}
                    {columns.map((column) => (
                      <td data-label={column.label}>{column.value(row)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p class="table__muted">Toplam {list.total} kayıt.</p>
      <AdminPagination page={list.page} totalPages={list.totalPages} href={href} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Form

function stringValue(values: FormValues, name: string): string {
  const value = values[name];
  return typeof value === "string" ? value : "";
}

function FormErrors(props: { errors: Record<string, string>; resource: ResourceDef }) {
  const entries = Object.entries(props.errors);
  if (entries.length === 0) return null;
  const labels = new Map(props.resource.fields.map((field) => [field.name, field.label]));
  return (
    <div class="flash flash--error" role="alert" id="form-hatalari" tabindex={-1}>
      <strong>Kaydedilmedi.</strong>
      <ul class="list-plain">
        {entries.map(([name, message]) => {
          const label = labels.get(name);
          return <li>{label ? <a href={`#alan-${name}`}>{`${label}: ${message}`}</a> : message}</li>;
        })}
      </ul>
    </div>
  );
}

function ImageInput(props: {
  config: AppConfig;
  field: FieldDef;
  currentKey: string | null;
  error?: string | undefined;
}) {
  const { field } = props;
  const src = props.currentKey ? mediaUrl(props.config, props.currentKey) : null;
  const id = `alan-${field.name}`;
  const wide = field.image?.wide;
  return (
    <div class="field field--full">
      <span class="field__label">{field.label}</span>
      {field.hint ? (
        <p class="field__hint" id={`${id}-ipucu`}>
          {field.hint}
        </p>
      ) : null}
      <div class={wide ? "image-field image-field--wide" : "image-field"}>
        {src ? (
          <img class="image-field__preview" src={src} alt="Şu anki görsel" />
        ) : (
          <div class="image-field__preview image-field__empty" aria-hidden="true">
            Görsel yok
          </div>
        )}
        <div class="field">
          <label class="field__label" for={id}>
            {src ? "Yeni görsel seç (eskisinin yerine geçer)" : "Görsel seç"}
          </label>
          <input
            class="input"
            id={id}
            name={field.name}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            data-image-input
            data-max-edge={field.image?.maxEdge ? String(field.image.maxEdge) : undefined}
            data-keep-alpha={field.image?.keepAlpha ? "" : undefined}
            aria-invalid={props.error ? "true" : undefined}
            aria-describedby={
              [props.error ? `${id}-hata` : "", field.hint ? `${id}-ipucu` : ""].filter(Boolean).join(" ") || undefined
            }
          />
          {src ? (
            <label class="check" for={`${id}-kaldir`}>
              <input type="checkbox" id={`${id}-kaldir`} name={`${field.name}_kaldir`} value="1" />
              <span>Görseli kaldır</span>
            </label>
          ) : null}
          {props.error ? (
            <p class="field__error" id={`${id}-hata`}>
              {props.error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function LinksInput(props: { field: FieldDef; links: LinkValue[]; error?: string | undefined }) {
  const { field } = props;
  const rows = Array.from({ length: MAX_LINKS }, (_, index) => props.links[index] ?? { label: "", url: "" });
  const errorId = `alan-${field.name}-hata`;
  return (
    <fieldset class="field field--full field-group" id={`alan-${field.name}`}>
      <legend>{field.label}</legend>
      {field.hint ? <p class="field__hint">{field.hint}</p> : null}
      <div class="links-editor">
        {rows.map((link, index) => {
          // Hata varsa hatalı satırların hatalı kutuları işaretlenir (hata yazısı bütün satırları sayar).
          const problem = props.error ? linkRowProblem(link) : null;
          return (
            <div class="links-editor__row">
              <label class="visually-hidden" for={`alan-${field.name}-yazi-${index}`}>
                {index + 1}. bağlantının yazısı
              </label>
              <input
                class="input"
                id={`alan-${field.name}-yazi-${index}`}
                name={`${field.name}_yazi_${index}`}
                value={link.label}
                maxlength={60}
                placeholder={index === 0 ? "Örnek: Kitapyurdu" : "Mağaza adı"}
                aria-invalid={problem === "label" ? "true" : undefined}
                aria-describedby={problem === "label" ? errorId : undefined}
              />
              <label class="visually-hidden" for={`alan-${field.name}-adres-${index}`}>
                {index + 1}. bağlantının adresi
              </label>
              <input
                class="input"
                id={`alan-${field.name}-adres-${index}`}
                name={`${field.name}_adres_${index}`}
                type="url"
                value={link.url}
                maxlength={1000}
                placeholder="https://"
                spellcheck={false}
                aria-invalid={problem === "url" ? "true" : undefined}
                aria-describedby={problem === "url" ? errorId : undefined}
              />
            </div>
          );
        })}
      </div>
      {props.error ? (
        <p class="field__error" id={errorId}>
          {props.error}
        </p>
      ) : null}
    </fieldset>
  );
}

function RelationInput(props: { field: FieldDef; options: LoadedOptions; selected: string[] }) {
  const { field } = props;
  const options = props.options[field.name] ?? [];
  const selected = new Set(props.selected);
  return (
    <fieldset class="field field-group" id={`alan-${field.name}`}>
      <legend>{field.label}</legend>
      {options.length === 0 ? (
        <p class="field__hint">Önce bu türden kayıt ekleyin.</p>
      ) : (
        <div class="checks">
          {options.map((option) => (
            <label class="check" for={`alan-${field.name}-${option.value}`}>
              <input
                type="checkbox"
                id={`alan-${field.name}-${option.value}`}
                name={field.name}
                value={option.value}
                checked={selected.has(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** Takvim türünün rengi: her seçenek, sitenin temasıyla kendi görünümünde (src/styles/calendar.css). */
function ToneInput(props: { field: FieldDef; value: string; error?: string | undefined }) {
  const { field, error } = props;
  const id = `alan-${field.name}`;
  return (
    <fieldset class="field field--full field-group" id={id} aria-describedby={error ? `${id}-hata` : undefined}>
      <legend>{field.label}</legend>
      <div class="tone-options site-colors">
        {CALENDAR_TONES.map((tone) => (
          <label class="tone-option" for={`${id}-${tone}`}>
            <input
              type="radio"
              id={`${id}-${tone}`}
              name={field.name}
              value={tone}
              checked={props.value === tone}
              required
            />
            <span class={`cal-tag tone-${tone}`}>{TONE_LABELS[tone]}</span>
          </label>
        ))}
      </div>
      {error ? (
        <p class="field__error" id={`${id}-hata`}>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * Ders notunun metni. Betik açıkken textarea'nın yerine düzenleyici gelir (src/client/note-editor.ts): yapıştırılan
 * Word metni biçimiyle görünür, araç çubuğu ve "Resim ekle" düğmesi vardır; textarea her değişiklikte güncellenir ve
 * formla gönderilir. Betik kapalıyken textarea'ya HTML yazılır; sunucu her durumda temizler (src/shared/notes.ts).
 */
function RichTextField(props: { config: AppConfig; field: FieldDef; value: string; error?: string | undefined }) {
  const { field, error } = props;
  const id = `alan-${field.name}`;
  const hintId = field.hint ? `${id}-ipucu` : undefined;
  const errorId = error ? `${id}-hata` : undefined;
  return (
    <div class="field field--full">
      <label class="field__label" id={`${id}-etiket`} for={id}>
        {field.label}
        {field.required ? null : <span class="field__optional">(isteğe bağlı)</span>}
      </label>
      {field.hint ? (
        <p class="field__hint" id={hintId}>
          {field.hint}
        </p>
      ) : null}
      <textarea
        class="textarea textarea--tall textarea--mono"
        id={id}
        name={field.name}
        rows={16}
        spellcheck={false}
        data-note-editor
        data-media-base={props.config.mediaBaseUrl}
        data-upload-url={NOTE_IMAGE_UPLOAD_PATH}
        data-max-length={String(field.max ?? NOTE_LIMITS.bodyMax)}
        data-max-images={String(NOTE_LIMITS.imagesPerNote)}
        data-max-edge={String(NOTE_LIMITS.imageMaxEdge)}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
      >
        {props.value}
      </textarea>
      {error ? (
        <p class="field__error" id={errorId}>
          {error}
        </p>
      ) : null}
      <script type="module" src={ASSETS.noteEditorJs} />
    </div>
  );
}

/**
 * Art arda gelen şık alanları (FieldDef.choice) tek kutuda: her satırda harf, kutu ve varsa hata. Kutuların kimliği
 * (alan-option_a…) değişmez; formun başındaki hata listesi her şıkkın kendi kutusuna götürür.
 */
function ChoiceGroup(props: { fields: FieldDef[]; values: FormValues; errors: Record<string, string> }) {
  const hint = props.fields[0]?.hint;
  return (
    <fieldset class="field field--full field-group" id="alan-siklar" data-mark-tools={props.fields[0]?.tools}>
      <legend>Şıklar</legend>
      {hint ? (
        <p class="field__hint" id="alan-siklar-ipucu">
          {hint}
        </p>
      ) : null}
      <div class="question-form__options">
        {props.fields.map((field) => {
          const id = `alan-${field.name}`;
          const error = props.errors[field.name];
          return (
            <div class="question-form__option">
              <label class="question-form__letter" for={id}>
                {field.choice}
                <span class="visually-hidden"> şıkkı</span>
              </label>
              <input
                class="input"
                id={id}
                name={field.name}
                value={stringValue(props.values, field.name)}
                maxlength={field.max}
                aria-invalid={error ? "true" : undefined}
                aria-describedby={
                  [error ? `${id}-hata` : "", hint ? "alan-siklar-ipucu" : ""].filter(Boolean).join(" ") || undefined
                }
              />
              {error ? (
                <p class="field__error question-form__error" id={`${id}-hata`}>
                  {error}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Formun kutuları sırasıyla: tek alan ya da art arda gelen şıkların grubu. */
function formItems(fields: FieldDef[]): (FieldDef | FieldDef[])[] {
  const items: (FieldDef | FieldDef[])[] = [];
  for (const field of fields) {
    const last = items.at(-1);
    if (field.choice && Array.isArray(last)) last.push(field);
    else items.push(field.choice ? [field] : field);
  }
  return items;
}

function FieldInput(props: {
  config: AppConfig;
  field: FieldDef;
  values: FormValues;
  errors: Record<string, string>;
  options: LoadedOptions;
  row: Record<string, unknown> | null;
  paired: boolean;
}) {
  const { field, values, errors } = props;
  const value = stringValue(values, field.name);
  const error = errors[field.name];
  const common = {
    name: field.name,
    label: field.label,
    hint: field.hint,
    error,
    full: field.full,
    paired: props.paired,
    optional: !field.required,
  };
  switch (field.kind) {
    case "text":
      return <TextField {...common} value={value} required={field.required} maxLength={field.max} />;
    case "textarea":
      return (
        <TextAreaField {...common} value={value} required={field.required} maxLength={field.max ?? 500} rows={3} />
      );
    case "markdown":
      return (
        <TextAreaField
          {...common}
          hint={field.hint ?? MARKDOWN_HINT}
          value={value}
          maxLength={field.max ?? 20_000}
          rows={(field.max ?? 20_000) <= 4000 ? 6 : 10}
          tools={field.tools}
        />
      );
    case "slug":
      return (
        <TextField
          {...common}
          optional={false}
          value={value}
          maxLength={field.max}
          data={{ slugFrom: `alan-${field.slugSource ?? ""}` }}
        />
      );
    case "int":
      return (
        <TextField
          {...common}
          type="number"
          value={value}
          min={field.min}
          max={field.max}
          inputmode="numeric"
          required={field.required}
        />
      );
    case "clock":
      return (
        <TextField
          {...common}
          value={value}
          maxLength={8}
          inputmode="numeric"
          placeholder="34:11"
          required={field.required}
        />
      );
    case "url":
      return (
        <TextField
          {...common}
          type="url"
          value={value}
          maxLength={field.max}
          required={field.required}
          placeholder="https://"
        />
      );
    case "link":
      return <TextField {...common} value={value} maxLength={field.max} placeholder="https:// ya da /yayinlar" />;
    case "youtube":
      return (
        <TextField {...common} type="url" value={value} required placeholder="https://www.youtube.com/watch?v=..." />
      );
    case "stream":
      return <TextField {...common} type="url" value={value} required placeholder={LIVE_SOURCE.inputPlaceholder} />;
    case "date":
      return <TextField {...common} type="date" value={value} required={field.required} />;
    case "datetime":
      return <TextField {...common} type="datetime-local" value={value} required={field.required} />;
    case "day": {
      // Tarayıcının takvimi de panelin takvimiyle aynı yılları gösterir.
      const { first, last } = calendarYears(istanbulToday(Date.now()));
      return (
        <TextField
          {...common}
          type="date"
          value={value}
          required={field.required}
          min={`${first}-01-01`}
          max={`${last}-12-31`}
        />
      );
    }
    case "time":
      return <TextField {...common} type="time" value={value} required={field.required} />;
    case "content":
      return (
        <SelectField
          {...common}
          options={props.options[field.name] ?? []}
          value={value}
          placeholder="— Seçilmedi —"
          required={field.required}
        />
      );
    case "tone":
      return <ToneInput field={field} value={value} error={error} />;
    case "bool":
      return (
        <CheckField name={field.name} label={field.label} checked={value === "1"} hint={field.hint} error={error} />
      );
    case "select":
      return (
        <SelectField
          {...common}
          options={((props.row && field.optionsFor?.(props.row)) || (props.options[field.name] ?? [])).filter(
            (option) => !option.closed || option.value === value,
          )}
          value={value}
          required={field.required}
          placeholder={field.required ? undefined : "— Seçilmedi —"}
          optionsFrom={field.optionsFrom}
        />
      );
    case "relation": {
      const selected = values[field.name];
      return (
        <RelationInput
          field={field}
          options={props.options}
          selected={Array.isArray(selected) ? (selected as string[]) : []}
        />
      );
    }
    case "links": {
      const links = values[field.name];
      return <LinksInput field={field} links={Array.isArray(links) ? (links as LinkValue[]) : []} error={error} />;
    }
    case "richtext":
      return <RichTextField config={props.config} field={field} value={value} error={error} />;
    case "image": {
      const key = props.row?.[field.name];
      return (
        <ImageInput
          config={props.config}
          field={field}
          currentKey={typeof key === "string" ? key : null}
          error={error}
        />
      );
    }
  }
}

export function ResourceFormView(props: {
  config: AppConfig;
  csrf: string;
  resource: ResourceDef;
  values: FormValues;
  errors: Record<string, string>;
  options: LoadedOptions;
  /** Düzenlenen kayıt (yeni kayıtta null). */
  row: Record<string, unknown> | null;
  /** Formun taşıdığı sürüm; çakışmadan sonra yeniden çizimde gönderilen eski sürüm korunur. */
  version?: string;
  usage?: Usage[];
  extra?: Child;
  /** Formun ardından, silme bölümünden önce gelen bölüm (ör. canlı yayında "Yayını bitir"). */
  after?: Child;
}) {
  const { resource, row } = props;
  const action = row ? resourcePath(resource, `/${String(row.id)}`) : resourcePath(resource, "/yeni");
  const multipart = resource.fields.some((field) => field.kind === "image");
  const publicPath = row && resource.publicPath ? resource.publicPath(row) : null;
  const singular = resource.singular.toLocaleLowerCase("tr");
  const blocked = props.usage?.find((usage) => usage.blocking);
  const paired = pairedFields(resource.fields);
  return (
    <>
      <form
        class="form"
        method="post"
        action={action}
        enctype={multipart ? "multipart/form-data" : undefined}
        data-unsaved-warning
      >
        <CsrfField token={props.csrf} />
        {row ? <input type="hidden" name="surum" value={props.version ?? String(row.updated_at ?? "")} /> : null}
        <FormErrors errors={props.errors} resource={resource} />
        <div class="form-section">
          <div class="form-grid">
            {formItems(resource.fields).map((item) =>
              Array.isArray(item) ? (
                <ChoiceGroup fields={item} values={props.values} errors={props.errors} />
              ) : (
                <FieldInput
                  config={props.config}
                  field={item}
                  values={props.values}
                  errors={props.errors}
                  options={props.options}
                  row={row}
                  paired={paired.has(item.name)}
                />
              ),
            )}
          </div>
        </div>
        {props.extra}
        <div class="form-actions">
          <button class="button" type="submit">
            {row ? "Değişiklikleri kaydet" : `${resource.singular} ekle`}
          </button>
          {!row && resource.saveAndNew ? (
            <button class="button button--navy" type="submit" name="sonra" value="yeni">
              {resource.saveAndNew.label}
            </button>
          ) : null}
          <a class="button button--outline" href={resourceHome(resource, row ?? props.values).href}>
            Vazgeç
          </a>
          {publicPath ? (
            <a class="preview-link" href={publicPath} target="_blank" rel="noopener">
              Sitede gör <ExternalLabel />
            </a>
          ) : null}
        </div>
      </form>

      {props.after}

      {row ? (
        <section class="danger-zone" aria-labelledby="silme-baslik">
          <h2 class="form-section__title" id="silme-baslik">
            {resource.singular} sil
          </h2>
          {blocked ? (
            <p>
              {blocked.label ? `Bu ${singular}: ${blocked.count} ${blocked.label}. ` : null}
              {blocked.blocking}
            </p>
          ) : (
            <>
              {props.usage && props.usage.length > 0 ? (
                <p>
                  Bu {singular}: {props.usage.map((usage) => `${usage.count} ${usage.label}`).join(", ")}. Silinirse bu
                  bağlantılar kaldırılır.
                </p>
              ) : null}
              {resource.deleteHint ? <p class="field__hint">{resource.deleteHint}</p> : null}
              <form
                method="post"
                action={resourcePath(resource, `/${String(row.id)}/sil`)}
                data-confirm={`Bu ${singular} kalıcı olarak silinecek. Emin misiniz?`}
              >
                <CsrfField token={props.csrf} />
                <button class="button button--danger button--small" type="submit">
                  Kalıcı olarak sil
                </button>
              </form>
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
