import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import type { Announcement, SocialLink } from "../../data/public.ts";
import { ASSETS } from "../../generated/assets.ts";
import { canonicalPath } from "../../lib/http.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import { WEB_MANIFEST_PATH } from "../../lib/web-manifest.ts";
import { CALENDAR_PATH } from "../../shared/calendar.ts";
import { NOTES_PATH } from "../../shared/notes.ts";
import { QUIZ_PATH } from "../../shared/quiz.ts";
import { type ThemeId, themeOrDefault } from "../../shared/themes.ts";
import { Icon, type IconName } from "../icon.tsx";

export interface Chrome {
  config: AppConfig;
  settings: Settings;
  announcement: Announcement | null;
  social: SocialLink[];
  /** Sayfa ?tema=<tema> ile açıldıysa önizlenen tema (kayıtlı temanın yerine çizilir). */
  previewTheme?: ThemeId | null;
  /**
   * Kendini Dene'de görünür bir kategoride yayında soru var mı: menüdeki "Kendini Dene" ve ana sayfa şeridi buna
   * göre çizilir. Hata sayfasının yedek verisinde yoktur (menüde görünmez).
   */
  quizReady?: boolean;
  /** Ders notlarında görünür bir kategoride yayında not var mı: menüdeki "Ders Notları" ve ana sayfa şeridi için. */
  notesReady?: boolean;
  /** Takvimde bugün ya da sonrası için kayıt var mı: ana sayfadaki bölüm ve alt bilgideki bağlantı için. */
  calendarReady?: boolean;
}

export type NavKey =
  | "home"
  | "about"
  | "books"
  | "videos"
  | "questions"
  | "quiz"
  | "notes"
  | "ask"
  | "contact"
  | "none";

export interface PageMeta {
  /** Sekme başlığı (site adı sona eklenir). Ana sayfada site adıyla başlar. */
  title: string;
  description?: string;
  /** Kanonik adres yolu ("/yayinlar/..."). */
  path: string;
  image?: string | null;
  type?: "website" | "article" | "book" | "video.other";
  jsonLd?: unknown[];
  noindex?: boolean;
  turnstile?: boolean;
  /** Sayfada canlı sohbet var: sohbet betiği yüklenir (bağlantı ve doğrulama izinleri: src/views/render.tsx). */
  chat?: boolean;
  /** Kendini Dene sayfası: soruları tek tek gösteren betik yüklenir (src/client/quiz.ts). */
  quiz?: boolean;
  /** Ders notları sayfası: defter betiği yüklenir (src/client/notebook.ts), sayfa yazdırılamaz. */
  notebook?: boolean;
  nav?: NavKey;
}

const NAV: { key: NavKey; href: string; label: string }[] = [
  { key: "about", href: "/hakkimda", label: "Hakkımda" },
  { key: "books", href: "/yayinlar", label: "Yayınlar" },
  { key: "videos", href: "/videolar", label: "Videolar" },
  { key: "questions", href: "/sorular", label: "Soru-Cevap" },
  // Yalnız yayında sorusu varken görünür (Chrome.quizReady): menü boş bir sayfaya götürmez.
  { key: "quiz", href: QUIZ_PATH, label: "Kendini Dene" },
  // Yalnız yayında notu varken görünür (Chrome.notesReady).
  { key: "notes", href: NOTES_PATH, label: "Ders Notları" },
  { key: "contact", href: "/iletisim", label: "İletişim" },
];

/** Alt bilgideki "Website Designed By" bağlantısı: siteyi tasarlayanın sitesi. */
const DESIGNER_URL = "https://alifatihkoybasi.com";

const PLATFORM_ICONS: Record<string, IconName> = {
  youtube: "youtube",
  instagram: "instagram",
  x: "x",
  tiktok: "tiktok",
  facebook: "facebook",
  linkedin: "linkedin",
  telegram: "telegram",
  website: "website",
};

export function platformIcon(platform: string): IconName {
  return PLATFORM_ICONS[platform] ?? "website";
}

export function absoluteUrl(config: AppConfig, path: string): string {
  return /^https?:\/\//.test(path) ? path : `${config.origin}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Sayfanın bağlantısı WhatsApp, Instagram ya da X'te paylaşılınca görünen görsel. Sayfanın kendi görseli (kitap kapağı,
 * video kapağı…) önce gelir; yoksa panelden yüklenen paylaşım görseli (Ayarlar → Görünüm), o da yoksa ana sayfadaki
 * fotoğraf. Fotoğraf dikey ya da karedir: geniş karta kırpılmasın diye küçük kartla gösterilir (wide: false).
 */
