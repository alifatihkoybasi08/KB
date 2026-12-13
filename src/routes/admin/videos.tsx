// Cevap dosyaları (Soru-Cevap): /yonetim/videolar (cevap videoları; liste, depo göstergesi ve depodaki boş alan) ile
// /yonetim/sesler (ses kayıtları). İkisinde de tarayıcıdaki yükleyicinin (src/client/video-upload.ts) uçları ve silme
// aynıdır. Dosya bir soruya ("soru" alanı) ya da hocanın bir yoruma cevabına ("yorum" alanı) eklenir. Kurallar
// src/lib/videos.ts ve src/services/videos.ts'te.
//
// Yükleme uçları JSON döner (hata: application/problem+json). Parça ve kapak PUT ile ham gövde olarak gelir: gövde
// okunmadan R2'ye aktarılır; CSRF belirteci X-CSRF-Token başlığındadır (src/routes/admin.tsx).
import { Hono } from "hono";
import { HttpError } from "../../lib/http.ts";
import { purgePages } from "../../lib/page-cache.ts";
import { loadSettings } from "../../lib/settings.ts";
import { type AnswerAudioRow, type AnswerVideoRow, signedMediaUrl, storageUsage } from "../../lib/videos.ts";
import { photoShareBytes, visitorPhotoBytes } from "../../lib/visitor-photos.ts";
import {
  cancelMediaUpload,
  completeAudioUpload,
  completeVideoUpload,
  deleteAnswerMedia,
  isVideoOrder,
  listAnswerMedia,
  resolveMediaTarget,
  startAudioUpload,
  startVideoUpload,
  uploadMediaPart,
  uploadVideoPoster,
} from "../../services/videos.ts";
import {
  type AnswerMediaKind,
  formatBytes,
  POSTER_MAX_BYTES,
  type StorageUsage,
  storageFree,
  storageLevel,
  storageSummary,
} from "../../shared/video.ts";
import type { AppEnv } from "../../types.ts";
import {
  type AdminAudio,
  type AdminVideo,
  AudioPreview,
  MEDIA_PAGE,
  MediaListView,
  VideoPreview,
} from "../../views/admin/videos.tsx";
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
    signedMediaUrl(c.var.config, video.id, "video"),
    video.poster_key ? signedMediaUrl(c.var.config, video.id, "poster") : null,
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

/** Panelde dinlenecek ses kaydı (adres imzalı). */
export async function adminAudioFor(c: AdminCtx, audio: AnswerAudioRow): Promise<AdminAudio> {
  return {
    id: audio.id,
    src: await signedMediaUrl(c.var.config, audio.id, "audio"),
    durationMs: audio.duration_ms,
    byteSize: audio.byte_size,
    readyAt: audio.ready_at ?? audio.created_at,
  };
}

/**
 * Cevap dosyası eklenince ya da silinince sorunun sayfası ve soru kartlarının göründüğü sayfalar (kartta cevabın türü
 * yazar) önbellekten silinir.
 */
function purgeLater(c: AdminCtx, path: string | null): void {
  if (path) c.executionCtx.waitUntil(purgePages(c.var.config.origin, ["/", "/sorular", path]).catch(() => undefined));
}

function integer(form: FormData, name: string): number {
  const value = Number(text(form, name));
  return Number.isSafeInteger(value) ? value : 0;
}

/** Gövdenin bildirilen uzunluğu; yoksa -1 (parça ve kapakta uzunluk tam olarak bilinmeli). */
function contentLength(c: AdminCtx): number {
  const value = Number(c.req.header("Content-Length") ?? "-1");
  return Number.isSafeInteger(value) ? value : -1;
}

