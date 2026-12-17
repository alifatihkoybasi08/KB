// Canlı yayın: saat yanıtı, ana sayfadaki geri sayım penceresi, yayın sayfası, paneldeki yayın kayıtları,
// "Yayını bitir" ve dakikalık YouTube denetimi. YouTube'a hiç bağlanılmaz: dış istekler taklit edilir.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { findResource, LIVE_ENDED_LOCKED, resourceLead } from "../../src/admin/resources.ts";
import { type AppConfig, loadConfig } from "../../src/config.ts";
import { formatLongDateTime, fromIstanbulInput, toIstanbulDate } from "../../src/lib/format.ts";
import { cacheKey } from "../../src/lib/page-cache.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { endLiveStream, pollLiveStreams } from "../../src/services/live.ts";
import { LIVE_MAX_MS } from "../../src/shared/live.ts";
import { Browser, freshDatabase, hiddenValue, ORIGIN, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SOURCE_ID = "jfKfPfyJRdk";

interface StreamFields {
  title?: string;
  source_id?: string;
  starts_at?: string;
  show_on_home?: number;
  status?: "planned" | "live" | "ended";
  description_md?: string;
}

async function insertStream(fields: StreamFields = {}): Promise<number> {
  const row = {
    title: "Cümlede Anlam",
    source_id: SOURCE_ID,
    starts_at: new Date(Date.now() + 2 * DAY).toISOString(),
    show_on_home: 1,
    status: "planned",
    description_md: "",
    ...fields,
  };
  const names = Object.keys(row);
  const inserted = await env.DB.prepare(
    `INSERT INTO live_streams (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING id`,
  )
    .bind(...Object.values(row))
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

async function streamRow(id: number) {
  return env.DB.prepare(
    "SELECT title, source_id, starts_at, status, show_on_home, chat_mode, slow_mode_seconds, live_at, ended_at, checked_at, updated_at FROM live_streams WHERE id = ?",
  )
    .bind(id)
    .first<Record<string, string | number | null>>();
}

async function auditActions(): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT action FROM audit_log WHERE entity = 'live_streams' ORDER BY id",
  ).all<{ action: string }>();
  return results.map((row) => row.action);
}

const popupOf = (html: string) => /<aside class="live-pop"[^>]*>/.exec(html)?.[0] ?? null;

/**
 * Planlı yayının saati: her zaman ileride (saati geçen planlı yayın "Şu an canlı" görünür; sabit bir saat, o saat
 * geçince testi bozar). Sayfadaki yazılışı (ör. "12 Aralık 2026 Cumartesi, 20:00") formatLongDateTime verir; biçimin
 * kendisi birim testinde sabit tarihlerle denetlenir (test/unit/live.test.ts).
 */
function plannedAt(days: number): { startsAt: string; when: string } {
  const startsAt = new Date(Date.now() + days * DAY).toISOString();
  const when = formatLongDateTime(startsAt);
  expect(when).toMatch(/^\d{1,2} \p{L}+ \d{4} \p{L}+, \d{2}:\d{2}$/u);
  return { startsAt, when };
}

