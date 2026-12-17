// Ders notu düzenleyicisi: Yönetim → Ders notları → Notlar → not formundaki "Not metni" alanı.
//
// Formun gönderdiği değer gizli metin alanındadır (textarea): temizlenmiş, sınırlı HTML (src/shared/notes.ts). Betik
// açıkken alanın yerine Word benzeri bir düzenleyici (ProseMirror) gelir ve her değişiklik alana yazılır. Betik
// kapalıysa alan HTML olarak düzenlenir; sunucu her durumda yeniden temizler.
//
//   * Word, Google Dokümanlar ya da bir web sayfasından yapıştırılan metin önce word-paste.ts ile sade HTML'e
//     çevrilir, sonra şemaya (note-schema.ts) göre okunur: yalnız defterde gösterilebilen biçimler kalır.
//   * Resimler (yapıştırılan, sürüklenen ya da "Resim ekle" ile seçilen) tarayıcıda küçültülür ve hemen yüklenir;
//     yüklenene kadar soluk görünür. Not kaydedilmezse sunucu yüklenen resmi bir gün sonra siler.
//   * Yükleme sürerken "Kaydet"e basılırsa gönderim yüklemelerin bitmesini bekler; yüklenemeyen resim varsa form
//     gönderilmez ve resim gösterilir.
//
// Sıkı CSP: düzenleyici stil özniteliği yazmaz, yapıştırılan HTML sayfaya bağlı bir belgede ayrıştırılmaz
// (word-paste.ts). Görünüş admin.css'teki sınıflardan gelir.
import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  deleteSelection,
  liftEmptyBlock,
  splitBlockAs,
  toggleMark,
  wrapIn,
} from "prosemirror-commands";
import { gapCursor } from "prosemirror-gapcursor";
import { history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import {
  type Attrs,
  Fragment,
  type MarkType,
  type NodeType,
  type Node as ProseNode,
  DOMParser as ProseParser,
  type Schema,
  Slice,
} from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  type Command,
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  type Transaction,
} from "prosemirror-state";
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  tableEditing,
} from "prosemirror-tables";
import { liftTarget } from "prosemirror-transform";
import { Decoration, DecorationSet, EditorView, type NodeView } from "prosemirror-view";
import { isNoteImageKey } from "../shared/notes.ts";
import { createNoteSchema, serializeNote } from "./note-schema.ts";
import { convertPastedHtml, htmlHasText, uploadId } from "./word-paste.ts";

const NUMBER = new Intl.NumberFormat("tr-TR");
const MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl+";
const SHIFT = MAC ? "⇧" : "Shift+";
/** "Resim ekle" ile seçilebilen dosyalar. */
const ACCEPTED_FILES = "image/png,image/jpeg,image/webp,image/gif";
const PARALLEL_UPLOADS = 3;
/** Düzenleyicideki değişiklik metin alanına bu kadar bekleyip yazılır (her tuşta değil). */
const SYNC_DELAY_MS = 300;
/** Sunucu kenarı 16 pikselden kısa resmi kabul etmez (src/lib/images.ts); daha küçükler büyütülür. */
const MIN_EDGE = 16;
/** Bu boyuttaki ve bu kadar küçük JPEG, PNG ya da WebP yeniden kodlanmadan gönderilir. */
const KEEP_BYTES = 4 * 1024 * 1024;
const INFO_MESSAGE_MS = 8000;

// ---------------------------------------------------------------------------------------------------------------
// Resim yükleme

type UploadState = "waiting" | "queued" | "uploading" | "done" | "failed";

interface UploadResult {
  key: string;
  width: number;
  height: number;
}

interface Upload {
  state: UploadState;
  /** Yüklenecek dosya ya da data: adresi; dosyası olmayan (başka sekmeden kopyalanan) resimde null. */
  source: Blob | string | null;
  /** Yüklenene kadar gösterilen önizleme (data: ya da blob: adresi). */
  preview: string;
  error: string;
  result: UploadResult | null;
}

interface UploadOptions {
  url: string;
  csrf: () => string;
  maxEdge: number;
  onChange: () => void;
  onFail: (error: string) => void;
}

function dataUrlBlob(url: string): Blob {
  const comma = url.indexOf(",");
  const type = /^data:(image\/[a-z0-9.+-]+);base64$/i.exec(url.slice(0, Math.max(comma, 0)))?.[1];
  if (!type) throw new Error("Resim okunamadı.");
  let binary: string;
  try {
    binary = atob(url.slice(comma + 1).replace(/\s+/g, ""));
  } catch {
    throw new Error("Resim okunamadı.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: type.toLowerCase() });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));
}

/**
 * Resmi yüklemeye hazırlar: uzun kenarı en çok maxEdge piksel olur, GIF ve BMP PNG'ye çevrilir. Fotoğraf JPEG kalır;
 * çizim ve ekran görüntüsü PNG kalır (yazı bulanıklaşmasın), çok büyükse JPEG olur.
 */
async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    // Seçeneği tanımayan eski tarayıcılar için seçeneksiz.
    return await createImageBitmap(blob);
  }
}

async function prepareImage(blob: Blob, maxEdge: number): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await decodeImage(blob);
  } catch {
    throw new Error("Resim okunamadı. JPEG, PNG ya da WebP biçiminde bir resim deneyin.");
  }
  try {
    const { width, height } = bitmap;
    const longest = Math.max(width, height);
    const shortest = Math.min(width, height);
    let scale = Math.min(1, maxEdge / longest);
    if (shortest * scale < MIN_EDGE) scale = Math.min(MIN_EDGE / shortest, maxEdge / longest);
    const keep = scale === 1 && shortest >= MIN_EDGE && blob.size <= KEEP_BYTES;
    if (keep && /^image\/(?:png|jpeg|webp)$/.test(blob.type)) return blob;
    const drawWidth = Math.max(1, Math.round(width * scale));
    const drawHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    // Hâlâ çok ince kalan resim (ör. uzun bir çizgi) saydam kenarla genişletilir.
    canvas.width = Math.max(drawWidth, MIN_EDGE);
    canvas.height = Math.max(drawHeight, MIN_EDGE);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Resim hazırlanamadı.");
    const photo = blob.type === "image/jpeg";
    if (photo) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    const left = (canvas.width - drawWidth) / 2;
    const top = (canvas.height - drawHeight) / 2;
    context.drawImage(bitmap, left, top, drawWidth, drawHeight);
    let out = await canvasBlob(canvas, photo ? "image/jpeg" : "image/png");
    if (!photo && out && out.size > KEEP_BYTES) {
      // Fotoğraf gibi büyük bir PNG JPEG olarak gönderilir; saydam yerler beyaz olur.
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      out = await canvasBlob(canvas, "image/jpeg");
    }
    if (!out) throw new Error("Resim hazırlanamadı.");
    return out;
  } finally {
    bitmap.close();
  }
}

