// Yönetim panelindeki içerik türlerinin (kitap, video, sınav, duyuru...) tanımı, doğrulaması ve kaydı.
//
// Her tür; tablo adı, alanlar ve alanların doğrulama kurallarıyla bir kez tanımlanır; liste, form,
// doğrulama ve SQL bu tanımdan üretilir. SQL'deki tablo ve sütun adları yalnız bu dosyadaki sabit
// tanımlardan gelir; kullanıcı girdisi her zaman parametre olarak bağlanır.
//
// Kayıt kuralları:
//   * Ana satır, ilişkili satırlar (sınavlar, konular, satın alma bağlantıları) ve işlem kaydı tek bir
//     toplu işlemde (batch) yazılır: ya hepsi kalıcı olur ya hiçbiri.
//   * İyimser eşzamanlılık: form, açıldığı andaki "updated_at" değerini taşır. Kayıt bu arada başka bir
//     oturumda değiştirildiyse güncelleme uygulanmaz ve kullanıcıya bildirilir (sessizce üzerine yazılmaz).
//   * Görseller önce R2'ye yazılır; veritabanı yazımı başarısız olursa yeni görsel silinir, başarılı
//     olursa eskisi (başka kayıt kullanmıyorsa) silinir. Böylece sahipsiz dosya ya da kırık görsel kalmaz.
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { CONTENT_COLUMNS, CONTENT_KINDS, type ContentKind, listContentTargets } from "../data/content.ts";
import { randomBytes, toHex } from "../lib/crypto.ts";
import { errorText, likePattern, nowIso } from "../lib/db.ts";
import {
  formatClock,
  formatNumber,
  fromIstanbulDate,
  fromIstanbulInput,
  parseClock,
  toIstanbulDate,
  toIstanbulInput,
} from "../lib/format.ts";
import { ImageError, type SanitizedImage, sanitizeImage } from "../lib/images.ts";
import { LIVE_SOURCE } from "../lib/live-source.ts";
import { markdownToText } from "../lib/markdown.ts";
import { putPublicImage } from "../lib/media.ts";
import { discardUnusedNoteImagesStatements, purge, returnedObjects, type StoredObject } from "../lib/storage.ts";
import { parseYouTubeId, storeThumbnail } from "../lib/youtube.ts";
import { addedNoteImages, missingNoteImages, noteImageStatements } from "../services/notes.ts";
import {
  CALENDAR_LIMITS,
  CALENDAR_PATH,
  calendarEntryAnchor,
  calendarPagesOf,
  calendarYears,
  isCalendarDay,
  isCalendarTone,
  isTime,
  monthOf,
} from "../shared/calendar.ts";
import { GUIDANCE_LIMITS } from "../shared/guidance.ts";
import { LIMITS } from "../shared/limits.ts";
import { CHAT_MODE_LABELS, CHAT_MODES, LIVE_MAX_MS, LIVE_PATH } from "../shared/live.ts";
import {
  OPTION_LETTERS,
  QUESTION_KIND_LABELS,
  QUESTION_KINDS,
  QUESTION_LIMITS,
  validateQuestion,
} from "../shared/live-question.ts";
import { stripUnderline } from "../shared/markup.ts";
import { NOTE_LIMITS, NOTES_PATH, noteHtmlToText, noteImageKeys, notePath, sanitizeNoteHtml } from "../shared/notes.ts";
import { SET_LIMITS, SET_OPTION_COLUMNS, setTimingLabel } from "../shared/question-sets.ts";
import {
  OPTION_COLUMNS,
  QUIZ_KIND_LABELS,
  QUIZ_KINDS,
  QUIZ_LETTERS,
  QUIZ_LIMITS,
  QUIZ_MODE_LABELS,
  QUIZ_MODES,
  QUIZ_PATH,
  QUIZ_REVEAL_LABELS,
  QUIZ_REVEALS,
  quizStatsSummary,
  validateQuizQuestion,
} from "../shared/quiz.ts";
import { cleanInput, excerpt, slugify } from "../shared/text.ts";
import { checkCalendarEntry, fillCalendarTitle } from "./calendar-checks.ts";
import { adminDayPath } from "./calendar-paths.ts";
import { contentOption, contentValue } from "./content-paths.ts";
import { checkQuizCategory, checkQuizPassage, checkQuizQuestion, fillSortOrder } from "./quiz-checks.ts";

export type FieldKind =
  | "text"
  | "textarea"
  | "markdown"
  | "int"
  | "clock"
  | "bool"
  | "select"
  | "slug"
  | "url"
  | "link"
  | "youtube"
  | "stream"
  | "date"
  | "datetime"
  | "image"
  | "relation"
  | "links"
  /** Ders notunun metni: yapıştırılan Word metnini biçimiyle gösteren düzenleyici; sınırlı HTML olarak saklanır. */
  | "richtext"
  /** Takvim günü: "2027-01-05" olarak saklanır, saat dilimiyle kaymaz ("date" ise bir andır). */
  | "day"
  /** Günün saati: "20:00" ya da boş. */
  | "time"
  /** Sitedeki bir içerik ("video:12"): quiz_id, note_id, video_id ve book_id sütunlarından birine yazılır. */
  | "content"
  /** Takvim türünün rengi (src/shared/calendar.ts): örnekleriyle seçilir. */
  | "tone";

export interface Option {
  value: string;
  label: string;
  /** Açılır listede bu başlığın altında toplanır (ör. gizli kategoride ana konu). */
  group?: string;
  /** Yeni seçimlerde çıkmaz; yalnız kayıtta zaten seçiliyse görünür (ör. kapatılmış gizli kategori). */
  closed?: boolean;
}

export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** Metinde en çok karakter; sayıda en büyük değer. */
  max?: number;
  min?: number;
  hint?: string;
  /** Liste tablosunun sütun başlığı; verilmezse alan adı kullanılır (uzun adlar tabloyu daraltmasın). */
  listLabel?: string;
  full?: boolean;
  options?: Option[];
  /**
   * Kaydın şimdiki hâline göre formda gösterilen şıklar (ör. biten yayın yeniden açılamaz); boş dönerse bütün şıklar.
   * Formu atlayan gönderimi kaynağın `check` denetimi reddeder.
   */
  optionsFor?: (row: Record<string, unknown>) => Option[] | undefined;
  /**
   * Seçenekleri veritabanından getiren sabit sorgu: "SELECT id AS value, name AS label ...". İsteğe bağlı iki sütun:
   * grp (Option.group) ve closed (Option.closed, 1/0).
   */
  optionsSql?: string;
  /** Yeni kayıt formuna adresten hazır gelen değerin adı ("?kategori=3"). Listenin süzgeçleri de böyle gelir. */
  preset?: string;
  slugSource?: string;
  relation?: { table: string; ownerColumn: string; targetColumn: string; optionsSql: string };
  image?: {
    prefix: string;
    widthColumn?: string;
    heightColumn?: string;
    wide?: boolean;
    /** Panel görseli yüklemeden önce tarayıcıda küçültür: uzun kenar en çok bu kadar piksel (JPEG). */
    maxEdge?: number;
    /** Küçültürken saydam arka plan korunur (WebP ya da PNG); verilmezse saydam yerler beyaz olur. */
    keepAlpha?: boolean;
  };
  pattern?: RegExp;
  patternMessage?: string;
  /** Boş metin veritabanına NULL olarak yazılır (NULL'a izin veren benzersiz sütunlar için). */
  nullIfEmpty?: boolean;
  /** Yeni kayıtta önerilen değer; boş bırakılan sayı alanında da bu kullanılır. */
  initial?: string;
  /**
   * Şık alanının harfi (A–E). Art arda gelen şık alanları formda tek bir "Şıklar" kutusunda, her satırın başında
   * harfiyle çizilir (canlı soru formundaki gibi); kutunun açıklaması ilk şıkkın açıklamasıdır (hint).
   */
  choice?: string;
  /**
   * Seçim listesinde yalnız bu alanda seçili olanın öbeği kalır (ör. sorunun kategorisindeki ortak metinler). Öbekleri
   * panel betiği süzer (src/client/form-tools.ts); betik yokken bütün öbekler görünür, yanlış seçimi kayıt denetimi yakalar.
   */
  optionsFrom?: string;
  /**
   * Kutunun üstünde biçim düğmeleri: "markdown" (kalın, italik, altı çizili) ya da "underline" (yalnız altı çizili).
   * Düğmeleri panel betiği ekler (src/client/form-tools.ts); betik yokken işaretler elle yazılır.
   */
  tools?: "markdown" | "underline";
}

/** Listeyi bir seçim alanına göre süzme (ör. kategoriye göre sorular): adres parametresi, alan ve yazılar. */
export interface ListFilter {
  param: string;
  field: string;
  label: string;
  allLabel: string;
  /** Varsa listeye, alanı boş olan kayıtları gösteren bir seçenek eklenir (değeri FILTER_NONE). */
  noneLabel?: string;
}

/** Süzgeçte "alanı boş olanlar" seçeneğinin değeri. */
export const FILTER_NONE = "yok";

/** Seçili süzgeçler: adres parametresi -> seçeneğin değeri ya da FILTER_NONE. */
export type ListFilters = Record<string, string>;

export interface UsageCheck {
  /** Tek parametreli ("?" kaydın kimliği) sayım sorgusu: "SELECT COUNT(*) AS n ...". */
  sql: string;
  /** Sayıdan sonra gelen ad ("3 soru"); boşsa yalnız `blocking` açıklaması görünür. */
  label: string;
  /** Sayı sıfırdan büyükse kayıt silinemez; silme bölümünde bu açıklama görünür. */
  blocking?: string;
}

