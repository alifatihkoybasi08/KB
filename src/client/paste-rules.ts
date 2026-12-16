// Yapıştırma dönüştürücüsünün (word-paste.ts) belgeye dokunmayan kuralları: RTF'deki resimler, Word'ün stil sayfası,
// renkler ve liste imleri. Tarayıcıya bağlı değildir; birim testleri test/unit/word-paste.test.ts'te.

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
    // İç gruplar ({\*\blipuid ...}, {\*\picprop ...}) atılır; geriye denetim sözcükleri ve onaltılık veri kalır. Grubun
    // yerine boşluk konur: Word veriyi gruptan hemen sonra yazar (\bliptag-123{\*\blipuid ...}89504e...); boşluk
    // olmazsa denetim sözcüğünün sayısı verinin baştaki rakamlarını da alırdı.
    for (let cursor = pict + 1; cursor < end - 1; ) {
      const char = rtf[cursor] as string;
      if (char === "{") {
        cursor = groupEnd(rtf, cursor);
        body += " ";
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

export type Style = Map<string, string>;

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

export function parseDeclarations(text: string, into: Style): void {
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

export interface Rule {
  selectors: string[];
  style: Style;
}

/** <style> içeriğindeki kurallar (Word'ün sınıf stilleri). @ kuralları (@list, @page, @font-face) atlanır. */
export function parseStylesheet(css: string): Rule[] {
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

export function parseColor(value: string): [number, number, number] | null {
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
export function isColored(value: string): boolean {
  const color = parseColor(value);
  if (!color) return false;
  const max = Math.max(...color);
  const min = Math.min(...color);
  return max >= 64 && (max - min) / max >= 0.35 && min < 230;
}

/** Arka plan rengi: beyaz ya da saydam değilse fosforlu kalem. background kısa yazımındaki renk de okunur. */
export function isHighlight(value: string): boolean {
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
// Liste imleri

/** Word'ün liste imini (1., a), •) okur: liste türü, başlangıç numarası. */
export function markerInfo(marker: string): { ordered: boolean; type: string | null; start: number } {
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

export function romanValue(text: string): number {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    const value = values[text[index] as string] ?? 0;
    const next = values[text[index + 1] as string] ?? 0;
    total += value < next ? -value : value;
  }
  return total;
}
