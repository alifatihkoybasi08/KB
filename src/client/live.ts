// Canlı yayın: ana sayfadaki geri sayım penceresi ve yayın sayfasındaki sayaç (sayfalar: src/views/public/live.tsx).
//
// Sayaç cihazın saatine güvenmez. Sayfa kenar önbelleğinden 2 dakikaya kadar eski gelebilir, cihazın saati de
// yanlış olabilir. Bu yüzden önbelleğe alınmayan küçük bir yanıttan (LIVE_STATUS_API) sunucunun saati ve yayının
// güncel durumu okunur. Sunucu saatine yanıtın gidiş-dönüş süresinin yarısı eklenir, sonra saat sayfanın tekdüze
// saatiyle (performance.now) ilerletilir. Saat öğrenilemezse sayaç hiç çalışmaz; yayının tarihi görünür kalır.
//
// İstekler: sayfa başına açılışta bir; sayfa açık ve görünür kaldıkça planlı yayında 15, canlı yayında 5
// dakikada bir; sayfa uzun süre arka planda kaldıysa öne gelince bir; sayaç sıfıra inince (yayın ertelendi
// mi diye) bir. Bitmiş yayın için hiç istek yapılmaz. Yayın sayfasında canlı sohbet bağlıyken saat ve durum
// sohbet bağlantısından gelir, istek yapılmaz (src/client/live-events.ts).

import {
  type CountdownParts,
  countdownParts,
  effectiveStatus,
  isLiveStatus,
  isLiveStatusResponse,
  LIVE_STATUS_API,
  type LiveStatus,
  pad2,
} from "../shared/live.ts";
import { emit, LIVE_EVENTS, type LiveSyncDetail } from "./live-events.ts";

/** Küçültülen pencerenin yayını (yayın numarası). Başka bir yayında pencere yeniden açık gelir. */
export const COLLAPSED_KEY = "kb-canli-kucuk";

const MINUTE = 60_000;
const SYNC_PLANNED_MS = 15 * MINUTE;
const SYNC_LIVE_MS = 5 * MINUTE;
const RETRY_MS = MINUTE;
const TIMEOUT_MS = 10_000;
/** Sayfa bu kadar süre arka planda kaldıysa öne gelince saat yeniden sorulur. */
const AWAY_MS = MINUTE;
/** Sayaç sıfıra inince yayının ertelenip ertelenmediği bu süre içinde rastgele bir anda sorulur. */
const ZERO_CHECK_SPREAD_MS = 20_000;
/** Cihaz saati ile sayfanın saati arasında bu kadar fark açılırsa (uyku, saat değişikliği) saat yeniden sorulur. */
const DRIFT_MS = 5_000;
const ID_RE = /^[1-9][0-9]{0,11}$/;

/** Ekranda gösterilen durum: "pending" saat henüz öğrenilmedi. */
export type LiveViewState = "pending" | LiveStatus;

interface Anchor {
  /** Sunucunun saati (ms), mono anında. */
  server: number;
  mono: number;
  wall: number;
}

interface ClockHooks {
  /** Ekrandaki durum değişince. */
  onState?(state: LiveViewState): void;
  /** İlk saat sorgusu bitince (başarılı ya da başarısız): pencere bundan sonra görünür. */
  onSettled?(): void;
}

interface LiveClock {
  stop(): void;
}

/**
 * Bir yayının sayacını ve durumunu işletir. Kök öğedeki data-live, data-live-starts, data-live-status bilgisiyle
 * başlar; içindeki [data-live-state] kutularına durumu, [data-countdown] sayaçlarına kalan süreyi yazar.
 */