export interface ResourceDef {
  key: string;
  table: string;
  title: string;
  singular: string;
  /** Listenin üstündeki açıklama; ayara bağlıysa (ör. YouTube denetimi) yapılandırmadan üretilir (resourceLead). */
  lead?: string | ((config: AppConfig) => string);
  fields: FieldDef[];
  /** Listede gösterilen sütunlar (alan adları). İlki kayda bağlantı olur ve kaydın adıdır. */
  listFields: string[];
  listImage?: string;
  orderBy: string;
  perPage: number;
  /** Listede arama yapılan sütunlar. */
  searchColumns?: string[];
  /** Satırı benzersiz tanımlayan sütun: yeni kayıtta ilişkili satırlar bu sütun üzerinden bağlanır. */
  uniqueColumn?: string;
  /** Silme onayında gösterilen kullanım sayıları. */
  usage?: UsageCheck[];
  deleteHint?: string;
  /** Kaydın sitedeki sayfası (yayında değilse null). */
  publicPath?: (row: Record<string, unknown>) => string | null;
  /**
   * Kaydın liste yerine göründüğü ekran (ör. takvimde kaydın ayı): formun geri bağlantısı ve "Vazgeç" oraya gider,
   * kaydedince ve silince orası açılır. Verilen kayıt, yeni formda formun değerleridir.
   */
  home?: { label: string; path: (record: Record<string, unknown>) => string };
  /** Kayıt değişince önbellekten silinecek sayfalar. */
  purgePaths: (row: Record<string, unknown>) => string[];
  /** Kayıt değişince önbellekten silinecek, adresi başka kayıtlara bağlı sayfaları getiren sabit sorgu ("... AS path"). */
  purgeSql?: string;
  /** Kaydın panelde ve işlem kaydında görünen adı; verilmezse listedeki ilk alan. */
  label?: (row: Record<string, unknown>) => string;
  /** Liste sorgusuna eklenen, kayıttan hesaplanan sütunlar (sabit SQL ifadeleri: "(SELECT ...) AS ad"). */
  listSelect?: string;
  /** Listede alanlardan sonra gelen, kayıttan hesaplanan sütunlar. */
  listColumns?: { label: string; value: (row: Record<string, unknown>) => string }[];
  /** Listenin üstündeki süzgeçler, soldan sağa. */
  listFilters?: ListFilter[];
  /** Arama kutusundaki silik yazı (varsayılan: "Başlıkta ara"). */
  searchPlaceholder?: string;
  /**
   * Boş bırakılan değerleri veritabanına bakarak doldurur (ör. sıra numarası: sona ekle); denetimden (check) önce
   * çalışır. id: düzenlenen kayıt (yeni kayıtta null).
   */
  prepare?: (db: D1Database, parsed: Parsed, id: number | null) => Promise<void>;
  /**
   * Veritabanına bakan ek doğrulama (alan kurallarından sonra çalışır). Hata iletileri alan adına göre döner.
   * id: düzenlenen kayıt (yeni kayıtta null).
   */
  check?: (db: D1Database, parsed: Parsed, id: number | null) => Promise<Record<string, string>>;
  /**
   * Yeni kayıt formunun ikinci düğmesi: kaydeder ve yeni bir form açar. carry: yeni formda hazır gelen alanlar
   * (adres parametreleriyle taşınır, bkz. FieldDef.preset).
   */
  saveAndNew?: { label: string; message: string; carry: string[] };
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SITE_PATH_RE = /^\/(?!\/)[a-z0-9/_?=&#.%-]*$/i;

const STATUS_OPTIONS: Option[] = [
  { value: "published", label: "Yayında" },
  { value: "draft", label: "Taslak (sitede görünmez)" },
];

const EXAM_OPTIONS_SQL = "SELECT id AS value, name AS label FROM exams ORDER BY sort_order, id";
const TOPIC_OPTIONS_SQL = "SELECT id AS value, name AS label FROM topics ORDER BY sort_order, id";
const ALL_PAGES = [
  "/",
  "/hakkimda",
  "/yayinlar",
  "/videolar",
  "/sorular",
  "/soru-sor",
  "/iletisim",
  "/kvkk",
  LIVE_PATH,
  QUIZ_PATH,
  NOTES_PATH,
  CALENDAR_PATH,
];

const QUIZ_CATEGORY_OPTIONS_SQL = "SELECT id AS value, name AS label FROM quiz_categories ORDER BY sort_order, id";
/** Ortak metinler, bağlı oldukları kategorinin altında; yenisi önce. */
const QUIZ_PASSAGE_OPTIONS_SQL = `SELECT p.id AS value, p.title AS label, c.name AS grp
  FROM quiz_passages p JOIN quiz_categories c ON c.id = p.category_id ORDER BY c.sort_order, c.id, p.id DESC`;
const GUIDANCE_GROUP_OPTIONS_SQL = "SELECT id AS value, name AS label FROM guidance_groups ORDER BY sort_order, id";
/** Gizli kategoriler, ana konularının altında; kapatılanlar yeni soruda çıkmaz. */
const GUIDANCE_TOPIC_OPTIONS_SQL = `SELECT t.id AS value, t.name AS label, g.name AS grp, t.is_active = 0 AS closed
  FROM guidance_topics t JOIN guidance_groups g ON g.id = t.group_id
 ORDER BY g.sort_order, g.id, t.sort_order, t.id`;
/** Kendini Dene'de bir kayıt değişince: menü ve ana sayfa şeridi (soru var mı), kategoriler ve kategori sayfaları. */
const QUIZ_PURGE_SQL = `SELECT '${QUIZ_PATH}/' || slug AS path FROM quiz_categories`;

/** Ders notu düzenleyicisinin resim yükleme adresi (src/routes/admin/content.tsx). */
export const NOTE_IMAGE_UPLOAD_PATH = "/yonetim/icerik/ders-notlari/gorsel";

const NOTE_CATEGORY_OPTIONS_SQL = "SELECT id AS value, name AS label FROM note_categories ORDER BY sort_order, id";
/**
 * Ders notlarında bir kayıt değişince yayındaki notların sayfaları da değişebilir: her not sayfasında kategorinin adı
 * ve sıradaki notun adı yazar. Son değişenler önce gelir (bir istekte en çok 30 sayfa silinir, lib/page-cache.ts).
 */
const NOTES_PURGE_SQL = `SELECT '${NOTES_PATH}/' || slug AS path FROM notes WHERE status = 'published' ORDER BY updated_at DESC`;

/** Takvim türünün adı, rengi ya da sırası değişince: kaydı olan ayların ve yılların sayfaları, yenisi önce. */
const CALENDAR_PURGE_SQL = `SELECT '${CALENDAR_PATH}/' || substr(day, 1, 7) AS path FROM calendar_entries
 UNION SELECT '${CALENDAR_PATH}/' || substr(day, 1, 4) FROM calendar_entries ORDER BY path DESC LIMIT 26`;

export const LIVE_ENDED_LOCKED =
  "Biten yayın yeniden açılamaz: bitişte sohbeti kapandı, canlı sorusu ve soru seti bitti. Yeniden yayın yapacaksanız yeni bir yayın ekleyin.";

/** Kendini Dene sorusunun panelde görünen adı: kendi metni, görselin açıklaması ya da şıkları. */
export function quizQuestionLabel(row: Record<string, unknown>): string {
  const text = (name: string) => (typeof row[name] === "string" ? stripUnderline((row[name] as string).trim()) : "");
  const prompt = markdownToText(text("prompt")).replace(/\s+/g, " ").trim();
  if (prompt) return excerpt(prompt, 110);
  const alt = text("image_alt");
  if (alt) return excerpt(alt, 110);
  const options = OPTION_COLUMNS.map(text).filter(Boolean);
  if (options.length > 0) return excerpt(options.join(" · "), 110);
  const accepted = text("accepted").split("\n")[0]?.trim();
  return accepted ? excerpt(accepted, 110) : `Soru #${String(row.id ?? "")}`;
}

export const RESOURCES: ResourceDef[] = [
  {
    key: "kitaplar",
    table: "books",
    title: "Yayınlar",
    singular: "Kitap",
    lead: "Kitaplarınızın tanıtımı ve satın alma bağlantıları. Kitabın tek bağlantısı varsa “Satın al” düğmesi doğrudan ona gider; birden fazlaysa ziyaretçiye mağaza seçtiren bir pencere açılır.",
    uniqueColumn: "slug",
    orderBy: "sort_order, edition_year DESC, id",
    perPage: 50,
    searchColumns: ["title", "subtitle"],
    listImage: "cover_key",
    listFields: ["title", "publisher_id", "edition_year", "status", "is_featured", "sort_order"],
    usage: [
      { sql: "SELECT COUNT(*) AS n FROM questions WHERE book_id = ?", label: "soruda kaynak kitap olarak seçili" },
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE book_id = ?", label: "rehberlik önerisi" },
      { sql: "SELECT COUNT(*) AS n FROM calendar_entries WHERE book_id = ?", label: "takvim kaydı" },
    ],
    deleteHint: "Kitabı geçici olarak gizlemek için silmek yerine durumunu “Taslak” yapabilirsiniz.",
    publicPath: (row) => (row.status === "published" ? `/yayinlar/${String(row.slug)}` : null),
    purgePaths: (row) => ["/", "/yayinlar", `/yayinlar/${String(row.slug ?? "")}`],
    fields: [
      { name: "title", label: "Kitap adı", kind: "text", required: true, max: 200, full: true },
      {
        name: "slug",
        label: "Adres (kısa ad)",
        kind: "slug",
        max: 80,
        slugSource: "title",
        full: true,
        hint: "Sayfanın adresi: /yayinlar/kisa-ad. Boş bırakırsanız kitap adından üretilir. Yayındaki bir kitabın adresini değiştirirseniz eski bağlantılar çalışmaz.",
      },
      { name: "subtitle", label: "Alt başlık", kind: "text", max: 200 },
      {
        name: "publisher_id",
        label: "Yayınevi",
        kind: "select",
        optionsSql: "SELECT id AS value, name AS label FROM publishers ORDER BY sort_order, name",
      },
      { name: "co_authors", label: "Diğer yazarlar", kind: "text", max: 200, hint: "Varsa, virgülle ayırarak." },
      { name: "edition_year", label: "Baskı yılı", kind: "int", min: 1990, max: 2100 },
      {
        name: "isbn",
        label: "ISBN",
        kind: "text",
        max: 20,
        pattern: /^[0-9Xx-]*$/,
        patternMessage: "Yalnız rakam, X ve tire kullanın.",
      },
      { name: "page_count", label: "Sayfa sayısı", kind: "text", max: 20 },
      { name: "format", label: "Boyut", kind: "text", max: 40, hint: "Örnek: 19,5 × 27,5 cm" },
      {
        name: "exams",
        label: "Sınavlar",
        kind: "relation",
        relation: {
          table: "book_exams",
          ownerColumn: "book_id",
          targetColumn: "exam_id",
          optionsSql: EXAM_OPTIONS_SQL,
        },
      },
      { name: "description_md", label: "Tanıtım yazısı", kind: "markdown", max: 20_000, full: true },
      {
        name: "links",
        label: "Satın alma bağlantıları",
        kind: "links",
        full: true,
        hint: "Kitap sayfasında ve “Satın al” penceresinde bu sırayla gösterilir; ilki öne çıkar. Adresler https:// ile başlamalı.",
      },
      {
        name: "cover_key",
        label: "Kapak görseli",
        kind: "image",
        image: {
          prefix: "kapaklar",
          widthColumn: "cover_width",
          heightColumn: "cover_height",
          maxEdge: LIMITS.panelImageMaxEdge,
          keepAlpha: true,
        },
        full: true,
        hint: "JPEG, PNG veya WebP; en çok 10 MB. Dikey kapak (yaklaşık 3:4) en iyi sonucu verir.",
      },
      { name: "status", label: "Durum", kind: "select", required: true, options: STATUS_OPTIONS, initial: "published" },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        initial: "0",
        hint: "Küçük sayı önce gösterilir.",
      },
      { name: "is_featured", label: "Ana sayfada göster", listLabel: "Ana sayfada", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "yayinevleri",
    table: "publishers",
    title: "Yayınevleri",
    singular: "Yayınevi",
    uniqueColumn: "slug",
    orderBy: "sort_order, name",
    perPage: 50,
    listFields: ["name", "website_url", "sort_order"],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM books WHERE publisher_id = ?",
        label: "kitapta yayınevi olarak seçili (silinirse kitaplar yayınevisiz kalır)",
      },
    ],
    purgePaths: () => ["/", "/yayinlar"],
    fields: [
      { name: "name", label: "Yayınevi adı", kind: "text", required: true, max: 120 },
      {
        name: "slug",
        label: "Kısa ad",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Boş bırakırsanız addan üretilir.",
      },
      {
        name: "website_url",
        label: "Web sitesi",
        kind: "url",
        max: 500,
        full: true,
        hint: "Yayınevinin sitesi ya da sitedeki yazar sayfanız.",
      },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
    ],
  },
  {
    key: "videolar",
    table: "videos",
    title: "Videolar",
    singular: "Video",
    lead: "YouTube videolarınız. Yeni video eklemek için YouTube bağlantısını yapıştırıp başlık yazmanız yeterli.",
    uniqueColumn: "youtube_id",
    orderBy: "series_id IS NULL, series_id, series_position, published_at, id",
    perPage: 60,
    searchColumns: ["title", "youtube_title"],
    listImage: "thumbnail_key",
    listFields: ["title", "series_id", "series_position", "duration_seconds", "status", "is_featured"],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM questions WHERE answer_video_id = ?",
        label: "soru cevabında çözüm videosu olarak kullanılıyor",
      },
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE video_id = ?", label: "rehberlik önerisi" },
      { sql: "SELECT COUNT(*) AS n FROM calendar_entries WHERE video_id = ?", label: "takvim kaydı" },
    ],
    deleteHint:
      "Videoyu sitede gizlemek için silmek yerine durumunu “Taslak” yapabilirsiniz. Oynatma listesi eşitlenen bir seriden silinen video, sonraki eşitlemede yeniden eklenir.",
    publicPath: (row) => (row.status === "published" ? `/videolar/${String(row.slug)}` : null),
    purgePaths: (row) => ["/", "/videolar", `/videolar/${String(row.slug ?? "")}`],
    fields: [
      {
        name: "youtube_id",
        label: "YouTube bağlantısı",
        kind: "youtube",
        required: true,
        full: true,
        hint: "Örnek: https://www.youtube.com/watch?v=xl0uTwwuTc4 ya da https://youtu.be/xl0uTwwuTc4",
      },
      { name: "title", label: "Sitede görünen başlık", kind: "text", required: true, max: 200, full: true },
      {
        name: "slug",
        label: "Adres (kısa ad)",
        kind: "slug",
        max: 100,
        slugSource: "title",
        full: true,
        hint: "Boş bırakırsanız başlıktan üretilir. Yayındaki bir videonun adresini değiştirirseniz eski bağlantılar çalışmaz.",
      },
      {
        name: "series_id",
        label: "Seri",
        kind: "select",
        optionsSql: "SELECT id AS value, name AS label FROM video_series ORDER BY sort_order, id",
      },
      { name: "series_position", label: "Serideki sırası", listLabel: "Sıra", kind: "int", min: 1, max: 10_000 },
      { name: "duration_seconds", label: "Süre", kind: "clock", hint: "dk:sn ya da sa:dk:sn; örnek 34:11" },
      { name: "published_at", label: "YouTube'da yayın tarihi", kind: "date" },
      {
        name: "exams",
        label: "Sınavlar",
        kind: "relation",
        relation: {
          table: "video_exams",
          ownerColumn: "video_id",
          targetColumn: "exam_id",
          optionsSql: EXAM_OPTIONS_SQL,
        },
      },
      {
        name: "topics",
        label: "Konular",
        kind: "relation",
        relation: {
          table: "video_topics",
          ownerColumn: "video_id",
          targetColumn: "topic_id",
          optionsSql: TOPIC_OPTIONS_SQL,
        },
      },
      { name: "description_md", label: "Açıklama", kind: "markdown", max: 5000, full: true },
      {
        name: "thumbnail_key",
        label: "Kapak görseli",
        kind: "image",
        image: { prefix: "videolar", wide: true, maxEdge: LIMITS.panelImageMaxEdge, keepAlpha: true },
        full: true,
        hint: "Boş bırakırsanız YouTube'daki kapak kullanılır. Yatay (16:9) bir görsel yükleyin.",
      },
      { name: "status", label: "Durum", kind: "select", required: true, options: STATUS_OPTIONS, initial: "published" },
      { name: "is_featured", label: "Ana sayfada öne çıkar", listLabel: "Öne çıkan", kind: "bool" },
    ],
  },
  {
    key: "seriler",
    table: "video_series",
    title: "Video serileri",
    singular: "Seri",
    lead: "Videoların gruplandığı seriler. YouTube oynatma listesi kimliği girilirse listeye eklenen yeni videolar her gece kendiliğinden siteye eklenir.",
    uniqueColumn: "slug",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "youtube_playlist_id", "is_active", "sort_order"],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM videos WHERE series_id = ?",
        label: "video bu seride (silinirse videolar seriden çıkar, silinmez)",
      },
    ],
    purgePaths: () => ["/", "/videolar"],
    fields: [
      { name: "name", label: "Seri adı", kind: "text", required: true, max: 120, full: true },
      {
        name: "slug",
        label: "Kısa ad",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Boş bırakırsanız addan üretilir.",
      },
      {
        name: "youtube_playlist_id",
        label: "YouTube oynatma listesi kimliği",
        kind: "text",
        max: 64,
        nullIfEmpty: true,
        pattern: /^[A-Za-z0-9_-]+$/,
        patternMessage: "Yalnız harf, rakam, - ve _ kullanın.",
        hint: "Oynatma listesi bağlantısındaki list= değeri (genellikle PL ile başlar).",
      },
      { name: "description_md", label: "Açıklama", kind: "markdown", max: 2000, full: true },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "sinavlar",
    table: "exams",
    title: "Sınavlar",
    singular: "Sınav",
    lead: "Kitap, video ve soruların süzüldüğü sınavlar. Açıklama, Yayınlar sayfasında sınav seçilince başlığın altında görünür.",
    uniqueColumn: "slug",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "slug", "is_active", "sort_order"],
    usage: [
      { sql: "SELECT COUNT(*) AS n FROM questions WHERE exam_id = ?", label: "soruda" },
      { sql: "SELECT COUNT(*) AS n FROM book_exams WHERE exam_id = ?", label: "kitapta" },
      { sql: "SELECT COUNT(*) AS n FROM video_exams WHERE exam_id = ?", label: "videoda" },
    ],
    deleteHint: "Silmek yerine “Sitede göster” kutusunu kaldırırsanız bağlantılar korunur.",
    purgePaths: (row) => [
      ...ALL_PAGES,
      `/yayinlar?sinav=${String(row.slug ?? "")}`,
      `/sorular?sinav=${String(row.slug ?? "")}`,
    ],
    fields: [
      { name: "name", label: "Sınav adı", kind: "text", required: true, max: 60 },
      {
        name: "slug",
        label: "Kısa ad",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Süzgeç adresinde kullanılır: /sorular?sinav=ales",
      },
      {
        name: "description",
        label: "Açıklama",
        kind: "textarea",
        max: 500,
        full: true,
        hint: "Yayınlar sayfasında bu sınav seçilince başlığın (ör. “ALES kitapları”) altında görünür. Boş bırakırsanız genel kitap açıklaması görünür (Sayfa metinleri > Ana sayfa).",
      },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "konular",
    table: "topics",
    title: "Konular",
    singular: "Konu",
    lead: "Video ve soruların süzüldüğü konular. Açıklama, Videolar sayfasında konu seçilince başlığın altında görünür.",
    uniqueColumn: "slug",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "slug", "is_active", "sort_order"],
    usage: [
      { sql: "SELECT COUNT(*) AS n FROM questions WHERE topic_id = ?", label: "soruda" },
      { sql: "SELECT COUNT(*) AS n FROM video_topics WHERE topic_id = ?", label: "videoda" },
    ],
    deleteHint: "Silmek yerine “Sitede göster” kutusunu kaldırırsanız bağlantılar korunur.",
    purgePaths: (row) => [
      "/videolar",
      "/sorular",
      `/videolar?konu=${String(row.slug ?? "")}`,
      `/sorular?konu=${String(row.slug ?? "")}`,
    ],
    fields: [
      { name: "name", label: "Konu adı", kind: "text", required: true, max: 60 },
      {
        name: "slug",
        label: "Kısa ad",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Süzgeç adresinde kullanılır: /videolar?konu=paragraf",
      },
      {
        name: "description",
        label: "Açıklama",
        kind: "textarea",
        max: 500,
        full: true,
        hint: "Videolar sayfasında bu konu seçilince başlığın (ör. “Paragraf videoları”) altında görünür. Boş bırakırsanız genel video açıklaması görünür (Sayfa metinleri > Ana sayfa).",
      },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "duyurular",
    table: "announcements",
    title: "Duyurular",
    singular: "Duyuru",
    lead: "Sitenin en üstündeki şerit. Aynı anda yalnız bir duyuru gösterilir: etkin ve tarih aralığında olanlardan sıra numarası en küçük olanı.",
    orderBy: "is_active DESC, sort_order, id DESC",
    perPage: 50,
    listFields: ["message", "starts_at", "ends_at", "is_active", "sort_order"],
    purgePaths: () => ALL_PAGES,
    fields: [
      { name: "message", label: "Duyuru metni", kind: "text", required: true, max: 200, full: true },
      {
        name: "link_url",
        label: "Bağlantı",
        kind: "link",
        max: 500,
        hint: "https:// ile başlayan bir adres ya da site içi bir adres (örnek: /yayinlar).",
      },
      { name: "link_label", label: "Bağlantı yazısı", kind: "text", max: 40, hint: "Örnek: Hemen incele" },
      { name: "starts_at", label: "Başlangıç", kind: "datetime", hint: "Boşsa hemen başlar." },
      { name: "ends_at", label: "Bitiş", kind: "datetime", hint: "Boşsa siz kapatana kadar kalır." },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Etkin", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "sosyal",
    table: "social_links",
    title: "Sosyal medya",
    singular: "Bağlantı",
    lead: "Sitenin alt bölümünde (alt bilgide) görünen hesaplarınız. Simge, seçtiğiniz platforma göre kendiliğinden gelir.",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["label", "platform", "url", "is_active", "sort_order"],
    purgePaths: () => ALL_PAGES,
    fields: [
      {
        name: "platform",
        label: "Platform",
        kind: "select",
        required: true,
        options: [
          { value: "youtube", label: "YouTube" },
          { value: "instagram", label: "Instagram" },
          { value: "x", label: "X (Twitter)" },
          { value: "tiktok", label: "TikTok" },
          { value: "facebook", label: "Facebook" },
          { value: "linkedin", label: "LinkedIn" },
          { value: "telegram", label: "Telegram" },
          { value: "website", label: "Web sitesi" },
        ],
      },
      { name: "label", label: "Görünen ad", kind: "text", required: true, max: 60, hint: "Örnek: YouTube kanalım" },
      { name: "url", label: "Adres", kind: "url", required: true, max: 500, full: true },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "canli-yayinlar",
    table: "live_streams",
    title: "Canlı yayınlar",
    singular: "Canlı yayın",
    lead: (config) =>
      `Planladığınız canlı yayınlar. Ana sayfada en yakın yayının geri sayımı çıkar; yayın sitedeki yayın sayfasından izlenir. ${
        LIVE_SOURCE.canCheck(config)
          ? "Yayının durumu (canlı, bitti) YouTube'dan kendiliğinden öğrenilir."
          : "Site YouTube'a bağlı olmadığı için yayının bittiğini kendisi öğrenemez: yayın bitince yayını açıp “Yayını bitir” düğmesine basın; basılmazsa yayın, başlangıcından 12 saat sonra kendiliğinden biter."
      }`,
    orderBy: "status = 'ended', CASE WHEN status = 'ended' THEN '' ELSE starts_at END, starts_at DESC, id DESC",
    perPage: 50,
    searchColumns: ["title"],
    listFields: ["title", "starts_at", "status", "show_on_home", "chat_mode"],
    deleteHint:
      "Silinen yayın siteden hemen kalkar. Biten bir yayını silmeniz gerekmez: bitmiş yayınlar sitede görünmez, burada kayıt olarak kalır.",
    publicPath: (row) => (row.status === "ended" ? null : LIVE_PATH),
    purgePaths: (row) => [
      "/",
      LIVE_PATH,
      ...calendarPagesOf(typeof row.starts_at === "string" ? toIstanbulDate(row.starts_at) : null),
    ],
    // Biten yayın yeniden açılamaz: bitişte sohbeti kapanır, canlı sorusu ve soru seti biter (src/chat/room.ts).
    // Form açıkken yayın biterse kayıt sürüm koşuluna takılır; yayın form açılmadan bittiyse bu denetim reddeder.
    check: async (db, parsed, id): Promise<Record<string, string>> => {
      if (id === null || parsed.columns.status === "ended") return {};
      const row = await db.prepare("SELECT status FROM live_streams WHERE id = ?").bind(id).first<{ status: string }>();
      return row?.status === "ended" ? { status: LIVE_ENDED_LOCKED } : {};
    },
    fields: [
      {
        name: "title",
        label: "Yayının başlığı",
        kind: "text",
        required: true,
        max: 120,
        full: true,
        hint: "Örnek: Cümlede Anlam. Sitede büyük harfle görünür.",
      },
      {
        name: "source_id",
        label: LIVE_SOURCE.inputLabel,
        kind: "stream",
        required: true,
        full: true,
        hint: LIVE_SOURCE.inputHint,
      },
      {
        name: "starts_at",
        label: "Başlangıç (Türkiye saati)",
        listLabel: "Başlangıç",
        kind: "datetime",
        required: true,
        hint: "Geri sayım bu saate göre işler; saat gelince ana sayfada “Canlı Yayına Gir” düğmesi çıkar.",
      },
      {
        name: "status",
        label: "Durum",
        kind: "select",
        required: true,
        initial: "planned",
        options: [
          { value: "planned", label: "Planlandı" },
          { value: "live", label: "Canlı" },
          { value: "ended", label: "Bitti" },
        ],
        optionsFor: (row) => (row.status === "ended" ? [{ value: "ended", label: "Bitti" }] : undefined),
        hint: "Kendiliğinden değişir: YouTube yayının başladığını ya da bittiğini bildirince güncellenir. YouTube anahtarı tanımlı değilse yayını aşağıdaki “Yayını bitir” düğmesiyle bitirin; bitirilmezse başlangıçtan 12 saat sonra biter. Biten yayın yeniden açılamaz.",
      },
      { name: "description_md", label: "Açıklama", kind: "markdown", max: 2000, full: true },
      {
        name: "chat_mode",
        label: "Sohbet",
        kind: "select",
        required: true,
        initial: "approval",
        options: CHAT_MODES.map((mode) => ({ value: mode, label: CHAT_MODE_LABELS[mode] })),
        hint: "Yayın sayfasındaki sohbetin kimlere açık olduğu. Yayın öncesinde de sırasında da değiştirilebilir; yayın sırasında en kolayı Canlı sohbet ekranıdır.",
      },
      {
        name: "slow_mode_seconds",
        label: "Yavaş mod (saniye)",
        listLabel: "Yavaş mod",
        kind: "int",
        min: 0,
        max: 600,
        initial: "0",
        hint: "Bir izleyicinin iki mesajı arasında geçmesi gereken en kısa süre. 0: kapalı.",
      },
      {
        name: "show_on_home",
        label: "Ana sayfada geri sayımla göster",
        listLabel: "Ana sayfada",
        kind: "bool",
        initial: "1",
      },
      {
        name: "show_on_calendar",
        label: "Takvimde göster",
        kind: "bool",
        initial: "1",
        hint: "Yayın, takvimde kendi gününde ve saatinde görünür; ayrıca takvim kaydı girmeniz gerekmez.",
      },
    ],
  },
  {
    key: "soru-setleri",
    table: "question_sets",
    title: "Soru setleri",
    singular: "Soru seti",
    lead: "Canlı yayında sırayla vereceğiniz hazır sorular. Seti ve sorularını yayından önce hazırlayın; yayında Canlı sohbet ekranında seti seçip “Sırayla ver”e basın. Soru süresi boşsa sıradaki soruyu siz verirsiniz; süre yazarsanız sorular kendiliğinden ilerler.",
    orderBy: "sort_order, id",
    perPage: 50,
    searchColumns: ["name"],
    searchPlaceholder: "Set adında ara",
    listFields: ["name", "sort_order"],
    listSelect: "(SELECT COUNT(*) FROM question_set_items i WHERE i.set_id = question_sets.id) AS item_count",
    listColumns: [
      { label: "Soru", value: (row) => String(Number(row.item_count ?? 0)) },
      {
        label: "Veriliş",
        value: (row) =>
          setTimingLabel(
            row.question_seconds === null || row.question_seconds === undefined ? null : Number(row.question_seconds),
            Number(row.result_seconds ?? 0),
          ),
      },
    ],
    deleteHint:
      "Set silinince soruları da silinir. Yayında daha önce verilmiş sorular ve sonuçları silinmez (yayının kaydında durur).",
    purgePaths: () => [],
    fields: [
      {
        name: "name",
        label: "Setin adı",
        kind: "text",
        required: true,
        max: SET_LIMITS.nameMax,
        hint: "Yalnız panelde görünür. Örnek: Paragraf soruları 1",
      },
      {
        name: "question_seconds",
        label: "Soru süresi (saniye)",
        listLabel: "Soru süresi",
        kind: "int",
        min: SET_LIMITS.questionSecondsMin,
        max: SET_LIMITS.questionSecondsMax,
        hint: "Boş bırakırsanız sıradaki soruyu Canlı sohbet ekranındaki “Sıradaki soru” düğmesiyle siz verirsiniz. Süre yazarsanız (10–600 saniye) her soru bu süre dolunca kendiliğinden kapanır, sonuç gösterilir ve sıradaki soru gelir; izleyiciler kalan süreyi görür.",
      },
      {
        name: "result_seconds",
        label: "Sonucun ekranda kalma süresi (saniye)",
        kind: "int",
        min: 0,
        max: SET_LIMITS.resultSecondsMax,
        initial: "10",
        hint: "Yalnız süreli sette: soru kapandıktan sonra sonuç bu kadar görünür, sonra sıradaki soru gelir. 0 yazarsanız sıradaki soru hemen gelir.",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        initial: "0",
        hint: "Canlı sohbet ekranındaki set listesindeki sırası: küçük sayı önce gelir.",
      },
    ],
  },
  {
    key: "set-sorulari",
    table: "question_set_items",
    title: "Set soruları",
    singular: "Set sorusu",
    lead: "Soru setlerinin soruları. Her soru bir sete bağlıdır; yayında setteki sırasıyla verilir. Şıklı soruyu izleyiciler tek tıkla cevaplar; açık uçlu cevaplar sohbetin moduna göre sohbete düşer ya da yalnız size gelir.",
    orderBy: "(SELECT sort_order FROM question_sets s WHERE s.id = question_set_items.set_id), set_id, sort_order, id",
    perPage: 50,
    searchColumns: ["body", ...SET_OPTION_COLUMNS],
    searchPlaceholder: "Soruda ara",
    listFields: ["body", "set_id", "kind", "sort_order"],
    listFilters: [{ param: "set", field: "set_id", label: "Set", allLabel: "Bütün setler" }],
    label: (row) =>
      String(row.body ?? "")
        .replace(/\s+/g, " ")
        .trim(),
    purgePaths: () => [],
    check: async (db, parsed, id): Promise<Record<string, string>> => {
      const setId = parsed.columns.set_id;
      if (typeof setId !== "number") return {};
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM question_set_items WHERE set_id = ? AND id != ?")
        .bind(setId, id ?? 0)
        .first<{ n: number }>();
      if (Number(row?.n ?? 0) < SET_LIMITS.itemsMax) return {};
      return { set_id: `Bir sette en çok ${SET_LIMITS.itemsMax} soru olabilir. Kalan sorular için yeni bir set açın.` };
    },
    fields: [
      {
        name: "set_id",
        label: "Set",
        kind: "select",
        required: true,
        optionsSql: "SELECT id AS value, name AS label FROM question_sets ORDER BY sort_order, id",
        hint: "Setleri Canlı yayın → Soru setleri bölümünde eklersiniz.",
      },
      {
        name: "kind",
        label: "Sorunun türü",
        kind: "select",
        required: true,
        initial: "choice",
        options: QUESTION_KINDS.map((kind) => ({ value: kind, label: QUESTION_KIND_LABELS[kind] })),
        hint: "Şıklı: izleyiciler A–E şıklarından birine dokunur. Açık uçlu: izleyiciler cevabı yazar; sohbet “Herkese açık” ya da “Onaylı” iken cevaplar takma adla sohbete düşer, diğer modlarda yalnız size gelir.",
      },
      {
        name: "body",
        label: "Soru",
        kind: "textarea",
        required: true,
        max: QUESTION_LIMITS.bodyMax,
        full: true,
        hint: "İzleyicilerin ekranında sohbet penceresinde, mesajların altında görünür. Soru yayında ekranda da görünüyorsa kısa yazabilirsiniz (ör. “Ekrandaki sorunun cevabı?”).",
      },
      ...SET_OPTION_COLUMNS.map((name, index) => ({
        name,
        label: `${OPTION_LETTERS[index]} şıkkı`,
        kind: "text" as const,
        max: QUESTION_LIMITS.optionMax,
        choice: OPTION_LETTERS[index],
        ...(index === 0
          ? {
              hint: "Şıklı soruda en az iki şık; A'dan başlayarak sırayla yazın, kullanmadığınız şıkları boş bırakın. Şıklar ekranda görünüyorsa yalnız harflerini (A, B, C…) yazabilirsiniz. Açık uçlu soruda şıklar kaydedilmez.",
            }
          : {}),
      })),
      {
        name: "correct",
        label: "Doğru şık",
        kind: "select",
        options: OPTION_LETTERS.map((letter) => ({ value: letter, label: `${letter} şıkkı` })),
        hint: "Soru yayındayken izleyicilere gitmez; soru kapanınca sonuçla birlikte gösterilir (Sayfa metinleri → Canlı soru'dan kapatılabilir).",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        initial: "0",
        hint: "Setteki sırası: küçük sayı önce gelir. Hepsi 0 ise sorular eklendikleri sırayla verilir.",
      },
    ],
  },
  {
    key: "kendini-dene",
    table: "quiz_questions",
    title: "Kendini Dene soruları",
    singular: "Soru",
    lead: "Kendini Dene'deki sorular. Şıklı soruda doğru şıkkı, yazarak cevaplanan soruda kabul edilen cevapları girersiniz. Deneme sınavındaki soru, gizli kategorisi ve açıklaması girilince yayınlanır: sınavdan sonra öğrencinin neye çalışacağı gizli kategorilerden çıkar. Birkaç sorunun paylaştığı metni Ortak metinler bölümüne yazıp soruda seçersiniz.",
    orderBy:
      "(SELECT sort_order FROM quiz_categories c WHERE c.id = quiz_questions.category_id), category_id, sort_order, id",
    perPage: 50,
    searchColumns: ["prompt", "image_alt", ...OPTION_COLUMNS, "accepted"],
    searchPlaceholder: "Soruda ara",
    listImage: "image_key",
    listFields: ["prompt", "category_id", "guidance_topic_id", "status", "sort_order"],
    listFilters: [
      { param: "kategori", field: "category_id", label: "Kategori", allLabel: "Bütün kategoriler" },
      {
        param: "gizli",
        field: "guidance_topic_id",
        label: "Gizli kategori",
        allLabel: "Bütün gizli kategoriler",
        noneLabel: "Gizli kategorisi girilmemiş",
      },
    ],
    listColumns: [
      {
        label: "Cevap",
        value: (row) => String(quizStatsSummary(row as unknown as Parameters<typeof quizStatsSummary>[0]).total),
      },
      {
        label: "Doğru",
        value: (row) => {
          const rate = quizStatsSummary(row as unknown as Parameters<typeof quizStatsSummary>[0]).correctRate;
          return rate === null ? "—" : `%${rate}`;
        },
      },
    ],
    label: quizQuestionLabel,
    deleteHint:
      "Soruyu geçici olarak gizlemek için silmek yerine durumunu “Taslak” yapabilirsiniz. Silinen sorunun istatistiği de silinir.",
    purgePaths: () => ALL_PAGES,
    purgeSql: QUIZ_PURGE_SQL,
    prepare: (db, parsed, id) => fillSortOrder(db, parsed.columns, id, "quiz_questions", "category_id"),
    check: (db, parsed) => checkQuizQuestion(db, parsed.columns),
    saveAndNew: {
      label: "Kaydet ve yeni soru ekle",
      message: "Sıradaki soruyu yazabilirsiniz: kategori, ortak metin, tür ve durum aynı kaldı.",
      carry: ["category_id", "passage_id", "kind", "status"],
    },
    fields: [
      {
        name: "category_id",
        label: "Kategori",
        kind: "select",
        required: true,
        optionsSql: QUIZ_CATEGORY_OPTIONS_SQL,
        hint: "Kategorileri Kendini Dene → Kategoriler bölümünde eklersiniz.",
      },
      {
        name: "kind",
        label: "Soru türü",
        kind: "select",
        required: true,
        initial: "choice",
        preset: "tur",
        options: QUIZ_KINDS.map((kind) => ({ value: kind, label: QUIZ_KIND_LABELS[kind] })),
        hint: "Şıklı: ziyaretçi şıklardan birini seçer. Yazarak cevap: ziyaretçi cevabı kendisi yazar (açık uçlu).",
      },
      {
        name: "guidance_topic_id",
        label: "Gizli kategori",
        kind: "select",
        optionsSql: GUIDANCE_TOPIC_OPTIONS_SQL,
        hint: "Sorunun ölçtüğü konu. Öğrenci sınavda görmez; sınavdan sonraki rehberlik analizinde neye çalışacağı buna göre çıkar. Yayındaki deneme sorusunda zorunludur. Listeyi Rehberlik → Gizli kategoriler bölümünde değiştirirsiniz.",
      },
      {
        name: "passage_id",
        label: "Ortak metin",
        kind: "select",
        optionsSql: QUIZ_PASSAGE_OPTIONS_SQL,
        optionsFrom: "category_id",
        preset: "metin",
        hint: "Birkaç sorunun bağlı olduğu metin (“4–6. soruları aşağıdaki metne göre cevaplayın” gibi). Sorunun üstünde görünür; aynı metnin soruları sınavda hep art arda gelir. Metinleri Kendini Dene → Ortak metinler bölümünde yazarsınız.",
      },
      {
        name: "image_key",
        label: "Görsel",
        kind: "image",
        image: {
          prefix: "kendini-dene",
          widthColumn: "image_width",
          heightColumn: "image_height",
          wide: true,
          maxEdge: QUIZ_LIMITS.imageMaxEdge,
        },
        hint: "Tabela, broşür, ilan fotoğrafı (isteğe bağlı). JPEG, PNG ya da WebP. Telefonla çekilen fotoğraf yüklenmeden önce küçültülür (uzun kenarı en çok 1600 piksel); konum gibi bilgiler silinir.",
      },
      {
        name: "image_alt",
        label: "Görselin açıklaması",
        kind: "text",
        max: QUIZ_LIMITS.imageAltMax,
        full: true,
        hint: "Görme engelli ziyaretçiler için görselde ne olduğunu yazın; yazım yanlışını ve doğru cevabı ele vermeyin. Örnek: Bir mağazanın camındaki indirim afişi.",
      },
      {
        name: "prompt",
        label: "Soru metni",
        kind: "markdown",
        max: QUIZ_LIMITS.promptMax,
        full: true,
        tools: "markdown",
        hint: "Boş bırakırsanız kategorinin varsayılan soru metni görünür (ör. “Görseldeki ifadenin doğru yazımı hangisidir?”). Bir sözü kalın, italik ya da altı çizili yapmak için onu seçip kutunun üstündeki düğmeye basın.",
      },
      ...OPTION_COLUMNS.map((name, index) => ({
        name,
        label: `${QUIZ_LETTERS[index]} şıkkı`,
        kind: "text" as const,
        max: QUIZ_LIMITS.optionMax,
        choice: QUIZ_LETTERS[index],
        ...(index === 0
          ? {
              tools: "underline" as const,
              hint: "Şıklı soruda en az A ve B dolu olmalı; şıkları sırayla doldurun. Yazarak cevaplanan soruda şıkları boş bırakın. Şıktaki bir sözün altını çizmek için onu seçip “Altı çizili” düğmesine basın.",
            }
          : {}),
      })),
      {
        name: "correct",
        label: "Doğru şık",
        kind: "select",
        options: QUIZ_LETTERS.map((letter) => ({ value: letter, label: `${letter} şıkkı` })),
        hint: "Şıklı soruda zorunlu. Şıkları ya da doğru şıkkı, soru cevaplanmaya başladıktan sonra değiştirirseniz aşağıdan istatistiği sıfırlayın.",
      },
      {
        name: "accepted",
        label: "Kabul edilen cevaplar",
        kind: "textarea",
        max: QUIZ_LIMITS.acceptedMax,
        full: true,
        hint: "Yalnız yazarak cevaplanan soruda: her satıra bir doğru cevap (ilki ziyaretçiye doğru cevap olarak gösterilir). Baştaki ve sondaki boşluklar, sondaki nokta ve büyük/küçük harf önemsenmez; şapka (â) ve kesme işareti önemsenir. Boş bırakırsanız cevap denetlenmez, ziyaretçi açıklamaya bakıp kendini değerlendirir.",
      },
      {
        name: "case_sensitive",
        label: "Büyük/küçük harf ayrımı yap",
        kind: "bool",
        hint: "Yalnız yazarak cevaplanan soruda. Özel adların yazımı soruluyorsa işaretleyin (ör. “Ankara” doğru, “ankara” yanlış).",
      },
      {
        name: "explanation_md",
        label: "Açıklama",
        kind: "markdown",
        max: QUIZ_LIMITS.explanationMax,
        full: true,
        tools: "markdown",
        hint: "Sorunun çözümü: doğru cevabın neden doğru olduğu. Alıştırmada cevaptan sonra, deneme sınavında sınav bitince gösterilir (kategoride “Doğru cevabı ve açıklamayı göster” seçiliyse). Yayındaki deneme sorusunda zorunludur. Örnek: “Herkes” sözcüğü s ile yazılır; yönelme eki alınca “herkese” olur.",
      },
      {
        name: "status",
        label: "Durum",
        kind: "select",
        required: true,
        options: STATUS_OPTIONS,
        initial: "published",
        preset: "durum",
        hint: "Eksik kalan soruyu taslak olarak kaydedip sonra tamamlayabilirsiniz.",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        hint: "Kategorideki sırası: küçük sayı önce gelir. Boş bırakırsanız sona eklenir. Deneme sınavında sorular her denemede karışık sırayla gelir.",
      },
    ],
  },
  {
    key: "ortak-metinler",
    table: "quiz_passages",
    title: "Ortak metinler",
    singular: "Ortak metin",
    lead: "Birkaç sorunun paylaştığı metinler (“4–6. soruları aşağıdaki metne göre cevaplayın” gibi). Metni bir kez yazar, sorularda seçersiniz: her sorunun üstünde görünür. Aynı metnin soruları deneme sınavında karışık sıraya girince de birbirinden ayrılmaz.",
    orderBy: "id DESC",
    perPage: 50,
    searchColumns: ["title", "body_md"],
    searchPlaceholder: "Adında ve metninde ara",
    listFields: ["title", "category_id"],
    listFilters: [{ param: "kategori", field: "category_id", label: "Kategori", allLabel: "Bütün kategoriler" }],
    listSelect: "(SELECT COUNT(*) FROM quiz_questions q WHERE q.passage_id = quiz_passages.id) AS question_count",
    listColumns: [{ label: "Soru", value: (row) => String(Number(row.question_count ?? 0)) }],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM quiz_questions WHERE passage_id = ?",
        label: "soru",
        blocking:
          "Sorusu olan metin silinemez: önce sorularını silin ya da sorularda “Ortak metin” seçimini kaldırın. Metni sitede göstermemek için sorularını taslak yapmanız yeterli.",
      },
    ],
    purgePaths: () => [],
    purgeSql: QUIZ_PURGE_SQL,
    check: (db, parsed, id) => checkQuizPassage(db, parsed.columns, parsed.image, id),
    fields: [
      {
        name: "category_id",
        label: "Kategori",
        kind: "select",
        required: true,
        optionsSql: QUIZ_CATEGORY_OPTIONS_SQL,
        hint: "Metnin soruları da bu kategoridedir. Kategoriyi değiştirirseniz metne bağlı sorular da birlikte taşınır.",
      },
      {
        name: "title",
        label: "Metnin adı",
        kind: "text",
        required: true,
        max: QUIZ_LIMITS.passageTitleMax,
        hint: "Yalnız panelde görünür: soruda metni bu adla seçersiniz. Örnek: Kitap okumak (4–6. sorular)",
      },
      {
        name: "body_md",
        label: "Metin",
        kind: "markdown",
        max: QUIZ_LIMITS.passageMax,
        full: true,
        tools: "markdown",
        hint: "Boş satır yeni paragraf başlatır. Bir sözü kalın, italik ya da altı çizili yapmak için onu seçip kutunun üstündeki düğmeye basın.",
      },
      {
        name: "image_key",
        label: "Görsel",
        kind: "image",
        image: {
          prefix: "kendini-dene",
          widthColumn: "image_width",
          heightColumn: "image_height",
          wide: true,
          maxEdge: QUIZ_LIMITS.imageMaxEdge,
        },
        hint: "Tablo, grafik ya da şema (isteğe bağlı); metnin üstünde görünür. JPEG, PNG ya da WebP. Büyük görsel yüklenmeden önce küçültülür (uzun kenarı en çok 1600 piksel).",
      },
      {
        name: "image_alt",
        label: "Görselin açıklaması",
        kind: "text",
        max: QUIZ_LIMITS.imageAltMax,
        full: true,
        hint: "Görme engelli ziyaretçiler için görselde ne olduğunu yazın.",
      },
    ],
  },
  {
    key: "kendini-dene-kategoriler",
    table: "quiz_categories",
    title: "Kendini Dene kategorileri",
    singular: "Kategori",
    lead: "Soruların gruplandığı kategoriler (ör. Yazım yanlışları, KPSS deneme sınavı). Kategori bir alıştırma ya da süreli veya süresiz bir deneme sınavı olabilir. Kategori, “Sitede göster” işaretliyse ve yayında en az bir sorusu varsa sitede görünür; Kendini Dene sayfasında sıra numarasına göre dizilir. Doğru cevabın ve istatistiğin gösterilmesi kategori başına ayarlanır.",
    uniqueColumn: "slug",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "mode", "reveal", "show_stats", "is_active", "sort_order"],
    listSelect: "(SELECT COUNT(*) FROM quiz_questions q WHERE q.category_id = quiz_categories.id) AS question_count",
    listColumns: [{ label: "Soru", value: (row) => String(Number(row.question_count ?? 0)) }],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM quiz_questions WHERE category_id = ?",
        label: "soru",
        blocking:
          "Sorusu olan kategori silinemez: önce sorularını silin ya da başka bir kategoriye taşıyın. Kategoriyi sitede gizlemek için “Sitede göster” kutusunu kaldırmanız yeterli.",
      },
      {
        sql: "SELECT COUNT(*) AS n FROM quiz_passages WHERE category_id = ?",
        label: "ortak metin",
        blocking:
          "Ortak metni olan kategori silinemez: önce Kendini Dene → Ortak metinler bölümünde metinlerini silin ya da başka bir kategoriye taşıyın.",
      },
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE quiz_id = ?", label: "rehberlik önerisi" },
      { sql: "SELECT COUNT(*) AS n FROM calendar_entries WHERE quiz_id = ?", label: "takvim kaydı" },
    ],
    deleteHint: "Kategoriyi geçici olarak gizlemek için silmek yerine “Sitede göster” kutusunu kaldırabilirsiniz.",
    publicPath: (row) => (row.is_active === 1 ? `${QUIZ_PATH}/${String(row.slug)}` : null),
    purgePaths: (row) => [...ALL_PAGES, `${QUIZ_PATH}/${String(row.slug ?? "")}`],
    purgeSql: QUIZ_PURGE_SQL,
    check: (db, parsed, id) => checkQuizCategory(db, parsed.columns, id),
    fields: [
      {
        name: "name",
        label: "Kategori adı",
        kind: "text",
        required: true,
        max: QUIZ_LIMITS.nameMax,
        hint: "Örnek: Yazım yanlışları. Sitede büyük harfle görünür.",
      },
      {
        name: "slug",
        label: "Adres (kısa ad)",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Sayfanın adresi: /kendini-dene/kisa-ad. Boş bırakırsanız addan üretilir. Adresi değiştirirseniz eski bağlantılar çalışmaz.",
      },
      {
        name: "description",
        label: "Kısa açıklama",
        kind: "textarea",
        max: QUIZ_LIMITS.descriptionMax,
        full: true,
        hint: "Kategorinin sayfasında başlığın altında görünür. Kendini Dene sayfasındaki kartta yalnız ilk satırı yer alır; kartta görünmesini istemediğiniz notu alt satıra yazın.",
      },
      {
        name: "default_prompt",
        label: "Varsayılan soru metni",
        kind: "text",
        max: QUIZ_LIMITS.defaultPromptMax,
        full: true,
        hint: "Soru metni boş bırakılan sorularda görünür. Örnek: Görseldeki ifadenin doğru yazımı hangisidir? Buradan değiştirince bu sorulardaki metin de değişir.",
      },
      {
        name: "mode",
        label: "Tür",
        kind: "select",
        required: true,
        initial: "practice",
        preset: "tur",
        options: QUIZ_MODES.map((mode) => ({ value: mode, label: QUIZ_MODE_LABELS[mode] })),
        hint: "Alıştırma: ziyaretçi her sorunun sonucunu cevaplar cevaplamaz görür. Deneme sınavı: sorular her denemede karışık sırayla gelir; ziyaretçi soruları cevaplayıp sınavı bitirir, sonucunu ve cevapları sınavın sonunda görür.",
      },
      {
        name: "time_limit_minutes",
        label: "Sınavın süresi (dakika)",
        listLabel: "Süre",
        kind: "int",
        min: QUIZ_LIMITS.examMinutesMin,
        max: QUIZ_LIMITS.examMinutesMax,
        hint: "Yalnız deneme sınavında. Boş bırakırsanız süre sınırı olmaz. Süre dolunca cevaplar kendiliğinden gönderilir.",
      },
      {
        name: "wrong_penalty",
        label: "4 yanlış 1 doğruyu götürür",
        kind: "bool",
        hint: "Yalnız deneme sınavında: sonuçta net de gösterilir (doğru sayısından yanlış sayısının dörtte biri düşülür).",
      },
      {
        name: "reveal",
        label: "Cevaptan sonra",
        kind: "select",
        required: true,
        initial: "answer",
        options: QUIZ_REVEALS.map((reveal) => ({ value: reveal, label: QUIZ_REVEAL_LABELS[reveal] })),
        hint: "Alıştırmada her cevaptan hemen sonra, deneme sınavında sınav bitince gösterilir. Alıştırmanın sonunda yanlışların doğruları yalnız doğru cevap gösteriliyorsa listelenir. “Hiçbirini gösterme” seçilirse puan ve yüzde de gösterilmez; ziyaretçi yalnız kaç soruyu cevapladığını görür.",
      },
      {
        name: "show_stats",
        label: "Cevaptan sonra her şıkkı kaç kişinin seçtiğini göster",
        listLabel: "İstatistik",
        kind: "bool",
        initial: "1",
        hint: "Alıştırmada son sorudan sonra herkesin ortalaması da görünür. Deneme sınavında sınav bitince, her sorunun sonucunda gösterilir.",
      },
      {
        name: "results_at",
        label: "Sonuçların açılacağı zaman (Türkiye saati)",
        listLabel: "Sonuç zamanı",
        kind: "datetime",
        hint: "Yalnız deneme sınavında. Boş bırakırsanız sonuç ve doğru cevaplar sınav bitince görünür. Bir zaman girerseniz bu zamandan önce sınavı bitiren ziyaretçi yalnız “Cevapların kaydedildi” yazısını ve sonucun açılacağı zamanı görür; sonucunu zaman gelince aynı tarayıcıda ya da kendisine verilen sonuç bağlantısıyla görür. Zamandan önceki cevaplar istatistiğe sayılır, sonrakiler sayılmaz (doğru cevaplar artık biliniyor olabilir). Zamanı istediğiniz an öne alabilir ya da silebilirsiniz.",
      },
      {
        name: "show_guidance",
        label: "Sınavdan sonra rehberlik analizini göster",
        listLabel: "Rehberlik",
        kind: "bool",
        initial: "1",
        hint: "Yalnız deneme sınavında. Sınav bitince öğrenci hangi konularda eksiği olduğunu ve ne çalışacağını görür; bunun için yayındaki her sorunun gizli kategorisi olmalıdır. Türkçe dışındaki bir denemede işareti kaldırın. “Cevaptan sonra: Hiçbirini gösterme” seçiliyken analiz de çıkmaz.",
      },
      { name: "sort_order", label: "Sıra", kind: "int", min: -1000, max: 1000, initial: "0" },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "gizli-kategoriler",
    table: "guidance_topics",
    title: "Gizli kategoriler",
    singular: "Gizli kategori",
    orderBy:
      "(SELECT sort_order FROM guidance_groups g WHERE g.id = guidance_topics.group_id), group_id, sort_order, id",
    perPage: 50,
    listFields: ["name", "group_id", "is_active", "sort_order"],
    listFilters: [{ param: "ana", field: "group_id", label: "Ana konu", allLabel: "Bütün ana konular" }],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM quiz_questions WHERE guidance_topic_id = ?",
        label: "soru",
        blocking:
          "Soruda kullanılan gizli kategori silinemez: önce sorularına başka bir gizli kategori seçin. Yeni sorularda çıkmaması için “Soru eklerken seçilebilir” kutusunu kaldırmanız yeterli.",
      },
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE topic_id = ?", label: "öneri" },
    ],
    // Analiz önbelleğe alınmaz: önerilerdeki değişiklik öğrencinin bir sonraki analizinde görünür.
    purgePaths: () => [],
    prepare: (db, parsed, id) => fillSortOrder(db, parsed.columns, id, "guidance_topics", "group_id"),
    check: async (db, parsed, id): Promise<Record<string, string>> => {
      const same = await db
        .prepare("SELECT 1 FROM guidance_topics WHERE group_id = ? AND name = ? AND id <> ?")
        .bind(parsed.columns.group_id ?? null, parsed.columns.name ?? null, id ?? 0)
        .first();
      return same ? { name: "Bu ana konuda aynı adda bir gizli kategori var." } : {};
    },
    fields: [
      {
        name: "group_id",
        label: "Ana konu",
        kind: "select",
        required: true,
        optionsSql: GUIDANCE_GROUP_OPTIONS_SQL,
        hint: "Ana konuları Rehberlik → Ana konular bölümünde eklersiniz.",
      },
      {
        name: "name",
        label: "Gizli kategorinin adı",
        kind: "text",
        required: true,
        max: GUIDANCE_LIMITS.topicNameMax,
        hint: "Örnek: Ana düşünce. Öğrenci sınavda görmez; analizde eksiği olan konunun adı olarak görür.",
      },
      {
        name: "advice_md",
        label: "Öğrenciye not",
        kind: "markdown",
        max: GUIDANCE_LIMITS.adviceMax,
        full: true,
        tools: "markdown",
        hint: "Bu konuda eksiği çıkan öğrencinin, önerilerden önce okuyacağı kısa yazı. Örnek: Önce paragrafın ne anlattığını kendi cümlenle söyle, sonra şıklara bak.",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        hint: "Ana konudaki sırası: küçük sayı önce gelir. Boş bırakırsanız sona eklenir.",
      },
      {
        name: "is_active",
        label: "Soru eklerken seçilebilir",
        listLabel: "Durum",
        kind: "bool",
        initial: "1",
        hint: "İşareti kaldırırsanız yeni sorularda çıkmaz; bu kategorideki eski sorular ve analizleri değişmez.",
      },
    ],
  },
  {
    key: "rehberlik-ana-konular",
    table: "guidance_groups",
    title: "Ana konular",
    singular: "Ana konu",
    lead: "Gizli kategorilerin toplandığı ana konular (Paragraf, Yazım Kuralları gibi). Ana konuya eklediğiniz öneriler, kendi önerisi olmayan gizli kategorilerde kullanılır: önce ana konulara öneri girmek, bütün gizli kategorileri tek tek doldurmaktan daha hızlıdır.",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "sort_order"],
    listSelect: `(SELECT COUNT(*) FROM guidance_topics t WHERE t.group_id = guidance_groups.id) AS topic_count,
      (SELECT COUNT(*) FROM guidance_items i WHERE i.group_id = guidance_groups.id) AS item_count`,
    listColumns: [
      { label: "Gizli kategori", value: (row) => String(Number(row.topic_count ?? 0)) },
      { label: "Öneri", value: (row) => String(Number(row.item_count ?? 0)) },
    ],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM guidance_topics WHERE group_id = ?",
        label: "gizli kategori",
        blocking:
          "Gizli kategorisi olan ana konu silinemez: önce Rehberlik → Gizli kategoriler bölümünde kategorilerini silin ya da başka bir ana konuya taşıyın.",
      },
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE group_id = ?", label: "öneri" },
    ],
    purgePaths: () => [],
    prepare: (db, parsed, id) => fillSortOrder(db, parsed.columns, id, "guidance_groups"),
    fields: [
      {
        name: "name",
        label: "Ana konunun adı",
        kind: "text",
        required: true,
        max: GUIDANCE_LIMITS.groupNameMax,
        hint: "Örnek: Paragraf. Öğrenci analizde gizli kategorinin yanında görür.",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        hint: "Küçük sayı önce gelir. Boş bırakırsanız sona eklenir.",
      },
      {
        name: "advice_md",
        label: "Öğrenciye not",
        kind: "markdown",
        max: GUIDANCE_LIMITS.adviceMax,
        full: true,
        tools: "markdown",
        hint: "Öğrencinin önerilerden önce okuyacağı kısa yazı. Kendi notu olmayan gizli kategorilerde kullanılır.",
      },
    ],
  },
  {
    key: "ders-notlari",
    table: "notes",
    title: "Ders notları",
    singular: "Not",
    lead: "Sitede spiral defterde gösterilen ders notları. Word'deki notu kopyalayıp “Notun metni” alanına yapıştırırsınız; başlıklar, kalın ve renkli yazılar, listeler ve tablolar korunur. Notlar sitede yalnız okunur: indirilemez, kopyalanamaz, yazdırılamaz.",
    orderBy: "(SELECT sort_order FROM note_categories c WHERE c.id = notes.category_id), category_id, sort_order, id",
    perPage: 50,
    searchColumns: ["title", "summary", "body_html"],
    searchPlaceholder: "Notlarda ara",
    listFields: ["title", "category_id", "status", "sort_order"],
    listFilters: [{ param: "kategori", field: "category_id", label: "Kategori", allLabel: "Bütün kategoriler" }],
    usage: [
      { sql: "SELECT COUNT(*) AS n FROM guidance_items WHERE note_id = ?", label: "rehberlik önerisi" },
      { sql: "SELECT COUNT(*) AS n FROM calendar_entries WHERE note_id = ?", label: "takvim kaydı" },
    ],
    deleteHint:
      "Notu geçici olarak gizlemek için silmek yerine durumunu “Taslak” yapabilirsiniz. Silinen notun resimleri de silinir (başka bir notta da kullanılıyorsa kalır).",
    publicPath: (row) => (row.status === "published" ? notePath(String(row.slug)) : null),
    purgePaths: (row) => [notePath(String(row.slug ?? "")), ...ALL_PAGES, "/sitemap.xml"],
    purgeSql: NOTES_PURGE_SQL,
    check: async (db, parsed, id): Promise<Record<string, string>> => {
      // Metne yeni eklenen resimler depoda olmalı (yüklenip bekleyen ya da başka bir notta kullanılan).
      const html = parsed.columns.body_html;
      if (typeof html !== "string" || !html) return {};
      const previous =
        id === null
          ? null
          : await db.prepare("SELECT body_html FROM notes WHERE id = ?").bind(id).first<{ body_html: string }>();
      const missing = await missingNoteImages(db, addedNoteImages(html, previous?.body_html ?? ""));
      if (missing.length === 0) return {};
      return {
        body_html: `${missing.length} resim sunucuda bulunamadı (not 24 saatten uzun süre kaydedilmeden açık kaldıysa silinmiş olabilir). Metinde soluk ve kırmızı çerçeveli görünen resimleri silip “Resim ekle” ile yeniden ekleyin.`,
      };
    },
    fields: [
      {
        name: "category_id",
        label: "Kategori",
        kind: "select",
        required: true,
        optionsSql: NOTE_CATEGORY_OPTIONS_SQL,
        hint: "Kategorileri Ders notları → Kategoriler bölümünde eklersiniz.",
      },
      {
        name: "title",
        label: "Notun adı",
        kind: "text",
        required: true,
        max: NOTE_LIMITS.titleMax,
        hint: "Örnek: Paragrafta ana düşünce. İçindekiler'de, notun başladığı yerde ve sayfaların üst kenarında görünür.",
      },
      {
        name: "slug",
        label: "Adres (kısa ad)",
        kind: "slug",
        max: 80,
        slugSource: "title",
        hint: "Notun adresi: /ders-notlari/kisa-ad. Boş bırakırsanız addan üretilir. Adresi değiştirirseniz eski bağlantılar çalışmaz.",
      },
      {
        name: "summary",
        label: "Kısa açıklama",
        kind: "textarea",
        max: NOTE_LIMITS.summaryMax,
        full: true,
        hint: "Google sonuçlarında görünür. Sayfa metinleri → Ders notları bölümünde açarsanız İçindekiler'de notun adının altında da görünür.",
      },
      {
        name: "body_html",
        label: "Notun metni",
        kind: "richtext",
        required: true,
        max: NOTE_LIMITS.bodyMax,
        full: true,
        hint: "Word'deki notu seçip kopyalayın (Ctrl+C), buraya tıklayıp yapıştırın (Ctrl+V). Başlıklar, kalın, eğik ve altı çizili yazılar, renkli yazılar, fosforlu kalem, listeler, tablolar ve resimler alınır; yazı tipi ve boyutu sitedeki defterin el yazısına uyar. Resmi “Resim ekle” düğmesiyle ya da sürükleyip bırakarak da ekleyebilirsiniz.",
      },
      {
        name: "status",
        label: "Durum",
        kind: "select",
        required: true,
        options: STATUS_OPTIONS,
        initial: "published",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        initial: "0",
        hint: "Kategorideki sırası: küçük sayı önce gelir.",
      },
    ],
  },
  {
    key: "ders-notlari-kategoriler",
    table: "note_categories",
    title: "Ders notu kategorileri",
    singular: "Kategori",
    lead: "Ders notlarının gruplandığı kategoriler (ör. Paragraf, Dil bilgisi). Kategori, “Sitede göster” işaretliyse ve yayında en az bir notu varsa defterin İçindekiler sayfasında görünür. Defterde her kategori yeni sayfadan başlar, notları peş peşe okunur; kategoriler sıra numarasına göre dizilir.",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "is_active", "sort_order"],
    listSelect: "(SELECT COUNT(*) FROM notes n WHERE n.category_id = note_categories.id) AS note_count",
    listColumns: [{ label: "Not", value: (row) => String(Number(row.note_count ?? 0)) }],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM notes WHERE category_id = ?",
        label: "not",
        blocking:
          "Notu olan kategori silinemez: önce notlarını silin ya da başka bir kategoriye taşıyın. Kategoriyi sitede gizlemek için “Sitede göster” kutusunu kaldırmanız yeterli.",
      },
    ],
    deleteHint: "Kategoriyi geçici olarak gizlemek için silmek yerine “Sitede göster” kutusunu kaldırabilirsiniz.",
    publicPath: (row) => (row.is_active === 1 ? NOTES_PATH : null),
    purgePaths: () => [NOTES_PATH, ...ALL_PAGES, "/sitemap.xml"],
    purgeSql: NOTES_PURGE_SQL,
    fields: [
      {
        name: "name",
        label: "Kategori adı",
        kind: "text",
        required: true,
        max: NOTE_LIMITS.nameMax,
        hint: "Örnek: Paragraf. İçindekiler'de büyük harfle görünür.",
      },
      {
        name: "slug",
        label: "Kısa ad",
        kind: "slug",
        max: 80,
        slugSource: "name",
        hint: "Kategorinin sistemdeki kısa adı; sitede görünmez. Boş bırakırsanız addan üretilir.",
      },
      {
        name: "description",
        label: "Açıklama",
        kind: "textarea",
        max: NOTE_LIMITS.descriptionMax,
        full: true,
        hint: "İçindekiler'de kategorinin adının altında görünür (isteğe bağlı).",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        initial: "0",
        hint: "İçindekiler'deki sırası: küçük sayı önce gelir.",
      },
      { name: "is_active", label: "Sitede göster", kind: "bool", initial: "1" },
    ],
  },
  {
    key: "takvim",
    table: "calendar_entries",
    title: "Takvim kayıtları",
    singular: "Takvim kaydı",
    lead: "Takvime yazdığınız bütün kayıtlar: önce sıradakiler, sonra geçmiş günler. Ay ve yıl görünümü Takvim bölümündedir. Canlı yayınlar burada listelenmez; takvime Canlı yayınlar bölümünden kendiliğinden yazılır.",
    // Türkiye saatiyle bugün ve sonrası gün sırasıyla, ardından geçmiş günler yeniden eskiye.
    orderBy: `day < date('now', '+3 hours'),
      CASE WHEN day >= date('now', '+3 hours') THEN day || ' ' || start_time END, day DESC, start_time DESC, id`,
    perPage: 50,
    searchColumns: ["title", "description"],
    listFields: ["title", "day", "start_time", "type_id", "content", "status"],
    listFilters: [{ param: "tur", field: "type_id", label: "Tür", allLabel: "Bütün türler" }],
    deleteHint: "Kaydı silmeden gizlemek için durumunu “Taslak” yapabilirsiniz.",
    home: { label: "Takvim", path: (record) => adminDayPath(record.day) },
    publicPath: (row) =>
      row.status === "published"
        ? `${CALENDAR_PATH}/${monthOf(String(row.day))}#${calendarEntryAnchor(Number(row.id))}`
        : null,
    // İlk kayıtla birlikte ana sayfadaki bölüm ve alt bilgideki bağlantı da belirir, son kayıtla kalkar.
    purgePaths: (row) => [...ALL_PAGES, "/sitemap.xml", ...calendarPagesOf(row.day)],
    prepare: (db, parsed) => fillCalendarTitle(db, parsed.columns),
    check: async (_db, parsed) => checkCalendarEntry(parsed.columns),
    saveAndNew: {
      label: "Kaydet ve yeni kayıt ekle",
      message: "Aynı türde yeni bir kayıt ekleyebilirsiniz.",
      carry: ["type_id", "day"],
    },
    fields: [
      {
        name: "type_id",
        label: "Tür",
        kind: "select",
        required: true,
        optionsSql: "SELECT id AS value, name AS label FROM calendar_types ORDER BY sort_order, id",
      },
      { name: "day", label: "Gün", kind: "day", required: true, preset: "gun" },
      { name: "start_time", label: "Saat", kind: "time" },
      { name: "status", label: "Durum", kind: "select", required: true, initial: "published", options: STATUS_OPTIONS },
      {
        name: "title",
        label: "Başlık",
        kind: "text",
        max: CALENDAR_LIMITS.titleMax,
        full: true,
        hint: "Örnek: Türkçe denemesi 3. Aşağıdan bir içerik seçerseniz boş bırakabilirsiniz; içeriğin adı yazılır.",
      },
      {
        name: "content",
        label: "Sitedeki içerik",
        kind: "content",
        full: true,
        preset: "icerik",
        hint: "O gün paylaşacağınız deneme, ders notu, video ya da kitap. Taslağını şimdiden seçebilirsiniz: içerik sitede açılana kadar takvimde yalnız başlık görünür, açılınca bağlantısı kendiliğinden çıkar.",
      },
      {
        name: "link_url",
        label: "Bağlantı",
        kind: "link",
        max: CALENDAR_LIMITS.linkMax,
        full: true,
        hint: "İçerik sitede değilse adresini yazın. Örnek: sınavın duyurusu, başka bir sitedeki etkinlik.",
      },
      {
        name: "description",
        label: "Açıklama",
        kind: "textarea",
        max: CALENDAR_LIMITS.descriptionMax,
        full: true,
        hint: "Takvim sayfasında başlığın altında görünür. Örnek: 40 soru, 50 dakika.",
      },
    ],
  },
  {
    key: "takvim-turleri",
    table: "calendar_types",
    title: "Takvim türleri ve renkleri",
    singular: "Tür",
    lead: "Takvimdeki kayıtların türleri (ör. Deneme, Canlı yayın, Ders notu) ve renkleri. Renkler sitenin temasından gelir: temayı değiştirince takvimin renkleri de değişir.",
    orderBy: "sort_order, id",
    perPage: 50,
    listFields: ["name", "tone", "sort_order"],
    listSelect: "(SELECT COUNT(*) FROM calendar_entries e WHERE e.type_id = calendar_types.id) AS entry_count",
    listColumns: [{ label: "Kayıt", value: (row) => String(Number(row.entry_count ?? 0)) }],
    usage: [
      {
        sql: "SELECT COUNT(*) AS n FROM calendar_types WHERE id = ? AND content_kind = 'live'",
        label: "",
        blocking:
          "Canlı yayınlar takvime bu türle yazılır, bu yüzden silinemez. Adını ve rengini değiştirebilirsiniz; bir yayını takvimde göstermek istemezseniz yayının kaydında “Takvimde göster” kutusunu kaldırın.",
      },
      {
        sql: "SELECT COUNT(*) AS n FROM calendar_entries WHERE type_id = ?",
        label: "kayıt",
        blocking: "Kaydı olan tür silinemez: önce kayıtlarını silin ya da başka bir türe taşıyın.",
      },
    ],
    purgePaths: () => ["/", CALENDAR_PATH],
    purgeSql: CALENDAR_PURGE_SQL,
    prepare: (db, parsed, id) => fillSortOrder(db, parsed.columns, id, "calendar_types"),
    fields: [
      {
        name: "name",
        label: "Türün adı",
        kind: "text",
        required: true,
        max: CALENDAR_LIMITS.typeNameMax,
        hint: "Takvimde kaydın yanında yazar. Örnek: Deneme.",
      },
      {
        name: "sort_order",
        label: "Sıra",
        kind: "int",
        min: -1000,
        max: 1000,
        hint: "Aynı saatteki kayıtlarda küçük sayı önce gelir. Boş bırakırsanız sona eklenir.",
      },
      { name: "tone", label: "Renk", kind: "tone", required: true, initial: "ink" },
    ],
  },
];

