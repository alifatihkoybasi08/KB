// Panelde Rehberlik: genel bakış, gizli kategorilerin listesi (toplu silme), gizli kategorinin ve ana konunun kaydındaki
// öneriler; Kendini Dene'de bir denemenin, ortak metnin ya da gizli kategorinin soruları ve sorunun kaydındaki
// bağlantılar. Kurallar ve yazılar ayar formudur (src/admin/settings-forms.ts, "guidance").
import type { Child } from "hono/jsx";
import { LINK_MESSAGE, quizQuestionLabel } from "../../admin/resources.ts";
import type { GuidanceItemRow } from "../../data/guidance.ts";
import type {
  ContentPlaceRow,
  GroupListRow,
  GuidanceContentKind,
  GuidanceOverviewData,
  GuidanceTarget,
  PanelQuestionRow,
  TopicListRow,
} from "../../data/guidance-admin.ts";
import { formatDuration } from "../../lib/format.ts";
import type { Settings } from "../../lib/settings.ts";
import { GUIDANCE_KIND_LABELS, GUIDANCE_LIMITS, type GuidanceGroupItems } from "../../shared/guidance.ts";
import { parseAccepted, quizAnswerCounts, quizNumber } from "../../shared/quiz.ts";
import { excerpt } from "../../shared/text.ts";
import { ExternalLabel, SelectField, type SelectOption, TextField } from "../public/components.tsx";
import { CsrfField } from "./layout.tsx";
import { Stat } from "./system.tsx";

export const GUIDANCE_OVERVIEW_PATH = "/yonetim/rehberlik";
export const TOPICS_PATH = "/yonetim/icerik/gizli-kategoriler";
export const GROUPS_PATH = "/yonetim/icerik/rehberlik-ana-konular";
/** İçeriğin kendi kaydından öneri ekleme ve çıkarma (src/routes/admin/guidance.tsx). */
const CONTENT_ITEMS_PATH = "/yonetim/icerik/rehberlik-onerisi";
const RULES_PATH = "/yonetim/sayfalar/rehberlik";
const QUESTIONS_PATH = "/yonetim/icerik/kendini-dene";
const PASSAGES_PATH = "/yonetim/icerik/ortak-metinler";
const CATEGORIES_PATH = "/yonetim/icerik/kendini-dene-kategoriler";

/** Bağlantının adresi yanlışsa form gönderilmeden tarayıcı uyarır; sunucu aynı kuralı yeniden denetler (isLinkAddress). */
const LINK_FIELD = { pattern: "(https://|/(?!/)).+", title: LINK_MESSAGE };

const plural = (count: number, label: string) => `${quizNumber(count)} ${label}`;

// ---------------------------------------------------------------------------------------------------
// Gizli kategorilerin listesi

export const TOPIC_FILTERS = {
  hepsi: "Bütün gizli kategoriler",
  onerisiz: "Kendi önerisi olmayanlar",
  kullanilan: "Soruda kullanılanlar",
  kullanilmayan: "Soruda kullanılmayanlar",
  kapali: "Soru eklerken çıkmayanlar",
} as const;
export type TopicFilter = keyof typeof TOPIC_FILTERS;

export function isTopicFilter(value: string | undefined): value is TopicFilter {
  return value !== undefined && value in TOPIC_FILTERS;
}

const DELETE_CONFIRM =
  "Seçtikleriniz önerileriyle birlikte silinecek; soruda kullanılan gizli kategoriler silinmez. Silinenler geri alınamaz. Emin misiniz?";

/** Süzgece ve aramaya uyan gizli kategoriler; süzülmüş listede boş kalan ana konu gösterilmez. */
export function filterTree(groups: readonly GroupListRow[], filter: TopicFilter, search: string): GroupListRow[] {
  const needle = search.toLocaleLowerCase("tr");
  const matches = (topic: TopicListRow): boolean => {
    if (needle && !topic.name.toLocaleLowerCase("tr").includes(needle)) return false;
    if (filter === "onerisiz") return topic.items === 0;
    if (filter === "kullanilan") return topic.questions > 0;
    if (filter === "kullanilmayan") return topic.questions === 0;
    if (filter === "kapali") return topic.is_active === 0;
    return true;
  };
  if (filter === "hepsi" && !needle) return [...groups];
  return groups
    .map((group) => ({ ...group, topics: group.topics.filter(matches) }))
    .filter((group) => group.topics.length > 0);
}

function TopicRow(props: { topic: TopicListRow }) {
  const { topic } = props;
  return (
    <li class="topic-row">
      <input
        class="topic-row__check"
        type="checkbox"
        name="kategori"
        value={String(topic.id)}
        aria-label={topic.name}
        data-bulk-item
      />
      <a class="topic-row__name" href={`${TOPICS_PATH}/${topic.id}`}>
        {topic.name}
      </a>
      {topic.is_active === 0 ? <span class="badge badge--inactive">Soru eklerken çıkmaz</span> : null}
      {/* Sayısı olmayan sütun boş kalır: 71 satırda "yok" yazıları kullanılan kategorileri görünmez kılıyordu. */}
      <span class="topic-row__meta">
        <span>
          {topic.questions > 0 ? (
            <a href={`${QUESTIONS_PATH}?gizli=${topic.id}`}>{plural(topic.questions, "soru")}</a>
          ) : null}
        </span>
        <span>
          {topic.items > 0 ? <a href={`${TOPICS_PATH}/${topic.id}#oneriler`}>{plural(topic.items, "öneri")}</a> : null}
        </span>
      </span>
    </li>
  );
}

