// Kendini Dene: ziyaretçinin cevabı. Üyelik yoktur; ziyaretçi, tarayıcısına yazılan rastgele cihaz çerezinin
// özetiyle (HMAC) tanınır.
//
//   * Cevap her zaman değerlendirilir; kategorinin ayarına göre doğru cevap, açıklama ve sayılar döner. Doğru şık ve
//     açıklama cevaptan önce hiçbir yerde (sayfada, bağlantıda) yoktur.
//   * İstatistiğe bir cihazın bir soruya verdiği ilk cevap sayılır. Cevap kaydı ve sorunun sayıları tek toplu işlemde
//     (transaction) yazılır; sayılar yalnız kayıt gerçekten eklendiyse artar. Aynı anda gelen iki istek sayıları
//     bozamaz.
//   * Aynı ağdan (IP) bir günde çok cevap gelirse cevap yine değerlendirilir, yalnız istatistiğe sayılmaz. Ağın günlük
//     sayısı ayrı bir sayaçta tutulur (quiz_ip_counts): denetim cevap başına iki satır okur, aynı IP'yi paylaşan çok
//     kullanıcıda (okul ağı, mobil operatör) da maliyet büyümez.
//   * Bütün siteden bir günde sayılan cevapların da sınırı vardır (quiz_day_counts): Kendini Dene veritabanının günlük
//     yazma hakkını tüketip sitenin geri kalanını (sorular, iletişim, panel) durduramaz. Sınırdan sonra da cevap
//     değerlendirilir, yalnız sayılmaz.
//   * Yazarak verilen cevabın metni saklanmaz, yalnız doğru mu yanlış mı olduğu. Cevap kayıtları 30 gün sonra, ağ
//     sayaçları ertesi gün silinir (KVKK; bakım görevi); sorunun sayıları korunur.
//   * Kayıt yazılamazsa (ör. veritabanının günlük yazma sınırı dolduysa) cevap yine değerlendirilir, sayılmaz.
import { questionOptions } from "../data/quiz.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nowIso } from "../lib/db.ts";
import { renderMarkdown } from "../lib/markdown.ts";
import {
  COUNT_COLUMNS,
  isAcceptedAnswer,
  isQuizLetter,
  parseAccepted,
  QUIZ_LETTERS,
  QUIZ_LIMITS,
  type QuizKind,
  type QuizLetter,
  type QuizResult,
  type QuizReveal,
  type QuizStats,
} from "../shared/quiz.ts";

export interface QuizAnswerInput {
  /** Kategorinin kısa adı: soru bu kategoride değilse cevap kabul edilmez. */
  slug: string;
  questionId: number;
  deviceHash: string;
  ipHash: string | null;
  /** Şıklı soruda seçilen şık ("A".."E"). */
  choice: string | null;
  /** Yazarak cevaplanan soruda ziyaretçinin yazdığı. */
  text: string | null;
  nowMs?: number;
}

export type QuizAnswerOutcome =
  | { kind: "ok"; result: QuizResult }
  | { kind: "missing" }
  | { kind: "invalid"; message: string };

interface Counts {
  answer_count: number;
  correct_count: number;
  count_a: number;
  count_b: number;
  count_c: number;
  count_d: number;
  count_e: number;
}

interface StateRow extends Counts {
  id: number;
  kind: QuizKind;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string;
  correct: QuizLetter | null;
  accepted: string;
  case_sensitive: number;
  explanation_md: string;
  reveal: QuizReveal;
  show_stats: number;
  answered: number;
  ip_day: number;
  ip_question: number;
  site_day: number;
}

const COUNT_SQL = `answer_count, correct_count, ${COUNT_COLUMNS.join(", ")}`;

