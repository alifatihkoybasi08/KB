// Herkese açık sayfaların kenar önbelleği (Cloudflare Cache API, ücretsiz).
//
//   * Yalnız rotanın "cacheable" olarak işaretlediği, herkese aynı görünen GET yanıtları saklanır
//     (form içeren sayfalar, takip sayfası ve yönetim paneli hiçbir zaman saklanmaz).
//   * PUBLIC_CACHE_SECONDS süresince sayfa veritabanına gidilmeden sunulur. Süre dolunca yeniden üretilir.
//   * Yeniden üretim sırasında veritabanı hata verirse son başarılı kopya (en çok 7 gün eski) sunulur:
//     D1'deki geçici bir aksaklıkta site açık kalır.
//   * Önbellek anahtarında yalnız sayfanın kullandığı sorgu parametreleri tutulur; rastgele parametrelerle
//     önbelleğin şişirilmesi engellenir.
//   * Tema önizlemesi (?tema=<geçerli tema>) önbellekten okunmaz ve önbelleğe yazılmaz: önizlenen renkler
//     hiçbir zaman ziyaretçilere sunulan kopyaya karışmaz.
//   * Anahtarda derlemenin kimliği de vardır. Sayfa, üretildiği derlemenin stil ve betik dosyalarını çağırır;
//     yeni yayında o dosyalar artık yoktur. Yeni yayın eski kopyaları okumaz, onlar önbellekte kendiliğinden eskir.
import type { MiddlewareHandler } from "hono";
import { ASSETS } from "../generated/assets.ts";
import { previewThemeFromUrl } from "../shared/themes.ts";
import type { AppEnv } from "../types.ts";
import { applySecurityHeaders } from "./security-headers.ts";

const STALE_SECONDS = 7 * 24 * 60 * 60;
const RENDERED_AT = "X-Rendered-At";
const KEPT_PARAMS = new Set(["sinav", "konu", "ara", "sayfa"]);

export function cacheKey(url: string): Request {
  const parsed = new URL(url);
  const kept = [...parsed.searchParams.entries()]
    .filter(([name]) => KEPT_PARAMS.has(name))
    .sort(([a], [b]) => a.localeCompare(b));
  kept.push(["derleme", ASSETS.build]);
  parsed.search = new URLSearchParams(kept).toString();
  parsed.hash = "";
  return new Request(parsed.toString(), { method: "GET" });
}

export function pageCache(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const seconds = c.var.config.publicCacheSeconds;
    // WebSocket bağlantı istekleri (sohbet) önbelleğe hiç uğramaz.
    if (c.req.method !== "GET" || seconds === 0 || c.req.header("Upgrade") || previewThemeFromUrl(c.req.url)) {
      return next();
    }

    const cache = caches.default;
    const key = cacheKey(c.req.url);
    const stored = await cache.match(key);
    if (stored) {
      const age = (Date.now() - Number(stored.headers.get(RENDERED_AT) ?? 0)) / 1000;
      if (age >= 0 && age < seconds) return browserCopy(stored, "HIT");
    }

    await next();

    if (c.res.status >= 500 && stored) {
      console.warn(
        JSON.stringify({ msg: "serving_stale_page", path: new URL(c.req.url).pathname, requestId: c.var.requestId }),
      );
      c.res = browserCopy(stored, "STALE");
      return;
    }
    if (c.res.status !== 200 || !c.var.cacheable || c.res.headers.has("Set-Cookie")) return;

    // Güvenlik başlıkları (sayfaya özel içerik güvenliği politikası dahil) kopyayla birlikte saklanır.
    applySecurityHeaders(c.res.headers, c.var.config, c.var.csp, { noindex: c.var.noindex });
    const copy = new Response(c.res.clone().body, c.res);
    copy.headers.set(RENDERED_AT, String(Date.now()));
    copy.headers.set("Cache-Control", `public, max-age=${STALE_SECONDS}`);
    c.executionCtx.waitUntil(cache.put(key, copy));
    c.res.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    c.res.headers.set("X-Cache", "MISS");
  };
}

function browserCopy(stored: Response, state: "HIT" | "STALE"): Response {
  const response = new Response(stored.body, stored);
  response.headers.delete(RENDERED_AT);
  response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  response.headers.set("X-Cache", state);
  return response;
}

/**
 * Bir istekte önbellekten silinen en çok sayfa. Ücretsiz planda bir istek Cache API'yi en çok 50 kez çağırabilir
 * (dış istekler ve Cloudflare hizmetlerine yapılan çağrılarla ortak sınır); fazlası hata verir. Liste önemli
 * sayfalardan başlar; sınırın dışında kalan sayfalar PUBLIC_CACHE_SECONDS dolunca kendiliğinden yenilenir.
 */
export const PURGE_LIMIT = 30;

/**
 * Yönetim panelinde bir içerik değişince ilgili sayfaların bu veri merkezindeki kopyası silinir. Aynı adres bir kez
 * silinir; en çok PURGE_LIMIT adres.
 */
export async function purgePages(origin: string, paths: string[]): Promise<string[]> {
  const cache = caches.default;
  const unique = [...new Set(paths)].slice(0, PURGE_LIMIT);
  await Promise.all(unique.map((path) => cache.delete(cacheKey(`${origin}${path}`))));
  return unique;
}
