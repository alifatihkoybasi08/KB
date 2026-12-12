// /yonetim/videolar: cevap videoları (Soru-Cevap, 5. aşama). Liste ve depo göstergesi, tarayıcıdaki yükleyicinin
// (src/client/video-upload.ts) uçları ve silme. Kurallar src/lib/videos.ts ve src/services/videos.ts'te.
//
// Yükleme uçları JSON döner (hata: application/problem+json). Parça ve kapak PUT ile ham gövde olarak gelir: gövde
// okunmadan R2'ye aktarılır; CSRF belirteci X-CSRF-Token başlığındadır (src/routes/admin.tsx).
import { Hono } from "hono";
import { HttpError } from "../../lib/http.ts";
import { purgePages } from "../../lib/page-cache.ts";
import { type AnswerVideoRow, signedVideoUrl, storageUsage } from "../../lib/videos.ts";
import {
  cancelVideoUpload,
  completeVideoUpload,
  deleteAnswerVideo,
  isVideoOrder,
  listAnswerVideos,
  startVideoUpload,
  uploadVideoPart,
  uploadVideoPoster,
} from "../../services/videos.ts";
import {
  formatBytes,
  POSTER_MAX_BYTES,
  type StorageUsage,
  storageFree,
  storageLevel,
  storageSummary,
} from "../../shared/video.ts";
import type { AppEnv } from "../../types.ts";
import { type AdminVideo, VIDEO_PAGE, VideoListView, VideoPreview } from "../../views/admin/videos.tsx";
import {
  type AdminCtx,
  adminForm,
  idParam,
  redirectWith,
  renderAdmin,
  requireAdmin,
  safeNext,
  text,
} from "./support.tsx";

export const videoRoutes = new Hono<AppEnv>();

function usageJson(usage: StorageUsage) {
  const free = storageFree(usage);
  return {
    usedBytes: usage.usedBytes,
    limitBytes: usage.limitBytes,
    freeBytes: free,
    level: storageLevel(usage),
    summary: storageSummary(usage),
    free: formatBytes(free),
  };
}

/** Panelde oynatılacak video: soru yayında olmasa da oynasın diye adresler imzalı. */
export async function adminVideoFor(c: AdminCtx, video: AnswerVideoRow): Promise<AdminVideo> {
  const [src, poster] = await Promise.all([
    signedVideoUrl(c.var.config, video.id, "video"),
    video.poster_key ? signedVideoUrl(c.var.config, video.id, "poster") : null,
  ]);
  return {
    id: video.id,
    src,
    poster,
    width: video.width,
    height: video.height,
    durationMs: video.duration_ms,
    byteSize: video.byte_size,
    readyAt: video.ready_at ?? video.created_at,
  };
}

function purgeLater(c: AdminCtx, path: string | null): void {
  if (path) c.executionCtx.waitUntil(purgePages(c.var.config.origin, [path]).catch(() => undefined));
}

videoRoutes.get("/", async (c) => {
  const raw = c.req.query("sira");
  const order = isVideoOrder(raw) ? raw : "yeni";
  const [items, usage] = await Promise.all([listAnswerVideos(c.env.DB, order), storageUsage(c.env)]);
  return renderAdmin(
    c,
    {
      title: "Cevap videoları",
      lead: "Soru-Cevap'ta cevaplara yüklediğiniz videolar. Depo dolunca yeni video yüklenemez; eski videoları silerek yer açabilirsiniz.",
    },
    <VideoListView csrf={requireAdmin(c).csrf} order={order} items={items} usage={usage} />,
  );
});

/** Depodaki boş alan (soru ekranı, video seçilmeden önce). */
videoRoutes.get("/alan", async (c) => c.json(usageJson(await storageUsage(c.env))));

function integer(form: FormData, name: string): number {
  const value = Number(text(form, name));
  return Number.isSafeInteger(value) ? value : 0;
}

videoRoutes.post("/yeni", async (c) => {
  const form = await adminForm(c);
  const started = await startVideoUpload(c.env, {
    questionId: integer(form, "soru"),
    size: integer(form, "boyut"),
    durationMs: integer(form, "sure"),
    width: integer(form, "genislik"),
    height: integer(form, "yukseklik"),
    fileName: text(form, "ad"),
  });
  return c.json(started);
});

/** Gövdenin bildirilen uzunluğu; yoksa -1 (parça ve kapakta uzunluk tam olarak bilinmeli). */
function contentLength(c: AdminCtx): number {
  const value = Number(c.req.header("Content-Length") ?? "-1");
  return Number.isSafeInteger(value) ? value : -1;
}

videoRoutes.put("/:id{[0-9]+}/parca/:n{[0-9]{1,4}}", async (c) => {
  const result = await uploadVideoPart(c.env, idParam(c), Number(c.req.param("n")), contentLength(c), c.req.raw.body);
  return c.json(result);
});

videoRoutes.put("/:id{[0-9]+}/kapak", async (c) => {
  const length = contentLength(c);
  if (length < 1 || length > POSTER_MAX_BYTES) throw new HttpError(422, "Kapak görseli geçersiz.");
  await uploadVideoPoster(c.env, idParam(c), await c.req.arrayBuffer());
  return c.json({ ok: true });
});

videoRoutes.post("/:id{[0-9]+}/tamamla", async (c) => {
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const parts = form.get("parcalar");
  const { video, publicPath } = await completeVideoUpload(
    c.env,
    admin.email,
    idParam(c),
    typeof parts === "string" ? parts : "",
  );
  purgeLater(c, publicPath);
  const [preview, usage] = await Promise.all([adminVideoFor(c, video), storageUsage(c.env)]);
  const html = String(<VideoPreview video={preview} />);
  return c.json({
    ok: true,
    message: publicPath ? "Video kaydedildi; sitedeki cevapta da görünüyor." : "Video kaydedildi.",
    html,
    usage: usageJson(usage),
  });
});

videoRoutes.post("/:id{[0-9]+}/iptal", async (c) => {
  await cancelVideoUpload(c.env, idParam(c));
  return c.json({ ok: true });
});

videoRoutes.post("/sil", async (c) => {
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const next = safeNext(text(form, "sonra") || VIDEO_PAGE);
  const id = integer(form, "video");
  let deleted: Awaited<ReturnType<typeof deleteAnswerVideo>>;
  try {
    deleted = id > 0 ? await deleteAnswerVideo(c.env, admin.email, id) : null;
  } catch (error) {
    if (error instanceof HttpError && error.status === 422) {
      return redirectWith(c, next, { kind: "error", message: error.detail ?? "Video silinemedi." });
    }
    throw error;
  }
  if (!deleted)
    return redirectWith(c, next, { kind: "error", message: "Video bulunamadı; daha önce silinmiş olabilir." });
  purgeLater(c, deleted.publicPath);
  return redirectWith(c, next, { kind: "success", message: "Video silindi." });
});
