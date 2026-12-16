import { describe, expect, it } from "vitest";
import { escapeHtml, markdownToText, renderMarkdown, renderPlainText } from "../../src/lib/markdown.ts";

describe("Markdown (yalnız yönetici metinleri)", () => {
  it("ham HTML'yi çalıştırmaz", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("tehlikeli bağlantı şemalarını reddeder", () => {
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "vbscript:x", "data:text/html,<b>x</b>"]) {
      expect(renderMarkdown(`[tıkla](${href})`)).not.toContain("href=");
    }
  });

  it("dış bağlantıları yeni sekmede ve güvenli açar, iç bağlantılara dokunmaz", () => {
    expect(renderMarkdown("[YouTube](https://www.youtube.com)")).toContain(
      'href="https://www.youtube.com" target="_blank" rel="noopener noreferrer"',
    );
    expect(renderMarkdown("[Kitaplar](/yayinlar)")).toBe('<p><a href="/yayinlar">Kitaplar</a></p>\n');
  });

  it("resim sözdizimini işlemez ve başlıkları sayfanın tek h1'ini bozmayacak şekilde kaydırır", () => {
    expect(renderMarkdown("![x](https://ornek.com/a.png)")).not.toContain("<img");
    expect(renderMarkdown("# Başlık")).toBe("<h3>Başlık</h3>\n");
    expect(renderMarkdown("##### Başlık")).toBe("<h6>Başlık</h6>\n");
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
    expect(renderMarkdown(source)).not.toContain("href=");
    expect(renderMarkdown(source)).toContain("[güvensiz](javascript:alert(1))");
    expect(markdownToText(source)).toBe("[güvensiz](javascript:alert(1))");
  });
});
