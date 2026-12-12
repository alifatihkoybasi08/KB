// Logonun solundaki animasyon: sayfadaki işaretleme ve Ayarlar → Görünüm'den açıp kapatma, dosya yükleme, varsayılana
// dönme. Dosyanın kendisinin kuralları (tur sayısı, ilk kare) test/unit/animation.test.ts'te.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { animationInfo } from "../../src/lib/animation.ts";
import { DEFAULT_SETTINGS, type Settings } from "../../src/lib/settings.ts";
import { APNG_24x16, fromBase64, JPEG_24x16, PNG_24x16, WEBP_ANIM_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

/** Sayfadaki animasyonun işaretlemesi (yoksa null). */
function mascotOf(html: string): string | null {
  return /<picture class="mascot">.*?<\/picture>/.exec(html)?.[0] ?? null;
}

function defaultMascot(): string {
  return (
    '<picture class="mascot">' +
    `<source media="(prefers-reduced-motion: reduce)" srcset="${ASSETS.mascot.still}"/>` +
    `<img class="mascot__img" src="${ASSETS.mascot.src}" alt="" decoding="async" fetchpriority="low" data-mascot="4000"/>` +
    "</picture>"
  );
}

async function storedAppearance(): Promise<Settings["appearance"]> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'appearance'").first<{ value: string }>();
  return JSON.parse(row?.value ?? "{}");
}

