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
//   * Alıştırmanın sonunda (practiceSummary) ziyaretçinin tarayıcısında saklı cevapları yeniden değerlendirilir: yanlış
//     cevapların doğruları ve herkesin ortalaması döner. Hiçbir şey yazılmaz, cihaz da tanınmaz; cevaplar tek tek
//     verilirken sayılmıştı.
//   * Deneme sınavında (kategorinin türü exam) sorular tek tek cevaplanmaz: ziyaretçi sınavı bitirince bütün cevaplar
//     birlikte gelir (submitExam), sonuç ve cevaplar birlikte döner. Kurallar aynıdır (ilk cevap sayılır, ağ ve site
//     sınırları); yazma, soru sayısından bağımsız olarak birkaç ifadedir (cevaplar tek JSON parametresiyle gider).
//     Alıştırmanın tek soruluk cevabı deneme sınavının sorularına kapalıdır: sonuç sınav bitmeden öğrenilemez.
//   * Deneme sınavında kategoriye sonucun açılacağı zaman girildiyse (results_at) bu zamandan önce cevaplar sayılır ama
//     yanıtta yalnız zaman döner: puan, doğru cevap, açıklama ve sayılar sunucudan çıkmaz. Zamandan sonra sonuç döner,
//     cevaplar istatistiğe sayılmaz (doğru cevaplar artık biliniyor olabilir). Sonuca bakmak için yapılan gönderim
//     (aynı tarayıcıda yeniden ya da sonuç bağlantısıyla) hiçbir zaman sayılmaz.
//   * Sonuç açıldığında sınavın soruları rehberlik analizi için gizli kategorileriyle birlikte döner (guidance);
//     analizi src/services/guidance.ts kurar. Gizli kategori bundan önce hiçbir yanıtta yoktur.
import { questionOptions } from "../data/quiz.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nowIso } from "../lib/db.ts";
import { renderMarkdown } from "../lib/markdown.ts";
import {
  COUNT_COLUMNS,
  examResultsOpen,
  isAcceptedAnswer,
  isQuizLetter,
  parseAccepted,
  passageGroups,
  QUIZ_LETTERS,
  QUIZ_LIMITS,
  type QuizExamItem,
  type QuizExamResult,
  type QuizKind,
  type QuizLetter,
  type QuizResult,
  type QuizReveal,
  type QuizStats,
  type QuizSummary,
  type QuizSummaryItem,
  quizAnswerCounts,
  quizAverage,
} from "../shared/quiz.ts";
import type { GuidanceExamQuestion } from "./guidance.ts";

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

type Evaluation =
  | { kind: "blank" }
  | { kind: "answer"; choice: QuizLetter | null; correct: boolean | null }
  | { kind: "invalid"; message: string };

/**
 * Cevabın değerlendirmesi: boş, geçersiz ya da (doğru mu bilgisiyle) cevap. Doğru şık girilmemiş şıklı soruda ve kabul
 * edilen cevabı olmayan yazarak cevaplı soruda doğru mu bilgisi null'dır.
 */
function evaluate(
  state: Pick<StateRow, "kind" | "correct" | "case_sensitive">,
  options: readonly string[],
  accepted: readonly string[],
  choice: string | null,
  text: string | null,
): Evaluation {
  if (state.kind === "choice") {
    if (!choice) return { kind: "blank" };
    if (!isQuizLetter(choice) || QUIZ_LETTERS.indexOf(choice) >= options.length) {
      return { kind: "invalid", message: "Bir şık seç." };
    }
    return { kind: "answer", choice, correct: state.correct ? choice === state.correct : null };
  }
  const typed = (text ?? "").trim();
  if (!typed) return { kind: "blank" };
  if (typed.length > QUIZ_LIMITS.textAnswerMax) {
    return { kind: "invalid", message: `Cevap en çok ${QUIZ_LIMITS.textAnswerMax} karakter olabilir.` };
  }
  return {
    kind: "answer",
    choice: null,
    correct: accepted.length > 0 ? isAcceptedAnswer(typed, accepted, state.case_sensitive === 1) : null,
  };
}

