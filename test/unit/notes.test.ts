// Ders notlarının saf kuralları: yapıştırılan metnin temizlenmesi (izin listesi, kaçışlama, yapı düzeltme),
// görsel anahtarları, sayfada gösterim, düz yazı ve paneldeki yazıların formları.
import { describe, expect, it } from "vitest";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import { DEFAULT_SETTINGS, SETTINGS_SCHEMAS } from "../../src/lib/settings.ts";
import {
  isNoteImageKey,
  NOTE_LIMITS,
  noteHtmlForDisplay,
  noteHtmlToText,
  noteImageKeys,
  notePath,
  sanitizeNoteHtml,
} from "../../src/shared/notes.ts";

const KEY = "ders-notlari/0123456789abcdef0123.jpg";
const clean = (input: string) => sanitizeNoteHtml(input).html;

describe("sanitizeNoteHtml: izin verilen biçimler", () => {
  it("izinli öğeleri olduğu gibi bırakır", () => {
    const html =
      "<h2>Başlık</h2><p>Düz <strong>kalın</strong> <em>eğik</em> <u>altı çizili</u> <mark>fosforlu</mark> " +
      '<span class="vurgu">kırmızı</span> H<sub>2</sub>O x<sup>2</sup> <s>üstü çizili</s></p>' +
      "<ul><li>bir</li><li>iki<ol><li>iç</li></ol></li></ul><blockquote><p>alıntı</p></blockquote><hr>" +
      "<h3>Alt</h3><h4>Küçük</h4>";
    expect(clean(html)).toBe(html);
  });

  it("eş anlamlı etiketleri çevirir", () => {
    expect(clean("<b>a</b><i>b</i><strike>c</strike><del>d</del><ins>e</ins>")).toBe(
      "<p><strong>a</strong><em>b</em><s>c</s><s>d</s><u>e</u></p>",
    );
    expect(clean("<h1>a</h1><h5>b</h5><h6>c</h6>")).toBe("<h2>a</h2><h4>b</h4><h4>c</h4>");
  });

  it("ortalanmış paragrafı ve numaralı listenin başlangıcını korur", () => {
    expect(clean('<p class="orta x">a</p><h2 class="orta">b</h2>')).toBe(
      '<p class="orta">a</p><h2 class="orta">b</h2>',
    );
    expect(clean('<ol start="3" type="a"><li>x</li></ol><ol start="1" type="1"><li>y</li></ol>')).toBe(
      '<ol start="3" type="a"><li>x</li></ol><ol><li>y</li></ol>',
    );
  });

  it("tabloyu ve hücre birleştirmeyi korur", () => {
    const html =
      '<table><thead><tr><th colspan="2">Ek</th></tr></thead><tbody><tr><td rowspan="2">-de</td><td>bulunma</td></tr>' +
      "<tr><td><p>a</p><ul><li>b</li></ul></td></tr></tbody></table>";
    expect(clean(html)).toBe(html);
  });
});