function statsFrom(kind: QuizKind, optionCount: number, counts: Counts, hasAccepted: boolean): QuizStats {
  if (kind === "choice") {
    const perOption = COUNT_COLUMNS.slice(0, optionCount).map((column) => counts[column]);
    // Toplam, gösterilen şıkların toplamıdır: şıklar sonradan değişse de yüzdeler ve toplam birbirini tutar.
    return { counts: perOption, total: perOption.reduce((sum, count) => sum + count, 0), correct: null };
  }
  return { counts: [], total: counts.answer_count, correct: hasAccepted ? counts.correct_count : null };
}

/** Ağ sayaçlarının günü (UTC, "2026-12-10"). */
export function quizDay(nowMs: number): string {
  return nowIso(nowMs).slice(0, 10);
}

export async function answerQuiz(db: D1Database, input: QuizAnswerInput): Promise<QuizAnswerOutcome> {
  const nowMs = input.nowMs ?? Date.now();
  const day = quizDay(nowMs);
  // Sayaçlar birincil anahtardan okunur (question_id 0: ağın bütün sorulardaki toplamı).
  const state = await db
    .prepare(
      `SELECT q.id, q.kind, q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct, q.accepted,
              q.case_sensitive, q.explanation_md, q.answer_count, q.correct_count,
              q.count_a, q.count_b, q.count_c, q.count_d, q.count_e, c.reveal, c.show_stats,
              EXISTS (SELECT 1 FROM quiz_answers WHERE question_id = q.id AND device_hash = ?2) AS answered,
              COALESCE((SELECT answers FROM quiz_ip_counts WHERE ip_hash = ?3 AND day = ?4 AND question_id = 0), 0) AS ip_day,
              COALESCE((SELECT answers FROM quiz_ip_counts WHERE ip_hash = ?3 AND day = ?4 AND question_id = q.id), 0) AS ip_question,
              COALESCE((SELECT answers FROM quiz_day_counts WHERE day = ?4), 0) AS site_day
         FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
        WHERE q.id = ?1 AND c.slug = ?5 AND q.status = 'published' AND c.is_active = 1`,
    )
    .bind(input.questionId, input.deviceHash, input.ipHash, day, input.slug)
    .first<StateRow>();
  if (!state) return { kind: "missing" };

  const options = questionOptions(state);
  const accepted = parseAccepted(state.accepted);
  let choice: QuizLetter | null = null;
  let correct: boolean | null;
  if (state.kind === "choice") {
    if (!isQuizLetter(input.choice) || QUIZ_LETTERS.indexOf(input.choice) >= options.length) {
      return { kind: "invalid", message: "Bir şık seç." };
    }
    choice = input.choice;
    correct = state.correct ? choice === state.correct : null;
  } else {
    const text = (input.text ?? "").trim();
    if (!text) return { kind: "invalid", message: "Cevabını yaz." };
    if (text.length > QUIZ_LIMITS.textAnswerMax) {
      return { kind: "invalid", message: `Cevap en çok ${QUIZ_LIMITS.textAnswerMax} karakter olabilir.` };
    }
    correct = accepted.length > 0 ? isAcceptedAnswer(text, accepted, state.case_sensitive === 1) : null;
  }

  let counts: Counts = state;
  let counted = false;
  let repeat = state.answered === 1;
  const limited =
    state.site_day >= QUIZ_LIMITS.perSitePerDay ||
    (input.ipHash !== null &&
      (state.ip_question >= QUIZ_LIMITS.perIpPerQuestionPerDay || state.ip_day >= QUIZ_LIMITS.perIpPerDay));
  if (state.answered === 0 && !limited) {
    const statements: D1PreparedStatement[] = [
      // Soru bu arada yayından kalktıysa kayıt yazılmaz; aynı cihazın aynı anda gelen ikinci cevabı da yazılmaz.
      db
        .prepare(
          `INSERT INTO quiz_answers (question_id, device_hash, choice, is_correct, created_at)
           SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM quiz_questions WHERE id = ?1 AND status = 'published')
           ON CONFLICT DO NOTHING`,
        )
        .bind(state.id, input.deviceHash, choice, correct === null ? null : correct ? 1 : 0, nowIso(nowMs)),
      // changes(): az önceki INSERT'in eklediği satır sayısı; kayıt eklenmediyse sayılar değişmez.
      db
        .prepare(
          `UPDATE quiz_questions
              SET answer_count = answer_count + 1, correct_count = correct_count + ?2,
                  ${COUNT_COLUMNS.map((column, index) => `${column} = ${column} + ?${index + 3}`).join(", ")}
            WHERE id = ?1 AND changes() > 0`,
        )
        .bind(state.id, correct === true ? 1 : 0, ...QUIZ_LETTERS.map((letter) => (letter === choice ? 1 : 0))),
      // Sitenin günlük sayacı; changes(): az önceki UPDATE sayıları artırdıysa.
      db
        .prepare(
          `INSERT INTO quiz_day_counts (day, answers) SELECT ?1, 1 WHERE changes() > 0
           ON CONFLICT (day) DO UPDATE SET answers = answers + 1`,
        )
        .bind(day),
    ];
    if (input.ipHash !== null) {
      // Ağın günlük sayaçları (toplam ve bu soru); changes(): az önceki sayaç yazıldıysa.
      statements.push(
        db
          .prepare(
            `INSERT INTO quiz_ip_counts (ip_hash, day, question_id, answers)
             SELECT ?1, ?2, value, 1 FROM (SELECT 0 AS value UNION ALL SELECT ?3) WHERE changes() > 0
             ON CONFLICT (ip_hash, day, question_id) DO UPDATE SET answers = answers + 1`,
          )
          .bind(input.ipHash, day, state.id),
      );
    }
    statements.push(db.prepare(`SELECT ${COUNT_SQL} FROM quiz_questions WHERE id = ?1`).bind(state.id));
    try {
      const results = await db.batch<Counts>(statements);
      counted = (results[0]?.meta.changes ?? 0) > 0;
      counts = results.at(-1)?.results[0] ?? counts;
      // Kayıt yazılmadıysa aynı cihazın aynı anda gelen başka bir cevabı önce yazılmıştır (ya da soru bu arada
      // yayından kalktı): istatistikte o cevap durur.
      repeat = !counted;
    } catch (error) {
      // Toplu işlem tek bir işlemdir: hiçbir şey yazılmadı. Ziyaretçi sonucunu yine görür; sayılar okunduğu gibidir.
      console.error(JSON.stringify({ msg: "quiz_answer_write_failed", question: state.id, error: String(error) }));
    }
  }

  const showAnswer = state.reveal === "answer";
  const explanation = state.explanation_md.trim();
  return {
    kind: "ok",
    result: {
      kind: state.kind,
      reveal: state.reveal,
      choice,
      correct: state.reveal === "none" ? null : correct,
      answer: showAnswer && state.kind === "choice" ? state.correct : null,
      answerText: showAnswer && state.kind === "text" ? (accepted[0] ?? null) : null,
      explanation: showAnswer && explanation ? renderMarkdown(explanation) : null,
      stats: state.show_stats === 1 ? statsFrom(state.kind, options.length, counts, accepted.length > 0) : null,
      counted,
      repeat,
    },
  };
}

/**
 * Panel: sorunun istatistiğini sıfırlar. Sayılar sıfırlanır ve cevap kayıtları silinir (ziyaretçilerin bundan sonraki
 * cevapları yeniden sayılır); işlem kaydıyla birlikte tek toplu işlemde. Soru yoksa false.
 */
export async function resetQuizStats(db: D1Database, id: number, actor: string, label: string): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE quiz_questions SET answer_count = 0, correct_count = 0, ${COUNT_COLUMNS.map((column) => `${column} = 0`).join(", ")}
          WHERE id = ?`,
      )
      .bind(id),
    auditStatement(db, actor, "quiz.reset_stats", "quiz_questions", id, { label }, PREVIOUS_CHANGED),
    db.prepare("DELETE FROM quiz_answers WHERE question_id = ?").bind(id),
  ]);
  return (results[0]?.meta.changes ?? 0) > 0;
}
