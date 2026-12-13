// Görseller, "Sorularım" durum sorgusu, site simgeleri, ana ekran bilgisi, robots.txt ve site haritası.
import { type Context, Hono } from "hono";
import { sitemapEntries } from "../data/public.ts";
import { ASSETS } from "../generated/assets.ts";
import { HttpError } from "../lib/http.ts";
import { serveMedia, serveUpload, verifyImageSignature } from "../lib/media.ts";
import { loadSettings } from "../lib/settings.ts";
import {
  findServableAudio,
  findServableVideo,
  serveAudioFile,
  serveVideoFile,
  verifyMediaSignature,
} from "../lib/videos.ts";
import { WEB_MANIFEST_PATH, WEB_MANIFEST_TYPE, webManifest } from "../lib/web-manifest.ts";
import { statusesForTokens } from "../services/questions.ts";
import { LIVE_PATH } from "../shared/live.ts";
import { STATUS_LABELS } from "../shared/status.ts";
import { themeOrDefault } from "../shared/themes.ts";
import type { AppEnv } from "../types.ts";

export const siteRoutes = new Hono<AppEnv>();

siteRoutes.get("/medya/*", (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice("/medya/".length));
  return serveMedia(c, key);
});

siteRoutes.get("/gorsel/:id{[0-9]{1,12}}", async (c) => {
  const id = Number(c.req.param("id"));
  const valid = await verifyImageSignature(c.var.config, id, c.req.query("e"), c.req.query("s"));
  if (!valid) throw new HttpError(403, "Bağlantının süresi dolmuş. Sayfayı yenileyip tekrar deneyin.");
  const row = await c.env.DB.prepare("SELECT upload_key FROM question_images WHERE id = ?")
    .bind(id)
    .first<{ upload_key: string }>();
  if (!row) throw new HttpError(404);
  return serveUpload(c, row.upload_key);
});

// Cevap videoları ve ses kayıtları (src/lib/videos.ts): soru yayındaysa herkese, değilse yalnız imzalı adresle (takip
// sayfası, panel).
const EXPIRED_LINK = "Bağlantının süresi dolmuş. Sayfayı yenileyip tekrar deneyin.";

/** İmzalı adresle mi gelindi? İmza geçersizse 403; imza yoksa false (yalnız yayındaki sorunun dosyası sunulur). */
async function signedRequest(c: Context<AppEnv>, file: "video" | "poster" | "audio", id: number): Promise<boolean> {
  const expires = c.req.query("e");
  const signature = c.req.query("s");
  if (expires === undefined && signature === undefined) return false;
  if (!(await verifyMediaSignature(c.var.config, file, id, expires, signature))) throw new HttpError(403, EXPIRED_LINK);
  return true;
}

async function videoFile(c: Context<AppEnv>, file: "video" | "poster"): Promise<Response> {
  const id = Number(c.req.param("id"));
  const signed = await signedRequest(c, file, id);
  const video = await findServableVideo(c.env.DB, id);
  if (!video || (!signed && video.question_status !== "published")) throw new HttpError(404);
  return serveVideoFile(c, video, file, !signed);
}

siteRoutes.get("/video/:id{[0-9]{1,12}}", (c) => videoFile(c, "video"));
siteRoutes.get("/video/:id{[0-9]{1,12}}/kapak", (c) => videoFile(c, "poster"));

siteRoutes.get("/ses/:id{[0-9]{1,12}}", async (c) => {
  const id = Number(c.req.param("id"));
  const signed = await signedRequest(c, "audio", id);
  const audio = await findServableAudio(c.env.DB, id);
  if (!audio || (!signed && audio.question_status !== "published")) throw new HttpError(404);
  return serveAudioFile(c, audio, !signed);
});

const MAX_TOKENS = 30;