describe("sanitizeNoteHtml: güvenlik", () => {
  it("betik, stil ve gömülü öğeleri içerikleriyle atar", () => {
    expect(clean("<p>a<script>alert(1)</script>b</p>")).toBe("<p>ab</p>");
    expect(clean("<style>p{color:red}</style><p>a</p>")).toBe("<p>a</p>");
    expect(clean('<p>a<iframe src="x">içerik</iframe>b</p>')).toBe("<p>ab</p>");
    expect(clean("<svg><text>x</text></svg>y")).toBe("<p>y</p>");
    expect(clean("<svg/>y")).toBe("<p>y</p>");
    expect(clean("<SCRIPT>alert(1)</SCRIPT >z")).toBe("<p>z</p>");
    expect(clean("<script>alert(1)")).toBe("");
  });

  it("olay, stil ve bağlantı özniteliklerini atar; bağlantının yalnız metni kalır", () => {
    expect(clean('<p onclick="x()" style="color:red" id="a">a</p>')).toBe("<p>a</p>");
    expect(clean('<a href="javascript:alert(1)">tıkla</a>')).toBe("<p>tıkla</p>");
    expect(clean('<img src="x" onerror="alert(1)">')).toBe("");
    expect(clean('<td background="javascript:x">a</td>')).toBe("<p>a</p>");
  });

  it("metni kaçışlar, geçerli karakter adlarını korur", () => {
    expect(clean("a < b & c > d")).toBe("<p>a &lt; b &amp; c &gt; d</p>");
    expect(clean("<p>&nbsp;&amp;&#287;&#x15F;</p>")).toBe("<p>&nbsp;&amp;&#287;&#x15F;</p>");
    expect(clean("<p>&lt;script&gt;</p>")).toBe("<p>&lt;script&gt;</p>");
    expect(clean("<<b>>x")).toBe("<p>&lt;<strong>&gt;x</strong></p>");
    // Kapanmayan betik, tarayıcıdaki gibi sonrasını da yutar.
    expect(clean("<<script>>x")).toBe("<p>&lt;</p>");
  });

  it("yorumları, bildirimleri ve kapanmayan yorumu atar", () => {
    expect(clean("<!--[if !supportLists]--><span>·</span><!--[endif]-->Madde")).toBe("<p>·Madde</p>");
    expect(clean('<?xml version="1.0"?><!DOCTYPE html><p>a</p>')).toBe("<p>a</p>");
    expect(clean("a<!-- b")).toBe("<p>a</p>");
  });

  it("izinsiz sınıflı span'ı atar, kapanışını doğru eşler", () => {
    expect(clean('<span class="vurgu x">a</span><span style="color:red">b</span>')).toBe(
      '<p><span class="vurgu">a</span>b</p>',
    );
    expect(clean('<p><span class="vurgu">a<span>b</span>c</span>d</p>')).toBe('<p><span class="vurgu">abc</span>d</p>');
  });
});

