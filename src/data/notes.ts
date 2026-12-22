// Ders notlarının herkese açık sorguları. Yalnız sitede görünen kategoriler ve yayındaki notlar döner; taslaklar ve
// gizli kategorideki notlar sayfada, İçindekiler'de, kitapta ve site haritasında yoktur.
import { NOTES_PATH } from "../shared/notes.ts";

export interface NoteLink {
  slug: string;
  title: string;
  summary: string;
}

/** İçindekiler'deki bir kategori: adı, açıklaması ve yayındaki notları (paneldeki sırayla). */
export interface NoteContentsCategory<Note extends NoteLink = NoteLink> {
  slug: string;
  name: string;
  description: string;
  notes: Note[];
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

function contentsQuery(db: D1Database, extraColumns = ""): D1PreparedStatement {
  return db.prepare(
    `SELECT c.slug AS category_slug, c.name AS category_name, c.description AS category_description,
            n.slug, n.title, n.summary${extraColumns}
       FROM note_categories c JOIN notes n ON n.category_id = c.id AND n.status = 'published'
      WHERE c.is_active = 1
      ORDER BY c.sort_order, c.id, n.sort_order, n.id`,
  );
}

const linkOf = (row: ContentsRow): NoteLink => ({ slug: row.slug, title: row.title, summary: row.summary });

function groupContents<Row extends ContentsRow, Note extends NoteLink>(
  rows: readonly Row[],
  noteOf: (row: Row) => Note,
): NoteContentsCategory<Note>[] {
  const categories: NoteContentsCategory<Note>[] = [];
  for (const row of rows) {
    let category = categories[categories.length - 1];
    if (category?.slug !== row.category_slug) {
      category = { slug: row.category_slug, name: row.category_name, description: row.category_description, notes: [] };
      categories.push(category);
    }
    category.notes.push(noteOf(row));
  }
  return categories;
}

/**
 * Kitabın sürümü: yayındaki notların sayısı ile notların ve kategorilerinin son değişikliği. Notlardan biri eklenince,
 * değişince, silinince ya da gizlenince değişir. Aynı sürüm hep aynı metindir: eklemek ve değiştirmek son tarihi
 * büyütür, çıkarmak sayıyı azaltır. Not yokken sayı 0'dır.
 */
export interface NotesVersion {
  count: number;
  updated_at: string | null;
}

function versionQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT COUNT(*) AS count, MAX(MAX(n.updated_at, c.updated_at)) AS updated_at
       FROM notes n JOIN note_categories c ON c.id = n.category_id
      WHERE n.status = 'published' AND c.is_active = 1`,
  );
}

const EMPTY_VERSION: NotesVersion = { count: 0, updated_at: null };

export async function getNotesVersion(db: D1Database): Promise<NotesVersion> {
  return (await versionQuery(db).first<NotesVersion>()) ?? EMPTY_VERSION;
}

const versionOf = (result: D1Result<unknown> | undefined) =>
  ((result?.results ?? [])[0] as NotesVersion | undefined) ?? EMPTY_VERSION;

export interface NoteContents {
  contents: NoteContentsCategory[];
  version: NotesVersion;
}

/** İçindekiler: yayında notu olan görünür kategoriler ve notları. */
export async function listNoteContents(db: D1Database): Promise<NoteContents> {
  const [contentsRows, versionRows] = await db.batch<unknown>([contentsQuery(db), versionQuery(db)]);
  return {
    contents: groupContents((contentsRows?.results ?? []) as ContentsRow[], linkOf),
    version: versionOf(versionRows),
  };
}

/** Yayındaki bir not ve kitabın sürümü; not yoksa, taslaksa ya da kategorisi gizliyse null. */
export async function getNote(
  db: D1Database,
  slug: string,
): Promise<{ note: NoteDetail; version: NotesVersion } | null> {
  const [noteRows, versionRows] = await db.batch<unknown>([
    db
      .prepare(
        `SELECT n.id, n.slug, n.title, n.summary, n.body_html, MAX(n.updated_at, c.updated_at) AS updated_at,
                c.slug AS category_slug, c.name AS category_name
           FROM notes n JOIN note_categories c ON c.id = n.category_id
          WHERE n.slug = ? AND n.status = 'published' AND c.is_active = 1`,
      )
      .bind(slug),
    versionQuery(db),
  ]);
  const note = (noteRows?.results ?? [])[0] as NoteDetail | undefined;
  return note ? { note, version: versionOf(versionRows) } : null;
}

/** Kitaptaki not: İçindekiler'deki bilgileri ve metni. */
export interface BookNote extends NoteLink {
  body_html: string;
}

/** Kitabın tamamı: İçindekiler sırasıyla kategoriler, notları ve metinleri. */
export async function listBook(db: D1Database): Promise<NoteContentsCategory<BookNote>[]> {
  const result = await contentsQuery(db, ", n.body_html").all<ContentsRow & { body_html: string }>();
  return groupContents(result.results, (row) => ({ ...linkOf(row), body_html: row.body_html }));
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
