// Yapıştırılan HTML'i (Word, Google Dokümanlar, LibreOffice, web sayfası) not düzenleyicisinin şemasına uyan sade
// HTML'e çevirir (src/client/note-schema.ts). Biçim, adına değil görünüşüne göre okunur:
//
//   * kalın, eğik, altı çizili, üstü çizili, alt ve üst simge etiketten ya da stilden (font-weight: 700...) gelir;
//   * renkli yazı (siyah ve gri dışı her renk) "kırmızı kalem", arka plan rengi ve Word'ün vurgusu fosforlu kalem olur;
//   * ortalanmış paragraf ortalanmış kalır; yazı tipi, boyut, satır aralığı ve diğer stiller atılır;
//   * Word'ün sahte listeleri (mso-list stilli paragraflar ve "1." gibi elle yazılmış imleri) gerçek listeye çevrilir;
//   * başlıklar kaydırılır: belgedeki en üst düzey (Word'de "Konu Başlığı" ya da "Başlık 1") notta h2 olur;
//   * Word'ün "Alıntı" paragrafları alıntı olur; arka arkaya boş satırlar teke iner.
//
// Resimler: data: adresli resim yüklenmek üzere işaretlenir (data-yukle). Word masaüstünden kopyalanan resmin adresi
// bilgisayardaki geçici bir dosyadır (file://) ve tarayıcı onu okuyamaz; aynı resim panodaki RTF kopyasında
// onaltılık olarak durur (rtfImages). Sayılar tutarsa resimler oradan alınır, tutmazsa resim atlanır ve sayılır.
//
// Yapıştırılan HTML yalnız DOMParser ile ayrıştırılır: tarayıcı, stil içeren HTML'i sayfaya bağlı bir belgede
// ayrıştırınca sıkı CSP'ye takılır (konsola hata düşer). Çıktıda stil özniteliği yoktur.
import { NOTE_CLASSES, NOTE_LIMITS } from "../shared/notes.ts";

export interface PastedImage {
  id: string;
  /** data: adresi (yüklenmeden önce önizleme için de kullanılır). */
  dataUrl: string;
}

export interface ConvertedPaste {
  html: string;
  images: PastedImage[];
  /** Alınamayan resim sayısı (bilgisayardaki ya da başka sitedeki adres). */
  dropped: number;
}

let counter = 0;

