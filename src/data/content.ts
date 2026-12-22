// Panelde başka bir kayda bağlanabilen site içeriği (ders notu, video, Kendini Dene kategorisi, kitap): seçim listesi ve
// içeriğin sitede açık olup olmadığı. Rehberlik önerileri (src/data/guidance.ts) ve takvim kayıtları
// (src/data/calendar.ts) kullanır.

/** Bağlanabilen içerik türleri. */
export type ContentKind = "note" | "video" | "quiz" | "book";

export const CONTENT_KINDS: readonly ContentKind[] = ["quiz", "note", "video", "book"];

/** İçeriğe bağlanan kayıtların (rehberlik önerisi, takvim kaydı) sütunları. */
export const CONTENT_COLUMNS: Record<ContentKind, string> = {
  note: "note_id",
  video: "video_id",
  quiz: "quiz_id",
  book: "book_id",
};

/**
 * İçerik sitede açık mı: ziyaretçinin o sayfayı açabildiği koşullar (src/data/notes.ts, public.ts ve quiz.ts'teki
 * sorgularla aynı). Sorgularda tabloların takma adları bunlar olmalıdır: notes n, note_categories nc, videos v,
 * quiz_categories qc, books b.
 */
export const CONTENT_VISIBLE_SQL: Record<ContentKind, string> = {
  note: "n.status = 'published' AND nc.is_active = 1",
  video: "v.status = 'published'",
  quiz: `qc.is_active = 1
             AND EXISTS (SELECT 1 FROM quiz_questions qq WHERE qq.category_id = qc.id AND qq.status = 'published')`,
  book: "b.status = 'published'",
};

/** Seçim listesindeki bir içerik. */
export interface ContentTarget {
  kind: ContentKind;
  id: number;
  title: string;
  /** Listedeki başlığı: "Ders notları", "Videolar: 2026 serisi", "Deneme sınavları". */
  group: string;
  /** İçerik sitede açık mı (1/0). */
  visible: number;
}

/** Seçilebilecek bütün içerikler: ders notları, videolar (serilerine göre), alıştırma ve denemeler, kitaplar. */
export async function listContentTargets(db: D1Database): Promise<ContentTarget[]> {
  const results = await db.batch<ContentTarget>([
    db.prepare(
      `SELECT 'note' AS kind, n.id, n.title, 'Ders notları: ' || nc.name AS "group", ${CONTENT_VISIBLE_SQL.note} AS visible
         FROM notes n JOIN note_categories nc ON nc.id = n.category_id
        ORDER BY nc.sort_order, nc.id, n.sort_order, n.id`,
    ),
    db.prepare(
      `SELECT 'video' AS kind, v.id, v.title, CASE WHEN s.id IS NULL THEN 'Videolar' ELSE 'Videolar: ' || s.name END AS "group",
              ${CONTENT_VISIBLE_SQL.video} AS visible
         FROM videos v LEFT JOIN video_series s ON s.id = v.series_id
        ORDER BY s.id IS NULL, s.sort_order, s.id, v.series_position IS NULL, v.series_position, v.published_at, v.id`,
    ),
    db.prepare(
      `SELECT 'quiz' AS kind, qc.id, qc.name AS title,
              CASE qc.mode WHEN 'exam' THEN 'Deneme sınavları' ELSE 'Alıştırmalar' END AS "group",
              ${CONTENT_VISIBLE_SQL.quiz} AS visible
         FROM quiz_categories qc ORDER BY qc.mode = 'exam', qc.sort_order, qc.id`,
    ),
    db.prepare(
      `SELECT 'book' AS kind, b.id, b.title, 'Kitaplar' AS "group", ${CONTENT_VISIBLE_SQL.book} AS visible
         FROM books b ORDER BY b.sort_order, b.edition_year DESC, b.id`,
    ),
  ]);
  return results.flatMap((result) => result.results);
}
