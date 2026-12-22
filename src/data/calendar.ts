// Takvimin sorguları: kayıtlar, planlanan canlı yayınlar ve kayıt türleri. Satırlar src/services/calendar.ts dosyasında
// ziyaretçinin ve hocanın gördüğü kayıtlara çevrilir.
//
// Gün ve saat Türkiye saatine göredir (calendar_entries.day ve start_time); canlı yayının başlangıcı ISO zamandır.
import { CALENDAR_PATH } from "../shared/calendar.ts";
import { LIVE_MAX_MS, type LiveStatus } from "../shared/live.ts";
import type { QuizMode } from "../shared/quiz.ts";
import { CONTENT_COLUMNS, CONTENT_VISIBLE_SQL, type ContentKind } from "./content.ts";

export interface CalendarEntryRow {
  id: number;
  day: string;
  /** Saat ("20:00"); yazılmadıysa boş. */
  start_time: string;
  title: string;
  description: string;
  status: "published" | "draft";
  type_name: string;
  tone: string;
  /** Türün karşıladığı içerik ("live": canlı yayın türü); hocanın eklediği türde boş. */
  type_kind: string;
  type_sort: number;
  /** Kaydın bağlandığı içerik; bağlantı yoksa ya da elle yazılmış adresse null. */
  content_kind: ContentKind | null;
  content_id: number | null;
  content_title: string | null;
  content_slug: string | null;
  /** İçerik sitede açık mı (1/0); içerik yoksa null. */
  content_visible: number | null;
  /** İçerik Kendini Dene kategorisiyse türü (alıştırma ya da deneme sınavı). */
  quiz_mode: QuizMode | null;
  link_url: string;
}

export interface CalendarStreamRow {
  id: number;
  title: string;
  status: LiveStatus;
  starts_at: string;
}

/** Canlı yayınların takvime yazıldığı tür. */
export interface CalendarLiveType {
  name: string;
  tone: string;
  sort_order: number;
}

const ENTRY_SQL = `
  SELECT e.id, e.day, e.start_time, e.title, e.description, e.status,
         t.name AS type_name, t.tone, t.content_kind AS type_kind, t.sort_order AS type_sort,
         CASE WHEN e.quiz_id IS NOT NULL THEN 'quiz' WHEN e.note_id IS NOT NULL THEN 'note'
              WHEN e.video_id IS NOT NULL THEN 'video' WHEN e.book_id IS NOT NULL THEN 'book' END AS content_kind,
         COALESCE(e.quiz_id, e.note_id, e.video_id, e.book_id) AS content_id,
         COALESCE(qc.name, n.title, v.title, b.title) AS content_title,
         COALESCE(qc.slug, n.slug, v.slug, b.slug) AS content_slug,
         CASE WHEN e.quiz_id IS NOT NULL THEN ${CONTENT_VISIBLE_SQL.quiz}
              WHEN e.note_id IS NOT NULL THEN ${CONTENT_VISIBLE_SQL.note}
              WHEN e.video_id IS NOT NULL THEN ${CONTENT_VISIBLE_SQL.video}
              WHEN e.book_id IS NOT NULL THEN ${CONTENT_VISIBLE_SQL.book} END AS content_visible,
         qc.mode AS quiz_mode, e.link_url
    FROM calendar_entries e
    JOIN calendar_types t ON t.id = e.type_id
    LEFT JOIN quiz_categories qc ON qc.id = e.quiz_id
    LEFT JOIN notes n ON n.id = e.note_id
    LEFT JOIN note_categories nc ON nc.id = n.category_id
    LEFT JOIN videos v ON v.id = e.video_id
    LEFT JOIN books b ON b.id = e.book_id`;

const ENTRY_ORDER = "ORDER BY e.day, e.start_time, t.sort_order, e.id";

/** İki gün arasındaki (ikisi de dahil) kayıtlar; drafts: panelde taslaklar da gelir. */
export function entriesQuery(
  db: D1Database,
  range: { from: string; to: string },
  options: { drafts?: boolean; limit: number },
): D1PreparedStatement {
  return db
    .prepare(
      `${ENTRY_SQL} WHERE e.day BETWEEN ?1 AND ?2${options.drafts ? "" : " AND e.status = 'published'"}
       ${ENTRY_ORDER} LIMIT ?3`,
    )
    .bind(range.from, range.to, options.limit);
}