/** Yüklemenin kimliği: harf ve rakam (şemadaki data-yukle kuralı). */
export function uploadId(): string {
  counter += 1;
  return `y${Date.now().toString(36)}${counter.toString(36)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// RTF'deki resimler

/** `{` konumundaki grubun bittiği yerin bir sonrası (kaçışlı ayraçlar \{ \} sayılmaz). */
function groupEnd(rtf: string, start: number): number {
  let depth = 0;
  for (let index = start; index < rtf.length; index += 1) {
    const char = rtf[index];
    if (char === "\\") {
      index += 1;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return rtf.length;
}

export interface RtfImage {
  type: "image/png" | "image/jpeg";
  hex: string;
}

/**
 * RTF'deki resimler, belgedeki sırayla. Word her resmi iki kez yazar: asıl resim (\shppict) ve eski programlar için
 * yedeği (\nonshppict); yedekler atlanır. Tarayıcının gösteremediği biçimler (EMF, WMF: grafik, SmartArt) null'dır.
 */
export function rtfImages(rtf: string): (RtfImage | null)[] {
  const images: (RtfImage | null)[] = [];
  let index = 0;
  for (;;) {
    const pict = rtf.indexOf("{\\pict", index);
    if (pict === -1) break;
    const end = groupEnd(rtf, pict);
    index = end;
    // Yedek mi: içinde bulunduğu grup \nonshppict ile mi başlıyor?
    const before = rtf.lastIndexOf("{\\nonshppict", pict);
    if (before !== -1 && groupEnd(rtf, before) > pict) continue;
    let body = "";
    // İç gruplar ({\*\blipuid ...}, {\*\picprop ...}) atılır; geriye denetim sözcükleri ve onaltılık veri kalır.
    for (let cursor = pict + 1; cursor < end - 1; ) {
      const char = rtf[cursor] as string;
      if (char === "{") {
        cursor = groupEnd(rtf, cursor);
      } else {
        body += char;
        cursor += 1;
      }
    }
    const type = /\\pngblip\b/.test(body) ? "image/png" : /\\jpegblip\b/.test(body) ? "image/jpeg" : null;
    const hex = body.replace(/\\[a-zA-Z]+-?\d* ?/g, "").replace(/[^0-9a-fA-F]/g, "");
    images.push(type && hex.length >= 16 && hex.length % 2 === 0 ? { type, hex } : null);
  }
  return images;
}

/** Onaltılık resim verisi -> data: adresi. */
export function hexToDataUrl(image: RtfImage): string {
  let binary = "";
  for (let index = 0; index < image.hex.length; index += 2) {
    binary += String.fromCharCode(Number.parseInt(image.hex.slice(index, index + 2), 16));
  }
  return `data:${image.type};base64,${btoa(binary)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Stil okuma

type Style = Map<string, string>;

const STYLE_PROPERTIES = new Set([
  "font-weight",
  "font-style",
  "text-decoration",
  "text-decoration-line",
  "color",
  "background",
  "background-color",
  "mso-highlight",
  "vertical-align",
  "text-align",
  "display",
  "mso-hide",
  "mso-list",
  "page-break-before",
  "page-break-after",
]);

function parseDeclarations(text: string, into: Style): void {
  for (const part of text.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    if (!STYLE_PROPERTIES.has(name)) continue;
    into.set(
      name,
      part
        .slice(colon + 1)
        .replace(/!important/i, "")
        .trim()
        .toLowerCase(),
    );
  }
}

interface Rule {
  selectors: string[];
  style: Style;
}

/** <style> içeriğindeki kurallar (Word'ün sınıf stilleri). @ kuralları (@list, @page, @font-face) atlanır. */
function parseStylesheet(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--|-->/g, "");
  const rules: Rule[] = [];
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("{", index);
    if (open === -1) break;
    let depth = 1;
    let cursor = open + 1;
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === "{") depth += 1;
      else if (text[cursor] === "}") depth -= 1;
      cursor += 1;
    }
    let prelude = text.slice(index, open);
    prelude = prelude.slice(prelude.lastIndexOf(";") + 1).trim();
    const body = text.slice(open + 1, cursor - 1);
    index = cursor;
    if (!prelude || prelude.startsWith("@")) continue;
    const style: Style = new Map();
    parseDeclarations(body, style);
    if (style.size === 0) continue;
    rules.push({ selectors: prelude.split(",").map((selector) => selector.trim()), style });
  }
  return rules;
}

/** Her öğenin stili: önce stil sayfasındaki kurallar (sırayla), sonra öğenin kendi style özniteliği. */
function computeStyles(doc: Document): WeakMap<Element, Style> {
  const styles = new WeakMap<Element, Style>();
  const styleOf = (element: Element): Style => {
    let style = styles.get(element);
    if (!style) {
      style = new Map();
      styles.set(element, style);
    }
    return style;
  };
  for (const sheet of Array.from(doc.querySelectorAll("style"))) {
    for (const rule of parseStylesheet(sheet.textContent ?? "")) {
      for (const selector of rule.selectors) {
        let matches: Element[];
        try {
          matches = Array.from(doc.body.querySelectorAll(selector));
        } catch {
          continue;
        }
        for (const element of matches) {
          const style = styleOf(element);
          for (const [name, value] of rule.style) style.set(name, value);
        }
      }
    }
  }
  for (const element of Array.from(doc.body.querySelectorAll("[style]"))) {
    parseDeclarations(element.getAttribute("style") ?? "", styleOf(element));
  }
  return styles;
}

