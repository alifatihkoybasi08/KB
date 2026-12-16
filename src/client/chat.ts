// Canlı sohbet (yayın sayfası). Sunucu tarafı: src/routes/chat.ts (bağlantı ve katılım), src/chat/room.ts (oda).
//
//   * Sayfa açılınca sohbet bağlantısı (WebSocket) açılır. Oda önce durumu (hello) ve son mesajları (history)
//     gönderir, sonra yeni mesajları tek tek iletir. Yayının modu (kapalı, yalnız yönetici, onaylı, açık)
//     değişince oda bildirir; ekran hemen değişir.
//   * Yazmak için takma adla katılınır: ad tarayıcıda denetlenir (yalnız uyarı), bot doğrulamasından (Turnstile)
//     sonra Worker kısa ömürlü bir bilet verir, bilet bağlantıdan odaya gönderilir. Cihaz çerezi ilk katılımda
//     yazıldığından, bağlantı çerezsiz açılmışsa katılımdan sonra yeniden bağlanılır.
//   * Mesaj gönderilmeden önce uzunluk, bağlantı (URL) ve yasaklı kelime denetiminden geçer (yalnız uyarı; asıl
//     karar odada). Gönderilen mesaj, odanın cevabı gelene kadar kutuda kalır; reddedilirse nedeni yazılır.
//   * Bağlantı açık kalsın diye 30 saniyede bir "ping" gönderilir; cevap gelmezse bağlantı kopmuş sayılır.
//     Kopan bağlantı artan aralıklarla (1, 2, 4 … en çok 30 saniye) yeniden açılır ve son mesajlar yeniden
//     alınır: arada gelen mesajlar eklenir, arada silinenler ekrandan kalkar.
//   * Aynı ağdan (okul, yurt, operatör) ya da aynı tarayıcıdan çok bağlantı varsa oda bağlantıyı nedenini bildiren
//     kodla kapatır: neden ekranda yazar, bağlantı birkaç dakikada bir (sekmeye dönülünce hemen) yeniden denenir.
//   * Bağlıyken sayaç saati ve yayının durumunu buradan alır (src/client/live-events.ts). Yayın bitince oda
//     bağlantıyı kapatır ya da sayaç bitişi bildirir: sohbet kapanır, yeniden bağlanılmaz.
//   * Canlı soru kartı (src/client/live-question.ts) aynı bağlantıyı kullanır: soru çerçeveleri ona iletilir,
//     cevabı bu bağlantıdan gönderir. Soruya verilen cevap sohbette "Soruya cevap" etiketiyle görünür.
//
// Mesajlar yalnız textContent ile yazılır; sunucudan gelen hiçbir metin HTML olarak yorumlanmaz.

import {
  CHAT_CLOSE_DEVICE_FULL,
  CHAT_CLOSE_ENDED,
  CHAT_CLOSE_NETWORK_FULL,
  CHAT_ERROR_MESSAGES,
  CHAT_JOIN_PATH,
  CHAT_PING,
  CHAT_PONG,
  CHAT_SOCKET_PATH,
  type ChatErrorCode,
  type ChatHello,
  type ChatMessage,
  cleanMessage,
  cleanNickname,
  crowdedReconnectDelay,
  messageProblem,
  NICKNAME_MESSAGES,
  nicknameProblem,
  parseServerFrame,
  reconnectDelay,
  type ServerFrame,
} from "../shared/chat.ts";
import { type ContentFilterData, createContentFilter, mergeFilterData } from "../shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../shared/content-filter-data.ts";
import { LIMITS } from "../shared/limits.ts";
import type { ChatMode } from "../shared/live.ts";
import { emit, LIVE_EVENTS } from "./live-events.ts";
import { initQuestion, type QuestionCard } from "./live-question.ts";
import { createCheck } from "./turnstile.ts";

