// Yönetim paneli düzeni: yan menü, üst şerit (dar ekran), bildirimler ve giriş ekranları.
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import { ASSETS } from "../../generated/assets.ts";
import type { ThemeId } from "../../shared/themes.ts";
import { Icon } from "../icon.tsx";

export interface AdminChrome {
  config: AppConfig;
  email: string;
  csrf: string;
  path: string;
  counts: { pendingQuestions: number; pendingComments: number; newMessages: number; failedEmails: number };
  siteName: string;
  /** Sitenin teması: panelde sitenin renkleriyle görünen bölümler için (.site-colors, src/shared/themes.ts). */
  theme: ThemeId;
}

export interface Flash {
  kind: "success" | "error" | "warning";
  message: string;
}

const NAV: { group?: string; items: { href: string; label: string; count?: keyof AdminChrome["counts"] }[] }[] = [
  { items: [{ href: "/yonetim", label: "Panel" }] },
  {
    group: "Öğrenciler",
    items: [
      { href: "/yonetim/sorular", label: "Sorular", count: "pendingQuestions" },
      { href: "/yonetim/yorumlar", label: "Yorumlar", count: "pendingComments" },
      { href: "/yonetim/mesajlar", label: "Mesajlar", count: "newMessages" },
      { href: "/yonetim/videolar", label: "Cevap dosyaları" },
    ],
  },
  {
    group: "Takvim",
    items: [
      { href: "/yonetim/takvim", label: "Takvim" },
      { href: "/yonetim/icerik/takvim", label: "Kayıtlar" },
      { href: "/yonetim/icerik/takvim-turleri", label: "Türler ve renkler" },
      { href: "/yonetim/sayfalar/takvim", label: "Yazılar" },
    ],
  },
  {
    group: "Canlı yayın",
    items: [
      { href: "/yonetim/icerik/canli-yayinlar", label: "Canlı yayınlar" },
      { href: "/yonetim/canli-sohbet", label: "Canlı sohbet" },
      { href: "/yonetim/icerik/soru-setleri", label: "Soru setleri" },
      { href: "/yonetim/icerik/set-sorulari", label: "Set soruları" },
    ],
  },
  {
    group: "Kendini Dene",
    items: [
      { href: "/yonetim/icerik/kendini-dene", label: "Sorular" },
      { href: "/yonetim/icerik/ortak-metinler", label: "Ortak metinler" },
      { href: "/yonetim/icerik/kendini-dene-kategoriler", label: "Kategoriler" },
    ],
  },
  {
    group: "Rehberlik",
    items: [
      { href: "/yonetim/rehberlik", label: "Genel bakış" },
      { href: "/yonetim/icerik/gizli-kategoriler", label: "Gizli kategoriler" },
      { href: "/yonetim/icerik/rehberlik-ana-konular", label: "Ana konular" },
      { href: "/yonetim/sayfalar/rehberlik", label: "Kurallar ve yazılar" },
    ],
  },
  {
    group: "Ders notları",
    items: [
      { href: "/yonetim/icerik/ders-notlari", label: "Notlar" },
      { href: "/yonetim/icerik/ders-notlari-kategoriler", label: "Kategoriler" },
    ],
  },
  {
    group: "İçerik",
    items: [
      { href: "/yonetim/icerik/kitaplar", label: "Yayınlar" },
      { href: "/yonetim/icerik/yayinevleri", label: "Yayınevleri" },
      { href: "/yonetim/icerik/videolar", label: "Videolar" },
      { href: "/yonetim/icerik/seriler", label: "Video serileri" },
      { href: "/yonetim/icerik/sinavlar", label: "Sınavlar" },
      { href: "/yonetim/icerik/konular", label: "Konular" },
      { href: "/yonetim/icerik/duyurular", label: "Duyurular" },
      { href: "/yonetim/icerik/sosyal", label: "Sosyal medya" },
      { href: "/yonetim/sayfalar", label: "Sayfa metinleri" },
    ],
  },
  {
    group: "Sistem",
    items: [
      { href: "/yonetim/ayarlar", label: "Ayarlar" },
      { href: "/yonetim/giden-posta", label: "Giden posta", count: "failedEmails" },
      { href: "/yonetim/kayitlar", label: "İşlem kaydı" },
      { href: "/yonetim/hesap", label: "Hesap ve güvenlik" },
      { href: "/yonetim/kilavuz", label: "Kullanım kılavuzu" },
    ],
  },
];

function matches(path: string, href: string): boolean {
  return href === "/yonetim" ? path === "/yonetim" : path === href || path.startsWith(`${href}/`);
}

/**
 * Menüde işaretlenecek bağlantı: sayfanın adresine uyanların en uzunu ("Kurallar ve yazılar" açıkken onun üst adresi
 * olan "Sayfa metinleri" işaretlenmez).
 */
export function currentNavHref(path: string): string | undefined {
  return NAV.flatMap((group) => group.items.map((item) => item.href))
    .filter((href) => matches(path, href))
    .sort((a, b) => b.length - a.length)[0];
}

function Head(props: { title: string }) {
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex, nofollow" />
      <title>{props.title} · Yönetim</title>
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="stylesheet" href={ASSETS.adminCss} />
      <script type="module" src={ASSETS.adminJs} />
    </head>
  );
}