describe("saat ve durum yanıtı", () => {
  it("sunucunun saatini ve yayının durumunu önbelleğe alınmadan verir", async () => {
    const startsAt = new Date(Date.now() + DAY).toISOString();
    const id = await insertStream({ starts_at: startsAt });
    const before = Date.now();
    const response = await new Browser().get(`/api/canli-yayin/durum?yayin=${id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as { now: number; stream: unknown };
    expect(body.now).toBeGreaterThanOrEqual(before);
    expect(body.now).toBeLessThanOrEqual(Date.now());
    expect(body.stream).toEqual({ id, status: "planned", startsAt });
  });

  it("silinmiş yayın için yayın bilgisi boş gelir; bozuk numara reddedilir", async () => {
    const missing = await new Browser().get("/api/canli-yayin/durum?yayin=999");
    expect(missing.status).toBe(200);
    expect(((await missing.json()) as { stream: unknown }).stream).toBeNull();
    for (const query of ["", "?yayin=", "?yayin=abc", "?yayin=0", "?yayin=1e3", "?yayin=1234567890123"]) {
      const response = await new Browser().get(`/api/canli-yayin/durum${query}`);
      expect(response.status, query).toBe(422);
    }
  });
});

describe("ana sayfadaki geri sayım penceresi", () => {
  it("planlı yayın yoksa pencere yoktur", async () => {
    const html = await (await new Browser().get("/")).text();
    expect(popupOf(html)).toBeNull();
    expect(html).not.toContain("live-note");
  });

  it("en yakın planlı yayını gösterir; betik yokken tarih ve bağlantı görünür", async () => {
    const { startsAt, when } = plannedAt(2);
    const later = await insertStream({ title: "Paragrafta Yapı", starts_at: plannedAt(9).startsAt });
    const id = await insertStream({ starts_at: startsAt });
    const html = await (await new Browser().get("/")).text();
    const popup = popupOf(html) ?? "";
    expect(popup).toContain(`data-live="${id}"`);
    expect(popup).toContain(`data-live-starts="${startsAt}"`);
    expect(popup).toContain('data-live-status="planned"');
    // Betik çalışana kadar gizli: belirince sayfa kaymaz (sabit konumlu).
    expect(popup).toContain("hidden");
    expect(html).toContain("Cümlede Anlam");
    expect(html).not.toContain(`data-live="${later}"`);
    expect(html).toContain(DEFAULT_SETTINGS.live.countdownLabel);
    expect(html).toContain(DEFAULT_SETTINGS.live.joinLabel);
    // Saat öğrenilene kadar tarih görünür; sayaç rakamları ekran okuyucuya kapalıdır.
    expect(html).toContain('data-live-state="pending"');
    expect(html).toContain('<span class="countdown" aria-hidden="true" data-countdown="true">');
    expect(html).toContain(when);
    const note = /<noscript><div class="live-note">([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? "";
    expect(note).toContain("Cümlede Anlam");
    expect(note).toContain(when);
    expect(note).toContain(`href="/canli-yayin">${DEFAULT_SETTINGS.live.pageLinkLabel}`);
  });

  it("canlı yayın planlı yayının önüne geçer; betik yokken katılma bağlantısı görünür", async () => {
    await insertStream({ title: "Yarınki yayın", starts_at: new Date(Date.now() + DAY).toISOString() });
    const live = await insertStream({
      title: "Şu anki yayın",
      status: "live",
      starts_at: new Date(Date.now() + 10 * MINUTE).toISOString(),
    });
    const html = await (await new Browser().get("/")).text();
    expect(popupOf(html)).toContain(`data-live="${live}"`);
    expect(html).toContain('data-live-state="live"');
    const note = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? "";
    expect(note).toContain(DEFAULT_SETTINGS.live.liveLabel);
    expect(note).toContain(`href="/canli-yayin">${DEFAULT_SETTINGS.live.joinLabel}`);
  });

  it("yalnız ana sayfada görünür; ana sayfada gösterilmeyen, bitmiş ya da 12 saati geçmiş yayın gösterilmez", async () => {
    await insertStream({ title: "Gizli yayın", show_on_home: 0 });
    await insertStream({ title: "Bitmiş yayın", status: "ended" });
    await insertStream({ title: "Eski yayın", starts_at: new Date(Date.now() - LIVE_MAX_MS - MINUTE).toISOString() });
    expect(popupOf(await (await new Browser().get("/")).text())).toBeNull();

    await insertStream({ title: "Görünen yayın" });
    expect(popupOf(await (await new Browser().get("/")).text())).not.toBeNull();
    for (const path of ["/sorular", "/videolar", "/hakkimda", "/canli-yayin"]) {
      expect(popupOf(await (await new Browser().get(path)).text()), path).toBeNull();
    }
  });
});

describe("yayın sayfası", () => {
  it("yayın yokken boş durum ve geçmiş kayıtlar bağlantısı görünür", async () => {
    const response = await new Browser().get("/canli-yayin");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(DEFAULT_SETTINGS.live.emptyMd);
    expect(html).toContain(`href="/videolar">${DEFAULT_SETTINGS.live.pastLabel}`);
    expect(html).not.toContain("data-player");
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-src 'none'");
  });

  it("planlı yayında oynatıcı, başlık, tarih ve sayaç; oynatıcı yalnız düğmeyle yüklenir", async () => {
    const { startsAt, when } = plannedAt(2);
    const id = await insertStream({
      title: "Cümlede Anlam",
      starts_at: startsAt,
      show_on_home: 0,
      description_md: "Yayında **anlam ilişkileri** çalışılacak.",
    });
    const response = await new Browser().get("/canli-yayin");
    const html = await response.text();
    expect(html).toContain(`data-live-page="true" data-live="${id}"`);
    expect(html).toContain('<h1 class="live-layout__title">Cümlede Anlam</h1>');
    expect(html).toContain(`<time datetime="${startsAt}">${when}</time>`);
    expect(html).toContain("<strong>anlam ilişkileri</strong>");
    expect(html).toContain('data-live-state="pending"');
    expect(html).toContain(
      `data-embed="https://www.youtube-nocookie.com/embed/${SOURCE_ID}?autoplay=1&amp;rel=0&amp;modestbranding=1&amp;playsinline=1"`,
    );
    expect(html).not.toContain("<iframe");
    expect(html).toContain(`href="https://www.youtube.com/watch?v=${SOURCE_ID}"`);
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-src https://www.youtube-nocookie.com");
    expect(html).toContain("<title>Cümlede Anlam");
  });

  it("yayın sürerken canlı etiketi, bitmiş yayın yerine boş durum gelir", async () => {
    const id = await insertStream({ status: "live", starts_at: new Date(Date.now() - HOUR).toISOString() });
    let html = await (await new Browser().get("/canli-yayin")).text();
    expect(html).toContain('data-live-state="live"');
    expect(html).toContain(DEFAULT_SETTINGS.live.liveLabel);
    await env.DB.prepare("UPDATE live_streams SET status = 'ended' WHERE id = ?").bind(id).run();
    html = await (await new Browser().get("/canli-yayin")).text();
    expect(html).toContain(DEFAULT_SETTINGS.live.emptyMd);
  });

  it("geçmiş kayıtlar bağlantısı panelde seçilen seriyi açar; seri seçimi listede olmayanı kabul etmez", async () => {
    const series = await env.DB.prepare(
      "INSERT INTO video_series (slug, name) VALUES ('canli-yayinlar', 'Canlı yayın kayıtları') RETURNING id",
    ).first<{ id: number }>();
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/sayfalar/canli-yayin")).text();
    expect(page).toContain("Canlı yayın kayıtları");
    expect(page).toContain("Seri seçilmedi (Videolar sayfası açılır)");
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    // Ayar hiç kaydedilmediyse sürüm boştur.
    form.set("surum", /name="surum" value="([^"]*)"/.exec(page)?.[1] ?? "");
    for (const [name, value] of Object.entries(DEFAULT_SETTINGS.live)) form.set(name, String(value));
    form.set("joinLabel", "Yayına katıl");
    form.set("pastSeriesId", "999");
    const invalid = await admin.post("/yonetim/sayfalar/canli-yayin", form);
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).toContain("Listeden bir seçim yapın.");

    form.set("pastSeriesId", String(series?.id));
    const saved = await admin.post("/yonetim/sayfalar/canli-yayin", form);
    expect(saved.status, await saved.clone().text()).toBe(303);
    let html = await (await new Browser().get("/canli-yayin")).text();
    expect(html).toContain(`href="/videolar#canli-yayinlar">${DEFAULT_SETTINGS.live.pastLabel}`);

    await insertStream({ status: "live", starts_at: new Date(Date.now() - MINUTE).toISOString() });
    html = await (await new Browser().get("/")).text();
    expect(html).toContain("Yayına katıl");

    // Seri gizlenince bağlantı Videolar sayfasına döner.
    await env.DB.prepare("UPDATE video_series SET is_active = 0").run();
    await env.DB.prepare("DELETE FROM live_streams").run();
    html = await (await new Browser().get("/canli-yayin")).text();
    expect(html).toContain(`href="/videolar">${DEFAULT_SETTINGS.live.pastLabel}`);
  });
});

describe("panelde canlı yayınlar", () => {
  const FIELDS = {
    title: "Cümlede Anlam",
    source_id: `https://www.youtube.com/live/${SOURCE_ID}?si=paylas`,
    status: "planned",
    description_md: "",
    chat_mode: "approval",
    slow_mode_seconds: "10",
    show_on_home: "1",
  };

  async function submit(admin: Browser, path: string, fields: Record<string, string>) {
    const page = await (await admin.get(path)).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("surum", path.endsWith("/yeni") ? "" : hiddenValue(page, "surum"));
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return { response: await admin.post(path, form), form };
  }

  it("listenin açıklaması YouTube denetimine göre yazılır: anahtar yoksa “Yayını bitir” düğmesi anlatılır", async () => {
    const admin = await signedInAdmin();
    // Testlerde YOUTUBE_API_KEY boştur (canlıdaki gibi).
    const list = (await (await admin.get("/yonetim/icerik/canli-yayinlar")).text()).replaceAll("&#39;", "'");
    expect(list).toContain("Site YouTube'a bağlı olmadığı için yayının bittiğini kendisi öğrenemez");
    expect(list).toContain("“Yayını bitir” düğmesine basın");
    expect(list).not.toContain("YouTube'dan kendiliğinden öğrenilir");
    const resource = findResource("canli-yayinlar");
    expect(resource && resourceLead(resource, testConfig())).toContain(
      "Yayının durumu (canlı, bitti) YouTube'dan kendiliğinden öğrenilir.",
    );
  });

  it("Türkiye saatiyle girilen yayın UTC olarak saklanır, ana sayfanın önbelleği yenilenir", async () => {
    const CACHED = { PUBLIC_CACHE_SECONDS: "120" };
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const first = await visitor.get("/");
    expect(first.headers.get("X-Cache")).toBe("MISS");
    expect(popupOf(await first.text())).toBeNull();
    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("HIT");

    const day = toIstanbulDate(new Date(Date.now() + 3 * DAY).toISOString());
    const { response } = await submit(admin, "/yonetim/icerik/canli-yayinlar/yeni", {
      ...FIELDS,
      starts_at: `${day}T20:00`,
    });
    expect(response.status, await response.clone().text()).toBe(303);
    const location = response.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/yonetim\/icerik\/canli-yayinlar\/\d+$/);
    const id = Number(location.split("/").pop());
    expect(await streamRow(id)).toMatchObject({
      source_id: SOURCE_ID,
      starts_at: `${day}T17:00:00.000Z`,
      status: "planned",
      chat_mode: "approval",
      slow_mode_seconds: 10,
      show_on_home: 1,
      live_at: null,
      ended_at: null,
    });
    expect(await auditActions()).toEqual(["resource.create"]);

    const home = await visitor.get("/");
    expect(home.headers.get("X-Cache")).toBe("MISS");
    expect(popupOf(await home.text())).toContain(`data-live="${id}"`);

    // Düzenleme formu bağlantıyı ve saati panelde girildiği gibi gösterir.
    const edit = await (await admin.get(location)).text();
    expect(edit).toContain(`value="https://www.youtube.com/live/${SOURCE_ID}"`);
    expect(edit).toContain(`value="${day}T20:00"`);
    expect(edit).toContain("Yayını bitir");
    // Liste: durum rozeti
    const list = await (await admin.get("/yonetim/icerik/canli-yayinlar")).text();
    expect(list).toContain("Cümlede Anlam");
    expect(list).toContain("badge--planned");
  });

  it("boş başlangıç kaydedilmez: hata (500) değil, uyarı; girilenler formda kalır", async () => {
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/icerik/canli-yayinlar/yeni")).text();
    expect(page).toMatch(/<input[^>]*name="starts_at"[^>]*required/);
    const { response } = await submit(admin, "/yonetim/icerik/canli-yayinlar/yeni", { ...FIELDS, starts_at: "" });
    expect(response.status).toBe(422);
    const html = await response.text();
    expect(html).toContain("Bu alan zorunlu.");
    expect(html).toContain('value="Cümlede Anlam"');
    expect(html).toContain(`value="https://www.youtube.com/live/${SOURCE_ID}?si=paylas"`);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM live_streams").first("n")).toBe(0);
  });

  it("geçersiz bağlantı ve 12 saatten eski başlangıç kaydedilmez; eski sekmeden kayıt çakışma verir", async () => {
    const admin = await signedInAdmin();
    const future = toIstanbulDate(new Date(Date.now() + 3 * DAY).toISOString());
    const badLink = await submit(admin, "/yonetim/icerik/canli-yayinlar/yeni", {
      ...FIELDS,
      source_id: "https://example.com/live/jfKfPfyJRdk",
      starts_at: `${future}T20:00`,
    });
    expect(badLink.response.status).toBe(422);
    expect(await badLink.response.text()).toContain("Geçerli bir YouTube bağlantısı yapıştırın.");

    const past = toIstanbulDate(new Date(Date.now() - 2 * DAY).toISOString());
    const old = await submit(admin, "/yonetim/icerik/canli-yayinlar/yeni", { ...FIELDS, starts_at: `${past}T20:00` });
    expect(old.response.status).toBe(422);
    expect(await old.response.text()).toContain("12 saatten fazla geçmiş");
    // Bitmiş olarak kaydedilen geçmiş yayın kabul edilir (arşiv için).
    const archived = await submit(admin, "/yonetim/icerik/canli-yayinlar/yeni", {
      ...FIELDS,
      status: "ended",
      starts_at: `${past}T20:00`,
    });
    expect(archived.response.status).toBe(303);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM live_streams").first("n")).toBe(1);

    const id = await insertStream();
    const path = `/yonetim/icerik/canli-yayinlar/${id}`;
    const { response, form } = await submit(admin, path, { ...FIELDS, starts_at: `${future}T21:00` });
    expect(response.status).toBe(303);
    form.set("title", "Eski sekmeden");
    const conflict = await admin.post(path, form);
    expect(conflict.status).toBe(409);
    expect((await streamRow(id))?.title).toBe("Cümlede Anlam");
  });

  it("durum elle değişince başlama ve bitiş anı yazılır", async () => {
    const admin = await signedInAdmin();
    const id = await insertStream();
    const path = `/yonetim/icerik/canli-yayinlar/${id}`;
    const starts = toIstanbulDate(new Date(Date.now() + DAY).toISOString());
    expect(
      (await submit(admin, path, { ...FIELDS, status: "live", starts_at: `${starts}T20:00` })).response.status,
    ).toBe(303);
    const live = await streamRow(id);
    expect(live?.status).toBe("live");
    expect(live?.live_at).toEqual(expect.any(String));
    expect(live?.ended_at).toBeNull();
    expect(
      (await submit(admin, path, { ...FIELDS, status: "ended", starts_at: `${starts}T20:00` })).response.status,
    ).toBe(303);
    const ended = await streamRow(id);
    expect(ended).toMatchObject({ status: "ended", live_at: live?.live_at });
    expect(ended?.ended_at).toEqual(expect.any(String));
  });

  it("biten yayın formdan yeniden açılamaz: durum yalnız “Bitti” olur; diğer alanlar kaydedilir", async () => {
    const admin = await signedInAdmin();
    const id = await insertStream({ status: "live" });
    const path = `/yonetim/icerik/canli-yayinlar/${id}`;
    expect(await endLiveStream(env.DB, id, "hoca@demo.test")).toBe("ended");
    const starts = toIstanbulDate(new Date(Date.now() + DAY).toISOString());

    // Formda durum için yalnız "Bitti" seçilebilir.
    const page = await (await admin.get(path)).text();
    const select = /<select[^>]*name="status"[^>]*>([\s\S]*?)<\/select>/.exec(page)?.[1] ?? "";
    expect(select).toContain('value="ended"');
    expect(select).not.toContain('value="live"');
    expect(select).not.toContain('value="planned"');

    // Formu atlayan gönderim de reddedilir; yayın bitmiş kalır.
    for (const status of ["live", "planned"]) {
      const { response } = await submit(admin, path, { ...FIELDS, status, starts_at: `${starts}T20:00` });
      expect(response.status, status).toBe(422);
      expect(await response.text()).toContain(LIVE_ENDED_LOCKED);
      expect((await streamRow(id))?.status).toBe("ended");
    }

    // Biten yayının başlığı ve açıklaması düzeltilebilir.
    const renamed = await submit(admin, path, {
      ...FIELDS,
      title: "Cümlede Anlam (kayıt)",
      status: "ended",
      starts_at: `${starts}T20:00`,
    });
    expect(renamed.response.status).toBe(303);
    expect(await streamRow(id)).toMatchObject({ title: "Cümlede Anlam (kayıt)", status: "ended" });
  });

  it("“Yayını bitir” yayını bitirir, sayfaları önbellekten siler; ikinci kez basınca uyarır", async () => {
    const CACHED = { PUBLIC_CACHE_SECONDS: "120" };
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const id = await insertStream({ status: "live", starts_at: new Date(Date.now() - HOUR).toISOString() });
    expect(popupOf(await (await visitor.get("/")).text())).not.toBeNull();
    expect((await visitor.get("/canli-yayin")).headers.get("X-Cache")).toBe("MISS");
    expect((await visitor.get("/canli-yayin")).headers.get("X-Cache")).toBe("HIT");

    const page = await (await admin.get(`/yonetim/icerik/canli-yayinlar/${id}`)).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    const ended = await admin.post(`/yonetim/icerik/canli-yayinlar/${id}/bitir`, form);
    expect(ended.status).toBe(303);
    expect(ended.headers.get("Location")).toBe(`/yonetim/icerik/canli-yayinlar/${id}`);
    const row = await streamRow(id);
    expect(row?.status).toBe("ended");
    expect(row?.ended_at).toEqual(expect.any(String));
    expect(await auditActions()).toEqual(["live.end"]);

    const home = await visitor.get("/");
    expect(home.headers.get("X-Cache")).toBe("MISS");
    expect(popupOf(await home.text())).toBeNull();
    const livePage = await visitor.get("/canli-yayin");
    expect(livePage.headers.get("X-Cache")).toBe("MISS");
    expect(await livePage.text()).toContain(DEFAULT_SETTINGS.live.emptyMd);

    const again = await admin.post(`/yonetim/icerik/canli-yayinlar/${id}/bitir`, form);
    expect(again.status).toBe(303);
    const notice = await (await admin.get(again.headers.get("Location") ?? "")).text();
    expect(notice).toContain("Bu yayın zaten bitmiş.");
    expect(notice).not.toContain(">Yayını bitir<");
    expect(await auditActions()).toEqual(["live.end"]);

    const missing = await admin.post("/yonetim/icerik/canli-yayinlar/999/bitir", form);
    expect(missing.status).toBe(303);
    expect(missing.headers.get("Location")).toBe("/yonetim/icerik/canli-yayinlar");

    // Güvenlik belirteci olmadan bitirilemez.
    const other = await insertStream();
    const forged = await admin.post(`/yonetim/icerik/canli-yayinlar/${other}/bitir`, new FormData());
    expect(forged.status).toBe(403);
    expect((await streamRow(other))?.status).toBe("planned");
  });

  it("bitirme, araya giren yazmaya rağmen bir kez daha denenir", async () => {
    const id = await insertStream({ status: "live", starts_at: new Date(Date.now() - HOUR).toISOString() });
    expect(await endLiveStream(env.DB, id, "hoca@demo.test")).toBe("ended");
    expect(await endLiveStream(env.DB, id, "hoca@demo.test")).toBe("already");
    expect(await endLiveStream(env.DB, 999, "hoca@demo.test")).toBe("missing");
  });
});

// ---------------------------------------------------------------------------------------------------
// Dakikalık denetim

function testConfig(youtubeApiKey = "test-anahtari"): AppConfig {
  const result = loadConfig(env);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return { ...result.config, youtubeApiKey };
}

type Item = {
  id: string;
  snippet?: { liveBroadcastContent?: string };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string };
};