/** Görünüm formu: tarayıcı gibi işaretli kutular "1" olarak gider; dosya ve "varsayılana dön" isteğe bağlı. */
async function saveAppearance(
  admin: Browser,
  options: { mascot?: boolean; file?: File; reset?: boolean } = {},
): Promise<Response> {
  const page = await (await admin.get("/yonetim/ayarlar")).text();
  const formHtml = page.slice(page.indexOf('id="form-gorunum"'));
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", /name="surum" value="([^"]*)"/.exec(formHtml)?.[1] ?? "");
  form.set("theme", "lacivert");
  form.set("signatureLogo", "1");
  if (options.mascot ?? true) form.set("mascot", "1");
  if (options.file) form.set("mascotKey", options.file);
  if (options.reset) form.set("mascotKey_kaldir", "1");
  return admin.post("/yonetim/ayarlar/gorunum", form);
}

const file = (base64: string, name: string, type: string) => new File([fromBase64(base64)], name, { type });

async function mediaBytes(key: string): Promise<Uint8Array | null> {
  const object = await env.MEDIA.get(key);
  return object ? new Uint8Array(await object.arrayBuffer()) : null;
}

describe("logonun solundaki animasyon", () => {
  it("varsayılan olarak her sayfada logonun solundadır; süstür, panelde yoktur", async () => {
    for (const path of ["/", "/hakkimda", "/sorular", "/kendini-dene", "/olmayan-sayfa"]) {
      const html = await (await new Browser().get(path)).text();
      expect(mascotOf(html), path).toBe(defaultMascot());
      // Animasyon logodan önce, aynı sarmalayıcının içindedir.
      expect(html, path).toContain(`<div class="brand brand--signature">${defaultMascot()}<a class="logo`);
    }
    // Sitenin kendi dosyaları derlemede hazırlanır: iki tur oynar, ilk karesi ayrıca vardır.
    expect(ASSETS.mascot.playMs).toBe(4000);
    expect(ASSETS.mascot.src).toMatch(/^\/assets\/img\/maskot-[0-9a-f]{10}\.webp$/);
    expect(ASSETS.mascot.still).toMatch(/^\/assets\/img\/maskot-ilk-kare-[0-9a-f]{10}\.webp$/);

    const admin = await signedInAdmin();
    const settings = await (await admin.get("/yonetim/ayarlar")).text();
    expect(mascotOf(settings)).toBeNull();
    expect(settings).toContain('name="mascot" value="1" checked=""');
    // Panelde şu anki animasyonun önizlemesi: henüz yüklenmemişse sitenin kendi animasyonu.
    expect(settings).toContain(
      `<img class="image-field__preview" src="${ASSETS.mascot.src}" alt="Sitenin kendi animasyonu"/>`,
    );
    expect(settings).toContain('accept="image/webp,image/png"');
    expect(settings).toContain("Şu an sitenin kendi animasyonu kullanılıyor.");
    expect(settings).not.toContain('name="mascotKey_kaldir"');
    expect(settings).toMatch(
      /<form class="form" method="post" action="\/yonetim\/ayarlar\/gorunum" enctype="multipart\/form-data"/,
    );
  });

  it("kutu kaldırılınca bütün sayfalardan kalkar (önbellekteki kopyalar dahil); yeniden işaretlenince döner", async () => {
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("MISS");
    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("HIT");

    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    expect((await saveAppearance(admin, { mascot: false })).status).toBe(303);
    expect(await storedAppearance()).toEqual({ ...DEFAULT_SETTINGS.appearance, mascot: false });
    const after = await visitor.get("/");
    expect(after.headers.get("X-Cache")).toBe("MISS");
    const html = await after.text();
    expect(mascotOf(html)).toBeNull();
    expect(html).toContain('<div class="brand brand--signature"><a class="logo');
    expect(mascotOf(await (await visitor.get("/hakkimda")).text())).toBeNull();
    expect(await (await admin.get("/yonetim/ayarlar")).text()).not.toContain('name="mascot" value="1" checked=""');

    expect((await saveAppearance(admin, { mascot: true })).status).toBe(303);
    expect(mascotOf(await (await visitor.get("/")).text())).toBe(defaultMascot());
  });

  it("panelden hareketli WebP yüklenir: iki tura ayarlanır, ilk karesi ve oynama süresi kaydedilir", async () => {
    const admin = await signedInAdmin();
    const saved = await saveAppearance(admin, { file: file(WEBP_ANIM_24x16, "maskot.webp", "image/webp") });
    expect(saved.status, await saved.clone().text()).toBe(303);
    const stored = await storedAppearance();
    expect(stored.mascotKey).toMatch(/^sayfalar\/[0-9a-f]{12}\/[0-9a-f]{20}\.webp$/);
    expect(stored.mascotStillKey).toMatch(/^sayfalar\/[0-9a-f]{12}\/[0-9a-f]{20}\.webp$/);
    expect(stored.mascotStillKey).not.toBe(stored.mascotKey);
    expect(stored.mascotPlayMs).toBe(1200);

    const animated = await mediaBytes(stored.mascotKey);
    const still = await mediaBytes(stored.mascotStillKey);
    if (!animated || !still) throw new Error("Animasyon dosyaları depoda yok.");
    expect(animationInfo(animated)).toEqual({ frames: 3, cycleMs: 600, loops: 2 });
    expect(animationInfo(still).frames).toBe(1);

    const html = await (await new Browser().get("/")).text();
    expect(mascotOf(html)).toBe(
      '<picture class="mascot">' +
        `<source media="(prefers-reduced-motion: reduce)" srcset="/medya/${stored.mascotStillKey}"/>` +
        `<img class="mascot__img" src="/medya/${stored.mascotKey}" alt="" decoding="async" fetchpriority="low" data-mascot="1200"/>` +
        "</picture>",
    );
    // Dosyalar herkese açık medya adresinden, kendi türüyle ve süresiz önbellekle sunulur.
    for (const key of [stored.mascotKey, stored.mascotStillKey]) {
      const response = await new Browser().get(`/medya/${key}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/webp");
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    }
    const settings = await (await admin.get("/yonetim/ayarlar")).text();
    expect(settings).toContain(`src="/medya/${stored.mascotKey}" alt="Yüklediğiniz animasyon"`);
    expect(settings).toContain('name="mascotKey_kaldir"');
    expect(settings).toContain("Sitenin kendi animasyonuna dön");
  });

  it("APNG de kabul edilir; hareketsiz PNG olduğu gibi gösterilir, yeniden oynatılmaz", async () => {
    const admin = await signedInAdmin();
    expect((await saveAppearance(admin, { file: file(APNG_24x16, "maskot.png", "image/png") })).status).toBe(303);
    const apng = await storedAppearance();
    expect(apng.mascotKey).toMatch(/\.png$/);
    expect(apng.mascotStillKey).toMatch(/\.png$/);
    expect(apng.mascotPlayMs).toBe(1200);
    const apngBytes = await mediaBytes(apng.mascotKey);
    expect(apngBytes && animationInfo(apngBytes).loops).toBe(2);

    expect((await saveAppearance(admin, { file: file(PNG_24x16, "maskot.png", "image/png") })).status).toBe(303);
    const still = await storedAppearance();
    expect(still.mascotKey).toMatch(/\.png$/);
    expect(still).toMatchObject({ mascotStillKey: "", mascotPlayMs: 0 });
    expect(mascotOf(await (await new Browser().get("/")).text())).toBe(
      '<picture class="mascot">' +
        `<img class="mascot__img" src="/medya/${still.mascotKey}" alt="" decoding="async" fetchpriority="low" data-mascot="0"/>` +
        "</picture>",
    );
    // Değiştirilen dosyalar depodan silinir.
    expect(await env.MEDIA.head(apng.mascotKey)).toBeNull();
    expect(await env.MEDIA.head(apng.mascotStillKey)).toBeNull();
  });

  it("uygun olmayan dosya kaydedilmez: JPEG, bir turu 5 saniyeden uzun animasyon", async () => {
    const admin = await signedInAdmin();
    const listed = async () => (await env.MEDIA.list({ prefix: "sayfalar/" })).objects.length;
    const before = await listed();

    const jpeg = await saveAppearance(admin, { file: file(JPEG_24x16, "maskot.jpg", "image/jpeg") });
    expect(jpeg.status).toBe(422);
    expect(await jpeg.text()).toContain("Animasyon için WebP ya da PNG dosyası seçin.");

    // Her karesi 2,4 saniye: bir tur 7,2 saniye.
    const slow = fromBase64(WEBP_ANIM_24x16);
    const view = new DataView(slow.buffer);
    for (let pos = 12; pos < slow.length; ) {
      const size = view.getUint32(pos + 4, true);
      if (String.fromCharCode(...slow.subarray(pos, pos + 4)) === "ANMF") slow.set([0x60, 0x09, 0x00], pos + 8 + 12);
      pos += 8 + size + (size & 1);
    }
    const long = await saveAppearance(admin, {
      file: new File([slow], "maskot.webp", { type: "image/webp" }),
    });
    expect(long.status).toBe(422);
    expect(await long.text()).toContain("Animasyonun bir turu en çok 5 saniye sürebilir; bu dosyada 7,2 saniye.");

    expect(await listed()).toBe(before);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'appearance'").first("n")).toBe(0);
    expect(mascotOf(await (await new Browser().get("/")).text())).toBe(defaultMascot());
  });

  it("“Sitenin kendi animasyonuna dön” yüklenen dosyaları kaldırır ve siler", async () => {
    const admin = await signedInAdmin();
    expect((await saveAppearance(admin, { file: file(WEBP_ANIM_24x16, "maskot.webp", "image/webp") })).status).toBe(
      303,
    );
    const uploaded = await storedAppearance();
    expect((await saveAppearance(admin, { reset: true })).status).toBe(303);
    expect(await storedAppearance()).toEqual(DEFAULT_SETTINGS.appearance);
    expect(await env.MEDIA.head(uploaded.mascotKey)).toBeNull();
    expect(await env.MEDIA.head(uploaded.mascotStillKey)).toBeNull();
    expect(mascotOf(await (await new Browser().get("/")).text())).toBe(defaultMascot());
    const settings = await (await admin.get("/yonetim/ayarlar")).text();
    expect(settings).not.toContain('name="mascotKey_kaldir"');
  });
});
