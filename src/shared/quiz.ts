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

/**
 * Kategorinin türü: alıştırma (cevap her sorudan sonra görünür) ya da deneme sınavı (sorular karışık sırayla gelir,
 * cevaplar sınavın sonunda birlikte gönderilir; sonuç ve cevaplar sınav bitince görünür).
 */
export const QUIZ_MODES = ["practice", "exam"] as const;
export type QuizMode = (typeof QUIZ_MODES)[number];

export const QUIZ_MODE_LABELS: Record<QuizMode, string> = {
  practice: "Alıştırma",
  exam: "Deneme sınavı",
};

/**
 * Kategorinin kısa açıklamasının Kendini Dene sayfasındaki kartta görünen bölümü: ilk satırı. Alt satırlar yalnız
 * kategorinin kendi sayfasındadır; bölümlere ayrılmış bir alıştırmada ortak not her kartta tekrar etmez.
 */
export function quizCardText(description: string): string {
  return (description.trim().split("\n", 1)[0] ?? "").trim();
}

export const QUIZ_LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  defaultPromptMax: 300,
  /** Paragraf soruları sorunun metnine sığmalı; birkaç sorunun paylaştığı metin ortak metne yazılır. */
  promptMax: 4000,
  optionMax: 300,
  /** Ortak metnin paneldeki adı ve metni (veritabanı da denetler, göç 0015). */
  passageTitleMax: 120,
  passageMax: 8000,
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
  /** Deneme sınavının süresi (dakika): boşsa süre sınırı yoktur. */
  examMinutesMin: 1,
  examMinutesMax: 300,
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

export function isQuizMode(value: unknown): value is QuizMode {
  return typeof value === "string" && (QUIZ_MODES as readonly string[]).includes(value);
}

/** Kategorinin sayfası: /kendini-dene/<kısa ad>. */
export function quizPath(slug: string): string {
  return `${QUIZ_PATH}/${slug}`;
}

/** Sorunun kategori sayfasındaki yeri (sayfa içi bağlantı): soru-<kimlik>. */
export function questionAnchor(id: number): string {
  return `soru-${id}`;
}

/** Deneme sınavının cevaplarının gönderildiği adres: /kendini-dene/<kısa ad>/sinav. */
export function examPath(slug: string): string {
  return `${quizPath(slug)}/sinav`;
}

/** Deneme sınavı formunda sorunun alanı: seçilen şık secim-<kimlik>, yazılan cevap cevap-<kimlik>. */
export function examFieldName(kind: QuizKind, id: number | string): string {
  return `${kind === "choice" ? "secim" : "cevap"}-${id}`;
}

/** examFieldName'in ürettiği alan adları: türü ve sorunun kimliği. */
export const EXAM_FIELD_RE = /^(secim|cevap)-(\d{1,12})$/;

/**
 * Ortak metne bağlı soruları bir arada tutar: metnin soruları, gruptaki ilk sorunun yerinde kendi sıralarıyla art arda
 * gelir. Sayfa, sınavın değerlendirilmesi ve betiksiz sonuç aynı sırayı kullanır (soru numaraları birbirini tutar);
 * deneme sınavında betik soruları karıştırırken grupları tek parça gibi taşır.
 */
export function passageGroups<T>(items: readonly T[], passageOf: (item: T) => unknown): T[][] {
  const groups: T[][] = [];
  const byPassage = new Map<unknown, T[]>();
  for (const item of items) {
    const passage = passageOf(item);
    const group = passage ? byPassage.get(passage) : undefined;
    if (group) {
      group.push(item);
      continue;
    }
    const started = [item];
    if (passage) byPassage.set(passage, started);
    groups.push(started);
  }
  return groups;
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
// Alıştırmanın sonucu (sunucudan tarayıcıya)

/** Alıştırmanın sonucunun alındığı adres: /kendini-dene/<kısa ad>/sonuc. */
export function practiceSummaryPath(slug: string): string {
  return `${quizPath(slug)}/sonuc`;
}

/** Alıştırmanın sonunda cevaplanmış bir sorunun sonucu. Cevaplanmamış soru yanıtta yoktur: doğrusu ele verilmez. */
export interface QuizSummaryItem {
  /** Sorunun kimliği. */
  id: number;
  /** Cevap doğru mu; otomatik değerlendirilemeyen soruda null. */
  correct: boolean | null;
  /** Doğru şık (yalnız doğru cevabı gösteren kategoride). */
  answer: QuizLetter | null;
  /** Yazarak cevaplanan soruda kabul edilen ilk cevap (yalnız doğru cevabı gösteren kategoride). */
  answerText: string | null;
}

export interface QuizSummary {
  items: QuizSummaryItem[];
  /** Herkesin ortalaması (yüzde): yalnız kategoride istatistik gösteriliyorsa ve soruların cevabı varsa. */
  average: number | null;
}

function isSummaryItem(value: unknown): value is QuizSummaryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(item.id) &&
    (item.id as number) > 0 &&
    (item.correct === null || typeof item.correct === "boolean") &&
    (item.answer === null || isQuizLetter(item.answer)) &&
    (item.answerText === null || typeof item.answerText === "string")
  );
}

