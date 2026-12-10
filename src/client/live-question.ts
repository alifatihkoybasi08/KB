// Canlı soru (yayın sayfası): sohbet bölümündeki soru kartı. Sohbet bağlantısının sahibi src/client/chat.ts'tir;
// hello ve soru çerçeveleri (q, qres, answered, verified) oradan bu modüle gelir, cevap oradan gider. Sunucu
// tarafı: src/chat/room.ts (cevaplar ve sonuç), src/routes/chat.ts (doğrulama ucu).
//
//   * Kart yayındaki ya da en son kapanan soruyu gösterir; soru yoksa gizlidir. İzleyici kartı gizleyip mesajlara
//     yer açabilir; yeni soru gelince kart yeniden açılır.
//   * Şıklı soru: şıkka dokununca cevap gider. Cevaplayan güncel sonucu görür (oda en çok saniyede bir gönderir);
//     soru kapanınca herkes görür ve doğru şık ("Kapanınca doğru şıkkı göster" açıksa) işaretlenir.
//   * Açık uçlu soru: cevap sohbette takma adla görünecekse (sohbet herkese açık ya da onaylı) önce sohbete
//     katılmak gerekir. "Sadece yönetici" ve "Yorum kapalı" modlarında cevabı yalnız yönetici görür.
//   * Sohbete katılmamış ve daha önce doğrulanmamış cihaz, ilk cevaptan önce bot doğrulamasından (Turnstile) geçer:
//     Worker takma adsız, kısa ömürlü bir bilet verir; bilet cevapla birlikte odaya gider. Cihaz çerezi yoksa
//     doğrulamada yazılır: bağlantı yeni çerezle yeniden açılır, cevap hello gelince gider.
//   * Süreli soru setinde soru çerçevesi sorunun kapanmasına kalan süreyi de getirir (e): kartın başlığının yanında
//     geri sayım görünür. Sayım bu cihazın saatine değil, çerçevenin geldiği ana göre yapılır; her yeni çerçeve
//     sayımı düzeltir. Soruyu sıfırda oda kapatır; set duraklatılınca çerçevede süre gelmez ve sayım gizlenir.
//
// Düzen kayması (CLS). Kart, yüksekliği sabit mesaj penceresinin altında, mesajların altındadır: mesaj listesinin
// üst kenarı hiç oynamaz, kart açılınca liste yalnız alttan kısalır (en alttaysa en altta kalır, src/client/chat.ts).
// Kartın alt kenarı sabit olduğu için kartın yüksekliği değişince üst kenarı oynar; Chrome'un ölçümü bunu kayma
// sayardı. Bu yüzden kartın biçimi (soru, şıklar, sonuç, durum, hata, form) sunucudan gelen bir değişiklikle
// değişince kart, sayfadaki boş iskeletin yeni bir kopyasıyla baştan çizilir: yeni öğeler kayma sayılmaz. Odak
// ve yazılmakta olan cevap yeni karta taşınır. İzleyicinin kendi dokunuşundan hemen sonraki değişiklikler (kartı
// gizlemek, cevabı göndermek, yazarken hatanın silinmesi) kayma sayılmadığı için yerinde yapılır. Saniyelik sonuç
// güncellemesi yalnız sayıları değiştirir, kartın yüksekliğini değiştirmez.
//
// Ekran okuyucu. Kart baştan çizildiği için duyurular kartın dışındaki kalıcı, gizli iki bölgeden yapılır: yeni
// soru ve durum ("Cevabın alındı.") nazik bölgeden, hatalar uyarı bölgesinden. Saniyelik sonuç güncellemeleri
// okunmaz.
//
// Sunucudan gelen metinler yalnız textContent ile yazılır.

import {
  type AnswerFrame,
  answerErrorText,
  type ChatErrorCode,
  type ChatHello,
  cleanMessage,
  messageProblem,
  type ServerFrame,
} from "../shared/chat.ts";
import type { ContentFilter } from "../shared/content-filter.ts";
import { LIMITS } from "../shared/limits.ts";
import type { ChatMode } from "../shared/live.ts";
import {
  lettersOnly,
  OPTION_LETTERS,
  QUESTION_VERIFY_ACTION,
  QUESTION_VERIFY_PATH,
  type QuestionAnswerMark,
  type QuestionCardTexts,
  type QuestionKind,
  type QuestionTally,
  type QuestionView,
  sharePercents,
} from "../shared/live-question.ts";
import { formatCountdown } from "../shared/question-sets.ts";
import { createCheck } from "./turnstile.ts";

