// Sayfa düzeni: üst menü, alt bilgi, kitap kartlarındaki satın alma seçenekleri, sayfa başlıkları ve sayfalardan
// kaldırılan yazılar/düğmeler (geri gelmemeleri için).
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { Browser, freshDatabase } from "./helpers.ts";

beforeEach(freshDatabase);

/** Yayında bir kitap. featured: panelde "Ana sayfada göster" (yeni kitapta işaretli gelir). */
async function insertBook(
  slug: string,
  title: string,
  links: [label: string, url: string, sort: number][],
  featured = true,
) {
  const book = await env.DB.prepare(
    "INSERT INTO books (slug, title, status, is_featured) VALUES (?, ?, 'published', ?) RETURNING id",
  )
    .bind(slug, title, featured ? 1 : 0)
    .first<{ id: number }>();
  const id = book?.id ?? 0;
  for (const [label, url, sort] of links) {
    await env.DB.prepare("INSERT INTO book_links (book_id, label, url, sort_order) VALUES (?, ?, ?, ?)")
      .bind(id, label, url, sort)
      .run();
  }
  return id;
}

async function insertSocial(platform: string, label: string, url: string): Promise<void> {
  await env.DB.prepare("INSERT INTO social_links (platform, label, url) VALUES (?, ?, ?)")
    .bind(platform, label, url)
    .run();
}

