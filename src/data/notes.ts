// Ders notlarının herkese açık sorguları. Yalnız sitede görünen kategoriler ve yayındaki notlar döner; taslaklar ve
// gizli kategorideki notlar sayfada, İçindekiler'de ve site haritasında yoktur.
import { NOTES_PATH } from "../shared/notes.ts";

export interface NoteLink {
  slug: string;
  title: string;
  summary: string;
}

/** İçindekiler'deki bir kategori: adı, açıklaması ve yayındaki notları (paneldeki sırayla). */
export interface NoteContentsCategory {
  slug: string;
  name: string;
  description: string;
  notes: NoteLink[];
}

export interface NoteDetail {
  id: number;
  slug: string;
  title: string;
  summary: string;
  /** Temizlenmiş metin (src/shared/notes.ts); görsellerin adresi sayfada eklenir. */
  body_html: string;
  updated_at: string;
  category_slug: string;
  category_name: string;
}

/** Görünür bir kategoride yayında en az bir not var mı: menü ve ana sayfa şeridi buna göre çizilir. */
export function notesReadyQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT EXISTS (
       SELECT 1 FROM notes n JOIN note_categories c ON c.id = n.category_id
        WHERE n.status = 'published' AND c.is_active = 1
     ) AS ready`,
  );
}

interface ContentsRow {
  category_slug: string;
  category_name: string;
  category_description: string;
  slug: string;
  title: string;
  summary: string;
}

function contentsQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT c.slug AS category_slug, c.name AS category_name, c.description AS category_description,
            n.slug, n.title, n.summary
       FROM note_categories c JOIN notes n ON n.category_id = c.id AND n.status = 'published'
      WHERE c.is_active = 1
      ORDER BY c.sort_order, c.id, n.sort_order, n.id`,
  );
}

function groupContents(rows: readonly ContentsRow[]): NoteContentsCategory[] {
  const categories: NoteContentsCategory[] = [];
  for (const row of rows) {
    let category = categories[categories.length - 1];
    if (category?.slug !== row.category_slug) {
      category = { slug: row.category_slug, name: row.category_name, description: row.category_description, notes: [] };
      categories.push(category);
    }
    category.notes.push({ slug: row.slug, title: row.title, summary: row.summary });
  }
  return categories;
}

/** İçindekiler: yayında notu olan görünür kategoriler ve notları. */
export async function listNoteContents(db: D1Database): Promise<NoteContentsCategory[]> {
  const result = await contentsQuery(db).all<ContentsRow>();
  return groupContents(result.results);
}

export interface NoteWithNeighbours {
  note: NoteDetail;
  contents: NoteContentsCategory[];
  /** İçindekiler sırasında önceki ve sonraki not (kategori sınırını aşar). */
  previous: NoteLink | null;
  next: NoteLink | null;
}

/** Yayındaki bir not, İçindekiler ve sıradaki komşuları; not yoksa, taslaksa ya da kategorisi gizliyse null. */
export async function getNote(db: D1Database, slug: string): Promise<NoteWithNeighbours | null> {
  const [contentsRows, noteRows] = await db.batch<unknown>([
    contentsQuery(db),
    db
      .prepare(
        `SELECT n.id, n.slug, n.title, n.summary, n.body_html, MAX(n.updated_at, c.updated_at) AS updated_at,
                c.slug AS category_slug, c.name AS category_name
           FROM notes n JOIN note_categories c ON c.id = n.category_id
          WHERE n.slug = ? AND n.status = 'published' AND c.is_active = 1`,
      )
      .bind(slug),
  ]);
  const note = (noteRows?.results ?? [])[0] as NoteDetail | undefined;
  if (!note) return null;
  const contents = groupContents((contentsRows?.results ?? []) as ContentsRow[]);
  const order = contents.flatMap((category) => category.notes);
  const index = order.findIndex((item) => item.slug === note.slug);
  return {
    note,
    contents,
    previous: index > 0 ? (order[index - 1] ?? null) : null,
    next: index >= 0 ? (order[index + 1] ?? null) : null,
  };
}

/** Site haritasındaki ders notu sayfaları: not varsa İçindekiler ve yayındaki her not. */
export function notesSitemapQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT '${NOTES_PATH}' AS path, MAX(MAX(n.updated_at), MAX(c.updated_at)) AS lastmod
       FROM notes n JOIN note_categories c ON c.id = n.category_id
      WHERE n.status = 'published' AND c.is_active = 1
     HAVING COUNT(*) > 0
     UNION ALL
     SELECT '${NOTES_PATH}/' || n.slug AS path, MAX(n.updated_at, c.updated_at) AS lastmod
       FROM notes n JOIN note_categories c ON c.id = n.category_id
      WHERE n.status = 'published' AND c.is_active = 1`,
  );
}
