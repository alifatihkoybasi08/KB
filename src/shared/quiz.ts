// Kendini Dene: Worker'da ve tarayıcıda ortak kurallar. Şıklar, panelde girilen sorunun denetimi, yazarak verilen
// cevabın karşılaştırılması ve cevaptan sonra tarayıcıya gönderilen sonucun biçimi. Dış bağımlılığı yoktur.
import { sharePercents } from "./live-question.ts";

export { sharePercents };

export const QUIZ_PATH = "/kendini-dene";

export const QUIZ_LETTERS = ["A", "B", "C", "D", "E"] as const;
export type QuizLetter = (typeof QUIZ_LETTERS)[number];

/** Şıkların veritabanındaki sütunları (A..E sırasıyla). */
export const OPTION_COLUMNS = ["option_a", "option_b", "option_c", "option_d", "option_e"] as const;
/** Şık başına cevap sayılarının sütunları (A..E sırasıyla). */
export const COUNT_COLUMNS = ["count_a", "count_b", "count_c", "count_d", "count_e"] as const;

export const QUIZ_KINDS = ["choice", "text"] as const;
export type QuizKind = (typeof QUIZ_KINDS)[number];

export const QUIZ_KIND_LABELS: Record<QuizKind, string> = {
  choice: "Şıklı",
  text: "Yazarak cevap",
};

/** Cevaptan sonra ne gösterilir: doğru cevap ve açıklama, yalnız doğru mu yanlış mı, ya da hiçbiri. */
export const QUIZ_REVEALS = ["answer", "result", "none"] as const;
export type QuizReveal = (typeof QUIZ_REVEALS)[number];

export const QUIZ_REVEAL_LABELS: Record<QuizReveal, string> = {
  answer: "Doğru cevabı ve açıklamayı göster",
  result: "Yalnız doğru mu yanlış mı olduğunu göster",
  none: "Hiçbirini gösterme (yalnız “Cevabın alındı”)",
};

export const QUIZ_LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  defaultPromptMax: 300,
  promptMax: 2000,
  optionMax: 300,
  acceptedMax: 1000,
  explanationMax: 4000,
  imageAltMax: 300,
  /** Ziyaretçinin yazarak verdiği cevabın en çok uzunluğu. */
  textAnswerMax: 200,
  /**
   * Aynı ağdan (IP) bir günde (UTC) istatistiğe sayılan en çok cevap. Sınıf, okul ve yurt ağları paylaşımlı olduğu için
   * geniş tutuldu. Sınır aşılsa da ziyaretçi cevabının sonucunu görür; yalnız istatistiğe sayılmaz.
   */
  perIpPerDay: 3000,
  perIpPerQuestionPerDay: 200,
  /**
   * Bütün siteden bir günde (UTC) istatistiğe sayılan en çok cevap. Sayılan bir cevap veritabanına 6 satır yazar,
   * ücretsiz planın günlük yazma hakkı 100.000 satırdır: Kendini Dene en çok 60.000 satır yazar, kalanı sitenin geri
   * kalanına (sorular, iletişim, panel) kalır. Sınır aşılınca da ziyaretçi sonucunu görür; yalnız istatistiğe sayılmaz.
   */
  perSitePerDay: 10_000,
  /** Panelde görsel yüklenmeden önce tarayıcıda küçültülür: uzun kenar en çok bu kadar piksel. */
  imageMaxEdge: 1600,
} as const;

export function isQuizLetter(value: unknown): value is QuizLetter {
  return typeof value === "string" && (QUIZ_LETTERS as readonly string[]).includes(value);
}

export function isQuizKind(value: unknown): value is QuizKind {
  return typeof value === "string" && (QUIZ_KINDS as readonly string[]).includes(value);
}

export function isQuizReveal(value: unknown): value is QuizReveal {
  return typeof value === "string" && (QUIZ_REVEALS as readonly string[]).includes(value);
}

/** Kategorinin sayfası: /kendini-dene/<kısa ad>. */
export function quizPath(slug: string): string {
  return `${QUIZ_PATH}/${slug}`;
}

/** Sorunun kategori sayfasındaki yeri (sayfa içi bağlantı): soru-<kimlik>. */
export function questionAnchor(id: number): string {
  return `soru-${id}`;
}

/** Dolu şıklar, A'dan başlayarak; ilk boş şıkta liste biter (şıklar sırayla doldurulur). */
export function filledOptions(options: readonly string[]): string[] {
  const filled: string[] = [];
  for (const option of options.slice(0, QUIZ_LETTERS.length)) {
    const text = option.trim();
    if (!text) break;
    filled.push(text);
  }
  return filled;
}

