// Panelde Rehberlik. İki yönlendirici:
//   * guidanceOverviewRoutes, /yonetim/rehberlik: genel bakış (eksikler ve öğrencilerin zorlandığı konular).
//   * guidanceRoutes, /yonetim/icerik altında: gizli kategorilerin listesi ve toplu işlemleri; gizli kategorinin ve ana
//     konunun önerileri. Kayıtların kendi formları ortak içerik rotasındadır (content.tsx); bu yönlendirici ondan önce
//     bağlanır, listenin adresini kendisi karşılar.
//
// Analiz önbelleğe alınmaz (öğrencinin her sınavında yeniden kurulur): buradaki değişikliklerden sonra silinecek sayfa
// yoktur.
import { Hono } from "hono";
import { contentPath } from "../../admin/content-paths.ts";
import { isLinkAddress, LINK_MESSAGE } from "../../admin/resources.ts";
import { type ContentTarget, listContentTargets } from "../../data/content.ts";
import type { GuidanceItemRow } from "../../data/guidance.ts";
import {
  type GuidanceOwner,
  listContentPlaces,
  listGuidanceTree,
  listOwnerItems,
  loadGuidanceOverview,
} from "../../data/guidance-admin.ts";
import { HttpError } from "../../lib/http.ts";
import { loadSettings } from "../../lib/settings.ts";
import {
  type AddItemOutcome,
  addGuidanceItem,
  deleteGuidanceItem,
  deleteGuidanceSelection,
  type GuidanceItemTarget,
  moveGuidanceItem,
  setGuidanceTopicsActive,
  updateGuidanceItem,
} from "../../services/guidance-admin.ts";
import { GUIDANCE_LIMITS } from "../../shared/guidance.ts";
import type { AppEnv } from "../../types.ts";
import {
  filterTree,
  GROUPS_PATH,
  GuidanceOverviewView,
  GuidanceTopicsView,
  isTopicFilter,
  TOPICS_PATH,
} from "../../views/admin/guidance.tsx";
import type { Flash } from "../../views/admin/layout.tsx";
import { type AdminCtx, adminForm, idParam, redirectWith, renderAdmin, requireAdmin, text } from "./support.tsx";

export const guidanceOverviewRoutes = new Hono<AppEnv>();
export const guidanceRoutes = new Hono<AppEnv>();

guidanceOverviewRoutes.get("/", async (c) => {
  const [data, settings] = await Promise.all([loadGuidanceOverview(c.env.DB), loadSettings(c.env.DB)]);
  const requested = Number(c.req.query("deneme") ?? "");
  const examId = data.exams.some((exam) => exam.id === requested) ? requested : null;
  return renderAdmin(
    c,
    {
      title: "Rehberlik",
      lead: "Deneme sınavından sonra öğrenciye hangi konularda eksiği olduğunu ve ne çalışacağını söyleyen bölüm. Sorulara gizli kategori girer, kategorilere öneri eklersiniz; analizi site çıkarır.",
      actions: (
        <a class="button button--outline button--small" href="/yonetim/sayfalar/rehberlik">
          Kurallar ve yazılar
        </a>
      ),
    },
    <GuidanceOverviewView
      data={data}
      settings={settings.guidance}
      view={c.req.query("gorunum") === "ana" ? "ana" : "kategori"}
      examId={examId}
    />,
  );
});

// ---------------------------------------------------------------------------------------------------
// Gizli kategorilerin listesi

guidanceRoutes.get("/gizli-kategoriler", async (c) => {
  const admin = requireAdmin(c);
  const search = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const requested = c.req.query("goster");
  const filter = isTopicFilter(requested) ? requested : "hepsi";
  const groups = await listGuidanceTree(c.env.DB);
  return renderAdmin(
    c,
    {
      title: "Gizli kategoriler",
      lead: "Deneme sorularını konusuna göre işaretlediğiniz kategoriler. Öğrenci sınavda görmez; sınavdan sonra hangi konuda eksiği olduğu bunlardan çıkar. Hazır gelenlerden kullanmayacaklarınızı işaretleyip silebilirsiniz.",
      actions: (
        <>
          <a class="button button--outline button--small" href={`${GROUPS_PATH}/yeni`}>
            Yeni ana konu
          </a>
          <a class="button button--small" href={`${TOPICS_PATH}/yeni`}>
            Yeni gizli kategori
          </a>
        </>
      ),
    },
    <GuidanceTopicsView
      csrf={admin.csrf}
      groups={filterTree(groups, filter, search)}
      filter={filter}
      search={search}
    />,
  );
});

