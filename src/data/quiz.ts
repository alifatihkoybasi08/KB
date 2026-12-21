// Kendini Dene'nin herkese açık sorguları. Yalnız görünür kategoriler ve yayındaki sorular döner. Doğru şık,
// kabul edilen cevaplar, açıklama, sayılar ve sorunun gizli kategorisi sayfaya hiç gelmez: cevaptan sonra cevabın
// yanıtıyla gelir (src/services/quiz.ts).
import {
  filledOptions,
  OPTION_COLUMNS,
  passageGroups,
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
  /** Deneme sınavının sonunda rehberlik analizi çıkar mı (1/0; modülün açık olup olmadığı ayarlardadır). */
  guided: number;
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
  /** Deneme sınavının sonunda rehberlik analizi çıkar mı (1/0; modülün açık olup olmadığı ayarlardadır). */
  guided: number;
}

/** Birkaç sorunun bağlı olduğu ortak metin. */
export interface QuizPassage {
  id: number;
  body_md: string;
  image_key: string | null;
  image_width: number | null;
  image_height: number | null;
  image_alt: string;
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
  /** Sorunun bağlı olduğu ortak metin; yoksa null. */
  passage: QuizPassage | null;
}

/**
 * Deneme sınavının sonunda analiz çıkar mı: sınavda analiz açık, sonuç gösteriliyor ve yayındaki en az bir sorunun
 * gizli kategorisi var. (Gizli kategorinin kendisi sayfaya yazılmaz.)
 */
const GUIDED_SQL = `(c.mode = 'exam' AND c.show_guidance = 1 AND c.reveal <> 'none' AND EXISTS (
    SELECT 1 FROM quiz_questions gq
     WHERE gq.category_id = c.id AND gq.status = 'published' AND gq.guidance_topic_id IS NOT NULL)) AS guided`;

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
      `SELECT c.id, c.slug, c.name, c.description, c.mode, c.time_limit_minutes, COUNT(q.id) AS question_count,
              ${GUIDED_SQL}
         FROM quiz_categories c
         JOIN quiz_questions q ON q.category_id = c.id AND q.status = 'published'
        WHERE c.is_active = 1
        GROUP BY c.id
        ORDER BY c.sort_order, c.id`,
    )
    .all<QuizCategorySummary>();
  return result.results;
}

interface QuestionRow extends Omit<QuizQuestion, "options" | "passage"> {
  passage_id: number | null;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string;
}

export function questionOptions(row: Record<(typeof OPTION_COLUMNS)[number], string>): string[] {
  return filledOptions(OPTION_COLUMNS.map((column) => row[column] ?? ""));
}

/**
 * Görünür kategori ve yayındaki soruları; kategori yoksa ya da gizliyse null. Sorular paneldeki sıradadır, aynı ortak
 * metne bağlı olanlar art arda gelir (passageGroups).
 */
export async function getQuizCategory(
  db: D1Database,
  slug: string,
): Promise<{ category: QuizCategory; questions: QuizQuestion[] } | null> {
  const [categoryRows, questionRows, passageRows] = await db.batch<unknown>([
    db
      .prepare(
        `SELECT c.id, c.slug, c.name, c.description, c.default_prompt, c.mode, c.reveal, c.show_stats,
                c.time_limit_minutes, c.wrong_penalty, c.results_at, ${GUIDED_SQL}
           FROM quiz_categories c WHERE c.slug = ? AND c.is_active = 1`,
      )
      .bind(slug),
    db
      .prepare(
        `SELECT q.id, q.kind, q.prompt, q.image_key, q.image_width, q.image_height, q.image_alt, q.passage_id,
                q.option_a, q.option_b, q.option_c, q.option_d, q.option_e
           FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
          WHERE c.slug = ? AND c.is_active = 1 AND q.status = 'published'
          ORDER BY q.sort_order, q.id`,
      )
      .bind(slug),
    db
      .prepare(
        `SELECT p.id, p.body_md, p.image_key, p.image_width, p.image_height, p.image_alt
           FROM quiz_passages p JOIN quiz_categories c ON c.id = p.category_id
          WHERE c.slug = ? AND c.is_active = 1`,
      )
      .bind(slug),
  ]);
  const category = (categoryRows?.results ?? [])[0] as QuizCategory | undefined;
  if (!category) return null;
  const passages = new Map(((passageRows?.results ?? []) as QuizPassage[]).map((passage) => [passage.id, passage]));
  const rows = passageGroups((questionRows?.results ?? []) as QuestionRow[], (row) => row.passage_id).flat();
  const questions = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    prompt: row.prompt,
    image_key: row.image_key,
    image_width: row.image_width,
    image_height: row.image_height,
    image_alt: row.image_alt,
    options: row.kind === "choice" ? questionOptions(row) : [],
    passage: row.passage_id === null ? null : (passages.get(row.passage_id) ?? null),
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
