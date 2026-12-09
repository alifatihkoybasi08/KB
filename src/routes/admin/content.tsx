// /yonetim/icerik/*: kitap, yayınevi, video, seri, sınav, konu, duyuru, sosyal medya ve canlı yayın kayıtları.
import { Hono } from "hono";
import {
  deleteResource,
  type FormValues,
  findResource,
  initialValues,
  listRows,
  loadOptions,
  loadRow,
  loadUsage,
  parseForm,
  type ResourceDef,
  rowLabel,
  rowToValues,
  saveResource,
} from "../../admin/resources.ts";
import { listStreamQuestions } from "../../data/live-questions.ts";
import { announcementQuery } from "../../data/public.ts";
import { nowIso, pagination } from "../../lib/db.ts";
import { HttpError } from "../../lib/http.ts";
import { LIVE_SOURCE } from "../../lib/live-source.ts";
import { purgePages } from "../../lib/page-cache.ts";
import { syncYouTube } from "../../lib/youtube.ts";
import { refreshChatRooms } from "../../services/chat.ts";
import { endLiveStream, LIVE_PAGES } from "../../services/live.ts";
import { effectiveStatus, isLiveStatus } from "../../shared/live.ts";
import type { AppEnv } from "../../types.ts";
import { CsrfField } from "../../views/admin/layout.tsx";
import { LiveStreamActions } from "../../views/admin/live.tsx";
import { StreamQuestionsSection } from "../../views/admin/live-questions.tsx";
import { ResourceFormView, ResourceListView, resourcePath } from "../../views/admin/resource.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin } from "./support.tsx";

export const contentRoutes = new Hono<AppEnv>();

function resourceParam(c: AdminCtx): ResourceDef {
  const resource = findResource(c.req.param("resource") ?? "");
  if (!resource) throw new HttpError(404);
  return resource;
}

function purge(c: AdminCtx, paths: string[]): void {
  const unique = [...new Set(paths)];
  c.executionCtx.waitUntil(purgePages(c.var.config.origin, unique).catch(() => undefined));
}

contentRoutes.get("/", (c) => c.redirect(resourcePath(findResource("kitaplar") as ResourceDef), 302));

// YouTube oynatma listelerini hemen eşitler (aynı iş her gece zamanlanmış görevde de çalışır).
contentRoutes.post("/videolar/esitle", async (c) => {
  const admin = requireAdmin(c);
  const location = "/yonetim/icerik/videolar";
  try {
    const summary = await syncYouTube(c.env, c.var.config, admin.email);
    if (summary.skipped)
      return redirectWith(c, location, { kind: "warning", message: `Eşitleme yapılmadı: ${summary.skipped}` });
    purge(c, ["/", "/videolar"]);
    return redirectWith(c, location, {
      kind: "success",
      message:
        `${summary.playlists} oynatma listesi tarandı: ${summary.added} yeni video eklendi, ${summary.updated} video güncellendi.` +
        (summary.partial
          ? " Videoların bir kısmı bir sonraki eşitlemeye kaldı; birkaç dakika sonra yeniden eşitleyebilirsiniz (her gece kendiliğinden de eşitlenir)."
          : ""),
    });
  } catch (error) {
    console.error(JSON.stringify({ msg: "youtube_sync_failed", requestId: c.var.requestId, error: String(error) }));
    return redirectWith(c, location, {
      kind: "error",
      message: "YouTube'a ulaşılamadı; eşitleme yapılamadı. Biraz sonra tekrar deneyin.",
    });
  }
});