function startClock(root: HTMLElement, hooks: ClockHooks = {}): LiveClock | null {
  const id = root.dataset.live ?? "";
  if (!ID_RE.test(id)) return null;
  let startsAt = Date.parse(root.dataset.liveStarts ?? "");
  let status: LiveStatus = isLiveStatus(root.dataset.liveStatus) ? root.dataset.liveStatus : "planned";
  let anchor: Anchor | null = null;
  let tickTimer: number | undefined;
  let syncTimer: number | undefined;
  let syncing = false;
  let settled = false;
  let stopped = false;
  let failures = 0;
  let zeroChecked = false;
  let syncWhenVisible = false;
  let hiddenAt = 0;
  /** Canlı sohbet bağlı: saat ve durum oradan gelir, durum sorgusu yapılmaz. */
  let socketOpen = false;
  const boxes = Array.from(root.querySelectorAll<HTMLElement>("[data-live-state]"));
  const counters = Array.from(root.querySelectorAll<HTMLElement>("[data-countdown]"));
  let shown: LiveViewState = (boxes[0]?.dataset.liveState as LiveViewState | undefined) ?? "pending";

  const serverNow = (): number | null => (anchor ? anchor.server + (performance.now() - anchor.mono) : null);

  function show(state: LiveViewState): void {
    if (state === shown) return;
    shown = state;
    for (const box of boxes) box.dataset.liveState = state;
    hooks.onState?.(state);
    emit(root, LIVE_EVENTS.state, state);
  }

  function settle(): void {
    if (settled) return;
    settled = true;
    hooks.onSettled?.();
  }

  /** Yeni bir yayın saati: sayaç sıfıra inince yayının ertelenip ertelenmediği yeniden sorulabilir. */
  function setStart(next: number): void {
    if (next !== startsAt) zeroChecked = false;
    startsAt = next;
  }

  function paint(parts: CountdownParts): void {
    for (const counter of counters) {
      for (const unit of Array.from(counter.querySelectorAll<HTMLElement>("[data-unit]"))) {
        const name = unit.dataset.unit;
        const value = unit.querySelector<HTMLElement>(".countdown__value");
        if (!value || (name !== "days" && name !== "hours" && name !== "minutes" && name !== "seconds")) continue;
        const text = name === "days" ? String(parts.days) : pad2(parts[name]);
        if (value.textContent !== text) value.textContent = text;
        if (name === "days") unit.hidden = parts.days === 0;
      }
    }
  }

  function tick(): void {
    window.clearTimeout(tickTimer);
    const now = serverNow();
    if (stopped || now === null || !anchor) return;
    // Cihaz uyuduysa ya da saati değiştiyse sayfanın saati kayar: sunucuya yeniden sorulur.
    if (Math.abs(Date.now() - anchor.wall - (performance.now() - anchor.mono)) > DRIFT_MS) {
      anchor = null;
      void sync();
      return;
    }
    const state = effectiveStatus(status, startsAt, now);
    if (state === "planned") {
      paint(countdownParts(startsAt - now));
      show("planned");
      // Kalan süre yukarı yuvarlandığı için rakam, bir sonraki tam saniyeye inildiğinde değişir.
      const delay = (((startsAt - now) % 1000) + 1000) % 1000 || 1000;
      tickTimer = window.setTimeout(tick, delay + 15);
      return;
    }
    show(state);
    if (state === "ended") {
      stop();
      return;
    }
    if (!zeroChecked) {
      // Yayın saati geldi: yayın son anda ertelendiyse sayaç geri gelsin diye bir kez sorulur.
      zeroChecked = true;
      if (status === "planned") schedule(Math.random() * ZERO_CHECK_SPREAD_MS);
    }
  }

  async function sync(): Promise<void> {
    if (syncing || stopped) return;
    syncing = true;
    window.clearTimeout(syncTimer);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
    const url = new URL(LIVE_STATUS_API, window.location.origin);
    url.searchParams.set("yayin", id);
    try {
      const sent = performance.now();
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      const received = performance.now();
      if (!isLiveStatusResponse(data)) throw new Error("Beklenmeyen yanıt");
      anchor = { server: data.now + (received - sent) / 2, mono: received, wall: Date.now() };
      failures = 0;
      if (!data.stream || String(data.stream.id) !== id) {
        status = "ended";
      } else {
        status = data.stream.status;
        setStart(Date.parse(data.stream.startsAt));
      }
      tick();
      if (!stopped) schedule(shown === "live" ? SYNC_LIVE_MS : SYNC_PLANNED_MS);
    } catch {
      // Saat öğrenilemedi: varsa önceki saatle sürer, yoksa tarih görünür kalır. Artan aralıklarla yeniden denenir.
      failures += 1;
      schedule(Math.min(RETRY_MS * 2 ** (failures - 1), SYNC_PLANNED_MS));
    } finally {
      window.clearTimeout(timeout);
      syncing = false;
      settle();
    }
  }

  function schedule(delay: number): void {
    window.clearTimeout(syncTimer);
    if (stopped || socketOpen) return;
    syncTimer = window.setTimeout(() => {
      if (document.visibilityState === "hidden") syncWhenVisible = true;
      else void sync();
    }, delay);
  }

  function onVisibility(): void {
    if (stopped) return;
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (syncWhenVisible || Date.now() - hiddenAt >= AWAY_MS) {
      syncWhenVisible = false;
      void sync();
    } else {
      tick();
    }
  }

  function stop(): void {
    stopped = true;
    window.clearTimeout(tickTimer);
    window.clearTimeout(syncTimer);
    document.removeEventListener("visibilitychange", onVisibility);
  }

  // Canlı sohbetten gelen saat ve durum (yalnız yayın sayfasında).
  root.addEventListener(LIVE_EVENTS.sync, (event) => {
    const detail = (event as CustomEvent<LiveSyncDetail>).detail;
    if (stopped || !detail || !Number.isFinite(detail.now) || !isLiveStatus(detail.status)) return;
    anchor = { server: detail.now, mono: performance.now(), wall: Date.now() };
    failures = 0;
    status = detail.status;
    setStart(Date.parse(detail.startsAt));
    tick();
    settle();
  });
  root.addEventListener(LIVE_EVENTS.socket, (event) => {
    const open = Boolean((event as CustomEvent<{ open: boolean }>).detail?.open);
    if (open === socketOpen) return;
    socketOpen = open;
    if (open) window.clearTimeout(syncTimer);
    else schedule(shown === "live" ? SYNC_LIVE_MS : SYNC_PLANNED_MS);
  });
  root.addEventListener(LIVE_EVENTS.check, () => {
    if (!socketOpen) void sync();
  });

  document.addEventListener("visibilitychange", onVisibility);
  void sync();
  return { stop };
}

