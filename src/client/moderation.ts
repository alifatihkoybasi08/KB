// Panelde canlı sohbet ekranı (/yonetim/canli-sohbet/<yayın>; görünüm: src/views/admin/chat.tsx).
//
//   * Ekran yönetici bağlantısıyla (WebSocket; yalnız dinler) canlı güncellenir: yeni ve silinen mesajlar, onay
//     kuyruğu, engellenenler, bağlı izleyici sayısı, sohbet modu ve yayının durumu. Bağlantı koparsa artan
//     aralıklarla yeniden açılır; oda bağlanınca güncel durumu yeniden gönderir, ekran onunla eşitlenir.
//   * İşlem formları (onayla, reddet, sil, engelle, engeli kaldır, mod, temizle, yönetici olarak yaz; canlı sorunun
//     ve soru setinin düğmeleri) sayfa yenilenmeden gönderilir; sonuç ekranın üstündeki bildirim satırında görünür. Onay soruları (data-confirm)
//     admin.ts'deki ortak dinleyicide sorulur: o dinleyici önce çalışır, vazgeçilen gönderim burada atlanır.
//   * Sohbet modu formu, başka bir oturumda yapılan değişiklikle güncellenir. Kaydedilmemiş seçim, sunucudaki
//     mod değiştiyse bırakılır ve bildirilir (kayıt sürüm koşuluna bağlıdır; eski seçim sessizce yazılmaz).
//   * Sunucudan gelen metinler yalnız textContent ile yazılır.
import {
  CHAT_CLOSE_ENDED,
  CHAT_PING,
  CHAT_PONG,
  type ChatBlock,
  type ChatMessage,
  parseServerFrame,
  reconnectDelay,
  type ServerFrame,
} from "../shared/chat.ts";
import { LIMITS } from "../shared/limits.ts";
import { CHAT_MODE_LABELS, type ChatMode, isChatMode, LIVE_STATUS_LABELS, type LiveStatus } from "../shared/live.ts";
import { isRunView } from "../shared/question-sets.ts";
import { initQuestionCard } from "./moderation-question.ts";

/** Soru setinin düğmeleri: cevapta setin güncel hâli (run) gelir. */
const RUN_ACTIONS = new Set(["baslat", "sonraki", "duraklat", "devam", "bitir"]);

const PING_MS = 30_000;
const PONG_WAIT_MS = 10_000;
/** Akışta en çok bu kadar mesaj tutulur (sunucunun ilk çizimdeki sınırıyla aynı); eskiler kalkar. */
const MAX_FEED = 200;
/** Akış en alttan bu kadar yakındaysa yeni mesajda en alta kaydırılır. */
const STICK_PX = 48;
/** Başarı bildirimi bu kadar sonra kalkar; hata bildirimi bir sonraki işleme kadar durur. */
const NOTICE_MS = 6000;
/**
 * Bu kadar denemede bağlanılamazsa nedeni sunucuya sorulur ve ekrana yazılır. Denemeler sürer; neden her başarısız
 * denemede yeniden sorulur (bu arada ağ ya da oturum değişmiş olabilir).
 */
const SUGGEST_RELOAD_AFTER = 4;

/**
 * Bağlanılamamanın nedenleri. Tarayıcı WebSocket'in neden açılmadığını söylemez; neden, bağlantı adresine sıradan bir
 * istekle sorulur (diagnose): oturum açıksa sunucu 426 ("yalnız WebSocket") döner, oturum bittiyse giriş sayfasına
 * yönlendirir ya da reddeder, sunucuya hiç ulaşılamıyorsa istek düşer.
 */
const CONNECTION_TEXTS = {
  blocked:
    "Canlı bağlantı kurulamıyor; ekran kendiliğinden güncellenmiyor. Oturumunuz açık: bağlantıyı bu ağ ya da tarayıcıdaki bir eklenti engelliyor olabilir. Başka bir ağdan deneyin; o zamana kadar güncel hâli görmek için sayfayı yenileyin.",
  session: "Oturumunuzun süresi dolmuş; ekran güncellenmiyor. Sayfayı yenileyip yeniden giriş yapın.",
  offline:
    "Sunucuya ulaşılamıyor; ekran güncellenmiyor. İnternet bağlantınızı denetleyin; bağlantı gelince ekran kendiliğinden eşitlenir.",
  unknown: "Canlı bağlantı kurulamıyor; ekran güncellenmiyor. Sayfayı yenileyin.",
} as const;

