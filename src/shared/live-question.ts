// Canlı soru: yayın sırasında izleyicilere sorulan şıklı ya da açık uçlu soru. Aynı kod Worker'da (panel), sohbet
// odasında (src/chat/room.ts) ve tarayıcıda (src/client/live-question.ts) çalışır: soru türleri ve durumları,
// sorunun izleyiciye giden biçimi, yüzde hesabı ve panelde girilen sorunun denetimi. Yalnız saf işlevler içerir.
//
// Kurallar (depo sahibinin kararları):
//   * Bir yayında aynı anda tek soru yayında olur; yenisi yayınlanınca eskisi kapanır. Kapanan soru yeniden açılmaz.
//   * Her cihaz bir soruyu bir kez cevaplar. Şıklı soruda takma ad gerekmez (bot doğrulaması yeter); açık uçlu
//     cevap sohbette takma adla göründüğü için sohbete katılmak gerekir.
//   * İzleyici sonucu cevapladıktan sonra görür; soru kapanınca herkes görür. Yönetici her zaman görür.
//   * Doğru şık soru kapanmadan izleyiciye hiçbir yoldan gönderilmez.

export const QUESTION_KINDS = ["choice", "open"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  choice: "Şıklı",
  open: "Açık uçlu",
};

export const QUESTION_STATUSES = ["draft", "open", "closed"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const QUESTION_STATUS_LABELS: Record<QuestionStatus, string> = {
  draft: "Taslak",
  open: "Yayında",
  closed: "Kapandı",
};

export const OPTION_LETTERS = ["A", "B", "C", "D", "E"] as const;

export const QUESTION_LIMITS = {
  bodyMax: 300,
  optionMax: 120,
  optionsMin: 2,
  optionsMax: OPTION_LETTERS.length,
} as const;

/** Bot doğrulamasının (Turnstile) eylem adı ve cevaplamadan önceki doğrulama ucu. */
export const QUESTION_VERIFY_ACTION = "canli-soru";
export const QUESTION_VERIFY_PATH = "/api/canli-yayin/soru/dogrula";

export function isQuestionKind(value: unknown): value is QuestionKind {
  return typeof value === "string" && (QUESTION_KINDS as readonly string[]).includes(value);
}

export function isQuestionStatus(value: unknown): value is QuestionStatus {
  return typeof value === "string" && (QUESTION_STATUSES as readonly string[]).includes(value);
}

/** Toplu sonuç: şık başına cevap sayısı (açık uçlu soruda boş) ve toplam cevap. */
export interface QuestionTally {
  c: number[];
  n: number;
}

/**
 * Sorunun bağlantıdan giden hâli. Kısa alan adları bilinçlidir: aynı metin bin bağlantıya gider.
 * r: sonuç (izleyiciye yalnız soru kapanınca; yöneticiye her zaman). x: doğru şık (izleyiciye yalnız soru kapanınca
 * ve "Kapanınca doğru şıkkı göster" açıksa; yöneticiye her zaman). e: sorunun kendiliğinden kapanmasına kalan süre
 * (ms, çerçevenin gönderildiği an; yalnız süreli soru setinin yayındaki sorusunda, set duraklatılmamışken).
 */
export interface QuestionView {
  id: number;
  k: QuestionKind;
  b: string;
  o: string[];
  st: "open" | "closed";
  r?: QuestionTally;
  x?: number;
  e?: number;
}

/** Bu cihazın cevabı: hangi soru ve (şıklıda) hangi şık. */
export interface QuestionAnswerMark {
  id: number;
  ch?: number;
}

/** Yayın sayfasındaki soru kartında tarayıcının yazdığı yazılar (panelden değişir: Sayfa metinleri → Canlı soru). */
export interface QuestionCardTexts {
  answered: string;
  closed: string;
  correct: string;
  mine: string;
  total: string;
  hide: string;
  show: string;
}

/** Yalnız yöneticiye giden açık uçlu cevap ("Sadece yönetici" ve "Yorum kapalı" modlarında). */
export interface QuestionAnswer {
  n: string | null;
  b: string;
  at: number;
}

export function emptyTally(kind: QuestionKind, optionCount: number): QuestionTally {
  return { c: kind === "choice" ? new Array(optionCount).fill(0) : [], n: 0 };
}

/**
 * Şıkların yüzdeleri (tam sayı). Toplam 100 olsun diye en büyük kalan yöntemi kullanılır: önce aşağı yuvarlanır,
 * eksik kalan puanlar kesirli kısmı en büyük olan şıklara (eşitlikte öndeki şıkka) birer birer verilir. Hiç cevap
 * yoksa hepsi 0'dır.
 */
export function sharePercents(counts: readonly number[]): number[] {
  const safe = counts.map((count) => (Number.isFinite(count) && count > 0 ? Math.floor(count) : 0));
  const total = safe.reduce((sum, count) => sum + count, 0);
  if (total === 0) return safe.map(() => 0);
  const exact = safe.map((count) => (count * 100) / total);
  const shares = exact.map((value) => Math.floor(value));
  let missing = 100 - shares.reduce((sum, share) => sum + share, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (missing <= 0) break;
    shares[index] = (shares[index] ?? 0) + 1;
    missing -= 1;
  }
  return shares;
}

/** Şıkların hepsi yalnız kendi harfi mi ("A", "B" …): soru yayında ekranda gösteriliyordur, sitede harfler görünür. */
export function lettersOnly(options: readonly string[]): boolean {
  return (
    options.length > 0 &&
    options.every((option, index) => option.trim().toLocaleUpperCase("tr") === OPTION_LETTERS[index])
  );
}

/** Şıklı cevabın sohbette görünen metni: "B) şıkkın yazısı" (yalnız harfse "B"). */
export function choiceText(options: readonly string[], index: number): string {
  const letter = OPTION_LETTERS[index] ?? "?";
  return lettersOnly(options) ? letter : `${letter}) ${options[index] ?? ""}`;
}

// ---------------------------------------------------------------------------------------------------
// Panelde girilen soru

export interface QuestionInput {
  kind: string;
  body: string;
  options: string[];
  /** "" (belirtilmedi) ya da şıkkın harfi. */
  correct: string;
}

export interface QuestionValue {
  kind: QuestionKind;
  body: string;
  options: string[];
  correct: number | null;
}

/** Panelde girilen soruyu denetler. Alan adları formdakilerle aynıdır (tur, soru, sik_0…sik_4, dogru). */
export function validateQuestion(input: QuestionInput): {
  value: QuestionValue | null;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const kind = isQuestionKind(input.kind) ? input.kind : null;
  if (!kind) errors.tur = "Sorunun türünü seçin.";
  const body = input.body.trim();
  if (body === "") errors.soru = "Soruyu yazın.";
  else if ([...body].length > QUESTION_LIMITS.bodyMax) {
    errors.soru = `Soru en çok ${QUESTION_LIMITS.bodyMax} karakter olabilir.`;
  }

  let options: string[] = [];
  let correct: number | null = null;
  if (kind === "choice") {
    const raw = input.options.slice(0, QUESTION_LIMITS.optionsMax).map((option) => option.trim());
    const last = raw.reduce((found, option, index) => (option ? index : found), -1);
    options = raw.slice(0, last + 1);
    raw.forEach((option, index) => {
      if ([...option].length > QUESTION_LIMITS.optionMax) {
        errors[`sik_${index}`] = `Şık en çok ${QUESTION_LIMITS.optionMax} karakter olabilir.`;
      }
    });
    const gap = options.indexOf("");
    if (gap >= 0) {
      errors[`sik_${gap}`] = `${OPTION_LETTERS[gap]} şıkkı boş kalamaz: şıkları A'dan başlayarak sırayla yazın.`;
    } else if (options.length < QUESTION_LIMITS.optionsMin) {
      errors.sik_0 = `Şıklı soruda en az ${QUESTION_LIMITS.optionsMin} şık olmalı.`;
    }
    const seen = new Map<string, number>();
    options.forEach((option, index) => {
      if (!option) return;
      const key = option.toLocaleLowerCase("tr");
      const first = seen.get(key);
      if (first === undefined) seen.set(key, index);
      else errors[`sik_${index}`] ??= `Bu şık ${OPTION_LETTERS[first]} şıkkıyla aynı.`;
    });
    if (input.correct !== "") {
      const index = OPTION_LETTERS.indexOf(input.correct as (typeof OPTION_LETTERS)[number]);
      if (index < 0) errors.dogru = "Doğru şıkkı listeden seçin.";
      else if (index >= options.length)
        errors.dogru = `${input.correct} şıkkı yazılmadı; doğru şık yazılan şıklardan biri olmalı.`;
      else correct = index;
    }
  }

  if (Object.keys(errors).length > 0 || !kind) return { value: null, errors };
  return { value: { kind, body, options, correct }, errors };
}

/** Veritabanındaki şık listesi (JSON); bozuksa boş liste. */
export function parseOptions(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function isTally(value: unknown): value is QuestionTally {
  if (typeof value !== "object" || value === null) return false;
  const tally = value as Record<string, unknown>;
  return (
    Array.isArray(tally.c) &&
    tally.c.every((count) => Number.isSafeInteger(count) && (count as number) >= 0) &&
    Number.isSafeInteger(tally.n) &&
    (tally.n as number) >= 0
  );
}

/** Veritabanındaki toplu sonuç (JSON); yoksa ya da bozuksa null. */
export function parseTally(raw: unknown): QuestionTally | null {
  if (typeof raw !== "string" || raw === "") return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isTally(value) ? value : null;
  } catch {
    return null;
  }
}

export function isQuestionView(value: unknown): value is QuestionView {
  if (typeof value !== "object" || value === null) return false;
  const q = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(q.id) &&
    isQuestionKind(q.k) &&
    typeof q.b === "string" &&
    Array.isArray(q.o) &&
    q.o.every((option) => typeof option === "string") &&
    (q.st === "open" || q.st === "closed") &&
    (q.r === undefined || isTally(q.r)) &&
    (q.x === undefined || (Number.isSafeInteger(q.x) && (q.x as number) >= 0 && (q.x as number) < q.o.length)) &&
    (q.e === undefined || (typeof q.e === "number" && Number.isFinite(q.e) && q.e >= 0))
  );
}

export function isAnswerMark(value: unknown): value is QuestionAnswerMark {
  if (typeof value !== "object" || value === null) return false;
  const mark = value as Record<string, unknown>;
  return Number.isSafeInteger(mark.id) && (mark.ch === undefined || Number.isSafeInteger(mark.ch));
}

export function isQuestionAnswer(value: unknown): value is QuestionAnswer {
  if (typeof value !== "object" || value === null) return false;
  const answer = value as Record<string, unknown>;
  return (
    (answer.n === null || typeof answer.n === "string") && typeof answer.b === "string" && typeof answer.at === "number"
  );
}