export function GuidanceTopicsView(props: {
  csrf: string;
  /** Süzülmüş ağaç (filterTree). */
  groups: GroupListRow[];
  filter: TopicFilter;
  search: string;
}) {
  const { groups, filter, search } = props;
  const filtered = filter !== "hepsi" || search !== "";
  return (
    <>
      <form class="admin-search admin-search--filter" method="get" action={TOPICS_PATH}>
        <label class="visually-hidden" for="gizli-goster">
          Gösterilecek gizli kategoriler
        </label>
        <select class="select admin-search__filter" id="gizli-goster" name="goster">
          {Object.entries(TOPIC_FILTERS).map(([value, label]) => (
            <option value={value} selected={value === filter}>
              {label}
            </option>
          ))}
        </select>
        <label class="visually-hidden" for="gizli-ara">
          Adında ara
        </label>
        <input
          class="input"
          id="gizli-ara"
          name="ara"
          type="search"
          maxlength={100}
          value={search}
          placeholder="Adında ara"
        />
        <button class="button button--navy" type="submit">
          Göster
        </button>
        {filtered ? (
          <a class="preview-link" href={TOPICS_PATH}>
            Temizle
          </a>
        ) : null}
      </form>
      {groups.length === 0 ? (
        <div class="empty">
          <p>{filtered ? "Bu seçime uyan gizli kategori yok." : "Henüz ana konu yok. Önce bir ana konu ekleyin."}</p>
        </div>
      ) : (
        <form method="post" action={`${TOPICS_PATH}/toplu`} class="topic-groups" data-bulk>
          <CsrfField token={props.csrf} />
          {groups.map((group) => (
            <section class="topic-group" aria-labelledby={`ana-konu-${group.id}`} data-bulk-group>
              <div class="topic-group__head">
                {/* Süzülmüş listede ana konunun kutusu yalnız görünen kategorileri işaretler (betikle); ana konunun
                    kendisi ve görünmeyen kategorileri seçilmiş olmaz. */}
                <input
                  class="topic-row__check"
                  type="checkbox"
                  name={filtered ? undefined : "ana"}
                  value={String(group.id)}
                  aria-label={`${group.name}: ${filtered ? "görünenlerin hepsi" : "ana konu ve bütün gizli kategorileri"}`}
                  data-bulk-all
                  hidden={filtered}
                />
                <h2 class="topic-group__name" id={`ana-konu-${group.id}`}>
                  <a href={`${GROUPS_PATH}/${group.id}`}>{group.name}</a>
                </h2>
                <span class="topic-group__meta">
                  {plural(group.topics.length, "gizli kategori")}
                  {group.items > 0 ? (
                    <>
                      {" · "}
                      <a href={`${GROUPS_PATH}/${group.id}#oneriler`}>ana konuda {plural(group.items, "öneri")}</a>
                    </>
                  ) : null}
                </span>
                <a class="topic-group__add preview-link" href={`${TOPICS_PATH}/yeni?ana=${group.id}`}>
                  Gizli kategori ekle
                </a>
              </div>
              {group.topics.length > 0 ? (
                <ul class="topic-list">
                  {group.topics.map((topic) => (
                    <TopicRow topic={topic} />
                  ))}
                </ul>
              ) : (
                <p class="topic-group__empty">Bu ana konuda gizli kategori yok.</p>
              )}
            </section>
          ))}
          <div class="bulk-bar">
            <p class="bulk-bar__count" data-bulk-count>
              Silmek ya da soru eklerken çıkmamasını istediklerinizi işaretleyin.
            </p>
            <div class="button-row">
              <button
                class="button button--danger button--small"
                type="submit"
                name="islem"
                value="sil"
                data-confirm={DELETE_CONFIRM}
                data-bulk-action
              >
                Seçilenleri sil
              </button>
              <button
                class="button button--outline button--small"
                type="submit"
                name="islem"
                value="kapat"
                data-bulk-action
              >
                Soru eklerken çıkmasın
              </button>
              <button
                class="button button--outline button--small"
                type="submit"
                name="islem"
                value="ac"
                data-bulk-action
              >
                Soru eklerken çıksın
              </button>
            </div>
          </div>
        </form>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Öneriler: gizli kategorinin ve ana konunun kaydı

/** Seçilebilecek içerikler, açılır liste biçiminde; zaten önerilenler çıkarılır. */
function targetOptions(targets: readonly GuidanceTarget[], items: readonly GuidanceItemRow[]): SelectOption[] {
  const used = new Set(items.map((item) => `${item.kind}:${item.target_id}`));
  return targets
    .filter((target) => !used.has(`${target.kind}:${target.id}`))
    .map((target) => ({
      value: `${target.kind}:${target.id}`,
      label: target.visible === 1 ? target.title : `${target.title} (sitede görünmüyor)`,
      group: target.group,
    }));
}

const CONTENT_PATHS: Record<GuidanceContentKind, string> = {
  note: "/yonetim/icerik/ders-notlari",
  video: "/yonetim/icerik/videolar",
  quiz: CATEGORIES_PATH,
  book: "/yonetim/icerik/kitaplar",
};

/** İçeriğin paneldeki kaydı. */
export const contentPath = (kind: GuidanceContentKind, id: number) => `${CONTENT_PATHS[kind]}/${id}`;

/** Önerinin gösterdiği içeriğin paneldeki kaydı; bağlantıda adresin kendisi. */
const itemAdminPath = (item: GuidanceItemRow) =>
  item.kind === "link" ? item.url : contentPath(item.kind, item.target_id);

const itemKindLabel = (item: GuidanceItemRow) =>
  item.kind === "quiz" && item.quiz_mode === "exam" ? "Deneme sınavı" : GUIDANCE_KIND_LABELS[item.kind];

function ItemRow(props: { csrf: string; base: string; item: GuidanceItemRow; first: boolean; last: boolean }) {
  const { item, base, csrf } = props;
  const action = `${base}/${item.id}`;
  const move = (direction: "yukari" | "asagi", label: string, sign: string, disabled: boolean) => (
    <form method="post" action={`${action}/tasi`} class="inline-form">
      <CsrfField token={csrf} />
      <input type="hidden" name="yon" value={direction} />
      <button
        class="advice-item__move"
        type="submit"
        disabled={disabled}
        aria-label={`${label}: ${item.title}`}
        title={label}
      >
        {sign}
      </button>
    </form>
  );
  const link = item.kind === "link";
  return (
    <li class="advice-item" id={`oneri-${item.id}`}>
      <div class="advice-item__moves">
        {move("yukari", "Yukarı al", "↑", props.first)}
        {move("asagi", "Aşağı al", "↓", props.last)}
      </div>
      <div class="advice-item__body">
        <p class="advice-item__head">
          <span class="advice-item__kind">{itemKindLabel(item)}</span>
          {item.visible === 1 ? null : <span class="badge badge--inactive">Sitede görünmüyor: önerilmez</span>}
        </p>
        <p class="advice-item__title">
          <a href={itemAdminPath(item)} target={link ? "_blank" : undefined} rel={link ? "noopener" : undefined}>
            {item.title}
            {link ? <ExternalLabel /> : null}
          </a>
          {item.duration_seconds ? <span class="table__muted"> · {formatDuration(item.duration_seconds)}</span> : null}
        </p>
        {item.note ? <p class="advice-item__note">{item.note}</p> : null}
        <details class="advice-item__edit">
          <summary>{link ? "Bağlantıyı ve kısa notu düzenle" : "Kısa notu düzenle"}</summary>
          <form method="post" action={action} class="advice-form">
            <CsrfField token={csrf} />
            {link ? (
              <>
                <TextField
                  name="baslik"
                  label="Başlık"
                  value={item.title}
                  required
                  maxLength={GUIDANCE_LIMITS.itemTitleMax}
                  idPrefix={`oneri-${item.id}`}
                />
                <TextField
                  name="adres"
                  label="Adres"
                  value={item.url}
                  required
                  {...LINK_FIELD}
                  maxLength={GUIDANCE_LIMITS.urlMax}
                  idPrefix={`oneri-${item.id}`}
                />
              </>
            ) : null}
            <TextField
              name="not"
              label="Kısa not"
              optional
              value={item.note}
              maxLength={GUIDANCE_LIMITS.itemNoteMax}
              idPrefix={`oneri-${item.id}`}
            />
            <button class="button button--navy button--small" type="submit">
              Kaydet
            </button>
          </form>
        </details>
      </div>
      <form
        method="post"
        action={`${action}/sil`}
        class="advice-item__delete"
        data-confirm="Öneri listeden çıkarılacak; içeriğin kendisi sitede kalır. Emin misiniz?"
      >
        <CsrfField token={csrf} />
        <button class="link-button mod-danger" type="submit" aria-label={`Öneriyi sil: ${item.title}`}>
          Sil
        </button>
      </form>
    </li>
  );
}

/** Ana konunun kendi kaydında: önerileri gizli kategorilerinde ne zaman kullanılır (Rehberlik → Kurallar ve yazılar). */
const GROUP_RULE_TEXTS: Record<GuidanceGroupItems, string> = {
  empty: "Bu ana konunun, kendi önerisi olmayan gizli kategorilerinde bu sırayla gösterilir.",
  always: "Bu ana konunun gizli kategorilerinde, kategorinin kendi önerilerinden sonra gösterilir.",
  never: "Şu anda gösterilmiyor: ana konunun önerileri kurallarda kapalı.",
};

/** Ana konunun önerileri bu gizli kategoride ne zaman kullanılır. */
function groupItemsText(rule: GuidanceGroupItems, ownItems: number, groupItems: number): string {
  if (rule === "never" || groupItems === 0) return "";
  if (rule === "always") return `Bu önerilerden sonra ana konunun ${groupItems} önerisi de gösterilir.`;
  return ownItems === 0
    ? `Kendi önerisi olmadığı için öğrenciye ana konunun ${groupItems} önerisi gösterilir.`
    : `Kendi önerisi olduğu için ana konunun ${groupItems} önerisi bu kategoride gösterilmez.`;
}

/** Gizli kategorinin ya da ana konunun kaydının altındaki bölüm: önerileri ekleme, sıralama, düzenleme ve silme. */
export function GuidanceItemsSection(props: {
  csrf: string;
  /** Öneri işlemlerinin taban adresi: "<kaydın adresi>/oneriler". */
  base: string;
  items: GuidanceItemRow[];
  targets: GuidanceTarget[];
  settings: Settings["guidance"];
  /** Gizli kategorinin ana konusu ve önerilerinin sayısı; ana konunun kaydında yok. */
  group?: { id: number; name: string; items: number };
}) {
  const { items, group, settings } = props;
  const options = targetOptions(props.targets, items);
  const full = items.length >= GUIDANCE_LIMITS.itemsPerOwner;
  const fallback = group ? groupItemsText(settings.groupItems, items.length, group.items) : "";
  return (
    <section class="form-section panel-section" id="oneriler" aria-labelledby="oneriler-baslik">
      <h2 class="form-section__title" id="oneriler-baslik">
        Öneriler
      </h2>
      <p class="field__hint">
        {group ? "Bu konuda eksiği çıkan öğrenciye bu sırayla önerilir." : GROUP_RULE_TEXTS[settings.groupItems]}{" "}
        Öğrenci bir konuda en çok {settings.itemsPerTopic} öneri görür (<a href={RULES_PATH}>Kurallar ve yazılar</a>).
      </p>
      {items.length === 0 ? (
        <p class="q-empty">Henüz öneri yok.</p>
      ) : (
        <ol class="advice-list">
          {items.map((item, index) => (
            <ItemRow
              csrf={props.csrf}
              base={props.base}
              item={item}
              first={index === 0}
              last={index === items.length - 1}
            />
          ))}
        </ol>
      )}
      {group && fallback ? (
        <p class="field__hint">
          {fallback} <a href={`${GROUPS_PATH}/${group.id}#oneriler`}>{group.name}: ana konunun önerileri</a>
        </p>
      ) : null}
      {full ? (
        <p class="q-empty">En çok {GUIDANCE_LIMITS.itemsPerOwner} öneri eklenebilir. Yenisi için önce birini silin.</p>
      ) : (
        <div class="advice-add">
          <form method="post" action={props.base} class="advice-form">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="tur" value="icerik" />
            <SelectField
              name="icerik"
              label="Siteden öneri ekle"
              hint="Ders notu, video, alıştırma, deneme sınavı ya da kitap."
              options={options}
              placeholder="— İçerik seçin —"
              required
              idPrefix="yeni"
            />
            <TextField
              name="not"
              label="Kısa not"
              optional
              hint="Önerinin altında görünür. Örnek: Önce bunu izle."
              maxLength={GUIDANCE_LIMITS.itemNoteMax}
              idPrefix="yeni"
            />
            <button class="button button--small" type="submit">
              Öneri ekle
            </button>
          </form>
          <details class="advice-item__edit">
            <summary>Site dışından ya da başka bir sayfadan bağlantı ekle</summary>
            <form method="post" action={props.base} class="advice-form">
              <CsrfField token={props.csrf} />
              <input type="hidden" name="tur" value="baglanti" />
              <TextField
                name="baslik"
                label="Başlık"
                hint="Öğrencinin göreceği yazı. Örnek: TDK Yazım Kılavuzu"
                required
                maxLength={GUIDANCE_LIMITS.itemTitleMax}
                idPrefix="baglanti"
              />
              <TextField
                name="adres"
                label="Adres"
                hint="https:// ile başlayan adres ya da sitedeki bir sayfa (ör. /sorular)."
                required
                {...LINK_FIELD}
                maxLength={GUIDANCE_LIMITS.urlMax}
                idPrefix="baglanti"
              />
              <TextField
                name="not"
                label="Kısa not"
                optional
                maxLength={GUIDANCE_LIMITS.itemNoteMax}
                idPrefix="baglanti"
              />
              <button class="button button--small" type="submit">
                Bağlantı ekle
              </button>
            </form>
          </details>
        </div>
      )}
    </section>
  );
}

/** İçeriğin eklenebileceği yerler: ana konu başına bir öbek; önce ana konunun bütünü, sonra gizli kategorileri. */
function placeOptions(tree: readonly GroupListRow[], places: readonly ContentPlaceRow[]): SelectOption[] {
  const used = new Set(
    places.map((place) => (place.topic_id === null ? `g:${place.group_id}` : `t:${place.topic_id}`)),
  );
  return tree
    .flatMap((group) => [
      { value: `g:${group.id}`, label: `${group.name} (ana konunun bütünü)`, group: group.name },
      ...group.topics.map((topic) => ({ value: `t:${topic.id}`, label: topic.name, group: group.name })),
    ])
    .filter((option) => !used.has(option.value));
}

/** Ders notunun, videonun, kitabın ve Kendini Dene kategorisinin kaydında: önerildiği konular ve yenisini ekleme. */
export function ContentGuidanceSection(props: {
  csrf: string;
  kind: GuidanceContentKind;
  id: number;
  places: ContentPlaceRow[];
  tree: GroupListRow[];
}) {
  const { places } = props;
  const content = <input type="hidden" name="icerik" value={`${props.kind}:${props.id}`} />;
  return (
    <section class="form-section panel-section" id="rehberlik" aria-labelledby="rehberlik-baslik">
      <h2 class="form-section__title" id="rehberlik-baslik">
        Rehberlikte önerildiği konular
      </h2>
      <p class="field__hint">
        Denemede bu konularda eksiği çıkan öğrenciye önerilir. Önerilerin sırasını ve notlarını konunun kendi sayfasında
        düzenlersiniz.
      </p>
      {places.length === 0 ? (
        <p class="q-empty">Henüz bir konuya eklenmedi.</p>
      ) : (
        <ul class="topic-list topic-list--plain">
          {places.map((place) => (
            <li class="topic-row topic-row--plain">
              <a
                class="topic-row__name"
                href={`${place.topic_id === null ? `${GROUPS_PATH}/${place.group_id}` : `${TOPICS_PATH}/${place.topic_id}`}#oneriler`}
              >
                {place.topic_name ?? `${place.group_name} (ana konunun bütünü)`}
              </a>
              {place.topic_name ? <span class="table__muted">{place.group_name}</span> : null}
              <form method="post" action={`${CONTENT_ITEMS_PATH}/${place.item_id}/sil`} class="topic-row__remove">
                <CsrfField token={props.csrf} />
                {content}
                <button
                  class="link-button mod-danger"
                  type="submit"
                  aria-label={`Önerilerden çıkar: ${place.topic_name ?? place.group_name}`}
                >
                  Çıkar
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form method="post" action={CONTENT_ITEMS_PATH} class="advice-form">
        <CsrfField token={props.csrf} />
        {content}
        <SelectField
          name="yer"
          label="Öneri olarak eklenecek konu"
          options={placeOptions(props.tree, places)}
          placeholder="— Konu seçin —"
          required
          idPrefix="rehberlik"
        />
        <TextField
          name="not"
          label="Kısa not"
          optional
          hint="Önerinin altında görünür. Örnek: Önce bunu izle."
          maxLength={GUIDANCE_LIMITS.itemNoteMax}
          idPrefix="rehberlik"
        />
        <button class="button button--small" type="submit">
          Öneri olarak ekle
        </button>
      </form>
    </section>
  );
}

/** Ana konunun kaydındaki "Gizli kategoriler" bölümü. */
export function GroupTopicsSection(props: { group: GroupListRow }) {
  const { group } = props;
  return (
    <section class="form-section panel-section" id="gizli-kategoriler" aria-labelledby="gizli-kategoriler-baslik">
      <h2 class="form-section__title" id="gizli-kategoriler-baslik">
        Gizli kategorileri
      </h2>
      {group.topics.length === 0 ? (
        <p class="q-empty">Bu ana konuda gizli kategori yok.</p>
      ) : (
        <ul class="topic-list topic-list--plain">
          {group.topics.map((topic) => (
            <li class="topic-row topic-row--plain">
              <a class="topic-row__name" href={`${TOPICS_PATH}/${topic.id}`}>
                {topic.name}
              </a>
              <span class="topic-row__meta">
                <span>{topic.questions > 0 ? plural(topic.questions, "soru") : null}</span>
                <span>{topic.items > 0 ? plural(topic.items, "öneri") : null}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div class="button-row">
        <a class="button button--small" href={`${TOPICS_PATH}/yeni?ana=${group.id}`}>
          Gizli kategori ekle
        </a>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Bir denemenin, ortak metnin ya da gizli kategorinin soruları

/** Doğru cevap, kısaca: "Doğru: C" ya da "Cevap: birkaç"; girilmemişse boş. */
function answerText(question: PanelQuestionRow): string {
  if (question.kind === "choice") return question.correct ? `Doğru: ${question.correct}` : "";
  const accepted = parseAccepted(question.accepted)[0];
  return accepted ? `Cevap: ${excerpt(accepted, 40)}` : "Otomatik değerlendirilmez";
}

function QuestionRow(props: {
  question: PanelQuestionRow;
  /** Denemede eksik gizli kategori ve açıklama işaretlenir. */
  needsTopic: boolean;
  needsExplanation: boolean;
  showCategory: boolean;
  showTopic: boolean;
}) {
  const { question } = props;
  const meta = [
    props.showCategory ? question.category_name : "",
    answerText(question),
    props.showTopic ? (question.topic_name ?? "") : "",
  ].filter(Boolean);
  return (
    <li class="quiz-row">
      <a class="quiz-row__text" href={`${QUESTIONS_PATH}/${question.id}`}>
        {quizQuestionLabel(question as unknown as Record<string, unknown>)}
      </a>
      <span class="quiz-row__meta">
        {meta.join(" · ")}
        {question.status === "published" ? null : <span class="badge badge--draft">Taslak</span>}
        {props.needsTopic && !question.guidance_topic_id ? (
          <span class="badge badge--inactive">Gizli kategorisi yok</span>
        ) : null}
        {props.needsExplanation && question.explained === 0 ? (
          <span class="badge badge--inactive">Açıklaması yok</span>
        ) : null}
      </span>
    </li>
  );
}

/** Art arda gelen aynı ortak metnin soruları tek öbekte; numaralar bütün listede sürer. */
function questionRuns(questions: readonly PanelQuestionRow[]) {
  const runs: { passage: { id: number; title: string } | null; start: number; questions: PanelQuestionRow[] }[] = [];
  questions.forEach((question, index) => {
    const last = runs.at(-1);
    if (last && (last.passage?.id ?? null) === question.passage_id) {
      last.questions.push(question);
      return;
    }
    runs.push({
      passage:
        question.passage_id === null ? null : { id: question.passage_id, title: question.passage_title ?? "Metin" },
      start: index + 1,
      questions: [question],
    });
  });
  return runs;
}

/** Yayındaki soruların ana konulara dağılımı: "Paragraf 6 · Yazım Kuralları 3"; hocanın denemeyi dengelemesi için. */
function distribution(questions: readonly PanelQuestionRow[]): string {
  const counts = new Map<string, number>();
  for (const question of questions) {
    if (question.status !== "published" || !question.group_name) continue;
    counts.set(question.group_name, (counts.get(question.group_name) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name} ${count}`)
    .join(" · ");
}

export function PanelQuestionsSection(props: {
  title: string;
  hint?: Child;
  questions: PanelQuestionRow[];
  empty: string;
  /** Deneme sınavı: açıklaması olmayan soru işaretlenir. */
  exam?: boolean;
  /** Sonunda analiz çıkan deneme: gizli kategorisi olmayan soru işaretlenir, ana konulara dağılım yazılır. */
  guided?: boolean;
  showCategory?: boolean;
  showTopic?: boolean;
  /** Ortak metnin adı satırların üstünde yazsın mı (metnin kendi kaydında gerekmez). */
  showPassages?: boolean;
  actions?: Child;
}) {
  const { questions } = props;
  const published = questions.filter((question) => question.status === "published").length;
  const spread = props.guided ? distribution(questions) : "";
  return (
    <section class="form-section panel-section" id="sorular" aria-labelledby="sorular-baslik">
      <h2 class="form-section__title" id="sorular-baslik">
        {props.title}
      </h2>
      {props.hint ? <p class="field__hint">{props.hint}</p> : null}
      {questions.length === 0 ? (
        <p class="q-empty">{props.empty}</p>
      ) : (
        <>
          <p class="quiz-rows__summary">
            {plural(questions.length, "soru")}
            {published === questions.length ? ", hepsi yayında." : `; ${quizNumber(published)} tanesi yayında.`}
            {spread ? <span class="quiz-rows__spread">Ana konulara göre: {spread}</span> : null}
          </p>
          <div class="quiz-rows">
            {questionRuns(questions).map((run) => (
              <>
                {run.passage && props.showPassages !== false ? (
                  <p class="quiz-rows__passage">
                    Ortak metin: <a href={`${PASSAGES_PATH}/${run.passage.id}`}>{run.passage.title}</a>
                  </p>
                ) : null}
                <ol
                  class={
                    run.passage && props.showPassages !== false
                      ? "quiz-rows__list quiz-rows__list--passage"
                      : "quiz-rows__list"
                  }
                  start={run.start}
                >
                  {run.questions.map((question) => (
                    <QuestionRow
                      question={question}
                      needsTopic={props.guided === true}
                      needsExplanation={props.exam === true}
                      showCategory={props.showCategory === true}
                      showTopic={props.showTopic !== false}
                    />
                  ))}
                </ol>
              </>
            ))}
          </div>
        </>
      )}
      {props.actions ? <div class="button-row">{props.actions}</div> : null}
    </section>
  );
}

/** Kategorinin (deneme ya da alıştırma) kaydındaki "Soruları" bölümünün düğmeleri. */
export function CategoryQuestionActions(props: { categoryId: number }) {
  return (
    <>
      <a class="button button--small" href={`${QUESTIONS_PATH}/yeni?kategori=${props.categoryId}`}>
        Soru ekle
      </a>
      <a class="button button--outline button--small" href={`${PASSAGES_PATH}/yeni?kategori=${props.categoryId}`}>
        Ortak metin ekle
      </a>
    </>
  );
}

export function PassageQuestionActions(props: { categoryId: number; passageId: number }) {
  return (
    <a
      class="button button--small"
      href={`${QUESTIONS_PATH}/yeni?kategori=${props.categoryId}&metin=${props.passageId}`}
    >
      Bu metne soru ekle
    </a>
  );
}

/** Sorunun kaydının altındaki bölüm: aynı kategoriye (ve metne) yeni soru, kategorinin bütün soruları. */
export function QuizQuestionLinks(props: {
  categoryId: number;
  categoryName?: string | undefined;
  passage?: { id: number; name: string } | undefined;
}) {
  const { categoryId, passage } = props;
  return (
    <section class="form-section set-links" aria-labelledby="kategori-baglantilari-baslik">
      <h2 class="form-section__title" id="kategori-baglantilari-baslik">
        {props.categoryName ? `Kategori: ${props.categoryName}` : "Kategori"}
      </h2>
      <div class="button-row">
        <a class="button button--small" href={`${QUESTIONS_PATH}/yeni?kategori=${categoryId}`}>
          Aynı kategoriye yeni soru ekle
        </a>
        {passage ? (
          <a
            class="button button--navy button--small"
            href={`${QUESTIONS_PATH}/yeni?kategori=${categoryId}&metin=${passage.id}`}
          >
            Aynı metne yeni soru ekle
          </a>
        ) : null}
        <a class="button button--outline button--small" href={`${CATEGORIES_PATH}/${categoryId}#sorular`}>
          Kategorinin bütün soruları
        </a>
        {passage ? (
          <a class="button button--outline button--small" href={`${PASSAGES_PATH}/${passage.id}`}>
            Ortak metni aç
          </a>
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Genel bakış

interface StatRow {
  key: string;
  name: string;
  parent: string;
  href: string;
  questions: number;
  answers: number;
  /** Doğru cevap oranı (yüzde); cevap yoksa ya da soru otomatik değerlendirilmiyorsa null. */
  rate: number | null;
  /** Kendi önerileri; gizli kategoride ana konunun önerileri ayrıca. */
  items: number;
  groupItems: number;
}

/**
 * Gizli kategorilerin (ya da ana konuların) yayındaki deneme sorularındaki toplamları; doğru oranı en düşük olan önce,
 * cevabı olmayanlar sonda (paneldeki sırayla).
 */
export function overviewRows(
  data: Pick<GuidanceOverviewData, "topics" | "questions">,
  view: "kategori" | "ana",
  examId: number | null,
): StatRow[] {
  const topics = new Map(data.topics.map((topic) => [topic.id, topic]));
  const rows = new Map<string, StatRow & { graded: number; correct: number }>();
  for (const topic of data.topics) {
    const key = view === "ana" ? `g${topic.group_id}` : `t${topic.id}`;
    if (rows.has(key)) continue;
    rows.set(key, {
      key,
      name: view === "ana" ? topic.group_name : topic.name,
      parent: view === "ana" ? "" : topic.group_name,
      href: view === "ana" ? `${GROUPS_PATH}/${topic.group_id}` : `${TOPICS_PATH}/${topic.id}`,
      questions: 0,
      answers: 0,
      rate: null,
      items: view === "ana" ? topic.group_items : topic.items,
      groupItems: view === "ana" ? 0 : topic.group_items,
      graded: 0,
      correct: 0,
    });
  }
  for (const question of data.questions) {
    if (examId !== null && question.category_id !== examId) continue;
    const topic = question.topic_id === null ? undefined : topics.get(question.topic_id);
    const row = topic && rows.get(view === "ana" ? `g${topic.group_id}` : `t${topic.id}`);
    if (!row) continue;
    const { total, correct } = quizAnswerCounts(question);
    row.questions += 1;
    row.answers += total;
    if (correct !== null) {
      row.graded += total;
      row.correct += correct;
    }
  }
  return [...rows.values()]
    .filter((row) => row.questions > 0)
    .map(({ graded, correct, ...row }, index) => ({
      row: { ...row, rate: graded > 0 ? Math.round((correct / graded) * 100) : null },
      share: graded > 0 ? correct / graded : 2,
      index,
    }))
    .sort((a, b) => a.share - b.share || a.index - b.index)
    .map(({ row }) => row);
}

/** Yayında ama eksik: gizli kategorisi ya da açıklaması olmayan deneme soruları, denemeye göre. */
function examGaps(data: GuidanceOverviewData): { id: number; name: string; topic: number; explanation: number }[] {
  return data.exams.flatMap((exam) => {
    const questions = data.questions.filter((question) => question.category_id === exam.id);
    const topic = exam.guided === 1 ? questions.filter((question) => question.topic_id === null).length : 0;
    const explanation = questions.filter((question) => question.explained === 0).length;
    return topic + explanation > 0 ? [{ id: exam.id, name: exam.name, topic, explanation }] : [];
  });
}

export function GuidanceOverviewView(props: {
  data: GuidanceOverviewData;
  settings: Settings["guidance"];
  view: "kategori" | "ana";
  examId: number | null;
}) {
  const { data, settings, view, examId } = props;
  const rows = overviewRows(data, view, examId);
  const gaps = examGaps(data);
  const withoutItems = data.topics.filter(
    (topic) => topic.items === 0 && (settings.groupItems === "never" || topic.group_items === 0),
  );
  const guidedExams = data.exams.filter((exam) => exam.guided === 1 && exam.is_active === 1).length;
  const classified = data.questions.filter((question) => question.topic_id !== null).length;
  const query = (params: Record<string, string>) => {
    const search = new URLSearchParams(params).toString();
    return GUIDANCE_OVERVIEW_PATH + (search ? `?${search}` : "");
  };
  const exam: Record<string, string> = examId === null ? {} : { deneme: String(examId) };
  return (
    <>
      <div class="stats">
        <Stat href={CATEGORIES_PATH} value={guidedExams} label="Sonunda analiz çıkan deneme" />
        <Stat href={QUESTIONS_PATH} value={classified} label="Yayındaki, gizli kategorisi girilmiş deneme sorusu" />
        <Stat href={TOPICS_PATH} value={data.totals.topics} label="Gizli kategori" />
        <Stat href={TOPICS_PATH} value={data.totals.items} label="Öneri" />
      </div>
      {settings.enabled ? null : (
        <div class="flash flash--warning" role="status">
          Rehberlik analizi kapalı: sınavların sonunda analiz çıkmaz. Açmak için{" "}
          <a href={RULES_PATH}>Kurallar ve yazılar</a> bölümündeki ilk kutuyu işaretleyin.
        </div>
      )}
      {gaps.length > 0 || withoutItems.length > 0 || data.hiddenItems.length > 0 ? (
        <section class="card" aria-labelledby="eksikler-baslik">
          <h2 class="card__title" id="eksikler-baslik">
            Tamamlanacaklar
          </h2>
          <ul class="todo-list">
            {gaps.map((gap) => (
              <li>
                <a href={`${CATEGORIES_PATH}/${gap.id}#sorular`}>{gap.name}</a>:{" "}
                {[
                  gap.topic > 0 ? `${gap.topic} sorunun gizli kategorisi` : "",
                  gap.explanation > 0 ? `${gap.explanation} sorunun açıklaması` : "",
                ]
                  .filter(Boolean)
                  .join(", ")}{" "}
                yok.
              </li>
            ))}
            {withoutItems.length > 0 ? (
              <li>
                Denemede sorusu olup hiç önerisi olmayan {plural(withoutItems.length, "gizli kategori")}:{" "}
                {withoutItems.map((topic, index) => (
                  <>
                    {index > 0 ? ", " : null}
                    <a href={`${TOPICS_PATH}/${topic.id}#oneriler`}>{topic.name}</a>
                  </>
                ))}
              </li>
            ) : null}
            {data.hiddenItems.map((item) => (
              <li>
                <a
                  href={`${item.topic_id === null ? `${GROUPS_PATH}/${item.group_id}` : `${TOPICS_PATH}/${item.topic_id}`}#oneriler`}
                >
                  {item.owner_name}
                </a>
                : “{item.title}” sitede görünmediği için önerilmiyor.
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section class="overview" aria-labelledby="zorluk-baslik">
        <h2 class="overview__title" id="zorluk-baslik">
          Öğrencilerin zorlandığı konular
        </h2>
        {data.exams.length === 0 || classified === 0 ? (
          <div class="empty">
            <p>
              Yayında, gizli kategorisi girilmiş deneme sorusu yok. Bir deneme sınavı yayınlayıp öğrenciler çözdükçe
              hangi konuda zorlandıkları burada görünür.
            </p>
            <p>
              <a class="button button--small" href={`${CATEGORIES_PATH}/yeni?tur=exam`}>
                Deneme sınavı ekle
              </a>
            </p>
          </div>
        ) : (
          <>
            <div class="overview__tools">
              <ul class="tabs">
                <li>
                  <a href={query(exam)} aria-current={view === "kategori" ? "page" : undefined}>
                    Gizli kategoriler
                  </a>
                </li>
                <li>
                  <a href={query({ gorunum: "ana", ...exam })} aria-current={view === "ana" ? "page" : undefined}>
                    Ana konular
                  </a>
                </li>
              </ul>
              {data.exams.length > 1 ? (
                <form class="admin-search" method="get" action={GUIDANCE_OVERVIEW_PATH}>
                  {view === "ana" ? <input type="hidden" name="gorunum" value="ana" /> : null}
                  <label class="visually-hidden" for="deneme-suz">
                    Deneme
                  </label>
                  <select class="select admin-search__filter" id="deneme-suz" name="deneme">
                    <option value="">Bütün denemeler</option>
                    {data.exams.map((item) => (
                      <option value={String(item.id)} selected={item.id === examId}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <button class="button button--navy" type="submit">
                    Göster
                  </button>
                </form>
              ) : null}
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th scope="col">{view === "ana" ? "Ana konu" : "Gizli kategori"}</th>
                    <th scope="col">Doğru cevap oranı</th>
                    <th scope="col">Cevap</th>
                    <th scope="col">Soru</th>
                    <th scope="col">Öneri</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr>
                      <td class="table__primary">
                        <a href={row.href}>{row.name}</a>
                        {row.parent ? <span class="overview__parent">{row.parent}</span> : null}
                      </td>
                      <td class="overview__rate" data-label="Doğru cevap oranı">
                        {row.rate === null ? (
                          <span class="table__muted">Henüz cevap yok</span>
                        ) : (
                          <>
                            <span class="overview__percent">%{row.rate}</span>
                            <progress class="q-result__bar" max={100} value={row.rate} aria-hidden="true" />
                          </>
                        )}
                      </td>
                      <td class="overview__number" data-label="Cevap">
                        {quizNumber(row.answers)}
                      </td>
                      <td class="overview__number" data-label="Soru">
                        {quizNumber(row.questions)}
                      </td>
                      <td class="overview__number" data-label="Öneri">
                        {row.items > 0 ? (
                          quizNumber(row.items)
                        ) : (
                          <span class="table__muted">
                            {row.groupItems > 0 && settings.groupItems !== "never" ? "Ana konudan" : "Yok"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="field__hint overview__note">
              En çok zorlanılan konu en üstte. Yayındaki deneme sorularında her cihazın bir soruya verdiği ilk cevap
              sayılır; boş bırakılan sorular bu sayılarda yoktur. Kimin ne cevap verdiği tutulmaz.
            </p>
          </>
        )}
      </section>
    </>
  );
}
