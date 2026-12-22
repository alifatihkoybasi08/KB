// /yonetim/icerik/*: kitap, yayınevi, video, seri, sınav, konu, duyuru, sosyal medya, canlı yayın, soru seti (set ve
// soruları), Kendini Dene (soru, ortak metin ve kategori), rehberlik (gizli kategori ve ana konu), ders notu (not ve
// kategori) ve takvim (kayıt ve tür) kayıtları. Rehberliğin önerileri ve gizli kategorilerin listesi
// src/routes/admin/guidance.tsx, takvimin ay ve yıl görünümü src/routes/admin/calendar.tsx dosyasındadır.
import { Hono } from "hono";
import type { Child } from "hono/jsx";
import { hasGuidance } from "../../admin/quiz-checks.ts";
import {
  deleteResource,
  FILTER_NONE,
  type FieldDef,
  type FormValues,
  findResource,
  initialValues,
  type ListFilters,
  type LoadedOptions,
  listRows,
  loadOptions,
  loadRow,
  loadUsage,
  parseForm,
  type ResourceDef,
  resourceLead,
  rowLabel,
  rowToValues,
  saveResource,
} from "../../admin/resources.ts";
import { calendarMonthPages } from "../../data/calendar.ts";
import { type ContentKind, listContentTargets } from "../../data/content.ts";
import { listContentPlaces, listGuidanceTree, listOwnerItems, listPanelQuestions } from "../../data/guidance-admin.ts";
import { listStreamQuestions } from "../../data/live-questions.ts";
import { announcementQuery } from "../../data/public.ts";
import { getRun, listSetItems } from "../../data/question-sets.ts";
import { errorText, nowIso, pagination } from "../../lib/db.ts";
import { HttpError } from "../../lib/http.ts";
import { ImageError } from "../../lib/images.ts";
import { LIVE_SOURCE } from "../../lib/live-source.ts";
import { mediaUrl } from "../../lib/media.ts";
import { purgePages } from "../../lib/page-cache.ts";
import { loadSettings } from "../../lib/settings.ts";
import { syncYouTube } from "../../lib/youtube.ts";
import { istanbulToday, loadContentCalendar } from "../../services/calendar.ts";
import { refreshChatRooms } from "../../services/chat.ts";
import { endLiveStream, LIVE_PAGES } from "../../services/live.ts";
import { storeNoteImage } from "../../services/notes.ts";
import { resetQuizStats } from "../../services/quiz.ts";
import { isCalendarDay } from "../../shared/calendar.ts";
import { effectiveStatus, isLiveStatus } from "../../shared/live.ts";
import { questionAnchor, quizPath } from "../../shared/quiz.ts";
import type { AppEnv } from "../../types.ts";
import { ContentCalendarSection } from "../../views/admin/calendar.tsx";
import {
  CategoryQuestionActions,
  ContentGuidanceSection,
  GroupTopicsSection,
  GuidanceItemsSection,
  PanelQuestionsSection,
  PassageQuestionActions,
  QuizQuestionLinks,
} from "../../views/admin/guidance.tsx";
import { CsrfField } from "../../views/admin/layout.tsx";
import { LiveStreamActions } from "../../views/admin/live.tsx";
import { StreamQuestionsSection } from "../../views/admin/live-questions.tsx";
import { SetItemLinks, SetItemsSection } from "../../views/admin/question-sets.tsx";
import { QuizStatsSection } from "../../views/admin/quiz.tsx";
import { ResourceFormView, ResourceListView, resourceHome, resourcePath } from "../../views/admin/resource.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin, text } from "./support.tsx";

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

/** Açılıp kapanınca takvimdeki bağlantıları da değişen kayıtlar: içerikler ve görünürlüklerini belirleyenler. */
const CALENDAR_CONTENT = new Set(["quiz_categories", "quiz_questions", "notes", "note_categories", "videos", "books"]);
/** İçerik değişince önbellekten silinen en çok ay sayfası (bir istekte silinen adresler sınırlıdır, page-cache.ts). */
const CALENDAR_MONTHS = 6;

