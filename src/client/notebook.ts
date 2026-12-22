// Ders notlarının defteri (yalnız ders notu sayfalarında yüklenir). Sayfa betik olmadan da okunur: not tek uzun bir
// kâğıttır. Bu betik:
//
//   * Notun metnini defterin sayfalarına böler. Metin, sayfa yüksekliğinde CSS sütunlarına akar; her sütun bir
//     sayfadır. Her sayfa yuvası metnin bir kopyasını taşır ve kendi sütununu gösterir (scrollLeft). Asıl metin
//     sayfada kalır ama görünmez olur: ekran okuyucular onu okur, defterdeki kopyalar aria-hidden'dır.
//   * Geniş ekranda iki yana açılmış defter, dar ekranda tek sayfa gösterir. Sayfa, 3B bir yaprak dönüşüyle çevrilir
//     (Web Animations); hareketi azaltma ayarı açıksa animasyon yoktur.
//   * Önceki ve sonraki sayfa düğmeleri, klavyede ← ve →, telefonda parmakla kaydırma. Adresteki #sayfa-N o sayfayı
//     açar; çevirdikçe adres güncellenir (geçmişe kayıt eklenmez).
//   * "Düz yazı" düğmesi el yazısı yerine sitenin yazı tipine geçer; tercih bu tarayıcıda saklanır.
//   * Kopyalama, sağ tık, sürükleme, Ctrl+S ve Ctrl+P engellenir. Yazdırma CSS ile de kapalıdır (yalnız uyarı çıkar).
//
// Satır içi stil kullanılmaz: sayfanın konumu scrollLeft ile, görselin yüksekliği data-satir özniteliğiyle verilir
// (src/styles/site.css, "Ders notları").

const SPREAD_MIN_WIDTH = 880;
const PAGE_HASH_RE = /^#sayfa-(\d{1,4})$/;
const FONT_KEY = "kb-ders-notlari:yazi";
const FLIP_MS = 650;
const TURN_MS = 450;
const FONT_WAIT_MS = 3000;
/** Bundan büyükse sayfa iki parmakla büyütülmüştür (küçük yuvarlama farkları sayılmaz). */
const ZOOMED_SCALE = 1.05;
const EASING = "cubic-bezier(0.45, 0.05, 0.3, 1)";

type Mode = "spread" | "single";

interface Slot {
  page: HTMLElement;
  window: HTMLElement;
  flow: HTMLElement;
  number: HTMLElement;
  /** Gösterilen sayfa (0'dan); boş sayfada -1. */
  shown: number;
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
  const source = root.querySelector<HTMLElement>("[data-notebook-source]");
  const text = source?.querySelector<HTMLElement>(".notebook__text");
  const pager = root.querySelector<HTMLElement>("[data-notebook-pager]");
  const prevButton = root.querySelector<HTMLButtonElement>("[data-notebook-prev]");
  const nextButton = root.querySelector<HTMLButtonElement>("[data-notebook-next]");
  const status = root.querySelector<HTMLElement>("[data-notebook-status]");
  const fontButton = root.querySelector<HTMLButtonElement>("[data-notebook-font]");
  if (!source || !text || !pager || !prevButton || !nextButton || !status) return;
  const prev: HTMLButtonElement = prevButton;
  const next: HTMLButtonElement = nextButton;
  const statusLine: HTMLElement = status;
  const labels = {
    page: root.dataset.pageLabel || "Sayfa",
    plain: root.dataset.plainLabel || "Düz yazı",
    hand: root.dataset.handLabel || "El yazısı",
  };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  let mode: Mode = "single";
  let book: HTMLElement | null = null;
  let spread: HTMLElement | null = null;
  let spiral: HTMLElement | null = null;
  let leaf: HTMLElement | null = null;
  let slots: Slot[] = [];
  let faces: Slot[] = [];
  let pages = 1;
  let step = 1;
  let current = 0;
  let animation: Animation | null = null;
  let pending: (() => void) | null = null;
  let observed = "";
  let resizeTimer = 0;