function DevBanner(props: { config: AppConfig; inline?: boolean }) {
  if (props.config.isProduction) return null;
  return (
    <div class={props.inline ? "dev-banner dev-banner--inline" : "dev-banner"}>
      Yerel demo ortamı: e-postalar gönderilmez ("Giden posta"da görünür), giriş Google yerine deneme hesabıyla yapılır.
    </div>
  );
}

export function FlashMessage(props: { flash: Flash | null | undefined }) {
  if (!props.flash) return null;
  const kind = props.flash.kind === "success" ? "" : ` flash--${props.flash.kind}`;
  return (
    <div class={`flash${kind}`} role={props.flash.kind === "error" ? "alert" : "status"}>
      {props.flash.message}
    </div>
  );
}

export function CsrfField(props: { token: string }) {
  return <input type="hidden" name="_csrf" value={props.token} />;
}

export function AdminLayout(props: {
  chrome: AdminChrome;
  title: string;
  lead?: Child;
  actions?: Child;
  flash?: Flash | null | undefined;
  children?: Child;
}) {
  const { chrome } = props;
  const current = currentNavHref(chrome.path);
  return (
    <html lang="tr" data-theme={chrome.theme}>
      <Head title={props.title} />
      <body>
        <div class="topbar">
          <a href="/yonetim">{chrome.siteName}</a>
          <button type="button" data-sidebar-toggle aria-controls="yan-menu" aria-expanded="false">
            Menü
          </button>
        </div>
        <div class="admin">
          <nav class="sidebar" id="yan-menu" aria-label="Yönetim menüsü">
            <a class="sidebar__brand" href="/yonetim">
              {chrome.siteName}
            </a>
            <p class="sidebar__user">{chrome.email}</p>
            {/* Hesap işlemleri menünün başında: kısa ekranlarda da kaydırmadan görünsün. */}
            <div class="sidebar__account">
              <a href="/" target="_blank" rel="noopener">
                Siteyi aç
                <Icon name="external" />
              </a>
              <form method="post" action="/yonetim/cikis">
                <CsrfField token={chrome.csrf} />
                <button type="submit">Çıkış yap</button>
              </form>
            </div>
            {NAV.map((group) => (
              <>
                {group.group ? <p class="sidebar__group">{group.group}</p> : null}
                <ul class="sidebar__list">
                  {group.items.map((item) => {
                    const count = item.count ? chrome.counts[item.count] : 0;
                    return (
                      <li>
                        <a
                          class="sidebar__link"
                          href={item.href}
                          aria-current={item.href === current ? "page" : undefined}
                        >
                          <span>{item.label}</span>
                          {count > 0 ? (
                            <span class="count">
                              {count}
                              <span class="visually-hidden"> bekleyen</span>
                            </span>
                          ) : null}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </>
            ))}
          </nav>
          <main class="main" id="icerik">
            {/* Şerit içerik sütununda: tam genişlikte olsaydı yapışkan yan menüyü ekranın altına iterdi. */}
            <DevBanner config={chrome.config} inline />
            <div class="main__head">
              <div>
                <h1>{props.title}</h1>
                {props.lead ? <p class="main__lead">{props.lead}</p> : null}
              </div>
              {props.actions ? <div class="button-row">{props.actions}</div> : null}
            </div>
            <FlashMessage flash={props.flash} />
            {props.children}
          </main>
        </div>
      </body>
    </html>
  );
}

/** Giriş, iki adımlı doğrulama ve hata ekranlarının ortak kartı. */
export function AuthLayout(props: { config: AppConfig; title: string; siteName: string; children?: Child }) {
  return (
    <html lang="tr">
      <Head title={props.title} />
      <body>
        <DevBanner config={props.config} />
        <main class="auth">
          <div class="auth__card">
            <p class="auth__brand">{props.siteName}</p>
            <h1>{props.title}</h1>
            {props.children}
          </div>
        </main>
      </body>
    </html>
  );
}

export function StatusBadge(props: { status: string; label: string }) {
  return <span class={`badge badge--${props.status}`}>{props.label}</span>;
}

export function EmptyRow(props: { children?: Child }) {
  return <div class="empty">{props.children}</div>;
}

/**
 * Panelde açılamayan sayfa (olmayan adres, silinmiş kayıt, reddedilen işlem): yönetici sitenin herkese açık hata
 * sayfasına düşmez, menüsüyle panelde kalır (src/app.tsx, errorResponse).
 */
export function AdminErrorView(props: { message: string }) {
  return (
    <div class="empty">
      <p>{props.message}</p>
      <p>
        <a href="/yonetim">Panelin ana sayfasına</a> dönebilir ya da menüden devam edebilirsiniz.
      </p>
    </div>
  );
}

export function AdminPagination(props: { page: number; totalPages: number; href: (page: number) => string }) {
  if (props.totalPages <= 1) return null;
  return (
    <nav class="button-row admin-pagination" aria-label="Sayfalar">
      {props.page > 1 ? (
        <a class="button button--outline button--small" href={props.href(props.page - 1)}>
          ← Önceki
        </a>
      ) : null}
      <span>
        Sayfa {props.page} / {props.totalPages}
      </span>
      {props.page < props.totalPages ? (
        <a class="button button--outline button--small" href={props.href(props.page + 1)}>
          Sonraki →
        </a>
      ) : null}
    </nav>
  );
}