// Canlı yayını panelden bitirir (YouTube anahtarı yoksa yayının bittiğini site kendiliğinden öğrenemez).
contentRoutes.post("/canli-yayinlar/:id{[0-9]+}/bitir", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const location = `/yonetim/icerik/canli-yayinlar/${id}`;
  const result = await endLiveStream(c.env.DB, id, admin.email);
  if (result === "missing") {
    return redirectWith(c, "/yonetim/icerik/canli-yayinlar", {
      kind: "error",
      message: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir.",
    });
  }
  if (result === "already") return redirectWith(c, location, { kind: "warning", message: "Bu yayın zaten bitmiş." });
  if (result === "conflict") {
    return redirectWith(c, location, {
      kind: "error",
      message: "Yayın bu sırada başka bir yerden değiştirildi; bitirilemedi. Birkaç saniye sonra tekrar deneyin.",
    });
  }
  purge(c, LIVE_PAGES);
  await refreshChatRooms(c.env, [id]);
  return redirectWith(c, location, {
    kind: "success",
    message: "Yayın bitirildi. Ana sayfadaki geri sayım penceresi ve yayın sayfasındaki sayaç kalktı; sohbet kapandı.",
  });
});

contentRoutes.get("/:resource", async (c) => {
  const resource = resourceParam(c);
  const search = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const { page } = pagination(c.req.query("sayfa"), resource.perPage);
  const db = c.env.DB;
  const [list, options, live] = await Promise.all([
    listRows(db, resource, search, page),
    loadOptions(db, resource),
    resource.table === "announcements"
      ? announcementQuery(db, nowIso()).first<{ id: number }>()
      : Promise.resolve(null),
  ]);
  const admin = requireAdmin(c);
  const actions = (
    <>
      {resource.key === "videolar" ? (
        <form method="post" action="/yonetim/icerik/videolar/esitle" class="inline-form">
          <CsrfField token={admin.csrf} />
          <button class="button button--outline button--small" type="submit">
            YouTube'dan eşitle
          </button>
        </form>
      ) : null}
      <a class="button button--small" href={resourcePath(resource, "/yeni")}>
        Yeni {resource.singular.toLocaleLowerCase("tr")}
      </a>
    </>
  );
  return renderAdmin(
    c,
    { title: resource.title, lead: resource.lead, actions },
    <ResourceListView
      config={c.var.config}
      resource={resource}
      list={list}
      options={options}
      search={search}
      liveId={resource.table === "announcements" ? (live?.id ?? null) : undefined}
    />,
  );
});

async function renderForm(
  c: AdminCtx,
  resource: ResourceDef,
  state: {
    row: Record<string, unknown> | null;
    values: FormValues;
    errors: Record<string, string>;
    options: Awaited<ReturnType<typeof loadOptions>>;
    usage?: Awaited<ReturnType<typeof loadUsage>>;
    version?: string;
    status?: 200 | 409 | 422;
  },
) {
  const admin = requireAdmin(c);
  const title = state.row ? rowLabel(resource, state.row) : `Yeni ${resource.singular.toLocaleLowerCase("tr")}`;
  const streamId = resource.table === "live_streams" && state.row ? Number(state.row.id) : null;
  const questions = streamId === null ? [] : await listStreamQuestions(c.env.DB, streamId);
  const streamStatus = state.row?.status;
  const streamEnded =
    effectiveStatus(
      isLiveStatus(streamStatus) ? streamStatus : "ended",
      Date.parse(String(state.row?.starts_at ?? "")),
      Date.now(),
    ) === "ended";
  return renderAdmin(
    c,
    {
      title,
      lead: (
        <a href={resourcePath(resource)} class="preview-link">
          ← {resource.title}
        </a>
      ),
      status: state.status ?? 200,
      ...(Object.keys(state.errors).length > 0 ? { flash: null } : {}),
    },
    <ResourceFormView
      config={c.var.config}
      csrf={admin.csrf}
      resource={resource}
      values={state.values}
      errors={state.errors}
      options={state.options}
      row={state.row}
      version={state.version}
      usage={state.usage}
      after={
        streamId !== null && state.row ? (
          <>
            <LiveStreamActions csrf={admin.csrf} row={state.row} canCheck={LIVE_SOURCE.canCheck(c.var.config)} />
            <StreamQuestionsSection csrf={admin.csrf} streamId={streamId} questions={questions} ended={streamEnded} />
          </>
        ) : null
      }
    />,
  );
}