/** Kayıt (ve varsa önceki hâli) değişince önbellekten silinecek sayfalar; adresi başka kayıtlara bağlı olanlar dahil. */
async function purgeResource(c: AdminCtx, resource: ResourceDef, rows: Record<string, unknown>[]): Promise<void> {
  const paths = rows.flatMap((row) => resource.purgePaths(row));
  if (CALENDAR_CONTENT.has(resource.table)) {
    paths.push("/", ...(await calendarMonthPages(c.env.DB, istanbulToday(Date.now()), CALENDAR_MONTHS)));
  }
  if (resource.purgeSql) {
    const extra = await c.env.DB.prepare(resource.purgeSql).all<{ path: string }>();
    paths.push(...extra.results.map((row) => row.path));
  }
  purge(c, paths);
}

/** Listedeki süzgeçlerin (ör. kategori) seçili değerleri; tanınmayan değer yok sayılır. */
function filterParams(c: AdminCtx, resource: ResourceDef): ListFilters {
  const filters: ListFilters = {};
  for (const filter of resource.listFilters ?? []) {
    const value = c.req.query(filter.param) ?? "";
    if (/^[0-9]{1,12}$/.test(value) || (filter.noneLabel && value === FILTER_NONE)) filters[filter.param] = value;
  }
  return filters;
}

/** Yeni kayıt formuna adresten hazır gelen değerlerin parametreleri: süzgeçler ve alanların kendi adları (preset). */
function presetParams(resource: ResourceDef): { param: string; field: string }[] {
  return [
    ...(resource.listFilters ?? []).map(({ param, field }) => ({ param, field })),
    ...resource.fields.flatMap((field) => (field.preset ? [{ param: field.preset, field: field.name }] : [])),
  ];
}

/** Yeni kayıt formunun adresi, verilen alanlar hazır gelecek biçimde. */
function newRecordPath(resource: ResourceDef, values: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const { param, field } of presetParams(resource)) {
    const value = values[field];
    if (value !== undefined && value !== null && value !== "") params.set(param, String(value));
  }
  const query = params.toString();
  return resourcePath(resource, `/yeni${query ? `?${query}` : ""}`);
}