function isUploadResult(value: unknown): value is UploadResult {
  if (!value || typeof value !== "object") return false;
  const { key, width, height } = value as Record<string, unknown>;
  return typeof key === "string" && isNoteImageKey(key) && typeof width === "number" && typeof height === "number";
}

async function sendImage(url: string, csrf: string, blob: Blob): Promise<UploadResult> {
  const body = new FormData();
  body.set("_csrf", csrf);
  const extension = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  body.set("gorsel", blob, `resim.${extension}`);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      body,
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new Error("Resim yüklenemedi: bağlantı kurulamadı.");
  }
  const json = (response.headers.get("Content-Type") ?? "").includes("application/json");
  const data: unknown = json ? await response.json().catch(() => null) : null;
  if (response.ok && isUploadResult(data)) return data;
  const error = data && typeof data === "object" ? (data as Record<string, unknown>).error : null;
  if (typeof error === "string" && error) throw new Error(error);
  if (response.redirected || response.status === 401 || response.status === 403) {
    throw new Error("Resim yüklenemedi: oturum kapanmış olabilir. Sayfayı yenileyip yeniden deneyin.");
  }
  if (response.status === 413) throw new Error("Resim dosyası çok büyük.");
  throw new Error(`Resim yüklenemedi (sunucu hatası ${response.status}).`);
}

/** Yüklemeler: kimlik (data-yukle) → durum. Aynı anda en çok üç resim yüklenir. */
class Uploads {
  private readonly items = new Map<string, Upload>();
  private readonly queue: string[] = [];
  private active = 0;

  constructor(private readonly options: UploadOptions) {}

  get(id: string): Upload | undefined {
    return this.items.get(id);
  }

  add(id: string, source: Blob | string): void {
    const preview = typeof source === "string" ? source : URL.createObjectURL(source);
    this.items.set(id, { state: "waiting", source, preview, error: "", result: null });
  }

  /** Belgede olup bu sayfada dosyası olmayan resim (ör. başka bir sekmede yüklenirken kopyalanmış). */
  missing(id: string): void {
    this.items.set(id, {
      state: "failed",
      source: null,
      preview: "",
      error: "Bu resmin dosyası bu sayfada yok. Resmi kaldırıp yeniden ekleyin.",
      result: null,
    });
  }

  start(id: string): void {
    const item = this.items.get(id);
    if (item?.state !== "waiting") return;
    item.state = "queued";
    this.queue.push(id);
    this.pump();
  }

  retry(id: string): void {
    const item = this.items.get(id);
    if (item?.state !== "failed" || !item.source) return;
    item.state = "waiting";
    item.error = "";
    this.start(id);
    this.options.onChange();
  }

  private pump(): void {
    while (this.active < PARALLEL_UPLOADS && this.queue.length > 0) {
      const item = this.items.get(this.queue.shift() ?? "");
      if (item?.state !== "queued") continue;
      item.state = "uploading";
      this.active += 1;
      this.options.onChange();
      void this.run(item).finally(() => {
        this.active -= 1;
        this.pump();
        this.options.onChange();
      });
    }
  }

  private async run(item: Upload): Promise<void> {
    try {
      const source = item.source;
      if (!source) throw new Error("Resim okunamadı.");
      const blob = await prepareImage(typeof source === "string" ? dataUrlBlob(source) : source, this.options.maxEdge);
      item.result = await sendImage(this.options.url, this.options.csrf(), blob);
      item.state = "done";
    } catch (error) {
      item.state = "failed";
      item.error = error instanceof Error && error.message ? error.message : "Resim yüklenemedi.";
      this.options.onFail(item.error);
    }
  }
}

function imageFiles(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));
}

/** Word masaüstünden kopyalanan resimlerin adresi bilgisayardaki geçici bir dosyadır; resim RTF kopyasındadır. */
function hasLocalImages(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*["']?file:/i.test(html);
}

// ---------------------------------------------------------------------------------------------------------------
// Belgedeki yüklemeler: süs (soluk ya da kırmızı çerçeve) ve biten yüklemenin resme yazılması

interface UploadScan {
  decorations: DecorationSet;
  /** Belgede yüklemesi bitmemiş resimlerin kimlikleri. */
  ids: Set<string>;
}

const uploadsKey = new PluginKey<UploadScan>("ders-notu-resimleri");

function scanUploads(doc: ProseNode, uploads: Uploads): UploadScan {
  const decorations: Decoration[] = [];
  const ids = new Set<string>();
  doc.descendants((node, pos) => {
    if (node.type.name !== "image") return true;
    const id = node.attrs.upload as string | null;
    if (!node.attrs.key && id) {
      ids.add(id);
      const failed = (uploads.get(id)?.state ?? "failed") === "failed";
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: failed ? "is-failed" : "is-uploading" }));
    }
    return false;
  });
  return { decorations: DecorationSet.create(doc, decorations), ids };
}