describe("sanitizeNoteHtml: yapı düzeltme", () => {
  it("açık kalanı kapatır, fazla kapanışı yok sayar", () => {
    expect(clean("<p><strong>a")).toBe("<p><strong>a</strong></p>");
    expect(clean("</div></p>a</strong>")).toBe("<p>a</p>");
    expect(clean("<table><tr><td>a")).toBe("<table><tr><td>a</td></tr></table>");
  });

  it("kökteki metni ve satır içi öğeleri paragrafa alır, bloklar arasındaki boşluğu atar", () => {
    expect(clean("a <b>b</b>")).toBe("<p>a <strong>b</strong></p>");
    expect(clean("<p>a</p>\n  \n<p>b</p>")).toBe("<p>a</p><p>b</p>");
    expect(clean("<br>a")).toBe("<p>a</p>");
  });

  it("iç içe paragrafı ve satır içi öğedeki bloğu ayırır", () => {
    expect(clean("<p>a<p>b</p></p>")).toBe("<p>a</p><p>b</p>");
    expect(clean("<strong>a<p>b</p></strong>")).toBe("<p><strong>a</strong></p><p>b</p>");
    expect(clean("<p>a<table><tr><td>b</td></tr></table></p>")).toBe("<p>a</p><table><tr><td>b</td></tr></table>");
  });

  it("listesiz maddeyi listeye alır, listedeki metni maddeye koyar", () => {
    expect(clean("<li>a</li><li>b</li>")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(clean("<ul>a<li>b</li></ul>")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(clean("<ul><li>a<li>b</ul>")).toBe("<ul><li>a</li><li>b</li></ul>");
  });

  it("tablo dışındaki hücreyi ve tablo yapısındaki metni atar, eksik satırı tamamlar", () => {
    expect(clean("<td>a</td>")).toBe("<p>a</p>");
    expect(clean("<table>x<tr><td>a</td></tr></table>")).toBe("<table><tr><td>a</td></tr></table>");
    expect(clean("<table><td>a</td><td>b</td></table>")).toBe("<table><tr><td>a</td><td>b</td></tr></table>");
    expect(clean("<table><tr><td>a</td><tr><td>b</td></table>")).toBe(
      "<table><tr><td>a</td></tr><tr><td>b</td></tr></table>",
    );
  });

  it("kapanış, kendinden dışarıdaki yapıyı kapatamaz", () => {
    expect(clean("<strong><table><tr><td>a</strong>b</td></tr></table>")).toBe(
      "<p><strong></strong></p><table><tr><td>ab</td></tr></table>",
    );
    expect(clean("<ul><li><table><tr><td>a</li>b</td></tr></table></li></ul>")).toBe(
      "<ul><li><table><tr><td>ab</td></tr></table></li></ul>",
    );
  });

  it("çok derin iç içeliği sınırlar", () => {
    const deep = `${"<em>".repeat(100)}x${"</em>".repeat(100)}`;
    const html = clean(deep);
    expect((html.match(/<em>/g) ?? []).length).toBeLessThanOrEqual(NOTE_LIMITS.depthMax);
    expect(html).toContain("x");
  });

  it("temizlenmiş metni yeniden temizlemek onu değiştirmez", () => {
    const inputs = [
      "<li>a</li><table><td>b",
      '<p>a<span style="x">b<strong>c</p>d',
      "<h1>a<ul><li>b</h1>c",
      `<img data-gorsel="${KEY}" width="10" height="20" alt="x">`,
      "<blockquote>a<ul><li>b</blockquote>c",
    ];
    for (const input of inputs) {
      const once = clean(input);
      expect(clean(once)).toBe(once);
    }
  });
});

describe("sanitizeNoteHtml: görseller", () => {
  it("yalnız not görselinin anahtarını, boyutunu ve açıklamasını korur", () => {
    const result = sanitizeNoteHtml(
      `<img src="https://kotu.example/x.jpg" data-gorsel="${KEY}" width="800" height="600" alt="a&quot;b <c>" onload="x">`,
    );
    expect(result.html).toBe(`<p><img data-gorsel="${KEY}" width="800" height="600" alt="a&quot;b &lt;c&gt;"></p>`);
    expect(result.images).toEqual([KEY]);
  });

  it("geçersiz anahtarlı ya da anahtarsız görseli atar", () => {
    expect(clean('<img data-gorsel="../gizli.jpg">')).toBe("");
    expect(clean('<img data-gorsel="kapaklar/0123456789abcdef0123.jpg">')).toBe("");
    expect(clean('<img src="/medya/ders-notlari/0123456789abcdef0123.jpg">')).toBe("");
  });

  it("boyutu eksik ya da sınır dışıysa boyutu yazmaz", () => {
    expect(clean(`<img data-gorsel="${KEY}" width="0" height="20">`)).toBe(`<p><img data-gorsel="${KEY}" alt=""></p>`);
    expect(clean(`<img data-gorsel="${KEY}" width="99999" height="20">`)).toBe(
      `<p><img data-gorsel="${KEY}" alt=""></p>`,
    );
  });

  it("anahtarları sırayla ve tekrarsız döner", () => {
    const other = "ders-notlari/fedcba9876543210fedc.png";
    const html = clean(`<img data-gorsel="${KEY}"><p>a</p><img data-gorsel="${other}"><img data-gorsel="${KEY}">`);
    expect(noteImageKeys(html)).toEqual([KEY, other]);
    expect(isNoteImageKey(other)).toBe(true);
    expect(isNoteImageKey("ders-notlari/x.gif")).toBe(false);
  });
});

describe("gösterim ve düz yazı", () => {
  it("görsele adresini ekler, adresi olmayanı atar", () => {
    const html = clean(`<img data-gorsel="${KEY}" width="8" height="6" alt="ş">`);
    expect(noteHtmlForDisplay(html, (key) => `/medya/${key}`)).toBe(
      `<p><img src="/medya/${KEY}" data-gorsel="${KEY}" width="8" height="6" alt="ş" loading="lazy" decoding="async" draggable="false"></p>`,
    );
    expect(noteHtmlForDisplay(html, () => null)).toBe("<p></p>");
    expect(noteHtmlForDisplay(html, (key) => `/medya/${key}`, false)).not.toContain("loading=");
  });

  it("ekin başındaki çizgi satır sonunda ekinden ayrılmaz; sözcük içindeki, sayı ve ara çizgilere dokunulmaz", () => {
    // Görünmez birleştirici (U+2060) burada "|" ile gösterilir.
    const shown = (html: string) => noteHtmlForDisplay(html, () => null).replaceAll("\u2060", "|");
    expect(shown("<p>-lar, -ler</p>")).toBe("<p>-|lar, -|ler</p>");
    expect(shown("<td>-yor/-makta</td>")).toBe("<td>-|yor/-|makta</td>");
    expect(shown("<p>“-ın, –İN” (-de) &amp;-ki</p>")).toBe("<p>“-|ın, –|İN” (-|de) &amp;-|ki</p>");
    expect(shown("<li>Kök: <strong>-cı</strong></li>")).toBe("<li>Kök: <strong>-|cı</strong></li>");
    // Kökü ayrı etikette duran ek ve art arda iki çizgi.
    expect(shown("<p><strong>gel</strong>-di, --lar</p>")).toBe("<p><strong>gel</strong>-|di, --|lar</p>");
    const untouched = '<ol type="a" start="2"><li>gel-di, 5-6, -5, a – b, sev- - , 2-lik</li></ol>';
    expect(shown(untouched)).toBe(untouched);
    // Etiketlerin içine (görselin açıklaması gibi) karışmaz.
    const image = clean(`<img data-gorsel="${KEY}" alt="-lar eki">`);
    expect(noteHtmlForDisplay(image, (key) => `/medya/${key}`)).toContain('alt="-lar eki"');
  });

  it("düz yazıyı çıkarır", () => {
    expect(noteHtmlToText("<h2>Ek</h2><p>a&amp;b&nbsp;c</p><ul><li>d</li><li>e</li></ul>")).toBe("Ek a&b c d e");
    expect(noteHtmlToText(clean(`<img data-gorsel="${KEY}">`))).toBe("");
  });

  it("notun adresi", () => {
    expect(notePath("paragraf-yapisi")).toBe("/ders-notlari/paragraf-yapisi");
  });
});

describe("panelde düzenlenen Ders notları yazıları", () => {
  it("her yazı Sayfa metinleri → Ders notları formunda bir kez yer alır; formun sınırları şemayla aynı", () => {
    const form = findPageForm("ders-notlari");
    expect(form?.key).toBe("notes");
    expect(form?.publicPath).toBe("/ders-notlari");
    const names = (form?.fields ?? []).map((field) => field.name);
    expect([...names].sort()).toEqual(Object.keys(DEFAULT_SETTINGS.notes).sort());
    expect(new Set(names).size).toBe(names.length);
    expect(form?.fields.find((field) => field.name === "indexable")?.kind).toBe("bool");
    // Formun izin verdiği en uzun yazı şemanın kabul ettiğiyle aynı (fazlası kaydedilemezdi).
    for (const field of form?.fields ?? []) {
      if (field.kind === "bool") continue;
      const long = "a".repeat(field.max ?? 0);
      const value = { ...DEFAULT_SETTINGS.notes, [field.name]: long };
      expect(SETTINGS_SCHEMAS.notes.safeParse(value).success, field.name).toBe(true);
      expect(SETTINGS_SCHEMAS.notes.safeParse({ ...value, [field.name]: `${long}a` }).success, field.name).toBe(false);
    }
  });

  it("ana sayfa şeridinin yazıları Sayfa metinleri → Ana sayfa formunda", () => {
    const fields = findPageForm("ana-sayfa")?.fields ?? [];
    const names = fields.map((field) => field.name);
    expect(names).toEqual(expect.arrayContaining(["notesBandTitle", "notesBandText", "notesBandButton"]));
    // Kendini Dene'nin yazılarından hemen sonra gelir (şeridin iki yarısı formda yan yana durur).
    expect(names.indexOf("notesBandTitle")).toBe(names.indexOf("quizBandButton") + 1);
    expect(fields.find((field) => field.name === "notesBandTitle")?.required).toBe(true);
    expect(fields.find((field) => field.name === "notesBandButton")?.required).toBe(true);
  });
});