/** Tarayıcıya giden sonuç: doğru cevap, açıklama ve sayılar kategorinin ayarına göre. */
function resultFor(
  state: StateRow,
  options: readonly string[],
  accepted: readonly string[],
  answer: { choice: QuizLetter | null; correct: boolean | null },
  counts: Counts,
  flags: { counted: boolean; repeat: boolean },
): QuizResult {
  const showAnswer = state.reveal === "answer";
  const explanation = state.explanation_md.trim();
  return {
    kind: state.kind,
    reveal: state.reveal,
    choice: answer.choice,
    correct: state.reveal === "none" ? null : answer.correct,
    answer: showAnswer && state.kind === "choice" ? state.correct : null,
    answerText: showAnswer && state.kind === "text" ? (accepted[0] ?? null) : null,
    explanation: showAnswer && explanation ? renderMarkdown(explanation, 4) : null,
    stats: state.show_stats === 1 ? statsFrom(state.kind, options.length, counts, accepted.length > 0) : null,
    counted: flags.counted,
    repeat: flags.repeat,
  };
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
        WHERE q.id = ?1 AND c.slug = ?5 AND q.status = 'published' AND c.is_active = 1 AND c.mode = 'practice'`,
    )
    .bind(input.questionId, input.deviceHash, input.ipHash, day, input.slug)
    .first<StateRow>();
  if (!state) return { kind: "missing" };

  const options = questionOptions(state);
  const accepted = parseAccepted(state.accepted);
  const evaluation = evaluate(state, options, accepted, input.choice, input.text);
  if (evaluation.kind === "blank") {
    return { kind: "invalid", message: state.kind === "choice" ? "Bir şık seç." : "Cevabını yaz." };
  }
  if (evaluation.kind === "invalid") return evaluation;
  const { choice, correct } = evaluation;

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

  return {
    kind: "ok",
    result: resultFor(state, options, accepted, { choice, correct }, counts, { counted, repeat }),
  };
}

// ---------------------------------------------------------------------------------------------------
// Birlikte gönderilen cevaplar (alıştırmanın sonu ve deneme sınavı)

export interface QuizGivenAnswer {
  /** Şıklı soruda seçilen şık ("A".."E"). */
  choice: string | null;
  /** Yazarak cevaplanan soruda ziyaretçinin yazdığı. */
  text: string | null;
}

type SummaryRow = Omit<StateRow, "explanation_md" | "answered" | "ip_day" | "ip_question" | "site_day">;

/**
 * Alıştırmanın sonucu: yayındaki sorulardan cevaplananların doğru olup olmadığı, doğru cevapları (kategorinin ayarına
 * göre) ve herkesin ortalaması. Cevaplanmayan soru yanıtta yoktur: doğrusu ele verilmez. Sorunun şıkları arasında
 * olmayan (ör. hoca şıkkı kaldırdı) ya da okunamayan cevap, cevaplanmamış sayılır. Kategori görünür bir alıştırma
 * değilse ya da yayında sorusu yoksa null.
 */
export async function practiceSummary(
  db: D1Database,
  slug: string,
  answers: ReadonlyMap<number, QuizGivenAnswer>,
): Promise<QuizSummary | null> {
  const rows = await db
    .prepare(
      `SELECT q.id, q.kind, q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct, q.accepted,
              q.case_sensitive, q.answer_count, q.correct_count, q.count_a, q.count_b, q.count_c, q.count_d, q.count_e,
              c.reveal, c.show_stats
         FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
        WHERE c.slug = ? AND c.is_active = 1 AND c.mode = 'practice' AND q.status = 'published'
        ORDER BY q.sort_order, q.id`,
    )
    .bind(slug)
    .all<SummaryRow>();
  const first = rows.results[0];
  if (!first) return null;
  // Kategoride sonuç hiç gösterilmiyorsa doğru sayısı da ortalama da dönmez.
  const graded = first.reveal !== "none";
  const showAnswer = first.reveal === "answer";
  const items: QuizSummaryItem[] = [];
  for (const row of rows.results) {
    const given = answers.get(row.id);
    if (!given) continue;
    const accepted = parseAccepted(row.accepted);
    const evaluation = evaluate(row, questionOptions(row), accepted, given.choice, given.text);
    if (evaluation.kind !== "answer") continue;
    items.push({
      id: row.id,
      correct: graded ? evaluation.correct : null,
      answer: showAnswer && row.kind === "choice" ? row.correct : null,
      answerText: showAnswer && row.kind === "text" ? (accepted[0] ?? null) : null,
    });
  }
  return { items, average: graded && first.show_stats === 1 ? quizAverage(rows.results.map(quizAnswerCounts)) : null };
}

// ---------------------------------------------------------------------------------------------------
// Deneme sınavı

export interface QuizExamInput {
  /** Kategorinin kısa adı: kategori görünür bir deneme sınavı değilse cevaplar kabul edilmez. */
  slug: string;
  deviceHash: string;
  ipHash: string | null;
  /** Soru kimliğine göre cevaplar (formdaki secim-<kimlik> ve cevap-<kimlik> alanları); olmayan soru boş sayılır. */
  answers: ReadonlyMap<number, QuizGivenAnswer>;
  /** Sonuca bakmak için gönderildi (sınavı bitirmiş ziyaretçi): cevaplar değerlendirilir ama hiç sayılmaz. */
  lookup?: boolean;
  nowMs?: number;
}

export type QuizExamOutcome =
  /** guidance: soruların gizli kategorileri ve cevapların durumu (sonuçtaki sırayla); bu sınavda analiz yoksa null. */
  | { kind: "ok"; result: QuizExamResult; guidance: GuidanceExamQuestion[] | null }
  /** Sonuç henüz açılmadı (kategoride sonucun zamanı ileride): cevaplar kaydedildi, yalnız zaman döner. */
  | { kind: "pending"; resultsAt: string }
  | { kind: "missing" }
  | { kind: "invalid"; message: string };

interface ExamRow extends StateRow {
  wrong_penalty: number;
  results_at: string | null;
  show_guidance: number;
  passage_id: number | null;
  guidance_topic_id: number | null;
}

/** Sayılacak cevaplar (JSON dizisi, ?1): [{"q": soru, "c": şık ya da null, "ok": 1, 0 ya da null}]. */
const EXAM_ITEMS = `SELECT json_extract(value, '$.q') AS q, json_extract(value, '$.c') AS c, json_extract(value, '$.ok') AS ok
                      FROM json_each(?1)`;

/**
 * Sayılacak cevaplardan, sorusu hâlâ yayında olan ve bu cihazın (?2) henüz cevaplamadığı sorularınkiler. Toplu işlemde
 * cevap kayıtları en son yazılır: önceki adımların hepsi aynı kümeyi görür. Aynı cihazdan aynı anda gelen ikinci
 * gönderim, birincisinin toplu işlemi bittikten sonra çalışır ve boş küme görür.
 */
const EXAM_FRESH = `SELECT i.q AS q, i.c AS c, i.ok AS ok FROM (${EXAM_ITEMS}) AS i
                      JOIN quiz_questions qq ON qq.id = i.q
                     WHERE qq.status = 'published'
                       AND NOT EXISTS (SELECT 1 FROM quiz_answers a WHERE a.question_id = i.q AND a.device_hash = ?2)`;

/**
 * Deneme sınavının cevapları: kategorinin yayındaki bütün soruları değerlendirilir; cevaplanmayan soru boş sayılır.
 * Kurallar alıştırmanın cevabıyla aynıdır: istatistiğe cihazın bir soruya verdiği ilk cevap sayılır, ağ ve site
 * sınırları aşıldıysa cevaplar değerlendirilir ama sayılmaz. Bir gönderim ya bütünüyle sayılır ya hiç (sınırın biraz
 * aşılabileceği kabul edilir: en çok bir sınavın soru sayısı kadar). Kayıt yazılamazsa sonuç yine döner.
 *
 * Seçilen şık sorunun şıkları arasında değilse (ör. sınav sırasında hoca şıkkı kaldırdı) soru boş sayılır; sınırı aşan
 * yazılı cevap (formda olamaz) geçersizdir.
 *
 * Kategoride sonucun zamanı varsa: zamandan önce cevaplar (yukarıdaki kurallarla) sayılır, sonuç yerine "pending"
 * döner; zamandan sonra sonuç döner ve hiçbir cevap sayılmaz. Sonuca bakmak için yapılan gönderim (lookup) hiç sayılmaz.
 */
export async function submitExam(db: D1Database, input: QuizExamInput): Promise<QuizExamOutcome> {
  const nowMs = input.nowMs ?? Date.now();
  const day = quizDay(nowMs);
  const rows = await db
    .prepare(
      `SELECT q.id, q.kind, q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct, q.accepted,
              q.case_sensitive, q.explanation_md, q.answer_count, q.correct_count,
              q.count_a, q.count_b, q.count_c, q.count_d, q.count_e, c.reveal, c.show_stats, c.wrong_penalty,
              c.results_at, c.show_guidance, q.passage_id, q.guidance_topic_id,
              EXISTS (SELECT 1 FROM quiz_answers WHERE question_id = q.id AND device_hash = ?2) AS answered,
              COALESCE((SELECT answers FROM quiz_ip_counts WHERE ip_hash = ?3 AND day = ?4 AND question_id = 0), 0) AS ip_day,
              COALESCE((SELECT answers FROM quiz_ip_counts WHERE ip_hash = ?3 AND day = ?4 AND question_id = q.id), 0) AS ip_question,
              COALESCE((SELECT answers FROM quiz_day_counts WHERE day = ?4), 0) AS site_day
         FROM quiz_questions q JOIN quiz_categories c ON c.id = q.category_id
        WHERE c.slug = ?1 AND c.is_active = 1 AND c.mode = 'exam' AND q.status = 'published'
        ORDER BY q.sort_order, q.id`,
    )
    .bind(input.slug, input.deviceHash, input.ipHash, day)
    .all<ExamRow>();
  // Sayfadaki sırayla (getQuizCategory): ortak metnin soruları art arda.
  const states = passageGroups(rows.results, (row) => row.passage_id).flat();
  const first = states[0];
  if (!first) return { kind: "missing" };

  interface Evaluated {
    state: ExamRow;
    options: string[];
    accepted: string[];
    /** Boş bırakılan soruda null. */
    answer: { choice: QuizLetter | null; correct: boolean | null } | null;
  }
  const evaluated: Evaluated[] = [];
  for (const state of states) {
    const options = questionOptions(state);
    const accepted = parseAccepted(state.accepted);
    const given = input.answers.get(state.id);
    const evaluation = evaluate(state, options, accepted, given?.choice ?? null, given?.text ?? null);
    if (evaluation.kind === "invalid" && state.kind === "text") return evaluation;
    evaluated.push({ state, options, accepted, answer: evaluation.kind === "answer" ? evaluation : null });
  }

  // Sonucun zamanı geçtikten sonra gelen cevaplar sayılmaz: doğru cevaplar artık biliniyor olabilir.
  const open = examResultsOpen(first.results_at, nowMs);
  const countable = !input.lookup && (first.results_at === null || !open);
  const limited =
    !countable ||
    first.site_day >= QUIZ_LIMITS.perSitePerDay ||
    (input.ipHash !== null && first.ip_day >= QUIZ_LIMITS.perIpPerDay);
  const toCount: { id: number; choice: QuizLetter | null; correct: boolean | null }[] = [];
  for (const { state, answer } of evaluated) {
    if (limited || !answer || state.answered === 1) continue;
    if (input.ipHash !== null && state.ip_question >= QUIZ_LIMITS.perIpPerQuestionPerDay) continue;
    toCount.push({ id: state.id, ...answer });
  }

  const counted = new Set<number>();
  const fresh = new Map<number, Counts>();
  let written = false;
  if (toCount.length > 0) {
    const items = JSON.stringify(
      toCount.map((item) => ({ q: item.id, c: item.choice, ok: item.correct === null ? null : item.correct ? 1 : 0 })),
    );
    const statements: D1PreparedStatement[] = [
      // Sorunun sayıları; RETURNING: gerçekten sayılan sorular.
      db
        .prepare(
          `UPDATE quiz_questions
              SET answer_count = answer_count + 1, correct_count = correct_count + (i.ok IS 1),
                  ${COUNT_COLUMNS.map((column, index) => `${column} = ${column} + (i.c IS '${QUIZ_LETTERS[index]}')`).join(", ")}
             FROM (${EXAM_ITEMS}) AS i
            WHERE quiz_questions.id = i.q AND quiz_questions.status = 'published'
              AND NOT EXISTS (SELECT 1 FROM quiz_answers a WHERE a.question_id = i.q AND a.device_hash = ?2)
           RETURNING id`,
        )
        .bind(items, input.deviceHash),
    ];
    if (input.ipHash !== null) {
      // Ağın günlük sayaçları: soru başına ve bütün sorulardaki toplam (question_id 0).
      statements.push(
        db
          .prepare(
            `INSERT INTO quiz_ip_counts (ip_hash, day, question_id, answers)
             SELECT ?3, ?4, f.q, 1 FROM (${EXAM_FRESH}) AS f WHERE true
             ON CONFLICT (ip_hash, day, question_id) DO UPDATE SET answers = answers + 1`,
          )
          .bind(items, input.deviceHash, input.ipHash, day),
        db
          .prepare(
            `INSERT INTO quiz_ip_counts (ip_hash, day, question_id, answers)
             SELECT ?3, ?4, 0, n FROM (SELECT COUNT(*) AS n FROM (${EXAM_FRESH})) WHERE n > 0
             ON CONFLICT (ip_hash, day, question_id) DO UPDATE SET answers = answers + excluded.answers`,
          )
          .bind(items, input.deviceHash, input.ipHash, day),
      );
    }
    statements.push(
      // Sitenin günlük sayacı.
      db
        .prepare(
          `INSERT INTO quiz_day_counts (day, answers)
           SELECT ?3, n FROM (SELECT COUNT(*) AS n FROM (${EXAM_FRESH})) WHERE n > 0
           ON CONFLICT (day) DO UPDATE SET answers = answers + excluded.answers`,
        )
        .bind(items, input.deviceHash, day),
      // Cevap kayıtları en son: önceki adımlar bu cihazın henüz cevaplamadığı soruları aynı biçimde gördü.
      db
        .prepare(
          `INSERT INTO quiz_answers (question_id, device_hash, choice, is_correct, created_at)
           SELECT f.q, ?2, f.c, f.ok, ?3 FROM (${EXAM_FRESH}) AS f WHERE true
           ON CONFLICT DO NOTHING`,
        )
        .bind(items, input.deviceHash, nowIso(nowMs)),
      db
        .prepare(`SELECT id, ${COUNT_SQL} FROM quiz_questions WHERE id IN (SELECT value FROM json_each(?1))`)
        .bind(JSON.stringify(toCount.map((item) => item.id))),
    );
    try {
      const results = await db.batch<Counts & { id: number }>(statements);
      for (const row of results[0]?.results ?? []) counted.add(row.id);
      for (const row of results.at(-1)?.results ?? []) fresh.set(row.id, row);
      written = true;
    } catch (error) {
      // Toplu işlem tek bir işlemdir: hiçbir şey yazılmadı. Ziyaretçi sonucunu yine görür; sayılar okunduğu gibidir.
      console.error(JSON.stringify({ msg: "quiz_exam_write_failed", slug: input.slug, error: String(error) }));
    }
  }

  // Sonuç henüz açılmadı: cevaplar kaydedildi; puan, doğru cevap, açıklama ve sayılar dönmez.
  if (!open && first.results_at) return { kind: "pending", resultsAt: first.results_at };

  const attempted = new Set(toCount.map((item) => item.id));
  const items: QuizExamItem[] = evaluated.map(({ state, options, accepted, answer }) => {
    const isCounted = counted.has(state.id);
    // Sayılmaya çalışılıp sayılmayan cevap: aynı cihazın aynı anda gelen başka bir gönderimi önce yazılmıştır.
    const repeat = answer !== null && !isCounted && (state.answered === 1 || (written && attempted.has(state.id)));
    return {
      id: state.id,
      answered: answer !== null,
      result: resultFor(
        state,
        options,
        accepted,
        answer ?? { choice: null, correct: null },
        fresh.get(state.id) ?? state,
        { counted: isCounted, repeat },
      ),
    };
  });
  // Rehberlik: doğru, yanlış ya da boş. Otomatik değerlendirilemeyen soru (kabul edilen cevabı girilmemiş açık uçlu
  // soru) analize girmez; sonucu hiç gösterilmeyen sınavda (reveal = none) analiz de yoktur.
  const guidance =
    first.show_guidance === 1 && first.reveal !== "none"
      ? evaluated.map(({ state, accepted, answer }): GuidanceExamQuestion => {
          const gradable = state.kind === "choice" ? state.correct !== null : accepted.length > 0;
          const answered = answer?.correct === true ? "correct" : answer?.correct === false ? "wrong" : null;
          return {
            id: state.id,
            topicId: state.guidance_topic_id,
            state: answer ? answered : gradable ? "blank" : null,
          };
        })
      : null;
  return { kind: "ok", result: { penalty: first.wrong_penalty === 1, items }, guidance };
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
