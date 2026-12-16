import type { Bindings } from "./bindings.ts";
import type { AppConfig } from "./config.ts";
import type { AdminContext } from "./lib/admin-auth.ts";

/** Sayfaya özel izinler: yalnız ihtiyaç duyan sayfada içerik güvenliği politikasına eklenir. */
export interface CspNeeds {
  turnstile?: boolean;
  youtube?: boolean;
  /** Canlı sohbet: sayfa sitenin kendi adresine WebSocket bağlantısı açar. */
  chat?: boolean;
  /**
   * Cevaba ses ya da video kaydı (yönetim panelinde soru sayfası): kamera ve mikrofon yalnız bu sayfada istenebilir,
   * kaydın önizlemesi blob: adresinden oynatılır.
   */
  recorder?: boolean;
}

export interface AppVariables {
  config: AppConfig;
  requestId: string;
  admin: AdminContext | undefined;
  csp: CspNeeds;
  /** Yanıtın arama motorlarına kapalı olması gerekiyorsa (takip sayfası, yönetim paneli). */
  noindex: boolean;
  /** Yanıt herkese aynıysa ve kenar önbelleğine alınabilirse (src/lib/page-cache.ts). */
  cacheable: boolean;
}

export type AppEnv = { Bindings: Bindings; Variables: AppVariables };
