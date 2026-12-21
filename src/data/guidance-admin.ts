// Rehberliğin panel sorguları: gizli kategorilerin listesi, önerilerin düzenlenmesi, genel bakış ve bir denemenin
// (ya da ortak metnin, gizli kategorinin) soruları. Öğrencinin analizi src/data/guidance.ts dosyasındadır.
import type { GuidanceKind } from "../shared/guidance.ts";
import { OPTION_COLUMNS, passageGroups, type QuizCountsRow } from "../shared/quiz.ts";
import { GUIDANCE_ITEM_SQL, type GuidanceItemRow } from "./guidance.ts";

/** Önerinin bağlı olduğu yer: gizli kategori ya da ana konu. */
export interface GuidanceOwner {
  column: "topic_id" | "group_id";
  id: number;
}

// ---------------------------------------------------------------------------------------------------
// Gizli kategorilerin listesi

export interface TopicListRow {
  id: number;
  group_id: number;
  name: string;
  is_active: number;
  /** Bu kategorideki soru sayısı (taslaklar ve alıştırmalar dahil). */
  questions: number;
  /** Kategorinin kendi önerileri. */
  items: number;
}

export interface GroupListRow {
  id: number;
  name: string;
  /** Ana konunun kendi önerileri. */
  items: number;
  topics: TopicListRow[];
}

/** Ana konular ve altlarındaki gizli kategoriler, paneldeki sırayla. */
export async function listGuidanceTree(db: D1Database): Promise<GroupListRow[]> {
  const [groups, topics] = await db.batch<unknown>([
    db.prepare(
      `SELECT g.id, g.name, (SELECT COUNT(*) FROM guidance_items i WHERE i.group_id = g.id) AS items
         FROM guidance_groups g ORDER BY g.sort_order, g.id`,
    ),
    db.prepare(
      `SELECT t.id, t.group_id, t.name, t.is_active,
              (SELECT COUNT(*) FROM quiz_questions q WHERE q.guidance_topic_id = t.id) AS questions,
              (SELECT COUNT(*) FROM guidance_items i WHERE i.topic_id = t.id) AS items
         FROM guidance_topics t ORDER BY t.sort_order, t.id`,
    ),
  ]);
  const topicRows = (topics?.results ?? []) as TopicListRow[];
  return ((groups?.results ?? []) as Omit<GroupListRow, "topics">[]).map((group) => ({
    ...group,
    topics: topicRows.filter((topic) => topic.group_id === group.id),
  }));
}

// ---------------------------------------------------------------------------------------------------
// Öneriler

/** Bir gizli kategorinin ya da ana konunun önerileri; sitede açık olmayanlar da (visible = 0). */
export async function listOwnerItems(db: D1Database, owner: GuidanceOwner): Promise<GuidanceItemRow[]> {
  const result = await db
    .prepare(`${GUIDANCE_ITEM_SQL} WHERE i.${owner.column} = ? ORDER BY i.sort_order, i.id`)
    .bind(owner.id)
    .all<GuidanceItemRow>();
  return result.results;
}

/** Önerilebilen içerik türleri (bağlantı dışında) ve öneri tablosundaki sütunları. */
export type GuidanceContentKind = Exclude<GuidanceKind, "link">;
export const GUIDANCE_TARGET_COLUMNS: Record<GuidanceContentKind, string> = {
  note: "note_id",
  video: "video_id",
  quiz: "quiz_id",
  book: "book_id",
};

/** Bir içeriğin önerildiği yer: gizli kategori ya da (topic_id yoksa) ana konu. */
export interface ContentPlaceRow {
  item_id: number;
  topic_id: number | null;
  group_id: number;
  topic_name: string | null;
  group_name: string;
}

/** İçeriğin (ders notu, video, alıştırma, kitap) önerildiği gizli kategoriler ve ana konular, listenin sırasıyla. */
export async function listContentPlaces(
  db: D1Database,
  kind: GuidanceContentKind,
  id: number,
): Promise<ContentPlaceRow[]> {
  const result = await db
    .prepare(
      `SELECT i.id AS item_id, i.topic_id, g.id AS group_id, t.name AS topic_name, g.name AS group_name
         FROM guidance_items i
         LEFT JOIN guidance_topics t ON t.id = i.topic_id
         JOIN guidance_groups g ON g.id = COALESCE(i.group_id, t.group_id)
        WHERE i.${GUIDANCE_TARGET_COLUMNS[kind]} = ?
        ORDER BY g.sort_order, g.id, i.topic_id IS NOT NULL, t.sort_order, t.id`,
    )
    .bind(id)
    .all<ContentPlaceRow>();
  return result.results;
}