const isPercent = (value: unknown): value is number => isCount(value) && value <= 100;

/** Tarayıcı, sunucudan gelen alıştırma sonucunu kullanmadan önce biçimini doğrular. */
export function isQuizSummary(value: unknown): value is QuizSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  return (
    Array.isArray(summary.items) &&
    summary.items.every(isSummaryItem) &&
    (summary.average === null || isPercent(summary.average))
  );
}

/** Yüzde (tam sayı); payda sıfırsa null. */
export function quizPercent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** Başarı yüzdesi: doğruların bütün sorulara oranı. Otomatik değerlendirilemeyen cevaplar hesaba girmez. */
export function quizSuccess(score: Pick<QuizScore, "correct" | "total" | "ungraded">): number | null {
  return quizPercent(score.correct, score.total - score.ungraded);
}

/**
 * Herkesin ortalaması: soruların doğru cevap oranlarının ortalaması (yüzde). Her soru eşit sayılır: baştaki sorular,
 * alıştırmayı yarıda bırakanlar yüzünden daha çok cevap alsa da ortalamaya ağır basmaz. Cevabı olmayan ya da otomatik
 * değerlendirilemeyen sorular hesaba girmez; hiç soru kalmazsa null.
 */
export function quizAverage(counts: readonly { total: number; correct: number | null }[]): number | null {
  let sum = 0;
  let questions = 0;
  for (const { total, correct } of counts) {
    if (correct === null || total <= 0) continue;
    sum += correct / total;
    questions += 1;
  }
  return quizPercent(sum, questions);
}

// ---------------------------------------------------------------------------------------------------
// Deneme sınavının sonucu (sunucudan tarayıcıya)

/** Deneme sınavında bir sorunun sonucu. */
export interface QuizExamItem {
  /** Sorunun kimliği. */
  id: number;
  /** Ziyaretçi soruyu boş bıraktıysa false: sonuçta seçilen şık ve doğru mu bilgisi yoktur (null). */
  answered: boolean;
  /** Sorunun sonucu: doğru cevap, açıklama ve sayılar kategorinin ayarına göre (boş bırakılan soruda da). */
  result: QuizResult;
}

export interface QuizExamResult {
  /** Kategorinin ayarı: her 4 yanlış cevap 1 doğru cevabı götürür mü. */
  penalty: boolean;
  /** Soruların sonuçları, kategorideki sırayla (tarayıcı, ziyaretçinin gördüğü sıraya dizer). */
  items: QuizExamItem[];
}

function isExamItem(value: unknown): value is QuizExamItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(item.id) &&
    (item.id as number) > 0 &&
    typeof item.answered === "boolean" &&
    isQuizResult(item.result)
  );
}

/** Tarayıcı, sunucudan gelen deneme sınavı sonucunu kullanmadan önce biçimini doğrular. */
export function isQuizExamResult(value: unknown): value is QuizExamResult {
  if (!value || typeof value !== "object") return false;
  const exam = value as Record<string, unknown>;
  return typeof exam.penalty === "boolean" && Array.isArray(exam.items) && exam.items.every(isExamItem);
}

// ---------------------------------------------------------------------------------------------------
// Deneme sınavında sonucun zamanı (kategoride "Sonuçların açılacağı zaman")

