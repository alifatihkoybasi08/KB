// Ders notları: Worker'da ve panelin tarayıcısında ortak kurallar. Dış bağımlılığı yoktur.
//
// Notun metni, panelde yapıştırılan metnin temizlenmiş ve sınırlı bir HTML'idir. sanitizeNoteHtml her girdiyi
// baştan kurar:
//   * metin her zaman kaçışlanır;
//   * etiketler yalnız izin listesinden yazılır, öznitelikler tek tek denetlenir (stil, bağlantı, olay yok);
//   * betik, stil ve benzeri öğeler içerikleriyle atılır; tanınmayan öğelerin yalnız etiketi atılır, metni kalır;
//   * yerinde olmayan öğeler düzeltilir (ör. listesiz madde bir listeye alınır) ve açık kalan her öğe kapatılır.
// Böylece bozuk ya da kötü niyetli bir girdi sayfaya betik, stil ya da dış kaynak sokamaz ve sayfanın düzenini
// bozamaz. Panel yapıştırılan Word metnini önce tarayıcıda bu biçime çevirir (src/client/note-editor.ts); sunucu
// kaydederken aynı işlevle yeniden temizler.

export const NOTES_PATH = "/ders-notlari";

/** Notun sayfası: /ders-notlari/<kısa ad>. */
export function notePath(slug: string): string {
  return `${NOTES_PATH}/${slug}`;
}

/** Not görsellerinin MEDIA kovasındaki klasörü. */
export const NOTE_IMAGE_PREFIX = "ders-notlari";

export const NOTE_LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  titleMax: 120,
  summaryMax: 300,
  /**
   * Temizlenmiş metnin (HTML) en çok uzunluğu; defterde 60-100 sayfa eder. Veritabanı da denetler (göç 0014).
   * Ücretsiz planda istek başına işlemci süresi 10 ms'dir: 100.000 karakteri temizlemek yaklaşık 3 ms sürer,
   * 300.000 karakteri 10 ms'den fazla.
   */
  bodyMax: 100_000,
  /** Bir notta en çok görsel. */
  imagesPerNote: 200,
  imageAltMax: 300,
  /** Panelde görsel yüklenmeden önce tarayıcıda küçültülür: uzun kenar en çok bu kadar piksel. */
  imageMaxEdge: 1600,
  /** Tablo hücresinde en çok birleştirme (colspan, rowspan). */
  spanMax: 50,
  /** İç içe öğelerin en çok derinliği; daha derindeki etiketler atılır, metinleri kalır. */
  depthMax: 40,
} as const;

/** Renkli yazının sınıfı (kalemle yazılmış gibi vurgu rengi) ve ortalanmış paragrafın sınıfı. */
export const NOTE_CLASSES = { accent: "vurgu", center: "orta" } as const;

const IMAGE_KEY_RE = /^ders-notlari\/[a-f0-9]{20}\.(?:jpg|png|webp)$/;

export function isNoteImageKey(key: string): boolean {
  return IMAGE_KEY_RE.test(key);
}

// ---------------------------------------------------------------------------------------------------------------
// İzin listesi

type Kind = "inline" | "text-block" | "flow" | "list" | "item" | "table" | "section" | "row" | "cell" | "void";

const KINDS: Record<string, Kind> = {
  p: "text-block",
  h2: "text-block",
  h3: "text-block",
  h4: "text-block",
  blockquote: "flow",
  ul: "list",
  ol: "list",
  li: "item",
  table: "table",
  thead: "section",
  tbody: "section",
  tr: "row",
  th: "cell",
  td: "cell",
  strong: "inline",
  em: "inline",
  u: "inline",
  s: "inline",
  sub: "inline",
  sup: "inline",
  mark: "inline",
  span: "inline",
  br: "void",
  img: "void",
  hr: "void",
};

/** Eş anlamlı etiketler: Word ve tarayıcıların ürettiği biçimler izin listesindekine çevrilir. */
const ALIASES: Record<string, string> = {
  b: "strong",
  i: "em",
  cite: "em",
  dfn: "em",
  ins: "u",
  strike: "s",
  del: "s",
  h1: "h2",
  h5: "h4",
  h6: "h4",
};

/** İçeriğiyle birlikte atılan öğeler. */
const DROP_WITH_CONTENT = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "template",
  "noscript",
  "svg",
  "math",
  "head",
  "title",
  "textarea",
  "select",
  "xml",
  "applet",
  "frame",
  "frameset",
  "canvas",
  "video",
  "audio",
  "map",
]);

