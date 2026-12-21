// Rehberliğin sorguları: gizli kategoriler, ana konular ve öneriler. Analiz için yalnız öğrencinin sınavında geçen
// kategoriler okunur; önerilerden yalnız sitede açık olanlar (yayındaki not, video, kitap, alıştırma) döner.
//
// Gizli kategori soru sayfasına hiç yazılmaz: buradaki veriler yalnız sınav bittikten sonra, analizin yanıtında çıkar.
import type { GuidanceKind } from "../shared/guidance.ts";
import type { QuizMode } from "../shared/quiz.ts";

/** Bir öneri, gösterdiği içeriğin bugünkü başlığı ve adresiyle. */
export interface GuidanceItemRow {
  id: number;
  topic_id: number | null;
  group_id: number | null;
  kind: GuidanceKind;
  /** Gösterdiği içeriğin kimliği; bağlantı türünde önerinin kendi kimliği. */
  target_id: number;
  title: string;
  /** İçeriğin kısa adı (adresi bundan kurulur); bağlantı türünde boş. */
  slug: string;
  /** Bağlantı türünün adresi. */
  url: string;
  /** Hocanın öneriye yazdığı kısa not. */
  note: string;
  sort_order: number;
  duration_seconds: number | null;
  /** Alıştırma ya da deneme önerisinde kategorinin türü. */
  quiz_mode: QuizMode | null;
  /** İçerik sitede açık mı (1/0): yayından kalkan içerik öğrenciye önerilmez, panelde işaretlenir. */
  visible: number;
}

/**
 * Önerilerin gösterdiği içerik. Panel ve analiz aynı sorguyu kullanır; "visible" ziyaretçinin o sayfayı açıp
 * açamayacağını söyler (sitedeki sorgularla aynı koşullar: src/data/notes.ts, public.ts, quiz.ts).
 */
export const GUIDANCE_ITEM_SQL = `
  SELECT i.id, i.topic_id, i.group_id, i.kind, COALESCE(i.note_id, i.video_id, i.quiz_id, i.book_id, i.id) AS target_id,
         COALESCE(n.title, v.title, qc.name, b.title, i.title) AS title,
         COALESCE(n.slug, v.slug, qc.slug, b.slug, '') AS slug,
         i.url, i.note, i.sort_order, v.duration_seconds, qc.mode AS quiz_mode,
         CASE i.kind
           WHEN 'note' THEN n.status = 'published' AND nc.is_active = 1
           WHEN 'video' THEN v.status = 'published'
           WHEN 'book' THEN b.status = 'published'
           WHEN 'quiz' THEN qc.is_active = 1
             AND EXISTS (SELECT 1 FROM quiz_questions qq WHERE qq.category_id = qc.id AND qq.status = 'published')
           ELSE 1
         END AS visible
    FROM guidance_items i
    LEFT JOIN notes n ON n.id = i.note_id
    LEFT JOIN note_categories nc ON nc.id = n.category_id
    LEFT JOIN videos v ON v.id = i.video_id
    LEFT JOIN quiz_categories qc ON qc.id = i.quiz_id
    LEFT JOIN books b ON b.id = i.book_id`;

/** Bir gizli kategori, ana konusuyla. */
export interface GuidanceTopicRow {
  id: number;
  name: string;
  advice_md: string;
  sort_order: number;
  group_id: number;
  group_name: string;
  group_advice_md: string;
  group_sort: number;
}

export interface GuidanceData {
  /** "guidance" ayarının kaydı; henüz kaydedilmediyse boş (src/lib/settings.ts, settingsFromRows). */
  settingsRows: { key: string; value: string }[];
  topics: GuidanceTopicRow[];
  /** Bu kategorilerin ve ana konularının sitede açık önerileri, paneldeki sırayla. */
  items: GuidanceItemRow[];
}

/** Verilen gizli kategoriler (kimlikler), ana konuları ve önerileri; ayarla birlikte tek veritabanı turunda. */
export async function loadGuidance(db: D1Database, topicIds: readonly number[]): Promise<GuidanceData> {
  const ids = JSON.stringify(topicIds);
  const [settingsRows, topicRows, itemRows] = await db.batch<unknown>([
    db.prepare("SELECT key, value FROM settings WHERE key = 'guidance'"),
    db
      .prepare(
        `SELECT t.id, t.name, t.advice_md, t.sort_order, g.id AS group_id, g.name AS group_name,
                g.advice_md AS group_advice_md, g.sort_order AS group_sort
           FROM guidance_topics t JOIN guidance_groups g ON g.id = t.group_id
          WHERE t.id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(ids),
    db
      .prepare(
        `SELECT * FROM (${GUIDANCE_ITEM_SQL}
           WHERE i.topic_id IN (SELECT value FROM json_each(?1))
              OR i.group_id IN (SELECT group_id FROM guidance_topics WHERE id IN (SELECT value FROM json_each(?1))))
         WHERE visible = 1
         ORDER BY sort_order, id`,
      )
      .bind(ids),
  ]);
  return {
    settingsRows: (settingsRows?.results ?? []) as { key: string; value: string }[],
    topics: (topicRows?.results ?? []) as GuidanceTopicRow[],
    items: (itemRows?.results ?? []) as GuidanceItemRow[],
  };
}

/** Kısa adları verilen denemelerden bugün sitede olanlar: toplam analizde denemenin adı ve bağlantısı. */
export async function listExamNames(
  db: D1Database,
  slugs: readonly string[],
): Promise<{ slug: string; name: string }[]> {
  if (slugs.length === 0) return [];
  const result = await db
    .prepare(
      `SELECT c.slug, c.name FROM quiz_categories c
        WHERE c.slug IN (SELECT value FROM json_each(?1)) AND c.is_active = 1
          AND EXISTS (SELECT 1 FROM quiz_questions q WHERE q.category_id = c.id AND q.status = 'published')`,
    )
    .bind(JSON.stringify(slugs))
    .all<{ slug: string; name: string }>();
  return result.results;
}
