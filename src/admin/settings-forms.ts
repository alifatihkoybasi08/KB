// Sayfa metinleri ve ayarların yönetim panelindeki formları. Değerlerin asıl kuralları
// src/lib/settings.ts'teki şemalardadır; buradaki tanımlar formun nasıl çizileceğini ve okunacağını
// söyler. Okunan değer her zaman şemayla bir kez daha doğrulanır.
import type { Bindings } from "../bindings.ts";
import { isEmail } from "../config.ts";
import { type PreparedAnimation, prepareAnimation } from "../lib/animation.ts";
import { randomBytes, toHex } from "../lib/crypto.ts";
import { nowIso } from "../lib/db.ts";
import { ImageError, type SanitizedImage, sanitizeImage } from "../lib/images.ts";
import { putPublicImage } from "../lib/media.ts";
import { SETTINGS_SCHEMAS, type Settings, type SettingsKey, saveSettingStatement } from "../lib/settings.ts";
import { WEB_MANIFEST_PATH } from "../lib/web-manifest.ts";
import { CALENDAR_LIMITS, CALENDAR_PATH } from "../shared/calendar.ts";
import {
  GUIDANCE_GROUP_ITEMS,
  GUIDANCE_GROUP_ITEMS_LABELS,
  GUIDANCE_ORDER_LABELS,
  GUIDANCE_ORDERS,
  GUIDANCE_PATH,
} from "../shared/guidance.ts";
import { LIMITS } from "../shared/limits.ts";
import { LIVE_PATH } from "../shared/live.ts";
import { NOTES_PATH } from "../shared/notes.ts";
import { QUIZ_PATH } from "../shared/quiz.ts";
import { cleanInput } from "../shared/text.ts";
import { isThemeId } from "../shared/themes.ts";

export type SettingFieldKind =
  | "text"
  | "textarea"
  | "markdown"
  | "int"
  | "bool"
  | "email"
  | "lines"
  | "image"
  | "animation"
  | "theme"
  | "select"
  /** Sabit seçenekler (choices); değer yazıdır. */
  | "choice";

export interface SettingField {
  name: string;
  label: string;
  kind: SettingFieldKind;
  max?: number;
  min?: number;
  required?: boolean;
  hint?: string;
  full?: boolean;
  rows?: number;
  /** "select": seçenekleri getiren sabit sorgu ("SELECT id AS value, name AS label ..."); değer sayıdır. */
  optionsSql?: string;
  /** "select": 0 değerli ilk seçeneğin yazısı (seçim yapılmadığında). */
  emptyOption?: string;
  /** "choice": seçenekler. */
  choices?: SettingOption[];
  /** Bu alandan önce formda yeni bir ara başlık açılır (uzun formlar bölümlere ayrılır). */
  section?: { title: string; hint?: string };
  /**
   * "animation": yüklenen dosyanın ilk karesinin ("hareketi azalt") ve oynama süresinin (ms) yazıldığı alanlar. Formda
   * görünmezler; dosya yüklenince ya da kaldırılınca sunucu doldurur (src/lib/animation.ts).
   */
  stillField?: string;
  playMsField?: string;
}

export interface SettingOption {
  value: string;
  label: string;
}

/** Formdaki seçim alanlarının seçenekleri (alan adı -> seçenekler). */
export type SettingOptions = Record<string, SettingOption[]>;

/** Formun bölümleri: ara başlığı olan alan yeni bölüm açar. Ara başlık yoksa tek, başlıksız bölüm. */
export function settingSections(
  fields: readonly SettingField[],
): { title?: string; hint?: string | undefined; fields: SettingField[] }[] {
  const sections: { title?: string; hint?: string | undefined; fields: SettingField[] }[] = [];
  for (const field of fields) {
    const last = sections.at(-1);
    if (field.section) sections.push({ title: field.section.title, hint: field.section.hint, fields: [field] });
    else if (last) last.fields.push(field);
    else sections.push({ fields: [field] });
  }
  return sections;
}

export interface SettingsForm {
  key: SettingsKey;
  slug: string;
  title: string;
  lead: string;
  fields: SettingField[];
  /** Değişince önbellekten silinecek sayfalar. */
  purge: string[];
  /** Değişince önbellekten silinecek, adresi kayıtlara bağlı sayfaları getiren sabit sorgu ("SELECT ... AS path"). */
  purgeSql?: string;
  /** Sitede ilgili sayfa (önizleme bağlantısı). */
  publicPath?: string;
}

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
  // Ana ekran bilgisi: site adını, açıklamayı ve temanın renklerini taşır.
  WEB_MANIFEST_PATH,
];
export const MARKDOWN_HINT =
  "Biçim için: **kalın**, *italik*, ++altı çizili++, ## ara başlık, satır başında - ile madde, [yazı](adres) ile bağlantı. Boş satır yeni paragraf başlatır.";