/** Öneri olarak seçilebilecek bir içerik. */
export interface GuidanceTarget {
  kind: GuidanceContentKind;
  id: number;
  title: string;
  /** Listedeki başlığı: "Ders notları", "Videolar: 2026 serisi", "Deneme sınavları". */
  group: string;
  /** İçerik sitede açık mı (1/0). */
  visible: number;
}

/** Öneri eklerken seçilebilecek bütün içerikler: ders notları, videolar (serilerine göre), alıştırma ve denemeler, kitaplar. */
export async function listGuidanceTargets(db: D1Database): Promise<GuidanceTarget[]> {
  const results = await db.batch<GuidanceTarget>([
    db.prepare(
      `SELECT 'note' AS kind, n.id, n.title, 'Ders notları: ' || c.name AS "group",
              n.status = 'published' AND c.is_active = 1 AS visible
         FROM notes n JOIN note_categories c ON c.id = n.category_id
        ORDER BY c.sort_order, c.id, n.sort_order, n.id`,
    ),
    db.prepare(
      `SELECT 'video' AS kind, v.id, v.title, CASE WHEN s.id IS NULL THEN 'Videolar' ELSE 'Videolar: ' || s.name END AS "group",
              v.status = 'published' AS visible
         FROM videos v LEFT JOIN video_series s ON s.id = v.series_id
        ORDER BY s.id IS NULL, s.sort_order, s.id, v.series_position IS NULL, v.series_position, v.published_at, v.id`,
    ),
    db.prepare(
      `SELECT 'quiz' AS kind, c.id, c.name AS title,
              CASE c.mode WHEN 'exam' THEN 'Deneme sınavları' ELSE 'Alıştırmalar' END AS "group",
              c.is_active = 1
                AND EXISTS (SELECT 1 FROM quiz_questions q WHERE q.category_id = c.id AND q.status = 'published') AS visible
         FROM quiz_categories c ORDER BY c.mode = 'exam', c.sort_order, c.id`,
    ),
    db.prepare(
      `SELECT 'book' AS kind, b.id, b.title, 'Kitaplar' AS "group", b.status = 'published' AS visible
         FROM books b ORDER BY b.sort_order, b.edition_year DESC, b.id`,
    ),
  ]);
  return results.flatMap((result) => result.results);
}

// ---------------------------------------------------------------------------------------------------
// Bir denemenin, ortak metnin ya da gizli kategorinin soruları

export interface PanelQuestionRow extends QuizCountsRow {
  id: number;
  prompt: string;
  image_alt: string;
  status: string;
  category_id: number;
  category_name: string;
  category_mode: string;
  passage_id: number | null;
  passage_title: string | null;
  guidance_topic_id: number | null;
  topic_name: string | null;
  group_name: string | null;
  /** Açıklaması yazılmış mı (1/0). */
  explained: number;
}

/** Sorular, ziyaretçinin gördüğü sırayla: aynı ortak metnin soruları art arda (passageGroups). Taslaklar da döner. */
export async function listPanelQuestions(
  db: D1Database,
  column: "category_id" | "passage_id" | "guidance_topic_id",
  id: number,
): Promise<PanelQuestionRow[]> {
  const result = await db
    .prepare(
      `SELECT q.id, q.kind, q.prompt, q.image_alt, ${OPTION_COLUMNS.map((name) => `q.${name}`).join(", ")}, q.correct,
              q.accepted, q.status, q.answer_count, q.correct_count, q.count_a, q.count_b, q.count_c, q.count_d,
              q.count_e, q.category_id, c.name AS category_name, c.mode AS category_mode, q.passage_id,
              p.title AS passage_title, q.guidance_topic_id, t.name AS topic_name, g.name AS group_name,
              trim(q.explanation_md) <> '' AS explained
         FROM quiz_questions q
         JOIN quiz_categories c ON c.id = q.category_id
         LEFT JOIN quiz_passages p ON p.id = q.passage_id
         LEFT JOIN guidance_topics t ON t.id = q.guidance_topic_id
         LEFT JOIN guidance_groups g ON g.id = t.group_id
        WHERE q.${column} = ?
        ORDER BY c.sort_order, c.id, q.sort_order, q.id`,
    )
    .bind(id)
    .all<PanelQuestionRow>();
  return passageGroups(result.results, (row) => row.passage_id).flat();
}

