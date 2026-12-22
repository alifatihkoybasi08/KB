// Takvim kaydının panelde kaydedilirken uygulanan kuralları (src/admin/resources.ts, "takvim"):
//
//   * Başlık boş bırakıldıysa seçilen içeriğin adı yazılır; içerik de seçilmediyse kayıt reddedilir.
//   * Kayıt ya sitedeki bir içeriğe ya da elle yazılan bir adrese bağlanır; ikisi birden olmaz (veritabanı da reddeder,
//     migrations/0016_takvim.sql).
import { CONTENT_COLUMNS, CONTENT_KINDS, type ContentKind } from "../data/content.ts";
import { CALENDAR_LIMITS } from "../shared/calendar.ts";
import { excerpt } from "../shared/text.ts";

type Columns = Record<string, string | number | null>;

const CONTENT_TITLE_SQL: Record<ContentKind, string> = {
  quiz: "SELECT name AS title FROM quiz_categories WHERE id = ?",
  note: "SELECT title FROM notes WHERE id = ?",
  video: "SELECT title FROM videos WHERE id = ?",
  book: "SELECT title FROM books WHERE id = ?",
};

function contentOf(columns: Columns): { kind: ContentKind; id: number } | null {
  for (const kind of CONTENT_KINDS) {
    const id = columns[CONTENT_COLUMNS[kind]];
    if (typeof id === "number") return { kind, id };
  }
  return null;
}

/** Boş başlığa seçilen içeriğin adını yazar. */
export async function fillCalendarTitle(db: D1Database, columns: Columns): Promise<void> {
  const content = contentOf(columns);
  if (columns.title || !content) return;
  const row = await db.prepare(CONTENT_TITLE_SQL[content.kind]).bind(content.id).first<{ title: string }>();
  // excerpt uzun adı "…" ile bitirir: son karaktere yer kalsın.
  if (row) columns.title = excerpt(row.title, CALENDAR_LIMITS.titleMax - 1);
}

export function checkCalendarEntry(columns: Columns): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!columns.title) errors.title = "Başlık yazın ya da aşağıdan bir içerik seçin.";
  if (columns.link_url && contentOf(columns)) {
    errors.link_url = "İçerik seçiliyken bağlantı yazılmaz: ikisinden birini boş bırakın.";
  }
  return errors;
}