function shareImage(
  config: AppConfig,
  settings: Settings,
  own: string | null | undefined,
): { url: string; wide: boolean } | null {
  const wide = own || mediaUrl(config, settings.appearance.shareImageKey);
  if (wide) return { url: absoluteUrl(config, wide), wide: true };
  const portrait = mediaUrl(config, settings.home.heroImageKey);
  return portrait ? { url: absoluteUrl(config, portrait), wide: false } : null;
}

/** JSON-LD'yi <script> içine güvenle yazar: "</script>" kaçışı engellenir. */
function jsonLdScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function SocialLinks(props: { links: SocialLink[]; class?: string }) {
  if (props.links.length === 0) return null;
  return (
    <div class={props.class}>
      {props.links.map((link) => (
        <a class="social-link" href={link.url} rel="noopener noreferrer me" target="_blank" title={link.label}>
          <Icon name={platformIcon(link.platform)} />
          <span class="visually-hidden">{link.label} (yeni sekmede açılır)</span>
        </a>
      ))}
    </div>
  );
}

// İmza logosu: src/assets/imza.svg'deki tek sembol. Rengini bağlantının yazı renginden alır (currentColor).
const SIGNATURE_VIEWBOX = "0 0 737 170";

// Yazı logosunun üstündeki kavisli yazı. Yolun uzunluğu yaklaşık 205 birimdir; kenarlarda pay bırakılır.
// Yazı sığmayacak kadar uzunsa (yönetim panelinden değiştirilebilir) harfler yola sığacak kadar sıkıştırılır.
const ARC_ROOM = 190;
const ARC_CHAR_WIDTH = 9.2; // 12.5 birimlik kalın büyük harfin, harf aralığıyla birlikte ortalama genişliği

/** Üst bölümdeki logo: imza ya da (Ayarlar → Görünüm'de imza kapalıysa) site adı ve kısa tanıtım yazıyla. */
function Logo(props: { name: string; tagline: string; signature: boolean }) {
  if (props.signature) {
    return (
      <a class="logo logo--signature" href="/">
        <svg class="logo__signature" viewBox={SIGNATURE_VIEWBOX} aria-hidden="true" focusable="false">
          <use href={`${ASSETS.signature}#imza`} />
        </svg>
        <span class="visually-hidden">{`${props.name}, ana sayfa`}</span>
      </a>
    );
  }
  const tagline = props.tagline.toLocaleUpperCase("tr");
  const fit =
    tagline.length * ARC_CHAR_WIDTH > ARC_ROOM ? { textLength: ARC_ROOM, lengthAdjust: "spacingAndGlyphs" } : {};
  return (
    <a class="logo" href="/">
      {tagline ? (
        <svg class="logo__arc" viewBox="0 0 224 32" aria-hidden="true">
          <path id="logo-arc" d="M12 32 Q112 -6 212 32" fill="none" />
          <text>
            <textPath href="#logo-arc" startOffset="50%" text-anchor="middle" {...fit}>
              {tagline}
            </textPath>
          </text>
        </svg>
      ) : null}
      <span class="logo__name">{props.name}</span>
      <span class="visually-hidden"> (ana sayfa)</span>
    </a>
  );
}

interface MascotSource {
  src: string;
  /** "Hareketi azalt" ayarı açık ziyaretçilerin gördüğü ilk kare; hareketsiz görselde yok. */
  still: string | null;
  /** Sayfa açılınca oynama süresi (ms); yeniden oynatma bu süre bitmeden başlamaz. Hareketsiz görselde 0. */
  playMs: number;
}

/** Logonun solundaki animasyon (Ayarlar → Görünüm): panelden yüklenen ya da sitenin kendi animasyonu. */
function mascotSource(config: AppConfig, appearance: Settings["appearance"]): MascotSource | null {
  if (!appearance.mascot) return null;
  const uploaded = mediaUrl(config, appearance.mascotKey);
  if (!uploaded) return ASSETS.mascot;
  return { src: uploaded, still: mediaUrl(config, appearance.mascotStillKey), playMs: appearance.mascotPlayMs };
}

/**
 * Logonun solundaki animasyon. Süstür, bağlantı değildir; ekran okuyucular atlar. Sayfa açılınca dosyadaki tur sayısı
 * kadar oynar ve son karede durur (src/lib/animation.ts); üstüne gelince ya da dokununca yeniden oynar
 * (src/client/mascot.ts). "Hareketi azalt" ayarı açık ziyaretçiler ilk kareyi görür.
 */