// ---------------------------------------------------------------------------------------------------
// Genel bakış

/** Yayındaki bir deneme sorusu: cevap sayıları, gizli kategorisi ve denemesi. */
export interface OverviewQuestionRow extends QuizCountsRow {
  category_id: number;
  topic_id: number | null;
  explained: number;
}

export interface OverviewExamRow {
  id: number;
  name: string;
  is_active: number;
  /** Sonunda analiz çıkar mı: denemede açık ve sonuç gösteriliyor (1/0). */
  guided: number;
}

export interface OverviewTopicRow {
  id: number;
  name: string;
  group_id: number;
  group_name: string;
  items: number;
  group_items: number;
}

export interface GuidanceOverviewData {
  exams: OverviewExamRow[];
  questions: OverviewQuestionRow[];
  topics: OverviewTopicRow[];
  /** Sitede açık olmayan içeriği gösteren öneriler: öğrenciye gösterilmez. */
  hiddenItems: (GuidanceItemRow & { owner_name: string })[];
  totals: { groups: number; topics: number; items: number };
}

/** Genel bakışın bütün verisi tek veritabanı turunda. Yalnız yayındaki deneme sorularına bakılır. */
export async function loadGuidanceOverview(db: D1Database): Promise<GuidanceOverviewData> {
  // Şıkların metni yerine dolu olup olmadığı okunur: cevap sayıları için yeter.
  const filled = OPTION_COLUMNS.map((name) => `CASE WHEN trim(q.${name}) <> '' THEN '1' ELSE '' END AS ${name}`);
  const [exams, questions, topics, hidden, totals] = await db.batch<unknown>([
    db.prepare(
      `SELECT c.id, c.name, c.is_active, c.show_guidance = 1 AND c.reveal <> 'none' AS guided
         FROM quiz_categories c
        WHERE c.mode = 'exam'
          AND EXISTS (SELECT 1 FROM quiz_questions q WHERE q.category_id = c.id AND q.status = 'published')
        ORDER BY c.sort_order, c.id`,
    ),
    db.prepare(
      `SELECT q.category_id, q.guidance_topic_id AS topic_id, trim(q.explanation_md) <> '' AS explained, q.kind,
              q.correct, q.accepted, q.answer_count, q.correct_count, q.count_a, q.count_b, q.count_c, q.count_d,
              q.count_e, ${filled.join(", ")}
         FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
        WHERE q.status = 'published' AND c.mode = 'exam'`,
    ),
    db.prepare(
      `SELECT t.id, t.name, t.group_id, g.name AS group_name,
              (SELECT COUNT(*) FROM guidance_items i WHERE i.topic_id = t.id) AS items,
              (SELECT COUNT(*) FROM guidance_items i WHERE i.group_id = t.group_id) AS group_items
         FROM guidance_topics t JOIN guidance_groups g ON g.id = t.group_id
        WHERE EXISTS (SELECT 1 FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
                       WHERE q.guidance_topic_id = t.id AND q.status = 'published' AND c.mode = 'exam')
        ORDER BY g.sort_order, g.id, t.sort_order, t.id`,
    ),
    db.prepare(
      `SELECT x.*, COALESCE(t.name, g.name) AS owner_name FROM (${GUIDANCE_ITEM_SQL}) x
         LEFT JOIN guidance_topics t ON t.id = x.topic_id
         LEFT JOIN guidance_groups g ON g.id = x.group_id
        WHERE x.visible = 0 ORDER BY x.id LIMIT 50`,
    ),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM guidance_groups) AS groups, (SELECT COUNT(*) FROM guidance_topics) AS topics,
              (SELECT COUNT(*) FROM guidance_items) AS items`,
    ),
  ]);
  return {
    exams: (exams?.results ?? []) as OverviewExamRow[],
    questions: (questions?.results ?? []) as OverviewQuestionRow[],
    topics: (topics?.results ?? []) as OverviewTopicRow[],
    hiddenItems: (hidden?.results ?? []) as GuidanceOverviewData["hiddenItems"],
    totals: (totals?.results?.[0] ?? { groups: 0, topics: 0, items: 0 }) as GuidanceOverviewData["totals"],
  };
}