  const perView = () => (mode === "spread" ? 2 : 1);
  const lastStart = () => Math.floor((pages - 1) / perView()) * perView();
  const align = (index: number) => Math.min(lastStart(), Math.max(0, Math.floor(index / perView()) * perView()));

  // -------------------------------------------------------------------------------------------------
  // Defterin kurulması

  function makeSlot(parent: HTMLElement, classes: string): Slot {
    const page = element("div", `notebook__page notebook__paper ${classes}`, parent);
    const view = element("div", "notebook__window", page);
    const flow = element("div", "notebook__flow notebook__text", view);
    for (const child of Array.from(text?.childNodes ?? [])) flow.append(child.cloneNode(true));
    element("div", "notebook__tail", flow);
    for (const link of Array.from(flow.querySelectorAll("a"))) link.tabIndex = -1;
    const number = element("span", "notebook__number", page);
    const slot: Slot = { page, window: view, flow, number, shown: -1 };
    // Tarayıcı pencereyi kendisi kaydırırsa (sayfada ara gibi) defter o sayfaya geçer.
    view.addEventListener("scroll", () => onWindowScroll(slot), { passive: true });
    return slot;
  }

  function build(): void {
    book?.remove();
    mode = root.clientWidth >= SPREAD_MIN_WIDTH ? "spread" : "single";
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
    source?.before(book);
    observed = "";
    resizeObserver.disconnect();
    const first = slots[0];
    if (first) resizeObserver.observe(first.window);
  }

  /**
   * Görsellerin yüksekliği çizgi aralığının katına yuvarlanır. Görsel en çok yarım sayfa boyundadır: büyük bir görsel
   * sayfanın altına sığmayıp sonraki sayfaya geçtiğinde arkasında büyük bir boşluk kalmasın.
   */
  function sizeImages(line: number, linesPerPage: number): void {
    const lists = [...slots, ...faces].map((slot) => Array.from(slot.flow.querySelectorAll<HTMLImageElement>("img")));
    const reference = lists[0] ?? [];
    if (reference.length === 0) return;
    for (const list of lists) for (const image of list) delete image.dataset.satir;
    const counts = reference.map((image) => {
      const height = image.getBoundingClientRect().height;
      const most = Math.max(4, Math.floor(linesPerPage / 2));
      return String(Math.min(most, Math.max(1, Math.ceil((height - 0.5) / line))));
    });
    for (const list of lists) {
      list.forEach((image, index) => {
        image.dataset.satir = counts[index] ?? "1";
      });
    }
  }

  /**
   * Sayfanın genişliğine sığmayan tablolar kademe kademe sıkıştırılır (data-sik): 1 ve 2 yazıyı ve hücre boşluğunu
   * küçültür, 3 sözcükleri de böler; tablo sığdığı ilk kademede kalır. Sayfalara bölünen tablonun parçaları tek tek
   * ölçülür: getBoundingClientRect() parçaların hepsini saran kutuyu verir ve sığan tabloyu da geniş gösterir.
   */
  function fitTables(columnWidth: number): void {
    const lists = [...slots, ...faces].map((slot) => Array.from(slot.flow.querySelectorAll<HTMLElement>("table")));
    const reference = lists[0] ?? [];
    if (reference.length === 0) return;
    for (const list of lists) for (const table of list) delete table.dataset.sik;
    for (const level of ["1", "2", "3"]) {
      const wide = reference.map((table) =>
        Array.from(table.getClientRects()).some((part) => part.width > columnWidth + 1),
      );
      if (!wide.includes(true)) return;
      for (const list of lists) {
        list.forEach((table, index) => {
          if (wide[index]) table.dataset.sik = level;
        });
      }
    }
  }