/** YouTube videos.list taklidi: istenen kimlikleri ve yapılan istekleri tutar. */
function fakeYouTube(answer: (id: string) => Item | null, onRequest?: () => Promise<void>) {
  const requests: URL[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push(url);
    await onRequest?.();
    const ids = (url.searchParams.get("id") ?? "").split(",");
    return Response.json({ items: ids.map(answer).filter(Boolean) });
  }) as typeof fetch;
  return { requests, fetcher };
}

describe("dakikalık YouTube denetimi", () => {
  it("yayın yoksa ya da pencere açılmadıysa YouTube'a hiç sorulmaz", async () => {
    const youtube = fakeYouTube(() => null);
    expect(await pollLiveStreams(env, testConfig(), Date.now(), youtube.fetcher)).toMatchObject({
      open: 0,
      requests: 0,
    });
    const startsAt = Date.now() + 16 * MINUTE;
    await insertStream({ starts_at: new Date(startsAt).toISOString() });
    await insertStream({ status: "ended", starts_at: new Date(Date.now() - MINUTE).toISOString() });
    expect(await pollLiveStreams(env, testConfig(), Date.now(), youtube.fetcher)).toMatchObject({ requests: 0 });
    expect(youtube.requests).toHaveLength(0);
    // Yayından 15 dakika önce pencere açılır.
    expect(await pollLiveStreams(env, testConfig(), startsAt - 15 * MINUTE, youtube.fetcher)).toMatchObject({
      open: 1,
      requests: 1,
      changed: 0,
    });
    expect(youtube.requests).toHaveLength(1);
  });

  it("YouTube canlı deyince yayın canlı, bitti deyince bitmiş olur; sayfalar önbellekten silinir", async () => {
    const startsAt = Date.now() + 5 * MINUTE;
    const id = await insertStream({ starts_at: new Date(startsAt).toISOString() });
    let state: "upcoming" | "live" | "ended" = "upcoming";
    const youtube = fakeYouTube((videoId) => ({
      id: videoId,
      snippet: { liveBroadcastContent: state === "ended" ? "none" : state },
      liveStreamingDetails:
        state === "upcoming"
          ? {}
          : state === "live"
            ? { actualStartTime: "2026-12-12T17:02:00Z" }
            : { actualStartTime: "2026-12-12T17:02:00Z", actualEndTime: "2026-12-12T18:45:00Z" },
    }));
    const config = testConfig();

    expect(await pollLiveStreams(env, config, Date.now(), youtube.fetcher)).toMatchObject({ requests: 1, changed: 0 });
    const url = youtube.requests[0];
    expect(url?.hostname).toBe("www.googleapis.com");
    expect(url?.searchParams.get("part")).toBe("snippet,liveStreamingDetails");
    expect(url?.searchParams.get("id")).toBe(SOURCE_ID);
    const checked = await streamRow(id);
    expect(checked?.status).toBe("planned");
    expect(checked?.checked_at).toEqual(expect.any(String));

    state = "live";
    expect(await pollLiveStreams(env, config, Date.now(), youtube.fetcher)).toMatchObject({ changed: 1 });
    expect(await streamRow(id)).toMatchObject({ status: "live", live_at: "2026-12-12T17:02:00.000Z" });

    // Bitince ana sayfanın ve yayın sayfasının önbellekteki kopyası silinir.
    const visitor = new Browser();
    visitor.envOverride = { PUBLIC_CACHE_SECONDS: "120" };
    await visitor.get("/");
    await visitor.get("/canli-yayin");
    expect(await caches.default.match(cacheKey(`${ORIGIN}/`))).toBeDefined();
    expect(await caches.default.match(cacheKey(`${ORIGIN}/canli-yayin`))).toBeDefined();

    state = "ended";
    expect(await pollLiveStreams(env, config, Date.now(), youtube.fetcher)).toMatchObject({ changed: 1 });
    expect(await streamRow(id)).toMatchObject({
      status: "ended",
      live_at: "2026-12-12T17:02:00.000Z",
      ended_at: "2026-12-12T18:45:00.000Z",
    });
    expect(await caches.default.match(cacheKey(`${ORIGIN}/`))).toBeUndefined();
    expect(await caches.default.match(cacheKey(`${ORIGIN}/canli-yayin`))).toBeUndefined();
    expect(await auditActions()).toEqual(["live.started", "live.ended"]);

    // Bitmiş yayın için bir daha sorulmaz.
    const before = youtube.requests.length;
    expect(await pollLiveStreams(env, config, Date.now(), youtube.fetcher)).toMatchObject({ open: 0, requests: 0 });
    expect(youtube.requests).toHaveLength(before);
  });

  it("anahtar yoksa hiç sorulmaz; başlangıcından 12 saat geçen yayın kendiliğinden biter", async () => {
    const startsAt = Date.now() - LIVE_MAX_MS - MINUTE;
    const old = await insertStream({ status: "live", starts_at: new Date(startsAt).toISOString() });
    const recent = await insertStream({ starts_at: new Date(Date.now() - HOUR).toISOString() });
    const youtube = fakeYouTube(() => null);
    const summary = await pollLiveStreams(env, testConfig(""), Date.now(), youtube.fetcher);
    expect(summary).toMatchObject({ open: 2, requests: 0, changed: 1 });
    expect(youtube.requests).toHaveLength(0);
    expect(await streamRow(old)).toMatchObject({
      status: "ended",
      ended_at: new Date(startsAt + LIVE_MAX_MS).toISOString(),
    });
    expect((await streamRow(recent))?.status).toBe("planned");
    expect(await auditActions()).toEqual(["live.auto_end"]);
  });

  it("tek istekte en çok 50 yayın sorulur; YouTube'a ulaşılamazsa durum değişmez", async () => {
    for (let i = 0; i < 60; i++) {
      await insertStream({
        source_id: `canli${String(i).padStart(6, "0")}`,
        starts_at: new Date(Date.now() - i * MINUTE).toISOString(),
      });
    }
    const youtube = fakeYouTube(() => null);
    const summary = await pollLiveStreams(env, testConfig(), Date.now(), youtube.fetcher);
    expect(summary).toMatchObject({ open: 50, requests: 1, changed: 0 });
    expect(youtube.requests).toHaveLength(1);
    expect(youtube.requests[0]?.searchParams.get("id")?.split(",")).toHaveLength(50);

    const failing = (async () => new Response("kota doldu", { status: 403 })) as unknown as typeof fetch;
    const failed = await pollLiveStreams(env, testConfig(), Date.now(), failing);
    expect(failed.error).toContain("403");
    expect(failed.changed).toBe(0);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM live_streams WHERE status != 'planned'").first("n")).toBe(0);
  });

  it("yanıt beklenirken panelden değiştirilen yayına dokunulmaz", async () => {
    const id = await insertStream({ starts_at: new Date(Date.now() + MINUTE).toISOString() });
    const youtube = fakeYouTube(
      (videoId) => ({ id: videoId, snippet: { liveBroadcastContent: "live" } }),
      async () => {
        await env.DB.prepare("UPDATE live_streams SET title = 'Panelden değişti', updated_at = ? WHERE id = ?")
          .bind(new Date(Date.now() + 1000).toISOString(), id)
          .run();
      },
    );
    const summary = await pollLiveStreams(env, testConfig(), Date.now(), youtube.fetcher);
    expect(summary).toMatchObject({ requests: 1, changed: 0 });
    expect(await streamRow(id)).toMatchObject({ title: "Panelden değişti", status: "planned" });
    expect(await auditActions()).toEqual([]);
  });

  it("saklanan saat panelde girilen Türkiye saatine denk gelir", () => {
    expect(fromIstanbulInput("2026-12-12T20:00")).toBe("2026-12-12T17:00:00.000Z");
  });
});
