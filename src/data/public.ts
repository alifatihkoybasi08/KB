// Herkese açık sayfaların veritabanı sorguları. Yalnız yayında olan kayıtlar döner.
import { likePattern } from "../lib/db.ts";
import { calendarSitemapQuery } from "./calendar.ts";
import { notesSitemapQuery } from "./notes.ts";
import { quizSitemapQuery } from "./quiz.ts";

export interface Announcement {
  id: number;
  message: string;
  link_url: string;
  link_label: string;
}

export interface SocialLink {
  id: number;
  platform: string;
  label: string;
  url: string;
}

export interface Exam {
  id: number;
  slug: string;
  name: string;
}

export interface Topic {
  id: number;
  slug: string;
  name: string;
}

/** Süzgeçteki sınav ya da konu: açıklaması, süzgeç seçilince sayfanın girişinde genel yazının yerine görünür. */
export type Described<T extends Exam | Topic> = T & { description: string };

export interface BookSummary {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  cover_key: string | null;
  cover_width: number | null;
  cover_height: number | null;
  edition_year: number | null;
  is_featured: number;
  publisher_name: string | null;
  /** Satın alma bağlantıları, panelde verilen sırayla. */
  buy_links: BookLink[];
  exam_names: string | null;
}

export interface BookDetail extends BookSummary {
  co_authors: string;
  isbn: string;
  page_count: string;
  format: string;
  description_md: string;
  publisher_url: string | null;
  updated_at: string;
}

export interface BookLink {
  label: string;
  url: string;
}

export interface Series {
  id: number;
  slug: string;
  name: string;
  description_md: string;
  youtube_playlist_id: string | null;
}

export interface VideoSummary {
  id: number;
  slug: string;
  title: string;
  youtube_id: string;
  duration_seconds: number | null;
  published_at: string | null;
  thumbnail_key: string | null;
  series_id: number | null;
  series_position: number | null;
  series_name?: string | null;
}

export interface VideoDetail extends VideoSummary {
  description_md: string;
  youtube_title: string;
  series_slug: string | null;
  series_name: string | null;
  updated_at: string;
}

/**
 * Cevabın türü (soru kartında yazar): video (hocanın yüklediği video ya da YouTube videosu), ses (ses kaydı) ya da
 * yalnız metin ve fotoğraf.
 */
export type AnswerKind = "video" | "audio" | "text";

export interface QuestionSummary {
  id: number;
  slug: string;
  public_body: string;
  answer_md: string;
  nickname: string;
  show_nickname: number;
  /** Sorunun sorulduğu an (öğrencinin gönderdiği). Sitede gösterilmesi ayara bağlıdır (Ayarlar → Soru alma). */
  created_at: string;
  published_at: string | null;
  answer_kind: AnswerKind;
  exam_name: string | null;
  exam_slug: string | null;
  topic_name: string | null;
  topic_slug: string | null;
  image_count: number;
  like_count: number;
  dislike_count: number;
}

export interface QuestionDetail extends QuestionSummary {
  book_page: string;
  book_slug: string | null;
  book_title: string | null;
  answer_video_start: number | null;
  answer_youtube_id: string | null;
  answer_video_slug: string | null;
  answer_video_title: string | null;
  answer_video_thumb: string | null;
  /** Hocanın yüklediği cevap videosu (answer_videos, hazır olan). */
  upload_video_id: number | null;
  upload_video_width: number | null;
  upload_video_height: number | null;
  upload_video_poster: number | null;
  /** Hocanın yüklediği ses kaydı (answer_audios, hazır olan). */
  upload_audio_id: number | null;
  answered_at: string | null;
  updated_at: string;
}

export interface PublicImage {
  id: number;
  kind: "question" | "answer";
  media_key: string;
  width: number;
  height: number;
}

const BOOK_SUMMARY_COLUMNS = `
  b.id, b.slug, b.title, b.subtitle, b.cover_key, b.cover_width, b.cover_height, b.edition_year, b.is_featured,
  p.name AS publisher_name,
  (SELECT json_group_array(json_object('label', label, 'url', url)) FROM (
     SELECT l.label, l.url FROM book_links l WHERE l.book_id = b.id ORDER BY l.sort_order, l.id)) AS buy_links_json,
  (SELECT group_concat(name, ' · ') FROM (
     SELECT e.name FROM book_exams be JOIN exams e ON e.id = be.exam_id
      WHERE be.book_id = b.id AND e.is_active = 1 ORDER BY e.sort_order, e.id)) AS exam_names`;

/** Veritabanından gelen satır: satın alma bağlantıları tek bir JSON dizisi olarak gelir. */
type BookRow<T extends BookSummary> = Omit<T, "buy_links"> & { buy_links_json: string | null };