/** Listenin üstündeki açıklama (bkz. ResourceDef.lead). */
export function resourceLead(resource: ResourceDef, config: AppConfig): string | undefined {
  return typeof resource.lead === "function" ? resource.lead(config) : resource.lead;
}

export function findResource(key: string): ResourceDef | undefined {
  return RESOURCES.find((resource) => resource.key === key);
}

/** Kaydın panelde ve işlem kaydında görünen adı (tanımdaki label ya da listedeki ilk alan). */
export function rowLabel(resource: ResourceDef, row: Record<string, unknown>): string {
  const first = resource.listFields[0];
  const value = resource.label ? resource.label(row) : first ? row[first] : undefined;
  const label = typeof value === "string" && value ? value : `#${String(row.id ?? "")}`;
  return label.length > 80 ? `${label.slice(0, 79)}…` : label;
}

// ---------------------------------------------------------------------------------------------------
// Okuma

export type LoadedOptions = Record<string, Option[]>;

export async function loadOptions(db: D1Database, resource: ResourceDef): Promise<LoadedOptions> {
  const options: LoadedOptions = {};
  const dynamic = resource.fields.filter((field) => field.optionsSql || field.relation);
  if (dynamic.length > 0) {
    const results = await db.batch<{ value: number | string; label: string; grp?: string; closed?: number }>(
      dynamic.map((field) => db.prepare(field.relation?.optionsSql ?? field.optionsSql ?? "")),
    );
    dynamic.forEach((field, index) => {
      options[field.name] = (results[index]?.results ?? []).map((row) => ({
        value: String(row.value),
        label: row.label,
        ...(row.grp ? { group: row.grp } : {}),
        ...(row.closed === 1 ? { closed: true } : {}),
      }));
    });
  }
  for (const field of resource.fields) {
    if (field.options) options[field.name] = field.options;
    if (field.kind === "content") options[field.name] = await contentOptions(db);
  }
  return options;
}

