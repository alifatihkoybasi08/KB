// Ders notlarının defteri (yalnız ders notu sayfalarında yüklenir). Bütün notlar tek bir kitaptır: önce İçindekiler,
// sonra ana konular ve altlarındaki notlar peş peşe akar. Sayfa betik olmadan da okunur: her adreste kitabın o parçası
// (İçindekiler ya da bir not) tek uzun bir kâğıttır. Bu betik:
//
//   * Kitabın metnini alır (data-book, /api/ders-notlari/<sürüm>) ve defterin sayfalarına böler. Metin bölüm bölüm
//     (İçindekiler, sonra her ana konu) sayfa yüksekliğinde CSS sütunlarına akar; her sütun bir sayfadır. Başta bütün
//     bölümler bir kez ölçülür. Her sayfa yuvası yalnız gösterdiği sayfanın bölümünü taşır ve kendi sütununu gösterir
//     (scrollLeft). Metin gelmezse yalnız sayfadaki parça sayfalara bölünür.
//   * Adresteki konuyu açar. Sayfa çevrildikçe adres, sekmenin başlığı ve sayfa başındaki yol okunan konuya göre
//     değişir (geçmişe kayıt eklenmez); İçindekiler'den bir konuya basınca ve İçindekiler'e dönünce geçmişe kayıt
//     eklenir (tarayıcının geri düğmesi çalışır). Sayfa ile adres arasındaki kurallar src/shared/note-book.ts'tedir.
//   * Asıl metin (kâğıt) sayfada kalır ama görünmez olur: ekran okuyucular onu okur, defterdeki kopyalar
//     aria-hidden'dır. Kâğıtta hep okunan konunun metni vardır.
//   * Geniş ekranda iki yana açılmış defter, dar ekranda tek sayfa gösterir. Sayfa, 3B bir yaprak dönüşüyle çevrilir
//     (Web Animations); hareketi azaltma ayarı açıksa animasyon yoktur.
//   * Önceki ve sonraki sayfa düğmeleri, klavyede ← ve →, telefonda parmakla kaydırma.
//   * "Düz yazı" düğmesi el yazısı yerine sitenin yazı tipine geçer; tercih bu tarayıcıda saklanır.
//   * Kopyalama, sağ tık, sürükleme, Ctrl+S ve Ctrl+P engellenir. Yazdırma CSS ile de kapalıdır (yalnız uyarı çıkar).
//
// Satır içi stil kullanılmaz: sayfanın konumu scrollLeft ile, görselin yüksekliği data-satir özniteliğiyle verilir
// (src/styles/site.css, "Ders notları").
import { addressAt, type BookTopic, isPageHash, placeAt, sectionAt, topicAt, topicPath } from "../shared/note-book.ts";
import { notePath } from "../shared/notes.ts";

const SPREAD_MIN_WIDTH = 880;
const FONT_KEY = "kb-ders-notlari:yazi";
const FLIP_MS = 650;
const TURN_MS = 450;
const FONT_WAIT_MS = 3000;
/** Kitabın metni bu sürede gelmezse yalnız sayfadaki not gösterilir (indirme sürer: sonraki sayfada hazır olur). */
const BOOK_WAIT_MS = 6000;
/** Bölümler ölçülürken tarayıcıya en geç bu kadar sürede bir fırsat verilir (sayfa donmasın). */
const MEASURE_SLICE_MS = 40;
/** Açılan konunun başlığı bu süre işaretli kalır: konu sayfanın ortasında başlayabilir. */
const OPENED_MS = 2600;
/** Bundan büyükse sayfa iki parmakla büyütülmüştür (küçük yuvarlama farkları sayılmaz). */
const ZOOMED_SCALE = 1.05;
const EASING = "cubic-bezier(0.45, 0.05, 0.3, 1)";
/** Okunan yeri bulmak için bakılan öğeler (yazı tipi ya da ekran değişince sayfa bunlardan birine göre bulunur). */
const BLOCKS = "h1, h2, h3, h4, p, li, tr, img, hr";

type Mode = "spread" | "single";

interface Slot {
  page: HTMLElement;
  window: HTMLElement;
  flow: HTMLElement;
  running: HTMLElement;
  number: HTMLElement;
  /** Yuvadaki bölüm; boşsa -1. */
  section: number;
  /** Gösterilen sayfa (kitap boyunca, 0'dan); boş sayfada -1. */
  shown: number;
}

/** Kitabın ayrı ayrı sayfalara bölünen parçası: İçindekiler ya da bir ana konu. */
interface Section {
  /** Ana konunun adı (İçindekiler'de boş). */
  name: string;
  /** Bölümün asıl kopyası. Ölçülünce tablo ve görsel işaretleri buna da yazılır; yuvalara bundan kopyalanır. */
  content: HTMLElement;
  topics: BookTopic[];
  pages: number;
}

/** Okunan yer: açık sayfada başlayan ilk öğe ya da uzun bir öğenin ortasındaysa o öğe ve kaçıncı sayfası olduğu. */
interface Bookmark {
  section: number;
  /** Öğenin bölümdeki sırası (BLOCKS). */
  block: number;
  offset: number;
}