/** Formdaki aynı adlı onay kutularının kimlikleri. */
function checkedIds(form: FormData, name: string): number[] {
  return [...new Set(form.getAll(name).map(Number))].filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** "Ana düşünce, Yardımcı düşünce ve 3 tane daha". */
function nameList(names: readonly string[]): string {
  const shown = names.slice(0, 4);
  const more = names.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` ve ${more} tane daha` : "");
}

guidanceRoutes.post("/gizli-kategoriler/toplu", async (c) => {
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const db = c.env.DB;
  const groupIds = checkedIds(form, "ana");
  // İşaretlenen ana konu, altındaki bütün gizli kategorileri de kapsar (betik kapalıyken kutuları işaretlenmez).
  const inGroups = (await listGuidanceTree(db))
    .filter((group) => groupIds.includes(group.id))
    .flatMap((group) => group.topics.map((topic) => topic.id));
  const topicIds = [...new Set([...checkedIds(form, "kategori"), ...inGroups])];
  if (topicIds.length === 0 && groupIds.length === 0) {
    return redirectWith(c, TOPICS_PATH, { kind: "warning", message: "Önce listeden en az bir kutu işaretleyin." });
  }
  const action = text(form, "islem");
  if (action === "sil") {
    const result = await deleteGuidanceSelection(db, topicIds, groupIds, admin.email);
    const deleted = [
      result.topics > 0 ? `${result.topics} gizli kategori` : "",
      result.groups > 0 ? `${result.groups} ana konu` : "",
    ].filter(Boolean);
    const messages = [
      deleted.length > 0 ? `${deleted.join(" ve ")} silindi.` : "Hiçbir şey silinmedi.",
      result.usedTopics.length > 0
        ? `Soruda kullanıldığı için silinmeyen: ${nameList(result.usedTopics)}. Önce sorularına başka bir gizli kategori seçin.`
        : "",
      result.usedGroups.length > 0
        ? `Altında gizli kategori kalan ana konu silinmedi: ${nameList(result.usedGroups)}.`
        : "",
    ];
    return redirectWith(c, TOPICS_PATH, {
      kind: result.usedTopics.length + result.usedGroups.length > 0 ? "warning" : "success",
      message: messages.filter(Boolean).join(" "),
    });
  }
  if (action !== "kapat" && action !== "ac") throw new HttpError(422, "Bilinmeyen işlem.");
  const changed = await setGuidanceTopicsActive(db, topicIds, action === "ac", admin.email);
  return redirectWith(c, TOPICS_PATH, {
    kind: "success",
    message:
      changed === 0
        ? "Seçtikleriniz zaten bu durumda; değişiklik yapılmadı."
        : action === "ac"
          ? `${changed} gizli kategori soru eklerken yeniden çıkacak.`
          : `${changed} gizli kategori soru eklerken artık çıkmayacak. Eski sorular ve analizleri değişmedi.`,
  });
});

// ---------------------------------------------------------------------------------------------------
// Öneriler

const OWNERS = "/:owner{gizli-kategoriler|rehberlik-ana-konular}/:id{[0-9]+}/oneriler";

interface OwnerContext {
  owner: GuidanceOwner;
  /** Kaydın sayfasındaki öneriler bölümü. */
  location: string;
  name: string;
}

async function loadOwner(db: D1Database, topic: boolean, id: number): Promise<OwnerContext | null> {
  const row = await db
    .prepare(`SELECT name FROM ${topic ? "guidance_topics" : "guidance_groups"} WHERE id = ?`)
    .bind(id)
    .first<{ name: string }>();
  if (!row) return null;
  return {
    owner: { column: topic ? "topic_id" : "group_id", id },
    location: `${topic ? TOPICS_PATH : GROUPS_PATH}/${id}#oneriler`,
    name: row.name,
  };
}