// ---------------------------------------------------------------------------------------------------------------
// Renkler

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  windowtext: [0, 0, 0],
  white: [255, 255, 255],
  window: [255, 255, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  darkgray: [169, 169, 169],
  darkgrey: [169, 169, 169],
  lightgray: [211, 211, 211],
  lightgrey: [211, 211, 211],
  red: [255, 0, 0],
  darkred: [139, 0, 0],
  maroon: [128, 0, 0],
  crimson: [220, 20, 60],
  firebrick: [178, 34, 34],
  orange: [255, 165, 0],
  darkorange: [255, 140, 0],
  yellow: [255, 255, 0],
  olive: [128, 128, 0],
  lime: [0, 255, 0],
  green: [0, 128, 0],
  darkgreen: [0, 100, 0],
  teal: [0, 128, 128],
  aqua: [0, 255, 255],
  cyan: [0, 255, 255],
  blue: [0, 0, 255],
  navy: [0, 0, 128],
  darkblue: [0, 0, 139],
  purple: [128, 0, 128],
  fuchsia: [255, 0, 255],
  magenta: [255, 0, 255],
  brown: [165, 42, 42],
  pink: [255, 192, 203],
  darkcyan: [0, 139, 139],
  darkmagenta: [139, 0, 139],
};

function parseColor(value: string): [number, number, number] | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})\b/.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((char) => char + char).join("") : hex;
    return [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)/.exec(text);
  if (rgb) {
    const alpha = rgb[4];
    if (alpha !== undefined && Number.parseFloat(alpha) === 0) return null;
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return NAMED_COLORS[text] ?? null;
}

/** Yazı rengi: siyah, gri ve beyaz dışında bir renk mi (doygunluğu yeterli ve çok açık değil). */
function isColored(value: string): boolean {
  const color = parseColor(value);
  if (!color) return false;
  const max = Math.max(...color);
  const min = Math.min(...color);
  return max >= 64 && (max - min) / max >= 0.35 && min < 230;
}