/**
 * Sonuç henüz açılmadı: cevaplar kaydedildi, yanıtta yalnız sonucun açılacağı zaman vardır (puan, doğru cevap, açıklama
 * ve sayılar yoktur).
 */
export interface QuizExamPending {
  pending: true;
  /** Sonucun açılacağı zaman (ISO). */
  resultsAt: string;
  /** Aynı zaman, Türkiye saatiyle yazılmış ("14 Aralık 2026 Pazartesi, 20:00"). */
  resultsAtText: string;
}

/** Tarayıcı, "sonuç henüz açılmadı" yanıtını kullanmadan önce biçimini doğrular. */
export function isQuizExamPending(value: unknown): value is QuizExamPending {
  if (!value || typeof value !== "object") return false;
  const pending = value as Record<string, unknown>;
  return (
    pending.pending === true &&
    typeof pending.resultsAt === "string" &&
    typeof pending.resultsAtText === "string" &&
    pending.resultsAtText.length <= 120
  );
}

/**
 * Deneme sınavının sonucu açık mı: kategoride zaman girilmemişse her zaman, girilmişse zaman geldiyse. Okunamayan
 * zaman (olmamalı: panel yalnız geçerli zaman kaydeder) sonucu kapatmaz.
 */
export function examResultsOpen(resultsAt: string | null, nowMs: number): boolean {
  if (!resultsAt) return true;
  const at = Date.parse(resultsAt);
  return Number.isNaN(at) || nowMs >= at;
}

/**
 * Sonuca bakmak için yapılan gönderimin alanı ("1"): sınavı bitirmiş ziyaretçi sayfayı yeniden açınca ya da sonuç
 * bağlantısıyla gelince cevaplar bu alanla yeniden gönderilir. Bu gönderim istatistiğe hiç sayılmaz.
 */
export const EXAM_LOOKUP_FIELD = "yalniz-sonuc";

/** Sonuç bağlantısı: sınav sayfasının adresi, # işaretinden sonra bu önek ve cevaplar. */
export const EXAM_LINK_PREFIX = "#cevaplarim:";

/** Sonuç bağlantısında en çok soru (sınavın sayfasındaki sınırla aynı). */
const EXAM_LINK_MAX = 5000;

export interface ExamLinkEntry {
  id: number | string;
  kind: QuizKind;
  /** Seçilen şık (şıklı soru); boşsa null. */
  choice: string | null;
  /** Yazılan cevap (yazarak cevaplanan soru); boşsa null. */
  text: string | null;
}

/**
 * Sonuç bağlantısının # işaretinden sonraki bölümü: sorular ziyaretçinin gördüğü sırayla, formdaki alan adlarıyla
 * (secim-<kimlik>, cevap-<kimlik>) ve cevaplarıyla; boş bırakılan soru boş değerle durur (sıra korunur). # sonrası
 * sunucuya gönderilmez: cevaplar sunucunun günlüklerine ve önbelleğe girmez.
 */
export function examLinkHash(entries: readonly ExamLinkEntry[]): string {
  const params = new URLSearchParams();
  for (const entry of entries) {
    const value =
      entry.kind === "choice" ? (entry.choice ?? "") : (entry.text ?? "").trim().slice(0, QUIZ_LIMITS.textAnswerMax);
    params.append(examFieldName(entry.kind, entry.id), value);
  }
  return EXAM_LINK_PREFIX + params.toString();
}

export interface ExamLinkAnswers {
  /** Soruların sırası (kimlikler). */
  order: string[];
  /** Cevaplanan soruların cevapları, kimliğe göre: seçilen şık (c) ya da yazılan cevap (t). */
  answers: Record<string, { c: QuizLetter | null; t: string | null }>;
}