/** Kendini Dene sorusunun sitedeki yeri: soru yayında ve kategorisi görünürse kategori sayfasındaki yeri. */
async function quizQuestionUrl(db: D1Database, row: Record<string, unknown>): Promise<string | null> {
  if (row.status !== "published") return null;
  const category = await db
    .prepare("SELECT slug FROM quiz_categories WHERE id = ? AND is_active = 1")
    .bind(row.category_id ?? null)
    .first<{ slug: string }>();
  return category ? `${quizPath(category.slug)}#${questionAnchor(Number(row.id))}` : null;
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

// Ders notu düzenleyicisinin resim yüklemesi (src/client/note-editor.ts). Resim doğrulanır, üst verisi silinir, depoya
// yazılır ve "not kaydedilmezse silinecek" diye işaretlenir; not kaydedilince işaret kalkar (services/notes.ts).
// Cevap JSON'dur: { key, url, width, height } ya da { error }.
contentRoutes.post("/ders-notlari/gorsel", async (c) => {
  requireAdmin(c);
  const upload = (await adminForm(c)).get("gorsel");
  if (!upload || typeof upload === "string" || upload.size === 0) {
    return c.json({ error: "Resim dosyası gelmedi. Tekrar deneyin." }, 400);
  }
  try {
    const image = await storeNoteImage(c.env, new Uint8Array(await upload.arrayBuffer()));
    return c.json({
      key: image.key,
      url: mediaUrl(c.var.config, image.key),
      width: image.width,
      height: image.height,
    });
  } catch (error) {
    if (error instanceof ImageError) return c.json({ error: error.message }, 422);
    if (error instanceof HttpError && error.status === 422) return c.json({ error: error.message }, 422);
    throw error;
  }
});

// Kendini Dene sorusunun istatistiğini sıfırlar (şıklar ya da doğru cevap sonradan değiştiyse).
contentRoutes.post("/kendini-dene/:id{[0-9]+}/istatistigi-sifirla", async (c) => {
  const admin = requireAdmin(c);
  const id = idParam(c);
  const resource = findResource("kendini-dene") as ResourceDef;
  const row = await loadRow(c.env.DB, resource, id);
  const reset = row ? await resetQuizStats(c.env.DB, id, admin.email, rowLabel(resource, row)) : false;
  if (!reset) {
    return redirectWith(c, resourcePath(resource), {
      kind: "error",
      message: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir.",
    });
  }
  return redirectWith(c, resourcePath(resource, `/${id}#istatistik`), {
    kind: "success",
    message: "İstatistik sıfırlandı. Ziyaretçilerin bundan sonraki cevapları yeniden sayılır.",
  });
});

contentRoutes.get("/:resource", async (c) => {
  const resource = resourceParam(c);
  const search = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const filters = filterParams(c, resource);
  const { page } = pagination(c.req.query("sayfa"), resource.perPage);
  const db = c.env.DB;
  const [list, options, live] = await Promise.all([
    listRows(db, resource, search, page, filters),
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
      <a
        class="button button--small"
        // Süzgeç seçiliyse (ör. bir setin soruları) yeni kayıt o seçimle açılır.
        href={newRecordPath(
          resource,
          Object.fromEntries(
            (resource.listFilters ?? [])
              .filter(({ param }) => filters[param] !== FILTER_NONE)
              .map(({ param, field }) => [field, filters[param]]),
          ),
        )}
      >
        Yeni {resource.singular.toLocaleLowerCase("tr")}
      </a>
    </>
  );
  return renderAdmin(
    c,
    { title: resource.title, lead: resourceLead(resource, c.var.config), actions },
    <ResourceListView
      config={c.var.config}
      resource={resource}
      list={list}
      options={options}
      search={search}
      filters={filters}
      liveId={resource.table === "announcements" ? (live?.id ?? null) : undefined}
    />,
  );
});

/** Rehberlikte önerilebilen, takvime yazılabilen içerikler: kayıtlarında önerildikleri konular ve günleri gösterilir. */
const CONTENT_TABLES: Record<string, ContentKind> = {
  notes: "note",
  videos: "video",
  books: "book",
  quiz_categories: "quiz",
};

/** Kaydın formundan sonraki bölümler: türe göre sorular, istatistik, bağlantılar; içerikte takvim günleri ve konular. */
async function recordSections(
  c: AdminCtx,
  resource: ResourceDef,
  row: Record<string, unknown>,
  options: LoadedOptions,
): Promise<Child> {
  const own = await ownSections(c, resource, row, options);
  const kind = CONTENT_TABLES[resource.table];
  if (!kind) return own;
  const id = Number(row.id);
  const [places, tree, calendar] = await Promise.all([
    listContentPlaces(c.env.DB, kind, id),
    listGuidanceTree(c.env.DB),
    loadContentCalendar(c.env.DB, kind, id),
  ]);
  return (
    <>
      {own}
      <ContentCalendarSection kind={kind} id={id} items={calendar.items} typeId={calendar.typeId} />
      <ContentGuidanceSection csrf={requireAdmin(c).csrf} kind={kind} id={id} places={places} tree={tree} />
    </>
  );
}

async function ownSections(
  c: AdminCtx,
  resource: ResourceDef,
  row: Record<string, unknown>,
  options: LoadedOptions,
): Promise<Child> {
  const { csrf } = requireAdmin(c);
  const db = c.env.DB;
  const id = Number(row.id);
  const optionLabel = (field: string, value: unknown) =>
    options[field]?.find((option) => option.value === String(value))?.label;
  switch (resource.table) {
    case "live_streams": {
      const [questions, run] = await Promise.all([listStreamQuestions(db, id), getRun(db, id)]);
      const ended =
        effectiveStatus(
          isLiveStatus(row.status) ? row.status : "ended",
          Date.parse(String(row.starts_at ?? "")),
          Date.now(),
        ) === "ended";
      return (
        <>
          <LiveStreamActions csrf={csrf} row={row} canCheck={LIVE_SOURCE.canCheck(c.var.config)} />
          <StreamQuestionsSection
            csrf={csrf}
            streamId={id}
            questions={questions}
            ended={ended}
            running={run !== null}
          />
        </>
      );
    }
    case "question_sets":
      return <SetItemsSection setId={id} items={await listSetItems(db, id)} />;
    case "question_set_items":
      return <SetItemLinks setId={Number(row.set_id)} setName={optionLabel("set_id", row.set_id)} />;
    case "quiz_questions": {
      const passage = typeof row.passage_id === "number" ? row.passage_id : null;
      return (
        <>
          <QuizQuestionLinks
            categoryId={Number(row.category_id)}
            categoryName={optionLabel("category_id", row.category_id)}
            passage={
              passage === null ? undefined : { id: passage, name: optionLabel("passage_id", passage) ?? "Ortak metin" }
            }
          />
          <QuizStatsSection csrf={csrf} row={row} publicUrl={await quizQuestionUrl(db, row)} />
        </>
      );
    }
    case "quiz_categories": {
      const [questions, settings] = await Promise.all([listPanelQuestions(db, "category_id", id), loadSettings(db)]);
      const exam = row.mode === "exam";
      return (
        <PanelQuestionsSection
          title={exam ? "Denemenin soruları" : "Alıştırmanın soruları"}
          hint={
            exam
              ? "Panelde bu sırayla durur; öğrenciye her denemede karışık sırayla gelir. Aynı ortak metnin soruları birbirinden ayrılmaz."
              : "Ziyaretçiye bu sırayla gelir. Sırayı her sorunun “Sıra” alanından değiştirebilirsiniz."
          }
          questions={questions}
          empty="Henüz soru yok."
          exam={exam}
          guided={hasGuidance(row) && settings.guidance.enabled}
          actions={<CategoryQuestionActions categoryId={id} />}
        />
      );
    }
    case "quiz_passages":
      return (
        <PanelQuestionsSection
          title="Metnin soruları"
          hint="Bu metin aşağıdaki soruların üstünde görünür. Sınavda hepsi bu sırayla art arda gelir."
          questions={await listPanelQuestions(db, "passage_id", id)}
          empty="Bu metne bağlı soru yok. Metin, bir soruda seçilene kadar sitede görünmez."
          showPassages={false}
          actions={<PassageQuestionActions categoryId={Number(row.category_id)} passageId={id} />}
        />
      );
    case "guidance_topics":
    case "guidance_groups": {
      const topic = resource.table === "guidance_topics";
      const groupId = topic ? Number(row.group_id) : id;
      const [items, targets, settings, groupItems, questions, tree] = await Promise.all([
        listOwnerItems(db, { column: topic ? "topic_id" : "group_id", id }),
        listContentTargets(db),
        loadSettings(db),
        topic ? listOwnerItems(db, { column: "group_id", id: groupId }) : [],
        topic ? listPanelQuestions(db, "guidance_topic_id", id) : [],
        topic ? [] : listGuidanceTree(db),
      ]);
      const group = tree.find((item) => item.id === id);
      return (
        <>
          <GuidanceItemsSection
            csrf={csrf}
            base={resourcePath(resource, `/${id}/oneriler`)}
            items={items}
            targets={targets}
            settings={settings.guidance}
            group={
              topic
                ? { id: groupId, name: optionLabel("group_id", groupId) ?? "Ana konu", items: groupItems.length }
                : undefined
            }
          />
          {topic ? (
            <PanelQuestionsSection
              title="Bu gizli kategorideki sorular"
              questions={questions}
              empty="Bu gizli kategoride soru yok."
              showCategory
              showTopic={false}
            />
          ) : group ? (
            <GroupTopicsSection group={group} />
          ) : null}
        </>
      );
    }
    default:
      return null;
  }
}

async function renderForm(
  c: AdminCtx,
  resource: ResourceDef,
  state: {
    row: Record<string, unknown> | null;
    values: FormValues;
    errors: Record<string, string>;
    options: LoadedOptions;
    usage?: Awaited<ReturnType<typeof loadUsage>>;
    version?: string;
    status?: 200 | 409 | 422;
  },
) {
  const admin = requireAdmin(c);
  const title = state.row ? rowLabel(resource, state.row) : `Yeni ${resource.singular.toLocaleLowerCase("tr")}`;
  const after = state.row ? await recordSections(c, resource, state.row, state.options) : null;
  const home = resourceHome(resource, state.row ?? state.values);
  return renderAdmin(
    c,
    {
      title,
      lead: (
        <a href={home.href} class="preview-link">
          ← {home.label}
        </a>
      ),
      // Kategorinin formu uzundur: sorularına ve yeni soruya sayfanın başından gidilir.
      ...(state.row && resource.table === "quiz_categories"
        ? {
            actions: (
              <>
                <a class="button button--outline button--small" href="#sorular">
                  Soruları
                </a>
                <CategoryQuestionActions categoryId={Number(state.row.id)} />
              </>
            ),
          }
        : {}),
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
      after={after}
    />,
  );
}

/** Adresten hazır gelen değer forma yazılabilir mi: seçim alanında listede (ve açık), günde takvimde olmalı. */
function validPreset(field: FieldDef | undefined, value: string, options: LoadedOptions): boolean {
  if (field?.kind === "day") return isCalendarDay(value, istanbulToday(Date.now()));
  return (options[field?.name ?? ""] ?? []).some((option) => option.value === value && !option.closed);
}

contentRoutes.get("/:resource/yeni", async (c) => {
  const resource = resourceParam(c);
  const options = await loadOptions(c.env.DB, resource);
  const values = initialValues(resource);
  // Bir kayıttan gelindiyse (ör. "Bu sete soru ekle": ?set=3) o seçimler hazır gelir; geçersiz değer yok sayılır.
  for (const { param, field } of presetParams(resource)) {
    const preset = c.req.query(param);
    const target = resource.fields.find((item) => item.name === field);
    if (preset && validPreset(target, preset, options)) values[field] = preset;
  }
  return renderForm(c, resource, { row: null, values, errors: {}, options });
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
  await resource.prepare?.(db, parsed, id);
  if (resource.check) {
    for (const [name, message] of Object.entries(await resource.check(db, parsed, id))) errors[name] ??= message;
  }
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

  await purgeResource(c, resource, result.previousRow ? [result.row, result.previousRow] : [result.row]);
  // Yayının sohbet modu, yavaş modu, saati ya da durumu değişmiş olabilir: bağlı izleyicilere hemen yansır.
  if (resource.table === "live_streams") await refreshChatRooms(c.env, [result.id]);
  const again = id === null && resource.saveAndNew && text(form, "sonra") === "yeni" ? resource.saveAndNew : null;
  const message = id === null ? `${resource.singular} eklendi.` : "Değişiklikler kaydedildi.";
  return redirectWith(
    c,
    again
      ? newRecordPath(resource, Object.fromEntries(again.carry.map((name) => [name, result.row[name]])))
      : resource.home
        ? resource.home.path(result.row)
        : resourcePath(resource, `/${result.id}`),
    {
      kind: result.warnings.length > 0 ? "warning" : "success",
      message: [message, ...result.warnings, ...(again ? [again.message] : [])].join(" "),
    },
  );
}

contentRoutes.post("/:resource/yeni", (c) => save(c, resourceParam(c), null));
contentRoutes.post("/:resource/:id{[0-9]+}", (c) => save(c, resourceParam(c), idParam(c)));

contentRoutes.post("/:resource/:id{[0-9]+}/sil", async (c) => {
  const resource = resourceParam(c);
  const id = idParam(c);
  const admin = requireAdmin(c);
  const location = resourcePath(resource, `/${id}`);
  // Bazı kayıtlar kullanılırken silinemez (ör. sorusu olan Kendini Dene kategorisi).
  const blocked = (await loadUsage(c.env.DB, resource, id)).find((usage) => usage.blocking);
  if (blocked?.blocking) return redirectWith(c, location, { kind: "error", message: blocked.blocking });
  let row: Record<string, unknown> | null;
  try {
    row = await deleteResource(c.env, resource, id, admin.email);
  } catch (error) {
    // Denetimle silme arasında kayda bağlı yeni bir kayıt eklendiyse veritabanı silmeyi reddeder.
    if (!/FOREIGN KEY constraint failed/.test(errorText(error))) throw error;
    return redirectWith(c, location, {
      kind: "error",
      message: "Bu kayıt başka kayıtlarda kullanıldığı için silinemedi. Sayfayı yenileyip tekrar deneyin.",
    });
  }
  const home = resourceHome(resource, row ?? {}).href;
  if (!row) return redirectWith(c, home, { kind: "warning", message: "Kayıt zaten silinmiş." });
  await purgeResource(c, resource, [row]);
  // Silinen yayının sohbeti kapanır ve odadaki bütün veriler silinir.
  if (resource.table === "live_streams") await refreshChatRooms(c.env, [id]);
  return redirectWith(c, home, { kind: "success", message: `“${rowLabel(resource, row)}” silindi.` });
});