function Mascot(props: { source: MascotSource }) {
  const { source } = props;
  return (
    <picture class="mascot">
      {source.still ? <source media="(prefers-reduced-motion: reduce)" srcset={source.still} /> : null}
      <img
        class="mascot__img"
        src={source.src}
        alt=""
        decoding="async"
        fetchpriority="low"
        data-mascot={String(source.playMs)}
      />
    </picture>
  );
}

export function PublicLayout(props: {
  chrome: Chrome;
  meta: PageMeta;
  children?: Child;
  /** Sayfanın akışı dışında, alt bilginin ardından gelen öğe (ör. ana sayfadaki canlı yayın penceresi). */
  overlay?: Child;
}) {
  const { config, settings, announcement, social, previewTheme } = props.chrome;
  const { meta } = props;
  const site = settings.site;
  const theme = themeOrDefault(previewTheme ?? settings.appearance.theme);
  const homeTitle = site.tagline ? `${site.name} | ${site.tagline}` : site.name;
  const fullTitle = meta.path === "/" ? homeTitle : `${meta.title} | ${site.name}`;
  const description = meta.description || site.description;
  const canonical = absoluteUrl(config, meta.path);
  const share = shareImage(config, settings, meta.image);
  const current = meta.nav ?? "none";
  const nav = NAV.filter(
    (item) => (item.key !== "quiz" || props.chrome.quizReady) && (item.key !== "notes" || props.chrome.notesReady),
  );
  // Yedi bağlantı (Kendini Dene ve Ders Notları ikisi birden açık): menü dar masaüstünde açılır menüye geçer.
  const crowded = nav.length > 6;
  const year = new Date().getUTCFullYear();
  const mascot = mascotSource(config, settings.appearance);
  const signature = settings.appearance.signatureLogo;

  return (
    <html lang="tr" data-theme={theme.id} data-theme-preview={previewTheme ? theme.id : undefined}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content={description} />
        <link rel="canonical" href={canonical} />
        {meta.noindex ? <meta name="robots" content="noindex, nofollow" /> : null}
        <meta property="og:site_name" content={site.name} />
        <meta property="og:locale" content="tr_TR" />
        <meta property="og:type" content={meta.type ?? "website"} />
        <meta property="og:title" content={meta.path === "/" ? site.name : meta.title} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={canonical} />
        {share ? <meta property="og:image" content={share.url} /> : null}
        <meta name="twitter:card" content={share?.wide ? "summary_large_image" : "summary"} />
        <meta name="theme-color" content={theme.colors.bg} />
        <link rel="icon" href={ASSETS.favicons[theme.id]} type="image/svg+xml" />
        <link rel="icon" href={ASSETS.appIcons[theme.id].png32} sizes="32x32" type="image/png" />
        <link rel="apple-touch-icon" href={ASSETS.appIcons[theme.id].apple} />
        <link rel="manifest" href={WEB_MANIFEST_PATH} />
        {/* Metnin ana yazı tipi stil dosyası beklenmeden istenir. ğ, ş ve İ'nin dosyası ile logonunki bilerek burada
            değildir: ana dosyadan önce inerlerse satırlar kısa süre başka yerden bölünür, sayfa kayar. */}
        <link rel="preload" href={ASSETS.bodyFont} as="font" type="font/woff2" crossorigin="anonymous" />
        <link rel="stylesheet" href={ASSETS.siteCss} />
        <script type="module" src={ASSETS.siteJs} />
        {meta.chat ? <script type="module" src={ASSETS.chatJs} /> : null}
        {meta.quiz ? <script type="module" src={ASSETS.quizJs} /> : null}
        {meta.notebook ? <script type="module" src={ASSETS.notebookJs} /> : null}
        {meta.turnstile && config.turnstile.mode !== "off" ? (
          <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
        ) : null}
        {config.analyticsToken ? (
          // Cloudflare Web Analytics (çerezsiz): Cloudflare'in bu site için verdiği betik parçasıyla aynı.
          <script
            type="module"
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: config.analyticsToken })}
          />
        ) : null}
        {(meta.jsonLd ?? []).map((data) => (
          <script type="application/ld+json">{raw(jsonLdScript(data))}</script>
        ))}
      </head>
      <body data-no-print={meta.notebook ? "" : undefined}>
        <a class="skip-link" href="#icerik">
          İçeriğe geç
        </a>
        {previewTheme ? (
          <div class="theme-preview-bar" role="status">
            <p class="container theme-preview-bar__inner">
              <span>
                <strong>Önizleme:</strong> “{theme.name}” teması.{" "}
                {previewTheme === settings.appearance.theme
                  ? "Sitenin şu anki teması budur."
                  : "Ziyaretçiler siteyi kayıtlı temayla görüyor; uygulamak için Ayarlar > Görünüm bölümünden seçip kaydedin."}
              </span>
              {/* Yol istekten gelir (bulunamayan sayfada "//baska.site" olabilir): bağlantı hep bu sitede kalır. */}
              <a href={canonicalPath(meta.path)} data-theme-preview-exit>
                Önizlemeyi kapat
              </a>
            </p>
          </div>
        ) : null}
        {announcement ? (
          <section class="announcement" aria-label="Duyuru" data-announcement={String(announcement.id)}>
            <div class="announcement__inner">
              {announcement.message}{" "}
              {announcement.link_url ? (
                <a href={announcement.link_url}>{announcement.link_label || "Ayrıntılar"}</a>
              ) : null}
            </div>
            <button class="announcement__close" type="button" hidden aria-label="Duyuruyu kapat">
              <Icon name="close" />
            </button>
          </section>
        ) : null}
        <header class={crowded ? "site-header site-header--crowded" : "site-header"}>
          <div class="container site-header__inner">
            <div class={signature ? "brand brand--signature" : "brand"}>
              {mascot ? <Mascot source={mascot} /> : null}
              <Logo name={site.name} tagline={site.tagline} signature={signature} />
            </div>
            <nav class="site-nav" aria-label="Ana menü">
              <ul
                class={
                  crowded
                    ? "site-nav__list site-nav__list--long site-nav__list--crowded"
                    : nav.length > 5
                      ? "site-nav__list site-nav__list--long"
                      : "site-nav__list"
                }
              >
                {nav.map((item) => (
                  <li>
                    <a class="site-nav__link" href={item.href} aria-current={item.key === current ? "page" : undefined}>
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
              <a class="button button--small" href="/soru-sor">
                Soru sor
              </a>
            </nav>
            <details class="mobile-nav">
              <summary class="mobile-nav__toggle">
                <Icon name="menu" />
                <span class="visually-hidden">Menüyü aç</span>
              </summary>
              <nav class="mobile-nav__panel" aria-label="Ana menü">
                <ul class="mobile-nav__list">
                  <li>
                    <a href="/" aria-current={current === "home" ? "page" : undefined}>
                      Ana sayfa
                    </a>
                  </li>
                  {nav.map((item) => (
                    <li>
                      <a href={item.href} aria-current={item.key === current ? "page" : undefined}>
                        {item.label}
                      </a>
                    </li>
                  ))}
                  <li>
                    <a href="/soru-sor" aria-current={current === "ask" ? "page" : undefined}>
                      Soru sor
                    </a>
                  </li>
                </ul>
              </nav>
            </details>
          </div>
        </header>
        <main id="icerik">{props.children}</main>
        <footer class="site-footer">
          <div class="container">
            <a class="monogram" href="/">
              <svg class="monogram__mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                <use href={`${ASSETS.mark}#kalem-ucu`} />
              </svg>
              <span class="visually-hidden">{`${site.name}, ana sayfa`}</span>
            </a>
            <SocialLinks links={social} class="site-footer__social" />
            {site.footerNote ? <p class="site-footer__note">{site.footerNote}</p> : null}
            <ul class="site-footer__links">
              <li>
                <a href="/sorularim">Sorularım</a>
              </li>
              {props.chrome.calendarReady ? (
                <li>
                  <a href={CALENDAR_PATH}>{settings.calendar.title}</a>
                </li>
              ) : null}
              <li>
                <a href="/kvkk">KVKK Aydınlatma Metni</a>
              </li>
            </ul>
            <p class="site-footer__legal">
              © {year} {site.name}
            </p>
            <p class="site-footer__credit">
              <a class="site-credit" href={DESIGNER_URL} target="_blank" rel="noopener">
                <span lang="en">Website Designed By</span>
                <Icon name="credit-mark" class="site-credit__mark" />
                <span class="visually-hidden">alifatihkoybasi.com (yeni sekmede açılır)</span>
              </a>
            </p>
          </div>
        </footer>
        {props.overlay}
      </body>
    </html>
  );
}