function uploadsPlugin(uploads: Uploads): Plugin<UploadScan> {
  return new Plugin<UploadScan>({
    key: uploadsKey,
    state: {
      init: (_config, state) => scanUploads(state.doc, uploads),
      apply: (tr, previous, _old, state) =>
        tr.docChanged || tr.getMeta(uploadsKey) ? scanUploads(state.doc, uploads) : previous,
    },
    props: {
      decorations: (state) => uploadsKey.getState(state)?.decorations,
    },
    // Yüklemesi biten resme anahtarı yazılır. Geri alma geçmişine girmez: "Geri al" yapıştırmayı geri alır, "Yinele"
    // resmi yeniden getirince anahtar yine buradan yazılır.
    appendTransaction: (_transactions, _old, state) => {
      const scan = uploadsKey.getState(state);
      if (!scan || ![...scan.ids].some((id) => uploads.get(id)?.result)) return null;
      const tr = state.tr;
      state.doc.descendants((node, pos) => {
        if (node.type.name !== "image") return true;
        const id = node.attrs.upload as string | null;
        const result = !node.attrs.key && id ? uploads.get(id)?.result : null;
        if (result) {
          // Word'deki görünen boyut korunur; boyutu olmayan resme dosyanın boyutu yazılır.
          const sized = Boolean(node.attrs.width && node.attrs.height);
          tr.setNodeAttribute(pos, "key", result.key);
          tr.setNodeAttribute(pos, "upload", null);
          if (!sized) {
            tr.setNodeAttribute(pos, "width", result.width);
            tr.setNodeAttribute(pos, "height", result.height);
          }
        }
        return false;
      });
      return tr.docChanged ? tr.setMeta("addToHistory", false) : null;
    },
    view: () => ({
      update: (view) => {
        for (const id of uploadsKey.getState(view.state)?.ids ?? []) {
          const item = uploads.get(id);
          if (!item) uploads.missing(id);
          else if (item.state === "waiting") uploads.start(id);
        }
      },
    }),
  });
}

/** Resim: yüklenene kadar tarayıcıdaki önizleme, sonra depodaki dosya gösterilir. */
class ImageView implements NodeView {
  readonly dom: HTMLImageElement;
  private node: ProseNode;

  constructor(
    node: ProseNode,
    private readonly editor: NoteEditor,
  ) {
    this.node = node;
    this.dom = document.createElement("img");
    this.dom.addEventListener("error", () => this.dom.classList.add("is-broken"));
    this.dom.addEventListener("load", () => this.dom.classList.remove("is-broken"));
    this.render();
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  private render(): void {
    const { key, upload, alt, width, height } = this.node.attrs;
    const src = key
      ? this.editor.mediaBase + String(key)
      : upload
        ? (this.editor.uploads.get(String(upload))?.preview ?? "")
        : "";
    if (!src) this.dom.removeAttribute("src");
    else if (this.dom.getAttribute("src") !== src) this.dom.src = src;
    this.dom.alt = String(alt ?? "");
    for (const [name, value] of [
      ["width", width],
      ["height", height],
    ] as const) {
      if (value) this.dom.setAttribute(name, String(value));
      else this.dom.removeAttribute(name);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Komutlar

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

/** Seçimdeki paragraf ve başlıklar (konumlarıyla). */
function selectedTextblocks(state: EditorState): { node: ProseNode; pos: number }[] {
  const blocks: { node: ProseNode; pos: number }[] = [];
  for (const range of state.selection.ranges) {
    state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos) => {
      if (!node.isTextblock) return true;
      blocks.push({ node, pos });
      return false;
    });
  }
  return blocks;
}

/** En yakın liste (madde işaretli ya da numaralı) ve konumu. */
function currentList(state: EditorState, schema: Schema): { node: ProseNode; pos: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type === schema.nodes.bullet_list || node.type === schema.nodes.ordered_list) {
      return { node, pos: $from.before(depth) };
    }
  }
  return null;
}

function insideNode(state: EditorState, type: NodeType): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) if ($from.node(depth).type === type) return true;
  return false;
}

function canInsert(state: EditorState, type: NodeType): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    const index = $from.index(depth);
    if ($from.node(depth).canReplaceWith(index, index, type)) return true;
  }
  return false;
}