/** Sitedeki içeriklerin seçim listesi: takvimde en çok seçilen türler önce (denemeler, ders notları, videolar, kitaplar). */
async function contentOptions(db: D1Database): Promise<Option[]> {
  const targets = await listContentTargets(db);
  return CONTENT_KINDS.flatMap((kind) => targets.filter((target) => target.kind === kind)).map(contentOption);
}

/** Kaydın bağlandığı içerik, seçim listesindeki değeriyle ("video:12"); bağlı değilse boş. */
export function contentValueOf(row: Record<string, unknown>): string {
  for (const kind of CONTENT_KINDS) {
    const id = row[CONTENT_COLUMNS[kind]];
    if (typeof id === "number") return contentValue(kind, id);
  }
  return "";
}

export interface ListResult {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  totalPages: number;
}

export async function listRows(
  db: D1Database,
  resource: ResourceDef,
  search: string,
  page: number,
  filters: ListFilters = {},
): Promise<ListResult> {
  const columns = search && resource.searchColumns ? resource.searchColumns : [];
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (columns.length > 0) {
    conditions.push(`(${columns.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
    params.push(...columns.map(() => likePattern(search)));
  }
  for (const filter of resource.listFilters ?? []) {
    const value = filters[filter.param];
    if (value === undefined) continue;
    if (value === FILTER_NONE) {
      conditions.push(`${filter.field} IS NULL`);
      continue;
    }
    conditions.push(`${filter.field} = ?`);
    params.push(Number(value));
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const select = resource.listSelect ? `*, ${resource.listSelect}` : "*";
  const [countResult, rowsResult] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM ${resource.table} ${where}`).bind(...params),
    db
      .prepare(`SELECT ${select} FROM ${resource.table} ${where} ORDER BY ${resource.orderBy} LIMIT ? OFFSET ?`)
      .bind(...params, resource.perPage, (page - 1) * resource.perPage),
  ]);
  const total = Number((countResult?.results[0] as { n?: number } | undefined)?.n ?? 0);
  return {
    rows: (rowsResult?.results ?? []) as Record<string, unknown>[],
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / resource.perPage)),
  };
}

