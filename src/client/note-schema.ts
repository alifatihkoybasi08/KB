// Ders notu düzenleyicisinin belge şeması (ProseMirror). Şema, sunucunun sakladığı sınırlı HTML ile birebir aynıdır
// (src/shared/notes.ts): düzenleyicide yalnız sitedeki defterde gösterilebilecek biçimler oluşabilir. Yapıştırılan
// metin bu şemaya göre okunur; şemada olmayan her şey (yazı tipi, boyut, satır içi stil...) kendiliğinden düşer.
import { DOMSerializer, type Node as PMNode, Schema } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { isNoteImageKey, NOTE_CLASSES, NOTE_LIMITS, sanitizeNoteHtml } from "../shared/notes.ts";

function centered(dom: HTMLElement): boolean {
  return dom.classList.contains(NOTE_CLASSES.center);
}

function intAttribute(dom: HTMLElement, name: string, max: number): number | null {
  const value = dom.getAttribute(name);
  if (!value || !/^\s*\d{1,5}\s*$/.test(value)) return null;
  const number = Number(value);
  return number >= 1 && number <= max ? number : null;
}

function altText(dom: HTMLElement): string {
  return (dom.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_LIMITS.imageAltMax);
}

const ORDERED_TYPES = new Set(["a", "A", "i", "I"]);

const tables = tableNodes({ tableGroup: "block", cellContent: "block+", cellAttributes: {} });