/** HTML'nin start ile başlayıp ilk end ile biten parçası. */
function part(html: string, start: string, end: string): string {
  const from = html.indexOf(start);
  const to = from < 0 ? -1 : html.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Sayfada "${start}" … "${end}" bulunamadı.`);
  return html.slice(from, to + end.length);
}

async function page(path: string): Promise<string> {
  const response = await new Browser().get(path);
  expect(response.status, path).toBe(200);
  return response.text();
}

describe("kitap kartındaki Satın al", () => {
  it("birden fazla mağaza seçim penceresi açar; tek mağaza doğrudan gider; mağaza yoksa kitap sayfası açılır", async () => {
    const many = await insertBook("cok-magazali", "Çok Mağazalı Kitap", [
      ['D&R "Kitap"', "https://www.dr.com.tr/kitap?id=1&ref=kb", 2],
      ["Benim Hocam", "https://benimhocam.com/kitap", 1],
    ]);
    await insertBook("tek-magazali", "Tek Mağazalı Kitap", [["Trendyol", "https://www.trendyol.com/kitap", 0]]);
    await insertBook("magazasiz", "Mağazasız Kitap", []);

    for (const path of ["/", "/yayinlar"]) {
      const html = await page(path);
      // Betik çalışmazsa düğme kitap sayfasındaki satın alma bölümüne gider.
      expect(html, path).toContain(
        `<a class="button button--small" href="/yayinlar/cok-magazali#satin-al" data-buy-open="satin-al-${many}" aria-haspopup="dialog">Satın al`,
      );
      const dialog = part(html, `<dialog class="buy-dialog" id="satin-al-${many}"`, "</dialog>");
      expect(dialog).toContain(`aria-labelledby="satin-al-${many}-baslik"`);
      expect(dialog).toContain(`id="satin-al-${many}-baslik">Çok Mağazalı Kitap</h2>`);
      expect(dialog).toContain('<button type="button" class="buy-dialog__close" data-buy-close="true">');
      // Panelde verilen sırayla; ilki öne çıkar. Yazı ve adres kaçırılarak basılır.
      const first = dialog.indexOf(
        '<a class="button" href="https://benimhocam.com/kitap" target="_blank" rel="noopener noreferrer">Benim Hocam',
      );
      const second = dialog.indexOf(
        '<a class="button button--ink" href="https://www.dr.com.tr/kitap?id=1&amp;ref=kb" target="_blank" rel="noopener noreferrer">D&amp;R &quot;Kitap&quot;',
      );
      expect(first, path).toBeGreaterThan(0);
      expect(second, path).toBeGreaterThan(first);

      // Tek mağaza: doğrudan mağazaya; mağaza yok: kitabın sayfası. İkisinde de pencere yok.
      expect(html, path).toContain(
        '<a class="button button--small" href="https://www.trendyol.com/kitap" target="_blank" rel="noopener noreferrer">Satın al',
      );
      expect(html, path).toContain('<a class="button button--small button--outline" href="/yayinlar/magazasiz">İncele');
      expect(html.match(/<dialog /g), path).toHaveLength(1);
    }
  });

  it("kitap sayfası bütün mağazaları sırayla gösterir; altında açıklama yazısı yoktur", async () => {
    await insertBook("cok-magazali", "Çok Mağazalı Kitap", [
      ["D&R", "https://www.dr.com.tr/kitap", 2],
      ["Benim Hocam", "https://benimhocam.com/kitap", 1],
    ]);
    const html = await page("/yayinlar/cok-magazali");
    const buy = part(html, '<div class="buy" id="satin-al">', "</div>");
    expect(buy.indexOf("https://benimhocam.com/kitap")).toBeGreaterThan(0);
    expect(buy.indexOf("https://www.dr.com.tr/kitap")).toBeGreaterThan(buy.indexOf("https://benimhocam.com/kitap"));
    expect(html).not.toContain("buy__note");
    expect(html).toContain(
      '"offers":[{"@type":"Offer","url":"https://benimhocam.com/kitap"},{"@type":"Offer","url":"https://www.dr.com.tr/kitap"}]',
    );
  });
});

describe("ana sayfadaki kitaplar", () => {
  it("ana sayfada yalnız “Ana sayfada göster” işaretli kitaplar görünür; Yayınlar sayfasında hepsi", async () => {
    await insertBook("isaretli", "İşaretli Kitap", []);
    await insertBook("isaretsiz", "İşaretsiz Kitap", [], false);
    const home = part(await page("/"), '<main id="icerik">', "</main>");
    expect(home).toContain('href="/yayinlar/isaretli"');
    expect(home).not.toContain('href="/yayinlar/isaretsiz"');
    expect(home).not.toContain("İşaretsiz Kitap");
    const all = part(await page("/yayinlar"), '<main id="icerik">', "</main>");
    expect(all).toContain('href="/yayinlar/isaretli"');
    expect(all).toContain('href="/yayinlar/isaretsiz"');
  });

  it("hiçbir kitap işaretli değilse ana sayfada kitap bölümü çıkmaz", async () => {
    await insertBook("isaretsiz", "İşaretsiz Kitap", [], false);
    const home = part(await page("/"), '<main id="icerik">', "</main>");
    expect(home).not.toContain('id="kitaplar-baslik"');
    expect(home).not.toContain("İşaretsiz Kitap");
  });
});

describe("üst menü ve alt bilgi", () => {
  it("sosyal medya simgeleri üst menüde ve telefondaki menüde yok; alt bilgide platformun simgesiyle görünür", async () => {
    await insertSocial("youtube", "YouTube kanalım", "https://www.youtube.com/@benimhocam");
    await insertSocial("instagram", "Instagram", "https://www.instagram.com/kadirbasar");
    const html = await page("/");
    const nav = part(html, '<nav class="site-nav"', "</nav>");
    expect(nav).not.toContain("social-link");
    expect(nav).not.toContain("youtube.com");
    const mobile = part(html, '<nav class="mobile-nav__panel"', "</nav>");
    expect(mobile).toContain('href="/soru-sor"');
    expect(mobile).not.toContain("social-link");
    expect(mobile).not.toContain("youtube.com");
    expect(mobile).not.toContain("instagram.com");
    const footer = part(html, '<footer class="site-footer">', "</footer>");
    expect(footer).toContain(`<use href="${ASSETS.icons}#youtube">`);
    expect(footer).toContain(`<use href="${ASSETS.icons}#instagram">`);
  });

  it("alt bilgide menü adları tekrar edilmez; Sorularım, KVKK, telif ve tasarımcı satırı alt alta durur", async () => {
    const footer = part(await page("/"), '<footer class="site-footer">', "</footer>");
    for (const path of ["/hakkimda", "/yayinlar", "/videolar", "/sorular", "/soru-sor", "/iletisim"]) {
      expect(footer, path).not.toContain(`href="${path}"`);
    }
    const order = [
      '<a href="/sorularim">Sorularım</a>',
      '<a href="/kvkk">KVKK Aydınlatma Metni</a>',
      `© ${new Date().getUTCFullYear()} ${DEFAULT_SETTINGS.site.name}`,
      '<a class="site-credit" href="https://alifatihkoybasi.com" target="_blank" rel="noopener">',
    ].map((text) => footer.indexOf(text));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const credit = part(footer, '<a class="site-credit"', "</a>");
    expect(credit).toContain('<span lang="en">Website Designed By</span>');
    expect(credit).toContain(`<use href="${ASSETS.icons}#credit-mark">`);
    expect(credit).toContain("alifatihkoybasi.com (yeni sekmede açılır)");
  });
});

describe("sayfa başlıkları", () => {
  it("ana sayfanın sekme başlığı site adı ve kısa tanıtımdır; kısa tanıtım boşsa yalnız site adı", async () => {
    const { name, tagline } = DEFAULT_SETTINGS.site;
    expect(await page("/")).toContain(`<title>${name} | ${tagline}</title>`);
    await env.DB.prepare(
      "INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('site', ?, '2026-12-09T00:00:00.000Z', 'test')",
    )
      .bind(JSON.stringify({ tagline: "" }))
      .run();
    expect(await page("/")).toContain(`<title>${name}</title>`);
  });

  it("Hakkımda başlığı sayfanın ortasında durur", async () => {
    const about = part(await page("/hakkimda"), '<main id="icerik">', "</main>");
    expect(about).toContain(
      `<div class="page-head page-head--center"><div class="container container--narrow"><h1>${DEFAULT_SETTINGS.about.title}</h1>`,
    );
  });
});

describe("sayfalardan kaldırılan yazılar ve düğmeler", () => {
  it("ana sayfa, iletişim, videolar, video ve soru-cevap sayfaları sade kalır", async () => {
    await insertSocial("youtube", "YouTube kanalım", "https://www.youtube.com/@benimhocam");
    const series = await env.DB.prepare(
      "INSERT INTO video_series (slug, name, youtube_playlist_id) VALUES ('ales-turkce', 'ALES Türkçe', 'PLabcdefghij') RETURNING id",
    ).first<{ id: number }>();
    await env.DB.prepare(
      "INSERT INTO videos (youtube_id, slug, title, series_id, series_position, published_at) VALUES ('abcdefghijk', 'ornek-ders', 'Örnek ders', ?, 1, '2026-01-01T00:00:00Z')",
    )
      .bind(series?.id ?? null)
      .run();
    const main = async (path: string) => part(await page(path), '<main id="icerik">', "</main>");

    // Ana sayfa: karşılama bölümünde düğme yok (Hakkımda ve Soru sor üst menüde).
    const home = await main("/");
    expect(home).not.toContain("hero__actions");
    expect(home).not.toContain('href="/hakkimda"');

    // İletişim: yalnız form, ortada; ayrı iletişim kartı ve e-posta adresi yok.
    const contact = await main("/iletisim");
    expect(contact).not.toContain("Bana ulaşın");
    expect(contact).not.toContain("@kadirbasar.com");
    expect(contact).not.toContain("youtube.com");
    expect(contact).toContain('<div class="container container--narrow"><h1>İletişim</h1>');

    // Videolar: giriş yazısı panelden (Ana sayfa > Videolar bölümü yazısı); kanal ve oynatma listesi bağlantısı yok.
    const videos = await main("/videolar");
    expect(videos).toContain(`<p class="page-head__lead">${DEFAULT_SETTINGS.home.videosBandText}</p>`);
    expect(videos).not.toContain("youtube.com/@benimhocam");
    expect(videos).not.toContain("youtube.com/playlist");
    expect(videos).not.toContain("oynatma listesi");

    // Video: oynatıcının altında açıklama yok; "YouTube'da izle, yorum yap" yazısı yerine etiketlerin başında
    // yalnız YouTube simgesi durur (adı ekran okuyucular için gizli yazıda).
    const video = await main("/videolar/ornek-ders");
    expect(video).not.toContain("player__note");
    expect(video).not.toContain("yüklenir");
    expect(video).not.toContain("video-watch");
    expect(video).not.toContain("link-arrow");
    expect(video).toContain(
      '<ul class="tags video-tags"><li><a class="video-tags__youtube" href="https://www.youtube.com/watch?v=abcdefghijk" target="_blank" rel="noopener noreferrer" title="YouTube&#39;da izle">' +
        `<svg class="icon" aria-hidden="true" focusable="false"><use href="${ASSETS.icons}#youtube"></use></svg>` +
        '<span class="visually-hidden">YouTube&#39;da izle, yorum yap (yeni sekmede açılır)</span></a></li></ul>',
    );

    // Soru-Cevap: başlığın altında açıklama yazısı yok.
    const questions = await main("/sorular");
    expect(questions).not.toContain("page-head__lead");
    expect(questions).not.toContain("Üye olmadan sor, fotoğrafını ekle.");
  });
});

/** Ayarı panelden kaydedilmiş gibi yazar. */
async function saveSetting(key: string, value: Record<string, unknown>): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, '2026-12-23T00:00:00.000Z', 'test') ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  )
    .bind(key, JSON.stringify(value))
    .run();
}

describe("paylaşım görseli", () => {
  const ogImage = (html: string) => /<meta property="og:image" content="([^"]*)"/.exec(html)?.[1] ?? null;
  const card = (html: string) => /<meta name="twitter:card" content="([^"]*)"/.exec(html)?.[1] ?? null;

  it("panelden yüklenen görsel, o yoksa ana sayfadaki fotoğraf kullanılır; hiçbiri yoksa etiket yazılmaz", async () => {
    for (const path of ["/", "/hakkimda", "/yayinlar", "/videolar", "/sorular"]) {
      const html = await page(path);
      expect(ogImage(html), path).toBeNull();
      expect(card(html), path).toBe("summary");
    }

    // Portre dikey ya da karedir: geniş karta kırpılmaz, küçük kartla gösterilir.
    await saveSetting("home", { heroImageKey: "sayfalar/0123456789ab/portre.jpg" });
    for (const path of ["/", "/hakkimda", "/yayinlar", "/videolar", "/sorular"]) {
      const html = await page(path);
      expect(ogImage(html), path).toMatch(/^https?:\/\/[^/]+\/medya\/sayfalar\/0123456789ab\/portre\.jpg$/);
      expect(card(html), path).toBe("summary");
    }

    await saveSetting("appearance", { shareImageKey: "sayfalar/ba9876543210/paylasim.jpg" });
    for (const path of ["/", "/yayinlar", "/kvkk"]) {
      const html = await page(path);
      expect(ogImage(html), path).toMatch(/\/medya\/sayfalar\/ba9876543210\/paylasim\.jpg$/);
      expect(card(html), path).toBe("summary_large_image");
    }
  });

  it("sayfanın kendi görseli önce gelir", async () => {
    await saveSetting("appearance", { shareImageKey: "sayfalar/ba9876543210/paylasim.jpg" });
    const id = await insertBook("kapakli-kitap", "Kapaklı Kitap", []);
    await env.DB.prepare("UPDATE books SET cover_key = 'kapaklar/0123456789ab/kapak.jpg' WHERE id = ?").bind(id).run();
    const html = await page("/yayinlar/kapakli-kitap");
    expect(ogImage(html)).toMatch(/\/medya\/kapaklar\/0123456789ab\/kapak\.jpg$/);
    expect(card(html)).toBe("summary_large_image");
  });
});

describe("yazı tipleri ve ekran okuyucu bölgeleri", () => {
  it("sayfanın yazı tipleri stil dosyasından önce istenir; logonunki yalnız logo yazıyla görünüyorsa", async () => {
    const preloads = (html: string) =>
      [
        ...html.matchAll(/<link rel="preload" href="([^"]+)" as="font" type="font\/woff2" crossorigin="anonymous"\/>/g),
      ].map((match) => match[1]);
    const signature = await page("/hakkimda");
    expect(preloads(signature)).toEqual([...ASSETS.fonts.body]);
    expect(signature.indexOf('rel="preload"')).toBeLessThan(signature.indexOf('rel="stylesheet"'));
    await saveSetting("appearance", { signatureLogo: false });
    // Önce metnin latin dosyası: ötekiler (ğ, ş, İ) ondan sonra inince satırlar yeniden bölünmez.
    expect(preloads(await page("/hakkimda"))).toEqual([...ASSETS.fonts.body, ...ASSETS.fonts.display]);
    expect(ASSETS.fonts.body[0]).toContain("hanken-grotesk-latin-wght");
  });

  it("duyuru şeridi adı olan bir bölgedir", async () => {
    await env.DB.prepare("INSERT INTO announcements (message, is_active) VALUES ('Yeni kitap çıktı', 1)").run();
    const html = await page("/");
    const bar = part(html, '<section class="announcement"', "</section>");
    expect(bar).toContain('aria-label="Duyuru"');
    expect(bar).toContain("Yeni kitap çıktı");
  });
});

describe("video sayfasının başlığı", () => {
  it("aynı adlı dersler seriyle ayrılır; serisi olmayan videoda yalnız kendi adı görünür", async () => {
    for (const [id, year] of [
      [901, 2024],
      [902, 2026],
    ]) {
      await env.DB.prepare("INSERT INTO video_series (id, slug, name) VALUES (?, ?, ?)")
        .bind(id, `seri-${year}`, `${year} ALES/DGS Türkçe`)
        .run();
      await env.DB.prepare(
        "INSERT INTO videos (youtube_id, slug, title, series_id, status) VALUES (?, ?, 'Cümlede Anlam 1', ?, 'published')",
      )
        .bind(`baslik-${year}`.padEnd(11, "x").slice(0, 11), `cumlede-anlam-1-${year}`, id)
        .run();
    }
    await env.DB.prepare(
      "INSERT INTO videos (youtube_id, slug, title, status) VALUES ('serisizders', 'serisiz-ders', 'Serisiz ders', 'published')",
    ).run();
    for (const year of [2024, 2026]) {
      const html = await page(`/videolar/cumlede-anlam-1-${year}`);
      const name = `Cümlede Anlam 1 · ${year} ALES/DGS Türkçe`;
      expect(html).toContain(`<title>${name} | ${DEFAULT_SETTINGS.site.name}</title>`);
      expect(html).toContain(`<meta property="og:title" content="${name}"`);
      expect(html).toContain(`"@type":"VideoObject","name":"${name}"`);
      // Sayfanın kendi başlığı değişmez: seri hemen üstünde ve altında zaten yazar.
      expect(html).toMatch(/<h1[^>]*>Cümlede Anlam 1<\/h1>/);
    }
    expect(await page("/videolar/serisiz-ders")).toContain(
      `<title>Serisiz ders | ${DEFAULT_SETTINGS.site.name}</title>`,
    );
  });
});
