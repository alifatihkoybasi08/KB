// Bot doğrulaması (Cloudflare Turnstile) yükleyicisi: yayın sayfasında sohbete katılırken ve canlı soruyu ilk kez
// cevaplarken kullanılır. Betik yalnız gerektiğinde ve bir kez yüklenir (sayfayı izleyen herkese yüklenmez).

const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  reset(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

export function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }
    const script = document.createElement("script");
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.addEventListener("load", () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("yok"))));
    script.addEventListener("error", () => {
      loading = null;
      script.remove();
      reject(new Error("yüklenemedi"));
    });
    document.head.append(script);
  });
  return loading;
}

/**
 * Bir kutudaki doğrulama: kutu ilk istekte çizilir, belirteç gelince bekleyenlere verilir. Belirteç bir kez
 * kullanılır; kullanıldıktan sonra reset() ile yenisi istenir.
 */
export function createCheck(options: {
  siteKey: string;
  action: string;
  box: HTMLElement;
  /** Belirteç en çok bu kadar beklenir (ms); dolarsa boş belirteç döner. */
  waitMs: number;
  /** "interaction-only": kutu yalnız ziyaretçinin bir şey yapması gerekirse görünür (çoğu zaman hiç görünmez). */
  appearance?: "always" | "interaction-only";
}) {
  let widgetId: string | undefined;
  let token = "";
  let waiters: ((value: string) => void)[] = [];

  function take(value: string): void {
    token = value;
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve(value);
  }

  async function show(): Promise<void> {
    if (!options.siteKey || widgetId !== undefined) return;
    const api = await loadTurnstile();
    if (widgetId !== undefined) return;
    options.box.hidden = false;
    widgetId = api.render(options.box, {
      sitekey: options.siteKey,
      action: options.action,
      language: "tr",
      theme: "light",
      size: "flexible",
      appearance: options.appearance ?? "always",
      callback: (value: string) => take(value),
      "expired-callback": () => {
        token = "";
      },
      "error-callback": () => {
        token = "";
      },
    });
  }

  function reset(): void {
    token = "";
    if (widgetId !== undefined) window.turnstile?.reset(widgetId);
  }

  function wait(): Promise<string> {
    if (!options.siteKey || token) return Promise.resolve(token);
    return new Promise((resolve) => {
      waiters.push(resolve);
      window.setTimeout(() => resolve(token), options.waitMs);
    });
  }

  return {
    /** Doğrulama gerekiyor mu (yerel denemede kapalıdır). */
    enabled: options.siteKey !== "",
    hasToken: () => token !== "",
    show,
    reset,
    wait,
  };
}
