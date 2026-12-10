// Kendini Dene'nin saf kuralları: yazarak verilen cevabın karşılaştırılması, panelde girilen sorunun denetimi,
// sunucudan gelen sonucun ve sayfadaki yazıların denetimi, sonuç satırları, paneldeki istatistik özeti, panel metinleri
// ve KVKK varsayılan metni.
import { describe, expect, it } from "vitest";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import {
  filledOptions,
  isAcceptedAnswer,
  isQuizClientTexts,
  isQuizResult,
  normalizeAnswer,
  parseAccepted,
  QUIZ_CLIENT_TEXT_KEYS,
  type QuizCountsRow,
  type QuizQuestionInput,
  type QuizResult,
  questionAnchor,
  quizClientTexts,
  quizNumber,
  quizPath,
  quizStatsSummary,
  quizTotalLine,
  quizVerdict,
  validateQuizQuestion,
} from "../../src/shared/quiz.ts";

describe("yazarak verilen cevabın karşılaştırılması", () => {
  it("baştaki, sondaki ve aradaki fazla boşlukları, sondaki noktalamayı ve saran tırnakları yok sayar", () => {
    expect(normalizeAnswer("  birkaç   kitap.  ", false)).toBe("birkaç kitap");
    expect(normalizeAnswer("birkaç!", false)).toBe("birkaç");
    expect(normalizeAnswer("birkaç?", false)).toBe("birkaç");
    expect(normalizeAnswer("birkaç…", false)).toBe("birkaç");
    expect(normalizeAnswer("“birkaç”", false)).toBe("birkaç");
    expect(normalizeAnswer('"birkaç"', false)).toBe("birkaç");
    expect(normalizeAnswer("«birkaç»", false)).toBe("birkaç");
  });

  it("kesme işaretinin türlerini birleştirir ama kesme işaretini atmaz", () => {
    expect(normalizeAnswer("Ankara’ya", false)).toBe("ankara'ya");
    expect(normalizeAnswer("Ankara`ya", false)).toBe("ankara'ya");
    expect(normalizeAnswer("Ankaraya", false)).toBe("ankaraya");
    expect(isAcceptedAnswer("Ankara’ya", ["Ankara'ya"], false)).toBe(true);
    expect(isAcceptedAnswer("Ankaraya", ["Ankara'ya"], false)).toBe(false);
  });

  it("büyük/küçük harfi Türkçe kurala göre yok sayar (I/ı, İ/i)", () => {
    expect(normalizeAnswer("IŞIK", false)).toBe("ışık");
    expect(normalizeAnswer("İSTANBUL", false)).toBe("istanbul");
    expect(isAcceptedAnswer("ILIK", ["ılık"], false)).toBe(true);
    expect(isAcceptedAnswer("ILIK", ["ilik"], false)).toBe(false);
  });

  it("soruda ayrım istendiyse büyük/küçük harfe bakar", () => {
    expect(normalizeAnswer("Türkçe", true)).toBe("Türkçe");
    expect(isAcceptedAnswer("türkçe", ["Türkçe"], true)).toBe(false);
    expect(isAcceptedAnswer("Türkçe.", ["Türkçe"], true)).toBe(true);
  });

  it("şapkayı yazım kuralının parçası sayar", () => {
    expect(isAcceptedAnswer("hala", ["hâlâ"], false)).toBe(false);
    expect(isAcceptedAnswer("Hâlâ", ["hâlâ"], false)).toBe(true);
  });

  it("bitişik ve ayrı yazımı ayırır; boş cevap hiçbir zaman doğru değildir", () => {
    expect(isAcceptedAnswer("birkaç", ["birkaç"], false)).toBe(true);
    expect(isAcceptedAnswer("bir kaç", ["birkaç"], false)).toBe(false);
    expect(isAcceptedAnswer("   ", ["birkaç"], false)).toBe(false);
    expect(isAcceptedAnswer("...", ["..."], false)).toBe(false);
    expect(isAcceptedAnswer("birkaç", [], false)).toBe(false);
  });

  it("kabul edilen cevaplar satır satır okunur; boş satır ve tekrar atılır", () => {
    expect(parseAccepted("birkaç\n\n  birkaç  \nbirkaç  tane\r\n")).toEqual(["birkaç", "birkaç tane"]);
    expect(parseAccepted("")).toEqual([]);
  });

  it("dolu şıklar ilk boş şıkta biter", () => {
    expect(filledOptions(["a", " b ", "", "d", "e"])).toEqual(["a", "b"]);
    expect(filledOptions(["", "b"])).toEqual([]);
    expect(filledOptions(["a", "b", "c", "d", "e", "f"])).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("sayfa ve soru adresleri", () => {
    expect(quizPath("yazim-yanlisi")).toBe("/kendini-dene/yazim-yanlisi");
    expect(questionAnchor(12)).toBe("soru-12");
  });
});

describe("panelde girilen sorunun denetimi", () => {
  const choice = (overrides: Partial<QuizQuestionInput> = {}): QuizQuestionInput => ({
    kind: "choice",
    options: ["Herkeze", "Herkese", "", "", ""],
    correct: "B",
    accepted: "",
    explanation: "",
    ...overrides,
  });
  const text = (overrides: Partial<QuizQuestionInput> = {}): QuizQuestionInput => ({
    kind: "text",
    options: ["", "", "", "", ""],
    correct: "",
    accepted: "birkaç",
    explanation: "",
    ...overrides,
  });

  it("doğru girilmiş şıklı ve yazarak cevaplı soruda hata yok", () => {
    expect(validateQuizQuestion(choice())).toEqual({});
    expect(validateQuizQuestion(choice({ options: ["a", "b", "c", "d", "e"], correct: "E" }))).toEqual({});
    expect(validateQuizQuestion(text())).toEqual({});
    expect(validateQuizQuestion(text({ accepted: "", explanation: "Bitişik yazılır." }))).toEqual({});
  });

  it("şıklı soruda en az iki şık ve sırayla doldurulmuş şıklar ister", () => {
    expect(Object.keys(validateQuizQuestion(choice({ options: ["a", "", "", "", ""], correct: "A" })))).toEqual([
      "option_b",
    ]);
    expect(validateQuizQuestion(choice({ options: ["a", "b", "", "d", ""] })).option_c).toMatch(/sırayla/);
    expect(validateQuizQuestion(choice({ options: ["", "", "", "", ""], correct: "" }))).toMatchObject({
      option_a: expect.any(String),
      option_b: expect.any(String),
      correct: expect.any(String),
    });
  });

  it("doğru şık seçilmeli ve doldurulan şıklardan biri olmalı", () => {
    expect(validateQuizQuestion(choice({ correct: "" })).correct).toMatch(/Doğru şıkkı seçin/);
    expect(validateQuizQuestion(choice({ correct: "C" })).correct).toMatch(/doldurduğunuz şıklardan/);
    expect(validateQuizQuestion(choice({ correct: "F" })).correct).toMatch(/doldurduğunuz şıklardan/);
  });

  it("şıklı soruda kabul edilen cevap yazılamaz", () => {
    expect(validateQuizQuestion(choice({ accepted: "herkese" })).accepted).toMatch(/yalnız yazarak/);
  });

  it("yazarak cevaplı soruda şık ve doğru şık olmaz", () => {
    expect(validateQuizQuestion(text({ options: ["", "x", "", "", ""] })).option_b).toMatch(/şık olmaz/);
    expect(validateQuizQuestion(text({ correct: "A" })).correct).toMatch(/Kabul edilen cevaplar/);
  });

  it("yazarak cevaplı soruda kabul edilen cevap ya da açıklama gerekir", () => {
    expect(validateQuizQuestion(text({ accepted: " \n " })).accepted).toMatch(/en az bir kabul edilen cevap/);
  });
});

const sampleResult = (overrides: Partial<QuizResult> = {}): QuizResult => ({
  kind: "choice",
  reveal: "answer",
  choice: "A",
  correct: false,
  answer: "B",
  answerText: null,
  explanation: "<p>Açıklama</p>",
  stats: { counts: [3, 7], total: 10, correct: null },
  counted: true,
  repeat: false,
  ...overrides,
});

describe("sunucudan gelen sonucun denetimi", () => {
  it("doğru biçimdeki sonucu kabul eder", () => {
    expect(isQuizResult(sampleResult())).toBe(true);
    expect(isQuizResult(sampleResult({ reveal: "none", correct: null, answer: null, explanation: null }))).toBe(true);
    expect(isQuizResult(sampleResult({ kind: "text", choice: null, stats: null }))).toBe(true);
  });

  it("eksik ya da bozuk alanı olan sonucu reddeder", () => {
    const { repeat: _repeat, ...withoutRepeat } = sampleResult();
    expect(isQuizResult(withoutRepeat)).toBe(false);
    expect(isQuizResult(sampleResult({ choice: "F" as never }))).toBe(false);
    expect(isQuizResult(sampleResult({ reveal: "hepsi" as never }))).toBe(false);
    expect(isQuizResult(sampleResult({ stats: { counts: [-1, 2], total: 1, correct: null } }))).toBe(false);
    expect(isQuizResult(sampleResult({ stats: { counts: [1, 1, 1, 1, 1, 1], total: 6, correct: null } }))).toBe(false);
    expect(isQuizResult(sampleResult({ stats: { counts: [], total: 1.5, correct: null } }))).toBe(false);
    expect(isQuizResult(null)).toBe(false);
    expect(isQuizResult("sonuç")).toBe(false);
  });
});

describe("sayfadaki yazılar ve sonuç satırları", () => {
  const texts = DEFAULT_SETTINGS.quiz;

  it("betiğe giden yazılar ayarlardan seçilir ve doğrulanır", () => {
    const picked = quizClientTexts(texts);
    expect(Object.keys(picked).sort()).toEqual([...QUIZ_CLIENT_TEXT_KEYS].sort());
    for (const key of QUIZ_CLIENT_TEXT_KEYS) expect(picked[key]).toBe(texts[key]);
    expect(isQuizClientTexts(picked)).toBe(true);
    const { wrongText: _wrongText, ...missing } = picked;
    expect(isQuizClientTexts(missing)).toBe(false);
    expect(isQuizClientTexts({ ...picked, nextLabel: 3 })).toBe(false);
  });

  it("sonucun ilk satırı doğru, yanlış, kendin karşılaştır ya da cevabın alındı olur", () => {
    expect(quizVerdict(texts, { correct: true, kind: "choice", explanation: null })).toEqual({
      tone: "correct",
      text: texts.correctText,
    });
    expect(quizVerdict(texts, { correct: false, kind: "text", explanation: "<p>x</p>" })).toEqual({
      tone: "wrong",
      text: texts.wrongText,
    });
    expect(quizVerdict(texts, { correct: null, kind: "text", explanation: "<p>x</p>" })).toEqual({
      tone: "neutral",
      text: texts.selfCheckText,
    });
    expect(quizVerdict(texts, { correct: null, kind: "text", explanation: null }).text).toBe(texts.receivedText);
    expect(quizVerdict(texts, { correct: null, kind: "choice", explanation: "<p>x</p>" }).text).toBe(
      texts.receivedText,
    );
  });

  it("toplam satırı Türkçe sayı biçimiyle; doğru cevap oranı yalnız hesaplanabiliyorsa", () => {
    expect(quizNumber(1234)).toBe("1.234");
    expect(quizTotalLine(texts, { counts: [1, 2], total: 1234, correct: null })).toBe(`${texts.totalLabel}: 1.234`);
    expect(quizTotalLine(texts, { counts: [], total: 3, correct: 2 })).toBe(
      `${texts.totalLabel}: 3 · ${texts.correctRateLabel}: %67`,
    );
    expect(quizTotalLine(texts, { counts: [], total: 0, correct: 0 })).toBe(`${texts.totalLabel}: 0`);
  });
});

describe("paneldeki istatistik özeti", () => {
  const row = (overrides: Partial<QuizCountsRow> = {}): QuizCountsRow => ({
    kind: "choice",
    correct: "B",
    accepted: "",
    answer_count: 0,
    correct_count: 0,
    count_a: 1,
    count_b: 3,
    count_c: 0,
    count_d: 0,
    count_e: 0,
    option_a: "Herkeze",
    option_b: "Herkese",
    option_c: "",
    option_d: "",
    option_e: "",
    ...overrides,
  });

  it("şıklı soruda toplam dolu şıkların toplamı, oran şu anki doğru şıkkın payı", () => {
    expect(quizStatsSummary(row())).toEqual({ total: 4, correctRate: 75 });
    // Silinmiş bir şıkta kalan sayı toplama girmez.
    expect(quizStatsSummary(row({ count_d: 9 }))).toEqual({ total: 4, correctRate: 75 });
    expect(quizStatsSummary(row({ correct: "A" }))).toEqual({ total: 4, correctRate: 25 });
    expect(quizStatsSummary(row({ correct: "C" }))).toEqual({ total: 4, correctRate: null });
    expect(quizStatsSummary(row({ count_a: 0, count_b: 0 }))).toEqual({ total: 0, correctRate: null });
  });

  it("yazarak cevaplı soruda oran yalnız kabul edilen cevap varsa", () => {
    const text = row({ kind: "text", correct: null, option_a: "", option_b: "", answer_count: 8, correct_count: 6 });
    expect(quizStatsSummary({ ...text, accepted: "birkaç" })).toEqual({ total: 8, correctRate: 75 });
    expect(quizStatsSummary(text)).toEqual({ total: 8, correctRate: null });
    expect(quizStatsSummary({ ...text, accepted: "birkaç", answer_count: 0, correct_count: 0 })).toEqual({
      total: 0,
      correctRate: null,
    });
  });
});

describe("panelde düzenlenen Kendini Dene yazıları", () => {
  it("her yazı Sayfa metinleri → Kendini Dene formunda bir kez yer alır", () => {
    const form = findPageForm("kendini-dene");
    expect(form?.key).toBe("quiz");
    const names = (form?.fields ?? []).map((field) => field.name);
    expect([...names].sort()).toEqual(Object.keys(DEFAULT_SETTINGS.quiz).sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it("ana sayfadaki bandın yazıları Sayfa metinleri → Ana sayfa formunda", () => {
    const names = (findPageForm("ana-sayfa")?.fields ?? []).map((field) => field.name);
    expect(names).toEqual(expect.arrayContaining(["quizBandTitle", "quizBandText", "quizBandButton"]));
  });
});

describe("KVKK varsayılan metni", () => {
  const section = (number: number) =>
    DEFAULT_KVKK_MD.split(/\n## /).find((part) => part.startsWith(`${number}. `)) ?? "";

  it("Kendini Dene cevaplarını, amacını, saklama süresini ve tarayıcıdaki kaydı anlatır", () => {
    expect(section(2)).toContain("**Kendini Dene bölümünde:**");
    expect(section(2)).toContain(
      "yazdığınız metin yalnız doğru olup olmadığını belirlemek için kullanılır ve saklanmaz",
    );
    expect(section(3)).toMatch(/Kendini Dene bölümündeki sorulara verdiğiniz cevapların[^\n]*meşru menfaati/);
    expect(section(4)).toContain("Kendini Dene bölümündeki soruları cevaplamanız");
    expect(section(6)).toMatch(/Kendini Dene bölümündeki cevap kayıtları[^\n]*30 gün sonra silinir/);
    expect(section(6)).toMatch(/Aynı ağdan gelen cevapların günlük sayısı, IP adresi özetiyle[^\n]*ertesi gün silinir/);
    expect(section(6)).not.toMatch(/Kendini Dene[^\n]*IP adresi özetleriyle birlikte/);
    expect(section(7)).toContain("Kendini Dene bölümündeki cevaplarınız da");
  });
});