type NoticeKind = "success" | "warning" | "error";

const timeFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  hour: "2-digit",
  minute: "2-digit",
});

function formatTime(ms: number): string {
  return Number.isFinite(ms) ? timeFormat.format(new Date(ms)) : "";
}

function must<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Moderasyon ekranında ${selector} bulunamadı`);
  return element;
}

function versionTime(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

function initModerationScreen(root: HTMLElement): void {
  const socketPath = root.dataset.modSocket ?? "";
  const statusLine = must<HTMLElement>(root, "[data-mod-status]");
  const notice = must<HTMLElement>(root, "[data-mod-notice]");
  const feed = must<HTMLOListElement>(root, "[data-mod-feed]");
  const feedEmpty = must<HTMLElement>(root, "[data-mod-feed-empty]");
  const writeForm = must<HTMLFormElement>(root, "[data-mod-write]");
  const writeText = must<HTMLTextAreaElement>(writeForm, "textarea[name=mesaj]");
  const writeNotes = new Map<string, HTMLElement>();
  for (const note of Array.from(root.querySelectorAll<HTMLElement>("[data-mod-write-note]"))) {
    writeNotes.set(note.dataset.modWriteNote ?? "", note);
  }
  const settingsForm = must<HTMLFormElement>(root, "[data-mod-settings]");
  const versionInput = must<HTMLInputElement>(settingsForm, "[data-mod-version]");
  const slowInput = must<HTMLInputElement>(settingsForm, "input[name=yavas]");
  const settingsNote = must<HTMLElement>(settingsForm, "[data-mod-settings-note]");
  const settingsButton = must<HTMLButtonElement>(settingsForm, "button[type=submit]");
  const radios = Array.from(settingsForm.querySelectorAll<HTMLInputElement>("input[name=mod]"));
  const queueList = must<HTMLOListElement>(root, "[data-mod-queue]");
  const queueCount = must<HTMLElement>(root, "[data-mod-queue-count]");
  const queueEmpty = must<HTMLElement>(root, "[data-mod-queue-empty]");
  const blockList = must<HTMLUListElement>(root, "[data-mod-blocks]");
  const blocksEmpty = must<HTMLElement>(root, "[data-mod-blocks-empty]");
  const streamStatus = root.querySelector<HTMLElement>("[data-mod-stream-status] .badge");
  const questionRoot = root.querySelector<HTMLElement>("[data-mod-question]");
  const question = questionRoot ? initQuestionCard(questionRoot) : null;
  const templates = {
    feed: must<HTMLTemplateElement>(root, "template[data-mod-template=feed]"),
    queue: must<HTMLTemplateElement>(root, "template[data-mod-template=queue]"),
    block: must<HTMLTemplateElement>(root, "template[data-mod-template=block]"),
  };

  let ended = root.dataset.modEnded === "1";
  const checkedMode = radios.find((radio) => radio.checked)?.value;
  let mode: ChatMode = isChatMode(checkedMode) ? checkedMode : "closed";
  /** Sunucudaki mod ve yavaş mod: form bunlara göre "değişmiş" sayılır. */
  let server = { mode, slow: Number(slowInput.value) || 0 };

  // Bağlantı.
  let socket: WebSocket | null = null;
  let connected = false;
  let attempt = 0;
  let everConnected = false;
  /** Bağlanılamamanın sunucuya sorulmuş nedeni (bağlantı kurulunca silinir). */
  let diagnosis: string | null = null;
  let diagnosing = false;
  let reconnectTimer: number | undefined;
  let pingTimer: number | undefined;
  let pongTimer: number | undefined;
  let noticeTimer: number | undefined;
  let viewers: number | null = null;

  // Ekrandaki öğeler: akış (görünür sıraya göre), kuyruk (geliş sırasına göre), engeller.
  const shown = new Map<number, { q: number; el: HTMLLIElement }>();
  const queued = new Map<number, HTMLLIElement>();
  for (const item of Array.from(feed.querySelectorAll<HTMLLIElement>("li[data-id]"))) {
    const id = Number(item.dataset.id);
    const q = Number(item.dataset.q);
    if (Number.isSafeInteger(id) && Number.isSafeInteger(q)) shown.set(id, { q, el: item });
  }
  for (const item of Array.from(queueList.querySelectorAll<HTMLLIElement>("li[data-id]"))) {
    const id = Number(item.dataset.id);
    if (Number.isSafeInteger(id)) queued.set(id, item);
  }

  // -----------------------------------------------------------------------------------------------
  // Görünüm

  function setStatus(text: string): void {
    statusLine.textContent = text;
  }

  function showViewers(): void {
    if (ended) setStatus(statusLine.dataset.endedText ?? "");
    else if (viewers !== null) setStatus(`Bağlı izleyici: ${viewers}`);
  }

  function showNotice(kind: NoticeKind, text: string): void {
    window.clearTimeout(noticeTimer);
    notice.textContent = text;
    notice.classList.toggle("flash--error", kind === "error");
    notice.classList.toggle("flash--warning", kind === "warning");
    notice.hidden = text === "";
    if (kind === "success" && text) {
      noticeTimer = window.setTimeout(() => {
        notice.hidden = true;
      }, NOTICE_MS);
    }
  }

  function updateWrite(): void {
    const writable = !ended && mode !== "closed";
    writeForm.hidden = !writable;
    writeNotes.get("closed")?.toggleAttribute("hidden", ended || writable);
    writeNotes.get("ended")?.toggleAttribute("hidden", !ended);
    settingsButton.disabled = ended;
  }

  function setStreamStatus(status: LiveStatus): void {
    if (!streamStatus) return;
    streamStatus.className = `badge badge--${status}`;
    streamStatus.textContent = LIVE_STATUS_LABELS[status];
  }

  function atBottom(): boolean {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= STICK_PX;
  }

  function stick(wasAtBottom: boolean): void {
    if (wasAtBottom) feed.scrollTop = feed.scrollHeight;
  }

  function clone(template: HTMLTemplateElement): HTMLLIElement {
    const item = template.content.firstElementChild?.cloneNode(true);
    if (!(item instanceof HTMLLIElement)) throw new Error("Moderasyon şablonu bozuk");
    return item;
  }

  function setText(item: Element, selector: string, text: string): void {
    const target = item.querySelector(selector);
    if (target) target.textContent = text;
  }

  /** Şablondan çoğaltılan öğeyi doldurur: metinler ve formların gizli alanındaki numara. */
  function fill(item: HTMLLIElement, id: number, nick: string, at: number): void {
    item.dataset.id = String(id);
    setText(item, "[data-mod-nick]", nick);
    setText(item, "[data-mod-time]", formatTime(at));
    for (const input of Array.from(item.querySelectorAll<HTMLInputElement>("[data-mod-value]"))) {
      input.value = String(id);
    }
  }

  function messageItem(template: HTMLTemplateElement, m: ChatMessage): HTMLLIElement {
    const item = clone(template);
    fill(item, m.id, m.n, m.at);
    setText(item, "[data-mod-text]", m.b);
    const admin = m.a === 1;
    item.classList.toggle("mod-msg--admin", admin);
    item.querySelector("[data-mod-badge]")?.toggleAttribute("hidden", !admin);
    item.querySelector("[data-mod-answer]")?.toggleAttribute("hidden", m.r !== 1);
    item.querySelector("[data-mod-block]")?.toggleAttribute("hidden", admin);
    return item;
  }

  /** Öğe kalkarken içindeki düğmede odak varsa, odak yanındaki öğeye (yoksa listenin başlığına) geçer. */
  function removeItem(item: HTMLElement): void {
    if (item.contains(document.activeElement)) {
      const next = (item.nextElementSibling ?? item.previousElementSibling) as HTMLElement | null;
      const target =
        next?.querySelector<HTMLElement>("button") ?? item.closest("section")?.querySelector<HTMLElement>("h2") ?? null;
      item.remove();
      if (target?.tagName === "H2") target.tabIndex = -1;
      target?.focus();
      return;
    }
    item.remove();
  }

  function updateFeed(): void {
    feedEmpty.hidden = shown.size > 0;
  }

  function addFeed(m: ChatMessage): void {
    if (m.q === undefined || shown.has(m.id)) return;
    removeQueue([m.id]);
    const bottom = atBottom();
    const item = messageItem(templates.feed, m);
    item.dataset.q = String(m.q);
    let before: HTMLLIElement | null = null;
    for (const entry of shown.values()) {
      if (entry.q > m.q) {
        before = entry.el;
        break;
      }
    }
    if (before) feed.insertBefore(item, before);
    else feed.append(item);
    shown.set(m.id, { q: m.q, el: item });
    if (before) {
      const sorted = [...shown.entries()].sort(([, a], [, b]) => a.q - b.q);
      shown.clear();
      for (const [id, entry] of sorted) shown.set(id, entry);
    }
    while (shown.size > MAX_FEED) {
      const oldest = shown.keys().next().value;
      if (oldest === undefined) break;
      shown.get(oldest)?.el.remove();
      shown.delete(oldest);
    }
    stick(bottom);
    updateFeed();
  }

  function removeFeed(ids: readonly number[]): void {
    for (const id of ids) {
      const entry = shown.get(id);
      if (!entry) continue;
      removeItem(entry.el);
      shown.delete(id);
    }
    updateFeed();
  }

  /**
   * Bağlanınca gelen son mesajlar: ekranda olup odada artık olmayanlar (arada silinenler) kalkar, eksikler
   * eklenir. Oda yalnız son mesajları gönderdiği için daha eskiler ekranda kalır.
   */
  function applyHistory(messages: readonly ChatMessage[]): void {
    const incoming = new Set(messages.map((m) => m.id));
    const first = messages[0]?.q ?? Number.POSITIVE_INFINITY;
    const complete = messages.length < LIMITS.chat.history;
    const gone: number[] = [];
    for (const [id, entry] of shown) {
      if (!incoming.has(id) && (complete || entry.q >= first)) gone.push(id);
    }
    removeFeed(gone);
    for (const m of messages) addFeed(m);
  }

  function updateQueue(): void {
    queueCount.textContent = String(queued.size);
    queueCount.classList.toggle("mod-count--zero", queued.size === 0);
    queueEmpty.hidden = queued.size > 0;
  }

  function addQueue(m: ChatMessage): void {
    if (queued.has(m.id) || m.q !== undefined) return;
    const item = messageItem(templates.queue, m);
    queueList.append(item);
    queued.set(m.id, item);
    updateQueue();
  }

  function removeQueue(ids: readonly number[]): void {
    for (const id of ids) {
      const item = queued.get(id);
      if (!item) continue;
      removeItem(item);
      queued.delete(id);
    }
    updateQueue();
  }

  function setQueue(messages: readonly ChatMessage[]): void {
    const current = new Set(messages.map((m) => m.id));
    removeQueue([...queued.keys()].filter((id) => !current.has(id)));
    for (const m of messages) addQueue(m);
  }

  function setBlocks(blocks: readonly ChatBlock[]): void {
    const current = new Set(blocks.map((block) => String(block.id)));
    for (const item of Array.from(blockList.querySelectorAll<HTMLLIElement>("li[data-id]"))) {
      if (!current.has(item.dataset.id ?? "")) removeItem(item);
    }
    const present = new Set(
      Array.from(blockList.querySelectorAll<HTMLLIElement>("li[data-id]"), (item) => item.dataset.id ?? ""),
    );
    for (const block of blocks) {
      if (present.has(String(block.id))) continue;
      const item = clone(templates.block);
      fill(item, block.id, block.n, block.at);
      blockList.append(item);
    }
    blocksEmpty.hidden = blocks.length > 0;
  }

  function clearMessages(): void {
    for (const entry of shown.values()) entry.el.remove();
    shown.clear();
    for (const item of queued.values()) item.remove();
    queued.clear();
    updateFeed();
    updateQueue();
  }

  // -----------------------------------------------------------------------------------------------
  // Sohbet modu formu

  function formMode(): string {
    return radios.find((radio) => radio.checked)?.value ?? "";
  }

  function formSlow(): number {
    return Number(slowInput.value);
  }

  function setForm(nextMode: ChatMode, nextSlow: number): void {
    for (const radio of radios) radio.checked = radio.value === nextMode;
    slowInput.value = String(nextSlow);
  }

  /** Yalnız daha yeni sürüm yazılır: geç gelen eski bir cevap formu eski sürüme döndürmez. */
  function setVersion(version: unknown): void {
    if (typeof version !== "string" || version === "") return;
    if (versionTime(version) >= versionTime(versionInput.value)) versionInput.value = version;
  }

  /** Sunucudaki mod değişti (bu ya da başka bir oturumda). */
  function applyServerMode(nextMode: ChatMode, nextSlow: number, version: unknown, force = false): void {
    const unsaved = formMode() !== server.mode || formSlow() !== server.slow;
    const changed = nextMode !== server.mode || nextSlow !== server.slow;
    const matches = formMode() === nextMode && formSlow() === nextSlow;
    server = { mode: nextMode, slow: nextSlow };
    mode = nextMode;
    if (force) versionInput.value = typeof version === "string" ? version : versionInput.value;
    else setVersion(version);
    if ((changed || force) && !matches) {
      setForm(nextMode, nextSlow);
      if (unsaved) {
        settingsNote.textContent = `Mod bu sırada başka bir yerden değiştirildi (${CHAT_MODE_LABELS[nextMode]}). Seçiminiz kaydedilmedi.`;
      } else {
        settingsNote.textContent = `Mod güncellendi: ${CHAT_MODE_LABELS[nextMode]}.`;
      }
    }
    updateWrite();
  }

  // -----------------------------------------------------------------------------------------------
  // Bağlantı

  function socketUrl(): string {
    const url = new URL(socketPath, window.location.href);
    url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
  }

  function stopTimers(): void {
    window.clearInterval(pingTimer);
    window.clearTimeout(pongTimer);
  }

  function connect(): void {
    window.clearTimeout(reconnectTimer);
    if (ended || socket || !socketPath) return;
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
      if (socket === current) dropped(event.code);
    });
  }

  function dropped(code: number): void {
    const old = socket;
    socket = null;
    connected = false;
    stopTimers();
    try {
      old?.close();
    } catch {
      // Zaten kapanmış.
    }
    if (code === CHAT_CLOSE_ENDED) {
      finish();
      return;
    }
    scheduleReconnect();
  }

  /** Bağlanılamamanın nedenini sunucuya sorar (tek istek; önceki cevap beklenirken yenisi sorulmaz) ve ekrana yazar. */
  async function diagnose(): Promise<void> {
    if (diagnosing) return;
    diagnosing = true;
    let text: string = CONNECTION_TEXTS.unknown;
    try {
      const response = await fetch(socketPath, { cache: "no-store", credentials: "same-origin", redirect: "manual" });
      if (response.status === 426) text = CONNECTION_TEXTS.blocked;
      else if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
        text = CONNECTION_TEXTS.session;
      }
    } catch {
      text = CONNECTION_TEXTS.offline;
    }
    diagnosing = false;
    if (connected || ended) return;
    diagnosis = text;
    setStatus(text);
  }

  function scheduleReconnect(): void {
    window.clearTimeout(reconnectTimer);
    if (ended) return;
    if (attempt >= SUGGEST_RELOAD_AFTER) {
      // Bilinen neden, yenisi sorulurken ekranda kalır.
      setStatus(diagnosis ?? "Canlı bağlantı kurulamıyor; ekran güncellenmiyor. Nedeni denetleniyor…");
      void diagnose();
    } else {
      setStatus(
        everConnected
          ? "Bağlantı koptu; yeniden bağlanılıyor. Bu sırada ekran güncellenmez."
          : "Canlı bağlantı kuruluyor…",
      );
    }
    reconnectTimer = window.setTimeout(connect, reconnectDelay(attempt));
    attempt += 1;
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

  /** Yayın bitti ya da silindi: bağlantı kapanır, yazma ve mod formu kapanır. */
  function finish(): void {
    if (!ended) {
      ended = true;
      setStreamStatus("ended");
    }
    window.clearTimeout(reconnectTimer);
    stopTimers();
    question?.setEnded();
    if (socket) {
      const old = socket;
      socket = null;
      try {
        old.close(1000, "Yayın bitti");
      } catch {
        // Zaten kapanmış.
      }
    }
    connected = false;
    showViewers();
    updateWrite();
  }

  function handle(raw: string): void {
    if (raw === CHAT_PONG) return;
    const frame = parseServerFrame(raw);
    if (frame) apply(frame);
  }

  function apply(frame: ServerFrame): void {
    switch (frame.t) {
      case "hello":
        connected = true;
        everConnected = true;
        attempt = 0;
        diagnosis = null;
        if (socket) startPing(socket);
        applyServerMode(frame.mode, frame.slow, frame.version);
        setStreamStatus(frame.status);
        question?.setQuestion(frame.q ?? null);
        if (frame.status === "ended") finish();
        else showViewers();
        return;
      case "history":
        applyHistory(frame.messages);
        return;
      case "msg":
        addFeed(frame.m);
        return;
      case "del":
        removeFeed(frame.ids);
        removeQueue(frame.ids);
        return;
      case "clear":
        clearMessages();
        return;
      case "queue":
        setQueue(frame.messages);
        return;
      case "pending":
        addQueue(frame.m);
        return;
      case "resolved":
        removeQueue(frame.ids);
        return;
      case "blocks":
        setBlocks(frame.blocks);
        return;
      case "viewers":
        viewers = frame.n;
        if (connected) showViewers();
        return;
      case "mode":
        applyServerMode(frame.mode, frame.slow, frame.version);
        return;
      case "status":
        setVersion(frame.version);
        setStreamStatus(frame.status);
        return;
      case "end":
        finish();
        return;
      case "q":
        question?.setQuestion(frame.q);
        return;
      case "qres":
        question?.setTally(frame.id, frame.r);
        return;
      case "qanswers":
        question?.setAnswers(frame.id, frame.answers);
        return;
      case "qanswer":
        question?.addAnswer(frame.id, frame.a);
        return;
      case "run":
        question?.setRun(frame.run);
        return;
      default:
        return;
    }
  }

  /** Setin düğmesinin cevabındaki güncel set (başarısız işlemde de gelir: set bu arada ilerlemiş olabilir). */
  function applyRun(action: string, data: Record<string, unknown>): void {
    if (!RUN_ACTIONS.has(action) || !("run" in data)) return;
    if (data.run === null || isRunView(data.run)) question?.setRun(data.run);
  }

  // -----------------------------------------------------------------------------------------------
  // İşlemler (formlar)

  function setBusy(form: HTMLFormElement, busy: boolean): void {
    if (busy) form.dataset.busy = "1";
    else delete form.dataset.busy;
    for (const button of Array.from(form.querySelectorAll<HTMLButtonElement>("button[type=submit]"))) {
      button.disabled = busy || (form === settingsForm && ended);
      button.setAttribute("aria-busy", busy ? "true" : "false");
    }
  }

  function targetId(form: HTMLFormElement): number | null {
    const value = Number(form.querySelector<HTMLInputElement>("[data-mod-value]")?.value);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  /** İşlem başarılıysa ekran hemen güncellenir (bağlantı kopuk olsa da); bağlantı geri gelince eşitlenir. */
  function afterSuccess(action: string, form: HTMLFormElement, data: Record<string, unknown>): void {
    const id = targetId(form);
    switch (action) {
      case "yaz":
        writeText.value = "";
        writeText.dispatchEvent(new Event("input"));
        writeText.focus();
        return;
      case "ayarlar":
        if (isChatMode(data.mode) && typeof data.slow === "number") {
          applyServerMode(data.mode, data.slow, data.version);
        }
        settingsNote.textContent = "";
        return;
      case "onayla":
      case "reddet":
        if (id !== null) removeQueue([id]);
        return;
      case "sil":
      case "engelle":
        if (id !== null) {
          removeFeed([id]);
          removeQueue([id]);
        }
        return;
      case "engel-kaldir": {
        const item = form.closest<HTMLLIElement>("li[data-id]");
        if (item) removeItem(item);
        blocksEmpty.hidden = blockList.querySelector("li[data-id]") !== null;
        return;
      }
      case "temizle":
        clearMessages();
        return;
      case "yayinla":
      case "kapat":
        question?.afterAction(action, form);
        return;
      default:
        return;
    }
  }

  async function submit(form: HTMLFormElement): Promise<void> {
    if (form.dataset.busy) return;
    const action = (form.getAttribute("action") ?? "").split("/").pop() ?? "";
    const body = new FormData(form);
    setBusy(form, true);
    let response: Response;
    let data: Record<string, unknown> | null = null;
    try {
      response = await fetch(form.action, {
        method: "POST",
        body,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if ((response.headers.get("Content-Type") ?? "").includes("json")) {
        data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      }
    } catch {
      setBusy(form, false);
      showNotice("error", "Sunucuya ulaşılamadı. Bağlantınızı denetleyip tekrar deneyin.");
      return;
    }
    setBusy(form, false);
    if (!data) {
      showNotice(
        "error",
        response.redirected
          ? "Oturumunuz sona ermiş. Sayfayı yenileyip yeniden giriş yapın."
          : `İşlem yapılamadı (${response.status}). Sayfayı yenileyip tekrar deneyin.`,
      );
      return;
    }
    const message =
      (typeof data.message === "string" && data.message) ||
      (typeof data.detail === "string" && data.detail) ||
      (typeof data.title === "string" && data.title) ||
      "İşlem yapılamadı.";
    applyRun(action, data);
    if (response.ok && data.ok === true) {
      afterSuccess(action, form, data);
      showNotice(data.kind === "warning" ? "warning" : "success", message);
      return;
    }
    if (action === "ayarlar" && response.status === 409 && isChatMode(data.mode) && typeof data.slow === "number") {
      // Kayıt bu arada değişti: form kaydın güncel hâline döner, seçim yeniden yapılır.
      applyServerMode(data.mode, data.slow, data.version, true);
      settingsNote.textContent = "";
    }
    showNotice("error", message);
  }

  // admin.ts'deki onay sorusu dinleyicisinden sonra eklenir: vazgeçilen gönderim (defaultPrevented) atlanır.
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-mod-form") || !root.contains(form)) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    void submit(form);
  });

  writeText.addEventListener("keydown", (event) => {
    // Enter gönderir; Shift+Enter ve yazı girişi (IME) sürerken basılan Enter göndermez.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      writeForm.requestSubmit();
    }
  });

  settingsForm.addEventListener("input", () => {
    settingsNote.textContent = "";
  });

  window.addEventListener("online", () => {
    // İnternet geldi: eski neden (ör. "sunucuya ulaşılamıyor") artık geçerli değil.
    diagnosis = null;
    if (!socket && !ended) {
      attempt = 0;
      connect();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !socket && !ended) connect();
  });

  feed.scrollTop = feed.scrollHeight;
  updateFeed();
  updateQueue();
  updateWrite();
  if (!ended) connect();
}

export function initModeration(): void {
  const root = document.querySelector<HTMLElement>("[data-mod]");
  if (!root) return;
  try {
    initModerationScreen(root);
  } catch (error) {
    console.error(error);
  }
}