/** Kabul edilen cevaplar: satır başına bir cevap; boş satırlar atılır, aynı cevap bir kez sayılır. */
export function parseAccepted(raw: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const line of raw.split("\n")) {
    const item = line.replace(/\s+/g, " ").trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    items.push(item);
  }
  return items;
}

/**
 * Yazarak verilen cevabın karşılaştırma biçimi. Yazım kuralına girmeyen farklar yok sayılır: baştaki ve sondaki
 * boşluklar, aradaki fazla boşluklar, sondaki nokta (ya da ünlem, soru işareti), cevabı saran tırnaklar ve kesme
 * işaretinin türleri (’ ‘ ʼ ` ´ hepsi '). Büyük/küçük harf, soruda ayrım istenmediyse Türkçe kurala göre (I/ı, İ/i)
 * yok sayılır. Şapka (â, î, û) ve kesme işaretinin varlığı yazım kuralının parçası olduğu için korunur.
 */
export function normalizeAnswer(value: string, caseSensitive: boolean): string {
  const text = value
    .normalize("NFKC")
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/^["\s]+|["\s.!?…]+$/gu, "");
  return caseSensitive ? text : text.toLocaleLowerCase("tr");
}

/** Cevap, kabul edilen cevaplardan biriyle (normalizeAnswer'a göre) aynı mı. Boş cevap hiçbir zaman doğru değildir. */
export function isAcceptedAnswer(value: string, accepted: readonly string[], caseSensitive: boolean): boolean {
  const answer = normalizeAnswer(value, caseSensitive);
  return answer !== "" && accepted.some((item) => normalizeAnswer(item, caseSensitive) === answer);
}

// ---------------------------------------------------------------------------------------------------
// Panelde girilen soru

export interface QuizQuestionInput {
  kind: string;
  /** Şıklar, A..E sırasıyla (boş olanlar dahil). */
  options: readonly string[];
  correct: string;
  accepted: string;
  explanation: string;
}

/**
 * Sorunun türüne göre şık, doğru şık ve kabul edilen cevap kuralları. Hata iletileri alan adına (veritabanı sütunu)
 * göre döner; hata yoksa boş nesne.
 */
