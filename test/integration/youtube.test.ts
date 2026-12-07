// YouTube eşitlemesi: Workers ücretsiz planının çağrı başına sınırları (50 dış istek, 50 veritabanı sorgusu)
// içinde kalır; sınıra ulaşan kanal birkaç çalışmada tamamlanır ve öğretmenin düzenlediği başlıklar korunur.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { type AppConfig, loadConfig } from "../../src/config.ts";
import { syncYouTube } from "../../src/lib/youtube.ts";
import { fromBase64, JPEG_24x16 } from "../fixtures/images.ts";
import { freshDatabase } from "./helpers.ts";

beforeEach(freshDatabase);

const VIDEO_IDS = Array.from({ length: 30 }, (_, index) => `ders${String(index).padStart(7, "0")}`);

function testConfig(): AppConfig {
  const result = loadConfig(env);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return { ...result.config, youtubeApiKey: "test-anahtari" };
}

/** YouTube API'sini ve kapak sunucusunu taklit eder; yapılan dış istekleri sayar. */
function fakeYouTube() {
  const state = { calls: 0, titlePrefix: "Ders" };
  const fetcher = (async (input: RequestInfo | URL) => {
    state.calls++;
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/playlistItems")) {
      return Response.json({
        items: VIDEO_IDS.map((videoId, position) => ({ contentDetails: { videoId }, snippet: { position } })),
      });
    }
    if (url.pathname.endsWith("/videos")) {
      const requested = (url.searchParams.get("id") ?? "").split(",");
      return Response.json({
        items: requested.map((id) => ({
          id,
          snippet: { title: `${state.titlePrefix} ${id}`, publishedAt: "2026-01-05T09:00:00Z" },
          contentDetails: { duration: "PT12M5S" },
          status: { privacyStatus: "public" },
        })),
      });
    }
    if (url.hostname === "i.ytimg.com") {
      return new Response(fromBase64(JPEG_24x16), { headers: { "Content-Type": "image/jpeg" } });
    }
    return new Response("bulunamadı", { status: 404 });
  }) as typeof fetch;
  return { state, fetcher };
}

/** Veritabanı bağlamasını sarar ve Worker'ın saydığı biçimde sorgu sayar: her toplu işlem tek sorgudur. */
function countingDb(db: D1Database): { db: D1Database; queries: () => number } {
  let queries = 0;
  const originals = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, property) {
        const value = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        if (property === "bind") return (...args: unknown[]) => wrap(value.apply(target, args));
        if (property === "first" || property === "all" || property === "run" || property === "raw") {
          return (...args: unknown[]) => {
            queries++;
            return value.apply(target, args);
          };
        }
        return value.bind(target);
      },
    });
    originals.set(proxy, statement);
    return proxy;
  };
  const proxy = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") return (sql: string) => wrap(target.prepare(sql));
      if (property === "batch") {
        return (statements: D1PreparedStatement[]) => {
          queries++;
          return target.batch(statements.map((statement) => originals.get(statement) ?? statement));
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db: proxy, queries: () => queries };
}

async function videoCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM videos WHERE thumbnail_key IS NOT NULL").first<{
    n: number;
  }>();
  return row?.n ?? 0;
}

describe("YouTube eşitlemesi", () => {
  it("büyük listeyi ücretsiz plan sınırlarını aşmadan birkaç çalışmada ekler", async () => {
    await env.DB.prepare("INSERT INTO video_series (slug, name, youtube_playlist_id) VALUES (?, ?, ?)")
      .bind("konu-anlatimi", "Konu Anlatımı", "PLtestlistesi")
      .run();
    const youtube = fakeYouTube();
    const config = testConfig();

    const first = countingDb(env.DB);
    const run1 = await syncYouTube({ ...env, DB: first.db }, config, "test", youtube.fetcher);
    expect(run1).toEqual({ playlists: 1, added: 20, updated: 0, skipped: "", partial: true });
    // Liste + ayrıntı + 20 kapak = 22 dış istek; liste okuma + mevcutlar + tek toplu yazma + kayıt = 4 sorgu.
    expect(youtube.state.calls).toBe(22);
    expect(first.queries()).toBe(4);
    expect(await videoCount()).toBe(20);

    const run2 = await syncYouTube(env, config, "test", youtube.fetcher);
    expect(run2).toEqual({ playlists: 1, added: 10, updated: 0, skipped: "", partial: false });
    expect(await videoCount()).toBe(30);

    // Öğretmenin sitede değiştirdiği başlık korunur; YouTube'daki özgün başlık ayrıca güncellenir.
    const edited = VIDEO_IDS[0] ?? "";
    await env.DB.prepare("UPDATE videos SET title = 'Benim başlığım' WHERE youtube_id = ?").bind(edited).run();
    youtube.state.titlePrefix = "Yeni";
    const third = countingDb(env.DB);
    const run3 = await syncYouTube({ ...env, DB: third.db }, config, "test", youtube.fetcher);
    expect(run3).toEqual({ playlists: 1, added: 0, updated: 30, skipped: "", partial: false });
    expect(third.queries()).toBe(4);
    const row = await env.DB.prepare("SELECT title, youtube_title FROM videos WHERE youtube_id = ?")
      .bind(edited)
      .first<{ title: string; youtube_title: string }>();
    expect(row).toEqual({ title: "Benim başlığım", youtube_title: `Yeni ${edited}` });

    const run4 = await syncYouTube(env, config, "test", youtube.fetcher);
    expect(run4).toEqual({ playlists: 1, added: 0, updated: 0, skipped: "", partial: false });
  });

  it("API anahtarı yoksa hiçbir şey yapmaz", async () => {
    const youtube = fakeYouTube();
    const summary = await syncYouTube(env, { ...testConfig(), youtubeApiKey: "" }, "test", youtube.fetcher);
    expect(summary.skipped).toContain("YOUTUBE_API_KEY");
    expect(youtube.state.calls).toBe(0);
  });
});
