// Markdown -> HTML. Yalnız yöneticinin yazdığı metinler (cevaplar, kitap tanıtımları, biyografi) Markdown
// olarak işlenir; öğrenci metinleri hiçbir zaman Markdown/HTML olarak yorumlanmaz (renderPlainText).
//
// Güvenlik: ham HTML kapalı (html: false), resim sözdizimi kapalı (görseller ayrı yüklenir),
// bağlantılar markdown-it'in güvenli şema denetiminden geçer (javascript:, data: vb. reddedilir) ve
// dış bağlantılar yeni sekmede "noopener noreferrer" ile açılır.
import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, linkify: true, typographer: false, breaks: true });
md.disable(["image"]);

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

// Sayfada tek <h1> bulunur: metindeki başlıklar iki kademe aşağı kaydırılır (# -> h3, en çok h6).
const shiftHeading: NonNullable<typeof md.renderer.rules.heading_open> = (tokens, idx, options, _env, self) => {
  const token = tokens[idx];
  if (token) {
    const level = Math.min(6, Number(token.tag.slice(1)) + 2);
    token.tag = `h${level}`;
  }
  return self.renderToken(tokens, idx, options);
};
md.renderer.rules.heading_open = shiftHeading;
md.renderer.rules.heading_close = (tokens, idx, options, _env, self) => {
  const token = tokens[idx];
  if (token) token.tag = `h${Math.min(6, Number(token.tag.slice(1)) + 2)}`;
  return self.renderToken(tokens, idx, options);
};

export function renderMarkdown(source: string): string {
  return md.render(source);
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

/** Markdown işaretlerini atarak düz metin üretir (özet, meta açıklaması, arama için). */
export function markdownToText(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
