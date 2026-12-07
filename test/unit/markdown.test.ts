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
});
