// Kendini Dene'nin herkese açık sorguları. Yalnız görünür kategoriler ve yayındaki sorular döner. Doğru şık,
// kabul edilen cevaplar, açıklama ve sayılar sayfaya hiç gelmez: cevaptan sonra cevabın yanıtıyla gelir
// (src/services/quiz.ts).
import {
  filledOptions,
  OPTION_COLUMNS,
  QUIZ_PATH,
  type QuizKind,
  type QuizMode,
  type QuizReveal,
} from "../shared/quiz.ts";

export interface QuizCategorySummary {
  id: number;
  slug: string;
  name: string;
  description: string;
  mode: QuizMode;
  /** Deneme sınavının süresi (dakika); süre sınırı yoksa null. */
  time_limit_minutes: number | null;
  question_count: number;
}

export interface QuizCategory {
  id: number;
  slug: string;
  name: string;
  description: string;
  default_prompt: string;
  mode: QuizMode;
  reveal: QuizReveal;
  show_stats: number;
  /** Deneme sınavının süresi (dakika); süre sınırı yoksa null. */
  time_limit_minutes: number | null;
  /** Deneme sınavında her 4 yanlış 1 doğruyu götürür mü (1/0). */
  wrong_penalty: number;
  /** Deneme sınavında sonucun ve doğru cevapların açılacağı zaman (ISO); boşsa sonuç sınav bitince görünür. */
  results_at: string | null;
}

export interface QuizQuestion {
  id: number;
  kind: QuizKind;
  /** Sorunun kendi metni (Markdown); boşsa kategorinin varsayılan soru metni gösterilir. */
  prompt: string;
  image_key: string | null;
  image_width: number | null;
  image_height: number | null;
  image_alt: string;
  /** Dolu şıklar, A'dan başlayarak (şıklı soruda 2–5; yazarak cevapta boş). */
  options: string[];
}

/** Görünür bir kategoride yayında en az bir soru var mı: ana sayfa şeridi ve menü buna göre çizilir. */
export function quizReadyQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT EXISTS (
       SELECT 1 FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
        WHERE q.status = 'published' AND c.is_active = 1
     ) AS ready`,
  );
}

/** Görünür ve yayında sorusu olan kategoriler, paneldeki sırayla. */
export async function listQuizCategories(db: D1Database): Promise<QuizCategorySummary[]> {
  const result = await db
    .prepare(
      `SELECT c.id, c.slug, c.name, c.description, c.mode, c.time_limit_minutes, COUNT(q.id) AS question_count
         FROM quiz_categories c
         JOIN quiz_questions q ON q.category_id = c.id AND q.status = 'published'
        WHERE c.is_active = 1
        GROUP BY c.id
        ORDER BY c.sort_order, c.id`,
    )
    .all<QuizCategorySummary>();
  return result.results;
}

interface QuestionRow extends Omit<QuizQuestion, "options"> {
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string;
}

export function questionOptions(row: Record<(typeof OPTION_COLUMNS)[number], string>): string[] {
  return filledOptions(OPTION_COLUMNS.map((column) => row[column] ?? ""));
}

/** Görünür kategori ve yayındaki soruları (paneldeki sırayla); kategori yoksa ya da gizliyse null. */
export async function getQuizCategory(
  db: D1Database,
  slug: string,
): Promise<{ category: QuizCategory; questions: QuizQuestion[] } | null> {
  const [categoryRows, questionRows] = await db.batch<unknown>([
    db
      .prepare(
        `SELECT id, slug, name, description, default_prompt, mode, reveal, show_stats, time_limit_minutes, wrong_penalty,
                results_at
           FROM quiz_categories WHERE slug = ? AND is_active = 1`,
      )
      .bind(slug),
    db
      .prepare(
        `SELECT q.id, q.kind, q.prompt, q.image_key, q.image_width, q.image_height, q.image_alt,
                q.option_a, q.option_b, q.option_c, q.option_d, q.option_e
           FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
          WHERE c.slug = ? AND c.is_active = 1 AND q.status = 'published'
          ORDER BY q.sort_order, q.id`,
      )
      .bind(slug),
  ]);
  const category = (categoryRows?.results ?? [])[0] as QuizCategory | undefined;
  if (!category) return null;
  const questions = ((questionRows?.results ?? []) as QuestionRow[]).map((row) => ({
    id: row.id,
    kind: row.kind,
    prompt: row.prompt,
    image_key: row.image_key,
    image_width: row.image_width,
    image_height: row.image_height,
    image_alt: row.image_alt,
    options: row.kind === "choice" ? questionOptions(row) : [],
  }));
  return { category, questions };
}

/** Site haritasındaki Kendini Dene sayfaları: soru varsa giriş sayfası ve sorusu olan görünür kategoriler. */
export function quizSitemapQuery(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT '${QUIZ_PATH}' AS path, NULL AS lastmod
      WHERE EXISTS (SELECT 1 FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
                     WHERE q.status = 'published' AND c.is_active = 1)
     UNION ALL
     SELECT '${QUIZ_PATH}/' || c.slug AS path, MAX(c.updated_at, MAX(q.updated_at)) AS lastmod
       FROM quiz_categories c JOIN quiz_questions q ON q.category_id = c.id AND q.status = 'published'
      WHERE c.is_active = 1
      GROUP BY c.id`,
  );
}