export function loadRow(db: D1Database, resource: ResourceDef, id: number): Promise<Record<string, unknown> | null> {
  return db.prepare(`SELECT * FROM ${resource.table} WHERE id = ?`).bind(id).first<Record<string, unknown>>();
}

export interface Usage {
  count: number;
  label: string;
  /** Kayıt bu kullanım yüzünden silinemez (açıklama). */
  blocking?: string;
}

export async function loadUsage(db: D1Database, resource: ResourceDef, id: number): Promise<Usage[]> {
  if (!resource.usage || resource.usage.length === 0) return [];
  const results = await db.batch<{ n: number }>(resource.usage.map((check) => db.prepare(check.sql).bind(id)));
  return resource.usage
    .map((check, index) => ({
      count: Number(results[index]?.results[0]?.n ?? 0),
      label: check.label,
      ...(check.blocking ? { blocking: check.blocking } : {}),
    }))
    .filter((usage) => usage.count > 0);
}

export interface LinkValue {
  label: string;
  url: string;
}

export type FormValues = Record<string, string | string[] | LinkValue[]>;

/** Veritabanı satırını form değerlerine çevirir (düzenleme ekranı için). */
export async function rowToValues(
  db: D1Database,
  resource: ResourceDef,
  row: Record<string, unknown>,
): Promise<FormValues> {
  const values: FormValues = {};
  const dependents: { field: FieldDef; statement: D1PreparedStatement }[] = [];
  for (const field of resource.fields) {
    const raw = row[field.name];
    switch (field.kind) {
      case "relation": {
        const rel = field.relation;
        if (rel) {
          dependents.push({
            field,
            statement: db
              .prepare(`SELECT ${rel.targetColumn} AS id FROM ${rel.table} WHERE ${rel.ownerColumn} = ?`)
              .bind(row.id),
          });
        }
        values[field.name] = [];
        break;
      }
      case "links":
        dependents.push({
          field,
          statement: db
            .prepare("SELECT label, url FROM book_links WHERE book_id = ? ORDER BY sort_order, id")
            .bind(row.id),
        });
        values[field.name] = [];
        break;
      case "clock":
        values[field.name] = typeof raw === "number" ? formatClock(raw) : "";
        break;
      case "date":
        values[field.name] = typeof raw === "string" ? toIstanbulDate(raw) : "";
        break;
      case "datetime":
        values[field.name] = typeof raw === "string" ? toIstanbulInput(raw) : "";
        break;
      case "youtube":
        values[field.name] = typeof raw === "string" ? `https://www.youtube.com/watch?v=${raw}` : "";
        break;
      case "stream":
        values[field.name] = typeof raw === "string" ? LIVE_SOURCE.inputValue(raw) : "";
        break;
      case "bool":
        values[field.name] = raw === 1 ? "1" : "";
        break;
      case "content":
        values[field.name] = contentValueOf(row);
        break;
      default:
        values[field.name] = raw === null || raw === undefined ? "" : String(raw);
    }
  }
  if (dependents.length > 0) {
    const results = await db.batch(dependents.map((item) => item.statement));
    dependents.forEach((item, index) => {
      const rows = results[index]?.results ?? [];
      values[item.field.name] =
        item.field.kind === "links"
          ? (rows as LinkValue[]).map((link) => ({ label: link.label, url: link.url }))
          : (rows as { id: number }[]).map((link) => String(link.id));
    });
  }
  return values;
}