/** Bağlantı listesini çözer; beklenmedik bir değer sayfayı bozmaz, yalnız o bağlantı gösterilmez. */
export function parseBuyLinks(json: string | null): BookLink[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is BookLink =>
          typeof item === "object" &&
          item !== null &&
          typeof item.label === "string" &&
          typeof item.url === "string" &&
          item.url !== "",
      )
      .map((item) => ({ label: item.label, url: item.url }));
  } catch {
    return [];
  }
}

function withBuyLinks<T extends BookSummary>(row: BookRow<T>): T {
  const { buy_links_json, ...rest } = row;
  return { ...rest, buy_links: parseBuyLinks(buy_links_json) } as unknown as T;
}

export function announcementQuery(db: D1Database, nowIso: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT id, message, link_url, link_label FROM announcements
        WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
        ORDER BY sort_order, id DESC LIMIT 1`,
    )
    .bind(nowIso, nowIso);
}

export function socialLinksQuery(db: D1Database): D1PreparedStatement {
  return db.prepare("SELECT id, platform, label, url FROM social_links WHERE is_active = 1 ORDER BY sort_order, id");
}

export function settingsQuery(db: D1Database): D1PreparedStatement {
  return db.prepare("SELECT key, value FROM settings");
}

export async function listExams(db: D1Database): Promise<Described<Exam>[]> {
  const result = await db
    .prepare("SELECT id, slug, name, description FROM exams WHERE is_active = 1 ORDER BY sort_order, id")
    .all<Described<Exam>>();
  return result.results;
}

export async function listTopics(db: D1Database): Promise<Described<Topic>[]> {
  const result = await db
    .prepare("SELECT id, slug, name, description FROM topics WHERE is_active = 1 ORDER BY sort_order, id")
    .all<Described<Topic>>();
  return result.results;
}

export async function listBooks(
  db: D1Database,
  options: { examSlug?: string | undefined; featuredOnly?: boolean; limit?: number } = {},
): Promise<BookSummary[]> {
  const where = ["b.status = 'published'"];
  const params: unknown[] = [];
  if (options.examSlug) {
    where.push(
      "EXISTS (SELECT 1 FROM book_exams be JOIN exams e ON e.id = be.exam_id WHERE be.book_id = b.id AND e.slug = ?)",
    );
    params.push(options.examSlug);
  }
  if (options.featuredOnly) where.push("b.is_featured = 1");
  params.push(options.limit ?? 100);
  const result = await db
    .prepare(
      `SELECT ${BOOK_SUMMARY_COLUMNS} FROM books b LEFT JOIN publishers p ON p.id = b.publisher_id
        WHERE ${where.join(" AND ")} ORDER BY b.sort_order, b.edition_year DESC, b.id LIMIT ?`,
    )
    .bind(...params)
    .all<BookRow<BookSummary>>();
  return result.results.map(withBuyLinks);
}

export async function getBook(db: D1Database, slug: string): Promise<{ book: BookDetail; exams: Exam[] } | null> {
  const row = await db
    .prepare(
      `SELECT ${BOOK_SUMMARY_COLUMNS}, b.co_authors, b.isbn, b.page_count, b.format, b.description_md, b.updated_at,
              p.website_url AS publisher_url
         FROM books b LEFT JOIN publishers p ON p.id = b.publisher_id
        WHERE b.slug = ? AND b.status = 'published'`,
    )
    .bind(slug)
    .first<BookRow<BookDetail>>();
  if (!row) return null;
  const book = withBuyLinks(row);
  const exams = await db
    .prepare(
      `SELECT e.id, e.slug, e.name FROM book_exams be JOIN exams e ON e.id = be.exam_id
        WHERE be.book_id = ? AND e.is_active = 1 ORDER BY e.sort_order, e.id`,
    )
    .bind(book.id)
    .all<Exam>();
  return { book, exams: exams.results };
}

export async function listSeries(db: D1Database): Promise<Series[]> {
  const result = await db
    .prepare(
      "SELECT id, slug, name, description_md, youtube_playlist_id FROM video_series WHERE is_active = 1 ORDER BY sort_order, id",
    )
    .all<Series>();
  return result.results;
}

const VIDEO_SUMMARY_COLUMNS =
  "v.id, v.slug, v.title, v.youtube_id, v.duration_seconds, v.published_at, v.thumbnail_key, v.series_id, v.series_position";

export async function listVideos(
  db: D1Database,
  options: { topicSlug?: string | undefined; examSlug?: string | undefined } = {},
): Promise<VideoSummary[]> {
  const where = ["v.status = 'published'"];
  const params: unknown[] = [];
  if (options.topicSlug) {
    where.push(
      "EXISTS (SELECT 1 FROM video_topics vt JOIN topics t ON t.id = vt.topic_id WHERE vt.video_id = v.id AND t.slug = ?)",
    );
    params.push(options.topicSlug);
  }
  if (options.examSlug) {
    where.push(
      "EXISTS (SELECT 1 FROM video_exams ve JOIN exams e ON e.id = ve.exam_id WHERE ve.video_id = v.id AND e.slug = ?)",
    );
    params.push(options.examSlug);
  }
  const result = await db
    .prepare(
      `SELECT ${VIDEO_SUMMARY_COLUMNS} FROM videos v WHERE ${where.join(" AND ")}
        ORDER BY v.series_id IS NULL, v.series_id, v.series_position, v.published_at, v.id`,
    )
    .bind(...params)
    .all<VideoSummary>();
  return result.results;
}

export async function listLatestVideos(db: D1Database, limit: number): Promise<VideoSummary[]> {
  const result = await db
    .prepare(
      `SELECT ${VIDEO_SUMMARY_COLUMNS}, s.name AS series_name FROM videos v
         LEFT JOIN video_series s ON s.id = v.series_id
        WHERE v.status = 'published'
        ORDER BY v.is_featured DESC, v.published_at DESC, v.id DESC LIMIT ?`,
    )
    .bind(limit)
    .all<VideoSummary>();
  return result.results;
}

export async function getVideo(
  db: D1Database,
  slug: string,
): Promise<{ video: VideoDetail; playlist: VideoSummary[]; topics: Topic[]; exams: Exam[] } | null> {
  const video = await db
    .prepare(
      `SELECT ${VIDEO_SUMMARY_COLUMNS}, v.description_md, v.youtube_title, v.updated_at,
              s.slug AS series_slug, s.name AS series_name
         FROM videos v LEFT JOIN video_series s ON s.id = v.series_id
        WHERE v.slug = ? AND v.status = 'published'`,
    )
    .bind(slug)
    .first<VideoDetail>();
  if (!video) return null;
  const [playlist, topics, exams] = await db.batch<VideoSummary | Topic | Exam>([
    db
      .prepare(
        `SELECT ${VIDEO_SUMMARY_COLUMNS} FROM videos v
          WHERE v.series_id IS ? AND v.status = 'published' AND (v.series_id IS NOT NULL OR v.id = ?)
          ORDER BY v.series_position, v.published_at, v.id`,
      )
      .bind(video.series_id, video.id),
    db
      .prepare(
        `SELECT t.id, t.slug, t.name FROM video_topics vt JOIN topics t ON t.id = vt.topic_id
          WHERE vt.video_id = ? AND t.is_active = 1 ORDER BY t.sort_order`,
      )
      .bind(video.id),
    db
      .prepare(
        `SELECT e.id, e.slug, e.name FROM video_exams ve JOIN exams e ON e.id = ve.exam_id
          WHERE ve.video_id = ? AND e.is_active = 1 ORDER BY e.sort_order`,
      )
      .bind(video.id),
  ]);
  return {
    video,
    playlist: (playlist?.results ?? []) as VideoSummary[],
    topics: (topics?.results ?? []) as Topic[],
    exams: (exams?.results ?? []) as Exam[],
  };
}

const QUESTION_SUMMARY_COLUMNS = `
  q.id, q.slug, q.public_body, q.answer_md, q.nickname, q.show_nickname, q.created_at, q.published_at, q.like_count,
  q.dislike_count, e.name AS exam_name, e.slug AS exam_slug, t.name AS topic_name, t.slug AS topic_slug,
  (SELECT COUNT(*) FROM question_images qi WHERE qi.question_id = q.id AND qi.is_public = 1) AS image_count,
  CASE
    WHEN q.answer_video_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM answer_videos xv
                  WHERE xv.question_id = q.id AND xv.comment_id IS NULL AND xv.status = 'ready') THEN 'video'
    WHEN EXISTS (SELECT 1 FROM answer_audios xa
                  WHERE xa.question_id = q.id AND xa.comment_id IS NULL AND xa.status = 'ready') THEN 'audio'
    ELSE 'text'
  END AS answer_kind`;

export async function listPublishedQuestions(
  db: D1Database,
  options: {
    examSlug?: string | undefined;
    topicSlug?: string | undefined;
    search?: string | undefined;
    bookId?: number;
    excludeId?: number;
    limit: number;
    offset?: number;
  },
): Promise<{ items: QuestionSummary[]; total: number }> {
  const where = ["q.status = 'published'"];
  const params: unknown[] = [];
  if (options.examSlug) {
    where.push("e.slug = ?");
    params.push(options.examSlug);
  }
  if (options.topicSlug) {
    where.push("t.slug = ?");
    params.push(options.topicSlug);
  }
  // Aranan her sözcük (en çok 6) metinde geçmeli; sözcüklerin sırası ve yan yana olması gerekmez.
  for (const term of (options.search ?? "").split(" ").filter(Boolean).slice(0, 6)) {
    where.push("q.search_text LIKE ? ESCAPE '\\'");
    params.push(likePattern(term));
  }
  if (options.bookId !== undefined) {
    where.push("q.book_id = ?");
    params.push(options.bookId);
  }
  if (options.excludeId !== undefined) {
    where.push("q.id <> ?");
    params.push(options.excludeId);
  }
  const from = `FROM questions q LEFT JOIN exams e ON e.id = q.exam_id LEFT JOIN topics t ON t.id = q.topic_id
                WHERE ${where.join(" AND ")}`;
  const [items, count] = await db.batch<QuestionSummary | { total: number }>([
    db
      .prepare(`SELECT ${QUESTION_SUMMARY_COLUMNS} ${from} ORDER BY q.published_at DESC, q.id DESC LIMIT ? OFFSET ?`)
      .bind(...params, options.limit, options.offset ?? 0),
    db.prepare(`SELECT COUNT(*) AS total ${from}`).bind(...params),
  ]);
  return {
    items: (items?.results ?? []) as QuestionSummary[],
    total: ((count?.results ?? [])[0] as { total: number } | undefined)?.total ?? 0,
  };
}

export async function getPublishedQuestion(
  db: D1Database,
  id: number,
): Promise<{ question: QuestionDetail; images: PublicImage[] } | null> {
  const question = await db
    .prepare(
      `SELECT ${QUESTION_SUMMARY_COLUMNS}, q.book_page, q.answer_video_start, q.answered_at, q.updated_at,
              b.slug AS book_slug, b.title AS book_title,
              v.youtube_id AS answer_youtube_id, v.slug AS answer_video_slug, v.title AS answer_video_title,
              v.thumbnail_key AS answer_video_thumb,
              av.id AS upload_video_id, av.width AS upload_video_width, av.height AS upload_video_height,
              av.poster_key IS NOT NULL AS upload_video_poster, aa.id AS upload_audio_id
         FROM questions q
         LEFT JOIN exams e ON e.id = q.exam_id
         LEFT JOIN topics t ON t.id = q.topic_id
         LEFT JOIN books b ON b.id = q.book_id AND b.status = 'published'
         LEFT JOIN videos v ON v.id = q.answer_video_id
         LEFT JOIN answer_videos av ON av.question_id = q.id AND av.comment_id IS NULL AND av.status = 'ready'
         LEFT JOIN answer_audios aa ON aa.question_id = q.id AND aa.comment_id IS NULL AND aa.status = 'ready'
        WHERE q.id = ? AND q.status = 'published'`,
    )
    .bind(id)
    .first<QuestionDetail>();
  if (!question) return null;
  const images = await db
    .prepare(
      `SELECT id, kind, media_key, width, height FROM question_images
        WHERE question_id = ? AND is_public = 1 AND media_key IS NOT NULL ORDER BY kind DESC, sort_order, id`,
    )
    .bind(id)
    .all<PublicImage>();
  return { question, images: images.results };
}

/** Site haritasının kayıtlara bağlı adresleri. notes: ders notları dizinlensin mi (Sayfa metinleri → Ders notları). */
export async function sitemapEntries(
  db: D1Database,
  options: { notes: boolean; today: string; nowMs: number },
): Promise<{ path: string; lastmod: string | null }[]> {
  const [books, videos, questions, quiz, notes, calendar] = await db.batch<{ path: string; lastmod: string | null }>([
    db.prepare("SELECT '/yayinlar/' || slug AS path, updated_at AS lastmod FROM books WHERE status = 'published'"),
    db.prepare("SELECT '/videolar/' || slug AS path, updated_at AS lastmod FROM videos WHERE status = 'published'"),
    db.prepare(
      "SELECT '/sorular/' || id || '-' || slug AS path, updated_at AS lastmod FROM questions WHERE status = 'published'",
    ),
    // Kendini Dene: soru varsa giriş sayfası ve sorusu olan görünür kategoriler.
    quizSitemapQuery(db),
    // Ders notları: not varsa İçindekiler ve yayındaki her not.
    notesSitemapQuery(db),
    // Takvim: bugün ya da sonrası için kayıt varken (öteki aylar takvimin içinden bulunur).
    calendarSitemapQuery(db, options.today, options.nowMs),
  ]);
  return [
    ...(books?.results ?? []),
    ...(videos?.results ?? []),
    ...(questions?.results ?? []),
    ...(quiz?.results ?? []),
    ...(options.notes ? (notes?.results ?? []) : []),
    ...(calendar?.results ?? []),
  ];
}
