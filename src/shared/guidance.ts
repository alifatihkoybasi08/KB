// Rehberlik: Worker'da ve tarayıcıda ortak kurallar. Deneme sınavındaki cevaplar sorunun gizli kategorisine göre
// sayılır, öğrencinin eksiği olan kategoriler sıralanır; en çok zorlanılanlar hocanın önerileriyle öne çıkar. Kurala
// dayalıdır, yapay zekâ yoktur: aynı sayılar her zaman aynı sonucu verir.
//
// Kişisel veri: sunucu sınavın analizini sonuçla birlikte üretir ve hiçbir şey saklamaz. Bütün denemelerin toplamı
// öğrencinin tarayıcısında birikir (deneme başına kategori sayıları); toplam sayfası bu sayıları sunucuya gönderip
// analizi geri alır. Dış bağımlılığı yoktur.
import { QUIZ_PATH } from "./quiz.ts";

/** Toplam analizin kısa adı: Kendini Dene'de bir kategori bu kısa adı alamaz (adresi kapatırdı). */
export const GUIDANCE_SLUG = "rehberlik";
/** Bütün denemelerin toplam analizi. */
export const GUIDANCE_PATH = `${QUIZ_PATH}/${GUIDANCE_SLUG}`;

/** Önerinin türü: ders notu, video, alıştırma, kitap ya da elle yazılan bağlantı. */
export const GUIDANCE_KINDS = ["note", "video", "quiz", "book", "link"] as const;
export type GuidanceKind = (typeof GUIDANCE_KINDS)[number];

/** Türlerin paneldeki adları (sitedeki adlar ayarlardan gelir). */
export const GUIDANCE_KIND_LABELS: Record<GuidanceKind, string> = {
  note: "Ders notu",
  video: "Video",
  quiz: "Alıştırma",
  book: "Kitap",
  link: "Bağlantı",
};

/** Kategorilerin öne çıkma sırası (paneldeki ayar). */
export const GUIDANCE_ORDERS = ["balanced", "count", "rate"] as const;
export type GuidanceOrder = (typeof GUIDANCE_ORDERS)[number];

export const GUIDANCE_ORDER_LABELS: Record<GuidanceOrder, string> = {
  balanced: "Dengeli: eksik sayısı ve oranı birlikte",
  count: "Eksik soru sayısına göre",
  rate: "Eksik oranına göre",
};

/** Ana konunun önerileri ne zaman gösterilir (paneldeki ayar). */
export const GUIDANCE_GROUP_ITEMS = ["empty", "always", "never"] as const;
export type GuidanceGroupItems = (typeof GUIDANCE_GROUP_ITEMS)[number];

export const GUIDANCE_GROUP_ITEMS_LABELS: Record<GuidanceGroupItems, string> = {
  empty: "Gizli kategorinin kendi önerisi yoksa",
  always: "Her zaman (kategorinin önerilerinden sonra)",
  never: "Hiçbir zaman",
};

export const GUIDANCE_LIMITS = {
  groupNameMax: 80,
  topicNameMax: 120,
  /** Hocanın gizli kategori ya da ana konu için yazdığı not (veritabanı da denetler, göç 0015). */
  adviceMax: 2000,
  itemTitleMax: 150,
  itemNoteMax: 200,
  urlMax: 500,
  /** Bir gizli kategoride (ya da ana konuda) en çok öneri. */
  itemsPerOwner: 30,
  /** Toplam analizde en çok gizli kategori. */
  topicsMax: 400,
  /** Bir kategoride en çok cevap sayısı (toplam analizde gönderilen sayıların sınırı). */
  countMax: 100_000,
  /** Tarayıcıda saklanan en çok deneme; yenisi gelince en eskisi atılır. */
  examsMax: 100,
  /** Tarayıcıda "tamamladım" diye işaretlenen en çok öneri. */
  doneMax: 1000,
} as const;