/** Bağlantısıyla açılan yer: bir konu; İçindekiler'de ayrıca adı işaretlenen not (kısa adı, yoksa boş). */
interface Opened {
  topic: number;
  entry: string;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  parent?.append(node);
  return node;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** El yazısı yazı tipinin iki kalınlığı (Türkçe harfler ayrı dosyadadır). */
function fontsLoaded(): Promise<unknown> {
  if (!document.fonts) return Promise.resolve();
  const sample = "aşğüİı";
  return Promise.race([
    Promise.all([document.fonts.load("400 1em Kalam", sample), document.fonts.load("700 1em Kalam", sample)]),
    delay(FONT_WAIT_MS),
  ]).catch(() => undefined);
}

/** Kitabın metni: bölümler, sunucunun yazdığı sırayla. Alınamazsa null. */
async function loadBook(path: string | undefined): Promise<HTMLElement[] | null> {
  if (!path) return null;
  try {
    const response = await fetch(path);
    if (!response.ok) return null;
    const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
    const sections = Array.from(parsed.body.children).filter(
      (node): node is HTMLElement => node.localName === "section",
    );
    return sections.length > 1 ? sections : null;
  } catch {
    return null;
  }
}

/** Seçim defterin bir kısmını içeriyor mu. */
function selectionTouches(root: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(root)) return true;
  }
  return false;
}

/** Kopyalama, kesme, sağ tık, sürükleme, kaydetme ve yazdırma kısayolları. */
function protect(root: HTMLElement): void {
  const block = (event: Event) => event.preventDefault();
  for (const type of ["contextmenu", "dragstart", "selectstart"]) root.addEventListener(type, block);
  const guard = (event: Event) => {
    if (selectionTouches(root)) event.preventDefault();
  };
  document.addEventListener("copy", guard);
  document.addEventListener("cut", guard);
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "s" || key === "p") event.preventDefault();
  });
}

function readPlain(): boolean {
  try {
    return localStorage.getItem(FONT_KEY) === "duz";
  } catch {
    return false;
  }
}

function storePlain(plain: boolean): void {
  try {
    if (plain) localStorage.setItem(FONT_KEY, "duz");
    else localStorage.removeItem(FONT_KEY);
  } catch {
    // Saklama kapalıysa tercih yalnız bu sayfada geçerlidir.
  }
}