  function measure(): void {
    const first = slots[0];
    if (!first) return;
    const flow = first.flow;
    const style = getComputedStyle(flow);
    const line = Number.parseFloat(style.lineHeight) || 30;
    const padLeft = Number.parseFloat(style.paddingLeft) || 0;
    const padRight = Number.parseFloat(style.paddingRight) || 0;
    const padTop = Number.parseFloat(style.paddingTop) || 0;
    const gap = Number.parseFloat(style.columnGap) || 0;
    const columnWidth = flow.clientWidth - padLeft - padRight;
    step = columnWidth + gap;
    fitTables(columnWidth);
    sizeImages(line, Math.max(1, Math.round((flow.clientHeight - padTop) / line)));
    const tail = flow.querySelector(".notebook__tail");
    const start = flow.getBoundingClientRect().left + padLeft;
    pages = tail ? Math.max(1, Math.round((tail.getBoundingClientRect().left - start) / step)) : 1;
    drawRings();
  }

  function drawRings(): void {
    if (!spiral || !spread) return;
    const count = Math.max(6, Math.round((spread.clientHeight - 36) / 30));
    if (spiral.childElementCount === count) return;
    spiral.replaceChildren(...Array.from({ length: count }, () => element("i", "notebook__ring")));
  }

  // -------------------------------------------------------------------------------------------------
  // Sayfaların gösterilmesi

  function show(slot: Slot | undefined, index: number): void {
    if (!slot) return;
    const valid = index >= 0 && index < pages;
    slot.page.classList.toggle("notebook__page--blank", !valid);
    slot.number.textContent = valid ? String(index + 1) : "";
    slot.shown = valid ? index : -1;
    slot.window.scrollLeft = valid ? index * step : 0;
  }

  function renderSlots(): void {
    show(slots[0], current);
    if (mode === "spread") show(slots[1], current + 1);
  }

  function updatePager(): void {
    const last = Math.min(pages, current + perView());
    prev.disabled = current <= 0;
    next.disabled = last >= pages;
    const range = last > current + 1 ? `${current + 1}–${last}` : String(current + 1);
    statusLine.textContent = `${labels.page} ${range} / ${pages}`;
  }