/** Arka plan rengi: beyaz ya da saydam değilse fosforlu kalem. background kısa yazımındaki renk de okunur. */
function isHighlight(value: string): boolean {
  const text = value.trim().toLowerCase();
  if (!text || text === "none" || text === "transparent" || text === "auto" || text === "inherit") return false;
  const token = text.match(/#[0-9a-f]{3,6}\b|rgba?\([^)]*\)|\b[a-z]+\b/g) ?? [];
  for (const part of token) {
    const color = parseColor(part);
    if (color) return Math.min(...color) < 235;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Dönüştürme

interface Inline {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  script: "sub" | "sup" | null;
  highlight: boolean;
  accent: boolean;
  link: boolean;
  heading: boolean;
}

const PLAIN: Inline = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  script: null,
  highlight: false,
  accent: false,
  link: false,
  heading: false,
};

/** İçeriğiyle atılan öğeler. */
const DROP = new Set([
  "script",
  "style",
  "meta",
  "link",
  "title",
  "head",
  "xml",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "select",
  "textarea",
  "input",
  "button",
  "canvas",
  "video",
  "audio",
  "map",
  "frame",
  "frameset",
]);

/** Paragraf gibi okunan bloklar. */
const TEXT_BLOCKS = new Set(["p", "pre", "address", "dt", "dd", "figcaption", "caption", "summary", "legend"]);

/** İçi okunan, kendisi yazılmayan kapsayıcılar. */
const CONTAINERS = new Set([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "nav",
  "figure",
  "dl",
  "details",
  "fieldset",
  "form",
  "center",
  "body",
  "tbody",
  "thead",
  "tfoot",
]);

const WORD_QUOTES = new Set(["msoquote", "msointensequote"]);

interface Context {
  doc: Document;
  styles: WeakMap<Element, Style>;
  headingShift: number;
  images: PastedImage[];
  /** Word'ün bilgisayardaki resimleri için RTF'den alınan veriler (sırayla); sayı tutmazsa null. */
  rtf: (RtfImage | null)[] | null;
  rtfIndex: number;
  dropped: number;
  implicit: WeakSet<Element>;
  quotes: WeakSet<Element>;
}

function styleOf(ctx: Context, element: Element): Style | undefined {
  return ctx.styles.get(element);
}

function hasClass(element: Element, names: Set<string>): boolean {
  return Array.from(element.classList).some((name) => names.has(name.toLowerCase()));
}

/** Öğenin satır içi biçime etkisi. */
function inlineFor(ctx: Context, element: Element, parent: Inline): Inline {
  const tag = element.localName;
  const next: Inline = { ...parent };
  if (tag === "b" || tag === "strong") next.bold = true;
  else if (tag === "i" || tag === "em" || tag === "cite" || tag === "dfn" || tag === "var") next.italic = true;
  else if (tag === "u" || tag === "ins") next.underline = true;
  else if (tag === "s" || tag === "strike" || tag === "del") next.strike = true;
  else if (tag === "sub" || tag === "sup") next.script = tag;
  else if (tag === "mark") next.highlight = true;
  else if (tag === "a") next.link = true;
  else if (tag === "span" && element.classList.contains(NOTE_CLASSES.accent)) next.accent = true;
  if (tag === "font") {
    const color = element.getAttribute("color");
    if (color && !next.link && !next.heading) next.accent = isColored(color);
  }
  const style = styleOf(ctx, element);
  if (!style) return next;
  const weight = style.get("font-weight");
  if (weight) {
    const number = Number(weight);
    next.bold = weight === "bold" || weight === "bolder" || (Number.isFinite(number) && number >= 600);
  }
  const fontStyle = style.get("font-style");
  if (fontStyle) next.italic = fontStyle === "italic" || fontStyle.startsWith("oblique");
  const decoration = style.get("text-decoration-line") ?? style.get("text-decoration");
  if (decoration) {
    if (decoration.includes("none")) {
      next.underline = false;
      next.strike = false;
    }
    if (decoration.includes("underline")) next.underline = true;
    if (decoration.includes("line-through")) next.strike = true;
  }
  const align = style.get("vertical-align");
  if (align === "super") next.script = "sup";
  else if (align === "sub") next.script = "sub";
  else if (align === "baseline") next.script = null;
  const color = style.get("color");
  if (color && !next.link && !next.heading) next.accent = isColored(color);
  // Arka plan yalnız satır içi öğelerde fosforlu kalemdir (tablo hücresinin ya da paragrafın zemini değil).
  if (!TEXT_BLOCKS.has(tag) && !CONTAINERS.has(tag) && !/^(?:h[1-6]|li|td|th|tr|table|ul|ol|blockquote)$/.test(tag)) {
    const highlight = style.get("mso-highlight") ?? style.get("background-color") ?? style.get("background");
    if (highlight) next.highlight = isHighlight(highlight);
  }
  return next;
}

function isHidden(style: Style | undefined): boolean {
  return style?.get("display") === "none" || style?.get("mso-hide") === "all";
}

/** Word liste paragrafı: { liste kimliği, düzey } ya da null. */
function wordListInfo(style: Style | undefined): { list: string; level: number } | null {
  const value = style?.get("mso-list");
  if (!value || value.includes("ignore")) return null;
  const match = /\b(l\d+)\s+level(\d+)/.exec(value);
  return match ? { list: match[1] as string, level: Math.min(9, Number(match[2])) } : null;
}

function isListMarker(style: Style | undefined): boolean {
  return Boolean(style?.get("mso-list")?.includes("ignore"));
}

/** Metni, biçimine uygun etiketlere sararak yazar (sıra şemadaki gibi: dıştan içe). */
function appendText(target: Element, text: string, inline: Inline): void {
  if (!text) return;
  let node: Node = document.createTextNode(text);
  const wrap = (tag: string, className?: string) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.appendChild(node);
    node = element;
  };
  if (inline.accent && !inline.heading) wrap("span", NOTE_CLASSES.accent);
  if (inline.highlight) wrap("mark");
  if (inline.script) wrap(inline.script);
  if (inline.strike) wrap("s");
  if (inline.underline && !inline.link) wrap("u");
  if (inline.italic) wrap("em");
  if (inline.bold && !inline.heading) wrap("strong");
  target.appendChild(node);
}

/** Satır içi içeriğin yazılacağı yer: metin bloğu ya da kapsayıcıdaki örtük paragraf. */
function inlineTarget(ctx: Context, out: Element): Element {
  if (/^(?:p|h[2-4])$/.test(out.localName)) return out;
  const last = out.lastElementChild;
  if (last && ctx.implicit.has(last)) return last;
  const paragraph = document.createElement("p");
  ctx.implicit.add(paragraph);
  out.appendChild(paragraph);
  return paragraph;
}

/** Blok, kapsayıcıya eklenir (açık örtük paragraf kapanır). */
function appendBlock(out: Element, block: Element): Element {
  // Metin bloğunun içine blok gelemez: metin bloğunun kendisinden sonra eklenir.
  if (/^(?:p|h[2-4])$/.test(out.localName) && out.parentElement) {
    out.parentElement.appendChild(block);
    return block;
  }
  out.appendChild(block);
  return block;
}

function isEmptyBlock(element: Element): boolean {
  return !element.querySelector("img, br, hr, table") && (element.textContent ?? "").replace(/\s/g, "") === "";
}

function headingLevel(ctx: Context, level: number): number {
  return Math.min(4, Math.max(2, level + ctx.headingShift));
}

function convertImage(ctx: Context, element: Element, out: Element): void {
  const src = (element.getAttribute("src") ?? "").trim();
  const key = element.getAttribute("data-gorsel");
  const image = document.createElement("img");
  for (const name of ["width", "height"]) {
    const value = element.getAttribute(name);
    if (value && /^\d{1,4}$/.test(value.trim())) image.setAttribute(name, value.trim());
  }
  const alt = (element.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_LIMITS.imageAltMax);
  image.setAttribute("alt", alt);
  if (key) {
    image.setAttribute("data-gorsel", key);
  } else if (/^data:image\/(?:png|jpe?g|webp|gif|bmp);base64,/i.test(src) && src.length < 20_000_000) {
    const id = uploadId();
    ctx.images.push({ id, dataUrl: src });
    image.setAttribute("data-yukle", id);
  } else if (/^file:/i.test(src) && ctx.rtf) {
    const picture = ctx.rtf[ctx.rtfIndex];
    ctx.rtfIndex += 1;
    if (!picture) {
      ctx.dropped += 1;
      return;
    }
    const id = uploadId();
    ctx.images.push({ id, dataUrl: hexToDataUrl(picture) });
    image.setAttribute("data-yukle", id);
  } else {
    ctx.dropped += 1;
    return;
  }
  inlineTarget(ctx, out).appendChild(image);
}

/** Word'ün liste imini (1., a), •) okur: liste türü, başlangıç numarası. */
function markerInfo(marker: string): { ordered: boolean; type: string | null; start: number } {
  const text = marker.replace(/\s+/g, "");
  const decimal = /^\(?(\d{1,4})[.)]/.exec(text);
  if (decimal) return { ordered: true, type: null, start: Number(decimal[1]) };
  // Tek harfli imlerden yalnız "i." Roma rakamıdır; "c.", "d." gibileri harfli listedir.
  const roman = /^\(?([ivxlcdm]+|[IVXLCDM]+)[.)]/.exec(text)?.[1];
  if (roman && (roman.length > 1 || roman.toLowerCase() === "i")) {
    const upper = roman === roman.toUpperCase();
    return { ordered: true, type: upper ? "I" : "i", start: romanValue(roman.toLowerCase()) || 1 };
  }
  const alpha = /^\(?([a-zA-Z])[.)]/.exec(text);
  if (alpha) {
    const letter = alpha[1] as string;
    const lower = letter.toLowerCase();
    return { ordered: true, type: letter === lower ? "a" : "A", start: lower.charCodeAt(0) - 96 };
  }
  return { ordered: false, type: null, start: 1 };
}

function romanValue(text: string): number {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    const value = values[text[index] as string] ?? 0;
    const next = values[text[index + 1] as string] ?? 0;
    total += value < next ? -value : value;
  }
  return total;
}