export function validateQuizQuestion(input: QuizQuestionInput): Record<string, string> {
  const errors: Record<string, string> = {};
  const options = QUIZ_LETTERS.map((_, index) => (input.options[index] ?? "").trim());
  if (input.kind === "choice") {
    if (!options[0]) errors.option_a = "Şıklı soruda en az iki şık gerekir: A ve B şıkkını doldurun.";
    if (!options[1]) errors.option_b = "Şıklı soruda en az iki şık gerekir: A ve B şıkkını doldurun.";
    // Şıklar sırayla doldurulur: arada boş şık kalmaz (ör. C boşken D dolu olamaz).
    for (let index = 2; index < options.length; index++) {
      if (options[index] && !options[index - 1]) {
        const column = OPTION_COLUMNS[index - 1] ?? "option_a";
        errors[column] ??=
          `Şıkları sırayla doldurun: ${QUIZ_LETTERS[index]} şıkkından önce ${QUIZ_LETTERS[index - 1]} şıkkı boş kalamaz.`;
      }
    }
    const filled = filledOptions(options).length;
    if (!input.correct) errors.correct = "Doğru şıkkı seçin.";
    else if (!isQuizLetter(input.correct) || QUIZ_LETTERS.indexOf(input.correct) >= filled)
      errors.correct = "Doğru şık, doldurduğunuz şıklardan biri olmalı.";
    if (input.accepted.trim()) {
      errors.accepted =
        "Kabul edilen cevaplar yalnız yazarak cevaplanan soruda kullanılır: alanı boşaltın ya da sorunun türünü “Yazarak cevap” yapın.";
    }
  } else if (input.kind === "text") {
    const column = OPTION_COLUMNS.find((_, index) => options[index]);
    if (column) {
      errors[column] = "Yazarak cevaplanan soruda şık olmaz: şıkları silin ya da sorunun türünü “Şıklı” yapın.";
    }
    if (input.correct)
      errors.correct =
        "Yazarak cevaplanan soruda doğru şık seçilmez; doğru cevapları “Kabul edilen cevaplar” alanına yazın.";
    // Ziyaretçi cevabını ya kabul edilen cevaplarla (otomatik) ya da açıklamayla (kendisi) karşılaştırır.
    if (parseAccepted(input.accepted).length === 0 && !input.explanation.trim()) {
      errors.accepted =
        "Yazarak cevaplanan soruda en az bir kabul edilen cevap ya da bir açıklama gerekir: ziyaretçi cevabını bunlarla karşılaştırır.";
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------------
// Cevabın sonucu (sunucudan tarayıcıya)

export interface QuizStats {
  /** Şık başına cevap sayısı (şıklı soruda, dolu şıklar kadar); yazarak cevapta boş. */
  counts: number[];
  /** Toplam cevap. */
  total: number;
  /** Doğru cevap sayısı: yazarak cevaplanan ve kabul edilen cevabı olan soruda; öteki durumlarda null. */
  correct: number | null;
}

export interface QuizResult {
  kind: QuizKind;
  /** Kategorinin ayarı: cevaptan sonra ne gösterildiği. */
  reveal: QuizReveal;
  /** Ziyaretçinin seçtiği şık (şıklı soruda). */
  choice: QuizLetter | null;
  /**
   * Cevap doğru mu. Gösterilmiyorsa (reveal = none) ya da değerlendirilemiyorsa (yazarak cevaplanan soruda kabul
   * edilen cevap yok: ziyaretçi açıklamaya bakıp kendini değerlendirir) null.
   */
  correct: boolean | null;
  /** Doğru şık (yalnız reveal = answer). */
  answer: QuizLetter | null;
  /** Yazarak cevaplanan soruda kabul edilen ilk cevap (yalnız reveal = answer). */
  answerText: string | null;
  /** Açıklama, güvenli Markdown işleyicisinden geçmiş HTML (yalnız reveal = answer ve açıklama varsa). */
  explanation: string | null;
  /** İstatistik (yalnız kategoride "kaç kişinin seçtiğini göster" açıksa). */
  stats: QuizStats | null;
  /** Bu cevap istatistiğe sayıldı mı: cihazın bu soruya ilk cevabıysa (ve ağ sınırı aşılmadıysa). */
  counted: boolean;
  /** Bu cihaz soruyu daha önce cevaplamıştı: istatistikte ilk cevabı duruyor. */
  repeat: boolean;
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function isStats(value: unknown): value is QuizStats {
  if (!value || typeof value !== "object") return false;
  const stats = value as Record<string, unknown>;
  return (
    Array.isArray(stats.counts) &&
    stats.counts.length <= QUIZ_LETTERS.length &&
    stats.counts.every(isCount) &&
    isCount(stats.total) &&
    (stats.correct === null || isCount(stats.correct))
  );
}

/** Tarayıcı, sunucudan gelen yanıtı kullanmadan önce biçimini doğrular. */
export function isQuizResult(value: unknown): value is QuizResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    isQuizKind(result.kind) &&
    isQuizReveal(result.reveal) &&
    (result.choice === null || isQuizLetter(result.choice)) &&
    (result.correct === null || typeof result.correct === "boolean") &&
    (result.answer === null || isQuizLetter(result.answer)) &&
    (result.answerText === null || typeof result.answerText === "string") &&
    (result.explanation === null || typeof result.explanation === "string") &&
    (result.stats === null || isStats(result.stats)) &&
    typeof result.counted === "boolean" &&
    typeof result.repeat === "boolean"
  );
}

// ---------------------------------------------------------------------------------------------------
// Sonucun yazıları (sunucudaki sonuç sayfası ve tarayıcıdaki betik aynı kuralla yazar)

/** Kategori sayfasında betiğin kullandığı yazılar (panelden değişir: Sayfa metinleri → Kendini Dene). */
export interface QuizClientTexts {
  questionLabel: string;
  nextLabel: string;
  previousLabel: string;
  finishLabel: string;
  correctText: string;
  wrongText: string;
  receivedText: string;
  selfCheckText: string;
  correctLabel: string;
  mineLabel: string;
  totalLabel: string;
  correctRateLabel: string;
  explanationTitle: string;
  repeatText: string;
  scoreLabel: string;
  answeredLabel: string;
  unansweredLabel: string;
}

export const QUIZ_CLIENT_TEXT_KEYS = [
  "questionLabel",
  "nextLabel",
  "previousLabel",
  "finishLabel",
  "correctText",
  "wrongText",
  "receivedText",
  "selfCheckText",
  "correctLabel",
  "mineLabel",
  "totalLabel",
  "correctRateLabel",
  "explanationTitle",
  "repeatText",
  "scoreLabel",
  "answeredLabel",
  "unansweredLabel",
] as const satisfies readonly (keyof QuizClientTexts)[];

/** Ayarlardaki Kendini Dene yazılarından betiğin kullandıkları. */
export function quizClientTexts(texts: QuizClientTexts): QuizClientTexts {
  const picked = {} as QuizClientTexts;
  for (const key of QUIZ_CLIENT_TEXT_KEYS) picked[key] = texts[key];
  return picked;
}

/** Tarayıcı, sayfadaki yazıları kullanmadan önce biçimini doğrular. */
export function isQuizClientTexts(value: unknown): value is QuizClientTexts {
  if (!value || typeof value !== "object") return false;
  const texts = value as Record<string, unknown>;
  return QUIZ_CLIENT_TEXT_KEYS.every((key) => typeof texts[key] === "string");
}

export type QuizVerdictTone = "correct" | "wrong" | "neutral";

/**
 * Sonucun ilk satırı: doğru, yanlış ya da (değerlendirilmeyen ya da sonucu gösterilmeyen cevapta) cevabın alındığı.
 * Kabul edilen cevabı olmayan yazarak cevaplı soruda ziyaretçi cevabını açıklamayla kendisi karşılaştırır.
 */
export function quizVerdict(
  texts: Pick<QuizClientTexts, "correctText" | "wrongText" | "selfCheckText" | "receivedText">,
  result: Pick<QuizResult, "correct" | "kind" | "explanation">,
): { tone: QuizVerdictTone; text: string } {
  if (result.correct === true) return { tone: "correct", text: texts.correctText };
  if (result.correct === false) return { tone: "wrong", text: texts.wrongText };
  if (result.kind === "text" && result.explanation) return { tone: "neutral", text: texts.selfCheckText };
  return { tone: "neutral", text: texts.receivedText };
}

const numberFormat = new Intl.NumberFormat("tr-TR");

/** Sayı, Türkçe biçimde (1.234). */
export function quizNumber(value: number): string {
  return numberFormat.format(value);
}

/** İstatistiğin altındaki satır: toplam cevap ve (yazarak cevaplı soruda) doğru cevap oranı. */
export function quizTotalLine(
  texts: Pick<QuizClientTexts, "totalLabel" | "correctRateLabel">,
  stats: QuizStats,
): string {
  const total = `${texts.totalLabel}: ${quizNumber(stats.total)}`;
  if (stats.correct === null || stats.total === 0) return total;
  return `${total} · ${texts.correctRateLabel}: %${Math.round((stats.correct / stats.total) * 100)}`;
}

// ---------------------------------------------------------------------------------------------------
// Panel: sorunun istatistik özeti

export interface QuizCountsRow {
  kind: string;
  correct: string | null;
  accepted: string;
  answer_count: number;
  correct_count: number;
  count_a: number;
  count_b: number;
  count_c: number;
  count_d: number;
  count_e: number;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string;
}

/**
 * Sorunun istatistik özeti (panel): toplam cevap ve doğru cevap oranı (yüzde; hesaplanamıyorsa null). Şıklı soruda
 * toplam, sitede gösterildiği gibi dolu şıkların sayılarının toplamıdır; oran, şu anki doğru şıkkın payıdır (doğru şık
 * sonradan değiştirilse de doğru kalır). Yazarak cevapta oran, kabul edilen cevap varsa cevap anındaki denetimdir.
 */
export function quizStatsSummary(row: QuizCountsRow): { total: number; correctRate: number | null } {
  if (row.kind === "choice") {
    const filled = filledOptions(OPTION_COLUMNS.map((column) => row[column] ?? "")).length;
    const counts = COUNT_COLUMNS.slice(0, filled).map((column) => Number(row[column]) || 0);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const index = isQuizLetter(row.correct) ? QUIZ_LETTERS.indexOf(row.correct) : -1;
    const correct = index >= 0 && index < filled ? (counts[index] ?? 0) : null;
    return { total, correctRate: correct !== null && total > 0 ? Math.round((correct / total) * 100) : null };
  }
  const total = Number(row.answer_count) || 0;
  const graded = parseAccepted(row.accepted).length > 0;
  return {
    total,
    correctRate: graded && total > 0 ? Math.round(((Number(row.correct_count) || 0) / total) * 100) : null,
  };
}