function setup(root: HTMLElement): void {
  const sheet = root.querySelector<HTMLElement>("[data-notebook-source]");
  const sheetText = sheet?.querySelector<HTMLElement>(".notebook__text");
  const pagerBar = root.querySelector<HTMLElement>("[data-notebook-pager]");
  const prevButton = root.querySelector<HTMLButtonElement>("[data-notebook-prev]");
  const nextButton = root.querySelector<HTMLButtonElement>("[data-notebook-next]");
  const status = root.querySelector<HTMLElement>("[data-notebook-status]");
  const contentsLink = root.querySelector<HTMLAnchorElement>("[data-notebook-contents]");
  const fontButton = root.querySelector<HTMLButtonElement>("[data-notebook-font]");
  if (!sheet || !sheetText || !pagerBar || !prevButton || !nextButton || !status || !contentsLink) return;
  const source: HTMLElement = sheet;
  const text: HTMLElement = sheetText;
  const pager: HTMLElement = pagerBar;
  const prev: HTMLButtonElement = prevButton;
  const next: HTMLButtonElement = nextButton;
  const statusLine: HTMLElement = status;
  const backLink: HTMLAnchorElement = contentsLink;
  const labels = {
    title: root.dataset.title ?? "",
    site: root.dataset.site ?? "",
    contents: root.dataset.contentsLabel ?? "",
    page: root.dataset.pageLabel || "Sayfa",
    plain: root.dataset.plainLabel || "Düz yazı",
    hand: root.dataset.handLabel || "El yazısı",
  };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Sayfanın defter dışında bir başlığı varsa (İçindekiler sayfası) konunun başlığı onun altındadır.
  const titleTag = Array.from(document.querySelectorAll("main h1")).some((node) => !root.contains(node)) ? "h2" : "h1";

  let mode: Mode = "single";
  let book: HTMLElement | null = null;
  let spread: HTMLElement | null = null;
  let spiral: HTMLElement | null = null;
  let leaf: HTMLElement | null = null;
  let slots: Slot[] = [];
  let faces: Slot[] = [];
  let sections: Section[] = [];
  let firstPages: number[] = [];
  let topics: BookTopic[] = [];
  /** Notun İçindekiler'de yazılı olduğu sayfa (kısa adına göre). */
  let listed = new Map<string, number>();
  let pages = 1;
  /** Bir sütunun (sayfanın) kapladığı yer; yazının ilk sütununun soldan uzaklığı. */
  let step = 1;
  let indent = 0;
  let current = 0;
  /** Adreste ve kâğıtta gösterilen konu. */
  let topic = -1;
  /** Bağlantısıyla açılan yer; sayfa çevrilince unutulur. Yeniden ölçülünce kitap onun sayfasında kalır. */
  let opened: Opened | null = null;
  /** Okunan yer; sayfa çevrilince unutulur (art arda ölçmelerde kaymasın). */
  let bookmark: Bookmark | null = null;
  let ready = false;
  let pending: (() => void) | null = null;
  /** Sayfaların ölçüldüğü koşullar (measuredBy). */
  let measured = "";
  let resizeTimer = 0;
  let restTimer = 0;
  let openedTimer = 0;

  const wantedMode = (): Mode => (root.clientWidth >= SPREAD_MIN_WIDTH ? "spread" : "single");
  const perView = () => (mode === "spread" ? 2 : 1);
  const lastStart = () => Math.floor((pages - 1) / perView()) * perView();
  const align = (index: number) => Math.min(lastStart(), Math.max(0, Math.floor(index / perView()) * perView()));
  /** Sayfaların ölçüsünü belirleyenler: pencerenin boyu ve yazı tipi. Değişince sayfalar yeniden ölçülür. */
  const measuredBy = () => {
    const view = slots[0]?.window;
    const font = root.classList.contains("notebook--plain") ? labels.plain : labels.hand;
    return `${view?.clientWidth}x${view?.clientHeight} ${font}`;
  };

  // -------------------------------------------------------------------------------------------------
  // Kitabın bölümleri

  /** Kitabın tamamı: İçindekiler (başlığı panelden gelir) ve ana konular. */
  function useBook(parts: HTMLElement[]): void {
    sections = parts.map((content, index) => ({
      name: content.dataset.name ?? "",
      content,
      topics:
        index === 0
          ? [{ slug: "", title: labels.title, page: 0 }]
          : Array.from(content.querySelectorAll<HTMLElement>("[data-topic]"), (node) => ({
              slug: node.dataset.topic ?? "",
              title: node.firstElementChild?.textContent ?? "",
              page: 0,
            })),
      pages: 1,
    }));
    const heading = element("h2", "notebook__title");
    heading.textContent = labels.contents;
    sections[0]?.content.prepend(heading);
  }

  /** Kitap alınamadı: defterde yalnız bu sayfanın metni vardır. */
  function useSheet(): void {
    const content = element("section", "");
    for (const child of Array.from(text.childNodes)) content.append(child.cloneNode(true));
    const slug = root.dataset.topic ?? "";
    const title = slug === "" ? labels.title : (source.getAttribute("aria-label") ?? "");
    sections = [{ name: "", content, topics: [{ slug, title, page: 0 }], pages: 1 }];
  }

  // -------------------------------------------------------------------------------------------------
  // Defterin kurulması

  function makeSlot(parent: HTMLElement, classes: string): Slot {
    const page = element("div", `notebook__page notebook__paper ${classes}`, parent);
    const running = element("span", "notebook__running", page);
    const view = element("div", "notebook__window", page);
    const flow = element("div", "notebook__flow notebook__text", view);
    const number = element("span", "notebook__number", page);
    const slot: Slot = { page, window: view, flow, running, number, section: -1, shown: -1 };
    // Tarayıcı pencereyi kendisi kaydırırsa (sayfada ara gibi) defter o sayfaya geçer.
    view.addEventListener("scroll", () => onWindowScroll(slot), { passive: true });
    return slot;
  }

  function build(): void {
    book?.remove();
    mode = wantedMode();
    root.classList.toggle("notebook--spread", mode === "spread");
    root.classList.toggle("notebook--single", mode === "single");
    book = element("div", "notebook__book");
    book.setAttribute("aria-hidden", "true");
    spread = element("div", "notebook__spread", book);
    slots =
      mode === "spread"
        ? [makeSlot(spread, "notebook__page--left"), makeSlot(spread, "notebook__page--right")]
        : [makeSlot(spread, "notebook__page--single")];
    leaf = element(
      "div",
      `notebook__leaf notebook__leaf--idle ${mode === "spread" ? "notebook__leaf--next" : ""}`,
      spread,
    );
    faces =
      mode === "spread"
        ? [
            makeSlot(leaf, "notebook__face notebook__page--right"),
            makeSlot(leaf, "notebook__face notebook__face--back notebook__page--left"),
          ]
        : [makeSlot(leaf, "notebook__face notebook__page--single")];
    spiral = element("div", "notebook__spiral", spread);
    source.before(book);
    resizeObserver.disconnect();
    const first = slots[0];
    if (first) resizeObserver.observe(first.window);
  }

  /** Yuvaya bölümün kopyasını koyar (zaten oradaysa dokunmaz). */
  function fill(slot: Slot, index: number): void {
    const section = sections[index];
    if (!section || slot.section === index) return;
    const copy = document.importNode(section.content, true);
    const tail = element("div", "notebook__tail");
    slot.flow.replaceChildren(...Array.from(copy.childNodes), tail);
    for (const link of Array.from(slot.flow.querySelectorAll("a"))) link.tabIndex = -1;
    slot.section = index;
  }

  /** Yuvadaki öğenin (birden çok sayfaya bölünmüşse ilk parçasının) bölümün kaçıncı sayfasında olduğu. */
  function pageIn(slot: Slot, node: Element): number {
    const box = node.getClientRects()[0] ?? node.getBoundingClientRect();
    return Math.max(0, Math.floor((box.left - slot.flow.getBoundingClientRect().left - indent + 1) / step));
  }

  // -------------------------------------------------------------------------------------------------
  // Ölçme

  /**
   * Görsellerin yüksekliği çizgi aralığının katına yuvarlanır. Görsel en çok yarım sayfa boyundadır: büyük bir görsel
   * sayfanın altına sığmayıp sonraki sayfaya geçtiğinde arkasında büyük bir boşluk kalmasın.
   */
  function sizeImages(flow: HTMLElement, line: number, linesPerPage: number): void {
    const images = Array.from(flow.querySelectorAll<HTMLImageElement>("img"));
    const most = Math.max(4, Math.floor(linesPerPage / 2));
    const counts = images.map((image) => {
      const height = image.getBoundingClientRect().height;
      return String(Math.min(most, Math.max(1, Math.ceil((height - 0.5) / line))));
    });
    images.forEach((image, index) => {
      image.dataset.satir = counts[index] ?? "1";
    });
  }

  /**
   * Sayfanın genişliğine sığmayan tablolar kademe kademe sıkıştırılır (data-sik): 1 ve 2 yazıyı ve hücre boşluğunu
   * küçültür, 3 sözcükleri de böler; tablo sığdığı ilk kademede kalır. Sayfalara bölünen tablonun parçaları tek tek
   * ölçülür: getBoundingClientRect() parçaların hepsini saran kutuyu verir ve sığan tabloyu da geniş gösterir.
   */
  function fitTables(flow: HTMLElement, columnWidth: number): void {
    const tables = Array.from(flow.querySelectorAll<HTMLElement>("table"));
    for (const level of ["1", "2", "3"]) {
      const wide = tables.filter((table) =>
        Array.from(table.getClientRects()).some((part) => part.width > columnWidth + 1),
      );
      if (wide.length === 0) return;
      for (const table of wide) table.dataset.sik = level;
    }
  }

  /** Bölümü ilk yuvada sayfalara böler; sayfa sayısını, notlarının başladığı sayfaları ve işaretleri kaydeder. */
  function measureSection(index: number): void {
    const slot = slots[0];
    const section = sections[index];
    if (!slot || !section) return;
    for (const node of Array.from(section.content.querySelectorAll<HTMLElement>("[data-satir], [data-sik]"))) {
      delete node.dataset.satir;
      delete node.dataset.sik;
    }
    slot.section = -1;
    slot.window.scrollLeft = 0;
    fill(slot, index);
    const { flow } = slot;
    const style = getComputedStyle(flow);
    const line = Number.parseFloat(style.lineHeight) || 30;
    const padTop = Number.parseFloat(style.paddingTop) || 0;
    indent = Number.parseFloat(style.paddingLeft) || 0;
    // Kesirli genişlik yuvarlanmaz (clientWidth yuvarlar): fark her sayfada birikir, uzun bölümde yazı yana kayardı.
    const width = flow.getBoundingClientRect().width;
    const columnWidth = width - indent - (Number.parseFloat(style.paddingRight) || 0);
    step = columnWidth + (Number.parseFloat(style.columnGap) || 0);
    fitTables(flow, columnWidth);
    sizeImages(flow, line, Math.max(1, Math.round((flow.clientHeight - padTop) / line)));
    for (const selector of ["table", "img"]) {
      const marked = flow.querySelectorAll<HTMLElement>(selector);
      section.content.querySelectorAll<HTMLElement>(selector).forEach((node, at) => {
        const { sik, satir } = marked[at]?.dataset ?? {};
        if (sik) node.dataset.sik = sik;
        if (satir) node.dataset.satir = satir;
      });
    }
    const tail = flow.querySelector(".notebook__tail");
    section.pages = tail ? Math.max(1, pageIn(slot, tail)) : 1;
    const titles = Array.from(flow.querySelectorAll("[data-topic] > :first-child"));
    if (titles.length > 0) {
      section.topics.forEach((item, at) => {
        const title = titles[at];
        item.page = title ? pageIn(slot, title) : 0;
      });
    }
    if (index > 0) return;
    listed = new Map();
    for (const cell of Array.from(flow.querySelectorAll<HTMLElement>("[data-page-of]"))) {
      listed.set(cell.dataset.pageOf ?? "", pageIn(slot, cell.closest("li") ?? cell));
    }
  }

  /** Bölümler ölçüldükten sonra: sayfa numaraları kitap boyunca sürer, İçindekiler'e yazılır. */
  function numberPages(): void {
    firstPages = [];
    topics = [];
    pages = 0;
    for (const section of sections) {
      firstPages.push(pages);
      for (const item of section.topics) topics.push({ ...item, page: pages + item.page });
      pages += section.pages;
    }
    // İçindekiler'in kendi sayfaları sayılar yazılınca değişmez: sayıların yeri baştan ayrılmıştır (site.css).
    const contents = sections[0]?.content;
    if (contents) writePageNumbers(contents);
    writePageNumbers(text);
    // Yuvalardaki kopyalar eskidi (işaretler, sayfa numaraları): gösterilirken yeniden konur.
    for (const slot of [...slots, ...faces]) slot.section = -1;
    drawRings();
  }

  /** İçindekiler'deki notların sayfa numaraları. */
  function writePageNumbers(parent: HTMLElement): void {
    for (const cell of Array.from(parent.querySelectorAll<HTMLElement>("[data-page-of]"))) {
      const page = topics.find((item) => item.slug === cell.dataset.pageOf)?.page;
      cell.textContent = page === undefined ? "" : String(page + 1);
    }
  }

  function drawRings(): void {
    if (!spiral || !spread) return;
    const count = Math.max(6, Math.round((spread.clientHeight - 36) / 30));
    if (spiral.childElementCount === count) return;
    spiral.replaceChildren(...Array.from({ length: count }, () => element("i", "notebook__ring")));
  }

  // -------------------------------------------------------------------------------------------------
  // Sayfaların gösterilmesi

  /**
   * Sayfanın üst kenarındaki yazı: iki yana açılmış defterde solda ana konu, sağda not; tek sayfada not. İçindekiler'de
   * ve ana konunun ilk sayfasında (adı zaten başlıktadır) boştur.
   */
  function runningTitle(index: number): string {
    const at = sectionAt(firstPages, index);
    if (at === 0 || firstPages[at] === index) return "";
    if (mode === "spread" && index % 2 === 0) return sections[at]?.name ?? "";
    return topics[topicAt(topics, index, 1)]?.title ?? "";
  }

  function show(slot: Slot | undefined, index: number): void {
    if (!slot) return;
    const valid = index >= 0 && index < pages;
    slot.page.classList.toggle("notebook__page--blank", !valid);
    slot.number.textContent = valid ? String(index + 1) : "";
    slot.running.textContent = valid ? runningTitle(index) : "";
    slot.shown = valid ? index : -1;
    if (!valid) return;
    const at = sectionAt(firstPages, index);
    fill(slot, at);
    slot.window.scrollLeft = (index - (firstPages[at] ?? 0)) * step;
  }

  function renderSlots(): void {
    show(slots[0], current);
    if (mode === "spread") show(slots[1], current + 1);
    settleDown();
  }

  /**
   * Sayfa yerine oturduktan biraz sonra: okunan yer not edilir ve çevrilecek yaprağa sıradaki sayfanın bölümü önceden
   * konur (ilk çevirmede beklenmez).
   */
  function settleDown(): void {
    window.clearTimeout(restTimer);
    restTimer = window.setTimeout(() => {
      if (pending) return;
      markPlace();
      const ahead = sectionAt(firstPages, Math.min(pages - 1, current + perView()));
      for (const face of faces) {
        fill(face, ahead);
        face.flow.getBoundingClientRect();
      }
    }, 300);
  }

  function updatePager(): void {
    const last = Math.min(pages, current + perView());
    prev.disabled = current <= 0;
    next.disabled = last >= pages;
    // Kitap alınamadıysa defterde yalnız bu not vardır: İçindekiler bağlantısı sayfayı değiştirir, hep görünür.
    backLink.hidden = topics[0]?.slug === "" && current === 0;
    const range = last > current + 1 ? `${current + 1}–${last}` : String(current + 1);
    statusLine.textContent = `${labels.page} ${range} / ${pages}`;
  }

  /** Süren çevirme hemen biter (yeni bir çevirme ya da yeniden ölçme öncesinde). */
  function settle(): void {
    const done = pending;
    pending = null;
    done?.();
  }

  /** Verilen sayfayı açar: yaprak çevirerek ya da doğrudan. `done` sayfa yerine oturunca çağrılır. */
  function turn(index: number, animate: boolean, done?: () => void): void {
    settle();
    const target = align(index);
    if (target !== current && animate && !reduceMotion.matches && leaf && typeof leaf.animate === "function") {
      flip(target > current, target, done);
      return;
    }
    current = target;
    renderSlots();
    updatePager();
    done?.();
  }

  /**
   * Yaprak çevirme: önündeki sayfa kalkar, arkasındaki sayfa öbür yana iner. Altındaki sayfa önceden hazırlanır. Uzaktaki
   * bir sayfa da (İçindekiler'den açılan konu) tek yaprakla açılır.
   */
  function flip(forward: boolean, target: number, done?: () => void): void {
    if (!leaf) return;
    const from = current;
    const [front, back] = faces;
    if (mode === "spread" && front && back) {
      leaf.classList.toggle("notebook__leaf--next", forward);
      leaf.classList.toggle("notebook__leaf--prev", !forward);
      front.page.classList.toggle("notebook__page--right", forward);
      front.page.classList.toggle("notebook__page--left", !forward);
      back.page.classList.toggle("notebook__page--left", forward);
      back.page.classList.toggle("notebook__page--right", !forward);
      if (forward) {
        show(front, from + 1);
        show(back, target);
        show(slots[1], target + 1);
      } else {
        show(front, from);
        show(back, target + 1);
        show(slots[0], target);
      }
    } else if (front) {
      if (forward) {
        show(front, from);
        show(slots[0], target);
      } else {
        show(front, target);
      }
    }
    const keyframes: Keyframe[] =
      mode === "spread"
        ? [{ transform: "rotateY(0deg)" }, { transform: `rotateY(${forward ? -180 : 180}deg)` }]
        : // Tek sayfada yaprak sırttan kalkıp gider (ya da geri gelir); yalnız sonunda solar, iki sayfanın yazısı
          // üst üste görünmez.
          forward
          ? [
              { transform: "rotateY(0deg)", opacity: 1 },
              { opacity: 1, offset: 0.75 },
              { transform: "rotateY(-100deg)", opacity: 0 },
            ]
          : [
              { transform: "rotateY(-100deg)", opacity: 0 },
              { opacity: 1, offset: 0.25 },
              { transform: "rotateY(0deg)", opacity: 1 },
            ];
    leaf.classList.remove("notebook__leaf--idle");
    const running = leaf.animate(keyframes, {
      duration: mode === "spread" ? FLIP_MS : TURN_MS,
      easing: EASING,
      fill: "forwards",
    });
    current = target;
    updatePager();
    const complete = () => {
      leaf?.classList.add("notebook__leaf--idle");
      running.cancel();
      renderSlots();
      done?.();
    };
    pending = complete;
    running.addEventListener("finish", () => {
      if (pending === complete) settle();
    });
  }

  function onWindowScroll(slot: Slot): void {
    if (slot.shown < 0 || pending || !slots.includes(slot)) return;
    // Ekranın boyu ya da yazı tipi değişince tarayıcı pencereyi kısalan yazının sonuna çekebilir. Bu, okuyucunun sayfa
    // çevirmesi değildir; sayfalar birazdan yeniden ölçülür.
    if (measuredBy() !== measured) return;
    const first = firstPages[slot.section] ?? 0;
    const expected = (slot.shown - first) * step;
    if (Math.abs(slot.window.scrollLeft - expected) <= 2) return;
    go(first + Math.round(slot.window.scrollLeft / step), false);
  }

  // -------------------------------------------------------------------------------------------------
  // Konu: adres, sekmenin başlığı, sayfa başındaki yol ve kâğıttaki asıl metin

  function writeAddress(address: string, push: boolean): void {
    const url = new URL(address, location.href);
    url.search = location.search;
    if (url.href === location.href) return;
    try {
      if (push) history.pushState(null, "", url);
      else history.replaceState(history.state, "", url);
    } catch {
      // Safari kısa sürede çok sayıda adres değişikliğine izin vermez: sayfa yine çevrilir, adres sonrakinde yazılır.
    }
  }

  /** Sayfa başındaki yol: Ana sayfa / Ders Notları / konu. */
  function writeTrail(item: BookTopic): void {
    const trail = document.querySelector(".page-head .breadcrumb");
    const [home, notes] = Array.from(trail?.children ?? []);
    if (!trail || !home || !notes) return;
    const here = (label: string) => {
      const node = element("li", "");
      const name = element("span", "", node);
      name.setAttribute("aria-current", "page");
      name.textContent = label;
      return node;
    };
    if (item.slug === "") {
      trail.replaceChildren(home, here(labels.title));
      return;
    }
    const parent = element("li", "");
    const link = element("a", "", parent);
    link.href = topicPath({ slug: "", title: "", page: 0 });
    link.textContent = labels.title;
    trail.replaceChildren(home, parent, here(item.title));
  }

  /** Kâğıttaki asıl metin (ekran okuyucular ve klavye için): İçindekiler ya da okunan not. */
  function writeSheet(item: BookTopic): void {
    const section = sections[sectionAt(firstPages, item.page)];
    const isContents = item.slug === "";
    const part = isContents ? section?.content : section?.content.querySelector(`[data-topic="${item.slug}"]`);
    if (!section || !part) return;
    const title = element(titleTag, "notebook__title");
    title.textContent = isContents ? labels.contents : item.title;
    // Kitaptaki başlığın (ilk öğe) yerine sayfanın düzenine uyan başlık konur.
    text.replaceChildren(title, ...Array.from(document.importNode(part, true).childNodes).slice(1));
    if (!isContents) {
      const category = element("p", "notebook__category");
      category.textContent = section.name;
      text.prepend(category);
    }
    source.setAttribute("aria-label", title.textContent);
  }

  function setTopic(index: number): void {
    const item = topics[index];
    if (!item || index === topic) return;
    // Sayfa açılırken kâğıtta zaten bu konunun metni vardır.
    const first = topic < 0 && item.slug === (root.dataset.topic ?? "");
    topic = index;
    if (first) return;
    document.title = labels.site ? `${item.title} | ${labels.site}` : item.title;
    writeTrail(item);
    writeSheet(item);
  }

  /**
   * Konu, açık sayfalara göre değişir. Klavyeyle İçindekiler'deki bağlantılarda gezilirken asıl metin yerinde kalır
   * (odak kaybolmasın); odak metinden çıkınca yeniden bakılır.
   */
  function followTopic(): void {
    if (!opened && !text.contains(document.activeElement)) setTopic(topicAt(topics, current, perView()));
  }

  /** Okuyucu sayfa çevirdi. */
  function follow(): void {
    opened = null;
    bookmark = null;
    followTopic();
    writeAddress(addressAt(topics, current, perView()), false);
  }

  function go(index: number, animate: boolean): void {
    const before = current;
    turn(index, animate);
    if (current !== before) follow();
  }

  /** Bağlantısıyla açılan yerin sayfası. */
  function openedPage(place: Opened): number {
    return listed.get(place.entry) ?? topics[place.topic]?.page ?? 0;
  }

  /** Açılan notun başlığı (İçindekiler'de, gelinen notun adı) kısa bir süre işaretlenir. */
  function pointOut(place: Opened): void {
    window.clearTimeout(openedTimer);
    const unmark = () => {
      for (const node of Array.from(root.querySelectorAll(".is-opened"))) node.classList.remove("is-opened");
    };
    unmark();
    const slug = topics[place.topic]?.slug;
    const selector = slug ? `[data-topic="${slug}"] > :first-child` : `a[href="${notePath(place.entry)}"]`;
    for (const slot of slots) slot.flow.querySelector(selector)?.classList.add("is-opened");
    openedTimer = window.setTimeout(unmark, OPENED_MS);
  }

  /**
   * Bir konuyu bağlantısından açar: İçindekiler'deki ad ya da "İçindekiler" düğmesi. Düğme, okunan notun yazılı olduğu
   * sayfayı açar (kitapta gezerken yer kaybolmasın); zaten İçindekiler'deyse başına döner.
   */
  function openTopic(index: number, byKeyboard: boolean): void {
    const item = topics[index];
    if (!item) return;
    const isContents = item.slug === "";
    const place: Opened = { topic: index, entry: isContents ? (topics[topic]?.slug ?? "") : "" };
    const page = align(openedPage(place));
    writeAddress(isContents ? addressAt(topics, page, perView()) : topicPath(item), true);
    turn(page, true, () => pointOut(place));
    bookmark = null;
    opened = place;
    setTopic(index);
    if (byKeyboard) source.focus({ preventScroll: true });
    // Bağlantı sayfanın altındaysa açılan sayfanın başı ekranın üstünde kalmış olabilir.
    if (root.getBoundingClientRect().top < 0) {
      root.scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" });
    }
  }

  /** Adresteki konuyu ve sayfayı açar (ilk açılış, geri ve ileri düğmeleri, elle yazılan #sayfa-N). */
  function openAddress(): void {
    // Sayfadaki başka bir bağlantı ("İçeriğe geç") kitabın yerini değiştirmez.
    const here = topics[topic];
    if (here && topicPath(here) === location.pathname && !isPageHash(location.hash)) return;
    const place = placeAt(topics, pages, location.pathname, location.hash) ?? (here ? null : { topic: 0, page: 0 });
    if (!place) return;
    turn(place.page, false);
    bookmark = null;
    opened = place.page === topics[place.topic]?.page ? { topic: place.topic, entry: "" } : null;
    setTopic(place.topic);
    if (opened) pointOut(opened);
  }

  // -------------------------------------------------------------------------------------------------
  // Yeniden ölçme (ekranın boyu, yazı tipi): okunan yer aynı kalır

  /** Okunan yeri not eder. Sayfaların ölçüsü değişmeden çağrılmalıdır. */
  function markPlace(): void {
    const slot = slots[0];
    if (opened || bookmark || !slot || slot.section < 0) return;
    const local = current - (firstPages[slot.section] ?? 0);
    const starts = Array.from(slot.flow.querySelectorAll(BLOCKS), (node) => pageIn(slot, node));
    const next = starts.findIndex((page) => page >= local);
    const block = starts[next] === local ? next : (next < 0 ? starts.length : next) - 1;
    if (block >= 0) bookmark = { section: slot.section, block, offset: local - (starts[block] ?? local) };
  }

  /** Not edilen yerin yeni ölçülerdeki sayfası. */
  function bookmarkedPage(slot: Slot, place: Bookmark): number {
    fill(slot, place.section);
    const blocks = slot.flow.querySelectorAll(BLOCKS);
    const node = blocks[place.block];
    const following = blocks[place.block + 1];
    const last = following ? pageIn(slot, following) : (sections[place.section]?.pages ?? 1) - 1;
    const local = node ? Math.min(pageIn(slot, node) + place.offset, last) : 0;
    return (firstPages[place.section] ?? 0) + local;
  }

  function relayout(): void {
    settle();
    // Okunan yer henüz not edilmediyse (sayfa yeni çevrildi) bölümün aynı oranındaki sayfada kalınır.
    const at = sectionAt(firstPages, current);
    const ratio = (current - (firstPages[at] ?? 0)) / (sections[at]?.pages ?? 1);
    if (wantedMode() !== mode) build();
    measured = measuredBy();
    for (let index = 0; index < sections.length; index += 1) measureSection(index);
    numberPages();
    let page = (firstPages[at] ?? 0) + Math.round(ratio * (sections[at]?.pages ?? 1));
    const slot = slots[0];
    if (opened) page = openedPage(opened);
    else if (bookmark && slot) page = bookmarkedPage(slot, bookmark);
    turn(page, false);
    followTopic();
    if (opened && topics[opened.topic]?.slug !== "") return;
    writeAddress(addressAt(topics, current, perView()), false);
  }

  const resizeObserver = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    if (!ready || measuredBy() === measured) return;
    resizeTimer = window.setTimeout(relayout, 150);
  });

  // -------------------------------------------------------------------------------------------------
  // Klavye, dokunma, düğmeler, bağlantılar, odak

  function bindEvents(): void {
    prev.addEventListener("click", () => go(current - perView(), true));
    next.addEventListener("click", () => go(current + perView(), true));

    // İçindekiler'deki adlar ve İçindekiler düğmesi kitabı o sayfada açar; sayfa yeniden yüklenmez. Yeni sekmede açma
    // (Ctrl, orta tuş) ve kitapta olmayan adresler tarayıcıya kalır.
    root.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.origin !== location.origin) return;
      const index = topics.findIndex((item) => topicPath(item) === link.pathname);
      if (index < 0) return;
      event.preventDefault();
      openTopic(index, event.detail === 0);
    });

    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      go(current + (event.key === "ArrowRight" ? perView() : -perView()), true);
    });

    let touch: { x: number; y: number } | null = null;
    root.addEventListener(
      "touchstart",
      (event) => {
        const point = event.touches[0];
        const inside = event.target instanceof Node && book?.contains(event.target);
        // Sayfa iki parmakla büyütülmüşken parmak görüntüyü gezdirir (küçük bir görseli okumak gibi); sayfa çevrilmez.
        const zoomed = (window.visualViewport?.scale ?? 1) > ZOOMED_SCALE;
        const alone = event.touches.length === 1 && !zoomed;
        touch = inside && alone && point ? { x: point.clientX, y: point.clientY } : null;
      },
      { passive: true },
    );
    root.addEventListener(
      "touchend",
      (event) => {
        const point = event.changedTouches[0];
        const start = touch;
        touch = null;
        if (!start || !point) return;
        const dx = point.clientX - start.x;
        const dy = point.clientY - start.y;
        if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        go(current + (dx < 0 ? perView() : -perView()), true);
      },
      { passive: true },
    );

    // Klavyeyle görünmez metindeki bir bağlantıya gelinince defter o bağlantının sayfasını açar ve onu işaretler.
    source.addEventListener("focusin", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      const slot = slots[0];
      if (!link || !slot) return;
      const index = Array.from(text.querySelectorAll("a")).indexOf(link);
      settle();
      fill(slot, 0);
      const copy = slot.flow.querySelectorAll("a")[index];
      const page = copy ? pageIn(slot, copy) : 0;
      go(page, false);
      renderSlots();
      for (const item of slots) {
        if (item.section === 0) item.flow.querySelectorAll("a")[index]?.classList.add("is-focused");
      }
    });
    source.addEventListener("focusout", () => {
      for (const slot of slots) {
        for (const link of Array.from(slot.flow.querySelectorAll("a.is-focused"))) link.classList.remove("is-focused");
      }
      window.setTimeout(followTopic);
    });

    window.addEventListener("popstate", openAddress);
    window.addEventListener("hashchange", openAddress);

    fontButton?.addEventListener("click", () => {
      const plain = !root.classList.contains("notebook--plain");
      settle();
      markPlace();
      root.classList.toggle("notebook--plain", plain);
      fontButton.textContent = plain ? labels.hand : labels.plain;
      storePlain(plain);
      // Yazı hemen değişir; kitabın yeniden ölçülmesi (yavaş telefonda bir iki saniye) ondan sonraya kalır.
      window.requestAnimationFrame(() => window.setTimeout(relayout));
    });

    // Yazı tipi geç yüklendiyse sayfalar yeniden ölçülür.
    document.fonts?.addEventListener("loadingdone", relayout);
    ready = true;
  }

  // -------------------------------------------------------------------------------------------------
  // Başlangıç

  /** İlk ölçme parça parça yapılır: uzun kitapta sayfa donmasın. Bu sırada kâğıt görünür, defter gizlidir. */
  async function measureBook(): Promise<void> {
    let since = performance.now();
    for (let index = 0; index < sections.length; index += 1) {
      measureSection(index);
      if (performance.now() - since < MEASURE_SLICE_MS) continue;
      await delay(0);
      since = performance.now();
    }
  }

  async function start(): Promise<void> {
    const [parts] = await Promise.all([
      Promise.race([loadBook(root.dataset.book), delay(BOOK_WAIT_MS).then(() => null)]),
      fontsLoaded(),
    ]);
    const slug = root.dataset.topic ?? "";
    // Bu not kitapta yoksa (sayfa eski, not az önce kaldırıldı) yalnız sayfadaki metin gösterilir.
    const known = slug === "" || parts?.some((part) => part.querySelector(`[data-topic="${slug}"]`));
    if (parts && known) useBook(parts);
    else useSheet();
    build();
    measured = measuredBy();
    await measureBook();
    numberPages();
    root.classList.add("notebook--paged");
    root.classList.remove("notebook--loading");
    pager.hidden = false;
    if (fontButton) fontButton.hidden = false;
    openAddress();
    bindEvents();
    // Ölçme sürerken ekranın boyu değiştiyse (telefon döndürüldü) sayfalar yeniden ölçülür.
    if (measuredBy() !== measured) relayout();
  }

  protect(root);
  if (readPlain()) {
    root.classList.add("notebook--plain");
    if (fontButton) fontButton.textContent = labels.hand;
  }
  // Konu bağlantıyla açılınca klavye odağı metnin başına geçer.
  source.tabIndex = -1;
  root.classList.add("notebook--loading");
  start().catch((error: unknown) => {
    // Defter kurulamazsa sayfa uzun kâğıt olarak okunmaya devam eder.
    console.error(error);
    book?.remove();
    resizeObserver.disconnect();
    root.classList.remove("notebook--loading", "notebook--paged", "notebook--spread", "notebook--single");
  });
}

const notebook = document.querySelector<HTMLElement>("[data-notebook]");
if (notebook) setup(notebook);