/** Gönderilen cevaba bu sürede cevap gelmezse yeniden denenebilir. */
const ACK_WAIT_MS = 10_000;
/** Doğrulamadan sonra bağlantının yeniden açılması en çok bu kadar beklenir. */
const CONNECT_WAIT_MS = 30_000;
/** Doğrulamanın tamamlanması en çok bu kadar beklenir. */
const TOKEN_WAIT_MS = 30_000;

/** Sohbetin kartı ilgilendiren durumu (src/client/chat.ts bildirir). */
export interface ChatState {
  connected: boolean;
  mode: ChatMode;
  me: string | null;
  blocked: boolean;
  ended: boolean;
}

/** Kartın sohbetten kullandıkları. */
export interface QuestionHost {
  streamId: string;
  siteKey: string;
  filter: ContentFilter;
  state(): ChatState;
  /** Çerçeveyi sohbet bağlantısından gönderir; bağlı değilse false. */
  send(frame: AnswerFrame): boolean;
  /** Bağlantı bir cihaz çereziyle mi açıldı (hello.device). */
  hasDevice(): boolean;
  /** Bağlantıyı (yeni çerezle) yeniden açar. */
  reconnect(): void;
}

export interface QuestionCard {
  hello(frame: ChatHello): void;
  /** Soru çerçevesini işler; çerçeve kartın değilse false. */
  apply(frame: ServerFrame): boolean;
  /** Hata çerçevesi kartın gönderdiği bir cevaba mı ait. */
  owns(c: string): boolean;
  error(code: ChatErrorCode, c: string): void;
  /** Sohbetin durumu değişti (bağlantı, mod, katılım, engel, yayının bitmesi). */
  refresh(): void;
}

/** Gönderilmekte olan cevap. */
interface Pending {
  id: number;
  c: string;
  ch?: number;
  text?: string;
  ticket?: string;
  /** verify: doğrulama sürüyor; wait: bağlantı bekleniyor; sent: gönderildi, odanın cevabı bekleniyor. */
  phase: "verify" | "wait" | "sent";
  timer?: number;
}

interface ResultRow {
  share: HTMLElement;
  bar: HTMLProgressElement;
}

/** Ekrandaki kartın öğeleri. Kart baştan çizilince yenileri alınır. */
interface View {
  card: HTMLElement;
  toggle: HTMLButtonElement;
  body: HTMLElement;
  text: HTMLElement;
  options: HTMLOListElement;
  total: HTMLElement;
  join: HTMLElement;
  form: HTMLFormElement;
  input: HTMLTextAreaElement;
  counter: HTMLElement;
  send: HTMLButtonElement;
  privateNote: HTMLElement;
  status: HTMLElement;
  error: HTMLElement;
  timer: HTMLElement;
  clock: HTMLElement;
  rows: ResultRow[];
}

/** Kartın biçimi: bunlardan biri değişince kartın yüksekliği değişebilir. */
interface Shape {
  id: number;
  text: string;
  kind: QuestionKind;
  options: string[];
  results: boolean;
  mark: number | null;
  correct: number | null;
  join: boolean;
  form: boolean;
  privateNote: boolean;
  status: string;
  error: string;
  /** Geri sayım görünür mü (süreli soru setinde soru açıkken). */
  timer: boolean;
}

const TEXT_KEYS = ["answered", "closed", "correct", "mine", "total", "hide", "show"] as const;

function parseTexts(raw: string | undefined): QuestionCardTexts {
  const texts: QuestionCardTexts = {
    answered: "",
    closed: "",
    correct: "",
    mine: "",
    total: "",
    hide: "Gizle",
    show: "Göster",
  };
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (typeof data === "object" && data !== null) {
    const record = data as Record<string, unknown>;
    for (const key of TEXT_KEYS) {
      const value = record[key];
      if (typeof value === "string" && value !== "") texts[key] = value;
    }
  }
  return texts;
}

