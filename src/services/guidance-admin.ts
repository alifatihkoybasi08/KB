// Rehberliğin panelden yapılan değişiklikleri: önerileri ekleme, düzenleme, sıralama ve silme; gizli kategorileri ve ana
// konuları toplu silme ve seçim listesinden kaldırma. Tek tek düzenleme ortak içerik formundadır (src/admin/resources.ts).
//
// Her değişiklik işlem kaydıyla aynı toplu işlemde (batch) yazılır. Koşullar (kategori hâlâ var mı, öneri sınırı,
// soruda kullanılıyor mu) yazma anında, sorgunun içinde denetlenir: arada değişen kayıt yanlış silinmez.
import { CONTENT_COLUMNS } from "../data/content.ts";
import type { GuidanceOwner } from "../data/guidance-admin.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { errorText, nowIso } from "../lib/db.ts";
import { GUIDANCE_LIMITS, type GuidanceKind } from "../shared/guidance.ts";

/** Öneride gösterilecek içerik: sitedeki bir kayıt ya da elle yazılan bağlantı. */
export type GuidanceItemTarget =
  | { kind: Exclude<GuidanceKind, "link">; id: number }
  | { kind: "link"; url: string; title: string };

const ownerTable = (owner: GuidanceOwner) => (owner.column === "topic_id" ? "guidance_topics" : "guidance_groups");

/** İşlem kaydındaki yazı: hangi gizli kategoride (ya da ana konuda), hangi içerik. */
export interface GuidanceItemLabels {
  owner: string;
  item: string;
}

const detail = (labels: GuidanceItemLabels) => ({ label: `${labels.owner}: ${labels.item}` });

export type AddItemOutcome = "ok" | "missing" | "full" | "duplicate" | "target-missing";

export async function addGuidanceItem(
  db: D1Database,
  owner: GuidanceOwner,
  target: GuidanceItemTarget,
  note: string,
  actor: string,
  labels: GuidanceItemLabels,
): Promise<AddItemOutcome> {
  const now = nowIso();
  const column = target.kind === "link" ? "url" : CONTENT_COLUMNS[target.kind];
  const value = target.kind === "link" ? target.url : target.id;
  const names = [owner.column, "kind", column, ...(target.kind === "link" ? ["title"] : []), "note"];
  const values = [owner.id, target.kind, value, ...(target.kind === "link" ? [target.title] : []), note];
  try {
    const [inserted] = await db.batch([
      db
        .prepare(
          `INSERT INTO guidance_items (${names.join(", ")}, sort_order, created_at, updated_at)
           SELECT ${names.map(() => "?").join(", ")},
                  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM guidance_items WHERE ${owner.column} = ?), ?, ?
            WHERE EXISTS (SELECT 1 FROM ${ownerTable(owner)} WHERE id = ?)
              AND (SELECT COUNT(*) FROM guidance_items WHERE ${owner.column} = ?) < ?
              AND NOT EXISTS (SELECT 1 FROM guidance_items WHERE ${owner.column} = ? AND ${column} = ?)`,
        )
        .bind(...values, owner.id, now, now, owner.id, owner.id, GUIDANCE_LIMITS.itemsPerOwner, owner.id, value),
      auditStatement(db, actor, "guidance.item_add", ownerTable(owner), owner.id, detail(labels), PREVIOUS_CHANGED),
    ]);
    if ((inserted?.meta.changes ?? 0) > 0) return "ok";
  } catch (error) {
    // Seçilen içerik liste açıkken silinmiş.
    if (/FOREIGN KEY constraint failed/.test(errorText(error))) return "target-missing";
    throw error;
  }
  const state = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM ${ownerTable(owner)} WHERE id = ?1) AS owner,
              EXISTS (SELECT 1 FROM guidance_items WHERE ${owner.column} = ?1 AND ${column} = ?2) AS duplicate`,
    )
    .bind(owner.id, value)
    .first<{ owner: number; duplicate: number }>();
  if (!state?.owner) return "missing";
  return state.duplicate ? "duplicate" : "full";
}

/** Önerinin kısa notu (bağlantıda başlık ve adres de); öneri yoksa false. */
export async function updateGuidanceItem(
  db: D1Database,
  owner: GuidanceOwner,
  itemId: number,
  change: { note: string; link?: { url: string; title: string } },
  actor: string,
  labels: GuidanceItemLabels,
): Promise<boolean> {
  const { link } = change;
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE guidance_items SET note = ?, ${link ? "url = ?, title = ?, " : ""}updated_at = ?
          WHERE id = ? AND ${owner.column} = ?${link ? " AND kind = 'link'" : ""}`,
      )
      .bind(change.note, ...(link ? [link.url, link.title] : []), nowIso(), itemId, owner.id),
    auditStatement(db, actor, "guidance.item_update", ownerTable(owner), owner.id, detail(labels), PREVIOUS_CHANGED),
  ]);
  return (updated?.meta.changes ?? 0) > 0;
}