/** Arka arkaya gelen Word liste paragraflarını iç içe gerçek listelere çevirir. */
function convertWordList(ctx: Context, run: Element[], out: Element, inline: Inline): void {
  const stack: { level: number; list: Element; ordered: boolean; item: Element | null }[] = [];
  let firstList = "";
  for (const paragraph of run) {
    const info = wordListInfo(styleOf(ctx, paragraph));
    if (!info) continue;
    const markerElement = Array.from(paragraph.querySelectorAll("[style]")).find((element) =>
      isListMarker(styleOf(ctx, element)),
    );
    const marker = markerInfo(markerElement?.textContent ?? "");
    if (info.level === 1 && firstList && info.list !== firstList) stack.length = 0;
    if (info.level === 1) firstList = info.list;
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) > info.level) stack.pop();
    const top = stack[stack.length - 1];
    if (top && top.level === info.level && top.ordered !== marker.ordered) stack.pop();
    let current = stack[stack.length - 1];
    if (!current || current.level < info.level) {
      const list = document.createElement(marker.ordered ? "ol" : "ul");
      if (marker.ordered && marker.start !== 1) list.setAttribute("start", String(marker.start));
      if (marker.ordered && marker.type) list.setAttribute("type", marker.type);
      if (current?.item) current.item.appendChild(list);
      else appendBlock(out, list);
      current = { level: info.level, list, ordered: marker.ordered, item: null };
      stack.push(current);
    }
    const item = document.createElement("li");
    const text = document.createElement("p");
    item.appendChild(text);
    current.list.appendChild(item);
    current.item = item;
    convertChildren(ctx, paragraph, text, inlineFor(ctx, paragraph, inline));
  }
}

