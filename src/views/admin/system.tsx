// Yönetim panelinin genel ekranları: pano, mesajlar, sayfa metinleri ve ayarlar, giden posta,
// işlem kaydı, hesap güvenliği ve kullanım kılavuzu.
import { newCalendarEntryPath } from "../../admin/calendar-paths.ts";
import { pairedFields } from "../../admin/form-layout.ts";
import {
  MARKDOWN_HINT,
  type SettingField,
  type SettingOption,
  type SettingOptions,
  type SettingsForm,
  type SettingValues,
  settingSections,
} from "../../admin/settings-forms.ts";
import type { AppConfig } from "../../config.ts";
import { ASSETS } from "../../generated/assets.ts";
import { AUDIT_ENTITY_LABELS, AUDIT_LABELS } from "../../lib/audit.ts";
import { formatDateTime, formatShortDateTime } from "../../lib/format.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { CalendarItem, CalendarReminder } from "../../services/calendar.ts";
import { LIMITS } from "../../shared/limits.ts";
import { excerpt } from "../../shared/text.ts";
import { DEFAULT_THEME_ID, THEME_PREVIEW_PARAM, THEMES, type ThemeColors } from "../../shared/themes.ts";
import {
  CheckField,
  ExternalLabel,
  fieldId,
  Markdown,
  SelectField,
  TextAreaField,
  TextField,
} from "../public/components.tsx";
import { CalendarCard, CalendarReminders } from "./calendar.tsx";
import { AdminPagination, CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";

// ---------------------------------------------------------------------------------------------------
// Pano

export interface DashboardData {
  counts: {
    pending: number;
    pendingComments: number;
    published: number;
    answeredWeek: number;
    newMessages: number;
    books: number;
    videos: number;
    failedEmails: number;
    storedEmails: number;
  };
  pending: { id: number; body: string; created_at: string; exam_name: string | null }[];
  messages: { id: number; name: string; message: string; created_at: string }[];
  /** Takvimin hatırlatmaları ve sıradaki kayıtları (src/services/calendar.ts). */
  calendar: { reminders: CalendarReminder[]; upcoming: CalendarItem[] };
}

export function Stat(props: { href: string; value: number; label: string; alert?: boolean }) {
  return (
    <a class={props.alert ? "stat stat--alert" : "stat"} href={props.href}>
      <span class="stat__value">{props.value}</span>
      <span class="stat__label">{props.label}</span>
    </a>
  );
}

export function DashboardView(props: { config: AppConfig; data: DashboardData }) {
  const { counts } = props.data;
  return (
    <>
      <div class="stats">
        <Stat
          href="/yonetim/sorular?durum=pending"
          value={counts.pending}
          label="Cevap bekleyen soru"
          alert={counts.pending > 0}
        />
        <Stat
          href="/yonetim/yorumlar?durum=pending"
          value={counts.pendingComments}
          label="Onay bekleyen yorum"
          alert={counts.pendingComments > 0}
        />
        <Stat
          href="/yonetim/mesajlar"
          value={counts.newMessages}
          label="Okunmamış mesaj"
          alert={counts.newMessages > 0}
        />
        <Stat href="/yonetim/sorular?durum=published" value={counts.published} label="Yayındaki soru-cevap" />
        <Stat href="/yonetim/sorular?durum=hepsi" value={counts.answeredWeek} label="Son 7 günde cevaplanan" />
        <Stat href="/yonetim/icerik/kitaplar" value={counts.books} label="Kitap" />
        <Stat href="/yonetim/icerik/videolar" value={counts.videos} label="Video" />
        {counts.failedEmails > 0 ? (
          <Stat
            href="/yonetim/giden-posta?durum=failed"
            value={counts.failedEmails}
            label="Gönderilemeyen e-posta"
            alert
          />
        ) : null}
      </div>

      {!props.config.isProduction && counts.storedEmails > 0 ? (
        <div class="flash flash--warning" role="status">
          Demo ortamında e-postalar gönderilmez. Gönderilecek olan {counts.storedEmails} e-postayı{" "}
          <a href="/yonetim/giden-posta">Giden posta</a> bölümünde okuyabilirsiniz.
        </div>
      ) : null}

      <CalendarReminders reminders={props.data.calendar.reminders} />

      <div class="card-grid card-grid--pairs">
        <section class="card" aria-labelledby="bekleyen-sorular">
          <h2 class="card__title" id="bekleyen-sorular">
            Cevap bekleyen sorular
          </h2>
          {props.data.pending.length === 0 ? (
            <p class="table__muted">Bekleyen soru yok. Elinize sağlık!</p>
          ) : (
            <ul class="list-plain">
              {props.data.pending.map((question) => (
                <li>
                  <a href={`/yonetim/sorular/${question.id}`}>{excerpt(question.body, 100)}</a>
                  <br />
                  <span class="table__muted">
                    {question.exam_name ? `${question.exam_name} · ` : ""}
                    {formatShortDateTime(question.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {props.data.pending.length > 0 ? (
            <p>
              <a class="button button--small" href="/yonetim/sorular?durum=pending">
                Tüm bekleyen sorular
              </a>
            </p>
          ) : null}
        </section>

        <section class="card" aria-labelledby="son-mesajlar">
          <h2 class="card__title" id="son-mesajlar">
            Okunmamış mesajlar
          </h2>
          {props.data.messages.length === 0 ? (
            <p class="table__muted">Yeni mesaj yok.</p>
          ) : (
            <ul class="list-plain">
              {props.data.messages.map((message) => (
                <li>
                  <a href={`/yonetim/mesajlar/${message.id}`}>{message.name}</a>
                  <span class="table__muted">{formatShortDateTime(message.created_at)}</span>
                  <span class="list-plain__full">{excerpt(message.message, 80)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <CalendarCard upcoming={props.data.calendar.upcoming} />

        <section class="card" aria-labelledby="hizli-islemler">
          <h2 class="card__title" id="hizli-islemler">
            Hızlı işlemler
          </h2>
          <ul class="list-plain">
            <li>
              <a href="/yonetim/icerik/kitaplar/yeni">Yeni kitap ekle</a>
            </li>
            <li>
              <a href="/yonetim/icerik/videolar/yeni">Yeni video ekle</a>
            </li>
            <li>
              <a href="/yonetim/icerik/canli-yayinlar/yeni">Canlı yayın planla</a>
            </li>
            <li>
              <a href={newCalendarEntryPath()}>Takvime kayıt ekle</a>
            </li>
            <li>
              <a href="/yonetim/icerik/duyurular/yeni">Sitenin üstüne duyuru koy</a>
            </li>
            <li>
              <a href="/yonetim/sayfalar/hakkimda">Biyografimi düzenle</a>
            </li>
            <li>
              <a href="/" target="_blank" rel="noopener">
                Siteyi aç <ExternalLabel />
              </a>
            </li>
            <li>
              <a href="/yonetim/kilavuz">Kullanım kılavuzu</a>
            </li>
          </ul>
        </section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Mesajlar

export type MessageStatus = "new" | "read" | "archived";

export const MESSAGE_TABS: { key: MessageStatus | "hepsi"; label: string }[] = [
  { key: "new", label: "Okunmamış" },
  { key: "read", label: "Okunmuş" },
  { key: "archived", label: "Arşiv" },
  { key: "hepsi", label: "Tümü" },
];

const MESSAGE_LABELS: Record<MessageStatus, string> = { new: "Okunmamış", read: "Okundu", archived: "Arşivde" };
const MESSAGE_BADGES: Record<MessageStatus, string> = { new: "pending", read: "active", archived: "inactive" };

export interface MessageRow {
  id: number;
  name: string;
  email: string;
  phone: string;
  message: string;
  status: MessageStatus;
  consent_version: string;
  created_at: string;
}

export function MessageListView(props: {
  tab: MessageStatus | "hepsi";
  counts: Record<string, number>;
  items: MessageRow[];
  page: number;
  totalPages: number;
}) {
  const href = (tab: string, page = 1) => `/yonetim/mesajlar?durum=${tab}${page > 1 ? `&sayfa=${page}` : ""}`;
  return (
    <>
      <ul class="tabs">
        {MESSAGE_TABS.map((tab) => (
          <li>
            <a href={href(tab.key)} aria-current={tab.key === props.tab ? "page" : undefined}>
              {tab.label}
              {props.counts[tab.key] !== undefined ? <span class="badge">{props.counts[tab.key]}</span> : null}
            </a>
          </li>
        ))}
      </ul>
      {props.items.length === 0 ? (
        <EmptyRow>
          <p>{props.tab === "new" ? "Okunmamış mesaj yok." : "Bu bölümde mesaj yok."}</p>
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Gönderen</th>
                <th scope="col">Mesaj</th>
                <th scope="col">Tarih</th>
                <th scope="col">Durum</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr>
                  <td class="table__primary">
                    <a href={`/yonetim/mesajlar/${item.id}`}>{item.name}</a>
                    <br />
                    <span class="table__muted">{item.email}</span>
                  </td>
                  <td data-label="Mesaj">{excerpt(item.message, 120)}</td>
                  <td class="table__muted" data-label="Tarih">
                    {formatShortDateTime(item.created_at)}
                  </td>
                  <td data-label="Durum">
                    <StatusBadge status={MESSAGE_BADGES[item.status]} label={MESSAGE_LABELS[item.status]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AdminPagination page={props.page} totalPages={props.totalPages} href={(page) => href(props.tab, page)} />
    </>
  );
}

export function MessageView(props: { csrf: string; message: MessageRow; replySubject: string }) {
  const { message } = props;
  const mailto = `mailto:${message.email}?subject=${encodeURIComponent(props.replySubject)}`;
  const action = `/yonetim/mesajlar/${message.id}`;
  return (
    <div class="card-grid">
      <section class="card" aria-labelledby="mesaj-metni">
        <h2 class="card__title" id="mesaj-metni">
          Mesaj
        </h2>
        <div class="mail-preview">{message.message}</div>
        <dl class="meta-list">
          <dt>Gönderen</dt>
          <dd>{message.name}</dd>
          <dt>E-posta</dt>
          <dd>
            <a href={mailto}>{message.email}</a>
          </dd>
          {message.phone ? (
            <>
              <dt>Telefon</dt>
              <dd>
                <a href={`tel:${message.phone.replace(/[^\d+]/g, "")}`}>{message.phone}</a>
              </dd>
            </>
          ) : null}
          <dt>Tarih</dt>
          <dd>{formatDateTime(message.created_at)}</dd>
          <dt>Durum</dt>
          <dd>
            <StatusBadge status={MESSAGE_BADGES[message.status]} label={MESSAGE_LABELS[message.status]} />
          </dd>
        </dl>
      </section>
      <section class="card" aria-labelledby="mesaj-islemleri">
        <h2 class="card__title" id="mesaj-islemleri">
          İşlemler
        </h2>
        <p>
          <a class="button" href={mailto}>
            E-postayla yanıtla
          </a>
        </p>
        <p class="field__hint card__intro">
          Yanıtınız kendi e-posta programınızdan gider; site, yanıtın bir kopyasını tutmaz.
        </p>
        <div class="button-row">
          {message.status !== "new" ? (
            <form method="post" action={action} class="inline-form">
              <CsrfField token={props.csrf} />
              <button class="button button--outline button--small" type="submit" name="islem" value="okunmadi">
                Okunmadı olarak işaretle
              </button>
            </form>
          ) : null}
          {message.status !== "archived" ? (
            <form method="post" action={action} class="inline-form">
              <CsrfField token={props.csrf} />
              <button class="button button--outline button--small" type="submit" name="islem" value="arsivle">
                Arşivle
              </button>
            </form>
          ) : (
            <form method="post" action={action} class="inline-form">
              <CsrfField token={props.csrf} />
              <button class="button button--outline button--small" type="submit" name="islem" value="okundu">
                Arşivden çıkar
              </button>
            </form>
          )}
        </div>
        <div class="danger-zone">
          <form method="post" action={action} data-confirm="Bu mesaj kalıcı olarak silinecek. Emin misiniz?">
            <CsrfField token={props.csrf} />
            <button class="button button--danger button--small" type="submit" name="islem" value="sil">
              Mesajı sil
            </button>
          </form>
          <p class="field__hint">Mesajlar, Ayarlar'daki saklama süresi dolunca kendiliğinden silinir.</p>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Sayfa metinleri ve ayarlar

/** Temanın küçük bir site taslağı: zemin, yazı, düğme, pastel bant ve koyu bant. */
function ThemeSketch(props: { colors: ThemeColors }) {
  const { bg, ink, accent, highlight, muted } = props.colors;
  return (
    <svg class="theme-option__sketch" viewBox="0 0 160 100" aria-hidden="true" focusable="false">
      <rect x="0.5" y="0.5" width="159" height="99" rx="10" fill={bg} stroke={ink} stroke-opacity="0.18" />
      <circle cx="17" cy="16" r="6" fill={ink} />
      <rect x="29" y="13" width="44" height="6" rx="3" fill={ink} />
      <rect x="116" y="10" width="32" height="12" rx="6" fill={accent} />
      <rect x="12" y="32" width="76" height="8" rx="4" fill={ink} />
      <rect x="12" y="44" width="96" height="4" rx="2" fill={muted} />
      <rect x="12" y="51" width="80" height="4" rx="2" fill={muted} />
      <rect x="6" y="62" width="72" height="32" rx="6" fill={highlight} />
      <rect x="13" y="70" width="44" height="5" rx="2.5" fill={ink} />
      <rect x="13" y="80" width="26" height="8" rx="4" fill={ink} />
      <rect x="82" y="62" width="72" height="32" rx="6" fill={ink} />
      <rect x="89" y="70" width="44" height="5" rx="2.5" fill={bg} />
      <rect x="89" y="80" width="32" height="5" rx="2.5" fill={highlight} />
    </svg>
  );
}

function ThemePicker(props: {
  field: SettingField;
  value: string;
  error?: string | undefined;
  idPrefix?: string | undefined;
}) {
  const { field } = props;
  const id = fieldId(field.name, props.idPrefix);
  const hintId = `${id}-aciklama`;
  return (
    <fieldset
      class="field-group field--full theme-picker"
      id={id}
      aria-describedby={field.hint ? hintId : undefined}
      aria-invalid={props.error ? "true" : undefined}
    >
      <legend>{field.label}</legend>
      {field.hint ? (
        <p class="field__hint" id={hintId}>
          {field.hint}
        </p>
      ) : null}
      <div class="theme-options">
        {THEMES.map((theme) => {
          const id = `tema-${theme.id}`;
          return (
            <div class="theme-option">
              <input
                class="theme-option__input"
                type="radio"
                id={id}
                name={field.name}
                value={theme.id}
                checked={props.value === theme.id}
                required
              />
              <label class="theme-option__label" for={id}>
                <span class="theme-option__name">
                  {theme.name}
                  {theme.id === DEFAULT_THEME_ID ? <span class="theme-option__tag">ilk renkler</span> : null}
                </span>
                <ThemeSketch colors={theme.colors} />
                <span class="theme-option__desc">{theme.description}</span>
              </label>
              <a
                class="preview-link theme-option__preview"
                href={`/?${THEME_PREVIEW_PARAM}=${theme.id}`}
                target="_blank"
                rel="noopener"
                aria-label={`Önizle: ${theme.name} teması (yeni sekmede açılır)`}
              >
                Önizle
              </a>
            </div>
          );
        })}
      </div>
      {props.error ? <p class="field__error">{props.error}</p> : null}
    </fieldset>
  );
}

function SettingInput(props: {
  config: AppConfig;
  field: SettingField;
  value: string;
  error?: string | undefined;
  options?: SettingOption[];
  paired: boolean;
  /** Bkz. FieldBase.idPrefix: ayarlar sayfasında formun adı. */
  idPrefix?: string | undefined;
}) {
  const { field } = props;
  const common = {
    name: field.name,
    label: field.label,
    hint: field.hint,
    error: props.error,
    full: field.full,
    paired: props.paired,
    idPrefix: props.idPrefix,
  };
  switch (field.kind) {
    case "text":
      return <TextField {...common} value={props.value} required={field.required} maxLength={field.max} />;
    case "email":
      return <TextField {...common} type="email" value={props.value} maxLength={field.max} autocomplete="off" />;
    case "int":
      return (
        <TextField
          {...common}
          type="number"
          value={props.value}
          min={field.min}
          max={field.max}
          inputmode="numeric"
          required
        />
      );
    case "textarea":
      return <TextAreaField {...common} value={props.value} maxLength={field.max ?? 500} rows={field.rows ?? 3} />;
    case "markdown":
      return (
        <TextAreaField
          {...common}
          hint={field.hint ?? MARKDOWN_HINT}
          value={props.value}
          maxLength={field.max ?? 20_000}
          rows={field.rows ?? 10}
        />
      );
    case "lines":
      return (
        <TextAreaField
          {...common}
          value={props.value}
          maxLength={40_000}
          rows={field.rows ?? 8}
          inputClass="textarea--mono"
        />
      );
    case "bool":
      return (
        <CheckField
          name={field.name}
          label={field.label}
          checked={props.value === "1"}
          hint={field.hint}
          error={props.error}
          idPrefix={props.idPrefix}
        />
      );
    case "theme":
      return <ThemePicker field={field} value={props.value} error={props.error} idPrefix={props.idPrefix} />;
    case "select":
      return (
        <SelectField
          {...common}
          options={[{ value: "0", label: field.emptyOption ?? "— Seçilmedi —" }, ...(props.options ?? [])]}
          value={props.value || "0"}
        />
      );
    case "choice":
      return <SelectField {...common} options={field.choices ?? []} value={props.value} />;
    case "image": {
      const src = props.value ? mediaUrl(props.config, props.value) : null;
      const id = fieldId(field.name, props.idPrefix);
      return (
        <div class="field field--full">
          <span class="field__label">{field.label}</span>
          {field.hint ? <p class="field__hint">{field.hint}</p> : null}
          <div class="image-field">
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
                data-max-edge={String(LIMITS.panelImageMaxEdge)}
                data-keep-alpha=""
              />
              {src ? (
                <label class="check" for={`${id}-kaldir`}>
                  <input type="checkbox" id={`${id}-kaldir`} name={`${field.name}_kaldir`} value="1" />
                  <span>Görseli kaldır</span>
                </label>
              ) : null}
              {props.error ? <p class="field__error">{props.error}</p> : null}
            </div>
          </div>
        </div>
      );
    }
    case "animation": {
      // Yüklenmiş bir animasyon yoksa sitenin kendi animasyonu (src/assets/maskot.webp) gösterilir.
      const uploaded = props.value ? mediaUrl(props.config, props.value) : null;
      const id = fieldId(field.name, props.idPrefix);
      return (
        <div class="field field--full">
          <span class="field__label">{field.label}</span>
          {field.hint ? <p class="field__hint">{field.hint}</p> : null}
          <div class="image-field">
            <img
              class="image-field__preview"
              src={uploaded ?? ASSETS.mascot.src}
              alt={uploaded ? "Yüklediğiniz animasyon" : "Sitenin kendi animasyonu"}
            />
            <div class="field">
              <label class="field__label" for={id}>
                Yeni animasyon seç (şu ankinin yerine geçer)
              </label>
              <input
                class="input"
                id={id}
                name={field.name}
                type="file"
                accept="image/webp,image/png"
                data-image-input
              />
              {uploaded ? (
                <label class="check" for={`${id}-kaldir`}>
                  <input type="checkbox" id={`${id}-kaldir`} name={`${field.name}_kaldir`} value="1" />
                  <span>Sitenin kendi animasyonuna dön</span>
                </label>
              ) : (
                <p class="field__hint">Şu an sitenin kendi animasyonu kullanılıyor.</p>
              )}
              {props.error ? <p class="field__error">{props.error}</p> : null}
            </div>
          </div>
        </div>
      );
    }
  }
}

export function SettingsFormView(props: {
  config: AppConfig;
  csrf: string;
  form: SettingsForm;
  action: string;
  values: SettingValues;
  errors: Record<string, string>;
  version: string;
  updatedBy: string;
  updatedAt: string;
  /**
   * Birden çok formun aynı sayfada olduğu ayarlar ekranında başlık gösterilir. Orada birkaç formda aynı adlı alan
   * olduğu için (ör. "open") alan kimliklerine formun adı eklenir: etiket kendi formunun kutusunu bulur.
   */
  showTitle?: boolean;
  /** Seçim alanlarının seçenekleri (alan adı -> seçenekler). */
  options?: SettingOptions;
}) {
  const { form } = props;
  const multipart = form.fields.some((field) => field.kind === "image" || field.kind === "animation");
  const labels = new Map(form.fields.map((field) => [field.name, field.label]));
  const errorEntries = Object.entries(props.errors);
  const idPrefix = props.showTitle ? form.slug : undefined;
  return (
    <form
      class="form"
      method="post"
      action={props.action}
      enctype={multipart ? "multipart/form-data" : undefined}
      id={`form-${form.slug}`}
      data-unsaved-warning
    >
      <CsrfField token={props.csrf} />
      <input type="hidden" name="surum" value={props.version} />
      {errorEntries.length > 0 ? (
        <div class="flash flash--error" role="alert" tabindex={-1}>
          <strong>Kaydedilmedi.</strong>
          <ul class="list-plain">
            {errorEntries.map(([name, message]) => (
              <li>
                {labels.get(name) ? (
                  <a href={`#${fieldId(name, idPrefix)}`}>{`${labels.get(name)}: ${message}`}</a>
                ) : (
                  message
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div class="form-section">
        {props.showTitle ? (
          <>
            <h2 class="form-section__title">{form.title}</h2>
            <p class="field__hint">{form.lead}</p>
          </>
        ) : null}
        {settingSections(form.fields).map((section) => {
          const paired = pairedFields(section.fields);
          return (
            <>
              {section.title ? (
                <div class="form-section__part">
                  <h2 class="form-section__title">{section.title}</h2>
                  {section.hint ? <p class="field__hint">{section.hint}</p> : null}
                </div>
              ) : null}
              <div class="form-grid">
                {section.fields.map((field) => (
                  <SettingInput
                    config={props.config}
                    field={field}
                    value={props.values[field.name] ?? ""}
                    error={props.errors[field.name]}
                    options={props.options?.[field.name]}
                    paired={paired.has(field.name)}
                    idPrefix={idPrefix}
                  />
                ))}
              </div>
            </>
          );
        })}
        <div class="form-actions">
          <button class="button" type="submit">
            Kaydet
          </button>
          {form.publicPath && !props.showTitle ? (
            <a class="preview-link" href={form.publicPath} target="_blank" rel="noopener">
              Sitede gör <ExternalLabel />
            </a>
          ) : null}
          {props.updatedAt ? (
            <span class="table__muted">
              Son değişiklik: {formatShortDateTime(props.updatedAt)}
              {props.updatedBy ? ` · ${props.updatedBy}` : ""}
            </span>
          ) : (
            <span class="table__muted">
              Henüz değiştirilmedi ({props.showTitle ? "varsayılan ayar" : "varsayılan metin"}).
            </span>
          )}
        </div>
      </div>
    </form>
  );
}

export function PageIndexView(props: { forms: SettingsForm[] }) {
  return (
    <div class="card-grid">
      {props.forms.map((form) => (
        <section class="card">
          <h2 class="card__title">{form.title}</h2>
          <p>{form.lead}</p>
          <p class="button-row">
            <a class="button button--small" href={`/yonetim/sayfalar/${form.slug}`}>
              Düzenle
            </a>
            {form.publicPath ? (
              <a class="preview-link" href={form.publicPath} target="_blank" rel="noopener">
                Sitede gör <ExternalLabel />
              </a>
            ) : null}
          </p>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Giden posta

export type OutboxStatus = "pending" | "sent" | "failed" | "stored";

export const OUTBOX_LABELS: Record<OutboxStatus, string> = {
  pending: "Sırada",
  sent: "Gönderildi",
  failed: "Gönderilemedi",
  stored: "Demo: gönderilmedi",
};

const OUTBOX_KINDS: Record<string, string> = {
  question_answered: "Öğrenciye: sorunuz cevaplandı",
  question_rejected: "Öğrenciye: sorunuz yanıtlanmayacak",
  new_question: "Size: yeni soru",
  new_comment: "Size: yeni yorum",
  contact_message: "Size: yeni iletişim mesajı",
};

export function outboxKindLabel(kind: string): string {
  return OUTBOX_KINDS[kind] ?? kind;
}

export interface OutboxRow {
  id: number;
  kind: string;
  recipient_hint: string;
  subject: string;
  status: OutboxStatus;
  attempts: number;
  last_error: string;
  created_at: string;
  sent_at: string | null;
  question_id: number | null;
  has_payload: number;
}

export function OutboxListView(props: {
  config: AppConfig;
  tab: OutboxStatus | "hepsi";
  items: OutboxRow[];
  page: number;
  totalPages: number;
}) {
  const tabs: { key: OutboxStatus | "hepsi"; label: string }[] = [
    { key: "hepsi", label: "Tümü" },
    { key: "pending", label: "Sırada" },
    { key: "failed", label: "Gönderilemeyen" },
    { key: "sent", label: "Gönderilen" },
    ...(props.config.email.mode === "outbox" ? [{ key: "stored" as const, label: "Demo" }] : []),
  ];
  const href = (tab: string, page = 1) => `/yonetim/giden-posta?durum=${tab}${page > 1 ? `&sayfa=${page}` : ""}`;
  return (
    <>
      {props.config.email.mode === "outbox" ? (
        <div class="flash flash--warning" role="status">
          Bu ortamda e-posta gönderimi kapalı (EMAIL_MODE=outbox). Site yayına alındığında bu e-postalar alıcılarına
          gönderilir; burada ne gönderileceğini okuyabilirsiniz.
        </div>
      ) : null}
      <ul class="tabs">
        {tabs.map((tab) => (
          <li>
            <a href={href(tab.key)} aria-current={tab.key === props.tab ? "page" : undefined}>
              {tab.label}
            </a>
          </li>
        ))}
      </ul>
      {props.items.length === 0 ? (
        <EmptyRow>
          <p>Bu bölümde e-posta yok.</p>
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Konu</th>
                <th scope="col">Tür</th>
                <th scope="col">Alıcı</th>
                <th scope="col">Tarih</th>
                <th scope="col">Durum</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr>
                  <td class="table__primary">
                    <a href={`/yonetim/giden-posta/${item.id}`}>{item.subject}</a>
                    {item.last_error && item.status !== "sent" ? (
                      <>
                        <br />
                        <span class="table__muted">Son hata: {excerpt(item.last_error, 90)}</span>
                      </>
                    ) : null}
                  </td>
                  <td class="table__muted" data-label="Tür">
                    {outboxKindLabel(item.kind)}
                  </td>
                  <td class="table__muted" data-label="Alıcı">
                    {item.recipient_hint}
                  </td>
                  <td class="table__muted" data-label="Tarih">
                    {formatShortDateTime(item.sent_at ?? item.created_at)}
                  </td>
                  <td data-label="Durum">
                    <StatusBadge status={item.status} label={OUTBOX_LABELS[item.status]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AdminPagination page={props.page} totalPages={props.totalPages} href={(page) => href(props.tab, page)} />
    </>
  );
}

export function OutboxMessageView(props: {
  csrf: string;
  item: OutboxRow;
  payload: { to: string; subject: string; text: string; replyTo?: string } | null;
}) {
  const { item, payload } = props;
  const action = `/yonetim/giden-posta/${item.id}`;
  return (
    <div class="card-grid">
      <section class="card" aria-labelledby="eposta-icerik">
        <h2 class="card__title" id="eposta-icerik">
          E-posta
        </h2>
        {payload ? (
          <>
            <dl class="meta-list">
              <dt>Kime</dt>
              <dd>{payload.to}</dd>
              {payload.replyTo ? (
                <>
                  <dt>Yanıt adresi</dt>
                  <dd>{payload.replyTo}</dd>
                </>
              ) : null}
              <dt>Konu</dt>
              <dd>{payload.subject}</dd>
            </dl>
            <div class="mail-preview">{payload.text}</div>
          </>
        ) : (
          <p class="table__muted">
            {item.status === "sent"
              ? "Gönderilen e-postaların içeriği gizlilik gereği silinir; yalnız özet bilgisi kalır."
              : "E-postanın içeriği okunamadı."}
          </p>
        )}
      </section>
      <section class="card" aria-labelledby="eposta-durum">
        <h2 class="card__title" id="eposta-durum">
          Durum
        </h2>
        <dl class="meta-list">
          <dt>Tür</dt>
          <dd>{outboxKindLabel(item.kind)}</dd>
          <dt>Durum</dt>
          <dd>
            <StatusBadge status={item.status} label={OUTBOX_LABELS[item.status]} />
          </dd>
          <dt>Oluşturulma</dt>
          <dd>{formatDateTime(item.created_at)}</dd>
          {item.sent_at ? (
            <>
              <dt>Gönderilme</dt>
              <dd>{formatDateTime(item.sent_at)}</dd>
            </>
          ) : null}
          <dt>Deneme</dt>
          <dd>{item.attempts}</dd>
          {item.last_error ? (
            <>
              <dt>Son hata</dt>
              <dd>{item.last_error}</dd>
            </>
          ) : null}
          {item.question_id ? (
            <>
              <dt>İlgili soru</dt>
              <dd>
                <a href={`/yonetim/sorular/${item.question_id}`}>#{item.question_id}</a>
              </dd>
            </>
          ) : null}
        </dl>
        <div class="button-row">
          {item.status === "failed" && item.has_payload ? (
            <form method="post" action={action} class="inline-form">
              <CsrfField token={props.csrf} />
              <button class="button button--small" type="submit" name="islem" value="yeniden">
                Yeniden dene
              </button>
            </form>
          ) : null}
          <form
            method="post"
            action={action}
            class="inline-form"
            data-confirm="Bu e-posta kaydı silinecek. Emin misiniz?"
          >
            <CsrfField token={props.csrf} />
            <button class="button button--danger button--small" type="submit" name="islem" value="sil">
              Kaydı sil
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// İşlem kaydı

export interface AuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entity_id: string;
  detail: string;
}

function auditSubject(row: AuditRow): string {
  let label = "";
  try {
    const detail = JSON.parse(row.detail) as { label?: unknown };
    if (typeof detail.label === "string") label = detail.label;
  } catch {
    // Bozuk ayrıntı yalnız gösterilmez.
  }
  const entity = (AUDIT_ENTITY_LABELS as Record<string, string>)[row.entity] ?? row.entity;
  if (label && row.entity !== "questions") return `${entity}: ${label}`;
  return row.entity_id ? `${entity} #${row.entity_id}` : entity;
}

export function AuditLogView(props: { items: AuditRow[]; page: number; totalPages: number }) {
  return (
    <>
      {props.items.length === 0 ? (
        <EmptyRow>
          <p>Henüz kayıt yok.</p>
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Zaman</th>
                <th scope="col">Kim</th>
                <th scope="col">İşlem</th>
                <th scope="col">Kayıt</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr>
                  <td class="table__muted" data-label="Zaman">
                    {formatShortDateTime(item.at)}
                  </td>
                  <td data-label="Kim">{item.actor}</td>
                  <td class="table__primary">{AUDIT_LABELS[item.action] ?? item.action}</td>
                  <td data-label="Kayıt">
                    {item.entity === "questions" &&
                    item.entity_id &&
                    item.action !== "question.delete" &&
                    item.action !== "question.deleted_by_asker" ? (
                      <a href={`/yonetim/sorular/${item.entity_id}`}>{auditSubject(item)}</a>
                    ) : (
                      auditSubject(item)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="field__hint">
        İşlem kayıtları iki yıl saklanır. Kişisel veri (öğrenci e-postası, mesaj içeriği) kaydedilmez.
      </p>
      <AdminPagination
        page={props.page}
        totalPages={props.totalPages}
        href={(page) => `/yonetim/kayitlar${page > 1 ? `?sayfa=${page}` : ""}`}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Hesap ve güvenlik

export interface AccountData {
  email: string;
  enabledAt: string | null;
  recoveryLeft: number;
  sessions: { id: string; created_at: string; last_seen_at: string; user_agent: string; current: boolean }[];
  admins: {
    id: number | null;
    email: string;
    totp_enabled_at: string | null;
    last_login_at: string | null;
    self: boolean;
  }[];
  authMode: "dev" | "access";
}

function deviceName(userAgent: string): string {
  if (!userAgent) return "Bilinmeyen cihaz";
  const os = /iPhone|iPad/.test(userAgent)
    ? "iPhone/iPad"
    : /Android/.test(userAgent)
      ? "Android"
      : /Windows/.test(userAgent)
        ? "Windows"
        : /Mac OS X/.test(userAgent)
          ? "Mac"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "Cihaz";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "tarayıcı";
  return `${os} · ${browser}`;
}

export function AccountView(props: { csrf: string; data: AccountData }) {
  const { data } = props;
  const others = data.sessions.filter((session) => !session.current).length;
  return (
    <div class="card-grid">
      <section class="card" aria-labelledby="hesabim">
        <h2 class="card__title" id="hesabim">
          Hesabım
        </h2>
        <dl class="meta-list">
          <dt>Giriş hesabı</dt>
          <dd>{data.email}</dd>
          <dt>Giriş yöntemi</dt>
          <dd>
            {data.authMode === "access" ? "Google hesabı + doğrulama uygulaması" : "Demo girişi + doğrulama uygulaması"}
          </dd>
          <dt>İki adımlı doğrulama</dt>
          <dd>{data.enabledAt ? `Açık (${formatShortDateTime(data.enabledAt)} tarihinden beri)` : "Kapalı"}</dd>
          <dt>Kurtarma kodu</dt>
          <dd>{data.recoveryLeft} kullanılmamış kod</dd>
        </dl>
        {data.recoveryLeft <= 3 ? (
          <div class="flash flash--warning" role="status">
            Kurtarma kodlarınız azaldı. Telefonunuzu kaybederseniz bu kodlarla girersiniz; yeni kodlar oluşturun.
          </div>
        ) : null}
        <form
          class="card__actions"
          method="post"
          action="/yonetim/hesap/kurtarma-kodlari"
          data-confirm="Yeni kodlar oluşturulunca eski kodların hiçbiri çalışmaz. Devam edilsin mi?"
        >
          <CsrfField token={props.csrf} />
          <button class="button button--outline button--small" type="submit">
            Yeni kurtarma kodları oluştur
          </button>
        </form>
      </section>

      <section class="card" aria-labelledby="oturumlar">
        <h2 class="card__title" id="oturumlar">
          Açık oturumlarım
        </h2>
        <ul class="list-plain">
          {data.sessions.map((session) => (
            <li>
              <span>
                <strong>{deviceName(session.user_agent)}</strong>
                {session.current ? " (bu cihaz)" : ""}
              </span>
              <span class="table__muted list-plain__full">
                Giriş: {formatShortDateTime(session.created_at)} · Son işlem:{" "}
                {formatShortDateTime(session.last_seen_at)}
              </span>
            </li>
          ))}
        </ul>
        {others > 0 ? (
          <form
            class="card__actions"
            method="post"
            action="/yonetim/hesap/oturumlar"
            data-confirm="Diğer cihazlardaki oturumlar kapatılacak. Emin misiniz?"
          >
            <CsrfField token={props.csrf} />
            <button class="button button--outline button--small" type="submit">
              Diğer {others} oturumu kapat
            </button>
          </form>
        ) : null}
        <p class="field__hint card__actions">
          Oturumlar 12 saat sonra, 3 saat işlem yapılmazsa daha erken kendiliğinden kapanır.
        </p>
      </section>

      <section class="card" aria-labelledby="yoneticiler">
        <h2 class="card__title" id="yoneticiler">
          Yöneticiler
        </h2>
        <p class="field__hint card__intro">
          Panele yalnız bu e-posta adresleri girebilir. Liste, sitenin ayarlarındaki ADMIN_EMAILS değeriyle belirlenir
          (yayına alma belgesine bakın).
        </p>
        <ul class="list-plain">
          {data.admins.map((admin) => (
            <li>
              <span>
                <strong>{admin.email}</strong>
                {admin.self ? " (siz)" : ""}
              </span>
              <span class="table__muted list-plain__full">
                {admin.totp_enabled_at ? "İki adımlı doğrulama açık" : "Henüz giriş yapmadı ya da doğrulama kurulmadı"}
                {admin.last_login_at ? ` · Son giriş: ${formatShortDateTime(admin.last_login_at)}` : ""}
              </span>
              {!admin.self && admin.id !== null && admin.totp_enabled_at ? (
                <form
                  class="list-plain__full"
                  method="post"
                  action={`/yonetim/hesap/sifirla/${admin.id}`}
                  data-confirm={`${admin.email} için iki adımlı doğrulama sıfırlanacak ve bütün oturumları kapanacak. Bir sonraki girişinde doğrulama uygulamasını yeniden kurması gerekir. Emin misiniz?`}
                >
                  <CsrfField token={props.csrf} />
                  <button class="button button--outline button--small" type="submit">
                    Telefonunu kaybetti: doğrulamayı sıfırla
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function RecoveryCodesView(props: { codes: string[] }) {
  return (
    <section class="card" aria-labelledby="yeni-kodlar">
      <h2 class="card__title" id="yeni-kodlar">
        Yeni kurtarma kodlarınız
      </h2>
      <p>
        Eski kodların hiçbiri artık çalışmaz. Her kod bir kez kullanılır.{" "}
        <strong>Bu kodları şimdi yazdırın ya da güvenli bir yere kaydedin; bir daha gösterilmeyecek.</strong>
      </p>
      <ul class="recovery">
        {props.codes.map((code) => (
          <li>{code}</li>
        ))}
      </ul>
      <div class="button-row">
        <button class="button button--outline" type="button" data-print hidden>
          Yazdır
        </button>
        <a class="button" href="/yonetim/hesap">
          Kaydettim
        </a>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Kılavuz

export function GuideView(props: { markdown: string }) {
  return (
    <article class="card guide">
      <p class="button-row">
        <button class="button button--outline button--small" type="button" data-print hidden>
          Yazdır
        </button>
      </p>
      <Markdown source={props.markdown} top={2} />
    </article>
  );
}