/** Kapanış etiketinin geçemeyeceği öğeler: kapanış bunlardan birine rastlarsa yok sayılır. */
const TABLE_PARTS = new Set(["table", "section", "row", "cell"]);

// ---------------------------------------------------------------------------------------------------------------
// Kaçışlama

const ENTITY_RE = /&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});)/g;

/** Metindeki "<", ">" ve tek başına "&" kaçışlanır; geçerli karakter adları (&nbsp; gibi) korunur. */
function escapeText(value: string): string {
  return value.replace(ENTITY_RE, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Çözülmüş (karakter adları açılmış) metni öznitelik değeri olarak kaçışlar. */
function escapeDecodedAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTML karakter adlarını çözer (yalnız sık kullanılanlar ve sayısal olanlar). */
export function decodeEntities(value: string): string {
  return value.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
    }
    return NAMED[name] ?? whole;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Öznitelikler

const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of source.matchAll(ATTR_RE)) {
    const name = (match[1] ?? "").toLowerCase();
    if (!name || attrs.has(name)) continue;
    attrs.set(name, match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function intAttr(value: string | undefined, min: number, max: number): number | null {
  if (value === undefined || !/^\s*\d{1,5}\s*$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** Öğenin izin verilen öznitelikleri (yazılacak biçimde). img için anahtar geçersizse null: öğe atılır. */
function allowedAttributes(tag: string, attrs: Map<string, string>): string | null {
  const parts: string[] = [];
  if (tag === "img") {
    const key = decodeEntities(attrs.get("data-gorsel") ?? "").trim();
    if (!isNoteImageKey(key)) return null;
    parts.push(`data-gorsel="${key}"`);
    const width = intAttr(attrs.get("width"), 1, 4000);
    const height = intAttr(attrs.get("height"), 1, 4000);
    if (width && height) parts.push(`width="${width}"`, `height="${height}"`);
    const alt = decodeEntities(attrs.get("alt") ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, NOTE_LIMITS.imageAltMax);
    parts.push(`alt="${escapeDecodedAttr(alt)}"`);
  } else if (tag === "td" || tag === "th") {
    for (const name of ["colspan", "rowspan"]) {
      const span = intAttr(attrs.get(name), 2, NOTE_LIMITS.spanMax);
      if (span) parts.push(`${name}="${span}"`);
    }
  } else if (tag === "ol") {
    const start = intAttr(attrs.get("start"), 0, 9999);
    if (start !== null && start !== 1) parts.push(`start="${start}"`);
    const type = attrs.get("type");
    if (type === "a" || type === "A" || type === "i" || type === "I") parts.push(`type="${type}"`);
  } else if (tag === "span") {
    if (!classList(attrs).includes(NOTE_CLASSES.accent)) return null;
    parts.push(`class="${NOTE_CLASSES.accent}"`);
  } else if (tag === "p" || tag === "h2" || tag === "h3" || tag === "h4") {
    if (classList(attrs).includes(NOTE_CLASSES.center)) parts.push(`class="${NOTE_CLASSES.center}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function classList(attrs: Map<string, string>): string[] {
  return (attrs.get("class") ?? "").split(/\s+/).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// Temizleyici

const TAG_RE =
  /<(\/?)([a-zA-Z][a-zA-Z0-9:._-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;

interface Frame {
  tag: string;
  kind: Kind;
  /** Yazılmayan öğe (izinsiz öznitelikli span): kapanışı eşlensin diye yığında durur, çıktıya bir şey yazmaz. */
  phantom: boolean;
}

export interface SanitizedNote {
  html: string;
  /** Metindeki görsellerin anahtarları (sırayla, tekrarsız). */
  images: string[];
}

export function sanitizeNoteHtml(input: string): SanitizedNote {
  const out: string[] = [];
  const stack: Frame[] = [];
  const images: string[] = [];

  const top = (): Frame | undefined => stack[stack.length - 1];
  const topKind = (): Kind | "root" => top()?.kind ?? "root";
  const closeTop = () => {
    const frame = stack.pop();
    if (frame && !frame.phantom) out.push(`</${frame.tag}>`);
  };
  const open = (tag: string, kind: Kind, attrs = "") => {
    stack.push({ tag, kind, phantom: false });
    out.push(`<${tag}${attrs}>`);
  };
  const inTable = () => stack.some((frame) => frame.kind === "table");

  /** Blok öğe yazılabilecek bir yere gelir (kök, alıntı, madde, hücre). Tablo yapısının içindeyse false. */
  const ensureFlow = (): boolean => {
    for (;;) {
      const kind = topKind();
      if (kind === "root" || kind === "flow" || kind === "item" || kind === "cell") return true;
      if (kind === "inline" || kind === "text-block") closeTop();
      else if (kind === "list") open("li", "item");
      else return false;
    }
  };

  /** Satır içi içerik yazılabilecek bir yere gelir; kökteyse paragraf açılır. Tablo yapısının içindeyse false. */
  const ensureInline = (): boolean => {
    const kind = topKind();
    if (kind === "root") {
      open("p", "text-block");
      return true;
    }
    if (kind === "list") {
      open("li", "item");
      return true;
    }
    return !(kind === "table" || kind === "section" || kind === "row");
  };

  const startTag = (tag: string, kind: Kind, rawAttrs: string) => {
    if (stack.length >= NOTE_LIMITS.depthMax && kind !== "void") return;
    const attrs = allowedAttributes(tag, parseAttributes(rawAttrs));
    switch (kind) {
      case "inline":
        if (!ensureInline()) return;
        if (attrs === null) stack.push({ tag, kind, phantom: true });
        else open(tag, kind, attrs);
        return;
      case "void":
        if (tag === "hr") {
          if (ensureFlow()) out.push("<hr>");
        } else if (tag === "br") {
          if (topKind() !== "root" && ensureInline()) out.push("<br>");
        } else if (attrs !== null && ensureInline()) {
          out.push(`<img${attrs}>`);
          const key = /data-gorsel="([^"]+)"/.exec(attrs)?.[1];
          if (key && !images.includes(key)) images.push(key);
        }
        return;
      case "text-block":
      case "flow":
      case "list":
      case "table":
        if (ensureFlow()) open(tag, kind, attrs ?? "");
        return;
      case "item": {
        while (topKind() === "inline" || topKind() === "text-block") closeTop();
        if (topKind() === "item") closeTop();
        const kindNow = topKind();
        if (kindNow === "list") open("li", "item");
        else if (kindNow === "root" || kindNow === "flow" || kindNow === "cell") {
          open("ul", "list");
          open("li", "item");
        }
        return;
      }
      case "section":
      case "row":
      case "cell": {
        if (!inTable()) return;
        // İçteki her şey kapanır: yeni satır ya da hücre, en yakın tablonun yapısına eklenir.
        const wanted: Kind[] = kind === "section" ? ["table"] : kind === "row" ? ["table", "section"] : ["row"];
        while (stack.length > 0 && !wanted.includes(topKind() as Kind)) {
          const now = topKind();
          if (kind === "cell" && (now === "table" || now === "section")) {
            open("tr", "row");
            break;
          }
          closeTop();
        }
        open(tag, kind, attrs ?? "");
        return;
      }
    }
  };

  const endTag = (tag: string, kind: Kind) => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      const frame = stack[index] as Frame;
      if (frame.tag === tag) {
        while (stack.length > index) closeTop();
        return;
      }
      // Kapanış, kendinden dışarıdaki bir yapıyı kapatamaz.
      if (kind === "inline" || kind === "text-block") {
        if (frame.kind !== "inline") return;
      } else if (kind === "item") {
        if (frame.kind === "list" || TABLE_PARTS.has(frame.kind)) return;
      } else if (kind === "list" || kind === "flow") {
        if (TABLE_PARTS.has(frame.kind)) return;
      } else if (kind === "cell" || kind === "row") {
        if (frame.kind === "table" || frame.kind === "section" || (kind === "cell" && frame.kind === "row")) return;
      } else if (kind === "section") {
        if (frame.kind === "table") return;
      }
    }
  };

  const text = (value: string) => {
    if (!value) return;
    const kind = topKind();
    if (kind === "table" || kind === "section" || kind === "row") return;
    // Bloklar arasındaki boşluk yazılmaz (kökte boş bir paragraf açılmasın).
    if ((kind === "root" || kind === "list" || kind === "flow") && !/\S/.test(value)) return;
    if (!ensureInline()) return;
    out.push(escapeText(value));
  };

  let position = 0;
  const length = input.length;
  while (position < length) {
    const next = input.indexOf("<", position);
    if (next === -1) {
      text(input.slice(position));
      break;
    }
    if (next > position) text(input.slice(position, next));
    position = next;
    if (input.startsWith("<!--", position)) {
      const end = input.indexOf("-->", position + 4);
      position = end === -1 ? length : end + 3;
      continue;
    }
    if (input.startsWith("<!", position) || input.startsWith("<?", position)) {
      const end = input.indexOf(">", position + 2);
      position = end === -1 ? length : end + 1;
      continue;
    }
    TAG_RE.lastIndex = position;
    const match = TAG_RE.exec(input);
    if (!match) {
      text("<");
      position += 1;
      continue;
    }
    position = TAG_RE.lastIndex;
    const closing = match[1] === "/";
    const rawName = (match[2] ?? "").toLowerCase();
    if (DROP_WITH_CONTENT.has(rawName)) {
      // Kendini kapatan biçimde (<svg/>) içerik yoktur; yoksa içerik kapanışa kadar atlanır.
      if (!closing && match[4] !== "/") {
        const close = new RegExp(`</${rawName}\\s*>`, "ig");
        close.lastIndex = position;
        const found = close.exec(input);
        position = found ? close.lastIndex : length;
      }
      continue;
    }
    const tag = ALIASES[rawName] ?? rawName;
    const kind = KINDS[tag];
    if (!kind) continue;
    if (closing) {
      if (kind !== "void") endTag(tag, kind);
    } else {
      startTag(tag, kind, match[3] ?? "");
    }
  }
  while (stack.length > 0) closeTop();
  return { html: out.join(""), images };
}

/** Kayıtlı metindeki görsellerin anahtarları. */
export function noteImageKeys(html: string): string[] {
  const keys: string[] = [];
  for (const match of html.matchAll(/<img data-gorsel="([^"]+)"/g)) {
    const key = match[1] ?? "";
    if (isNoteImageKey(key) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** Ardında harf olan çizgi ("-lar", "gel-di", "/-makta"). */
const DASH_BEFORE_LETTER = /[-–](?=\p{L})/gu;
const ENDS_WITH_LETTER_OR_DIGIT = /[\p{L}\p{N}]$/u;

/**
 * Baştaki kısa çizgi satır sonunda ekinden ayrılmaz: ardına görünmez birleştirici (U+2060) konur, yoksa tarayıcı "-lar"
 * ekini "-" ve "lar" diye iki satıra bölebilir. Sözcük içindeki çizgi ("gel-di") bölünebilir kalır.
 *
 * Önce çizgiler bulunur, sonra yalnız onların önüne bakılır: kitabın tamamı (/api/ders-notlari) tek istekte hazırlanır,
 * her harfe ayrı ayrı bakan bir ifade ücretsiz planın işlemci sınırını (istek başına 10 ms) tek başına doldururdu.
 */
function keepSuffixesWhole(html: string): string {
  const parts: string[] = [];
  let done = 0;
  for (const { index } of html.matchAll(DASH_BEFORE_LETTER)) {
    // Etiketin içindeki çizgi (data-gorsel) ve sözcüğün içindeki çizgi olduğu gibi kalır.
    if (ENDS_WITH_LETTER_OR_DIGIT.test(html.slice(Math.max(0, index - 2), index))) continue;
    if (html.lastIndexOf("<", index) > html.lastIndexOf(">", index)) continue;
    parts.push(html.slice(done, index + 1), "\u2060");
    done = index + 1;
  }
  if (done === 0) return html;
  parts.push(html.slice(done));
  return parts.join("");
}

/**
 * Kayıtlı (temizlenmiş) metni sayfaya hazırlar: görsellerin adresi eklenir (adresi olmayan görsel atılır), ekler satır
 * sonunda çizgisinden ayrılmaz.
 */
export function noteHtmlForDisplay(html: string, imageUrl: (key: string) => string | null, lazy = true): string {
  return keepSuffixesWhole(html).replace(/<img data-gorsel="([^"]+)"([^>]*)>/g, (_whole, key: string, rest: string) => {
    const url = imageUrl(key);
    if (!url) return "";
    const loading = lazy ? ' loading="lazy" decoding="async"' : "";
    return `<img src="${escapeDecodedAttr(url)}" data-gorsel="${key}"${rest}${loading} draggable="false">`;
  });
}

/** Metnin düz yazısı (özet, sayfa açıklaması ve boşluk denetimi için). */
export function noteHtmlToText(html: string): string {
  return decodeEntities(
    html.replace(/<(?:br|hr|\/p|\/h[234]|\/li|\/tr|\/td|\/th|\/blockquote)\b[^>]*>/g, " ").replace(/<[^>]*>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}