/** Bir içeriğe bağlı kayıtlar (taslaklar da), gün sırasıyla: içeriğin paneldeki kaydında görünür. */
export function contentEntriesQuery(db: D1Database, kind: ContentKind, id: number): D1PreparedStatement {
  return db.prepare(`${ENTRY_SQL} WHERE e.${CONTENT_COLUMNS[kind]} = ?1 ${ENTRY_ORDER} LIMIT 50`).bind(id);
}

/** İçerikten eklenen kaydın türü (ör. ders notundan "Ders notu"); hoca o türü sildiyse boş. */
export function contentTypeQuery(db: D1Database, kind: ContentKind): D1PreparedStatement {
  return db.prepare("SELECT id FROM calendar_types WHERE content_kind = ?1").bind(kind);
}

/** Takvime kendiliğinden yazılan canlı yayınlar: "Takvimde göster" işaretli olanlar, iki an arasında (ikisi de dahil). */
export function streamsQuery(
  db: D1Database,
  range: { fromIso: string; toIso: string },
  limit: number,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT id, title, status, starts_at FROM live_streams
        WHERE show_on_calendar = 1 AND starts_at BETWEEN ?1 AND ?2 ORDER BY starts_at, id LIMIT ?3`,
    )
    .bind(range.fromIso, range.toIso, limit);
}

export function liveTypeQuery(db: D1Database): D1PreparedStatement {
  return db.prepare("SELECT name, tone, sort_order FROM calendar_types WHERE content_kind = 'live'");
}

/**
 * Takvimde bugün ya da sonrası için bir şey var mı: ana sayfadaki bölüm, alt bilgideki bağlantı ve site haritası buna
 * göre çizilir. Bitmiş ya da başlangıcından 12 saat geçmiş yayın sayılmaz (sitede de görünmez).
 */
const READY_SQL = `(
  EXISTS (SELECT 1 FROM calendar_entries WHERE status = 'published' AND day >= ?1)
  OR EXISTS (SELECT 1 FROM live_streams WHERE show_on_calendar = 1 AND status <> 'ended' AND starts_at > ?2))`;

const readyParams = (today: string, nowMs: number) => [today, new Date(nowMs - LIVE_MAX_MS).toISOString()];

export function calendarReadyQuery(db: D1Database, today: string, nowMs: number): D1PreparedStatement {
  return db.prepare(`SELECT ${READY_SQL} AS ready`).bind(...readyParams(today, nowMs));
}

/** Site haritasındaki satır: gösterilecek kayıt varken takvimin kendisi, son değişikliğin tarihiyle. */
export function calendarSitemapQuery(db: D1Database, today: string, nowMs: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT '${CALENDAR_PATH}' AS path,
              (SELECT MAX(updated_at) FROM calendar_entries WHERE status = 'published') AS lastmod
        WHERE ${READY_SQL}`,
    )
    .bind(...readyParams(today, nowMs));
}

/**
 * Takvimdeki en eski gün ya da (daha eskisi yoksa) bugün: "önceki ay" bağlantısı bu günün ayında biter. Yayının anı
 * Türkiye saatine (UTC+3) çevrilir.
 */
export function firstDayQuery(db: D1Database, today: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT MIN(day) AS day FROM (
         SELECT ?1 AS day
         UNION ALL SELECT MIN(day) FROM calendar_entries WHERE status = 'published'
         UNION ALL SELECT date(MIN(starts_at), '+3 hours') FROM live_streams WHERE show_on_calendar = 1
       )`,
    )
    .bind(today);
}

/**
 * Kayıtların bulunduğu ay sayfaları: bir içerik açılınca, kapanınca ya da silinince takvimdeki bağlantısı
 * da değişir, sayfalar önbellekten silinir. Geçmiş aylardan yalnız bir önceki alınır.
 */
export async function calendarMonthPages(db: D1Database, today: string, limit: number): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT DISTINCT substr(day, 1, 7) AS month FROM calendar_entries
        WHERE status = 'published' AND day >= date(?1, 'start of month', '-1 month') ORDER BY month LIMIT ?2`,
    )
    .bind(today, limit)
    .all<{ month: string }>();
  return [CALENDAR_PATH, ...rows.results.map((row) => `${CALENDAR_PATH}/${row.month}`)];
}