contentRoutes.get("/:resource/yeni", async (c) => {
  const resource = resourceParam(c);
  const options = await loadOptions(c.env.DB, resource);
  return renderForm(c, resource, { row: null, values: initialValues(resource), errors: {}, options });
});

contentRoutes.get("/:resource/:id{[0-9]+}", async (c) => {
  const resource = resourceParam(c);
  const id = idParam(c);
  const db = c.env.DB;
  const row = await loadRow(db, resource, id);
  if (!row) throw new HttpError(404, "Kayıt bulunamadı; silinmiş olabilir.");
  const [values, options, usage] = await Promise.all([
    rowToValues(db, resource, row),
    loadOptions(db, resource),
    loadUsage(db, resource, id),
  ]);
  return renderForm(c, resource, { row, values, errors: {}, options, usage });
});

async function save(c: AdminCtx, resource: ResourceDef, id: number | null): Promise<Response> {
  const admin = requireAdmin(c);
  const db = c.env.DB;
  const form = await adminForm(c);
  const existing = id === null ? null : await loadRow(db, resource, id);
  if (id !== null && !existing) {
    return redirectWith(c, resourcePath(resource), {
      kind: "error",
      message: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir.",
    });
  }
  const options = await loadOptions(db, resource);
  const { parsed, values, errors } = parseForm(resource, form, options);
  const imageName = parsed.image?.field.name;

  const fail = async (failErrors: Record<string, string>, status: 409 | 422) => {
    if (imageName && parsed.image?.file && !failErrors[imageName]) {
      failErrors[imageName] =
        "Güvenlik gereği seçtiğiniz görsel formla birlikte saklanmadı; kaydetmeden önce görseli yeniden seçin.";
    }
    const usage = id === null ? [] : await loadUsage(db, resource, id);
    return renderForm(c, resource, {
      row: existing,
      values,
      errors: failErrors,
      options,
      usage,
      version: parsed.version,
      status,
    });
  };

  if (Object.keys(errors).length > 0) return fail(errors, 422);
  const result = await saveResource(c.env, resource, id, parsed, admin.email);
  if (!result.ok) return fail(result.errors, result.errors._ ? 409 : 422);

  purge(c, [
    ...resource.purgePaths(result.row),
    ...(result.previousRow ? resource.purgePaths(result.previousRow) : []),
  ]);
  // Yayının sohbet modu, yavaş modu, saati ya da durumu değişmiş olabilir: bağlı izleyicilere hemen yansır.
  if (resource.table === "live_streams") await refreshChatRooms(c.env, [result.id]);
  const singular = resource.singular;
  const message = id === null ? `${singular} eklendi.` : "Değişiklikler kaydedildi.";
  return redirectWith(c, resourcePath(resource, `/${result.id}`), {
    kind: result.warnings.length > 0 ? "warning" : "success",
    message: [message, ...result.warnings].join(" "),
  });
}

contentRoutes.post("/:resource/yeni", (c) => save(c, resourceParam(c), null));
contentRoutes.post("/:resource/:id{[0-9]+}", (c) => save(c, resourceParam(c), idParam(c)));

contentRoutes.post("/:resource/:id{[0-9]+}/sil", async (c) => {
  const resource = resourceParam(c);
  const id = idParam(c);
  const admin = requireAdmin(c);
  const row = await deleteResource(c.env, resource, id, admin.email);
  if (!row) return redirectWith(c, resourcePath(resource), { kind: "warning", message: "Kayıt zaten silinmiş." });
  purge(c, resource.purgePaths(row));
  // Silinen yayının sohbeti kapanır ve odadaki bütün veriler silinir.
  if (resource.table === "live_streams") await refreshChatRooms(c.env, [id]);
  return redirectWith(c, resourcePath(resource), { kind: "success", message: `“${rowLabel(resource, row)}” silindi.` });
});