/** Önerinin bağlı olduğu gizli kategori ya da ana konu; kayıt silinmişse null. */
const ownerContext = (c: AdminCtx) => loadOwner(c.env.DB, c.req.param("owner") === "gizli-kategoriler", idParam(c));

/**
 * İşlemden sonra bölüme dönülür (sonuç listede görünür). Bildirim sayfanın başında yazar: yapılamayan işlemde sayfa
 * baştan açılır ki nedeni görülsün.
 */
const goBack = (c: AdminCtx, location: string, flash: Flash) =>
  redirectWith(c, flash.kind === "success" ? location : location.replace(/#.*$/, ""), flash);

const missingOwner = (c: AdminCtx) =>
  redirectWith(c, c.req.param("owner") === "gizli-kategoriler" ? TOPICS_PATH : GROUPS_PATH, {
    kind: "error",
    message: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir.",
  });

const ADD_MESSAGES: Record<AddItemOutcome, Flash> = {
  ok: { kind: "success", message: "Öneri eklendi." },
  missing: { kind: "error", message: "Kayıt bulunamadı; başka bir oturumda silinmiş olabilir." },
  full: {
    kind: "error",
    message: `En çok ${GUIDANCE_LIMITS.itemsPerOwner} öneri eklenebilir. Yenisi için önce birini silin.`,
  },
  duplicate: { kind: "warning", message: "Bu öneri zaten listede." },
  "target-missing": { kind: "error", message: "Seçtiğiniz içerik bu arada silinmiş. Listeden başka bir içerik seçin." },
};

/** Bağlantı formunun alanları; geçersizse kullanıcıya gösterilecek ileti. */
function linkFields(form: FormData): { url: string; title: string } | string {
  const title = text(form, "baslik").replace(/\s+/g, " ").slice(0, GUIDANCE_LIMITS.itemTitleMax);
  const url = text(form, "adres");
  if (!title) return "Bağlantının başlığını yazın.";
  if (!url || url.length > GUIDANCE_LIMITS.urlMax || !isLinkAddress(url)) return LINK_MESSAGE;
  return { url, title };
}

const noteField = (form: FormData) => text(form, "not").replace(/\s+/g, " ").slice(0, GUIDANCE_LIMITS.itemNoteMax);

/** Formdaki içerik ("video:12"); böyle bir içerik yoksa undefined. */
async function contentField(c: AdminCtx, form: FormData): Promise<ContentTarget | undefined> {
  const [kind, id] = text(form, "icerik").split(":");
  return (await listContentTargets(c.env.DB)).find((item) => item.kind === kind && item.id === Number(id));
}

guidanceRoutes.post(OWNERS, async (c) => {
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const context = await ownerContext(c);
  if (!context) return missingOwner(c);
  let target: GuidanceItemTarget;
  let title: string;
  if (text(form, "tur") === "baglanti") {
    const link = linkFields(form);
    if (typeof link === "string") return goBack(c, context.location, { kind: "error", message: link });
    target = { kind: "link", ...link };
    title = link.title;
  } else {
    const content = await contentField(c, form);
    if (!content) return goBack(c, context.location, { kind: "error", message: "Listeden bir içerik seçin." });
    target = { kind: content.kind, id: content.id };
    title = content.title;
  }
  const outcome = await addGuidanceItem(c.env.DB, context.owner, target, noteField(form), admin.email, {
    owner: context.name,
    item: title,
  });
  if (outcome === "missing") return missingOwner(c);
  return goBack(c, context.location, ADD_MESSAGES[outcome]);
});

/** Bir önerinin işlemi: önce kaydı ve öneriyi bulur; biri silinmişse kullanıcıya söyler. */
async function withItem(
  c: AdminCtx,
  run: (context: OwnerContext, item: GuidanceItemRow, form: FormData) => Promise<Flash>,
): Promise<Response> {
  const form = await adminForm(c);
  const context = await ownerContext(c);
  if (!context) return missingOwner(c);
  const itemId = idParam(c, "item");
  const item = (await listOwnerItems(c.env.DB, context.owner)).find((row) => row.id === itemId);
  const flash: Flash = item ? await run(context, item, form) : { kind: "warning", message: "Bu öneri zaten silinmiş." };
  return goBack(c, context.location, flash);
}

const GONE: Flash = { kind: "warning", message: "Bu öneri zaten silinmiş." };

guidanceRoutes.post(`${OWNERS}/:item{[0-9]+}`, (c) =>
  withItem(c, async (context, item, form) => {
    const link = item.kind === "link" ? linkFields(form) : undefined;
    if (typeof link === "string") return { kind: "error", message: link };
    const saved = await updateGuidanceItem(
      c.env.DB,
      context.owner,
      item.id,
      { note: noteField(form), ...(link ? { link } : {}) },
      requireAdmin(c).email,
      { owner: context.name, item: link?.title ?? item.title },
    );
    return saved ? { kind: "success", message: "Öneri kaydedildi." } : GONE;
  }),
);

guidanceRoutes.post(`${OWNERS}/:item{[0-9]+}/tasi`, (c) =>
  withItem(c, async (context, item, form) => {
    const moved = await moveGuidanceItem(
      c.env.DB,
      context.owner,
      item.id,
      text(form, "yon") === "yukari" ? "up" : "down",
      requireAdmin(c).email,
      { owner: context.name, item: item.title },
    );
    return moved ? { kind: "success", message: "Önerilerin sırası değişti." } : GONE;
  }),
);

guidanceRoutes.post(`${OWNERS}/:item{[0-9]+}/sil`, (c) =>
  withItem(c, async (context, item) => {
    const deleted = await deleteGuidanceItem(c.env.DB, context.owner, item.id, requireAdmin(c).email, {
      owner: context.name,
      item: item.title,
    });
    return deleted ? { kind: "success", message: `“${item.title}” önerilerden çıkarıldı.` } : GONE;
  }),
);

// ---------------------------------------------------------------------------------------------------
// İçeriğin kendi kaydından: ders notu, video, kitap ya da Kendini Dene kategorisi bir konuya öneri olarak eklenir

const CONTENT_ITEMS = "/rehberlik-onerisi";
const missingContent = (c: AdminCtx) =>
  redirectWith(c, TOPICS_PATH, { kind: "error", message: "İçerik bulunamadı; başka bir oturumda silinmiş olabilir." });

guidanceRoutes.post(CONTENT_ITEMS, async (c) => {
  const admin = requireAdmin(c);
  const form = await adminForm(c);
  const content = await contentField(c, form);
  if (!content) return missingContent(c);
  const location = `${contentPath(content.kind, content.id)}#rehberlik`;
  const place = /^([tg]):(\d{1,12})$/.exec(text(form, "yer"));
  const context = place && (await loadOwner(c.env.DB, place[1] === "t", Number(place[2])));
  if (!context) return goBack(c, location, { kind: "error", message: "Listeden bir konu seçin." });
  const outcome = await addGuidanceItem(
    c.env.DB,
    context.owner,
    { kind: content.kind, id: content.id },
    noteField(form),
    admin.email,
    { owner: context.name, item: content.title },
  );
  return goBack(
    c,
    location,
    outcome === "ok"
      ? { kind: "success", message: `“${context.name}” konusunun önerilerine eklendi.` }
      : ADD_MESSAGES[outcome],
  );
});

guidanceRoutes.post(`${CONTENT_ITEMS}/:item{[0-9]+}/sil`, async (c) => {
  const admin = requireAdmin(c);
  const content = await contentField(c, await adminForm(c));
  if (!content) return missingContent(c);
  const location = `${contentPath(content.kind, content.id)}#rehberlik`;
  const itemId = idParam(c, "item");
  const place = (await listContentPlaces(c.env.DB, content.kind, content.id)).find((row) => row.item_id === itemId);
  if (!place) return goBack(c, location, GONE);
  const name = place.topic_name ?? place.group_name;
  const deleted = await deleteGuidanceItem(
    c.env.DB,
    place.topic_id === null ? { column: "group_id", id: place.group_id } : { column: "topic_id", id: place.topic_id },
    itemId,
    admin.email,
    { owner: name, item: content.title },
  );
  return goBack(
    c,
    location,
    deleted ? { kind: "success", message: `“${name}” konusunun önerilerinden çıkarıldı.` } : GONE,
  );
});
