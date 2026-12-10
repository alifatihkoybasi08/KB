// Sayfa önbelleği: anahtar, sayfanın kullandığı parametreleri ve derlemenin kimliğini taşır. Yeni yayından sonra
// önceki derlemenin kopyası (artık olmayan stil ve betik dosyalarını çağıran sayfa) sunulmaz.
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { cacheKey, PURGE_LIMIT, purgePages } from "../../src/lib/page-cache.ts";
import { Browser, freshDatabase, ORIGIN } from "./helpers.ts";

beforeEach(freshDatabase);

const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

describe("sayfa önbelleği", () => {
  it("anahtar yalnız sayfanın kullandığı parametreleri ve derlemenin kimliğini tutar", () => {
    expect(cacheKey(`${ORIGIN}/sorular?utm_source=x&sayfa=2&ara=fiil#cevap`).url).toBe(
      `${ORIGIN}/sorular?ara=fiil&sayfa=2&derleme=${ASSETS.build}`,
    );
    // Ziyaretçi derleme kimliğini adresten seçemez.
    expect(cacheKey(`${ORIGIN}/?derleme=baska`).url).toBe(`${ORIGIN}/?derleme=${ASSETS.build}`);
  });

  it("yeni yayında önceki derlemenin kopyası sunulmaz; sayfa yeniden üretilir", async () => {
    // Önceki yayınların kopyaları: kimliksiz anahtar (derleme kimliğinden önceki yayın) ve başka bir kimlik.
    const previous = new URL(cacheKey(`${ORIGIN}/`).url);
    previous.searchParams.set("derleme", "onceki");
    for (const key of [`${ORIGIN}/`, previous.toString()]) {
      await caches.default.put(
        new Request(key),
        new Response('<link rel="stylesheet" href="/assets/css/site-ONCEKI.css">', {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=604800",
            "X-Rendered-At": String(Date.now()),
          },
        }),
      );
    }

    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const first = await visitor.get("/");
    expect(first.headers.get("X-Cache")).toBe("MISS");
    const html = await first.text();
    expect(html).not.toContain("site-ONCEKI.css");
    expect(html).toContain(`<link rel="stylesheet" href="${ASSETS.siteCss}"/>`);
    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("HIT");
  });

  it("bir istekte en çok PURGE_LIMIT sayfa silinir: liste baştan alınır, aynı adres bir kez silinir", async () => {
    // Ücretsiz planda bir istek Cache API'yi en çok 50 kez çağırabilir; çok sayıda ders notu sınırı aşmamalı.
    expect(PURGE_LIMIT).toBeLessThanOrEqual(40);
    const notes = Array.from({ length: 60 }, (_, index) => `/ders-notlari/not-${index}`);
    const stored = async (path: string) => (await caches.default.match(cacheKey(`${ORIGIN}${path}`))) !== undefined;
    for (const path of ["/", ...notes]) {
      await caches.default.put(
        cacheKey(`${ORIGIN}${path}`),
        new Response("kopya", { headers: { "Cache-Control": "public, max-age=604800" } }),
      );
    }

    const purged = await purgePages(ORIGIN, ["/", "/", ...notes]);
    expect(purged).toHaveLength(PURGE_LIMIT);
    expect(purged.slice(0, 2)).toEqual(["/", "/ders-notlari/not-0"]);
    expect(new Set(purged).size).toBe(PURGE_LIMIT);
    expect(await stored("/")).toBe(false);
    expect(await stored(`/ders-notlari/not-${PURGE_LIMIT - 2}`)).toBe(false);
    // Sınırın dışında kalan sayfa PUBLIC_CACHE_SECONDS dolunca yenilenir.
    expect(await stored(`/ders-notlari/not-${PURGE_LIMIT - 1}`)).toBe(true);
  });
});