function must<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Soru kartında ${selector} bulunamadı`);
  return element;
}

function span(className: string, text: string): HTMLSpanElement {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
}

function setText(element: HTMLElement, text: string): void {
  element.textContent = text;
  element.hidden = text === "";
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Odaklı öğenin karttaki yeri (kart baştan çizilince odak aynı yere taşınır). */
type FocusSpot = "toggle" | "input" | "send" | `choice:${number}` | "card";

/**
 * Kartı başlatır. root: sohbet bölümü; kartın iskeletini (data-chat-q), doğrulama kutusunu ve duyuru bölgelerini
 * içerir.
 */
export function initQuestion(root: HTMLElement, host: QuestionHost): QuestionCard {
  const first = must<HTMLElement>(root, "[data-chat-q]");
  const texts = parseTexts(first.dataset.chatQTexts);
  const title = first.querySelector(".chat-q__title")?.textContent?.trim() ?? "";
  // Kartın boş iskeleti: kart her baştan çizilişte bunun yeni bir kopyasıyla kurulur.
  const blank = first.cloneNode(true) as HTMLElement;
  const say = must<HTMLElement>(root, "[data-chat-q-say]");
  const alertBox = must<HTMLElement>(root, "[data-chat-q-alert]");
  // Doğrulama kutusu kartın dışındadır (kart baştan çizilince içindeki doğrulama yeniden yüklenmesin). Kutu yalnız
  // ziyaretçinin bir şey yapması gerekirse görünür; çoğu zaman doğrulama görünmeden biter.
  const check = createCheck({
    siteKey: host.siteKey,
    action: QUESTION_VERIFY_ACTION,
    box: must<HTMLElement>(root, "[data-chat-q-turnstile]"),
    waitMs: TOKEN_WAIT_MS,
    appearance: "interaction-only",
  });

  let question: QuestionView | null = null;
  /** Bu cihazın güncel soruya verdiği cevap. */
  let mine: QuestionAnswerMark | null = null;
  let tally: QuestionTally | null = null;
  /** Cihaz bu yayında bot doğrulamasından geçti (ya da sohbete katıldı). */
  let verified = false;
  let collapsed = false;
  let pending: Pending | null = null;
  /** Süreli soru setinde sorunun kapanacağı an (performance.now() cinsinden); sayım yoksa null. */
  let deadline: number | null = null;
  /** Geri sayımı güncelleyen zamanlayıcı. */
  let ticker = 0;
  /** Doğrulama belirteci sunucuda kullanıldı: sonraki doğrulamada yenisi istenir. */
  let tokenUsed = false;
  /** Kartın gönderdiği cevapların kimlikleri: odanın hata çerçevesi bunlardan biriyle gelirse kartındır. */
  const issued = new Set<string>();
  /** Kartta gösterilen hata (cevap gönderilemedi, doğrulama tamamlanamadı…). */
  let errorText = "";
  /** Ekrandaki kartın biçimi (JSON); boşsa kart gizlidir. */
  let drawn = "";
  /** Son duyurulan durum ve soru: aynısı yeniden okunmaz. */
  let saidStatus = "";
  let saidQuestion = 0;

  let view = bind(first);

  // -----------------------------------------------------------------------------------------------
  // Görünüm

  function bind(card: HTMLElement): View {
    const form = must<HTMLFormElement>(card, "[data-chat-q-form]");
    const next: View = {
      card,
      toggle: must<HTMLButtonElement>(card, "[data-chat-q-toggle]"),
      body: must<HTMLElement>(card, "[data-chat-q-body]"),
      text: must<HTMLElement>(card, "[data-chat-q-text]"),
      options: must<HTMLOListElement>(card, "[data-chat-q-options]"),
      total: must<HTMLElement>(card, "[data-chat-q-total]"),
      join: must<HTMLElement>(card, "[data-chat-q-join]"),
      form,
      input: must<HTMLTextAreaElement>(form, "textarea"),
      counter: must<HTMLElement>(form, "[data-chat-q-count]"),
      send: must<HTMLButtonElement>(form, "button[type=submit]"),
      privateNote: must<HTMLElement>(card, "[data-chat-q-private]"),
      status: must<HTMLElement>(card, "[data-chat-q-status]"),
      error: must<HTMLElement>(card, "[data-chat-q-error]"),
      timer: must<HTMLElement>(card, "[data-chat-q-timer]"),
      clock: must<HTMLElement>(card, "[data-chat-q-clock]"),
      rows: [],
    };
    next.options.addEventListener("click", onChoice);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitText();
    });
    next.input.addEventListener("keydown", (event) => {
      // Enter gönderir; Shift+Enter ve yazı girişi (IME) sürerken basılan Enter göndermez.
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submitText();
      }
    });
    next.input.addEventListener("input", () => {
      updateCount();
      if (errorText) {
        errorText = "";
        render(true);
      }
    });
    next.toggle.addEventListener("click", () => {
      collapsed = !collapsed;
      // Kartı gizlemek izleyicinin kendi işidir: yerinde yapılır (kayma sayılmaz).
      applyCollapsed(view);
    });
    card.addEventListener("pointerenter", prepare);
    card.addEventListener("focusin", prepare);
    return next;
  }

  function answeredHere(): boolean {
    return question !== null && mine?.id === question.id;
  }

  function updateCount(): void {
    const length = [...view.input.value].length;
    view.counter.textContent = `${length} / ${LIMITS.chat.messageMax}`;
    view.counter.classList.toggle("counter--over", length > LIMITS.chat.messageMax);
  }

  function applyCollapsed(target: View): void {
    target.body.hidden = collapsed;
    target.toggle.textContent = collapsed ? texts.show : texts.hide;
    target.toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  }

  /** Kartın güncel biçimi; soru yoksa null. */
  function shapeOf(): Shape | null {
    const q = question;
    if (!q) return null;
    const state = host.state();
    const open = q.st === "open" && !state.ended;
    const answered = answeredHere();
    const canAnswer = open && !answered && !state.blocked;
    // Açık uçlu cevap sohbette takma adla görünecekse önce sohbete katılmak gerekir.
    const toChat = state.mode === "open" || state.mode === "approval";
    const writing = q.k === "open" && canAnswer;
    const needsJoin = toChat && state.me === null;
    const results = q.k === "choice" && tally !== null && (answered || !open);
    let status = "";
    if (pending?.phase === "verify" && check.enabled) status = "Doğrulama tamamlanıyor…";
    else if (!open) status = texts.closed;
    else if (answered) status = texts.answered;
    else if (state.blocked) status = answerErrorText("blocked");
    return {
      id: q.id,
      text: q.b,
      kind: q.k,
      options: q.k === "choice" ? q.o : [],
      results,
      mark: results && answered ? (mine?.ch ?? null) : null,
      correct: results ? (q.x ?? null) : null,
      join: writing && needsJoin,
      form: writing && !needsJoin,
      privateNote: writing && !toChat,
      status,
      error: errorText,
      timer: open && deadline !== null,
    };
  }

  /**
   * Kartı günceller. byUser: değişiklik izleyicinin dokunuşunun hemen ardından geliyor (kayma sayılmaz); kart
   * yerinde güncellenir. Yoksa biçim değiştiyse kart baştan çizilir.
   */
  function render(byUser = false): void {
    const shape = shapeOf();
    if (!shape) {
      // Kartın gizlenmesi kayma sayılmaz; liste yalnız alttan uzar.
      view.card.hidden = true;
      drawn = "";
      return;
    }
    const key = JSON.stringify(shape);
    if (key !== drawn) {
      const before = drawn === "" ? null : (JSON.parse(drawn) as Shape);
      if (byUser && before) patch(shape, before);
      else redraw(shape, before);
      drawn = key;
    }
    paintState(shape);
    announce(shape);
  }

  /** Kartı boş iskeletin yeni bir kopyasıyla baştan çizer; odak ve yazılmakta olan cevap yeni karta geçer. */
  function redraw(shape: Shape, before: Shape | null): void {
    const old = view;
    const spot = focusSpot(old);
    const value = old.input.value;
    const selection =
      spot === "input"
        ? ([old.input.selectionStart, old.input.selectionEnd, old.input.selectionDirection] as const)
        : null;
    const card = blank.cloneNode(true) as HTMLElement;
    const next = bind(card);
    applyCollapsed(next);
    next.text.textContent = shape.text;
    drawOptions(next, shape);
    applyParts(next, shape);
    next.input.value = value;
    card.hidden = false;
    view = next;
    updateCount();
    paintState(shape);
    // Aynı sorunun yeni hâlinde izleyici kartın içinde kaldığı yerden devam eder (uzun soruda şıkların altı).
    const scroll = before?.id === shape.id && !old.card.hidden ? old.card.scrollTop : 0;
    old.card.replaceWith(card);
    if (scroll > 0) card.scrollTop = scroll;
    restoreFocus(spot, selection);
  }

  /** İzleyicinin dokunuşundan sonra kartı yerinde günceller (şıklar yalnız biçimleri değiştiyse yeniden yazılır). */
  function patch(shape: Shape, before: Shape): void {
    view.text.textContent = shape.text;
    const optionsChanged =
      shape.id !== before.id ||
      shape.results !== before.results ||
      shape.mark !== before.mark ||
      shape.correct !== before.correct ||
      JSON.stringify(shape.options) !== JSON.stringify(before.options);
    if (optionsChanged) drawOptions(view, shape);
    applyParts(view, shape);
  }

  function applyParts(target: View, shape: Shape): void {
    target.join.hidden = !shape.join;
    target.form.hidden = !shape.form;
    target.privateNote.hidden = !shape.privateNote;
    target.timer.hidden = !shape.timer;
    setText(target.status, shape.status);
    setText(target.error, shape.error);
  }

  /** Biçimi değiştirmeyen durum: düğmelerin kullanılabilirliği ve sonuç sayıları. */
  function paintState(shape: Shape): void {
    const state = host.state();
    const q = question;
    const busy = pending !== null;
    const canAnswer = q !== null && q.st === "open" && !state.ended && !answeredHere() && !state.blocked;
    for (const button of Array.from(view.options.querySelectorAll<HTMLButtonElement>("button[data-choice]"))) {
      button.disabled = !canAnswer || busy;
      const chosen = pending !== null && pending.id === shape.id && pending.ch === Number(button.dataset.choice);
      button.setAttribute("aria-busy", chosen ? "true" : "false");
    }
    view.send.disabled = busy;
    view.send.setAttribute("aria-busy", busy ? "true" : "false");
    if (shape.results) paintTally();
    paintTimer();
  }

  /** Geri sayımı yazar; sayım sürdükçe saniyede birkaç kez yenilenir (yazı yalnız saniye değişince değişir). */
  function paintTimer(): void {
    if (deadline === null || view.timer.hidden) {
      window.clearInterval(ticker);
      ticker = 0;
      return;
    }
    const text = formatCountdown(deadline - performance.now());
    if (view.clock.textContent !== text) view.clock.textContent = text;
    if (ticker === 0) ticker = window.setInterval(paintTimer, 250);
  }

  function drawOptions(target: View, shape: Shape): void {
    target.rows = [];
    if (shape.kind !== "choice") {
      target.options.replaceChildren();
      target.options.hidden = true;
      setText(target.total, "");
      return;
    }
    const letters = lettersOnly(shape.options);
    target.options.className = "chat-q__options";
    target.options.classList.toggle("chat-q__options--letters", letters);
    target.options.classList.toggle("chat-q__options--results", shape.results);
    target.options.classList.toggle("chat-q__options--revealed", shape.correct !== null);
    target.options.replaceChildren(
      ...shape.options.map((text, index) =>
        shape.results
          ? resultItem(target, text, index, letters, shape.mark, shape.correct)
          : choiceItem(text, index, letters),
      ),
    );
    target.options.hidden = false;
    // Toplam satırı sonuçla birlikte görünür; sayılar aynı çizimde yazılır (paintTally).
    if (!shape.results) setText(target.total, "");
  }

  function choiceItem(text: string, index: number, letters: boolean): HTMLLIElement {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-q__choice";
    button.dataset.choice = String(index);
    button.append(span("chat-q__letter", OPTION_LETTERS[index] ?? "?"));
    // Parçaların arasındaki boşluk ekran okuyucu içindir; düzende yer tutmaz (esnek kutu).
    if (!letters) button.append(" ", span("chat-q__option", text));
    item.append(button);
    return item;
  }

  function resultItem(
    target: View,
    text: string,
    index: number,
    letters: boolean,
    mark: number | null,
    correct: number | null,
  ): HTMLLIElement {
    const item = document.createElement("li");
    item.className = "chat-q__result";
    item.append(span("chat-q__letter", OPTION_LETTERS[index] ?? "?"));
    const tags: HTMLSpanElement[] = [];
    if (index === correct) {
      item.classList.add("chat-q__result--correct");
      tags.push(span("chat-q__tag chat-q__tag--correct", texts.correct));
    }
    if (index === mark) {
      item.classList.add("chat-q__result--mine");
      tags.push(span("chat-q__tag", texts.mine));
    }
    const box = span("chat-q__tags", "");
    tags.forEach((tag, position) => {
      if (position > 0) box.append(" ");
      box.append(tag);
    });
    const tagged = tags.length > 0;
    // Etiketler şıkkın metninin yanında durur (sığmazsa altına geçer): kart kısa kalır. Yalnız harf varsa
    // etiketler çubuğun altındadır.
    if (!letters) {
      const label = span("chat-q__label", "");
      label.append(span("chat-q__option", text));
      if (tagged) label.append(" ", box);
      item.append(" ", label);
    }
    const share = span("chat-q__share", "");
    const bar = document.createElement("progress");
    bar.className = "chat-q__bar";
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute("aria-hidden", "true");
    item.append(" ", share, bar);
    if (letters && tagged) item.append(" ", box);
    target.rows.push({ share, bar });
    return item;
  }

  /** Yüzdeleri ve toplamı günceller (şıklar yeniden çizilmez; kartın yüksekliği değişmez). */
  function paintTally(): void {
    if (!tally || view.rows.length === 0) return;
    const counts = tally.c;
    const shares = sharePercents(view.rows.map((_, index) => counts[index] ?? 0));
    view.rows.forEach((row, index) => {
      const share = shares[index] ?? 0;
      row.share.textContent = `%${share}`;
      row.bar.value = share;
    });
    setText(view.total, `${texts.total}: ${tally.n}`);
  }

  function focusSpot(target: View): FocusSpot | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !target.card.contains(active)) return null;
    if (active === target.toggle) return "toggle";
    if (active === target.input) return "input";
    if (active === target.send) return "send";
    if (active.dataset.choice !== undefined) return `choice:${Number(active.dataset.choice)}`;
    return "card";
  }

  function restoreFocus(
    spot: FocusSpot | null,
    selection: readonly [number | null, number | null, "forward" | "backward" | "none" | null] | null,
  ): void {
    if (!spot) return;
    let target: HTMLElement | null = null;
    if (spot === "input") target = view.input;
    else if (spot === "send") target = view.send;
    else if (spot.startsWith("choice:"))
      target = view.options.querySelector<HTMLElement>(`button[data-choice="${spot.slice("choice:".length)}"]`);
    // Aynı öğe yoksa (şıklar sonuca döndü, form kapandı) odak kartın düğmesine geçer.
    const usable = (element: HTMLElement | null): element is HTMLElement =>
      element !== null && !element.closest("[hidden]") && !(element as HTMLButtonElement).disabled;
    if (!usable(target)) target = view.toggle;
    target.focus({ preventScroll: true });
    if (target === view.input && selection) {
      const [start, end, direction] = selection;
      view.input.setSelectionRange(
        start ?? view.input.value.length,
        end ?? view.input.value.length,
        direction ?? "none",
      );
    }
  }

  /** Yeni soruyu ve durumu ekran okuyucuya duyurur (kartın dışındaki kalıcı bölgeden). */
  function announce(shape: Shape): void {
    let message = "";
    if (shape.id !== saidQuestion) {
      saidQuestion = shape.id;
      if (question?.st === "open" && !answeredHere()) message = title ? `${title}: ${shape.text}` : shape.text;
    }
    if (shape.status !== saidStatus) {
      saidStatus = shape.status;
      if (shape.status) message = message ? `${message} ${shape.status}` : shape.status;
    }
    if (message) say.textContent = message;
  }

  /** Hatayı kartta gösterir ve uyarı bölgesinden duyurur. */
  function showError(message: string): void {
    errorText = message;
    if (alertBox.textContent === message) {
      // Aynı uyarı yeniden okunsun diye bölge önce boşaltılır.
      alertBox.textContent = "";
      window.setTimeout(() => {
        alertBox.textContent = message;
      }, 50);
    } else {
      alertBox.textContent = message;
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Soru ve cevap

  function clearPending(): void {
    if (pending) window.clearTimeout(pending.timer);
    pending = null;
  }

  function fail(current: Pending, message: string): void {
    if (pending !== current) return;
    clearPending();
    showError(message);
    render();
  }

  /** Yeni soru, kapanan ya da kaldırılan soru. mark: bu cihazın cevabı (yalnız hello bildirir). */
  function setQuestion(next: QuestionView | null, mark?: QuestionAnswerMark | null): void {
    const same = question !== null && next !== null && question.id === next.id;
    question = next;
    if (!same) {
      mine = null;
      tally = null;
      collapsed = false;
      errorText = "";
      // Yazılmış cevap önceki sorunundur: yeni soruya taşınmaz (kart yeni soruyla baştan çizilir).
      view.input.value = "";
    }
    if (next?.r) tally = next.r;
    // Kalan süre çerçevenin gönderildiği andaki süredir; yoldaki gecikme sayımı en çok bu kadar geciktirir.
    deadline = next?.st === "open" && next.e !== undefined ? performance.now() + next.e : null;
    if (mark !== undefined) mine = next && mark?.id === next.id ? mark : null;
    if (pending && (!next || pending.id !== next.id || next.st !== "open" || mine?.id === pending.id)) clearPending();
  }

  function onChoice(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest<HTMLButtonElement>("button[data-choice]");
    if (!button || button.disabled) return;
    submit({ ch: Number(button.dataset.choice) });
  }

  function submit(answer: { ch: number } | { text: string }): void {
    const q = question;
    const state = host.state();
    if (pending || !q || q.st !== "open" || state.ended || state.blocked || answeredHere()) return;
    errorText = "";
    if (!state.connected) {
      showError("Sohbete bağlı değilsin. Bağlantı gelince tekrar dene.");
      render(true);
      return;
    }
    const c = randomId();
    issued.add(c);
    const current: Pending = { id: q.id, c, phase: "verify", ...answer };
    pending = current;
    if (verified || state.me !== null) dispatch(current);
    else void verify(current);
    render(true);
  }

  function submitText(): void {
    const text = cleanMessage(view.input.value);
    const problem = messageProblem(text, host.filter);
    if (problem) {
      showError(answerErrorText(problem));
      render(true);
      return;
    }
    submit({ text });
  }

  /** İlk cevaptan önceki bot doğrulaması: Worker'dan takma adsız bir bilet alınır. */
  async function verify(current: Pending): Promise<void> {
    try {
      await check.show();
      if (tokenUsed) {
        tokenUsed = false;
        check.reset();
      }
    } catch {
      fail(current, "Doğrulama yüklenemedi. Bağlantını denetleyip tekrar dene.");
      return;
    }
    const token = await check.wait();
    if (pending !== current) return;
    if (check.enabled && !token) {
      fail(current, "Doğrulama tamamlanamadı. Lütfen tekrar dene.");
      return;
    }
    const data = new FormData();
    data.set("yayin", host.streamId);
    if (token) data.set("cf-turnstile-response", token);
    tokenUsed = check.enabled;
    let response: Response;
    let result: Record<string, unknown> | null;
    try {
      response = await fetch(QUESTION_VERIFY_PATH, {
        method: "POST",
        body: data,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      result = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    } catch {
      fail(current, "Sunucuya ulaşılamadı. Bağlantını denetleyip tekrar dene.");
      return;
    }
    if (pending !== current) return;
    if (!response.ok || typeof result?.ticket !== "string") {
      const detail = typeof result?.detail === "string" ? result.detail : "";
      fail(current, detail || "Doğrulama tamamlanamadı. Lütfen tekrar dene.");
      return;
    }
    current.ticket = result.ticket;
    if (host.hasDevice()) {
      dispatch(current);
    } else {
      // İlk doğrulamada cihaz çerezi yazıldı: bağlantı yeni çerezle yeniden açılır, cevap hello gelince gider.
      waitForConnection(current);
      host.reconnect();
    }
    render();
  }

  function dispatch(current: Pending): void {
    window.clearTimeout(current.timer);
    const frame: AnswerFrame = { t: "answer", q: current.id, c: current.c };
    if (current.ch !== undefined) frame.ch = current.ch;
    else frame.text = current.text ?? "";
    if (current.ticket) frame.ticket = current.ticket;
    if (!host.send(frame)) {
      waitForConnection(current);
      return;
    }
    current.phase = "sent";
    current.timer = window.setTimeout(() => fail(current, "Cevap gönderilemedi. Lütfen tekrar dene."), ACK_WAIT_MS);
  }

  function waitForConnection(current: Pending): void {
    window.clearTimeout(current.timer);
    current.phase = "wait";
    current.timer = window.setTimeout(
      () => fail(current, "Sohbete bağlanılamadı. Bağlantı gelince tekrar dene."),
      CONNECT_WAIT_MS,
    );
  }

  // -----------------------------------------------------------------------------------------------
  // Odadan gelenler

  function hello(frame: ChatHello): void {
    verified = frame.verified === true;
    setQuestion(frame.q ?? null, frame.qa ?? null);
    const current = pending;
    if (current && current.phase !== "verify") {
      // Bağlantı yenilendi. Cevap odaya ulaştıysa hello bunu gösterir (yukarıda bekleyen cevap silinir); ulaşmadıysa
      // ya da ulaşıp ulaşmadığı bilinmiyorsa yeniden gönderilir: oda aynı cihazdan ikinci cevabı yazmaz.
      if (frame.device) dispatch(current);
      else fail(current, answerErrorText("device"));
    }
    render();
  }

  function apply(frame: ServerFrame): boolean {
    switch (frame.t) {
      case "q":
        setQuestion(frame.q);
        render();
        return true;
      case "qres":
        // Sonuç herkese gider; cevaplamamış izleyicinin ekranında yalnız soru kapanınca görünür.
        if (question && frame.id === question.id) {
          tally = frame.r;
          paintTally();
        }
        return true;
      case "answered": {
        // Cihazın bütün sekmeleri alır; c yalnız cevabı gönderen sekmeyi ilgilendirir.
        if (question && frame.id === question.id) {
          mine = frame.ch === undefined ? { id: frame.id } : { id: frame.id, ch: frame.ch };
          if (frame.r) tally = frame.r;
          errorText = "";
        }
        if (pending && (pending.c === frame.c || pending.id === frame.id)) {
          if (pending.text !== undefined) view.input.value = "";
          clearPending();
        }
        render();
        return true;
      }
      case "verified":
        verified = true;
        return true;
      default:
        return false;
    }
  }

  function error(code: ChatErrorCode, c: string): void {
    const current = pending;
    if (current?.c !== c) return;
    if (code === "answered") {
      // Soru bu cihazdan (başka bir sekmede ya da bağlantı kopmadan önce) cevaplanmış.
      if (question?.id === current.id && mine?.id !== current.id) mine = { id: current.id };
      clearPending();
      render();
      return;
    }
    if (code === "verify") {
      verified = false;
      current.ticket = undefined;
    }
    fail(current, answerErrorText(code));
  }

  function refresh(): void {
    if (pending && host.state().ended) clearPending();
    render();
  }

  // -----------------------------------------------------------------------------------------------
  // Olaylar

  // Doğrulama, kartla etkileşim başlayınca hazırlanır: şıkka dokunulduğunda çoğu zaman tamamlanmış olur. Bütün
  // izleyicilere yüklenmez; yalnız soruyu cevaplayacak gibi görünen, doğrulanmamış izleyiciye.
  function prepare(): void {
    if (question?.st !== "open" || verified || tokenUsed || answeredHere()) return;
    if (host.state().me !== null) return;
    void check.show().catch(() => undefined);
  }

  updateCount();
  return { hello, apply, owns: (c) => issued.has(c), error, refresh };
}