function convertTable(ctx: Context, table: HTMLTableElement, out: Element, inline: Inline): void {
  const output = document.createElement("table");
  const body = document.createElement("tbody");
  output.appendChild(body);
  for (const row of Array.from(table.rows)) {
    const tr = document.createElement("tr");
    for (const cell of Array.from(row.cells)) {
      const td = document.createElement(cell.localName === "th" ? "th" : "td");
      for (const name of ["colspan", "rowspan"]) {
        const value = Number(cell.getAttribute(name));
        if (Number.isInteger(value) && value > 1) td.setAttribute(name, String(Math.min(value, NOTE_LIMITS.spanMax)));
      }
      convertChildren(ctx, cell, td, inlineFor(ctx, cell, inline));
      if (!td.firstChild) td.appendChild(document.createElement("p"));
      tr.appendChild(td);
    }
    if (tr.firstChild) body.appendChild(tr);
  }
  if (!body.firstChild) return;
  // İlk satırın bütün yazısı kalınsa başlık satırıdır.
  const first = body.firstElementChild;
  if (first && body.children.length > 1) {
    const cells = Array.from(first.children);
    const bold = cells.every((cell) => {
      const texts = textNodes(cell).filter((node) => (node.textContent ?? "").trim() !== "");
      return texts.length > 0 && texts.every((node) => node.parentElement?.closest("strong") !== null);
    });
    if (bold) {
      for (const cell of cells) {
        const th = document.createElement("th");
        for (const attribute of Array.from(cell.attributes)) th.setAttribute(attribute.name, attribute.value);
        for (const strong of Array.from(cell.querySelectorAll("strong"))) strong.replaceWith(...strong.childNodes);
        th.append(...cell.childNodes);
        cell.replaceWith(th);
      }
    }
  }
  appendBlock(out, output);
}

function textNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

/** Word'ün liste paragrafı: mso-list stilli p (başlıklar ve gerçek liste maddeleri değil). */
function isWordListParagraph(ctx: Context, node: Node): node is Element {
  return node instanceof Element && node.localName === "p" && wordListInfo(styleOf(ctx, node)) !== null;
}

function convertChildren(ctx: Context, source: Node, out: Element, inline: Inline, center = false): void {
  const children = Array.from(source.childNodes);
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index] as Node;
    if (isWordListParagraph(ctx, child)) {
      const run: Element[] = [child];
      let next = index + 1;
      for (; next < children.length; next += 1) {
        const candidate = children[next] as Node;
        if (isWordListParagraph(ctx, candidate)) run.push(candidate);
        else if (candidate.nodeType === Node.COMMENT_NODE) continue;
        else if (candidate.nodeType === Node.ELEMENT_NODE || (candidate.textContent ?? "").trim() !== "") break;
      }
      convertWordList(ctx, run, out, inline);
      index = next - 1;
      continue;
    }
    convertNode(ctx, child, out, inline, center);
  }
}