export function isGuidanceKind(value: unknown): value is GuidanceKind {
  return typeof value === "string" && (GUIDANCE_KINDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------------
// Sayılar

/** Bir gizli kategorideki cevaplar. */
export interface GuidanceCounts {
  correct: number;
  wrong: number;
  blank: number;
}

/** Tarayıcıda saklanan ve toplam sayfasına gönderilen biçim: [gizli kategori, doğru, yanlış, boş]. */
export type GuidanceTally = [topic: number, correct: number, wrong: number, blank: number];

/** Sorunun analizdeki durumu. */
export type GuidanceState = "correct" | "wrong" | "blank";

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= GUIDANCE_LIMITS.countMax;

/** Dışarıdan gelen (tarayıcı deposu, istek gövdesi) sayıları doğrular; biçim bozuksa null. */
export function parseGuidanceTallies(value: unknown): GuidanceTally[] | null {
  if (!Array.isArray(value) || value.length > GUIDANCE_LIMITS.topicsMax) return null;
  const tallies: GuidanceTally[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 4) return null;
    const [topic, correct, wrong, blank] = item as unknown[];
    if (!Number.isSafeInteger(topic) || (topic as number) < 1) return null;
    if (!isCount(correct) || !isCount(wrong) || !isCount(blank)) return null;
    if (correct + wrong + blank > 0) tallies.push([topic as number, correct, wrong, blank]);
  }
  return tallies;
}

/** Sayıları gizli kategoriye göre toplar (kategoriler ilk geçtikleri sırada). */
export function sumGuidanceTallies(lists: readonly (readonly GuidanceTally[])[]): GuidanceTally[] {
  const sums = new Map<number, GuidanceTally>();
  for (const [topic, correct, wrong, blank] of lists.flat()) {
    const sum = sums.get(topic);
    if (!sum) {
      sums.set(topic, [topic, correct, wrong, blank]);
      continue;
    }
    sum[1] += correct;
    sum[2] += wrong;
    sum[3] += blank;
  }
  return [...sums.values()];
}

/** Bir denemenin soruları -> gizli kategori sayıları. Kategorisi ya da sonucu olmayan soru sayılmaz. */
export function tallyQuestions(
  questions: readonly { topicId: number | null; state: GuidanceState | null }[],
): GuidanceTally[] {
  return sumGuidanceTallies([
    questions.flatMap(({ topicId, state }): GuidanceTally[] =>
      topicId === null || state === null
        ? []
        : [[topicId, state === "correct" ? 1 : 0, state === "wrong" ? 1 : 0, state === "blank" ? 1 : 0]],
    ),
  ]);
}

// ---------------------------------------------------------------------------------------------------
// Sıralama

export interface GuidanceGroupRef {
  id: number;
  name: string;
  /** Paneldeki sırası. */
  sort: number;
}

export interface GuidanceTopicRef extends GuidanceGroupRef {
  group: GuidanceGroupRef;
}

export interface GuidanceRules {
  /** Önerileriyle öne çıkan en çok kategori. */
  focusCount: number;
  /** Kategorinin öne çıkması için gereken en az eksik soru. */
  focusMin: number;
  order: GuidanceOrder;
  /** Boş bırakılan soru da eksik sayılır mı. */
  countBlank: boolean;
}

export interface GuidanceTotals extends GuidanceCounts {
  total: number;
  /** Eksik soru: yanlışlar ve (kurala göre) boşlar. */
  missing: number;
}

export interface GuidanceRow extends GuidanceTotals {
  topic: GuidanceTopicRef;
}

export interface GuidanceGroupRow extends GuidanceTotals {
  group: GuidanceGroupRef;
}

export interface GuidanceRanking {
  /** En çok zorlanılan kategoriler: önerileriyle öne çıkar. */
  focus: GuidanceRow[];
  /** Eksiği olan öteki kategoriler. */
  rest: GuidanceRow[];
  /** Eksiği olmayan kategoriler, paneldeki sırayla. */
  strong: GuidanceRow[];
  /** Ana konuların toplamları; en çok zorlanılan önce. */
  groups: GuidanceGroupRow[];
  /**
   * En çok zorlanılan ana konu (groups'un ilki). Yalnız söylemeye değerse: birden çok ana konu varsa, bu konuda en az
   * iki eksik varsa ve ikinciyle başa baş değilse; yoksa null.
   */
  weakest: GuidanceGroupRow | null;
}

function totals(counts: GuidanceCounts, countBlank: boolean): GuidanceTotals {
  return {
    ...counts,
    total: counts.correct + counts.wrong + counts.blank,
    missing: counts.wrong + (countBlank ? counts.blank : 0),
  };
}

/**
 * Eksiği çok olan önce. Dengeli sırada puan eksik sayısı × eksik oranıdır (eksik² / soru): 4 soruda 3 eksik (2,25),
 * 50 soruda 5 eksiğin (0,5) önündedir; oran aynıysa eksiği çok olan öne geçer. Kesirler çapraz çarpılarak karşılaştırılır:
 * eşit puanlar kayan nokta yüzünden farklı çıkmaz. Puan eşitse eksik sayısına bakılır.
 */
function byWeight(a: GuidanceTotals, b: GuidanceTotals, order: GuidanceOrder): number {
  const difference =
    order === "count"
      ? 0
      : order === "rate"
        ? b.missing * a.total - a.missing * b.total
        : b.missing ** 2 * a.total - a.missing ** 2 * b.total;
  return difference || b.missing - a.missing;
}

const bySort = (a: GuidanceGroupRef, b: GuidanceGroupRef): number => a.sort - b.sort || a.id - b.id;

/**
 * Sayılardan analiz: eksiği olan kategoriler puana göre sıralanır; eşitlikte eksiklerin daha çok toplandığı ana konunun
 * kategorisi öndedir (öğrencinin ağırlıklı olarak zorlandığı yer), sonra paneldeki sıra. Sitede artık olmayan (silinmiş)
 * kategorilerin sayıları atlanır.
 */
export function rankGuidance(
  tallies: readonly GuidanceTally[],
  topics: ReadonlyMap<number, GuidanceTopicRef>,
  rules: GuidanceRules,
): GuidanceRanking {
  const rows: GuidanceRow[] = [];
  const groups = new Map<number, GuidanceGroupRow>();
  for (const [id, correct, wrong, blank] of sumGuidanceTallies([tallies])) {
    const topic = topics.get(id);
    if (!topic || correct + wrong + blank === 0) continue;
    const row: GuidanceRow = { topic, ...totals({ correct, wrong, blank }, rules.countBlank) };
    rows.push(row);
    const group = groups.get(topic.group.id);
    const sum = {
      correct: correct + (group?.correct ?? 0),
      wrong: wrong + (group?.wrong ?? 0),
      blank: blank + (group?.blank ?? 0),
    };
    groups.set(topic.group.id, { group: topic.group, ...totals(sum, rules.countBlank) });
  }

  const groupMissing = (row: GuidanceRow): number => groups.get(row.topic.group.id)?.missing ?? 0;
  const inPanelOrder = (a: GuidanceRow, b: GuidanceRow): number =>
    bySort(a.topic.group, b.topic.group) || bySort(a.topic, b.topic);
  const weak = rows
    .filter((row) => row.missing > 0)
    .sort((a, b) => byWeight(a, b, rules.order) || groupMissing(b) - groupMissing(a) || inPanelOrder(a, b));
  const focus = weak.filter((row) => row.missing >= rules.focusMin).slice(0, Math.max(0, rules.focusCount));

  const groupRows = [...groups.values()].sort((a, b) => byWeight(a, b, rules.order) || bySort(a.group, b.group));
  const [first, second] = groupRows;

  return {
    focus,
    rest: weak.filter((row) => !focus.includes(row)),
    strong: rows.filter((row) => row.missing === 0 && row.correct > 0).sort(inPanelOrder),
    groups: groupRows,
    weakest: first && second && first.missing >= 2 && byWeight(first, second, rules.order) < 0 ? first : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Yazı ve çubuk

const numberFormat = new Intl.NumberFormat("tr-TR");

/** Sayıların satırı: "4 soruda 2 yanlış, 1 boş"; eksiği yoksa "3 soruda 3 doğru". */
export function guidanceLine(
  texts: { inQuestionsLabel: string; correctLabel: string; wrongLabel: string; blankLabel: string },
  counts: GuidanceCounts,
): string {
  const { correct, wrong, blank } = counts;
  const parts: string[] = [];
  if (wrong > 0) parts.push(`${numberFormat.format(wrong)} ${texts.wrongLabel}`);
  if (blank > 0) parts.push(`${numberFormat.format(blank)} ${texts.blankLabel}`);
  if (parts.length === 0) parts.push(`${numberFormat.format(correct)} ${texts.correctLabel}`);
  return `${numberFormat.format(correct + wrong + blank)} ${texts.inQuestionsLabel} ${parts.join(", ")}`;
}

/** Çubuğun en çok parçası. */
export const GUIDANCE_BAR_PIECES = 20;

/**
 * Çubuğun parçaları: önce yanlışlar, sonra boşlar, sonra doğrular. En çok 20 soruda soru başına bir parça; daha çok
 * soruda 20 parça orana göre bölünür (en büyük kalan yöntemi) ve sıfırdan büyük her sayının en az bir parçası olur
 * (40 soruda tek yanlış çubukta kaybolmaz).
 */
export function guidancePieces(counts: GuidanceCounts): GuidanceState[] {
  const states = (["wrong", "blank", "correct"] as const).filter((state) => counts[state] > 0);
  const total = counts.correct + counts.wrong + counts.blank;
  const size = Math.min(total, GUIDANCE_BAR_PIECES);
  const shares = states.map((state) => {
    const exact = total > 0 ? (counts[state] / total) * size : 0;
    const pieces = Math.max(1, Math.floor(exact));
    return { state, pieces, rest: exact - pieces };
  });
  // Artan parçalar payı en çok kesilene verilir; en az bir parça kuralı toplamı aşırdıysa en çok parçası olandan alınır.
  let left = size - shares.reduce((sum, share) => sum + share.pieces, 0);
  for (; left > 0; left--) {
    const next = shares.reduce((best, share) => (share.rest > best.rest ? share : best));
    next.pieces += 1;
    next.rest -= 1;
  }
  for (; left < 0; left++) {
    const largest = shares.reduce((best, share) => (share.pieces > best.pieces ? share : best));
    largest.pieces -= 1;
  }
  return shares.flatMap(({ state, pieces }) => Array<GuidanceState>(pieces).fill(state));
}

/** Doğru oranı, yüzde (0–100); soru yoksa null. */
export function guidanceRate(counts: GuidanceCounts): number | null {
  const total = counts.correct + counts.wrong + counts.blank;
  return total > 0 ? Math.round((counts.correct / total) * 100) : null;
}

// ---------------------------------------------------------------------------------------------------
// Sınavın yanıtı ve tarayıcıda saklanan toplam

/** Deneme sınavının sonucuyla gelen analiz: sunucunun çizdiği HTML ve toplam için saklanacak sayılar. */
export interface ExamGuidance {
  /** Sitenin ürettiği güvenli HTML (panel metinleri kaçışlanmış, not güvenli Markdown işleyicisinden geçmiş). */
  html: string;
  tallies: GuidanceTally[];
}

/** Sınavın JSON yanıtındaki analizi doğrular; analiz yoksa (kapalı, gizli kategori yok) ya da biçimi bozuksa null. */
export function readExamGuidance(response: unknown): ExamGuidance | null {
  const guidance = (response as { guidance?: unknown } | null)?.guidance;
  if (!guidance || typeof guidance !== "object") return null;
  const { html, tallies } = guidance as Record<string, unknown>;
  const parsed = parseGuidanceTallies(tallies);
  return typeof html === "string" && html && parsed ? { html, tallies: parsed } : null;
}

/** Tarayıcıda (localStorage) denemelerin saklandığı anahtar. */
export const GUIDANCE_STORE_KEY = "kb-rehberlik";
/** Tarayıcıda "Tamamladım" işaretlerinin saklandığı anahtar. */
export const GUIDANCE_DONE_KEY = "kb-rehberlik-biten";

/**
 * Önerinin "Tamamladım" işaretindeki adı: içeriğin türü ve kimliği ("video-13"). Aynı video iki konuda önerildiyse
 * işaret ikisinde de görünür. Bağlantıda önerinin kendi kimliği kullanılır.
 */
export function guidanceItemKey(kind: GuidanceKind, id: number): string {
  return `${kind}-${id}`;
}

/** Bir denemenin saklanan son sonucu. */
export interface GuidanceExamRecord {
  /** Kategorinin kısa adı. */
  slug: string;
  name: string;
  /** Sınavın başladığı an (ms, tarayıcının saati): sonuca yeniden bakılınca değişmez. */
  at: number;
  tallies: GuidanceTally[];
}

const SLUG_RE = /^[a-z0-9-]{1,80}$/;

/** Tarayıcıda saklanan denemeler, yeniden eskiye. Bozuk kayıtlar atlanır. */
export function parseGuidanceRecords(raw: string | null): GuidanceExamRecord[] {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "null");
  } catch {
    return [];
  }
  const exams = (value as { exams?: unknown } | null)?.exams;
  if (!Array.isArray(exams)) return [];
  const records: GuidanceExamRecord[] = [];
  const seen = new Set<string>();
  for (const item of exams as Record<string, unknown>[]) {
    if (!item || typeof item !== "object") continue;
    const { slug, name, at } = item;
    const tallies = parseGuidanceTallies(item.tallies);
    if (typeof slug !== "string" || !SLUG_RE.test(slug) || seen.has(slug)) continue;
    if (typeof name !== "string" || typeof at !== "number" || !Number.isFinite(at)) continue;
    if (!tallies || tallies.length === 0) continue;
    seen.add(slug);
    records.push({ slug, name: name.slice(0, 120), at, tallies });
  }
  return records.sort((a, b) => b.at - a.at).slice(0, GUIDANCE_LIMITS.examsMax);
}

/**
 * Denemenin sonucunu ekler. Aynı denemenin önceki sonucunun yerine geçer (baştan çözülen denemede son sonuç sayılır);
 * sınırı aşan en eski denemeler atılır.
 */
export function withGuidanceRecord(
  records: readonly GuidanceExamRecord[],
  record: GuidanceExamRecord,
): GuidanceExamRecord[] {
  return [record, ...records.filter((item) => item.slug !== record.slug)]
    .sort((a, b) => b.at - a.at)
    .slice(0, GUIDANCE_LIMITS.examsMax);
}

export function guidanceRecordsJson(records: readonly GuidanceExamRecord[]): string {
  return JSON.stringify({ exams: records });
}

const ITEM_KEY_RE = /^(?:note|video|quiz|book|link)-\d{1,12}$/;

/** "Tamamladım" işaretleri (guidanceItemKey). Bozuk kayıtlar atlanır. */
export function parseGuidanceDone(raw: string | null): Set<string> {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((key): key is string => typeof key === "string" && ITEM_KEY_RE.test(key)));
  } catch {
    return new Set();
  }
}