const PING_MS = 30_000;
/** "ping"e bu sürede cevap gelmezse bağlantı kopmuş sayılır. */
const PONG_WAIT_MS = 10_000;
/** Gönderilen mesaja bu sürede cevap gelmezse yeniden denenebilir. */
const ACK_WAIT_MS = 10_000;
/** Doğrulamanın tamamlanması en çok bu kadar beklenir. */
const TOKEN_WAIT_MS = 30_000;
/** Ekranda en çok bu kadar mesaj tutulur; eskiler kalkar. */
const MAX_SHOWN = 200;
/** Liste en alttan bu kadar yakındaysa yeni mesajda en alta kaydırılır. */
const STICK_PX = 48;
const ID_RE = /^[1-9][0-9]{0,11}$/;
/** Bağlantı sınırı doluyken ekranda görünen neden (src/chat/room.ts → refuseConnection). */
const CROWDED_TEXT: Record<number, string> = {
  [CHAT_CLOSE_NETWORK_FULL]:
    "Bu internet bağlantısından (okul, yurt ya da operatör ağı) sohbete çok kişi bağlı. Yayın oynamaya devam eder; sohbete bağlanmak birkaç dakika içinde yeniden denenecek.",
  [CHAT_CLOSE_DEVICE_FULL]:
    "Bu yayının sohbeti bu tarayıcının başka sekmelerinde de açık. Onlardan birini kapatıp bu sekmeye dönünce sohbet burada açılır.",
};

interface Labels {
  pending: string;
  rejected: string;
  badge: string;
  /** Canlı soruya verilen cevabın etiketi. */
  answer: string;
}