/** Paragraf ya da başlık türü; ortalanmışlık korunur (prosemirror-commands setBlockType'ın bir çeşidi). */
function setTextblock(type: NodeType, level: number | null): Command {
  const attrs = (node: ProseNode): Attrs =>
    level === null ? { center: Boolean(node.attrs.center) } : { level, center: Boolean(node.attrs.center) };
  return (state, dispatch) => {
    let applicable = false;
    for (const range of state.selection.ranges) {
      if (applicable) break;
      state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos) => {
        if (applicable) return false;
        if (!node.isTextblock || node.hasMarkup(type, attrs(node))) return true;
        if (node.type === type) {
          applicable = true;
        } else {
          const $pos = state.doc.resolve(pos);
          const index = $pos.index();
          applicable = $pos.parent.canReplaceWith(index, index + 1, type);
        }
        return false;
      });
    }
    if (!applicable) return false;
    if (dispatch) {
      const tr = state.tr;
      for (const range of state.selection.ranges) tr.setBlockType(range.$from.pos, range.$to.pos, type, attrs);
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

function toggleCenter(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const blocks = selectedTextblocks(state);
  if (blocks.length === 0) return false;
  if (dispatch) {
    const value = !blocks.every((block) => block.node.attrs.center);
    const tr = state.tr;
    for (const block of blocks)
      if (Boolean(block.node.attrs.center) !== value) tr.setNodeAttribute(block.pos, "center", value);
    dispatch(tr);
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Araç çubuğu

const SVG_NS = "http://www.w3.org/2000/svg";

interface IconSpec {
  stroke: string;
  fill?: string;
  faint?: string;
}

const dot = (x: number, y: number) => `M${x} ${y - 1.4}a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8Z`;

const ICONS = {
  bullets: { stroke: "M10 7h10M10 12h10M10 17h10", fill: dot(5, 7) + dot(5, 12) + dot(5, 17) },
  numbers: {
    stroke: "M10 7h10M10 12h10M10 17h10M4.6 5.6 5.9 4.8v4.4M4 9.8h2.6V12H4v2.2h2.6M4 14.8h2.6v4.4H4M4.6 17h2",
  },
  outdent: { stroke: "M4 5h16M11 10h9M11 14h9M4 19h16M7.5 9.5 5 12l2.5 2.5" },
  indent: { stroke: "M4 5h16M11 10h9M11 14h9M4 19h16M5 9.5 7.5 12 5 14.5" },
  center: { stroke: "M4 6h16M7.5 10h9M4 14h16M7.5 18h9" },
  quote: { stroke: "M10 8h10M10 12h10M10 16h7", fill: "M4 6h2.6v12H4z" },
  rule: { stroke: "M4 12h16", faint: "M7 7h10M7 17h10" },
  image: { stroke: "M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5L20 18M14 9.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0" },
  table: { stroke: "M4 5h16v14H4zM4 9.7h16M4 14.3h16M9.3 5v14M14.7 5v14" },
  undo: { stroke: "M8.5 5.5 4.5 9.5l4 4M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3" },
  redo: { stroke: "M15.5 5.5l4 4-4 4M19.5 9.5H9a4.5 4.5 0 0 0 0 9h3" },
  clear: { stroke: "M5 5.5h11M10.5 5.5V18M14.5 14.5l5 5M19.5 14.5l-5 5" },
} satisfies Record<string, IconSpec>;

function svgPath(d: string, attributes: Record<string, string>): SVGPathElement {
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  for (const [name, value] of Object.entries(attributes)) path.setAttribute(name, value);
  return path;
}

function icon(spec: IconSpec): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const stroke = {
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
  svg.append(svgPath(spec.stroke, stroke));
  if (spec.faint) svg.append(svgPath(spec.faint, { ...stroke, "stroke-opacity": "0.45" }));
  if (spec.fill) svg.append(svgPath(spec.fill, { fill: "currentColor" }));
  return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Harfli düğmenin yazısı (Word'deki gibi K, T, A...). */
function glyph(text: string, modifier: string, small?: { tag: "sub" | "sup"; text: string }): HTMLSpanElement {
  const span = element("span", `note-tool__glyph note-tool__glyph--${modifier}`, text);
  span.setAttribute("aria-hidden", "true");
  if (small) span.append(element(small.tag, "", small.text));
  return span;
}

interface Tool {
  label: string;
  keys?: string;
  content: () => Node;
  command: Command;
  active?: (state: EditorState) => boolean;
  enabled?: (state: EditorState) => boolean;
}

interface ToolButton {
  tool: Tool;
  button: HTMLButtonElement;
}

const BLOCK_CHOICES = [
  { value: "p", label: "Normal yazı", level: null },
  { value: "2", label: "Büyük başlık", level: 2 },
  { value: "3", label: "Orta başlık", level: 3 },
  { value: "4", label: "Küçük başlık", level: 4 },
] as const;

// ---------------------------------------------------------------------------------------------------------------
// Düzenleyici

type MessageKind = "info" | "warning" | "error";

class NoteEditor {
  readonly schema: Schema;
  readonly mediaBase: string;
  readonly uploads: Uploads;
  readonly view: EditorView;
  private readonly textarea: HTMLTextAreaElement;
  private readonly form: HTMLFormElement | null;
  private readonly maxLength: number;
  private readonly maxImages: number;
  private readonly root = element("div", "note-editor");
  private readonly toolbar = element("div", "note-editor__toolbar");
  private readonly blockSelect = element("select", "note-editor__block");
  private readonly context = element("div", "note-editor__context");
  private readonly contextTools = element("div", "note-editor__context-tools");
  private readonly status = element("p", "note-editor__status");
  private readonly message = element("p", "note-editor__message");
  private readonly fileInput = element("input");
  private readonly buttons: ToolButton[] = [];
  private contextKind = "";
  private contextRefresh: (() => void) | null = null;
  private syncTimer = 0;
  private messageTimer = 0;
  private rtf = "";
  private size = { length: 0, images: 0 };
  private pendingSubmit: { submitter: HTMLElement | null } | null = null;
  private refreshQueued = false;

  constructor(textarea: HTMLTextAreaElement) {
    this.textarea = textarea;
    this.form = textarea.form;
    this.mediaBase = textarea.dataset.mediaBase ?? "/medya/";
    this.maxLength = Number(textarea.dataset.maxLength) || 100_000;
    this.maxImages = Number(textarea.dataset.maxImages) || 200;
    this.schema = createNoteSchema(this.mediaBase);
    this.uploads = new Uploads({
      url: textarea.dataset.uploadUrl ?? "",
      csrf: () => this.form?.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value ?? "",
      maxEdge: Number(textarea.dataset.maxEdge) || 1600,
      onChange: () => this.refreshUploads(),
      onFail: (error) =>
        this.say(`${error} Kırmızı çerçeveli resme tıklayıp “Tekrar dene”ye basın ya da resmi kaldırın.`, "warning"),
    });

    const head = element("div", "note-editor__head");
    this.toolbar.setAttribute("role", "toolbar");
    this.toolbar.setAttribute("aria-label", "Biçim");
    this.context.append(this.contextTools, this.status);
    const notice = element("div", "note-editor__notice");
    this.message.setAttribute("role", "status");
    const dismiss = element("button", "note-editor__dismiss", "×");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "Uyarıyı kapat");
    dismiss.addEventListener("click", () => this.clearMessage());
    notice.append(this.message, dismiss);
    head.append(this.toolbar, this.context, notice);
    const surface = element("div", "note-editor__surface");
    this.fileInput.type = "file";
    this.fileInput.accept = ACCEPTED_FILES;
    this.fileInput.multiple = true;
    this.fileInput.hidden = true;
    // Gizli dosya kutusu araç çubuğundaki "Resim ekle" düğmesiyle açılır; adı yine de ekran okuyucuya söylenir.
    this.fileInput.setAttribute("aria-label", "Nota eklenecek resimler");
    this.fileInput.addEventListener("change", () => {
      const files = imageFiles(this.fileInput.files);
      this.fileInput.value = "";
      if (files.length > 0) this.insertFiles(files);
    });
    this.root.append(head, surface, this.fileInput);
    if (textarea.getAttribute("aria-invalid") === "true") this.root.classList.add("is-invalid");

    const source = new DOMParser().parseFromString(textarea.value, "text/html").body;
    const doc = ProseParser.fromSchema(this.schema).parse(source);
    const describedBy = textarea.getAttribute("aria-describedby");
    this.view = new EditorView(surface, {
      state: EditorState.create({ doc, plugins: this.plugins() }),
      nodeViews: { image: (node) => new ImageView(node, this) },
      attributes: {
        class: "note-editor__content",
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": `${textarea.id}-etiket`,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        spellcheck: "false",
      },
      dispatchTransaction: (tr) => this.dispatch(tr),
      transformPastedHTML: (html) => this.transformPasted(html),
      handleDOMEvents: {
        paste: (_view, event) => this.beforePaste(event),
        drop: (view, event) => this.beforeDrop(view, event),
      },
    });

    this.buildToolbar();
    textarea.insertAdjacentElement("afterend", this.root);
    textarea.hidden = true;
    // Etiket ve hata özetindeki bağlantı düzenleyiciyi göstersin.
    const id = textarea.id;
    textarea.id = `${id}-kaynak`;
    // Gizlenen metin alanı da etiketini korur (etiketin "for" bağı artık düzenleyiciyi gösterir).
    textarea.setAttribute("aria-labelledby", `${id}-etiket`);
    this.view.dom.id = id;
    document.getElementById(`${id}-etiket`)?.addEventListener("click", (event) => {
      event.preventDefault();
      this.view.focus();
    });
    document.addEventListener("submit", (event) => this.onSubmit(event as SubmitEvent), true);
    this.size = this.measure();
    this.refresh();
  }

  private plugins(): Plugin[] {
    const { nodes, marks } = this.schema;
    const item = nodes.list_item as NodeType;
    const hardBreak: Command = (state, dispatch) => {
      dispatch?.(state.tr.replaceSelectionWith((nodes.hard_break as NodeType).create()).scrollIntoView());
      return true;
    };
    // Enter ortalanmış paragrafı bölünce yeni paragraf da ortalanmış olur (Word'deki gibi).
    const split = splitBlockAs((node, atEnd) =>
      node.attrs.center && (atEnd || node.type === nodes.paragraph)
        ? { type: nodes.paragraph as NodeType, attrs: { center: true } }
        : null,
    );
    return [
      history(),
      keymap({
        "Mod-z": undo,
        "Shift-Mod-z": redo,
        "Mod-y": redo,
        "Mod-b": toggleMark(marks.strong as MarkType),
        "Mod-i": toggleMark(marks.em as MarkType),
        "Mod-u": toggleMark(marks.underline as MarkType),
        "Mod-,": toggleMark(marks.sub as MarkType),
        "Mod-.": toggleMark(marks.sup as MarkType),
        Enter: chainCommands(splitListItem(item), createParagraphNear, liftEmptyBlock, split),
        "Shift-Enter": hardBreak,
        "Mod-[": liftListItem(item),
        "Mod-]": sinkListItem(item),
        Tab: chainCommands(goToNextCell(1), sinkListItem(item)),
        "Shift-Tab": chainCommands(goToNextCell(-1), liftListItem(item)),
      }),
      keymap(baseKeymap),
      uploadsPlugin(this.uploads),
      new Plugin({
        props: {
          // Boş düzenleyicide yol gösteren yazı.
          decorations: (state) => {
            const first = state.doc.firstChild;
            if (state.doc.childCount !== 1 || !first?.isTextblock || first.content.size > 0) return null;
            return DecorationSet.create(state.doc, [
              Decoration.node(0, first.nodeSize, {
                class: "is-empty",
                "data-placeholder": "Word'deki notu kopyalayıp buraya yapıştırın ya da yazmaya başlayın.",
              }),
            ]);
          },
        },
      }),
      gapCursor(),
      tableEditing(),
    ];
  }

  // -------------------------------------------------------------------------------------------------------------
  // Araç çubuğu

  private tools(): Tool[][] {
    const { nodes, marks } = this.schema;
    const mark = (name: string, label: string, content: () => Node, keys?: string): Tool => {
      const type = marks[name] as MarkType;
      return { label, keys, content, command: toggleMark(type), active: (state) => markActive(state, type) };
    };
    const bullet = nodes.bullet_list as NodeType;
    const ordered = nodes.ordered_list as NodeType;
    const item = nodes.list_item as NodeType;
    const quote = nodes.blockquote as NodeType;
    const toggleList = (type: NodeType): Command => {
      return (state, dispatch) => {
        const list = currentList(state, this.schema);
        if (list?.node.type === type) return liftListItem(item)(state, dispatch);
        if (list) {
          dispatch?.(state.tr.setNodeMarkup(list.pos, type, type === ordered ? { order: 1, kind: null } : null));
          return true;
        }
        return wrapInList(type)(state, dispatch);
      };
    };
    const toggleQuote: Command = (state, dispatch) => {
      if (!insideNode(state, quote)) return wrapIn(quote)(state, dispatch);
      const { $from, $to } = state.selection;
      const range = $from.blockRange($to, (node) => node.type === quote);
      const target = range ? liftTarget(range) : null;
      if (!range || target === null || target === undefined) return false;
      dispatch?.(state.tr.lift(range, target).scrollIntoView());
      return true;
    };
    const insertRule: Command = (state, dispatch) => {
      const rule = nodes.horizontal_rule as NodeType;
      if (!canInsert(state, rule)) return false;
      dispatch?.(state.tr.replaceSelectionWith(rule.create()).scrollIntoView());
      return true;
    };
    const insertTable: Command = (state, dispatch) => {
      const table = nodes.table as NodeType;
      if (isInTable(state) || !canInsert(state, table)) return false;
      if (dispatch) {
        const row = (type: NodeType) =>
          (nodes.table_row as NodeType).create(
            null,
            [0, 1, 2].map(() => type.createAndFill() as ProseNode),
          );
        const created = table.create(null, [
          row(nodes.table_header as NodeType),
          row(nodes.table_cell as NodeType),
          row(nodes.table_cell as NodeType),
        ]);
        const tr = state.tr.replaceSelectionWith(created);
        // İmleç tablonun ilk hücresine.
        let start = -1;
        tr.doc.nodesBetween(tr.mapping.map(state.selection.from, -1), tr.selection.to, (node, pos) => {
          if (start === -1 && node.type === table) start = pos;
          return start === -1;
        });
        if (start !== -1) tr.setSelection(Selection.near(tr.doc.resolve(start + 1)));
        dispatch(tr.scrollIntoView());
      }
      return true;
    };
    const chooseImage: Command = (state, dispatch) => {
      if (!canInsert(state, nodes.image as NodeType) && !canInsert(state, nodes.paragraph as NodeType)) return false;
      if (dispatch) this.fileInput.click();
      return true;
    };
    const paragraph = nodes.paragraph as NodeType;
    const clearFormat: Command = (state, dispatch) => {
      if (dispatch) {
        const { from, to, empty } = state.selection;
        const tr = state.tr;
        if (empty) tr.setStoredMarks([]);
        else tr.removeMark(from, to);
        for (const block of selectedTextblocks(state)) {
          if (block.node.type === nodes.heading) tr.setNodeMarkup(block.pos, paragraph, { center: false });
          else if (block.node.attrs.center) tr.setNodeAttribute(block.pos, "center", false);
        }
        dispatch(tr);
      }
      return true;
    };
    const svg = (name: keyof typeof ICONS) => () => icon(ICONS[name]);
    return [
      [
        mark("strong", "Kalın", () => glyph("K", "bold"), `${MOD}B`),
        mark("em", "İtalik", () => glyph("T", "italic"), `${MOD}I`),
        mark("underline", "Altı çizili", () => glyph("A", "underline"), `${MOD}U`),
        mark("strike", "Üstü çizili", () => glyph("S", "strike")),
        mark("sub", "Alt simge", () => glyph("x", "script", { tag: "sub", text: "2" }), `${MOD},`),
        mark("sup", "Üst simge", () => glyph("x", "script", { tag: "sup", text: "2" }), `${MOD}.`),
      ],
      [
        mark("highlight", "Fosforlu kalem", () => glyph("ab", "highlight")),
        mark("accent", "Kırmızı kalem", () => glyph("A", "accent")),
      ],
      [
        {
          label: "Madde işaretli liste",
          content: svg("bullets"),
          command: toggleList(bullet),
          active: (state) => currentList(state, this.schema)?.node.type === bullet,
        },
        {
          label: "Numaralı liste",
          content: svg("numbers"),
          command: toggleList(ordered),
          active: (state) => currentList(state, this.schema)?.node.type === ordered,
        },
        { label: "Girintiyi azalt", keys: `${SHIFT}Tab`, content: svg("outdent"), command: liftListItem(item) },
        { label: "Girintiyi artır", keys: "Tab", content: svg("indent"), command: sinkListItem(item) },
      ],
      [
        {
          label: "Ortala",
          content: svg("center"),
          command: toggleCenter,
          active: (state) => {
            const blocks = selectedTextblocks(state);
            return blocks.length > 0 && blocks.every((block) => block.node.attrs.center);
          },
        },
        { label: "Alıntı", content: svg("quote"), command: toggleQuote, active: (state) => insideNode(state, quote) },
        { label: "Ayırma çizgisi", content: svg("rule"), command: insertRule },
      ],
      [
        { label: "Resim ekle", content: svg("image"), command: chooseImage },
        { label: "Tablo ekle", content: svg("table"), command: insertTable },
      ],
      [
        { label: "Geri al", keys: `${MOD}Z`, content: svg("undo"), command: undo, enabled: (s) => undoDepth(s) > 0 },
        { label: "Yinele", keys: `${MOD}Y`, content: svg("redo"), command: redo, enabled: (s) => redoDepth(s) > 0 },
        { label: "Biçimi temizle", content: svg("clear"), command: clearFormat, enabled: () => true },
      ],
    ];
  }

  private buildToolbar(): void {
    this.blockSelect.setAttribute("aria-label", "Yazı türü");
    this.blockSelect.title = "Yazı türü";
    for (const choice of BLOCK_CHOICES) this.blockSelect.append(new Option(choice.label, choice.value));
    this.blockSelect.append(new Option("—", "", false, false));
    (this.blockSelect.lastElementChild as HTMLOptionElement).hidden = true;
    this.blockSelect.addEventListener("change", () => {
      const choice = BLOCK_CHOICES.find((candidate) => candidate.value === this.blockSelect.value);
      if (choice) this.run(this.blockCommand(choice.level));
    });
    const first = element("div", "note-editor__group");
    first.append(this.blockSelect);
    this.toolbar.append(first);
    for (const group of this.tools()) {
      const wrapper = element("div", "note-editor__group");
      for (const tool of group) {
        const button = element("button", "note-tool");
        button.type = "button";
        const title = tool.keys ? `${tool.label} (${tool.keys})` : tool.label;
        button.title = title;
        button.setAttribute("aria-label", title);
        if (tool.active) button.setAttribute("aria-pressed", "false");
        button.append(tool.content());
        // Düğmeye basınca düzenleyicideki seçim kaybolmasın.
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => this.run(tool.command));
        wrapper.append(button);
        this.buttons.push({ tool, button });
      }
      this.toolbar.append(wrapper);
    }
    // Araç çubuğunda tek sekme durağı vardır; oklarla gezilir.
    this.setTabStop(this.blockSelect);
    this.toolbar.addEventListener("keydown", (event) => this.moveFocus(event));
    this.toolbar.addEventListener("focusin", (event) => {
      if (event.target instanceof HTMLElement && this.toolbar.contains(event.target)) this.setTabStop(event.target);
    });
  }

  private blockCommand(level: number | null): Command {
    const { nodes } = this.schema;
    return level === null
      ? setTextblock(nodes.paragraph as NodeType, null)
      : setTextblock(nodes.heading as NodeType, level);
  }

  private controls(): HTMLElement[] {
    return [this.blockSelect, ...this.buttons.map((entry) => entry.button)].filter(
      (control) => !(control as HTMLButtonElement | HTMLSelectElement).disabled,
    );
  }

  private setTabStop(target: HTMLElement): void {
    for (const control of [this.blockSelect, ...this.buttons.map((entry) => entry.button)]) {
      control.tabIndex = control === target ? 0 : -1;
    }
  }

  private moveFocus(event: KeyboardEvent): void {
    const controls = this.controls();
    const index = controls.indexOf(event.target as HTMLElement);
    if (index === -1 || event.altKey || event.ctrlKey || event.metaKey) return;
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % controls.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + controls.length) % controls.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = controls.length - 1;
    else return;
    event.preventDefault();
    const control = controls[next];
    if (control) {
      this.setTabStop(control);
      control.focus();
    }
  }

  private run(command: Command): void {
    command(this.view.state, this.view.dispatch, this.view);
    this.view.focus();
    // Komut uygulanamadıysa (ör. listede başlık) seçim kutusu eski değerine döner.
    this.refresh();
  }

  // -------------------------------------------------------------------------------------------------------------
  // Durum

  private dispatch(tr: Transaction): void {
    const before = this.view.state;
    const state = before.apply(tr);
    this.view.updateState(state);
    if (state.doc !== before.doc) this.scheduleSync();
    this.refresh();
  }

  /** Yükleme durumu değişti: süsler ve sayılar yenilenir, biten resme anahtarı yazılır. Bir sonraki adımda ve tek
   * seferde yapılır (eklenti görünümünün güncellemesi sırasında başka bir işlem gönderilmez). */
  private refreshUploads(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      this.view.dispatch(this.view.state.tr.setMeta(uploadsKey, true));
    });
  }

  private refresh(): void {
    const state = this.view.state;
    for (const { tool, button } of this.buttons) {
      button.disabled = !(tool.enabled ? tool.enabled(state) : tool.command(state));
      if (tool.active) button.setAttribute("aria-pressed", String(tool.active(state)));
    }
    const parent = state.selection.$from.parent;
    const current =
      parent.type === this.schema.nodes.heading ? String(parent.attrs.level) : parent.isTextblock ? "p" : "";
    this.blockSelect.value = current;
    const stop = [this.blockSelect, ...this.buttons.map((entry) => entry.button)].find(
      (control) => control.tabIndex === 0,
    );
    if (!stop || (stop as HTMLButtonElement | HTMLSelectElement).disabled) {
      const first = this.controls()[0];
      if (first) this.setTabStop(first);
    }
    this.renderContext();
    this.renderStatus();
    this.continueSubmit();
  }

  private uploadCounts(): { pending: number; failed: number } {
    let pending = 0;
    let failed = 0;
    for (const id of uploadsKey.getState(this.view.state)?.ids ?? []) {
      const state = this.uploads.get(id)?.state ?? "failed";
      if (state === "failed") failed += 1;
      else if (state !== "done") pending += 1;
    }
    return { pending, failed };
  }

  private renderStatus(): void {
    const { pending, failed } = this.uploadCounts();
    const images = this.size.images + pending + failed;
    const over = this.size.length > this.maxLength;
    const parts = [`${NUMBER.format(this.size.length)} / ${NUMBER.format(this.maxLength)} karakter`];
    if (images > 0) parts.push(`${NUMBER.format(images)} resim`);
    if (pending > 0) parts.push(`${NUMBER.format(pending)} resim yükleniyor`);
    if (failed > 0) parts.push(`${NUMBER.format(failed)} resim yüklenemedi`);
    if (over) parts.push("not çok uzun: iki nota bölün");
    if (images > this.maxImages) parts.push(`en çok ${NUMBER.format(this.maxImages)} resim olabilir`);
    this.status.textContent = parts.join(" · ");
    this.status.classList.toggle("is-over", over || images > this.maxImages || failed > 0);
  }

  /** Bağlama göre ikinci satır: tablo işlemleri, seçili resim ya da kısa bir yol gösterme. */
  private renderContext(): void {
    const state = this.view.state;
    const { selection } = state;
    const image =
      selection instanceof NodeSelection && selection.node.type === this.schema.nodes.image ? selection : null;
    const kind = image ? `resim:${image.from}` : isInTable(state) ? "tablo" : "ipucu";
    if (kind !== this.contextKind) {
      this.contextKind = kind;
      this.contextTools.replaceChildren();
      this.contextRefresh = image ? this.imageContext() : kind === "tablo" ? this.tableContext() : this.hintContext();
    }
    this.contextRefresh?.();
  }

  private hintContext(): null {
    this.contextTools.append(
      element(
        "span",
        "note-editor__hint",
        "Word'den kopyalayıp yapıştırın; biçimler ve resimler kendiliğinden alınır.",
      ),
    );
    return null;
  }

  private chip(label: string, onClick: () => void, danger = false): HTMLButtonElement {
    const button = element("button", danger ? "note-chip note-chip--danger" : "note-chip", label);
    button.type = "button";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", onClick);
    return button;
  }

  private tableContext(): () => void {
    const commands: [string, Command, boolean][] = [
      ["Satır ekle", addRowAfter, false],
      ["Sütun ekle", addColumnAfter, false],
      ["Satırı sil", deleteRow, true],
      ["Sütunu sil", deleteColumn, true],
      ["Tabloyu sil", deleteTable, true],
    ];
    this.contextTools.append(element("span", "note-editor__context-label", "Tablo"));
    const buttons = commands.map(([label, command, danger]) => {
      const button = this.chip(label, () => this.run(command), danger);
      this.contextTools.append(button);
      return { button, command };
    });
    return () => {
      for (const { button, command } of buttons) button.disabled = !command(this.view.state);
    };
  }

  private imageContext(): () => void {
    this.contextTools.append(element("span", "note-editor__context-label", "Resim"));
    const label = element("label", "note-editor__alt");
    label.append(element("span", "visually-hidden", "Resmin açıklaması"));
    const input = element("input", "note-editor__alt-input");
    input.type = "text";
    input.maxLength = 300;
    input.placeholder = "Açıklama (isteğe bağlı; ekran okuyucular okur)";
    label.append(input);
    const error = element("span", "note-editor__context-error");
    const retry = this.chip("Tekrar dene", () => {
      const id = this.selectedImage()?.node.attrs.upload;
      if (typeof id === "string") this.uploads.retry(id);
    });
    const remove = this.chip("Resmi kaldır", () => this.run(deleteSelection), true);
    this.contextTools.append(label, remove, error, retry);
    input.addEventListener("input", () => {
      const selected = this.selectedImage();
      if (selected) this.view.dispatch(this.view.state.tr.setNodeAttribute(selected.from, "alt", input.value));
    });
    // Enter formu göndermesin.
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        this.view.focus();
      }
    });
    return () => {
      const selected = this.selectedImage();
      if (!selected) return;
      if (document.activeElement !== input) input.value = String(selected.node.attrs.alt ?? "");
      const id = selected.node.attrs.key ? null : (selected.node.attrs.upload as string | null);
      const upload = id ? this.uploads.get(id) : undefined;
      const failed = Boolean(id) && (upload?.state ?? "failed") === "failed";
      error.textContent = failed ? (upload?.error ?? "Resim yüklenemedi.") : "";
      error.hidden = !failed;
      retry.hidden = !failed || !upload?.source;
    };
  }

  private selectedImage(): NodeSelection | null {
    const { selection } = this.view.state;
    return selection instanceof NodeSelection && selection.node.type === this.schema.nodes.image ? selection : null;
  }

  private say(text: string, kind: MessageKind): void {
    window.clearTimeout(this.messageTimer);
    this.message.textContent = text;
    this.message.dataset.kind = kind;
    if (kind === "info") this.messageTimer = window.setTimeout(() => this.clearMessage(), INFO_MESSAGE_MS);
  }

  private clearMessage(): void {
    window.clearTimeout(this.messageTimer);
    this.message.textContent = "";
    delete this.message.dataset.kind;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Metin alanına yazma ve gönderim

  private measure(): { length: number; images: number } {
    const { html, images } = serializeNote(this.schema, this.view.state.doc);
    return { length: html.length, images };
  }

  private scheduleSync(): void {
    window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => this.sync(true), SYNC_DELAY_MS);
  }

  /** Düzenleyicideki notu metin alanına yazar; notify: kaydedilmemiş değişiklik uyarısı için "input" olayı. */
  private sync(notify: boolean): void {
    window.clearTimeout(this.syncTimer);
    const { html, images } = serializeNote(this.schema, this.view.state.doc);
    this.size = { length: html.length, images };
    if (html !== this.textarea.value) {
      this.textarea.value = html;
      if (notify) this.textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
    this.renderStatus();
  }

  private failedText(failed: number): string {
    return `${NUMBER.format(failed)} resim yüklenemedi. Kırmızı çerçeveli resme tıklayıp “Tekrar dene”ye basın ya da resmi kaldırın, sonra yeniden kaydedin.`;
  }

  private selectFirstFailed(): void {
    let target = -1;
    this.view.state.doc.descendants((node, pos) => {
      if (target !== -1) return false;
      const id = node.type === this.schema.nodes.image && !node.attrs.key ? node.attrs.upload : null;
      if (typeof id === "string" && (this.uploads.get(id)?.state ?? "failed") === "failed") target = pos;
      return true;
    });
    if (target === -1) return;
    this.view.dispatch(
      this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, target)).scrollIntoView(),
    );
    this.view.focus();
  }

  private onSubmit(event: SubmitEvent): void {
    if (event.target !== this.form) return;
    this.sync(false);
    const { pending, failed } = this.uploadCounts();
    if (failed === 0 && pending === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (failed > 0) {
      this.pendingSubmit = null;
      this.say(this.failedText(failed), "error");
      this.selectFirstFailed();
      return;
    }
    this.pendingSubmit = { submitter: event.submitter };
    this.say(`${NUMBER.format(pending)} resim yükleniyor; bitince not kaydedilecek.`, "info");
  }

  /** "Kaydet"e yüklemeler sürerken basıldıysa: hepsi bitince form gönderilir, biri yüklenemezse gönderilmez. */
  private continueSubmit(): void {
    if (!this.pendingSubmit || !this.form) return;
    const { pending, failed } = this.uploadCounts();
    if (failed > 0) {
      this.pendingSubmit = null;
      this.say(this.failedText(failed), "error");
      return;
    }
    if (pending > 0) return;
    const { submitter } = this.pendingSubmit;
    this.pendingSubmit = null;
    this.clearMessage();
    this.sync(false);
    this.form.requestSubmit(
      submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined,
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Yapıştırma, sürükleme ve resim ekleme

  private beforePaste(event: ClipboardEvent): boolean {
    const data = event.clipboardData;
    if (!data) return false;
    const html = data.getData("text/html");
    const files = imageFiles(data.files);
    // Yalnız resim kopyalandıysa (ekran görüntüsü, Word'de tek resim) dosyanın kendisi yüklenir.
    if (files.length > 0 && !htmlHasText(html)) {
      event.preventDefault();
      this.insertFiles(files);
      return true;
    }
    this.rtf = hasLocalImages(html) ? data.getData("text/rtf") : "";
    return false;
  }

  private beforeDrop(view: EditorView, event: DragEvent): boolean {
    const data = event.dataTransfer;
    if (!data) return false;
    const html = data.getData("text/html");
    const files = imageFiles(data.files);
    if (files.length > 0 && !htmlHasText(html)) {
      event.preventDefault();
      const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
      this.insertFiles(files, target?.pos);
      return true;
    }
    this.rtf = hasLocalImages(html) ? data.getData("text/rtf") : "";
    return false;
  }

  private transformPasted(html: string): string {
    const converted = convertPastedHtml(html, this.rtf);
    this.rtf = "";
    for (const image of converted.images) this.uploads.add(image.id, image.dataUrl);
    if (converted.dropped > 0) {
      this.say(
        `${NUMBER.format(converted.dropped)} resim alınamadı. Bu resimleri Word'de tek tek kopyalayıp yapıştırın ya da “Resim ekle” ile ekleyin.`,
        "warning",
      );
    }
    return converted.html;
  }

  private insertFiles(files: File[], at?: number): void {
    const type = this.schema.nodes.image as NodeType;
    const nodes = files.map((file) => {
      const id = uploadId();
      this.uploads.add(id, file);
      return type.create({ upload: id });
    });
    let tr = this.view.state.tr;
    if (at !== undefined) tr = tr.setSelection(Selection.near(tr.doc.resolve(at)));
    tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0));
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
  }
}

for (const textarea of Array.from(document.querySelectorAll<HTMLTextAreaElement>("textarea[data-note-editor]"))) {
  if (textarea.dataset.noteEditorReady) continue;
  textarea.dataset.noteEditorReady = "1";
  try {
    new NoteEditor(textarea);
  } catch (error) {
    // Düzenleyici açılamazsa metin alanı olduğu gibi kalır (HTML olarak düzenlenir).
    console.error(error);
    textarea.hidden = false;
  }
}
