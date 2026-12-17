import { describe, expect, it } from "vitest";
import { escapeHtml, markdownToText, renderMarkdown, renderPlainText } from "../../src/lib/markdown.ts";

describe("Markdown (yalnız yönetici metinleri)", () => {
  it("ham HTML'yi çalıştırmaz", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">', 3);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("tehlikeli bağlantı şemalarını reddeder", () => {
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "vbscript:x", "data:text/html,<b>x</b>"]) {
      expect(renderMarkdown(`[tıkla](${href})`, 3)).not.toContain("href=");
    }
  });

  it("dış bağlantıları yeni sekmede ve güvenli açar, iç bağlantılara dokunmaz", () => {
    expect(renderMarkdown("[YouTube](https://www.youtube.com)", 3)).toContain(
      'href="https://www.youtube.com" target="_blank" rel="noopener noreferrer"',
    );
    expect(renderMarkdown("[Kitaplar](/yayinlar)", 3)).toBe('<p><a href="/yayinlar">Kitaplar</a></p>\n');
  });

  it("resim sözdizimini işlemez", () => {
    expect(renderMarkdown("![x](https://ornek.com/a.png)", 3)).not.toContain("<img");
  });

  it("metnin en büyük başlığı, hangi işaretle yazılmış olursa olsun, sayfadaki yerinin bir altına yerleşir", () => {
    // Sayfa başlığının (h1) hemen altındaki metin: "#" de "##" de h2 olur, alt başlıklar ona göre iner.
    expect(renderMarkdown("# Başlık", 2)).toBe("<h2>Başlık</h2>\n");
    expect(renderMarkdown("## Başlık\n\nmetin\n\n### Alt", 2)).toBe("<h2>Başlık</h2>\n<p>metin</p>\n<h3>Alt</h3>\n");
    // Bir bölüm başlığının (h2) altındaki metin.
    expect(renderMarkdown("## Başlık\n\n### Alt", 3)).toBe("<h3>Başlık</h3>\n<h4>Alt</h4>\n");
    expect(renderMarkdown("Başlık\n===\n\nAlt\n---", 4)).toBe("<h4>Başlık</h4>\n<h5>Alt</h5>\n");
    // En çok h6.
    expect(renderMarkdown("# a\n\n## b\n\n### c\n\n#### d\n\n##### e\n\n###### f", 3)).toBe(
      "<h3>a</h3>\n<h4>b</h4>\n<h5>c</h5>\n<h6>d</h6>\n<h6>e</h6>\n<h6>f</h6>\n",
    );
    // Başlıksız metin değişmez.
    expect(renderMarkdown("Yalnız **metin**.", 2)).toBe("<p>Yalnız <strong>metin</strong>.</p>\n");
  });

  it("metnin kendi içinde atladığı düzey de kapanır: bir başlık öncekinden en çok bir düzey aşağıda olur", () => {
    const html = renderMarkdown("## Bölüm\n\n#### Ayrıntı\n\n## İkinci\n\n> ###### Alıntıdaki başlık", 2);
    expect(html).toBe(
      "<h2>Bölüm</h2>\n<h3>Ayrıntı</h3>\n<h2>İkinci</h2>\n<blockquote>\n<h3>Alıntıdaki başlık</h3>\n</blockquote>\n",
    );
    // Sonradan gelen daha büyük başlık da metnin en üst düzeyine yerleşir.
    expect(renderMarkdown("### Önce küçük\n\n# Sonra büyük\n\n## Orta", 2)).toBe(
      "<h2>Önce küçük</h2>\n<h2>Sonra büyük</h2>\n<h3>Orta</h3>\n",
    );
  });

  it("öğrenci metnini hiçbir biçimlendirme yorumlamadan gösterir", () => {
    expect(renderPlainText("**kalın** <b>x</b>\nikinci satır\n\nyeni paragraf")).toBe(
      "<p>**kalın** &lt;b&gt;x&lt;/b&gt;<br>ikinci satır</p><p>yeni paragraf</p>",
    );
    expect(escapeHtml(`"'<>&`)).toBe("&quot;&#39;&lt;&gt;&amp;");
  });

  it("işaretleri atarak düz metin üretir", () => {
    expect(markdownToText("## Başlık\n\n- **Ana düşünce** [video](https://x.y)\n1. `kod`")).toBe(
      "Başlık Ana düşünce video kod",
    );
  });

  it("düz metinde sayfada görünen yazı kalır: işaret sayılmayan * ve _, adresinde parantez olan bağlantı", () => {
    const cases: [string, string][] = [
      ["[Vikipedi](https://tr.wikipedia.org/wiki/Paragraf_(dil_bilgisi)) okuyun.", "Vikipedi okuyun."],
      ["[Fiil](https://tr.wikipedia.org/wiki/Fiil_(dilbilgisi))", "Fiil"],
      ["5 * 3 * 2 = 30", "5 * 3 * 2 = 30"],
      ["a_b_c ve snake_case_ad", "a_b_c ve snake_case_ad"],
      ["Boşluğa ___ gelir.", "Boşluğa ___ gelir."],
      ["Birinci boşluğa ___, ikinciye ___ gelir.", "Birinci boşluğa ___, ikinciye ___ gelir."],
      ["**kalın** _eğik_ ~~çizili~~ ***ikisi*** __alt__", "kalın eğik çizili ikisi alt"],
      ["Kaçış: \\*yıldız\\* ve &amp; işareti", "Kaçış: *yıldız* ve & işareti"],
      ["Satır bir\nsatır iki", "Satır bir satır iki"],
      ["```\nkod blok\n```\nsonra metin", "sonra metin"],
      ["> alıntı\n\n1) birinci\n2) ikinci", "alıntı birinci ikinci"],
      ["| a | b |\n|---|---|\n| 1 | 2 |", "a b 1 2"],
    ];
    for (const [source, text] of cases) expect(markdownToText(source), source).toBe(text);
  });

  it("bağlantıya çevrilmeyen güvensiz yazı özette de sayfadaki gibi görünür", () => {
    const source = "[güvensiz](javascript:alert(1))";
    expect(renderMarkdown(source, 3)).not.toContain("href=");
    expect(renderMarkdown(source, 3)).toContain("[güvensiz](javascript:alert(1))");
    expect(markdownToText(source)).toBe("[güvensiz](javascript:alert(1))");
  });
});