function convertNode(ctx: Context, node: Node, out: Element, inline: Inline, center: boolean): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    // Bloklar arasındaki boşluk (kaynağın satır sonları) yazılmaz.
    if (!/^(?:p|h[2-4])$/.test(out.localName) && !/[^\s]/.test(text) && !text.includes("\u00a0")) return;
    appendText(inlineTarget(ctx, out), text, inline);
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.localName;
  if (DROP.has(tag) || tag.startsWith("v:") || tag.startsWith("w:") || tag.startsWith("m:")) return;
  const style = styleOf(ctx, node);
  if (isHidden(style)) return;
  if (isListMarker(style)) {
    // Numaralı Word başlığının numarası metinde kalır ("1. Giriş"); liste paragraflarında im convertWordList'te okunur.
    if (inline.heading)
      appendText(inlineTarget(ctx, out), `${(node.textContent ?? "").replace(/\s+/g, " ").trim()} `, inline);
    return;
  }
  const alignCenter =
    style?.get("text-align") === "center" || node.getAttribute("align")?.toLowerCase() === "center" || tag === "center";

  if (/^h[1-6]$/.test(tag) || (tag === "p" && node.classList.contains("MsoTitle"))) {
    const level = tag === "p" ? 0 : Number(tag.slice(1));
    const heading = appendBlock(out, document.createElement(`h${headingLevel(ctx, level)}`));
    if (alignCenter || center) heading.className = NOTE_CLASSES.center;
    convertChildren(ctx, node, heading, { ...inlineFor(ctx, node, inline), heading: true });
    if (isEmptyBlock(heading)) heading.remove();
    return;
  }
  if (TEXT_BLOCKS.has(tag)) {
    let container = out;
    if (tag === "p" && hasClass(node, WORD_QUOTES)) {
      const last = out.lastElementChild;
      if (last && ctx.quotes.has(last)) {
        container = last;
      } else {
        container = appendBlock(out, document.createElement("blockquote"));
        ctx.quotes.add(container);
      }
    }
    const paragraph = appendBlock(container, document.createElement("p"));
    if (alignCenter || center) paragraph.className = NOTE_CLASSES.center;
    if (tag === "pre") {
      const lines = (node.textContent ?? "").split("\n");
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) paragraph.appendChild(document.createElement("br"));
        appendText(paragraph, line, inlineFor(ctx, node, inline));
      });
    } else {
      convertChildren(ctx, node, paragraph, inlineFor(ctx, node, inline));
    }
    if (isEmptyBlock(paragraph)) {
      // Boş satır: içi boşaltılır; arka arkaya boş satırlar ve en baştaki boş satır atılır.
      paragraph.textContent = "";
      const previous = paragraph.previousElementSibling;
      if (!previous || (previous.localName === "p" && isEmptyBlock(previous))) paragraph.remove();
    }
    return;
  }
  switch (tag) {
    case "ul":
    case "ol": {
      const list = appendBlock(out, document.createElement(tag));
      if (tag === "ol") {
        const start = node.getAttribute("start");
        if (start && /^\d{1,4}$/.test(start.trim()) && Number(start) !== 1) list.setAttribute("start", start.trim());
        const type = node.getAttribute("type");
        if (type && /^[aAiI]$/.test(type)) list.setAttribute("type", type);
      }
      convertChildren(ctx, node, list, inlineFor(ctx, node, inline));
      if (!list.firstChild) list.remove();
      return;
    }
    case "li": {
      // Listesiz madde: kapsayıcıdaki son listeye (yoksa yeni bir madde işaretli listeye) eklenir.
      const last = out.lastElementChild;
      const list =
        out.localName === "ul" || out.localName === "ol"
          ? out
          : last && (last.localName === "ul" || last.localName === "ol")
            ? last
            : appendBlock(out, document.createElement("ul"));
      const li = document.createElement("li");
      list.appendChild(li);
      convertChildren(ctx, node, li, inlineFor(ctx, node, inline));
      return;
    }
    case "blockquote": {
      const quote = appendBlock(out, document.createElement("blockquote"));
      convertChildren(ctx, node, quote, inlineFor(ctx, node, inline));
      if (!quote.firstChild) quote.remove();
      return;
    }
    case "table":
      convertTable(ctx, node as HTMLTableElement, out, inline);
      return;
    case "hr":
      appendBlock(out, document.createElement("hr"));
      return;
    case "br": {
      // Word'ün sayfa sonu atılır.
      if (style?.get("page-break-before") === "always" || style?.get("page-break-after") === "always") return;
      if (/^(?:p|h[2-4])$/.test(out.localName) || (out.lastElementChild && ctx.implicit.has(out.lastElementChild))) {
        inlineTarget(ctx, out).appendChild(document.createElement("br"));
      }
      return;
    }
    case "img":
      convertImage(ctx, node, out);
      return;
    case "tr":
    case "td":
    case "th":
      // Tablosuz kalmış satır ve hücre: içi metin olarak okunur.
      convertChildren(ctx, node, out, inlineFor(ctx, node, inline), center);
      return;
  }
  if (CONTAINERS.has(tag)) {
    convertChildren(ctx, node, out, inlineFor(ctx, node, inline), center || alignCenter);
    return;
  }
  // Satır içi ya da bilinmeyen öğe: yalnız biçime etkisi okunur, içi yazılır.
  convertChildren(ctx, node, out, inlineFor(ctx, node, inline), center);
}

