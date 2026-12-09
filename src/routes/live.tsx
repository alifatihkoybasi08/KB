// Canlı yayın: yayın sayfası ve tarayıcının saat/durum sorgusu.
import { Hono } from "hono";
import { getCurrentStream, getStreamStatus, pastRecordingsHref, pastSeriesQuery } from "../data/live.ts";
import { HttpError } from "../lib/http.ts";
import { LIVE_SOURCE } from "../lib/live-source.ts";
import { markdownToText } from "../lib/markdown.ts";
import { extraFilterData } from "../shared/content-filter.ts";
import { LIVE_PATH, LIVE_STATUS_API, type LiveStatusResponse } from "../shared/live.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { LivePage } from "../views/public/live.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

export const liveRoutes = new Hono<AppEnv>();

// Geri sayım için sunucunun saati ve yayının güncel durumu. Sayfalar kenarda 2 dakikaya kadar önbellekte
// kaldığı için sayfadaki bilgi eski olabilir; bu küçük yanıt hiçbir zaman önbelleğe alınmaz. Geri sayım
// cihazın saatine değil bu yanıttaki saate göre yapılır. Kişisel veri okumaz ya da yazmaz.
liveRoutes.get(LIVE_STATUS_API, async (c) => {
  const raw = c.req.query("yayin") ?? "";
  if (!/^[1-9][0-9]{0,11}$/.test(raw)) throw new HttpError(422, "Yayın numarası geçersiz.");
  const row = await getStreamStatus(c.env.DB, Number(raw));
  const body: LiveStatusResponse = {
    now: Date.now(),
    stream: row ? { id: row.id, status: row.status, startsAt: row.starts_at } : null,
  };
  c.header("Cache-Control", "no-store");
  return c.json(body);
});

liveRoutes.get(LIVE_PATH, async (c) => {
  const chrome = await loadChrome(c);
  const texts = chrome.settings.live;
  const db = c.env.DB;
  const nowMs = Date.now();
  const [stream, series] = await Promise.all([
    getCurrentStream(db, nowMs),
    texts.pastSeriesId > 0 ? pastSeriesQuery(db, texts.pastSeriesId).first<{ slug: string }>() : null,
  ]);
  if (stream) c.set("csp", { ...c.var.csp, ...LIVE_SOURCE.csp });
  const description = stream?.description_md ? excerpt(markdownToText(stream.description_md), 160) : undefined;
  const settings = chrome.settings;
  return renderPublic(
    c,
    chrome,
    { title: stream ? stream.title : texts.title, description, path: LIVE_PATH, chat: Boolean(stream) },
    <LivePage
      config={chrome.config}
      texts={texts}
      stream={stream}
      nowMs={nowMs}
      pastHref={pastRecordingsHref(series?.slug)}
      chat={{
        texts: settings.chat,
        question: settings.liveQuestion,
        filter: extraFilterData(settings.moderation.extraWords),
        reserved: [settings.chat.adminName, settings.site.name],
      }}
    />,
    { cacheable: true },
  );
});