/** Öneriyi bir sıra yukarı ya da aşağı alır; öneri yoksa false (uçtaki öneri yerinde kalır, true). */
export async function moveGuidanceItem(
  db: D1Database,
  owner: GuidanceOwner,
  itemId: number,
  direction: "up" | "down",
  actor: string,
  labels: GuidanceItemLabels,
): Promise<boolean> {
  const rows = await db
    .prepare(`SELECT id FROM guidance_items WHERE ${owner.column} = ? ORDER BY sort_order, id`)
    .bind(owner.id)
    .all<{ id: number }>();
  const ids = rows.results.map((row) => row.id);
  const from = ids.indexOf(itemId);
  if (from < 0) return false;
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length) return true;
  ids.splice(to, 0, ...ids.splice(from, 1));
  await db.batch([
    db
      .prepare(
        `UPDATE guidance_items
            SET sort_order = (SELECT j.key + 1 FROM json_each(?1) j WHERE j.value = guidance_items.id), updated_at = ?2
          WHERE ${owner.column} = ?3 AND id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify(ids), nowIso(), owner.id),
    auditStatement(db, actor, "guidance.item_move", ownerTable(owner), owner.id, detail(labels), PREVIOUS_CHANGED),
  ]);
  return true;
}

export async function deleteGuidanceItem(
  db: D1Database,
  owner: GuidanceOwner,
  itemId: number,
  actor: string,
  labels: GuidanceItemLabels,
): Promise<boolean> {
  const [deleted] = await db.batch([
    db.prepare(`DELETE FROM guidance_items WHERE id = ? AND ${owner.column} = ?`).bind(itemId, owner.id),
    auditStatement(db, actor, "guidance.item_delete", ownerTable(owner), owner.id, detail(labels), PREVIOUS_CHANGED),
  ]);
  return (deleted?.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------------------------------
// Toplu işlemler (gizli kategorilerin listesi)

/** Seçilen kayıtlar silinirken ve kapatılırken işlem kaydı: kayıt başına bir satır, silmeden önce aynı koşulla. */
function auditSelected(
  db: D1Database,
  actor: string,
  action: string,
  table: "guidance_topics" | "guidance_groups",
  type: string,
  ids: string,
  condition: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, entity, entity_id, detail)
       SELECT ?2, ?3, ?4, '${table}', CAST(id AS TEXT), json_object('label', name, 'type', ?5)
         FROM ${table} WHERE id IN (SELECT value FROM json_each(?1)) AND ${condition}`,
    )
    .bind(ids, nowIso(), actor, action, type);
}

const TOPIC_UNUSED = "NOT EXISTS (SELECT 1 FROM quiz_questions q WHERE q.guidance_topic_id = guidance_topics.id)";
const GROUP_EMPTY = "NOT EXISTS (SELECT 1 FROM guidance_topics t WHERE t.group_id = guidance_groups.id)";

export interface BulkDeleteOutcome {
  topics: number;
  groups: number;
  /** Soruda kullanıldığı için silinmeyen gizli kategoriler. */
  usedTopics: string[];
  /** Altında gizli kategori kaldığı için silinmeyen ana konular. */
  usedGroups: string[];
}

/**
 * Seçilen gizli kategorileri ve ana konuları önerileriyle birlikte siler. Soruda kullanılan kategori ve altında kategori
 * kalan ana konu silinmez, adlarıyla bildirilir.
 */
export async function deleteGuidanceSelection(
  db: D1Database,
  topicIds: readonly number[],
  groupIds: readonly number[],
  actor: string,
): Promise<BulkDeleteOutcome> {
  const topics = JSON.stringify(topicIds);
  const groups = JSON.stringify(groupIds);
  // Silinenler RETURNING ile sayılır: D1'in değişen satır sayısı, birlikte silinen önerileri de sayar.
  const results = await db.batch<{ name: string }>([
    auditSelected(db, actor, "resource.delete", "guidance_topics", "gizli-kategoriler", topics, TOPIC_UNUSED),
    db
      .prepare(
        `DELETE FROM guidance_topics WHERE id IN (SELECT value FROM json_each(?)) AND ${TOPIC_UNUSED} RETURNING name`,
      )
      .bind(topics),
    auditSelected(db, actor, "resource.delete", "guidance_groups", "rehberlik-ana-konular", groups, GROUP_EMPTY),
    db
      .prepare(
        `DELETE FROM guidance_groups WHERE id IN (SELECT value FROM json_each(?)) AND ${GROUP_EMPTY} RETURNING name`,
      )
      .bind(groups),
    // Seçilenlerden geride kalanlar.
    db
      .prepare("SELECT name FROM guidance_topics WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id")
      .bind(topics),
    db
      .prepare("SELECT name FROM guidance_groups WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id")
      .bind(groups),
  ]);
  return {
    topics: results[1]?.results.length ?? 0,
    groups: results[3]?.results.length ?? 0,
    usedTopics: (results[4]?.results ?? []).map((row) => row.name),
    usedGroups: (results[5]?.results ?? []).map((row) => row.name),
  };
}

/** Seçilen gizli kategorileri yeni sorularda seçilebilir yapar ya da listeden kaldırır; değişen kategori sayısı döner. */
export async function setGuidanceTopicsActive(
  db: D1Database,
  topicIds: readonly number[],
  active: boolean,
  actor: string,
): Promise<number> {
  const ids = JSON.stringify(topicIds);
  const value = active ? 1 : 0;
  const results = await db.batch([
    auditSelected(
      db,
      actor,
      active ? "guidance.topic_open" : "guidance.topic_close",
      "guidance_topics",
      "gizli-kategoriler",
      ids,
      `is_active <> ${value}`,
    ),
    db
      .prepare(
        `UPDATE guidance_topics SET is_active = ${value}, updated_at = ?2
          WHERE id IN (SELECT value FROM json_each(?1)) AND is_active <> ${value}`,
      )
      .bind(ids, nowIso()),
  ]);
  return results[1]?.meta.changes ?? 0;
}