export function initialValues(resource: ResourceDef): FormValues {
  const values: FormValues = {};
  for (const field of resource.fields) {
    values[field.name] = field.kind === "relation" || field.kind === "links" ? [] : (field.initial ?? "");
  }
  return values;
}

// ---------------------------------------------------------------------------------------------------
// Doğrulama

export const MAX_LINKS = 6;

/**
 * Satın alma bağlantıları satırının sorunu: yazı mı, adres mi? Boş satır sorun değildir. Panel formu hatalı alanları
 * bununla işaretler (src/views/admin/resource.tsx).
 */
export function linkRowProblem(link: LinkValue): "label" | "url" | null {
  if (!link.label && !link.url) return null;
  if (!link.label || link.label.length > 60 || link.label.includes("\n")) return "label";
  if (link.url.length > 1000 || !isHttpsUrl(link.url)) return "url";
  return null;
}

export interface ParsedImage {
  field: FieldDef;
  file: File | null;
  remove: boolean;
}

export interface Parsed {
  columns: Record<string, string | number | null>;
  relations: Record<string, number[]>;
  links: LinkValue[] | null;
  image: ParsedImage | null;
  /** Formun açıldığı andaki sürüm (updated_at); yeni kayıtta boş. */
  version: string;
}

function formString(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? cleanInput(value) : "";
}