/** Sayfa metinleri: /yonetim/sayfalar/<slug>. */
export const PAGE_FORMS: SettingsForm[] = [
  {
    key: "home",
    slug: "ana-sayfa",
    title: "Ana sayfa",
    lead: "Karşılama bölümü, fotoğrafınız ve ana sayfadaki bölümlerin yazıları. Kitaplar ve videolar bölümünün açıklamaları Yayınlar ve Videolar sayfalarının girişinde de görünür.",
    publicPath: "/",
    purge: ["/", "/yayinlar", "/videolar"],
    fields: [
      { name: "heroTitle", label: "Karşılama başlığı", kind: "text", max: 120, required: true, full: true },
      { name: "heroBodyMd", label: "Karşılama yazısı", kind: "markdown", max: 4000, full: true, rows: 8 },
      {
        name: "heroImageKey",
        label: "Fotoğrafınız",
        kind: "image",
        full: true,
        hint: "Dikey ya da kare bir portre en iyi sonucu verir. Yüklenmezse kitap kapakları gösterilir.",
      },
      {
        name: "heroImageAlt",
        label: "Fotoğrafın açıklaması",
        kind: "text",
        max: 200,
        hint: "Görme engelli ziyaretçiler için; örnek: Kadir Başar sınıfta ders anlatırken.",
      },
      { name: "booksTitle", label: "Kitaplar bölümü başlığı", kind: "text", max: 80 },
      {
        name: "booksIntro",
        label: "Kitaplar bölümü açıklaması",
        kind: "textarea",
        max: 400,
        full: true,
        rows: 2,
        hint: "Yayınlar sayfasının girişinde de bu yazı görünür. Sayfada bir sınav seçilince, sınavın kendi açıklaması varsa (Sınavlar bölümü) o görünür.",
      },
      {
        name: "quizBandTitle",
        label: "Kendini Dene şeridi başlığı",
        kind: "text",
        max: 80,
        required: true,
        hint: "Kendini Dene'de görünür bir kategoride yayında soru varken ana sayfadaki vurgulu şeritte görünür; soru yokken görünmez. Ders notları da yayındaysa şerit ikiye bölünür: solda Kendini Dene, sağda Ders notları.",
      },
      { name: "quizBandText", label: "Kendini Dene şeridi yazısı", kind: "textarea", max: 400, full: true, rows: 2 },
      { name: "quizBandButton", label: "Kendini Dene şeridinin düğmesi", kind: "text", max: 30, required: true },
      {
        name: "notesBandTitle",
        label: "Ders notları şeridi başlığı",
        kind: "text",
        max: 80,
        required: true,
        hint: "Görünür bir kategoride yayında ders notu varken vurgulu şeridin sağ yarısında (telefonda altta) görünür; not yokken görünmez.",
      },
      { name: "notesBandText", label: "Ders notları şeridi yazısı", kind: "textarea", max: 400, full: true, rows: 2 },
      { name: "notesBandButton", label: "Ders notları şeridinin düğmesi", kind: "text", max: 30, required: true },
      { name: "videosBandTitle", label: "Videolar bölümü başlığı", kind: "text", max: 80 },
      {
        name: "videosBandText",
        label: "Videolar bölümü yazısı",
        kind: "textarea",
        max: 600,
        full: true,
        rows: 3,
        hint: "Videolar sayfasının girişinde de bu yazı görünür. Sayfada bir konu seçilince, konunun kendi açıklaması varsa (Konular bölümü) o görünür.",
      },
      { name: "questionsTitle", label: "Son sorular bölümü başlığı", kind: "text", max: 80 },
    ],
  },
  {
    key: "about",
    slug: "hakkimda",
    title: "Hakkımda",
    lead: "Biyografiniz ve fotoğrafınız.",
    publicPath: "/hakkimda",
    purge: ["/hakkimda", "/"],
    fields: [
      { name: "title", label: "Sayfa başlığı", kind: "text", max: 120, required: true },
      { name: "bodyMd", label: "Biyografi", kind: "markdown", max: 20_000, full: true, rows: 18 },
      { name: "imageKey", label: "Fotoğraf", kind: "image", full: true },
      { name: "imageAlt", label: "Fotoğrafın açıklaması", kind: "text", max: 200 },
    ],
  },
  {
    key: "ask",
    slug: "soru-sor",
    title: "Soru sor",
    lead: "Soru formunun üstündeki açıklama ve soru gönderildikten sonra gösterilen mesaj.",
    publicPath: "/soru-sor",
    purge: ["/soru-sor"],
    fields: [
      { name: "introMd", label: "Formun üstündeki açıklama", kind: "markdown", max: 4000, full: true, rows: 6 },
      { name: "afterSubmitMd", label: "Gönderimden sonraki mesaj", kind: "markdown", max: 2000, full: true, rows: 4 },
    ],
  },
  {
    key: "qa",
    slug: "soru-cevap",
    title: "Soru-Cevap",
    lead: "Soru kartlarındaki ve soru sayfasındaki etiketler, soru sayfasındaki yorumlar bölümünün ve yorum formunun yazıları. Kartın ilk satırında soranın adı ve sorduğu gün (gün, Ayarlar → Soru alma bölümünden gizlenebilir), ikinci satırında site adı, cevabın yayınlandığı gün ve cevabın türü görünür.",
    publicPath: "/sorular",
    purge: ["/", "/sorular"],
    fields: [
      {
        name: "answeredLabel",
        label: "Yazılı cevabın etiketi",
        kind: "text",
        max: 40,
        required: true,
        hint: "Cevapta ses kaydı ya da video yoksa görünür.",
      },
      {
        name: "audioAnsweredLabel",
        label: "Sesli cevabın etiketi",
        kind: "text",
        max: 40,
        required: true,
        hint: "Cevaba ses kaydı eklendiyse görünür.",
      },
      {
        name: "videoAnsweredLabel",
        label: "Videolu cevabın etiketi",
        kind: "text",
        max: 40,
        required: true,
        hint: "Cevaba video yüklendiyse ya da YouTube videosu seçildiyse görünür.",
      },
      {
        name: "photoLabel",
        label: "Fotoğraflı sorunun etiketi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Öğrencinin gönderdiği fotoğraf yayında gösteriliyorsa kartın ilk satırında görünür.",
      },
      { name: "audioLabel", label: "Soru sayfasında ses kaydının başlığı", kind: "text", max: 40, required: true },
      { name: "videoLabel", label: "Soru sayfasında videonun başlığı", kind: "text", max: 40, required: true },
      {
        name: "commentsTitle",
        label: "Yorumlar bölümünün başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Soru sayfasında cevabın altında; yanında yayındaki yorumların sayısı görünür.",
      },
      {
        name: "commentsIntro",
        label: "Yorumlar bölümünün açıklaması",
        kind: "textarea",
        max: 300,
        full: true,
        rows: 2,
      },
      { name: "commentsEmpty", label: "Henüz yorum yokken görünen yazı", kind: "text", max: 200, required: true },
      { name: "commentButton", label: "Yorum yazma düğmesi", kind: "text", max: 30, required: true },
      {
        name: "replyButton",
        label: "Bir yoruma cevap yazma bağlantısı",
        kind: "text",
        max: 30,
        required: true,
        hint: "Her yorumun altında görünür.",
      },
      {
        name: "commentFormMd",
        label: "Yorum formunun üstündeki açıklama",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "Yorum yazma ve bir yoruma cevap yazma formunda ortaktır; ikisine de uyan bir dil kullanın.",
      },
      {
        name: "commentAfterSubmitMd",
        label: "Yorum gönderildikten sonraki mesaj",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "Yorumda ve cevapta ortaktır; sayfanın başlığı “Yorumun bana ulaştı” ya da “Cevabın bana ulaştı” olur. Altında takip bağlantısı görünür.",
      },
    ],
  },
  {
    key: "contact",
    slug: "iletisim",
    title: "İletişim",
    lead: "İletişim sayfasında formun üstünde görünen açıklama.",
    publicPath: "/iletisim",
    purge: ["/iletisim"],
    fields: [
      {
        name: "introMd",
        label: "Açıklama",
        kind: "markdown",
        max: 4000,
        full: true,
        rows: 6,
        hint: "Ziyaretçilerin görmesini istediğiniz bir e-posta adresi varsa buraya yazabilirsiniz.",
      },
    ],
  },
  {
    key: "kvkk",
    slug: "kvkk",
    title: "KVKK aydınlatma metni",
    lead: "Formların altında bağlantısı verilen aydınlatma metni. Değişiklikleri bir hukukçuya kontrol ettirmeniz önerilir.",
    publicPath: "/kvkk",
    purge: ["/kvkk"],
    fields: [
      { name: "bodyMd", label: "Metin", kind: "markdown", max: 40_000, full: true, rows: 24 },
      {
        name: "updatedOn",
        label: "Son güncelleme tarihi",
        kind: "text",
        max: 40,
        hint: "Sayfada gösterilir; örnek: 7 Aralık 2026",
      },
    ],
  },
  {
    key: "live",
    slug: "canli-yayin",
    title: "Canlı yayın",
    lead: "Ana sayfadaki geri sayım penceresinin ve yayın sayfasının yazıları. Yayınları sol menüdeki Canlı yayınlar bölümünden eklersiniz.",
    publicPath: LIVE_PATH,
    purge: ["/", LIVE_PATH],
    fields: [
      {
        name: "title",
        label: "Yayın sayfasının üst başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Yayın sayfasında yayının adının üstünde, yayın yokken sayfanın başlığı olarak görünür.",
      },
      {
        name: "countdownLabel",
        label: "Geri sayımın başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Ana sayfadaki pencerede ve yayın sayfasında sayacın üstünde görünür.",
      },
      {
        name: "joinLabel",
        label: "Yayın başlayınca çıkan düğme",
        kind: "text",
        max: 40,
        required: true,
        hint: "Sayaç sıfıra inince ana sayfadaki pencerede sayacın yerini alır ve yayın sayfasına götürür.",
      },
      {
        name: "liveLabel",
        label: "Yayın sürerken gösterilen etiket",
        kind: "text",
        max: 40,
        required: true,
        hint: "Yayın sayfasında, yayın saati gelince sayacın yerinde görünür.",
      },
      {
        name: "endedLabel",
        label: "Yayın bitince gösterilen yazı",
        kind: "text",
        max: 80,
        required: true,
        hint: "Yayın sayfasında, yayın bittikten sonra sayacın yerinde görünür. Ana sayfadaki pencere yayın bitince kendiliğinden kalkar.",
      },
      {
        name: "pageLinkLabel",
        label: "Yayın sayfası bağlantısının yazısı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Tarayıcısında JavaScript kapalı olan ziyaretçiler, ana sayfada sayaç yerine yayının tarihini ve bu bağlantıyı görür.",
      },
      {
        name: "introMd",
        label: "Yayın sayfasındaki genel açıklama",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "Her yayında, yayının kendi açıklamasının altında görünür. Boş bırakılabilir.",
      },
      {
        name: "emptyMd",
        label: "Planlanmış yayın yokken gösterilen yazı",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 3,
      },
      { name: "pastLabel", label: "Geçmiş yayınlar bağlantısının yazısı", kind: "text", max: 80, required: true },
      {
        name: "pastSeriesId",
        label: "Geçmiş yayınların kayıtlarının bulunduğu seri",
        kind: "select",
        optionsSql: "SELECT id AS value, name AS label FROM video_series WHERE is_active = 1 ORDER BY sort_order, id",
        emptyOption: "Seri seçilmedi (Videolar sayfası açılır)",
        full: true,
        hint: "Yayın bitince kaydı YouTube'da herkese açık yapıp bu serinin oynatma listesine ekleyin; video her gece kendiliğinden siteye eklenir. Bağlantı, Videolar sayfasında bu serinin bölümünü açar.",
      },
    ],
  },
  {
    key: "chat",
    slug: "canli-sohbet",
    title: "Canlı sohbet",
    lead: "Yayın sayfasındaki sohbetin yazıları ve kuralları. Sohbetin modu (kapalı, yalnız yönetici, onaylı, herkese açık) ve yavaş mod her yayının kaydında ya da Canlı sohbet ekranında seçilir. Yasaklı kelimeler Ayarlar → Yasaklı kelimeler, aynı internet bağlantısından kaç kişinin bağlanabileceği Ayarlar → Canlı sohbet bölümündedir.",
    publicPath: LIVE_PATH,
    purge: [LIVE_PATH],
    fields: [
      { name: "title", label: "Sohbet bölümünün başlığı", kind: "text", max: 40, required: true },
      {
        name: "rulesTitle",
        label: "Kurallar bağlantısının yazısı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Sohbetin altında görünür; basınca kurallar açılır.",
      },
      {
        name: "rulesMd",
        label: "Sohbet kuralları",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 6,
        hint: "Katılmadan önce ve sohbetin altında gösterilir. Boş bırakılırsa kurallar bölümü görünmez.",
      },
      { name: "joinLabel", label: "Katılma düğmesi", kind: "text", max: 40, required: true },
      { name: "nicknameLabel", label: "Takma ad alanının adı", kind: "text", max: 40, required: true },
      {
        name: "joinNoteMd",
        label: "Katılma formunun altındaki not",
        kind: "markdown",
        max: 600,
        full: true,
        rows: 3,
        hint: "Takma adın ve mesajların nasıl kullanıldığını kısaca söyler; KVKK metnine bağlantı verir. Boş bırakılabilir.",
      },
      { name: "placeholder", label: "Mesaj kutusundaki silik yazı", kind: "text", max: 60, required: true },
      { name: "sendLabel", label: "Gönder düğmesi", kind: "text", max: 30, required: true },
      { name: "emptyText", label: "Hiç mesaj yokken gösterilen yazı", kind: "text", max: 120, required: true },
      {
        name: "closedText",
        label: "“Yorum kapalı” modunda gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "adminsText",
        label: "“Sadece yönetici” modunda gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "approvalText",
        label: "“Yönetici onaylı paylaşım” modunda gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "pendingLabel",
        label: "Onay bekleyen mesajın etiketi",
        kind: "text",
        max: 40,
        required: true,
        hint: "Yalnız mesajı yazan görür.",
      },
      {
        name: "rejectedLabel",
        label: "Onaylanmayan mesajın etiketi",
        kind: "text",
        max: 60,
        required: true,
        hint: "Reddettiğiniz mesajın yazarı, mesajının yanında bunu görür.",
      },
      {
        name: "blockedText",
        label: "Engellenen izleyicinin gördüğü yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "endedText",
        label: "Yayın bitince sohbetin yerinde görünen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "adminName",
        label: "Yönetici mesajlarında görünen ad",
        kind: "text",
        max: 24,
        required: true,
        hint: "Panelden sohbete yazdığınız mesajlar bu adla ve rozetle görünür. İzleyiciler bu adı (ve “hoca”, “yönetici”, “admin” içeren adları) takma ad olarak alamaz.",
      },
      { name: "adminBadge", label: "Yönetici rozetinin yazısı", kind: "text", max: 20, required: true },
    ],
  },
  {
    key: "liveQuestion",
    slug: "canli-soru",
    title: "Canlı soru",
    lead: "Yayın sırasında izleyicilere sorduğunuz soruların ayarları ve yayın sayfasındaki yazıları. Soruları yayının kaydında hazırlar, yayınlar ve kapatırsınız (Canlı yayınlar → yayın → Canlı sorular); yayın sırasında Canlı sohbet ekranından da yayınlayıp kapatabilirsiniz.",
    publicPath: LIVE_PATH,
    purge: [LIVE_PATH],
    fields: [
      {
        name: "choicesInChat",
        label: "Şıklı sorularda tek tek cevaplar sohbette de görünsün",
        kind: "bool",
        hint: "Kapalıyken (önerilen) şıklı cevaplar yalnız sayılır, sohbette görünmez. Açıkken sohbete katılmış izleyicinin cevabı (ör. “B) …”) sohbetin moduna göre sohbete ya da onay kuyruğuna düşer. Çok izleyicili yayında sohbet cevaplarla dolar.",
      },
      {
        name: "revealCorrect",
        label: "Soru kapanınca doğru şıkkı göster",
        kind: "bool",
        hint: "Doğru şıkkı belirttiğiniz sorularda, soruyu kapattığınızda izleyiciler doğru şıkkı işaretli görür. Soru açıkken doğru şık hiçbir zaman gösterilmez.",
      },
      { name: "title", label: "Soru bölümünün başlığı", kind: "text", max: 40, required: true },
      {
        name: "answeredText",
        label: "Cevap alınınca gösterilen yazı",
        kind: "text",
        max: 120,
        required: true,
      },
      { name: "closedText", label: "Soru kapanınca gösterilen yazı", kind: "text", max: 120, required: true },
      {
        name: "correctLabel",
        label: "Doğru şıkkın etiketi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Soru kapanınca doğru şıkkın yanında görünür.",
      },
      {
        name: "mineLabel",
        label: "İzleyicinin seçtiği şıkkın etiketi",
        kind: "text",
        max: 30,
        required: true,
      },
      {
        name: "totalLabel",
        label: "Cevap sayısının yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Sorunun altında, durum yazısının yanında sayıyla birlikte görünür; örnek: “Toplam cevap: 128”.",
      },
      {
        name: "timerLabel",
        label: "Geri sayımın yazısı",
        kind: "text",
        max: 30,
        required: true,
        hint: "Süreli soru setinde soru açıkken kartın başlığının yanında, sorunun kapanmasına kalan süreyle görünür; örnek: “Kalan süre 0:42”.",
      },
      {
        name: "placeholder",
        label: "Açık uçlu soruda cevap kutusundaki silik yazı",
        kind: "text",
        max: 60,
        required: true,
      },
      { name: "sendLabel", label: "Açık uçlu soruda gönder düğmesi", kind: "text", max: 30, required: true },
      {
        name: "joinText",
        label: "Açık uçlu soruda, sohbete katılmamış izleyicinin gördüğü yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "Sohbet herkese açık ya da onaylıyken açık uçlu cevap sohbette takma adla göründüğü için önce sohbete katılmak gerekir. Katılma formu soru kartının hemen altındadır.",
      },
      {
        name: "privateText",
        label: "Cevapları yalnız yöneticinin gördüğü durumda gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "Sohbet “Sadece yönetici” ya da “Yorum kapalı” modundayken açık uçlu cevaplar sohbete düşmez, yalnız Canlı sohbet ekranında size görünür.",
      },
      {
        name: "chatLabel",
        label: "Sohbette, soruya verilen cevabın etiketi",
        kind: "text",
        max: 30,
        required: true,
      },
      { name: "hideLabel", label: "Soruyu küçültme düğmesi", kind: "text", max: 20, required: true },
      { name: "showLabel", label: "Soruyu açma düğmesi", kind: "text", max: 20, required: true },
    ],
  },
  {
    key: "quiz",
    slug: "kendini-dene",
    title: "Kendini Dene",
    lead: "Kendini Dene sayfalarındaki yazılar. Soruları ve kategorileri Kendini Dene → Sorular ve Kategoriler bölümünde eklersiniz; kategorinin türü (alıştırma ya da deneme sınavı), doğru cevabın ve istatistiğin gösterilip gösterilmeyeceği kategori başına ayarlanır. Yalnız deneme sınavında görünen yazılar formun sonundadır.",
    publicPath: QUIZ_PATH,
    purge: [QUIZ_PATH],
    purgeSql: `SELECT '${QUIZ_PATH}/' || slug AS path FROM quiz_categories`,
    fields: [
      { name: "title", label: "Sayfanın başlığı", kind: "text", max: 60, required: true },
      {
        name: "introMd",
        label: "Giriş yazısı",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "Kategorilerin listelendiği sayfada başlığın altında görünür.",
      },
      {
        name: "emptyText",
        label: "Soru yokken gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "questionCountLabel",
        label: "Kategori kartında soru sayısının yazısı",
        kind: "text",
        max: 30,
        required: true,
        hint: "Sayıdan sonra gelir; örnek: “12 soru”.",
      },
      { name: "startLabel", label: "Başla düğmesi", kind: "text", max: 30, required: true },
      {
        name: "continueLabel",
        label: "Devam et düğmesi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Ziyaretçi kategoriyi yarıda bıraktıysa kategori kartında Başla yerine görünür.",
      },
      {
        name: "questionLabel",
        label: "Soru numarasının yazısı",
        kind: "text",
        max: 20,
        required: true,
        hint: "Örnek: “Soru 3 / 12”.",
      },
      {
        name: "passageLabel",
        label: "Ortak metnin başlığı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Birkaç sorunun paylaştığı metin varsa sorunun üstünde görünür.",
      },
      { name: "answerLabel", label: "Cevapla düğmesi", kind: "text", max: 30, required: true },
      {
        name: "textPlaceholder",
        label: "Yazarak cevaplanan soruda cevap kutusundaki silik yazı",
        kind: "text",
        max: 60,
        required: true,
      },
      { name: "nextLabel", label: "Sonraki soru düğmesi", kind: "text", max: 30, required: true },
      { name: "previousLabel", label: "Önceki soru düğmesi", kind: "text", max: 30, required: true },
      {
        name: "finishLabel",
        label: "Son sorudan sonra sonuç düğmesi",
        kind: "text",
        max: 30,
        required: true,
      },
      { name: "correctText", label: "Doğru cevapta gösterilen yazı", kind: "text", max: 80, required: true },
      { name: "wrongText", label: "Yanlış cevapta gösterilen yazı", kind: "text", max: 80, required: true },
      {
        name: "receivedText",
        label: "Sonuç gösterilmeyen kategoride cevaptan sonra gösterilen yazı",
        kind: "text",
        max: 120,
        required: true,
      },
      {
        name: "selfCheckText",
        label: "Kabul edilen cevabı girilmemiş açık uçlu soruda cevaptan sonra gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "Bu sorularda cevap otomatik denetlenmez; ziyaretçi açıklamaya bakıp kendini değerlendirir.",
      },
      {
        name: "correctLabel",
        label: "Doğru şıkkın etiketi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Cevaptan sonra doğru şıkkın yanında görünür.",
      },
      {
        name: "mineLabel",
        label: "Ziyaretçinin seçtiği şıkkın etiketi",
        kind: "text",
        max: 30,
        required: true,
      },
      {
        name: "totalLabel",
        label: "Cevap sayısının yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Sayıyla birlikte görünür; örnek: “Toplam cevap: 128”.",
      },
      {
        name: "correctRateLabel",
        label: "Doğru cevap oranının yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Kabul edilen cevabı girilmiş açık uçlu soruda toplam cevabın yanında görünür; örnek: “Doğru cevap oranı: %62”.",
      },
      { name: "explanationTitle", label: "Açıklamanın başlığı", kind: "text", max: 40, required: true },
      {
        name: "repeatText",
        label: "Soruyu ikinci kez cevaplayana gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "İstatistiğe bir cihazın bir soruya verdiği ilk cevap sayılır.",
      },
      { name: "summaryTitle", label: "Sonuç bölümünün başlığı", kind: "text", max: 60, required: true },
      { name: "correctCountLabel", label: "Sonuçta doğru sayısının etiketi", kind: "text", max: 20, required: true },
      { name: "wrongCountLabel", label: "Sonuçta yanlış sayısının etiketi", kind: "text", max: 20, required: true },
      { name: "blankCountLabel", label: "Sonuçta boş sayısının etiketi", kind: "text", max: 20, required: true },
      {
        name: "ungradedCountLabel",
        label: "Sonuçta değerlendirilmeyen soruların etiketi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Kabul edilen cevabı girilmemiş açık uçlu soru cevaplandıysa görünür: bu sorularda ziyaretçi cevabını açıklamayla kendisi karşılaştırır.",
      },
      {
        name: "successLabel",
        label: "Alıştırmanın sonunda başarı yüzdesinin yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Doğru cevapların bütün sorulara oranıdır; örnek: “Senin başarın %70”.",
      },
      {
        name: "averageLabel",
        label: "Alıştırmanın sonunda herkesin ortalamasının yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Kategoride “Cevaptan sonra her şıkkı kaç kişinin seçtiğini göster” işaretliyse görünür.",
      },
      {
        name: "averageNote",
        label: "Ortalamanın altındaki not",
        kind: "text",
        max: 200,
        full: true,
        hint: "Boş bırakılabilir.",
      },
      {
        name: "mistakesTitle",
        label: "Alıştırmanın sonunda yanlışların doğrularının başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Kategoride “Doğru cevabı ve açıklamayı göster” seçiliyse ve yanlış cevap varsa görünür.",
      },
      {
        name: "answeredLabel",
        label: "Doğru cevap gösterilmeyen kategoride sonucun yazısı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Örnek: “12 / 12 cevaplanan soru”.",
      },
      {
        name: "unansweredLabel",
        label: "Sonuçta cevaplanmayan sorunun yazısı",
        kind: "text",
        max: 40,
        required: true,
        hint: "Sonuçtaki soru numaralarında ekran okuyucuya söylenir (görmeyen ziyaretçiler için). Deneme sınavında boş bırakılan sorunun sonucunda da görünür.",
      },
      { name: "restartLabel", label: "Baştan çöz düğmesi", kind: "text", max: 30, required: true },
      { name: "allLabel", label: "Kategorilere dönüş bağlantısı", kind: "text", max: 40, required: true },
      // Deneme sınavı
      {
        name: "examStartLabel",
        label: "Deneme sınavında Sınava başla düğmesi",
        kind: "text",
        max: 30,
        required: true,
      },
      {
        name: "minutesLabel",
        label: "Deneme sınavında sürenin birimi",
        kind: "text",
        max: 20,
        required: true,
        hint: "Sayıdan sonra gelir; örnek: “15 dakika”.",
      },
      {
        name: "examIntroText",
        label: "Deneme sınavının giriş yazısı",
        kind: "textarea",
        max: 300,
        full: true,
        rows: 2,
        hint: "Sınava başlamadan önce soru sayısının ve sürenin altında görünür. Boş bırakılabilir.",
      },
      {
        name: "resultsOnFinishText",
        label: "Deneme sınavında sonucun sınav bitince görüneceğini anlatan yazı",
        kind: "text",
        max: 120,
        full: true,
        hint: "Giriş yazısının sonuna eklenir. Kategoride “Sonuçların açılacağı zaman” girilmişse bunun yerine o zaman yazar. Boş bırakılabilir.",
      },
      {
        name: "penaltyText",
        label: "Deneme sınavında yanlış cevap kuralının yazısı",
        kind: "text",
        max: 120,
        required: true,
        full: true,
        hint: "Kategoride “4 yanlış 1 doğruyu götürür” işaretliyse sınava başlamadan önce görünür.",
      },
      {
        name: "timerLabel",
        label: "Kalan sürenin yazısı",
        kind: "text",
        max: 30,
        required: true,
        hint: "Süreli deneme sınavında sorunun üstünde, sürenin yanında görünür.",
      },
      { name: "finishExamLabel", label: "Sınavı bitir düğmesi", kind: "text", max: 30, required: true },
      {
        name: "clearLabel",
        label: "Cevabı sil düğmesi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Deneme sınavında cevaplanan sorunun altında görünür: ziyaretçi seçtiği şıkkı kaldırıp soruyu boş bırakabilir.",
      },
      {
        name: "backLabel",
        label: "Sınava dön düğmesi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Sınavı bitirirken açılan pencerede, sınava geri dönmek için.",
      },
      {
        name: "confirmTitle",
        label: "Sınavı bitirirken sorulan soru",
        kind: "text",
        max: 80,
        required: true,
        full: true,
        hint: "Sınavı bitir düğmesine basınca açılan pencerenin başlığı.",
      },
      { name: "confirmText", label: "Sınavı bitirirken gösterilen uyarı", kind: "text", max: 200, full: true },
      {
        name: "blankWarningLabel",
        label: "Boş bırakılan soru sayısının yazısı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Boş soru varsa pencerede sayıdan önce gelir; örnek: “Boş bıraktığın soru: 3”.",
      },
      { name: "timeUpText", label: "Süre dolunca gösterilen yazı", kind: "text", max: 120, required: true, full: true },
      {
        name: "answeredStateText",
        label: "Cevaplanan sorunun numarasındaki yazı",
        kind: "text",
        max: 30,
        required: true,
        hint: "Sınav sırasında soru numaralarında ekran okuyucuya söylenir; görmeyen ziyaretçiler için.",
      },
      {
        name: "reviewTitle",
        label: "Sonuçta soruların bölümünün başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Sınav bitince sorular sonuçlarıyla birlikte bu başlığın altında listelenir.",
      },
      {
        name: "netLabel",
        label: "Sonuçta netin etiketi",
        kind: "text",
        max: 20,
        required: true,
        hint: "Yalnız “4 yanlış 1 doğruyu götürür” işaretli kategoride görünür.",
      },
      // Deneme sınavında sonucun zamanı (Kendini Dene → Kategoriler → Sonuçların açılacağı zaman)
      {
        name: "resultsAtLabel",
        label: "Sonuçların açılacağı zamanın etiketi",
        kind: "text",
        max: 60,
        required: true,
        full: true,
        hint: "Kategoride “Sonuçların açılacağı zaman” girilmişse sınavın girişinde ve sınav bitince zamanın önünde görünür; örnek: “Sonuçların açıklanacağı zaman: 14 Aralık 2026 Pazartesi, 20:00”.",
      },
      {
        name: "pendingTitle",
        label: "Sonuç açılmadan sınavı bitirene gösterilen başlık",
        kind: "text",
        max: 60,
        required: true,
        full: true,
      },
      {
        name: "pendingText",
        label: "Sonuç açılmadan sınavı bitirene gösterilen yazı",
        kind: "text",
        max: 300,
        full: true,
        hint: "Başlığın altında, sonucun açılacağı zamandan önce görünür.",
      },
      {
        name: "reopenText",
        label: "Sayfayı yeniden açınca sonucun görüneceğini anlatan yazı",
        kind: "text",
        max: 200,
        full: true,
        hint: "Sonucun açılacağı zamanın altında görünür.",
      },
      { name: "resultLinkLabel", label: "Sonuç bağlantısının başlığı", kind: "text", max: 40, required: true },
      {
        name: "resultLinkNote",
        label: "Sonuç bağlantısının altındaki not",
        kind: "text",
        max: 300,
        full: true,
        hint: "Bağlantı sınav sayfasının adresidir; ziyaretçinin cevapları adresin # işaretinden sonraki bölümündedir.",
      },
      {
        name: "showResultLabel",
        label: "Sonucu göster düğmesi",
        kind: "text",
        max: 30,
        required: true,
        hint: "Yalnız tarayıcısında betik çalışmayan ziyaretçiye, sonuç açılmadan sınavı bitirince görünür.",
      },
    ],
  },
  {
    key: "guidance",
    slug: "rehberlik",
    title: "Rehberlik",
    lead: "Deneme sınavından sonra öğrenciye hangi konularda eksiği olduğunu ve ne çalışacağını gösteren analizin kuralları ve yazıları. Gizli kategorileri ve önerileri menüdeki Rehberlik bölümünde yönetirsiniz.",
    publicPath: GUIDANCE_PATH,
    purge: [QUIZ_PATH, GUIDANCE_PATH],
    purgeSql: `SELECT '${QUIZ_PATH}/' || slug AS path FROM quiz_categories WHERE mode = 'exam'`,
    fields: [
      {
        name: "enabled",
        label: "Rehberlik analizi açık",
        kind: "bool",
        section: { title: "Analizin kuralları" },
        hint: "İşareti kaldırırsanız hiçbir denemenin sonunda analiz çıkmaz, toplam analiz sayfası kapanır ve deneme soruları gizli kategorisiz de yayınlanabilir. Tek bir denemede kapatmak için Kendini Dene → Kategoriler bölümünde o denemeyi açın.",
      },
      {
        name: "focusCount",
        label: "Kaç konu öne çıksın",
        kind: "int",
        min: 1,
        max: 10,
        hint: "En çok zorlanılan bu kadar konu, önerileriyle birlikte en üstte görünür. Eksiği olan öteki konular altında listelenir.",
      },
      {
        name: "focusMin",
        label: "Öne çıkmak için en az eksik soru",
        kind: "int",
        min: 1,
        max: 20,
        hint: "1 ise tek yanlış da öne çıkabilir. 2 yaparsanız tek yanlışlı konular yalnız alttaki listede görünür.",
      },
      {
        name: "order",
        label: "Konuların sırası",
        kind: "choice",
        choices: GUIDANCE_ORDERS.map((order) => ({ value: order, label: GUIDANCE_ORDER_LABELS[order] })),
        hint: "Dengeli sırada 4 sorudan 3'ünü kaçırdığı konu, 50 sorudan 5'ini kaçırdığı konudan önce gelir.",
      },
      {
        name: "itemsPerTopic",
        label: "Bir konuda en çok kaç öneri görünsün",
        kind: "int",
        min: 1,
        max: 20,
        hint: "Fazlası panelde durur, öğrenciye gösterilmez.",
      },
      {
        name: "groupItems",
        label: "Ana konunun notu ve önerileri",
        kind: "choice",
        choices: GUIDANCE_GROUP_ITEMS.map((rule) => ({ value: rule, label: GUIDANCE_GROUP_ITEMS_LABELS[rule] })),
        hint: "Ana konuya (ör. Paragraf) eklediğiniz not ve öneriler ne zaman kullanılsın.",
      },
      {
        name: "countBlank",
        label: "Boş bırakılan soruları da eksik say",
        kind: "bool",
        hint: "İşareti kaldırırsanız yalnız yanlışlar eksik sayılır; boşların sayısı yine yazar.",
      },
      {
        name: "showQuestions",
        label: "Konunun altında, eksik yapılan soruların numaralarını göster",
        kind: "bool",
        hint: "Öğrenci numaraya basınca o sorunun çözümüne gider.",
      },
      { name: "showGroups", label: "Ana konuların özetini göster", kind: "bool" },
      { name: "showStrong", label: "Eksiği olmayan konuları da göster", kind: "bool" },
      {
        name: "checklist",
        label: "Önerilerin yanında “Tamamladım” işareti olsun",
        kind: "bool",
        hint: "İşaret öğrencinin kendi tarayıcısında durur, siteye gönderilmez.",
      },
      {
        name: "totalEnabled",
        label: "Bütün denemelerin toplam analizi sayfası açık",
        kind: "bool",
        hint: "Öğrenci çözdüğü bütün denemelerin toplamını Kendini Dene sayfasındaki kutudan görür. Sayılar öğrencinin kendi tarayıcısında birikir, sitede saklanmaz.",
      },
      {
        name: "examNoteText",
        label: "Sınavın girişindeki cümle",
        kind: "text",
        max: 200,
        full: true,
        section: {
          title: "Sınavın sonundaki analizin yazıları",
          hint: "Toplam analiz sayfasında da aynı yazılar kullanılır.",
        },
        hint: "Sınava başlamadan önce, sonunda analiz çıkacağını söyler. Boş bırakılırsa görünmez.",
      },
      { name: "title", label: "Analizin başlığı", kind: "text", max: 60, required: true },
      {
        name: "weakestLabel",
        label: "En çok zorlanılan ana konunun yazısı",
        kind: "text",
        max: 80,
        required: true,
        hint: "Örnek: “En çok zorlandığın ana konu: Paragraf”.",
      },
      { name: "introText", label: "Başlığın altındaki yazı", kind: "text", max: 300, full: true },
      {
        name: "perfectText",
        label: "Hiç eksiği olmayana gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      {
        name: "noItemsText",
        label: "Notu ve önerisi olmayan konuda gösterilen yazı",
        kind: "text",
        max: 300,
        full: true,
        hint: "Öne çıkan konunun (ve ana konusunun) notu da önerisi de yoksa görünür. Boş bırakılabilir.",
      },
      {
        name: "sameItemsText",
        label: "Önerileri yukarıda yazılan konunun yazısı",
        kind: "text",
        max: 160,
        required: true,
        full: true,
        hint: "Aynı ana konudan iki konu öne çıkarsa ana konunun önerileri yalnız ilkinde yazar; ikincisinde bu cümle görünür.",
      },
      { name: "restTitle", label: "Öteki konuların başlığı", kind: "text", max: 60, required: true },
      { name: "groupsTitle", label: "Ana konu özetinin başlığı", kind: "text", max: 60, required: true },
      { name: "strongTitle", label: "Eksiği olmayan konuların başlığı", kind: "text", max: 60, required: true },
      { name: "questionsLabel", label: "Soru numaralarının yazısı", kind: "text", max: 30, required: true },
      {
        name: "inQuestionsLabel",
        label: "Soru sayısının yazısı",
        kind: "text",
        max: 20,
        required: true,
        hint: "Örnek: “4 soruda 2 yanlış, 1 boş”.",
      },
      { name: "correctLabel", label: "Doğru sayısının yazısı", kind: "text", max: 20, required: true },
      { name: "wrongLabel", label: "Yanlış sayısının yazısı", kind: "text", max: 20, required: true },
      { name: "blankLabel", label: "Boş sayısının yazısı", kind: "text", max: 20, required: true },
      { name: "doneLabel", label: "“Tamamladım” işaretinin yazısı", kind: "text", max: 30, required: true },
      {
        name: "noteKindLabel",
        label: "Ders notu",
        kind: "text",
        max: 30,
        required: true,
        section: { title: "Önerilerin türleri", hint: "Önerinin başlığından önce yazan etiketler." },
      },
      { name: "videoKindLabel", label: "Video", kind: "text", max: 30, required: true },
      { name: "quizKindLabel", label: "Kendini Dene alıştırması", kind: "text", max: 30, required: true },
      { name: "examKindLabel", label: "Deneme sınavı", kind: "text", max: 30, required: true },
      { name: "bookKindLabel", label: "Kitap", kind: "text", max: 30, required: true },
      { name: "linkKindLabel", label: "Bağlantı", kind: "text", max: 30, required: true },
      {
        name: "totalTitle",
        label: "Sayfanın başlığı",
        kind: "text",
        max: 60,
        required: true,
        section: { title: "Toplam analiz sayfası", hint: "Öğrencinin çözdüğü bütün denemelerin toplamı." },
        hint: "Kendini Dene sayfasındaki kutunun başlığı da budur.",
      },
      {
        name: "totalLinkLabel",
        label: "Sayfaya götüren bağlantı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Kendini Dene sayfasındaki kutuda ve sınavın analizinin sonunda görünür.",
      },
      { name: "bandText", label: "Kendini Dene sayfasındaki kutunun yazısı", kind: "text", max: 200, full: true },
      { name: "totalIntroMd", label: "Giriş yazısı", kind: "markdown", max: 2000, full: true, rows: 3 },
      { name: "focusTitle", label: "Öne çıkan konuların başlığı", kind: "text", max: 60, required: true },
      { name: "examsTitle", label: "Hesaba katılan denemelerin başlığı", kind: "text", max: 60, required: true },
      {
        name: "emptyText",
        label: "Henüz deneme çözmeyene gösterilen yazı",
        kind: "text",
        max: 300,
        required: true,
        full: true,
      },
      { name: "emptyButton", label: "Denemelere götüren düğme", kind: "text", max: 40, required: true },
      { name: "clearLabel", label: "Bilgileri silme düğmesi", kind: "text", max: 40, required: true },
      {
        name: "privacyText",
        label: "Bilgilerin nerede durduğunu anlatan yazı",
        kind: "text",
        max: 300,
        required: true,
        full: true,
      },
      {
        name: "clearConfirmText",
        label: "Silmeden önceki soru",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
      { name: "cancelLabel", label: "Silmekten vazgeçme düğmesi", kind: "text", max: 30, required: true },
      { name: "loadingText", label: "Analiz hazırlanırken gösterilen yazı", kind: "text", max: 100, required: true },
      { name: "retryLabel", label: "Yeniden deneme düğmesi", kind: "text", max: 30, required: true },
      {
        name: "errorText",
        label: "Analiz hazırlanamazsa gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
      },
    ],
  },
  {
    key: "notes",
    slug: "ders-notlari",
    title: "Ders notları",
    lead: "Ders notları sayfalarındaki yazılar. Notları ve kategorileri Ders notları → Notlar ve Kategoriler bölümünde eklersiniz.",
    publicPath: NOTES_PATH,
    // Site haritası "Google'da görünsün" ayarına bağlıdır.
    purge: [NOTES_PATH, "/sitemap.xml"],
    purgeSql: `SELECT '${NOTES_PATH}/' || slug AS path FROM notes WHERE status = 'published' ORDER BY updated_at DESC`,
    fields: [
      { name: "title", label: "Sayfanın başlığı", kind: "text", max: 60, required: true },
      {
        name: "introMd",
        label: "Giriş yazısı",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "İçindekiler sayfasında başlığın altında, defterin üstünde görünür. Boş bırakılabilir.",
      },
      {
        name: "contentsTitle",
        label: "İçindekiler başlığı",
        kind: "text",
        max: 60,
        required: true,
        hint: "Defterin ilk sayfasındaki başlık. İçindekiler'e dönüş düğmesinde de görünür.",
      },
      {
        name: "contentsSummaries",
        label: "İçindekiler'de notların kısa açıklaması görünsün",
        kind: "bool",
        hint: "Kapalıyken İçindekiler kısa kalır: ana konular, notların adları ve sayfa numaraları görünür.",
      },
      { name: "emptyText", label: "Not yokken gösterilen yazı", kind: "text", max: 200, required: true, full: true },
      { name: "previousLabel", label: "Önceki sayfa düğmesi", kind: "text", max: 30, required: true },
      { name: "nextLabel", label: "Sonraki sayfa düğmesi", kind: "text", max: 30, required: true },
      {
        name: "pageLabel",
        label: "Sayfa numarasının yazısı",
        kind: "text",
        max: 20,
        required: true,
        hint: "Defterin altında sayılarla birlikte görünür; örnek: “Sayfa 3 / 8”.",
      },
      {
        name: "plainLabel",
        label: "Düz yazıya geçiş düğmesi",
        kind: "text",
        max: 30,
        required: true,
        hint: "El yazısını okumakta zorlanan ziyaretçi notları düz yazıyla okuyabilir; seçimi tarayıcısında saklanır.",
      },
      { name: "handLabel", label: "El yazısına dönüş düğmesi", kind: "text", max: 30, required: true },
      {
        name: "printText",
        label: "Yazdırılmak istendiğinde gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "Notlar yazdırılamaz: yazdırılan kâğıtta yalnız bu yazı çıkar.",
      },
      {
        name: "indexable",
        label: "Google'da görünsün",
        kind: "bool",
        hint: "Kapalıyken ders notu sayfaları arama motorlarında çıkmaz ve site haritasında yer almaz; sitede yine okunur.",
      },
    ],
  },
  {
    key: "calendar",
    slug: "takvim",
    title: "Takvim",
    lead: "Takvim sayfasının ve ana sayfadaki bölümünün yazıları. Kayıtları Takvim bölümünde eklersiniz.",
    publicPath: CALENDAR_PATH,
    // Takvimin adı alt bilgideki bağlantıda da yazar.
    purge: ALL_PAGES,
    purgeSql: `SELECT DISTINCT '${CALENDAR_PATH}/' || substr(day, 1, 7) AS path FROM calendar_entries ORDER BY path DESC`,
    fields: [
      {
        name: "title",
        label: "Sayfanın başlığı",
        kind: "text",
        max: 60,
        required: true,
        full: true,
        hint: "Alt bilgideki bağlantının yazısı da budur. Bağlantı, bugün ya da sonrası için kayıt varken görünür.",
      },
      {
        name: "introMd",
        label: "Giriş yazısı",
        kind: "markdown",
        max: 2000,
        full: true,
        rows: 4,
        hint: "Sayfanın başlığının altında görünür. Boş bırakılabilir.",
      },
      {
        name: "emptyText",
        label: "Boş ayda ve yılda gösterilen yazı",
        kind: "text",
        max: 200,
        required: true,
        full: true,
        hint: "Altında, varsa sıradaki kaydın bağlantısı da görünür.",
      },
      {
        name: "showOnHome",
        label: "Ana sayfada göster",
        kind: "bool",
        section: { title: "Ana sayfadaki bölüm" },
        hint: "Solda ayın küçük takvimi, sağda sıradaki kayıtlar görünür. Bugün ya da sonrası için kayıt yoksa bölüm kendiliğinden gizlenir.",
      },
      { name: "homeTitle", label: "Bölümün başlığı", kind: "text", max: 60, required: true },
      {
        name: "homeCount",
        label: "Listelenen kayıt sayısı",
        kind: "int",
        min: CALENDAR_LIMITS.homeItemsMin,
        max: CALENDAR_LIMITS.homeItemsMax,
      },
      { name: "homeText", label: "Başlığın altındaki yazı", kind: "text", max: 300, full: true },
    ],
  },
  {
    key: "site",
    slug: "genel",
    title: "Genel bilgiler",
    lead: "Sitenin adı, arama motorlarında görünen açıklaması ve alt bilgi notu.",
    publicPath: "/",
    purge: ALL_PAGES,
    fields: [
      { name: "name", label: "Site adı", kind: "text", max: 80, required: true },
      {
        name: "tagline",
        label: "Kısa tanıtım",
        kind: "text",
        max: 40,
        hint: "Ana sayfanın sekme başlığında ve ana sayfadaki yuvarlak etikette görünür; logo imza yerine yazıyla gösteriliyorsa (Ayarlar → Görünüm) logonun üstündeki kavisli yazıda da. Kısa tutun. Örnek: Türkçe · ALES · DGS",
      },
      {
        name: "description",
        label: "Arama motoru açıklaması",
        kind: "textarea",
        max: 300,
        full: true,
        rows: 3,
        hint: "Google sonuçlarında sitenin altında görünen 1-2 cümle.",
      },
      { name: "footerNote", label: "Alt bilgi notu", kind: "textarea", max: 300, full: true, rows: 2 },
    ],
  },
];

/** Ayarlar: /yonetim/ayarlar sayfasında ayrı ayrı formlar. */
export const SETTING_FORMS: SettingsForm[] = [
  {
    key: "appearance",
    slug: "gorunum",
    title: "Görünüm",
    lead: "Sitenin renk teması, üst bölümdeki logo, logonun solundaki animasyon ve paylaşım görseli. Kaydettiğinizde bütün sayfalara uygulanır; yönetim paneli kendi renklerini korur.",
    purge: ALL_PAGES,
    fields: [
      {
        name: "theme",
        label: "Renk teması",
        kind: "theme",
        full: true,
        hint: "“Önizle” siteyi o renklerle yeni sekmede açar; ziyaretçiler siz kaydedene kadar şu anki temayı görür.",
      },
      {
        name: "signatureLogo",
        label: "Logo olarak imzamı göster (işaret kaldırılırsa site adı yazıyla görünür)",
        kind: "bool",
      },
      { name: "mascot", label: "Logonun solunda animasyonu göster", kind: "bool" },
      {
        name: "mascotKey",
        label: "Logonun solundaki animasyon",
        kind: "animation",
        full: true,
        stillField: "mascotStillKey",
        playMsField: "mascotPlayMs",
        hint: "Saydam arka planlı, hareketli WebP ya da PNG (APNG); kare biçimli olması en iyisi. En çok 400 KB, bir turu en çok 5 saniye. Sayfa açılınca iki tur oynayıp son karede durur (bir turu 2,5 saniyeden uzunsa bir tur); üstüne gelince ya da dokununca yeniden oynar.",
      },
      {
        name: "shareImageKey",
        label: "Paylaşım görseli",
        kind: "image",
        full: true,
        hint: "Sitenin bağlantısı WhatsApp, Instagram ya da X'te paylaşılınca görünür. Yatay bir görsel (1200 × 630 piksel) en iyi sonucu verir. Yüklenmezse ana sayfadaki fotoğrafınız kullanılır. Kitap, video ve ders notu gibi kendi görseli olan sayfalar onu gösterir.",
      },
    ],
  },
  {
    key: "questions",
    slug: "sorular",
    title: "Soru alma",
    lead: "Soru formunun açık olup olmadığı, kötüye kullanıma karşı günlük sınırlar, ziyaretçi fotoğraflarının alanı ve soruların sorulduğu günün sitede görünüp görünmeyeceği.",
    purge: ["/", "/soru-sor", "/sorular"],
    fields: [
      { name: "open", label: "Soru formu açık", kind: "bool" },
      {
        name: "closedMessage",
        label: "Form kapalıyken gösterilecek mesaj",
        kind: "textarea",
        max: 300,
        full: true,
        rows: 2,
      },
      {
        name: "perDevicePerDay",
        label: "Bir öğrenci günde en çok kaç soru sorabilir",
        kind: "int",
        min: 1,
        max: 50,
        hint: "Aynı cihazdan son 24 saatte gönderilen soru sayısı. Tarayıcısında çerezleri kapalı olanlar, aynı internet bağlantısında tek öğrenci sayılır.",
      },
      {
        name: "perIpPerDay",
        label: "Aynı internet bağlantısından günde en çok",
        kind: "int",
        min: 1,
        max: 500,
        hint: "Okul ve yurtlarda birçok öğrenci aynı bağlantıyı kullanır; bu sınırı yüksek tutun.",
      },
      {
        name: "photoShareMb",
        label: "Ziyaretçi fotoğraflarına ayrılan alan (MB)",
        kind: "int",
        min: 0,
        max: 8000,
        hint: "Soru ve yorum fotoğrafları birlikte sayılır. Alan dolunca ziyaretçi sorusunu ya da yorumunu fotoğrafsız gönderebilir; deponun geri kalanı videolarınıza ve ses kayıtlarınıza kalır. Doluluğu Öğrenciler → Cevap dosyaları sayfasında görürsünüz. 0 yazarsanız fotoğraf alınmaz.",
      },
      {
        name: "photoDailyMb",
        label: "Bütün ziyaretçilerin günde yükleyebileceği fotoğraf (MB)",
        kind: "int",
        min: 0,
        max: 2000,
        hint: "Bir günde yüklenen soru ve yorum fotoğraflarının toplamı; her gece 03.00'te (Türkiye saati) sıfırlanır. Kötüye kullanımda alanın bir günde dolmasını önler.",
      },
      { name: "notifyTeacher", label: "Yeni soru gelince bana e-posta gönder", kind: "bool" },
      {
        name: "showAskedDate",
        label: "Soruların sorulduğu günü sitede göster",
        kind: "bool",
        hint: "İşaret kaldırılırsa soru kartlarında ve soru sayfasında yalnız cevabın yayınlandığı gün görünür.",
      },
    ],
  },
  {
    key: "comments",
    slug: "yorumlar",
    title: "Yorumlar",
    lead: "Soru-Cevap'ta cevapların altındaki yorum formunun açık olup olmadığı, kötüye kullanıma karşı günlük sınırlar ve yeni yorum gelince e-posta. Yorumlar ve yorumlara yazılan cevaplar onayınızdan sonra sitede görünür (Öğrenciler → Yorumlar).",
    purge: [],
    fields: [
      {
        name: "open",
        label: "Yorum formu açık",
        kind: "bool",
        hint: "Kapalıyken yayındaki yorumlar sitede görünmeye devam eder; yeni yorum ve cevap yazılamaz.",
      },
      {
        name: "closedMessage",
        label: "Form kapalıyken gösterilecek mesaj",
        kind: "textarea",
        max: 300,
        full: true,
        rows: 2,
      },
      {
        name: "perDevicePerDay",
        label: "Bir kişi günde en çok kaç yorum yazabilir",
        kind: "int",
        min: 1,
        max: 50,
        hint: "Aynı cihazdan son 24 saatte yazılan yorum ve cevap sayısı. Tarayıcısında çerezleri kapalı olanlar, aynı internet bağlantısında tek kişi sayılır.",
      },
      {
        name: "perIpPerDay",
        label: "Aynı internet bağlantısından günde en çok",
        kind: "int",
        min: 1,
        max: 500,
        hint: "Okul ve yurtlarda birçok öğrenci aynı bağlantıyı kullanır; bu sınırı yüksek tutun.",
      },
      { name: "notifyTeacher", label: "Yeni yorum gelince bana e-posta gönder", kind: "bool" },
    ],
  },
  {
    key: "contactForm",
    slug: "iletisim-formu",
    title: "İletişim formu",
    lead: "İletişim formunun açık olup olmadığı ve günlük sınır.",
    purge: ["/iletisim"],
    fields: [
      { name: "open", label: "İletişim formu açık", kind: "bool" },
      { name: "perIpPerDay", label: "Aynı bağlantıdan günde en çok mesaj", kind: "int", min: 1, max: 100 },
      { name: "notifyTeacher", label: "Yeni mesaj gelince bana e-posta gönder", kind: "bool" },
    ],
  },
  {
    key: "chatRoom",
    slug: "sohbet",
    title: "Canlı sohbet",
    lead: "Okulda, yurtta ya da kursta öğrenciler aynı internet bağlantısını kullanır. Kalabalık bir grup yayını birlikte izleyecekse sayıyı artırın; değişiklik açık sohbetlere hemen yansır. Sohbetin yazıları Sayfa metinleri → Canlı sohbet bölümünde, modu ve yavaş mod her yayının kaydında ya da Canlı sohbet ekranında değişir.",
    purge: [],
    fields: [
      {
        name: "connectionsPerIp",
        label: "Aynı bağlantıdan sohbete en çok kaç kişi bağlanır",
        kind: "int",
        min: LIMITS.chat.connectionsPerIpMin,
        max: LIMITS.chat.connectionsPerIpMax,
        hint: "20 ile 500 arasında. Sınır dolunca yeni gelenler yayını izler ama sohbete ve canlı sorulara bağlanamaz; yer açılınca kendiliğinden bağlanır. Açık her sekme bir kişi sayılır.",
      },
    ],
  },
  {
    key: "moderation",
    slug: "moderasyon",
    title: "Yasaklı kelimeler",
    lead: "Sorularda, mesajlarda ve canlı sohbette (mesajlar ve takma adlar) geçmesini istemediğiniz kelimeler. Site, yaygın küfür ve hakaretleri zaten tanır; buraya yalnız ek kelimeleri yazın. Değişiklik açık sohbetlere hemen yansır.",
    purge: [LIVE_PATH],
    fields: [
      {
        name: "extraWords",
        label: "Ek kelimeler (her satıra bir tane)",
        kind: "lines",
        max: 60,
        full: true,
        rows: 8,
        hint: "kelime: yalnız kendisini yakalar · +kök: ekli hallerini de yakalar (en az 4 harf) · !kelime: yanlışlıkla engellenen bir kelimeye izin verir.",
      },
    ],
  },
  {
    key: "retention",
    slug: "saklama",
    title: "Saklama süreleri",
    lead: "Kişisel verileri gerektiğinden uzun tutmamak için (KVKK) eski kayıtlar her gece otomatik silinir.",
    purge: [],
    fields: [
      {
        name: "unansweredQuestionDays",
        label: "Cevaplanmayan sorular kaç gün saklansın",
        kind: "int",
        min: 30,
        max: 3650,
      },
      { name: "contactMessageDays", label: "İletişim mesajları kaç gün saklansın", kind: "int", min: 30, max: 3650 },
    ],
  },
];

/** Formdaki seçim alanlarının seçeneklerini tek toplu sorguda okur. */
export async function loadSettingOptions(db: D1Database, form: SettingsForm): Promise<SettingOptions> {
  const fields = form.fields.filter((field) => field.kind === "select" && field.optionsSql);
  if (fields.length === 0) return {};
  const results = await db.batch<{ value: number | string; label: string }>(
    fields.map((field) => db.prepare(field.optionsSql ?? "")),
  );
  const options: SettingOptions = {};
  fields.forEach((field, index) => {
    options[field.name] = (results[index]?.results ?? []).map((row) => ({
      value: String(row.value),
      label: row.label,
    }));
  });
  return options;
}

export function findPageForm(slug: string): SettingsForm | undefined {
  return PAGE_FORMS.find((form) => form.slug === slug);
}

export function findSettingForm(slug: string): SettingsForm | undefined {
  return SETTING_FORMS.find((form) => form.slug === slug);
}

export type SettingValues = Record<string, string>;

/** Geçerli ayarı form değerlerine çevirir. */
export function settingToValues(form: SettingsForm, settings: Settings): SettingValues {
  const current = settings[form.key] as Record<string, unknown>;
  const values: SettingValues = {};
  for (const field of form.fields) {
    const value = current[field.name];
    if (field.kind === "bool") values[field.name] = value ? "1" : "";
    else if (field.kind === "lines") values[field.name] = Array.isArray(value) ? value.join("\n") : "";
    else values[field.name] = value === undefined || value === null ? "" : String(value);
  }
  return values;
}

export interface ImageChange {
  field: string;
  file: File | null;
  remove: boolean;
}

/**
 * Formu okur ve doğrular. Görsel alanlarının yeni değeri burada belirlenmez (yükleme ayrı yapılır);
 * dönen değerde görsel alanları geçerli değerlerini korur.
 */
export function parseSettingsForm(
  form: SettingsForm,
  data: FormData,
  current: Settings,
  options: SettingOptions = {},
): { value: Record<string, unknown>; values: SettingValues; errors: Record<string, string>; images: ImageChange[] } {
  const errors: Record<string, string> = {};
  const values: SettingValues = {};
  const value: Record<string, unknown> = { ...(current[form.key] as Record<string, unknown>) };
  const images: ImageChange[] = [];
  for (const field of form.fields) {
    const entry = data.get(field.name);
    const raw = typeof entry === "string" ? cleanInput(entry) : "";
    const fail = (message: string) => {
      errors[field.name] ??= message;
    };
    switch (field.kind) {
      case "text":
      case "textarea":
      case "markdown":
      case "email": {
        values[field.name] = raw;
        if (field.required && !raw) fail("Bu alan zorunlu.");
        else if (field.max !== undefined && raw.length > field.max)
          fail(`En çok ${field.max} karakter olabilir (şu an ${raw.length}).`);
        else if (field.kind === "text" && raw.includes("\n")) fail("Tek satır olmalı.");
        else if (field.kind === "email" && raw && !isEmail(raw.toLowerCase()))
          fail("Geçerli bir e-posta adresi yazın.");
        value[field.name] = field.kind === "email" ? raw.toLowerCase() : raw;
        break;
      }
      case "int": {
        values[field.name] = raw;
        const number = /^\d{1,6}$/.test(raw) ? Number(raw) : Number.NaN;
        if (!Number.isSafeInteger(number)) fail("Tam sayı yazın.");
        else if ((field.min !== undefined && number < field.min) || (field.max !== undefined && number > field.max)) {
          fail(`${field.min} ile ${field.max} arasında bir sayı yazın.`);
        }
        value[field.name] = number;
        break;
      }
      case "bool": {
        const on = data.get(field.name) === "1";
        values[field.name] = on ? "1" : "";
        value[field.name] = on;
        break;
      }
      case "lines": {
        values[field.name] = raw;
        const lines = [
          ...new Set(
            raw
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
          ),
        ];
        const tooLong = lines.find((line) => line.length > (field.max ?? 60));
        if (tooLong)
          fail(`“${tooLong.slice(0, 20)}…” çok uzun; her satır en çok ${field.max ?? 60} karakter olabilir.`);
        else if (lines.length > 500) fail("En çok 500 satır yazılabilir.");
        value[field.name] = lines;
        break;
      }
      case "theme": {
        values[field.name] = raw;
        if (!isThemeId(raw)) fail("Listeden bir tema seçin.");
        value[field.name] = raw;
        break;
      }
      case "select": {
        const choice = raw || "0";
        values[field.name] = choice;
        const known = choice === "0" || (options[field.name] ?? []).some((option) => option.value === choice);
        if (!/^\d{1,9}$/.test(choice) || !known) fail("Listeden bir seçim yapın.");
        value[field.name] = /^\d{1,9}$/.test(choice) ? Number(choice) : 0;
        break;
      }
      case "choice": {
        values[field.name] = raw;
        if (!field.choices?.some((option) => option.value === raw)) fail("Listeden bir seçim yapın.");
        value[field.name] = raw;
        break;
      }
      case "image":
      case "animation": {
        const upload = data.get(field.name);
        images.push({
          field: field.name,
          file: upload && typeof upload !== "string" && upload.size > 0 ? upload : null,
          remove: data.get(`${field.name}_kaldir`) === "1",
        });
        values[field.name] = String(value[field.name] ?? "");
        break;
      }
    }
  }
  if (Object.keys(errors).length === 0) {
    const checked = SETTINGS_SCHEMAS[form.key].safeParse(value);
    if (!checked.success) {
      for (const issue of checked.error.issues) {
        const name = String(issue.path[0] ?? "_");
        errors[name] ??= "Geçersiz değer.";
      }
    }
  }
  return { value, values, errors, images };
}

export const SETTINGS_CONFLICT_MESSAGE =
  "Bu bölüm, siz düzenlerken başka bir oturumda değiştirildi; değişiklikleriniz kaydedilmedi. Sayfayı yenileyip güncel hâli üzerinde tekrar deneyin.";

/** Ayarın son kaydedilme zamanı (form sürümü) ve kaydeden; hiç kaydedilmemişse boş. */
export async function settingVersion(
  db: D1Database,
  key: SettingsKey,
): Promise<{ updatedAt: string; updatedBy: string }> {
  const row = await db
    .prepare("SELECT updated_at, updated_by FROM settings WHERE key = ?")
    .bind(key)
    .first<{ updated_at: string; updated_by: string }>();
  return { updatedAt: row?.updated_at ?? "", updatedBy: row?.updated_by ?? "" };
}

async function deletePageImageIfUnused(env: Bindings, key: string): Promise<void> {
  if (!key) return;
  const used = await env.DB.prepare("SELECT 1 FROM settings WHERE instr(value, ?) > 0 LIMIT 1")
    .bind(JSON.stringify(key))
    .first();
  if (!used) await env.MEDIA.delete(key).catch(() => undefined);
}

/**
 * Ayarı kaydeder: önce yeni görseller R2'ye yazılır, sonra ayar ve işlem kaydı tek toplu işlemde yazılır.
 * Sürüm çakışmasında ya da hatada yeni görseller silinir; başarıda değiştirilen eski görseller silinir.
 */
export async function saveSettingsForm(
  env: Bindings,
  form: SettingsForm,
  input: { value: Record<string, unknown>; images: ImageChange[]; version: string },
  actor: string,
): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  const value = { ...input.value };
  const written: string[] = [];
  const replaced: string[] = [];
  const keyOf = (name: string | undefined) => (name && typeof value[name] === "string" ? (value[name] as string) : "");
  for (const change of input.images) {
    // Animasyon alanı ilk karesini ve oynama süresini de taşır (ayrı alanlarda; dosyayla birlikte değişir).
    const field = form.fields.find((item) => item.name === change.field);
    const animation = field?.kind === "animation" ? field : null;
    const oldKeys = [keyOf(change.field), keyOf(animation?.stillField)].filter(Boolean);
    if (change.file) {
      let image: SanitizedImage;
      let prepared: PreparedAnimation | null = null;
      try {
        image = sanitizeImage(new Uint8Array(await change.file.arrayBuffer()));
        if (animation) prepared = prepareAnimation(image.bytes);
      } catch (error) {
        for (const key of written) await env.MEDIA.delete(key).catch(() => undefined);
        if (error instanceof ImageError) return { ok: false, errors: { [change.field]: error.message } };
        throw error;
      }
      const prefix = `sayfalar/${toHex(randomBytes(6))}`;
      const key = await putPublicImage(env.MEDIA, prefix, prepared ? { ...image, bytes: prepared.bytes } : image);
      written.push(key);
      value[change.field] = key;
      if (animation) {
        const still = prepared?.still
          ? await putPublicImage(env.MEDIA, prefix, { ...image, bytes: prepared.still })
          : "";
        if (still) written.push(still);
        if (animation.stillField) value[animation.stillField] = still;
        if (animation.playMsField) value[animation.playMsField] = prepared?.playMs ?? 0;
      }
      replaced.push(...oldKeys);
    } else if (change.remove) {
      value[change.field] = "";
      if (animation?.stillField) value[animation.stillField] = "";
      if (animation?.playMsField) value[animation.playMsField] = 0;
      replaced.push(...oldKeys);
    }
  }

  const db = env.DB;
  const now = nowIso();
  const action = PAGE_FORMS.includes(form) ? "content.update" : "settings.update";
  try {
    const results = await db.batch([
      saveSettingStatement(db, form.key, value, actor, input.version, now),
      db
        .prepare(
          "INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) SELECT ?, ?, ?, 'settings', ?, ? WHERE changes() > 0",
        )
        .bind(now, actor, action, form.key, JSON.stringify({ label: form.title })),
    ]);
    if ((results[0]?.meta.changes ?? 0) === 0) {
      for (const key of written) await env.MEDIA.delete(key).catch(() => undefined);
      return { ok: false, errors: { _: SETTINGS_CONFLICT_MESSAGE } };
    }
  } catch (error) {
    for (const key of written) await env.MEDIA.delete(key).catch(() => undefined);
    throw error;
  }
  for (const key of replaced) await deletePageImageIfUnused(env, key);
  return { ok: true };
}