// ---------------------------------------------------------------------------------------------------
// Ana sayfa penceresi: kapatılınca küçük bir simgeye dönüşür; simgeye basınca yeniden açılır. Küçültme bu
// tarayıcıda aynı yayın için hatırlanır. Yayın bitince pencere de simge de kalkar.

function readCollapsed(store: Storage | null): string {
  try {
    return store?.getItem(COLLAPSED_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeCollapsed(store: Storage | null, id: string | null): void {
  try {
    if (id) store?.setItem(COLLAPSED_KEY, id);
    else store?.removeItem(COLLAPSED_KEY);
  } catch {
    // Tarayıcı kaydı kabul etmezse küçültme yalnız bu sayfada geçerli olur.
  }
}

function initPopup(root: HTMLElement, store: Storage | null): void {
  const card = root.querySelector<HTMLElement>("[data-live-card]");
  const collapseButton = root.querySelector<HTMLButtonElement>("[data-live-collapse]");
  const expandButton = root.querySelector<HTMLButtonElement>("[data-live-expand]");
  const id = root.dataset.live ?? "";
  if (!card || !collapseButton || !expandButton || !ID_RE.test(id)) return;
  let collapsed = readCollapsed(store) === id;
  let ended = false;
  let ready = false;

  const apply = (moveFocus: boolean) => {
    card.hidden = collapsed;
    expandButton.hidden = !collapsed;
    expandButton.setAttribute("aria-expanded", collapsed ? "false" : "true");
    // Telefonda pencere ekranın altına oturur; sayfanın sonuna onun kadar boşluk eklenir (site.css).
    document.body.classList.toggle("has-live-pop", ready && !ended && !collapsed);
    document.body.classList.toggle("has-live-icon", ready && !ended && collapsed);
    if (moveFocus) (collapsed ? expandButton : collapseButton).focus();
  };

  const setCollapsed = (value: boolean) => {
    if (ended || value === collapsed) return;
    // Odak penceredeyse simgeye (ya da açılınca pencereye) taşınır; başka yerdeyse yerinde kalır.
    const moveFocus = root.contains(document.activeElement);
    collapsed = value;
    writeCollapsed(store, value ? id : null);
    apply(moveFocus);
  };

  collapseButton.addEventListener("click", () => setCollapsed(true));
  expandButton.addEventListener("click", () => setCollapsed(false));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || collapsed || root.hidden) return;
    // Açık bir pencere (ör. satın alma) ya da telefon menüsü varsa Esc önce onu kapatır.
    if (document.querySelector("dialog[open], details.mobile-nav[open]")) return;
    setCollapsed(true);
  });

  startClock(root, {
    onSettled() {
      if (ended) return;
      ready = true;
      root.hidden = false;
      apply(false);
    },
    onState(state) {
      if (state !== "ended") return;
      ended = true;
      root.hidden = true;
      apply(false);
    },
  });
}

/** Sayfadaki canlı yayın öğelerini başlatır (ana sayfa penceresi ve yayın sayfası). */
export function initLive(store: Storage | null): void {
  const popup = document.querySelector<HTMLElement>("[data-live-pop]");
  if (popup) initPopup(popup, store);
  const page = document.querySelector<HTMLElement>("[data-live-page]");
  if (page) startClock(page);
}