/**
 * Biçimli metnin (HTML) ham değeri. cleanInput'taki NFKC burada kullanılmaz: "m²" "m2", "½" "1⁄2" olurdu. Satır sonları
 * birleştirilir, denetim karakterleri (satır sonu ve sekme dışında) atılır.
 */
function richTextString(form: FormData, name: string): string {
  const value = form.get(name);
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}]/gu, (ch) => (ch === "\n" || ch === "\t" ? ch : ""))
    .trim();
}

export const LINK_MESSAGE = "https:// ile başlayan bir adres ya da / ile başlayan site içi bir adres yazın.";

/** Bağlantı alanına yazılabilen adres: https:// ile başlayan ya da sitedeki bir sayfa ("/sorular"). */
export function isLinkAddress(value: string): boolean {
  return isHttpsUrl(value) || SITE_PATH_RE.test(value);
}

export function isHttpsUrl(value: string): boolean {
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function parseForm(
  resource: ResourceDef,
  form: FormData,
  options: LoadedOptions,
  nowMs: number = Date.now(),
): { parsed: Parsed; values: FormValues; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const values: FormValues = {};
  const parsed: Parsed = { columns: {}, relations: {}, links: null, image: null, version: formString(form, "surum") };

  for (const field of resource.fields) {
    const raw = formString(form, field.name);
    const fail = (message: string) => {
      errors[field.name] ??= message;
    };
    switch (field.kind) {
      case "text":
      case "textarea":
      case "markdown": {
        values[field.name] = raw;
        if (field.required && !raw) fail("Bu alan zorunlu.");
        else if (field.max !== undefined && raw.length > field.max)
          fail(`En çok ${field.max} karakter olabilir (şu an ${raw.length}).`);
        else if (field.kind === "text" && raw.includes("\n")) fail("Tek satır olmalı.");
        else if (field.pattern && raw && !field.pattern.test(raw)) fail(field.patternMessage ?? "Geçersiz değer.");
        parsed.columns[field.name] = field.nullIfEmpty && !raw ? null : raw;
        break;
      }
      case "slug": {
        const source = field.slugSource ? formString(form, field.slugSource) : "";
        const max = field.max ?? 80;
        const slug = raw ? raw.toLowerCase() : slugify(source, max);
        values[field.name] = slug;
        if (!slug) fail("Kısa ad üretilemedi; elle yazın.");
        else if (slug.length > max) fail(`En çok ${max} karakter olabilir.`);
        else if (!SLUG_RE.test(slug))
          fail("Yalnız küçük harf (Türkçe karakter olmadan), rakam ve tire kullanın. Örnek: ales-paragraf-1");
        parsed.columns[field.name] = slug;
        break;
      }
      case "int": {
        values[field.name] = raw;
        if (!raw) {
          if (field.required) fail("Bu alan zorunlu.");
          parsed.columns[field.name] = field.initial !== undefined ? Number(field.initial) : null;
          break;
        }
        const number = /^-?\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN;
        if (!Number.isSafeInteger(number)) fail("Tam sayı yazın.");
        else if ((field.min !== undefined && number < field.min) || (field.max !== undefined && number > field.max)) {
          fail(`${field.min ?? ""} ile ${field.max ?? ""} arasında bir sayı yazın.`);
        }
        parsed.columns[field.name] = Number.isSafeInteger(number) ? number : null;
        break;
      }
      case "clock": {
        values[field.name] = raw;
        const seconds = raw ? parseClock(raw) : null;
        if (!raw) {
          if (field.required) fail("Bu alan zorunlu.");
        } else if (seconds === null) fail("Süreyi 34:11 ya da 1:02:03 biçiminde yazın.");
        parsed.columns[field.name] = seconds;
        break;
      }
      case "bool": {
        const on = form.get(field.name) === "1";
        values[field.name] = on ? "1" : "";
        parsed.columns[field.name] = on ? 1 : 0;
        break;
      }
      case "select": {
        values[field.name] = raw;
        if (!raw) {
          if (field.required) fail("Bir seçim yapın.");
          parsed.columns[field.name] = null;
          break;
        }
        if (!(options[field.name] ?? []).some((option) => option.value === raw)) fail("Listeden bir seçim yapın.");
        parsed.columns[field.name] = field.optionsSql ? Number(raw) : raw;
        break;
      }
      case "url": {
        values[field.name] = raw;
        if (!raw) {
          if (field.required) fail("Bu alan zorunlu.");
        } else if (raw.length > (field.max ?? 500) || !isHttpsUrl(raw)) {
          fail("https:// ile başlayan geçerli bir adres yazın.");
        }
        parsed.columns[field.name] = raw;
        break;
      }
      case "link": {
        values[field.name] = raw;
        if (raw && (raw.length > (field.max ?? 500) || !isLinkAddress(raw))) fail(LINK_MESSAGE);
        parsed.columns[field.name] = raw;
        break;
      }
      case "youtube": {
        values[field.name] = raw;
        const id = raw ? parseYouTubeId(raw) : null;
        if (!raw) fail("Bu alan zorunlu.");
        else if (!id) fail("Geçerli bir YouTube video bağlantısı yapıştırın.");
        parsed.columns[field.name] = id;
        break;
      }
      case "stream": {
        values[field.name] = raw;
        const id = raw ? LIVE_SOURCE.parse(raw) : null;
        if (!raw) fail("Bu alan zorunlu.");
        else if (!id) fail(`Geçerli bir ${LIVE_SOURCE.name} bağlantısı yapıştırın.`);
        parsed.columns[field.name] = id;
        break;
      }
      case "date": {
        values[field.name] = raw;
        const iso = raw ? fromIstanbulDate(raw) : null;
        if (!raw) {
          if (field.required) fail("Bu alan zorunlu.");
        } else if (!iso) fail("Geçerli bir tarih seçin.");
        parsed.columns[field.name] = iso;
        break;
      }
      case "datetime": {
        values[field.name] = raw;
        const iso = raw ? fromIstanbulInput(raw) : null;
        if (!raw) {
          if (field.required) fail("Bu alan zorunlu.");
        } else if (!iso) fail("Geçerli bir tarih ve saat seçin.");
        parsed.columns[field.name] = iso;
        break;
      }
      case "day": {
        values[field.name] = raw;
        const today = toIstanbulDate(new Date(nowMs).toISOString());
        if (!raw) {
          if (field.required) fail("Bir gün seçin.");
        } else if (!isCalendarDay(raw, today)) {
          const { first, last } = calendarYears(today);
          fail(`Geçerli bir gün seçin (${first} ile ${last} yılları arasında).`);
        }
        parsed.columns[field.name] = raw;
        break;
      }
      case "time": {
        values[field.name] = raw;
        if (raw && !isTime(raw)) fail("Saati 20:00 biçiminde yazın.");
        parsed.columns[field.name] = raw;
        break;
      }
      case "content": {
        values[field.name] = raw;
        const known = (options[field.name] ?? []).some((option) => option.value === raw);
        if (raw && !known) fail("Listeden bir seçim yapın.");
        const [kind, id] = raw.split(":");
        for (const name of CONTENT_KINDS) {
          parsed.columns[CONTENT_COLUMNS[name]] = known && name === (kind as ContentKind) ? Number(id) : null;
        }
        break;
      }
      case "tone": {
        values[field.name] = raw;
        if (!isCalendarTone(raw)) fail("Bir renk seçin.");
        parsed.columns[field.name] = raw;
        break;
      }
      case "relation": {
        const allowed = new Set((options[field.name] ?? []).map((option) => option.value));
        const selected = [
          ...new Set(form.getAll(field.name).map((value) => (typeof value === "string" ? value.trim() : ""))),
        ].filter((value) => allowed.has(value));
        values[field.name] = selected;
        parsed.relations[field.name] = selected.map(Number);
        break;
      }
      case "links": {
        // Satırların hepsi denetlenir ve hataların hepsi birlikte söylenir: hoca üç hatalı satırı tek kayıtta düzeltir.
        const rows: LinkValue[] = [];
        const problems: string[] = [];
        for (let i = 0; i < MAX_LINKS; i++) {
          const link = {
            label: formString(form, `${field.name}_yazi_${i}`),
            url: formString(form, `${field.name}_adres_${i}`),
          };
          if (!link.label && !link.url) continue;
          rows.push(link);
          // Satır numarası, form yeniden çizildiğinde görünen sıradır (boş satırlar atlanır).
          const problem = linkRowProblem(link);
          if (problem === "label") problems.push(`${rows.length}. satırdaki bağlantı yazısı 1-60 karakter olmalı.`);
          else if (problem === "url") problems.push(`${rows.length}. satırdaki adres https:// ile başlamalı.`);
        }
        if (problems.length > 0) fail(problems.join(" "));
        values[field.name] = rows;
        parsed.links = rows;
        break;
      }
      case "richtext": {
        const { html, images } = sanitizeNoteHtml(richTextString(form, field.name));
        // Boş paragraflardan ibaret metin boş sayılır.
        const stored = images.length === 0 && noteHtmlToText(html) === "" ? "" : html;
        values[field.name] = stored;
        const max = field.max ?? NOTE_LIMITS.bodyMax;
        if (field.required && !stored) fail("Bu alan zorunlu.");
        else if (stored.length > max)
          fail(
            `Not çok uzun: ${formatNumber(stored.length)} karakter (en çok ${formatNumber(max)}). Notu iki ayrı nota bölün.`,
          );
        else if (images.length > NOTE_LIMITS.imagesPerNote)
          fail(`Bir notta en çok ${NOTE_LIMITS.imagesPerNote} resim olabilir (şu an ${images.length}).`);
        parsed.columns[field.name] = stored;
        break;
      }
      case "image": {
        const upload = form.get(field.name);
        parsed.image = {
          field,
          file: upload && typeof upload !== "string" && upload.size > 0 ? upload : null,
          remove: form.get(`${field.name}_kaldir`) === "1",
        };
        values[field.name] = "";
        break;
      }
    }
  }
  if (resource.table === "announcements") {
    const starts = parsed.columns.starts_at;
    const ends = parsed.columns.ends_at;
    if (typeof starts === "string" && typeof ends === "string" && ends <= starts)
      errors.ends_at ??= "Bitiş, başlangıçtan sonra olmalı.";
    if (parsed.columns.link_url && !parsed.columns.link_label)
      errors.link_label ??= "Bağlantı için kısa bir yazı girin.";
  }
  if (resource.table === "live_streams") {
    // Başlangıcından 12 saat geçen yayın bitmiş sayılır ve sitede hiç görünmez: yanlış girilmiş bir tarih
    // sessizce kaybolmasın.
    const starts = parsed.columns.starts_at;
    if (parsed.columns.status !== "ended" && typeof starts === "string" && Date.parse(starts) + LIVE_MAX_MS <= nowMs) {
      errors.starts_at ??=
        "Bu saatin üzerinden 12 saatten fazla geçmiş; yayın sitede görünmez. Saati düzeltin ya da durumu “Bitti” yapın.";
    }
  }
  if (resource.table === "notes" && parsed.columns.status === "published" && !parsed.columns.body_html) {
    errors.body_html ??= "Yayındaki notun metni boş olamaz. Metni yapıştırın ya da durumu “Taslak” yapın.";
  }
  if (resource.table === "videos" && parsed.columns.series_position !== null && parsed.columns.series_id === null) {
    errors.series_position ??= "Sıra yalnız bir seri seçildiğinde kullanılır.";
  }
  if (resource.table === "quiz_questions") {
    const column = (name: string) => {
      const value = parsed.columns[name];
      return typeof value === "string" ? value : "";
    };
    const kind = column("kind");
    for (const [name, message] of Object.entries(
      validateQuizQuestion({
        kind,
        options: OPTION_COLUMNS.map(column),
        correct: column("correct"),
        accepted: column("accepted"),
        explanation: column("explanation_md"),
      }),
    )) {
      errors[name] ??= message;
    }
    // Büyük/küçük harf ayrımı yalnız yazarak cevaplanan soruda anlamlıdır.
    if (kind === "choice") parsed.columns.case_sensitive = 0;
  }
  if (resource.table === "question_set_items") {
    // Canlı sorunun kurallarıyla aynı (src/shared/live-question.ts); hata adları formun alanlarına çevrilir.
    const column = (name: string) => {
      const value = parsed.columns[name];
      return typeof value === "string" ? value : "";
    };
    const kind = column("kind");
    const fieldOf: Record<string, string> = {
      tur: "kind",
      soru: "body",
      dogru: "correct",
      ...Object.fromEntries(SET_OPTION_COLUMNS.map((name, index) => [`sik_${index}`, name])),
    };
    const checked = validateQuestion({
      kind,
      body: column("body"),
      options: SET_OPTION_COLUMNS.map(column),
      correct: column("correct"),
    });
    for (const [name, message] of Object.entries(checked.errors)) errors[fieldOf[name] ?? name] ??= message;
    // Açık uçlu soruda şıklar ve doğru şık saklanmaz.
    if (kind === "open") {
      for (const name of SET_OPTION_COLUMNS) parsed.columns[name] = "";
      parsed.columns.correct = null;
    }
  }
  return { parsed, values, errors };
}

// ---------------------------------------------------------------------------------------------------
// Kayıt

export type SaveResult =
  | {
      ok: true;
      id: number;
      row: Record<string, unknown>;
      previousRow: Record<string, unknown> | null;
      warnings: string[];
    }
  | { ok: false; errors: Record<string, string> };

export const CONFLICT_MESSAGE =
  "Bu kayıt, siz düzenlerken başka bir oturumda değiştirildi; değişiklikleriniz kaydedilmedi. Sayfayı yenileyip güncel hâli üzerinde tekrar deneyin.";

/** Görseli, aynı tabloda başka bir kayıt kullanmıyorsa siler (içerik özetli anahtarlar paylaşılabilir). */
async function deleteImageIfUnused(env: Bindings, resource: ResourceDef, column: string, key: string): Promise<void> {
  const used = await env.DB.prepare(`SELECT 1 FROM ${resource.table} WHERE ${column} = ? LIMIT 1`).bind(key).first();
  if (!used) await env.MEDIA.delete(key).catch(() => undefined);
}

export async function saveResource(
  env: Bindings,
  resource: ResourceDef,
  id: number | null,
  parsed: Parsed,
  actor: string,
): Promise<SaveResult> {
  const db = env.DB;
  const previousRow = id === null ? null : await loadRow(db, resource, id);
  if (id !== null && !previousRow)
    return { ok: false, errors: { _: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir." } };
  if (previousRow && parsed.version !== previousRow.updated_at) return { ok: false, errors: { _: CONFLICT_MESSAGE } };

  const columns = { ...parsed.columns };
  const warnings: string[] = [];
  const writtenKeys: string[] = [];
  let replacedKey: string | null = null;
  const imageField = parsed.image?.field;

  if (parsed.image && imageField?.image) {
    const oldKey = (previousRow?.[imageField.name] as string | null | undefined) ?? null;
    if (parsed.image.file) {
      let image: SanitizedImage;
      try {
        image = sanitizeImage(new Uint8Array(await parsed.image.file.arrayBuffer()));
      } catch (error) {
        if (error instanceof ImageError) return { ok: false, errors: { [imageField.name]: error.message } };
        throw error;
      }
      // Rastgele ara klasör: aynı görsel iki kayda yüklense de anahtarlar ayrı olur, biri silinince diğeri bozulmaz.
      const key = await putPublicImage(env.MEDIA, `${imageField.image.prefix}/${toHex(randomBytes(6))}`, image);
      writtenKeys.push(key);
      columns[imageField.name] = key;
      if (imageField.image.widthColumn) columns[imageField.image.widthColumn] = image.width;
      if (imageField.image.heightColumn) columns[imageField.image.heightColumn] = image.height;
      replacedKey = oldKey;
    } else if (parsed.image.remove) {
      columns[imageField.name] = null;
      if (imageField.image.widthColumn) columns[imageField.image.widthColumn] = null;
      if (imageField.image.heightColumn) columns[imageField.image.heightColumn] = null;
      replacedKey = oldKey;
    }
  }

  if (resource.table === "videos") {
    // Kapak yüklenmediyse YouTube'daki kapak indirilir; ağ izin vermezse video kapaksız kaydedilir.
    const hasThumbnail =
      "thumbnail_key" in columns ? Boolean(columns.thumbnail_key) : Boolean(previousRow?.thumbnail_key);
    if (!hasThumbnail && typeof columns.youtube_id === "string") {
      const fetched = await storeThumbnail(env.MEDIA, columns.youtube_id);
      if (fetched) {
        columns.thumbnail_key = fetched;
        writtenKeys.push(fetched);
      } else {
        warnings.push(
          "YouTube kapak görseli indirilemedi; sitede yedek kapak gösterilir. Dilerseniz bir kapak görseli yükleyin.",
        );
      }
    }
  }

  const now = nowIso();
  if (resource.table === "live_streams" && typeof columns.status === "string") {
    // Durum elle değiştirildiğinde de yayının başladığı ve bittiği an tutulur (YouTube bildirdiğinde de yazılır).
    const liveAt = (previousRow?.live_at as string | null | undefined) ?? null;
    const endedAt = (previousRow?.ended_at as string | null | undefined) ?? null;
    columns.live_at = columns.status === "live" ? (liveAt ?? now) : columns.status === "ended" ? liveAt : null;
    columns.ended_at = columns.status === "ended" ? (endedAt ?? now) : null;
  }
  const names = Object.keys(columns);
  const values = names.map((name) => columns[name] ?? null);
  const detail = JSON.stringify({ label: rowLabel(resource, { ...previousRow, ...columns }), type: resource.key });
  const statements: D1PreparedStatement[] = [];
  const unique = resource.uniqueColumn;
  let ownerRef: string;
  let ownerParams: (string | number | null)[];

  if (id === null) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ${resource.table} (${[...names, "created_at", "updated_at"].join(", ")})
           VALUES (${[...names, "created_at", "updated_at"].map(() => "?").join(", ")}) RETURNING id`,
        )
        .bind(...values, now, now),
      // Hemen ardından: last_insert_rowid() bu toplu işlemde az önce eklenen satırı gösterir.
      db
        .prepare(
          "INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) VALUES (?, ?, 'resource.create', ?, CAST(last_insert_rowid() AS TEXT), ?)",
        )
        .bind(now, actor, resource.table, detail),
    );
    ownerRef = `(SELECT id FROM ${resource.table} WHERE ${unique ?? "id"} = ?)`;
    ownerParams = [unique ? (columns[unique] ?? null) : null];
  } else {
    statements.push(
      db
        .prepare(
          `UPDATE ${resource.table} SET ${names.map((name) => `${name} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND updated_at = ?`,
        )
        .bind(...values, now, id, parsed.version),
      db
        .prepare(
          `INSERT INTO audit_log (at, actor, action, entity, entity_id, detail)
           SELECT ?, ?, 'resource.update', ?, CAST(id AS TEXT), ? FROM ${resource.table} WHERE id = ? AND updated_at = ?`,
        )
        .bind(now, actor, resource.table, detail, id, now),
    );
    // Bağlı satırlar yalnız ana satır bu işlemde güncellendiyse yazılır; sürüm çakışmasında hiçbiri yazılmaz
    // (alt sorgu NULL döner: silme hiçbir satıra dokunmaz, ekleme NOT NULL kuralına takılıp işlemi geri alır).
    ownerRef = `(SELECT id FROM ${resource.table} WHERE id = ? AND updated_at = ?)`;
    ownerParams = [id, now];
  }

  const hasDependents = resource.fields.some((field) => field.kind === "relation" || field.kind === "links");
  if (hasDependents && id === null && !unique) throw new Error(`${resource.table} için benzersiz sütun tanımlı değil.`);
  for (const field of resource.fields) {
    if (field.kind === "relation" && field.relation) {
      const rel = field.relation;
      if (id !== null)
        statements.push(
          db.prepare(`DELETE FROM ${rel.table} WHERE ${rel.ownerColumn} = ${ownerRef}`).bind(...ownerParams),
        );
      for (const target of parsed.relations[field.name] ?? []) {
        statements.push(
          db
            .prepare(`INSERT INTO ${rel.table} (${rel.ownerColumn}, ${rel.targetColumn}) VALUES (${ownerRef}, ?)`)
            .bind(...ownerParams, target),
        );
      }
    }
    if (field.kind === "links" && parsed.links) {
      if (id !== null)
        statements.push(db.prepare(`DELETE FROM book_links WHERE book_id = ${ownerRef}`).bind(...ownerParams));
      parsed.links.forEach((link, index) => {
        statements.push(
          db
            .prepare(`INSERT INTO book_links (book_id, label, url, sort_order) VALUES (${ownerRef}, ?, ?, ?)`)
            .bind(...ownerParams, link.label, link.url, index),
        );
      });
    }
  }

  // Ortak metnin kategorisi değiştiyse soruları da birlikte taşınır (yalnız metin bu işlemde gerçekten yazıldıysa).
  if (resource.table === "quiz_passages" && id !== null && previousRow?.category_id !== columns.category_id) {
    statements.push(
      db
        .prepare(
          `UPDATE quiz_questions SET category_id = ?1, updated_at = ?2
            WHERE passage_id = ?3 AND category_id <> ?1
              AND EXISTS (SELECT 1 FROM quiz_passages WHERE id = ?3 AND updated_at = ?2)`,
        )
        .bind(columns.category_id ?? null, now, id),
    );
  }

  // Ders notunun resimleri (services/notes.ts): metindeki resimlerin "silinecek" işareti kaldırılır, metinden çıkan ve
  // hiçbir notta geçmeyen resimler silinir. Güncellemede işaret yalnız not bu işlemde gerçekten yazıldıysa kalkar.
  let discardFrom = statements.length;
  if (resource.table === "notes" && typeof columns.body_html === "string") {
    const noteImages = noteImageStatements(
      db,
      columns.body_html,
      typeof previousRow?.body_html === "string" ? previousRow.body_html : "",
      id === null
        ? undefined
        : { sql: "EXISTS (SELECT 1 FROM notes WHERE id = ? AND updated_at = ?)", params: [id, now] },
    );
    statements.push(...noteImages.forget);
    discardFrom = statements.length;
    statements.push(...noteImages.discard);
  }

  const cleanup = async () => {
    if (!imageField) return;
    for (const key of writtenKeys) await deleteImageIfUnused(env, resource, imageField.name, key);
  };

  let savedId: number;
  let discarded: StoredObject[] = [];
  try {
    const results = await db.batch<{ id: number }>(statements);
    discarded = returnedObjects(results.slice(discardFrom));
    const first = results[0];
    if (id === null) {
      savedId = Number(first?.results[0]?.id);
    } else if ((first?.meta.changes ?? 0) === 0) {
      await cleanup();
      await purge(env, discarded);
      return { ok: false, errors: { _: CONFLICT_MESSAGE } };
    } else {
      savedId = id;
    }
  } catch (error) {
    await cleanup();
    const text = errorText(error);
    const column = /UNIQUE constraint failed: \w+\.(\w+)/.exec(text)?.[1];
    if (column) {
      const known = resource.fields.some((field) => field.name === column);
      return {
        ok: false,
        errors: {
          [known ? column : "_"]:
            `Bu değer başka bir ${resource.singular.toLocaleLowerCase("tr")} kaydında kullanılıyor; farklı bir değer girin.`,
        },
      };
    }
    if (/FOREIGN KEY constraint failed/.test(text)) {
      return {
        ok: false,
        errors: {
          _: "Seçtiğiniz bağlantılı kayıtlardan biri (yayınevi, seri, sınav, konu, kategori, tür, içerik) bu arada silinmiş. Sayfayı yenileyip tekrar deneyin.",
        },
      };
    }
    if (id !== null && /NOT NULL constraint failed: \w+\.(book_id|video_id)/.test(text))
      return { ok: false, errors: { _: CONFLICT_MESSAGE } };
    throw error;
  }

  await purge(env, discarded);
  if (replacedKey && imageField && replacedKey !== columns[imageField.name])
    await deleteImageIfUnused(env, resource, imageField.name, replacedKey);
  const row = (await loadRow(db, resource, savedId)) ?? {};
  return { ok: true, id: savedId, row, previousRow, warnings };
}

export async function deleteResource(
  env: Bindings,
  resource: ResourceDef,
  id: number,
  actor: string,
): Promise<Record<string, unknown> | null> {
  const db = env.DB;
  // Ders notu yalnız okunan sürümüyle silinir; arada değiştiyse yeniden okunur. Böylece silinecek resimler notun son
  // metninden bulunur (yeni eklenen bir resim depoda sahipsiz kalmaz).
  const notes = resource.table === "notes";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const row = await loadRow(db, resource, id);
    if (!row) return null;
    const results = await db.batch([
      notes
        ? db.prepare("DELETE FROM notes WHERE id = ? AND updated_at = ?").bind(id, row.updated_at ?? null)
        : db.prepare(`DELETE FROM ${resource.table} WHERE id = ?`).bind(id),
      // changes(): az önceki DELETE'in sildiği satır sayısı; kayıt bu arada silinmişse işlem kaydı yazılmaz.
      db
        .prepare(
          "INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) SELECT ?, ?, 'resource.delete', ?, ?, ? WHERE changes() > 0",
        )
        .bind(
          nowIso(),
          actor,
          resource.table,
          String(id),
          JSON.stringify({ label: rowLabel(resource, row), type: resource.key }),
        ),
      // Notun resimleri, başka bir notta geçmiyorsa (not silinmediyse metni yerinde durduğu için hiçbiri işaretlenmez).
      ...(notes ? discardUnusedNoteImagesStatements(db, noteImageKeys(String(row.body_html ?? ""))) : []),
    ]);
    if (notes) await purge(env, returnedObjects(results.slice(2)));
    if ((results[0]?.meta.changes ?? 0) === 0) {
      if (notes) continue;
      return null;
    }
    for (const field of resource.fields) {
      const key = row[field.name];
      if (field.kind === "image" && typeof key === "string") await deleteImageIfUnused(env, resource, field.name, key);
    }
    return row;
  }
  return null;
}
