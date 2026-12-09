// Canlı soru (yayın sayfası): sohbet bölümündeki soru kartı. Sohbet bağlantısının sahibi src/client/chat.ts'tir;
// hello ve soru çerçeveleri (q, qres, answered, verified) oradan bu modüle gelir, cevap oradan gider. Sunucu
// tarafı: src/chat/room.ts (cevaplar ve sonuç), src/routes/chat.ts (doğrulama ucu).
//
//   * Kart yayındaki ya da en son kapanan soruyu gösterir; soru yoksa gizlidir. Kart sohbetin mesaj penceresinin
//     içinde, mesajların üstünde durur: pencerenin yüksekliği sabittir, kart açılıp kapanınca sayfa kaymaz.
//     İzleyici kartı gizleyip mesajlara yer açabilir; yeni soru gelince kart yeniden açılır.
//   * Şıklı soru: şıkka dokununca cevap gider. Cevaplayan güncel sonucu görür (oda en çok saniyede bir gönderir);
//     soru kapanınca herkes görür ve doğru şık ("Kapanınca doğru şıkkı göster" açıksa) işaretlenir.
//   * Açık uçlu soru: cevap sohbette takma adla görünecekse (sohbet herkese açık ya da onaylı) önce sohbete
//     katılmak gerekir. "Sadece yönetici" ve "Yorum kapalı" modlarında cevabı yalnız yönetici görür.
//   * Sohbete katılmamış ve daha önce doğrulanmamış cihaz, ilk cevaptan önce bot doğrulamasından (Turnstile) geçer:
//     Worker takma adsız, kısa ömürlü bir bilet verir; bilet cevapla birlikte odaya gider. Cihaz çerezi yoksa
//     doğrulamada yazılır: bağlantı yeni çerezle yeniden açılır, cevap hello gelince gider.
//   * Saniyelik sonuç güncellemeleri ekran okuyucuda okunmaz; yalnız durum satırı ("Cevabın alındı.") okunur.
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
  type QuestionTally,
  type QuestionView,
  sharePercents,
} from "../shared/live-question.ts";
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
  /** Sohbetin katılma formuna götürür. */
  focusJoin(): void;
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

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function initQuestion(card: HTMLElement, host: QuestionHost): QuestionCard {
  const texts = parseTexts(card.dataset.chatQTexts);
  const toggle = must<HTMLButtonElement>(card, "[data-chat-q-toggle]");
  const body = must<HTMLElement>(card, "[data-chat-q-body]");
  const textLine = must<HTMLElement>(card, "[data-chat-q-text]");
  const options = must<HTMLOListElement>(card, "[data-chat-q-options]");
  const totalLine = must<HTMLElement>(card, "[data-chat-q-total]");
  const joinBox = must<HTMLElement>(card, "[data-chat-q-join]");
  const joinButton = must<HTMLButtonElement>(joinBox, "button");
  const form = must<HTMLFormElement>(card, "[data-chat-q-form]");
  const input = must<HTMLTextAreaElement>(form, "textarea");
  const counter = must<HTMLElement>(form, "[data-chat-q-count]");
  const sendButton = must<HTMLButtonElement>(form, "button[type=submit]");
  const privateNote = must<HTMLElement>(card, "[data-chat-q-private]");
  const statusLine = must<HTMLElement>(card, "[data-chat-q-status]");
  const errorLine = must<HTMLElement>(card, "[data-chat-q-error]");
  // Kutu yalnız ziyaretçinin bir şey yapması gerekirse görünür; çoğu zaman doğrulama görünmeden biter.
  const check = createCheck({
    siteKey: host.siteKey,
    action: QUESTION_VERIFY_ACTION,
    box: must<HTMLElement>(card, "[data-chat-q-turnstile]"),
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
  /** Doğrulama belirteci sunucuda kullanıldı: sonraki doğrulamada yenisi istenir. */
  let tokenUsed = false;
  /** Kartın gönderdiği cevapların kimlikleri: odanın hata çerçevesi bunlardan biriyle gelirse kartındır. */
  const issued = new Set<string>();
  // Ekrandaki şıkların biçimi değişmedikçe şıklar yeniden çizilmez, yalnız sayılar güncellenir.
  let drawn = "";
  let rows: ResultRow[] = [];

  // -----------------------------------------------------------------------------------------------
  // Görünüm

  function setText(element: HTMLElement, text: string): void {
    element.textContent = text;
    element.hidden = text === "";
  }

  function answeredHere(): boolean {
    return question !== null && mine?.id === question.id;
  }

  function updateCount(): void {
    const length = [...input.value].length;
    counter.textContent = `${length} / ${LIMITS.chat.messageMax}`;
    counter.classList.toggle("counter--over", length > LIMITS.chat.messageMax);
  }

  function render(): void {
    const q = question;
    card.hidden = q === null;
    if (!q) return;
    const state = host.state();
    const open = q.st === "open" && !state.ended;
    const answered = answeredHere();
    const busy = pending !== null;
    const canAnswer = open && !answered && !state.blocked;

    body.hidden = collapsed;
    toggle.textContent = collapsed ? texts.show : texts.hide;
    toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    textLine.textContent = q.b;

    if (q.k === "choice") {
      const results = tally !== null && (answered || !open);
      drawChoices(q, results, !canAnswer || busy);
    } else {
      drawn = "";
      rows = [];
      options.replaceChildren();
      options.hidden = true;
      setText(totalLine, "");
    }

    // Açık uçlu cevap sohbette takma adla görünecekse önce sohbete katılmak gerekir.
    const toChat = state.mode === "open" || state.mode === "approval";
    const writing = q.k === "open" && canAnswer;
    const needsJoin = toChat && state.me === null;
    joinBox.hidden = !(writing && needsJoin);
    form.hidden = !(writing && !needsJoin);
    privateNote.hidden = !(writing && !toChat);
    sendButton.disabled = busy;
    sendButton.setAttribute("aria-busy", busy ? "true" : "false");

    let status = "";
    if (pending?.phase === "verify" && check.enabled) status = "Doğrulama tamamlanıyor…";
    else if (!open) status = texts.closed;
    else if (answered) status = texts.answered;
    else if (state.blocked) status = answerErrorText("blocked");
    setText(statusLine, status);
  }

  function drawChoices(q: QuestionView, results: boolean, disabled: boolean): void {
    const letters = lettersOnly(q.o);
    const mark = answeredHere() ? mine?.ch : undefined;
    const correct = results ? q.x : undefined;
    const key = JSON.stringify([q.id, results, q.o, mark ?? null, correct ?? null]);
    if (key !== drawn) {
      drawn = key;
      rows = [];
      options.className = "chat-q__options";
      options.classList.toggle("chat-q__options--letters", letters);
      options.classList.toggle("chat-q__options--results", results);
      options.classList.toggle("chat-q__options--revealed", correct !== undefined);
      options.replaceChildren(
        ...q.o.map((text, index) =>
          results ? resultItem(text, index, letters, mark, correct) : choiceItem(text, index, letters),
        ),
      );
      options.hidden = false;
    }
    if (results) {
      paintTally();
      return;
    }
    setText(totalLine, "");
    for (const button of Array.from(options.querySelectorAll<HTMLButtonElement>("button[data-choice]"))) {
      button.disabled = disabled;
      const chosen = pending !== null && pending.id === q.id && pending.ch === Number(button.dataset.choice);
      button.setAttribute("aria-busy", chosen ? "true" : "false");
    }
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
    text: string,
    index: number,
    letters: boolean,
    mark: number | undefined,
    correct: number | undefined,
  ): HTMLLIElement {
    const item = document.createElement("li");
    item.className = "chat-q__result";
    item.append(span("chat-q__letter", OPTION_LETTERS[index] ?? "?"));
    if (!letters) item.append(" ", span("chat-q__option", text));
    const share = span("chat-q__share", "");
    const bar = document.createElement("progress");
    bar.className = "chat-q__bar";
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute("aria-hidden", "true");
    item.append(" ", share, bar);
    const tags: HTMLSpanElement[] = [];
    if (index === correct) {
      item.classList.add("chat-q__result--correct");
      tags.push(span("chat-q__tag chat-q__tag--correct", texts.correct));
    }
    if (index === mark) {
      item.classList.add("chat-q__result--mine");
      tags.push(span("chat-q__tag", texts.mine));
    }
    if (tags.length > 0) {
      const box = span("chat-q__tags", "");
      tags.forEach((tag, position) => {
        if (position > 0) box.append(" ");
        box.append(tag);
      });
      item.append(" ", box);
    }
    rows.push({ share, bar });
    return item;
  }

  /** Yüzdeleri ve toplamı günceller (şıklar yeniden çizilmez). */
  function paintTally(): void {
    if (!tally) return;
    const counts = tally.c;
    const shares = sharePercents(rows.map((_, index) => counts[index] ?? 0));
    rows.forEach((row, index) => {
      const share = shares[index] ?? 0;
      row.share.textContent = `%${share}`;
      row.bar.value = share;
    });
    setText(totalLine, `${texts.total}: ${tally.n}`);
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
    setText(errorLine, message);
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
      input.value = "";
      updateCount();
      setText(errorLine, "");
    }
    if (next?.r) tally = next.r;
    if (mark !== undefined) mine = next && mark?.id === next.id ? mark : null;
    if (pending && (!next || pending.id !== next.id || next.st !== "open" || mine?.id === pending.id)) clearPending();
  }

  function submit(answer: { ch: number } | { text: string }): void {
    const q = question;
    const state = host.state();
    if (pending || !q || q.st !== "open" || state.ended || state.blocked || answeredHere()) return;
    setText(errorLine, "");
    if (!state.connected) {
      setText(errorLine, "Sohbete bağlı değilsin. Bağlantı gelince tekrar dene.");
      return;
    }
    const c = randomId();
    issued.add(c);
    const current: Pending = { id: q.id, c, phase: "verify", ...answer };
    pending = current;
    if (verified || state.me !== null) dispatch(current);
    else void verify(current);
    render();
  }

  function submitText(): void {
    const text = cleanMessage(input.value);
    const problem = messageProblem(text, host.filter);
    if (problem) {
      setText(errorLine, answerErrorText(problem));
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
          if (rows.length > 0) paintTally();
        }
        return true;
      case "answered": {
        // Cihazın bütün sekmeleri alır; c yalnız cevabı gönderen sekmeyi ilgilendirir.
        if (question && frame.id === question.id) {
          mine = frame.ch === undefined ? { id: frame.id } : { id: frame.id, ch: frame.ch };
          if (frame.r) tally = frame.r;
          setText(errorLine, "");
        }
        if (pending && (pending.c === frame.c || pending.id === frame.id)) {
          if (pending.text !== undefined) {
            input.value = "";
            updateCount();
          }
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

  options.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest<HTMLButtonElement>("button[data-choice]");
    if (!button || button.disabled) return;
    submit({ ch: Number(button.dataset.choice) });
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitText();
  });
  input.addEventListener("keydown", (event) => {
    // Enter gönderir; Shift+Enter ve yazı girişi (IME) sürerken basılan Enter göndermez.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submitText();
    }
  });
  input.addEventListener("input", () => {
    updateCount();
    if (!errorLine.hidden) setText(errorLine, "");
  });
  toggle.addEventListener("click", () => {
    collapsed = !collapsed;
    render();
  });
  joinButton.addEventListener("click", () => host.focusJoin());

  // Doğrulama, kartla etkileşim başlayınca hazırlanır: şıkka dokunulduğunda çoğu zaman tamamlanmış olur. Bütün
  // izleyicilere yüklenmez; yalnız soruyu cevaplayacak gibi görünen, doğrulanmamış izleyiciye.
  const prepare = () => {
    if (question?.st !== "open" || verified || tokenUsed || answeredHere()) return;
    if (host.state().me !== null) return;
    void check.show().catch(() => undefined);
  };
  card.addEventListener("pointerenter", prepare);
  card.addEventListener("focusin", prepare);

  updateCount();
  return { hello, apply, owns: (c) => issued.has(c), error, refresh };
}
