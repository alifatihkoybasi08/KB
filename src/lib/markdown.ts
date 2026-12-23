// Markdown -> HTML. Yalnız yöneticinin yazdığı metinler (cevaplar, kitap tanıtımları, biyografi) Markdown
// olarak işlenir; öğrenci metinleri hiçbir zaman Markdown/HTML olarak yorumlanmaz (renderPlainText).
//
// Güvenlik: ham HTML kapalı (html: false), resim sözdizimi kapalı (görseller ayrı yüklenir),
// bağlantılar markdown-it'in güvenli şema denetiminden geçer (javascript:, data: vb. reddedilir) ve
// dış bağlantılar yeni sekmede "noopener noreferrer" ile açılır.
//
// Markdown'da olmayan tek ek, altı çizili yazıdır: "++metin++" (src/shared/markup.ts).
import MarkdownIt from "markdown-it";
import { underlineAt } from "../shared/markup.ts";
import { keepSuffixesWhole } from "../shared/text.ts";

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: true });
md.disable(["image"]);

// "++metin++" -> <u>metin</u>. Kod parçalarından (`…`) sonra denenir: kodun içindeki "++" olduğu gibi kalır. İçindeki
// kalın, italik ve bağlantı işaretleri de işlenir.
md.inline.ruler.after("backticks", "underline", (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x2b /* + */) return false;
  const found = underlineAt(state.src, state.pos);
  if (!found || found.after > state.posMax) return false;
  if (!silent) {
    const max = state.posMax;
    state.push("underline_open", "u", 1);
    state.pos = found.start;
    state.posMax = found.end;
    state.md.inline.tokenize(state);
    state.push("underline_close", "u", -1);
    state.posMax = max;
  }
  state.pos = found.after;
  return true;
});

// Eklerin başındaki çizgi ("-mez", "-lık") satır sonunda ekinden ayrılmaz. Adresin kendisi yazılmış bağlantıya
// dokunulmaz: yazısı kopyalanınca da çalışan bir adres kalmalı.
md.renderer.rules.text = (tokens, idx) => {
  const html = md.utils.escapeHtml(tokens[idx]?.content ?? "");
  const before = tokens[idx - 1];
  return before?.type === "link_open" && before.info === "auto" ? html : keepSuffixesWhole(html);
};

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx];
  if (token) {
    const href = String(token.attrGet("href") ?? "");
    if (/^https?:\/\//i.test(href)) {
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    }
  }
  return self.renderToken(tokens, idx, options);
};

/**
 * Metnin en üst başlıklarının sayfadaki düzeyi: metin sayfanın neresinde duruyorsa ondan bir alt düzey. Sayfanın
 * başlığının (h1) hemen altındaki metin 2, bir bölüm başlığının (h2) altındaki 3, onun da altındaki 4.
 */
export type HeadingTop = 2 | 3 | 4;

/**
 * Yöneticinin Markdown metnini HTML'e çevirir. Sayfada tek <h1> bulunur ve başlık düzeyleri atlanmaz (ekran
 * okuyucular sayfayı başlıklardan gezer): metnin en büyük başlığı, hangi işaretle yazılmış olursa olsun ("#" ya da
 * "##") `top` düzeyine yerleşir, diğerleri ona göre aşağı iner (en çok h6). Metnin kendisinde atlanan düzey de
 * kapanır: bir başlık, kendinden önceki başlıktan en çok bir düzey aşağıda olur ("##" ardından "####" gelirse ikincisi
 * bir alt düzeye yerleşir).
 */
export function renderMarkdown(source: string, top: HeadingTop): string {
  const env = {};
  const tokens = md.parse(source, env);
  let highest = 7;
  for (const token of tokens) {
    if (token.type === "heading_open") highest = Math.min(highest, Number(token.tag.slice(1)));
  }
  const shift = top - highest;
  // Başlıklar iç içe olmaz: her kapanış, son açılan başlığın düzeyini alır.
  let previous = top - 1;
  for (const token of tokens) {
    if (token.type === "heading_open") {
      previous = Math.min(6, Number(token.tag.slice(1)) + shift, previous + 1);
      token.tag = `h${previous}`;
    } else if (token.type === "heading_close") {
      token.tag = `h${previous}`;
    }
  }
  return md.renderer.render(tokens, md.options, env);
}

/** Satır içi Markdown (paragraf sarmalı olmadan): kısa açıklamalar için. */
export function renderMarkdownInline(source: string): string {
  return md.renderInline(source);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Düz metni paragraflara ve satır sonlarına çevirir; hiçbir biçimlendirme yorumlanmaz. */
export function renderPlainText(source: string): string {
  return source
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * Markdown işaretlerini atarak düz metin üretir (özet, meta açıklaması, arama için). Metin sayfayı çizen ayrıştırıcıdan
 * çıkarılır, sayfada görünenle aynıdır: bağlantının yalnız yazısı kalır (adresinde parantez olsa da), işaret sayılmayan
 * "*" ve "_" olduğu gibi durur ("5 * 3 * 2", "a_b_c", boşluk doldurmadaki "___"), güvensiz olduğu için bağlantıya
 * çevrilmeyen yazı da sayfadaki gibi görünür. Çitli kod blokları (```) özete girmez.
 */
export function markdownToText(source: string): string {
  const parts: string[] = [];
  for (const token of md.parse(source, {})) {
    if (token.type === "inline") {
      for (const child of token.children ?? []) {
        if (child.type === "text" || child.type === "code_inline") parts.push(child.content);
        else if (child.type === "softbreak" || child.type === "hardbreak") parts.push(" ");
      }
      parts.push(" ");
    } else if (token.type === "code_block") {
      parts.push(` ${token.content} `);
    }
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}
