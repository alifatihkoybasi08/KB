// Cloudflare Turnstile doğrulaması (bot koruması). Tarayıcıdaki gizli/görünmez sınama bir belirteç
// üretir; belirteç burada Cloudflare'e sorularak doğrulanır. Cloudflare'e ulaşılamazsa form reddedilir.
import type { AppConfig } from "../config.ts";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileOutcome {
  ok: boolean;
  /** absent: formda doğrulama alanı hiç yok (kutu yüklenmedi); missing: alan var ama boş ya da bozuk. */
  reason?: "absent" | "missing" | "rejected" | "unavailable" | "mismatch";
}

interface SiteverifyResponse {
  success: boolean;
  "error-codes"?: string[];
  hostname?: string;
  action?: string;
}

export async function verifyTurnstile(
  config: AppConfig,
  token: unknown,
  options: { ip: string; action: string; idempotencyKey: string; hostname: string },
  fetcher: typeof fetch = fetch,
): Promise<TurnstileOutcome> {
  if (config.turnstile.mode === "off") return { ok: true };
  if (token === null || token === undefined) return { ok: false, reason: "absent" };
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return { ok: false, reason: "missing" };
  const body = new FormData();
  body.set("secret", config.turnstile.secretKey);
  body.set("response", token);
  body.set("idempotency_key", options.idempotencyKey);
  if (options.ip) body.set("remoteip", options.ip);
  let data: SiteverifyResponse;
  try {
    const response = await fetcher(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { ok: false, reason: "unavailable" };
    data = (await response.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (!data.success) return { ok: false, reason: "rejected" };
  // Test anahtarı alan adı ve eylem bilgisi döndürmez; gerçek anahtarda ikisi de denetlenir.
  if (config.turnstile.mode === "on") {
    if (data.hostname !== options.hostname || data.action !== options.action) return { ok: false, reason: "mismatch" };
  }
  return { ok: true };
}