/** mediaBase: görsellerin adresinin başı (ör. "/medya/"); anahtar sonuna eklenir. */
export function createNoteSchema(mediaBase: string): Schema {
  return new Schema({
    nodes: {
      doc: { content: "block+" },
      // Paragraf "block" grubunun ilk üyesidir: boş belgeye ve yeni satıra paragraf gelir.
      paragraph: {
        content: "inline*",
        group: "block",
        attrs: { center: { default: false } },
        parseDOM: [{ tag: "p", getAttrs: (dom) => ({ center: centered(dom) }) }],
        toDOM: (node) => ["p", node.attrs.center ? { class: NOTE_CLASSES.center } : {}, 0],
      },
      heading: {
        content: "inline*",
        group: "block",
        defining: true,
        attrs: { level: { default: 2 }, center: { default: false } },
        // h1 ve h5-h6 sunucudaki gibi h2 ve h4 olur (yapıştırılan Word başlıklarını word-paste.ts kaydırır).
        parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
          tag: `h${level}`,
          getAttrs: (dom: HTMLElement) => ({ level: Math.min(4, Math.max(2, level)), center: centered(dom) }),
        })),
        toDOM: (node) => [`h${node.attrs.level}`, node.attrs.center ? { class: NOTE_CLASSES.center } : {}, 0],
      },
      blockquote: {
        content: "block+",
        group: "block",
        defining: true,
        parseDOM: [{ tag: "blockquote" }],
        toDOM: () => ["blockquote", 0],
      },
      horizontal_rule: {
        group: "block",
        parseDOM: [{ tag: "hr" }],
        toDOM: () => ["hr"],
      },
      bullet_list: {
        content: "list_item+",
        group: "block",
        parseDOM: [{ tag: "ul" }],
        toDOM: () => ["ul", 0],
      },
      ordered_list: {
        content: "list_item+",
        group: "block",
        attrs: { order: { default: 1 }, kind: { default: null } },
        parseDOM: [
          {
            tag: "ol",
            getAttrs: (dom) => {
              const start = dom.getAttribute("start");
              const order = start && /^\d{1,4}$/.test(start.trim()) ? Number(start) : 1;
              const type = dom.getAttribute("type") ?? "";
              return { order, kind: ORDERED_TYPES.has(type) ? type : null };
            },
          },
        ],
        toDOM: (node) => {
          const attrs: Record<string, string> = {};
          if (node.attrs.order !== 1) attrs.start = String(node.attrs.order);
          if (node.attrs.kind) attrs.type = String(node.attrs.kind);
          return ["ol", attrs, 0];
        },
      },
      list_item: {
        content: "paragraph block*",
        defining: true,
        parseDOM: [{ tag: "li" }],
        toDOM: () => ["li", 0],
      },
      ...tables,
      text: { group: "inline" },
      // Resim: anahtarı (key) depodaki dosyasıdır. Yüklenirken anahtarı yoktur; upload, yüklemenin kimliğidir.
      image: {
        inline: true,
        group: "inline",
        draggable: true,
        atom: true,
        attrs: {
          key: { default: null },
          width: { default: null },
          height: { default: null },
          alt: { default: "" },
          upload: { default: null },
        },
        parseDOM: [
          {
            tag: "img[data-gorsel]",
            getAttrs: (dom) => {
              const key = (dom.getAttribute("data-gorsel") ?? "").trim();
              if (!isNoteImageKey(key)) return false;
              return {
                key,
                width: intAttribute(dom, "width", 4000),
                height: intAttribute(dom, "height", 4000),
                alt: altText(dom),
              };
            },
          },
          {
            tag: "img[data-yukle]",
            getAttrs: (dom) => {
              const upload = dom.getAttribute("data-yukle") ?? "";
              if (!/^[a-z0-9]{1,40}$/.test(upload)) return false;
              return {
                upload,
                width: intAttribute(dom, "width", 4000),
                height: intAttribute(dom, "height", 4000),
                alt: altText(dom),
              };
            },
          },
        ],
        toDOM: (node) => {
          const attrs: Record<string, string> = { alt: String(node.attrs.alt ?? "") };
          if (node.attrs.key) {
            attrs.src = mediaBase + String(node.attrs.key);
            attrs["data-gorsel"] = String(node.attrs.key);
          } else if (node.attrs.upload) {
            attrs["data-yukle"] = String(node.attrs.upload);
          }
          if (node.attrs.width && node.attrs.height) {
            attrs.width = String(node.attrs.width);
            attrs.height = String(node.attrs.height);
          }
          return ["img", attrs];
        },
      },
      hard_break: {
        inline: true,
        group: "inline",
        selectable: false,
        parseDOM: [{ tag: "br" }],
        toDOM: () => ["br"],
      },
    },
    // Sıra, iç içe yazılışın sırasıdır (dıştan içe).
    marks: {
      strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
      em: { parseDOM: [{ tag: "em" }, { tag: "i" }, { tag: "cite" }, { tag: "dfn" }], toDOM: () => ["em", 0] },
      underline: { parseDOM: [{ tag: "u" }, { tag: "ins" }], toDOM: () => ["u", 0] },
      strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["s", 0] },
      sub: { group: "script", excludes: "script", parseDOM: [{ tag: "sub" }], toDOM: () => ["sub", 0] },
      sup: { group: "script", excludes: "script", parseDOM: [{ tag: "sup" }], toDOM: () => ["sup", 0] },
      highlight: { parseDOM: [{ tag: "mark" }], toDOM: () => ["mark", 0] },
      accent: {
        parseDOM: [{ tag: `span.${NOTE_CLASSES.accent}` }],
        toDOM: () => ["span", { class: NOTE_CLASSES.accent }, 0],
      },
    },
  });
}

/**
 * Belgeyi sunucunun saklayacağı HTML'e çevirir. Resimler yalnız anahtarıyla yazılır (adres sayfada eklenir); yüklenmesi
 * bitmemiş resim yazılmaz. Sonuç sunucudaki temizleyiciden geçirilir: kaydedilen metin bununla aynıdır.
 */
export function serializeNote(schema: Schema, doc: PMNode): { html: string; images: number } {
  const nodes = DOMSerializer.nodesFromSchema(schema);
  const serializer = new DOMSerializer(
    {
      ...nodes,
      image: (node) => {
        // Yüklenmesi bitmemiş resim boş bir span olur; temizleyici sınıfsız span'ı yazmaz.
        if (!node.attrs.key) return ["span"];
        const attrs: Record<string, string> = { "data-gorsel": String(node.attrs.key) };
        if (node.attrs.width && node.attrs.height) {
          attrs.width = String(node.attrs.width);
          attrs.height = String(node.attrs.height);
        }
        attrs.alt = String(node.attrs.alt ?? "");
        return ["img", attrs];
      },
    },
    DOMSerializer.marksFromSchema(schema),
  );
  const container = document.createElement("div");
  container.appendChild(serializer.serializeFragment(doc.content));
  const clean = sanitizeNoteHtml(container.innerHTML);
  return { html: clean.html, images: clean.images.length };
}