/** Google Dokümanlar iç içe listeyi bir önceki maddenin içine değil, listenin içine yazar: madde içine taşınır. */
function fixNestedLists(doc: Document): void {
  for (const list of Array.from(doc.body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol"))) {
    const previous = list.previousElementSibling;
    if (previous?.localName === "li") previous.appendChild(list);
  }
}

/** Başlık kaydırması: belgedeki en üst düzey (Konu Başlığı 0, h1 1...) notta h2 olur; h2'den başlayan belge kaymaz. */
function headingShift(doc: Document): number {
  let min = 7;
  if (doc.body.querySelector("p.MsoTitle")) min = 0;
  for (const heading of Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, h5, h6"))) {
    min = Math.min(min, Number(heading.localName.slice(1)));
  }
  return min <= 1 ? 2 - min : 0;
}

/** Düzenleyicinin kendisinden (ProseMirror) gelen HTML: yapısı korunur, yalnız stil ve tehlikeli öğeler atılır. */
function cleanEditorHtml(doc: Document): string {
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    if (DROP.has(element.localName)) element.remove();
    else element.removeAttribute("style");
  }
  return doc.body.innerHTML;
}

export function convertPastedHtml(html: string, rtf = ""): ConvertedPaste {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (doc.body.querySelector("[data-pm-slice]")) return { html: cleanEditorHtml(doc), images: [], dropped: 0 };
  fixNestedLists(doc);
  const localImages = Array.from(doc.body.querySelectorAll("img")).filter((image) =>
    /^file:/i.test(image.getAttribute("src") ?? ""),
  ).length;
  const pictures = localImages > 0 && rtf ? rtfImages(rtf) : [];
  const ctx: Context = {
    doc,
    styles: computeStyles(doc),
    headingShift: headingShift(doc),
    images: [],
    // RTF'deki resimler Word'ün resimleriyle sırayla eşlenir; sayı tutmazsa eşleme yapılmaz.
    rtf: pictures.length === localImages && localImages > 0 ? pictures : null,
    rtfIndex: 0,
    dropped: 0,
    implicit: new WeakSet(),
    quotes: new WeakSet(),
  };
  const out = document.createElement("div");
  convertChildren(ctx, doc.body, out, PLAIN);
  // Sondaki boş satırlar atılır.
  while (out.lastElementChild && out.lastElementChild.localName === "p" && isEmptyBlock(out.lastElementChild)) {
    out.lastElementChild.remove();
  }
  return { html: out.innerHTML, images: ctx.images, dropped: ctx.dropped };
}

/** HTML'de okunacak yazı var mı (yalnız resim ya da boşluk içeren pano için false). */
export function htmlHasText(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of Array.from(doc.querySelectorAll("style, script, head, title"))) element.remove();
  return (doc.body.textContent ?? "").replace(/\s/g, "") !== "";
}