siteRoutes.post("/api/sorular/durum", async (c) => {
  const type = (c.req.header("Content-Type") ?? "").toLowerCase();
  if (!type.startsWith("application/json")) throw new HttpError(415, "JSON bekleniyordu.");
  const length = Number(c.req.header("Content-Length") ?? "0");
  if (length > 8 * 1024) throw new HttpError(413);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "Gövde geçerli JSON değil.");
  }
  const tokens = (body as { tokens?: unknown } | null)?.tokens;
  if (!Array.isArray(tokens) || tokens.length > MAX_TOKENS || !tokens.every((token) => typeof token === "string")) {
    throw new HttpError(422, `"tokens" en çok ${MAX_TOKENS} metinden oluşan bir dizi olmalı.`);
  }
  const statuses = await statusesForTokens(c.env.DB, tokens as string[]);
  c.header("Cache-Control", "no-store");
  return c.json({
    items: statuses.map((item) =>
      item ? { status: item.status, label: STATUS_LABELS[item.status], answeredAt: item.answeredAt } : null,
    ),
  });
});

// Tarayıcılar ve arama motorları sayfada belirtilmese de /favicon.ico ister, iPhone da /apple-touch-icon.png.
// Simgeler her tema için ayrı üretildiği için (scripts/build.mjs) bu adresler seçili temanın dosyasına
// yönlendirilir. /favicon-32.png eski sayfaların çağırdığı adrestir.
const ICON_REDIRECTS = {
  "/favicon.ico": "png32",
  "/favicon-32.png": "png32",
  "/apple-touch-icon.png": "apple",
  "/apple-touch-icon-precomposed.png": "apple",
} as const;

for (const [path, icon] of Object.entries(ICON_REDIRECTS)) {
  siteRoutes.get(path, async (c) => {
    const settings = await loadSettings(c.env.DB);
    c.header("Cache-Control", "public, max-age=3600");
    return c.redirect(ASSETS.appIcons[themeOrDefault(settings.appearance.theme).id][icon], 302);
  });
}

siteRoutes.get(WEB_MANIFEST_PATH, async (c) => {
  const settings = await loadSettings(c.env.DB);
  c.set("cacheable", true);
  return c.body(JSON.stringify(webManifest(settings)), 200, { "Content-Type": WEB_MANIFEST_TYPE });
});

siteRoutes.get("/robots.txt", (c) => {
  const config = c.var.config;
  const lines = config.isProduction
    ? [
        "User-agent: *",
        "Disallow: /yonetim",
        "Disallow: /soru-takip",
        "Disallow: /sorularim",
        "Disallow: /gorsel/",
        "Disallow: /api/",
        "",
        `Sitemap: ${config.origin}/sitemap.xml`,
      ]
    : ["# Canlı ortam dışındaki kopyalar dizinlenmez.", "User-agent: *", "Disallow: /"];
  c.set("cacheable", true);
  return c.text(`${lines.join("\n")}\n`, 200, { "Cache-Control": "public, max-age=3600" });
});

function xmlEscape(value: string): string {
  return value.replace(
    /[<>&'"]/g,
    (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[ch] ?? ch,
  );
}

siteRoutes.get("/sitemap.xml", async (c) => {
  const origin = c.var.config.origin;
  const fixed = [
    "/",
    "/hakkimda",
    "/yayinlar",
    "/videolar",
    "/sorular",
    "/soru-sor",
    "/iletisim",
    LIVE_PATH,
    "/kvkk",
  ].map((path) => ({
    path,
    lastmod: null as string | null,
  }));
  const entries = [...fixed, ...(await sitemapEntries(c.env.DB))];
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (entry) =>
        `  <url><loc>${xmlEscape(origin + entry.path)}</loc>${entry.lastmod ? `<lastmod>${xmlEscape(entry.lastmod.slice(0, 10))}</lastmod>` : ""}</url>`,
    ),
    "</urlset>",
    "",
  ].join("\n");
  c.set("cacheable", true);
  return c.body(body, 200, { "Content-Type": "application/xml; charset=utf-8" });
});