function parseJson<T>(raw: string | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function isFilterData(value: unknown): value is ContentFilterData {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return ["exact", "prefix", "allow"].every(
    (key) => Array.isArray(data[key]) && (data[key] as unknown[]).every((item) => typeof item === "string"),
  );
}

function must<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Sohbet bölümünde ${selector} bulunamadı`);
  return element;
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function errorText(code: ChatErrorCode | string, retry?: number): string {
  const base = (CHAT_ERROR_MESSAGES as Record<string, string>)[code] ?? "Mesaj gönderilemedi. Lütfen tekrar dene.";
  if ((code === "slow" || code === "rate") && retry && retry > 0) return `${base} (${retry} sn)`;
  return base;
}

function initChat(root: HTMLElement, page: HTMLElement): void {
  const streamId = root.dataset.chatStream ?? "";
  if (!ID_RE.test(streamId)) return;
  const siteKey = root.dataset.chatSitekey ?? "";
  const action = root.dataset.chatAction ?? "";
  const extra = parseJson<unknown>(root.dataset.chatFilter, null);
  const filter = createContentFilter(
    isFilterData(extra) ? mergeFilterData(CONTENT_FILTER_DATA, extra) : CONTENT_FILTER_DATA,
  );
  const reserved = parseJson<unknown>(root.dataset.chatReserved, []);
  const reservedNames = Array.isArray(reserved)
    ? reserved.filter((item): item is string => typeof item === "string")
    : [];
  const labels = parseJson<Labels>(root.dataset.chatLabels, { pending: "", rejected: "", badge: "", answer: "" });

  const statusLine = must<HTMLElement>(root, "[data-chat-status]");
  const list = must<HTMLOListElement>(root, "[data-chat-list]");
  const empty = must<HTMLElement>(root, "[data-chat-empty]");
  const foot = must<HTMLElement>(root, "[data-chat-foot]");
  const joinForm = must<HTMLFormElement>(root, "[data-chat-join]");
  const nickInput = must<HTMLInputElement>(joinForm, "input[name=takma_ad]");
  const joinButton = must<HTMLButtonElement>(joinForm, "button[type=submit]");
  const joinError = must<HTMLElement>(root, "[data-chat-join-error]");
  const checkBox = must<HTMLElement>(root, "[data-chat-turnstile]");
  const compose = must<HTMLFormElement>(root, "[data-chat-compose]");
  const textBox = must<HTMLTextAreaElement>(root, "[data-chat-text]");
  const sendButton = must<HTMLButtonElement>(root, "[data-chat-send]");
  const counter = must<HTMLElement>(root, "[data-chat-count]");
  const warnLine = must<HTMLElement>(root, "[data-chat-warn]");
  const meLine = must<HTMLElement>(root, "[data-chat-me]");
  const notes = new Map<string, HTMLElement>();
  for (const note of Array.from(root.querySelectorAll<HTMLElement>("[data-chat-note]"))) {
    notes.set(note.dataset.chatNote ?? "", note);
  }
  const sendLabel = sendButton.textContent ?? "";

  // Odanın bildirdiği durum.
  let hello: ChatHello | null = null;
  let mode: ChatMode = "closed";
  let slow = 0;
  let me: string | null = null;
  let blocked = false;
  let ended = false;

  // Bağlantı.
  let socket: WebSocket | null = null;
  let connected = false;
  let attempt = 0;
  let everConnected = false;
  let reconnectTimer: number | undefined;
  let pingTimer: number | undefined;
  let pongTimer: number | undefined;

  // Katılım ve gönderim. Bot doğrulaması yalnız katılırken yüklenir (sayfayı izleyen herkese yüklenmez).
  let ticket: string | null = null;
  let joining = false;
  const check = createCheck({ siteKey, action, box: checkBox, waitMs: TOKEN_WAIT_MS });
  let sending: { c: string; timer: number } | null = null;
  let slowUntil = 0;
  let slowTimer: number | undefined;

  // Ekrandaki mesajlar: görünenler (sırayla) ve bu tarayıcının onay bekleyen ya da reddedilen mesajları.
  const shown = new Map<number, { m: ChatMessage; el: HTMLLIElement }>();
  const mine = new Map<number, HTMLLIElement>();

  // Canlı soru kartı. Kartta bir sorun çıkarsa sohbet kartsız çalışmayı sürdürür.
  let card: QuestionCard | null = null;
  if (root.querySelector("[data-chat-q]")) {
    try {
      card = initQuestion(root, {
        streamId,
        siteKey,
        filter,
        state: () => ({ connected, mode, me, blocked, ended }),
        send: (frame) => send(frame),
        hasDevice: () => hello?.device === true,
        reconnect: () => reconnectNow(),
      });
    } catch (error) {
      console.error(error);
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Görünüm

  function setStatus(text: string): void {
    statusLine.textContent = text;
    statusLine.hidden = text === "";
  }

  /** Bağlantının durumu kökte de görünür (data-chat-open): testler ve stiller için. */
  function markOpen(open: boolean): void {
    root.toggleAttribute("data-chat-open", open);
    card?.refresh();
  }

  function render(): void {
    if (!hello && !ended) return;
    foot.hidden = false;
    list.hidden = false;
    const writable = !ended && !blocked && (mode === "open" || mode === "approval");
    for (const [name, note] of notes) {
      note.hidden = !(
        (name === "ended" && ended) ||
        (!ended && name === "blocked" && blocked) ||
        (!ended && !blocked && name === mode && mode !== "open")
      );
    }
    joinForm.hidden = !writable || me !== null;
    compose.hidden = !writable || me === null;
    meLine.textContent = me ?? "";
    updateEmpty();
    card?.refresh();
  }

  function updateEmpty(): void {
    empty.hidden = shown.size > 0 || mine.size > 0 || (!hello && !ended);
  }

  function atBottom(): boolean {
    return list.scrollHeight - list.scrollTop - list.clientHeight <= STICK_PX;
  }

  function stick(wasAtBottom: boolean): void {
    if (wasAtBottom) list.scrollTop = list.scrollHeight;
  }

  function span(className: string, text: string): HTMLSpanElement {
    const element = document.createElement("span");
    element.className = className;
    element.textContent = text;
    return element;
  }

  function messageElement(m: ChatMessage, state?: "pending" | "rejected"): HTMLLIElement {
    const item = document.createElement("li");
    item.className = "chat-msg";
    if (m.a) item.classList.add("chat-msg--admin");
    if (state) item.classList.add("chat-msg--mine", `chat-msg--${state}`);
    item.dataset.id = String(m.id);
    item.append(span("chat-msg__nick", m.n));
    if (m.a && labels.badge) item.append(span("chat-msg__badge", labels.badge));
    if (m.r && labels.answer) item.append(span("chat-msg__answer", labels.answer));
    item.append(span("chat-msg__text", m.b));
    // Etiketten önce boşluk (kenar boşluğu değil): etiket alt satıra geçince metinle aynı hizada başlar.
    if (state) item.append(" ", span("chat-msg__state", state === "pending" ? labels.pending : labels.rejected));
    return item;
  }

  /** Görünür mesajı sırasına (q) göre yerleştirir; aynı mesaj ikinci kez eklenmez. */
  function addShown(m: ChatMessage): void {
    if (shown.has(m.id) || m.q === undefined) return;
    const pendingCopy = mine.get(m.id);
    if (pendingCopy) {
      pendingCopy.remove();
      mine.delete(m.id);
    }
    const bottom = atBottom();
    const element = messageElement(m);
    let before: Element | null = null;
    for (const entry of shown.values()) {
      if ((entry.m.q ?? 0) > m.q) {
        before = entry.el;
        break;
      }
    }
    if (before) list.insertBefore(element, before);
    else list.append(element);
    // Map ekleme sırasını korur; sıradışı gelen (nadiren) mesajda harita yeniden sıralanır.
    shown.set(m.id, { m, el: element });
    if (before) {
      const sorted = [...shown.entries()].sort(([, a], [, b]) => (a.m.q ?? 0) - (b.m.q ?? 0));
      shown.clear();
      for (const [id, entry] of sorted) shown.set(id, entry);
    }
    while (shown.size > MAX_SHOWN) {
      const oldest = shown.keys().next().value;
      if (oldest === undefined) break;
      shown.get(oldest)?.el.remove();
      shown.delete(oldest);
    }
    stick(bottom);
    updateEmpty();
  }

  function addMine(m: ChatMessage, state: "pending" | "rejected"): void {
    if (shown.has(m.id)) return;
    const bottom = atBottom();
    const element = messageElement(m, state);
    const existing = mine.get(m.id);
    if (existing) existing.replaceWith(element);
    else list.append(element);
    mine.set(m.id, element);
    stick(bottom);
    updateEmpty();
  }

  function removeIds(ids: readonly number[]): void {
    for (const id of ids) {
      shown.get(id)?.el.remove();
      shown.delete(id);
      mine.get(id)?.remove();
      mine.delete(id);
    }
    updateEmpty();
  }

  function clearAll(): void {
    list.replaceChildren();
    shown.clear();
    mine.clear();
    updateEmpty();
  }

  /**
   * Bağlanınca gelen son mesajlar. Ekranda olup odada artık olmayanlar (arada silinenler) kalkar, eksikler
   * eklenir. Oda yalnız son mesajları gönderdiği için daha eskiler ekranda kalır.
   */
  function applyHistory(messages: readonly ChatMessage[]): void {
    const incoming = new Set(messages.map((m) => m.id));
    const first = messages[0]?.q ?? Number.POSITIVE_INFINITY;
    const complete = messages.length < LIMITS.chat.history;
    const gone: number[] = [];
    for (const [id, entry] of shown) {
      if (!incoming.has(id) && (complete || (entry.m.q ?? 0) >= first)) gone.push(id);
    }
    removeIds(gone);
    for (const m of messages) addShown(m);
  }

  /** Bu tarayıcının onay bekleyen mesajları: arada onaylanan, reddedilen ya da silinenler kalkar. */
  function applyMine(messages: readonly ChatMessage[]): void {
    const current = new Set(messages.map((m) => m.id));
    for (const [id, element] of mine) {
      if (!current.has(id) && element.classList.contains("chat-msg--pending")) {
        element.remove();
        mine.delete(id);
      }
    }
    for (const m of messages) addMine(m, "pending");
  }

  // -----------------------------------------------------------------------------------------------
  // Bağlantı

  function socketUrl(): string {
    const url = new URL(CHAT_SOCKET_PATH, window.location.href);
    url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("yayin", streamId);
    return url.toString();
  }

  function stopTimers(): void {
    window.clearInterval(pingTimer);
    window.clearTimeout(pongTimer);
  }

  function connect(): void {
    window.clearTimeout(reconnectTimer);
    if (ended || socket) return;
    let current: WebSocket;
    try {
      current = new WebSocket(socketUrl());
    } catch {
      scheduleReconnect();
      return;
    }
    socket = current;
    current.addEventListener("message", (event) => {
      if (socket !== current) return;
      window.clearTimeout(pongTimer);
      if (typeof event.data === "string") handle(event.data);
    });
    current.addEventListener("close", (event) => {
      if (socket !== current) return;
      dropped(event.code);
    });
  }

  /** Bağlantı koptu (ya da kopmuş sayıldı). */
  function dropped(code: number): void {
    const wasConnected = connected;
    const old = socket;
    socket = null;
    connected = false;
    markOpen(false);
    stopTimers();
    try {
      old?.close();
    } catch {
      // Zaten kapanmış.
    }
    if (wasConnected) emit(page, LIVE_EVENTS.socket, { open: false });
    if (sending) {
      window.clearTimeout(sending.timer);
      sending = null;
      setBusy(false);
    }
    if (code === CHAT_CLOSE_ENDED) {
      finish();
      return;
    }
    if (ended) return;
    if (code === CHAT_CLOSE_NETWORK_FULL || code === CHAT_CLOSE_DEVICE_FULL) {
      // Bağlantı sınırı dolu: nedeni söylenir, birkaç dakikada bir denenir (sekmeye dönülünce hemen).
      scheduleReconnect(CROWDED_TEXT[code]);
      return;
    }
    // İlk başarısız denemede sayaç yayının bitip bitmediğini bir kez sorar (bitmişse oda bağlantıyı kabul etmez).
    if (attempt === 0) emit(page, LIVE_EVENTS.check);
    scheduleReconnect();
  }

  /** crowded: bağlantı sınırı doluysa ekranda görünecek neden; doluysa denemeler seyrekleşir. */
  function scheduleReconnect(crowded?: string): void {
    window.clearTimeout(reconnectTimer);
    if (ended) return;
    if (crowded) {
      setStatus(crowded);
      reconnectTimer = window.setTimeout(connect, crowdedReconnectDelay(attempt));
    } else {
      setStatus(everConnected ? "Bağlantı koptu. Yeniden bağlanılıyor…" : "Sohbete bağlanılamadı. Yeniden deneniyor…");
      reconnectTimer = window.setTimeout(connect, reconnectDelay(attempt));
    }
    attempt += 1;
  }

  function reconnectNow(): void {
    attempt = 0;
    if (socket) {
      const old = socket;
      socket = null;
      connected = false;
      markOpen(false);
      stopTimers();
      emit(page, LIVE_EVENTS.socket, { open: false });
      try {
        old.close(1000, "Yeniden bağlanılıyor");
      } catch {
        // Zaten kapanmış.
      }
    }
    connect();
  }

  function startPing(current: WebSocket): void {
    stopTimers();
    pingTimer = window.setInterval(() => {
      if (socket !== current || current.readyState !== WebSocket.OPEN) return;
      current.send(CHAT_PING);
      window.clearTimeout(pongTimer);
      pongTimer = window.setTimeout(() => {
        if (socket === current) dropped(1006);
      }, PONG_WAIT_MS);
    }, PING_MS);
  }

  function send(frame: unknown): boolean {
    if (!socket || !connected || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(frame));
    return true;
  }

  /** Yayın bitti: bağlantı kapanır, sohbetin yerinde not görünür. */
  function finish(): void {
    if (ended) return;
    ended = true;
    window.clearTimeout(reconnectTimer);
    stopTimers();
    setStatus("");
    if (socket) {
      const old = socket;
      socket = null;
      try {
        old.close(1000, "Yayın bitti");
      } catch {
        // Zaten kapanmış.
      }
    }
    if (sending) {
      window.clearTimeout(sending.timer);
      sending = null;
    }
    markOpen(false);
    if (connected) {
      connected = false;
      emit(page, LIVE_EVENTS.socket, { open: false });
    }
    // Sayaç yayının bittiğini henüz bilmiyorsa (durum bilgisi gelmeden bağlantı kapandıysa) bir kez sorar.
    emit(page, LIVE_EVENTS.check);
    render();
  }

  // -----------------------------------------------------------------------------------------------
  // Odadan gelenler

  function handle(raw: string): void {
    if (raw === CHAT_PONG) return;
    const frame = parseServerFrame(raw);
    if (frame) apply(frame);
  }

  function apply(frame: ServerFrame): void {
    switch (frame.t) {
      case "hello": {
        hello = frame;
        connected = true;
        everConnected = true;
        attempt = 0;
        setStatus("");
        markOpen(true);
        if (socket) startPing(socket);
        mode = frame.mode;
        slow = frame.slow;
        me = frame.me;
        blocked = frame.blocked;
        emit(page, LIVE_EVENTS.socket, { open: true });
        emit(page, LIVE_EVENTS.sync, { now: frame.now, status: frame.status, startsAt: frame.startsAt });
        applyMine(frame.mine);
        render();
        card?.hello(frame);
        if (ticket) {
          if (frame.device) send({ t: "join", ticket });
          else {
            ticket = null;
            joinFailed(errorText("device"));
          }
        }
        return;
      }
      case "history":
        applyHistory(frame.messages);
        return;
      case "msg":
        addShown(frame.m);
        return;
      case "del":
        removeIds(frame.ids);
        return;
      case "clear":
        clearAll();
        return;
      case "mode":
        mode = frame.mode;
        slow = frame.slow;
        if (slow === 0) endSlow();
        render();
        return;
      case "status":
        emit(page, LIVE_EVENTS.sync, { now: frame.now, status: frame.status, startsAt: frame.startsAt });
        return;
      case "end":
        finish();
        return;
      case "joined":
        me = frame.nick;
        ticket = null;
        joining = false;
        setJoinBusy(false);
        joinError.hidden = true;
        nickInput.removeAttribute("aria-invalid");
        render();
        if (!compose.hidden && joinForm.contains(document.activeElement)) textBox.focus();
        return;
      case "mine":
        addMine(frame.m, "pending");
        return;
      case "rejected": {
        const element = mine.get(frame.id);
        if (element) {
          const text = element.querySelector(".chat-msg__text")?.textContent ?? "";
          const nick = element.querySelector(".chat-msg__nick")?.textContent ?? "";
          const answer = element.querySelector(".chat-msg__answer") !== null;
          addMine({ id: frame.id, n: nick, b: text, at: 0, ...(answer ? { r: 1 as const } : {}) }, "rejected");
        }
        return;
      }
      case "blocked":
        blocked = true;
        for (const [id, element] of mine) {
          if (element.classList.contains("chat-msg--pending")) {
            element.remove();
            mine.delete(id);
          }
        }
        render();
        return;
      case "unblocked":
        blocked = false;
        render();
        return;
      case "ack":
        if (sending?.c !== frame.c) return;
        window.clearTimeout(sending.timer);
        sending = null;
        textBox.value = "";
        updateCount();
        warn("");
        setBusy(false);
        if (slow > 0) startSlow(slow);
        return;
      case "error":
        handleError(frame.code, frame.c, frame.retry);
        return;
      case "q":
      case "qres":
      case "answered":
      case "verified":
        card?.apply(frame);
        return;
      default:
        // Yönetici çerçeveleri (kuyruk, engeller) izleyiciye gelmez.
        return;
    }
  }

  function handleError(code: ChatErrorCode, c: string | undefined, retry: number | undefined): void {
    // Soru kartının gönderdiği cevabın hatası: nedeni kartta yazılır.
    if (c !== undefined && card?.owns(c)) {
      card.error(code, c);
      if (code === "ended") finish();
      else if (code === "blocked") {
        blocked = true;
        render();
      }
      return;
    }
    if (code === "ended") {
      finish();
      return;
    }
    if (code === "blocked") {
      blocked = true;
      render();
    }
    if (c !== undefined) {
      if (sending?.c !== c) return;
      window.clearTimeout(sending.timer);
      sending = null;
      setBusy(false);
      if ((code === "slow" || code === "rate") && retry) startSlow(retry);
      if (code === "join") {
        me = null;
        render();
      }
      warn(errorText(code, retry));
      return;
    }
    // Katılım hataları.
    if (code === "join" || code === "device" || code === "ticket" || code === "taken" || code === "busy") {
      ticket = null;
      joinFailed(errorText(code), code === "taken");
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Katılım

  function setJoinBusy(busy: boolean): void {
    joining = busy;
    joinButton.disabled = busy;
    joinButton.setAttribute("aria-busy", busy ? "true" : "false");
  }

  function joinFailed(message: string, nicknameProblemToo = false): void {
    setJoinBusy(false);
    joinError.textContent = message;
    joinError.hidden = false;
    if (nicknameProblemToo) {
      nickInput.setAttribute("aria-invalid", "true");
      nickInput.focus();
      nickInput.select();
    }
  }

  async function join(): Promise<void> {
    if (joining) return;
    const nickname = cleanNickname(nickInput.value);
    nickInput.value = nickname;
    const problem = nicknameProblem(nickname, filter, reservedNames);
    if (problem) {
      joinFailed(NICKNAME_MESSAGES[problem], true);
      return;
    }
    nickInput.removeAttribute("aria-invalid");
    joinError.hidden = true;
    setJoinBusy(true);
    try {
      await check.show();
    } catch {
      joinFailed("Doğrulama yüklenemedi. Bağlantını denetleyip tekrar dene.");
      return;
    }
    if (check.enabled && !check.hasToken()) {
      joinError.textContent = "Doğrulama tamamlanıyor…";
      joinError.hidden = false;
    }
    const value = await check.wait();
    if (check.enabled && !value) {
      joinFailed("Doğrulama tamamlanamadı. Kutucuğu onaylayıp tekrar dene.");
      return;
    }
    const body = new FormData();
    body.set("yayin", streamId);
    body.set("takma_ad", nickname);
    if (value) body.set("cf-turnstile-response", value);
    let response: Response;
    let data: Record<string, unknown> | null = null;
    try {
      response = await fetch(CHAT_JOIN_PATH, {
        method: "POST",
        body,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    } catch {
      joinFailed("Sunucuya ulaşılamadı. Bağlantını denetleyip tekrar dene.");
      return;
    }
    const errors = (data?.errors ?? {}) as Record<string, unknown>;
    // Ad sunucuda reddedildiyse doğrulama yapılmamıştır: aynı doğrulama yeni adla yeniden kullanılır.
    if (typeof errors.takma_ad !== "string") check.reset();
    if (!response.ok || typeof data?.ticket !== "string") {
      const message =
        (typeof errors.takma_ad === "string" && errors.takma_ad) ||
        (typeof errors.dogrulama === "string" && errors.dogrulama) ||
        (typeof data?.detail === "string" && data.detail) ||
        "Sohbete katılınamadı. Lütfen tekrar dene.";
      joinFailed(message, typeof errors.takma_ad === "string");
      if (response.status === 410) finish();
      return;
    }
    ticket = data.ticket;
    // Bağlantı çerezsiz açıldıysa (ilk katılım) yeni çerezle yeniden bağlanılır; bilet hello gelince gider.
    if (hello?.device && send({ t: "join", ticket })) return;
    reconnectNow();
  }

  // -----------------------------------------------------------------------------------------------
  // Mesaj gönderme

  function warn(text: string): void {
    warnLine.textContent = text;
    warnLine.hidden = text === "";
    if (text) textBox.setAttribute("aria-invalid", "true");
    else textBox.removeAttribute("aria-invalid");
  }

  function setBusy(busy: boolean): void {
    sendButton.disabled = busy || slowUntil > Date.now();
    sendButton.setAttribute("aria-busy", busy ? "true" : "false");
  }

  function updateCount(): void {
    const length = [...textBox.value].length;
    counter.textContent = `${length} / ${LIMITS.chat.messageMax}`;
    counter.classList.toggle("counter--over", length > LIMITS.chat.messageMax);
  }

  function startSlow(seconds: number): void {
    slowUntil = Date.now() + seconds * 1000;
    window.clearTimeout(slowTimer);
    const step = () => {
      const left = Math.ceil((slowUntil - Date.now()) / 1000);
      if (left <= 0) {
        endSlow();
        return;
      }
      sendButton.disabled = true;
      sendButton.textContent = `${sendLabel} (${left})`;
      slowTimer = window.setTimeout(step, 250);
    };
    step();
  }

  function endSlow(): void {
    window.clearTimeout(slowTimer);
    slowUntil = 0;
    sendButton.textContent = sendLabel;
    sendButton.disabled = sending !== null;
  }

  function submitMessage(): void {
    if (sending || ended) return;
    const text = cleanMessage(textBox.value);
    const problem = messageProblem(text, filter);
    if (problem) {
      warn(errorText(problem));
      return;
    }
    if (slowUntil > Date.now()) {
      warn(errorText("slow", Math.ceil((slowUntil - Date.now()) / 1000)));
      return;
    }
    const c = randomId();
    if (!send({ t: "send", text, c })) {
      warn("Sohbete bağlı değilsin. Bağlantı gelince tekrar gönder.");
      return;
    }
    sending = {
      c,
      timer: window.setTimeout(() => {
        sending = null;
        setBusy(false);
        warn("Mesaj gönderilemedi. Lütfen tekrar dene.");
      }, ACK_WAIT_MS),
    };
    setBusy(true);
  }

  // -----------------------------------------------------------------------------------------------
  // Olaylar

  joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void join();
  });
  // Doğrulama, ad yazılmaya başlanınca hazırlanır: katıl'a basıldığında çoğu zaman tamamlanmış olur.
  nickInput.addEventListener(
    "focus",
    () => {
      void check.show().catch(() => undefined);
    },
    { once: true },
  );
  nickInput.addEventListener("input", () => {
    if (!joining) joinError.hidden = true;
    nickInput.removeAttribute("aria-invalid");
  });
  compose.addEventListener("submit", (event) => {
    event.preventDefault();
    submitMessage();
  });
  textBox.addEventListener("keydown", (event) => {
    // Enter gönderir; Shift+Enter ve yazı girişi (IME) sürerken basılan Enter göndermez.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submitMessage();
    }
  });
  textBox.addEventListener("input", () => {
    updateCount();
    if (!warnLine.hidden) warn("");
  });

  // Liste en alttayken boyu değişirse (soru kartı açılıp kapanınca, pencere boyutu değişince) en altta kalır.
  let pinned = true;
  list.addEventListener(
    "scroll",
    () => {
      pinned = atBottom();
    },
    { passive: true },
  );
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      if (pinned) list.scrollTop = list.scrollHeight;
    }).observe(list);
  }

  page.addEventListener(LIVE_EVENTS.state, (event) => {
    if ((event as CustomEvent<string>).detail === "ended") finish();
  });
  window.addEventListener("online", () => {
    if (!socket && !ended) {
      attempt = 0;
      connect();
    }
  });
  document.addEventListener("visibilitychange", () => {
    // Arka plandan dönen sekme beklemeden yeniden bağlanır.
    if (document.visibilityState === "visible" && !socket && !ended) connect();
  });

  updateCount();
  const initial = page.querySelector<HTMLElement>("[data-live-state]")?.dataset.liveState;
  if (initial === "ended") {
    finish();
    return;
  }
  setStatus("Sohbete bağlanılıyor…");
  connect();
}

const page = document.querySelector<HTMLElement>("[data-live-page]");
const chat = page?.querySelector<HTMLElement>("[data-chat]");
if (page && chat) {
  try {
    initChat(chat, page);
  } catch (error) {
    console.error(error);
  }
}