/** Yükleme ve silme uçları: video için /yonetim/videolar, ses kaydı için /yonetim/sesler altında. */
function mediaRoutes(kind: AnswerMediaKind): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const noun = kind === "video" ? "Video" : "Ses kaydı";

  routes.post("/yeni", async (c) => {
    const form = await adminForm(c);
    const commentId = integer(form, "yorum");
    const common = {
      target: await resolveMediaTarget(c.env.DB, {
        questionId: integer(form, "soru"),
        commentId: commentId > 0 ? commentId : null,
      }),
      size: integer(form, "boyut"),
      durationMs: integer(form, "sure"),
      fileName: text(form, "ad"),
    };
    const started =
      kind === "video"
        ? await startVideoUpload(c.env, {
            ...common,
            width: integer(form, "genislik"),
            height: integer(form, "yukseklik"),
          })
        : await startAudioUpload(c.env, common);
    return c.json(started);
  });

  routes.put("/:id{[0-9]+}/parca/:n{[0-9]{1,4}}", async (c) => {
    const result = await uploadMediaPart(
      c.env,
      kind,
      idParam(c),
      Number(c.req.param("n")),
      contentLength(c),
      c.req.raw.body,
    );
    return c.json(result);
  });

  if (kind === "video") {
    routes.put("/:id{[0-9]+}/kapak", async (c) => {
      const length = contentLength(c);
      if (length < 1 || length > POSTER_MAX_BYTES) throw new HttpError(422, "Kapak görseli geçersiz.");
      await uploadVideoPoster(c.env, idParam(c), await c.req.arrayBuffer());
      return c.json({ ok: true });
    });
  }

  routes.post("/:id{[0-9]+}/tamamla", async (c) => {
    const admin = requireAdmin(c);
    const form = await adminForm(c);
    const parts = form.get("parcalar");
    const value = typeof parts === "string" ? parts : "";
    let publicPath: string | null;
    let visible: boolean;
    let html: string;
    let forComment: boolean;
    if (kind === "video") {
      const done = await completeVideoUpload(c.env, admin.email, idParam(c), value);
      ({ publicPath, visible } = done);
      forComment = done.video.comment_id !== null;
      html = String(<VideoPreview video={await adminVideoFor(c, done.video)} />);
    } else {
      const done = await completeAudioUpload(c.env, admin.email, idParam(c), value);
      ({ publicPath, visible } = done);
      forComment = done.audio.comment_id !== null;
      html = String(<AudioPreview audio={await adminAudioFor(c, done.audio)} />);
    }
    purgeLater(c, publicPath);
    const usage = await storageUsage(c.env);
    const shown = forComment ? "sitedeki yorumun altında da görünüyor" : "sitedeki cevapta da görünüyor";
    return c.json({
      ok: true,
      kind,
      message: visible ? `${noun} yüklendi; ${shown}.` : `${noun} yüklendi.`,
      html,
      usage: usageJson(usage),
    });
  });

  routes.post("/:id{[0-9]+}/iptal", async (c) => {
    await cancelMediaUpload(c.env, kind, idParam(c));
    return c.json({ ok: true });
  });

  routes.post("/sil", async (c) => {
    const admin = requireAdmin(c);
    const form = await adminForm(c);
    const next = safeNext(text(form, "sonra") || MEDIA_PAGE);
    const id = integer(form, kind === "video" ? "video" : "ses");
    let deleted: Awaited<ReturnType<typeof deleteAnswerMedia>>;
    try {
      deleted = id > 0 ? await deleteAnswerMedia(c.env, kind, admin.email, id) : null;
    } catch (error) {
      if (error instanceof HttpError && error.status === 422) {
        return redirectWith(c, next, { kind: "error", message: error.detail ?? `${noun} silinemedi.` });
      }
      throw error;
    }
    if (!deleted) {
      return redirectWith(c, next, {
        kind: "error",
        message: `${noun} bulunamadı; daha önce silinmiş olabilir.`,
      });
    }
    purgeLater(c, deleted.publicPath);
    return redirectWith(c, next, { kind: "success", message: `${noun} silindi.` });
  });

  return routes;
}

export const videoRoutes = new Hono<AppEnv>();

videoRoutes.get("/", async (c) => {
  const raw = c.req.query("sira");
  const order = isVideoOrder(raw) ? raw : "yeni";
  const [items, usage, settings, photos] = await Promise.all([
    listAnswerMedia(c.env.DB, order),
    storageUsage(c.env),
    loadSettings(c.env.DB),
    visitorPhotoBytes(c.env.DB, Date.now()),
  ]);
  return renderAdmin(
    c,
    {
      title: "Cevap dosyaları",
      lead: "Soru-Cevap'ta cevaplara yüklediğiniz videolar ve ses kayıtları. Depo dolunca yeni dosya yüklenemez; eskileri silerek yer açabilirsiniz.",
    },
    <MediaListView
      csrf={requireAdmin(c).csrf}
      order={order}
      items={items}
      usage={usage}
      photos={{ usedBytes: photos.total, shareBytes: photoShareBytes(settings.questions) }}
    />,
  );
});

/** Depodaki boş alan (soru ekranı, dosya seçilmeden önce). */
videoRoutes.get("/alan", async (c) => c.json(usageJson(await storageUsage(c.env))));

videoRoutes.route("/", mediaRoutes("video"));

export const audioRoutes = mediaRoutes("audio");