  function updateHash(): void {
    const hash = current > 0 ? `#sayfa-${current + 1}` : "";
    if (location.hash === hash) return;
    history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`);
  }

  /** Süren çevirme hemen biter (yeni bir çevirme ya da yeniden ölçme öncesinde). */
  function settle(): void {
    const done = pending;
    pending = null;
    done?.();
  }

  function go(index: number, animate: boolean): void {
    settle();
    const target = align(index);
    if (target === current) {
      renderSlots();
      updatePager();
      return;
    }
    const forward = target > current;
    const adjacent = Math.abs(target - current) === perView();
    if (!animate || !adjacent || reduceMotion.matches || !leaf || typeof leaf.animate !== "function") {
      current = target;
      renderSlots();
      updatePager();
      updateHash();
      return;
    }
    flip(forward, target);
  }

  /** Yaprak çevirme: önündeki sayfa kalkar, arkasındaki sayfa öbür yana iner. Altındaki sayfa önceden hazırlanır. */
  function flip(forward: boolean, target: number): void {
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
        show(back, from + 2);
        show(slots[1], from + 3);
      } else {
        show(front, from);
        show(back, from - 1);
        show(slots[0], from - 2);
      }
    } else if (front) {
      if (forward) {
        show(front, from);
        show(slots[0], from + 1);
      } else {
        show(front, from - 1);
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
    animation = running;
    current = target;
    updatePager();
    updateHash();
    const complete = () => {
      leaf?.classList.add("notebook__leaf--idle");
      running.cancel();
      if (animation === running) animation = null;
      renderSlots();
    };
    pending = complete;
    running.addEventListener("finish", () => {
      if (pending === complete) settle();
    });
  }

  function onWindowScroll(slot: Slot): void {
    if (slot.shown < 0 || pending || !slots.includes(slot)) return;
    const expected = slot.shown * step;
    if (Math.abs(slot.window.scrollLeft - expected) <= 2) return;
    go(Math.round(slot.window.scrollLeft / step), false);
  }

  /** Yeniden ölçme (ekranın boyu, yazı tipi): okunan yer, notun aynı oranındaki sayfada kalır. */
  function relayout(rebuild: boolean): void {
    settle();
    const ratio = pages > 1 ? current / pages : 0;
    if (rebuild) build();
    measure();
    current = align(Math.round(ratio * pages));
    renderSlots();
    updatePager();
    updateHash();
  }

  const resizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect;
    if (!box) return;
    const size = `${Math.round(box.width)}x${Math.round(box.height)}`;
    if (observed === "") {
      observed = size;
      return;
    }
    if (size === observed) return;
    observed = size;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      const wanted: Mode = root.clientWidth >= SPREAD_MIN_WIDTH ? "spread" : "single";
      relayout(wanted !== mode);
    }, 150);
  });

  // -------------------------------------------------------------------------------------------------
  // Klavye, dokunma, düğmeler, odak

  function bindEvents(): void {
    prev.addEventListener("click", () => go(current - perView(), true));
    next.addEventListener("click", () => go(current + perView(), true));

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
    source?.addEventListener("focusin", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      const first = slots[0];
      if (!link || !text || !first) return;
      const index = Array.from(text.querySelectorAll("a")).indexOf(link);
      const copy = first.flow.querySelectorAll("a")[index];
      if (!copy) return;
      const style = getComputedStyle(first.flow);
      const start = first.flow.getBoundingClientRect().left + (Number.parseFloat(style.paddingLeft) || 0);
      const page = Math.floor((copy.getBoundingClientRect().left - start + 1) / step);
      go(Math.max(0, Math.min(pages - 1, page)), false);
      for (const slot of slots) slot.flow.querySelectorAll("a")[index]?.classList.add("is-focused");
    });
    source?.addEventListener("focusout", () => {
      for (const slot of slots) {
        for (const link of Array.from(slot.flow.querySelectorAll("a.is-focused"))) link.classList.remove("is-focused");
      }
    });

    window.addEventListener("hashchange", () => {
      const match = PAGE_HASH_RE.exec(location.hash);
      go(match ? Number(match[1]) - 1 : 0, false);
    });

    fontButton?.addEventListener("click", () => {
      const plain = !root.classList.contains("notebook--plain");
      root.classList.toggle("notebook--plain", plain);
      fontButton.textContent = plain ? labels.hand : labels.plain;
      storePlain(plain);
      relayout(false);
    });

    // Yazı tipi geç yüklendiyse sayfalar yeniden ölçülür.
    document.fonts?.addEventListener("loadingdone", () => relayout(false));
  }

  // -------------------------------------------------------------------------------------------------
  // Başlangıç

  protect(root);
  if (readPlain()) {
    root.classList.add("notebook--plain");
    if (fontButton) fontButton.textContent = labels.hand;
  }
  root.classList.add("notebook--loading");
  void fontsLoaded().then(() => {
    try {
      build();
      measure();
      const match = PAGE_HASH_RE.exec(location.hash);
      current = align(match ? Number(match[1]) - 1 : 0);
      renderSlots();
      updatePager();
      root.classList.add("notebook--paged");
      root.classList.remove("notebook--loading");
      pager.hidden = false;
      if (fontButton) fontButton.hidden = false;
      bindEvents();
    } catch (error) {
      // Defter kurulamazsa not uzun kâğıt olarak okunmaya devam eder.
      console.error(error);
      book?.remove();
      resizeObserver.disconnect();
      root.classList.remove("notebook--loading", "notebook--paged", "notebook--spread", "notebook--single");
    }
  });
}

const notebook = document.querySelector<HTMLElement>("[data-notebook]");
if (notebook) setup(notebook);