/** Sonuç bağlantısının # sonrasını okur; sonuç bağlantısı değilse ya da bozuksa null. */
export function parseExamLinkHash(hash: string): ExamLinkAnswers | null {
  if (!hash.startsWith(EXAM_LINK_PREFIX)) return null;
  const params = new URLSearchParams(hash.slice(EXAM_LINK_PREFIX.length));
  const order: string[] = [];
  const answers: ExamLinkAnswers["answers"] = {};
  const seen = new Set<string>();
  for (const [name, value] of params) {
    const match = EXAM_FIELD_RE.exec(name);
    const id = match?.[2];
    if (!match || !id || seen.has(id) || seen.size >= EXAM_LINK_MAX) return null;
    seen.add(id);
    order.push(id);
    if (match[1] === "secim") {
      if (isQuizLetter(value)) answers[id] = { c: value, t: null };
      else if (value) return null;
    } else {
      if (value.length > QUIZ_LIMITS.textAnswerMax) return null;
      if (value.trim()) answers[id] = { c: null, t: value };
    }
  }
  return order.length > 0 ? { order, answers } : null;
}

// ---------------------------------------------------------------------------------------------------
// Puan: alıştırmanın ve deneme sınavının sonunda gösterilen sayılar

export interface QuizScore {
  /** Soru sayısı. */
  total: number;
  answered: number;
  correct: number;
  wrong: number;
  /** Boş bırakılan sorular. */
  blank: number;
  /** Cevaplanan ama otomatik değerlendirilmeyen sorular (kabul edilen cevabı girilmemiş açık uçlu soru). */
  ungraded: number;
  /** Sonuç gösteriliyor mu: kategoride "Hiçbirini gösterme" seçiliyse false (yalnız cevaplanan soru sayısı görünür). */
  graded: boolean;
  /** Net (doğru − yanlış / 4): yalnız "4 yanlış 1 doğruyu götürür" açıksa ve sonuç gösteriliyorsa. */
  net: number | null;
}

/**
 * Alıştırmanın ya da deneme sınavının sonucu: doğru, yanlış, boş ve (deneme sınavı kategorisinde açıksa) net. Net,
 * yanlış cevapların dörtte biri doğru sayısından düşülerek bulunur (ÖSYM'deki gibi; eksiye düşebilir). Yanlış/4 her
 * zaman 0,25'in katıdır: kayan nokta hatası olmaz.
 */
export function quizScore(exam: {
  penalty: boolean;
  items: readonly { answered: boolean; result: Pick<QuizResult, "correct" | "reveal"> }[];
}): QuizScore {
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  for (const item of exam.items) {
    if (!item.answered) continue;
    answered += 1;
    if (item.result.correct === true) correct += 1;
    else if (item.result.correct === false) wrong += 1;
  }
  const total = exam.items.length;
  const graded = exam.items.some((item) => item.result.reveal !== "none");
  return {
    total,
    answered,
    correct,
    wrong,
    blank: total - answered,
    ungraded: graded ? answered - correct - wrong : 0,
    graded,
    net: exam.penalty && graded ? correct - wrong / 4 : null,
  };
}

export type QuizScoreKey = "correct" | "wrong" | "blank" | "ungraded" | "net";

/**
 * Sonuçta gösterilen sayılar, sırasıyla: doğru, yanlış, boş, (varsa) değerlendirilmeyen ve (kategoride açıksa) net.
 * Sunucudaki sonuç sayfası ve tarayıcı aynı sırayla yazar. Sonuç gösterilmeyen kategoride kullanılmaz
 * (quizAnsweredLine).
 */
export function quizScoreItems(
  texts: Pick<
    QuizClientTexts,
    "correctCountLabel" | "wrongCountLabel" | "blankCountLabel" | "ungradedCountLabel" | "netLabel"
  >,
  score: QuizScore,
): { key: QuizScoreKey; label: string; value: string }[] {
  const items: { key: QuizScoreKey; label: string; value: string }[] = [
    { key: "correct", label: texts.correctCountLabel, value: quizNumber(score.correct) },
    { key: "wrong", label: texts.wrongCountLabel, value: quizNumber(score.wrong) },
    { key: "blank", label: texts.blankCountLabel, value: quizNumber(score.blank) },
  ];
  if (score.ungraded > 0) {
    items.push({ key: "ungraded", label: texts.ungradedCountLabel, value: quizNumber(score.ungraded) });
  }
  if (score.net !== null) items.push({ key: "net", label: texts.netLabel, value: quizNet(score.net) });
  return items;
}