/** İşaretlerin saklanacak hâli: sınırı aşan en eski işaretler atılır. */
export function guidanceDoneJson(done: ReadonlySet<string>): string {
  return JSON.stringify([...done].slice(-GUIDANCE_LIMITS.doneMax));
}

// ---------------------------------------------------------------------------------------------------
// Toplam sayfası: istek ve yanıt

/** Toplam sayfasının isteği: denemelerin kısa adları ve toplanmış sayılar. */
export interface GuidanceTotalRequest {
  exams: string[];
  tallies: GuidanceTally[];
}

export function parseGuidanceTotalRequest(value: unknown): GuidanceTotalRequest | null {
  if (!value || typeof value !== "object") return null;
  const { exams, tallies } = value as Record<string, unknown>;
  if (!Array.isArray(exams) || exams.length > GUIDANCE_LIMITS.examsMax) return null;
  if (!exams.every((slug): slug is string => typeof slug === "string" && SLUG_RE.test(slug))) return null;
  const parsed = parseGuidanceTallies(tallies);
  return parsed ? { exams, tallies: parsed } : null;
}

/** Yanıt: analizin HTML'i ve hâlâ sitede olan denemelerin bugünkü adları (kısa ada göre). */
export interface GuidanceTotalResponse {
  html: string;
  exams: Record<string, string>;
}

export function isGuidanceTotalResponse(value: unknown): value is GuidanceTotalResponse {
  if (!value || typeof value !== "object") return false;
  const { html, exams } = value as Record<string, unknown>;
  return (
    typeof html === "string" &&
    Boolean(exams) &&
    typeof exams === "object" &&
    Object.values(exams as Record<string, unknown>).every((name) => typeof name === "string")
  );
}