/** Sonuç gösterilmeyen kategoride sonucun satırı: "11 / 12 cevaplanan soru". */
export function quizAnsweredLine(texts: Pick<QuizClientTexts, "answeredLabel">, score: QuizScore): string {
  return `${quizNumber(score.answered)} / ${quizNumber(score.total)} ${texts.answeredLabel}`;
}

const netFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

/** Net, Türkçe biçimde (9,25; 10; -0,5). */
export function quizNet(value: number): string {
  return netFormat.format(value);
}

/** Kalan süre: dakika:saniye, bir saatten uzunsa saat:dakika:saniye (ör. 0:59, 12:34, 1:05:09). */
export function quizClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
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
  answeredLabel: string;
  unansweredLabel: string;
  correctCountLabel: string;
  wrongCountLabel: string;
  blankCountLabel: string;
  ungradedCountLabel: string;
  // Deneme sınavı
  answeredStateText: string;
  netLabel: string;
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
  "answeredLabel",
  "unansweredLabel",
  "correctCountLabel",
  "wrongCountLabel",
  "blankCountLabel",
  "ungradedCountLabel",
  "answeredStateText",
  "netLabel",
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

/** Deneme sınavında sorunun sonucunun ilk satırı: boş bırakılan soruda "Cevaplanmadı", öteki durumlarda quizVerdict. */
export function quizExamVerdict(
  texts: Pick<QuizClientTexts, "correctText" | "wrongText" | "selfCheckText" | "receivedText" | "unansweredLabel">,
  item: Pick<QuizExamItem, "answered" | "result">,
): { tone: QuizVerdictTone; text: string } {
  return item.answered ? quizVerdict(texts, item.result) : { tone: "neutral", text: texts.unansweredLabel };
}

/** Sonuç özetindeki soru numarasının durumu: doğru, yanlış, cevaplandı (değerlendirilmedi) ya da cevaplanmadı. */
export type QuizMarkState = "correct" | "wrong" | "answered" | "none";

export function quizMarkState(answered: boolean, correct: boolean | null): QuizMarkState {
  if (!answered) return "none";
  return correct === true ? "correct" : correct === false ? "wrong" : "answered";
}

/** Soru numarasının ekran okuyucuya söylenen durumu ("Soru 3: Yanlış."). */
export function quizMarkLabel(
  texts: Pick<QuizClientTexts, "correctText" | "wrongText" | "receivedText" | "unansweredLabel">,
  state: QuizMarkState,
): string {
  if (state === "correct") return texts.correctText;
  if (state === "wrong") return texts.wrongText;
  return state === "answered" ? texts.receivedText : texts.unansweredLabel;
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
 * Sorunun cevap sayıları (panel): toplam ve doğru cevap; doğru sayısı hesaplanamıyorsa null. Şıklı soruda toplam,
 * sitede gösterildiği gibi dolu şıkların sayılarının toplamıdır; doğru sayısı, şu anki doğru şıkkın sayısıdır (doğru şık
 * sonradan değiştirilse de doğru kalır). Yazarak cevapta doğru sayısı, kabul edilen cevap varsa cevap anındaki denetimdir.
 */
export function quizAnswerCounts(row: QuizCountsRow): { total: number; correct: number | null } {
  if (row.kind === "choice") {
    const filled = filledOptions(OPTION_COLUMNS.map((column) => row[column] ?? "")).length;
    const counts = COUNT_COLUMNS.slice(0, filled).map((column) => Number(row[column]) || 0);
    const index = isQuizLetter(row.correct) ? QUIZ_LETTERS.indexOf(row.correct) : -1;
    return {
      total: counts.reduce((sum, count) => sum + count, 0),
      correct: index >= 0 && index < filled ? (counts[index] ?? 0) : null,
    };
  }
  return {
    total: Number(row.answer_count) || 0,
    correct: parseAccepted(row.accepted).length > 0 ? Number(row.correct_count) || 0 : null,
  };
}

/** Sorunun istatistik özeti (panel): toplam cevap ve doğru cevap oranı (yüzde; hesaplanamıyorsa null). */
export function quizStatsSummary(row: QuizCountsRow): { total: number; correctRate: number | null } {
  const { total, correct } = quizAnswerCounts(row);
  return { total, correctRate: correct !== null && total > 0 ? Math.round((correct / total) * 100) : null };
}
