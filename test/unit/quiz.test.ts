// Kendini Dene'nin saf kuralları: yazarak verilen cevabın karşılaştırılması, panelde girilen sorunun denetimi,
// sunucudan gelen sonucun ve sayfadaki yazıların denetimi, sonuç satırları, alıştırmanın sonucu (başarı yüzdesi,
// herkesin ortalaması), deneme sınavının puanı, neti ve kalan süresi, sonucun zamanı ve sonuç bağlantısı, paneldeki
// istatistik özeti, panel metinleri ve KVKK varsayılan metni.
import { describe, expect, it } from "vitest";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import {
  EXAM_FIELD_RE,
  EXAM_LINK_PREFIX,
  examFieldName,
  examLinkHash,
  examPath,
  examResultsOpen,
  filledOptions,
  isAcceptedAnswer,
  isQuizClientTexts,
  isQuizExamPending,
  isQuizExamResult,
  isQuizMode,
  isQuizResult,
  isQuizSummary,
  normalizeAnswer,
  parseAccepted,
  parseExamLinkHash,
  practiceSummaryPath,
  QUIZ_CLIENT_TEXT_KEYS,
  QUIZ_LIMITS,
  type QuizCountsRow,
  type QuizExamItem,
  type QuizQuestionInput,
  type QuizResult,
  type QuizSummaryItem,
  questionAnchor,
  quizAnsweredLine,
  quizAverage,
  quizCardText,
  quizClientTexts,
  quizClock,
  quizExamVerdict,
  quizMarkLabel,
  quizMarkState,
  quizNet,
  quizNumber,
  quizPath,
  quizPercent,
  quizScore,
  quizScoreItems,
  quizStatsSummary,
  quizSuccess,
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

describe("kategorinin kısa açıklaması", () => {
  it("kartta yalnız ilk satır görünür; tek satırlık açıklama olduğu gibi kalır", () => {
    expect(quizCardText("Tabelalar ve ilanlar.")).toBe("Tabelalar ve ilanlar.");
    expect(quizCardText("Tabelalar ve ilanlar.\nGörsellerin bir bölümü temsilîdir.")).toBe("Tabelalar ve ilanlar.");
    expect(quizCardText("\n  Tabelalar.  \r\nNot.")).toBe("Tabelalar.");
    expect(quizCardText("")).toBe("");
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

describe("alıştırmanın sonucu", () => {
  const summaryItem = (overrides: Partial<QuizSummaryItem> = {}): QuizSummaryItem => ({
    id: 3,
    correct: false,
    answer: "B",
    answerText: null,
    ...overrides,
  });

  it("sonucun adresi kategorinin altındadır", () => {
    expect(practiceSummaryPath("yazim-yanlislari")).toBe("/kendini-dene/yazim-yanlislari/sonuc");
  });

  it("yüzde tam sayıya yuvarlanır; payda sıfırsa yoktur", () => {
    expect(quizPercent(1, 3)).toBe(33);
    expect(quizPercent(2, 3)).toBe(67);
    expect(quizPercent(0, 4)).toBe(0);
    expect(quizPercent(4, 4)).toBe(100);
    expect(quizPercent(0, 0)).toBeNull();
  });

  it("başarı yüzdesi bütün sorulara oranlanır: boş bırakılan soru düşürür, değerlendirilemeyen hesaba girmez", () => {
    expect(quizSuccess({ correct: 14, total: 20, ungraded: 0 })).toBe(70);
    const result = (correct: boolean | null) => ({ correct, reveal: "answer" as const });
    const score = quizScore({
      penalty: false,
      items: [
        { answered: true, result: result(true) },
        { answered: true, result: result(false) },
        { answered: false, result: result(null) },
        { answered: true, result: result(null) },
      ],
    });
    expect(score).toMatchObject({ total: 4, correct: 1, wrong: 1, blank: 1, ungraded: 1, net: null });
    expect(quizSuccess(score)).toBe(33);
    // Yalnız otomatik değerlendirilemeyen sorular varsa yüzde yoktur.
    expect(quizSuccess({ correct: 0, total: 2, ungraded: 2 })).toBeNull();
  });

  it("herkesin ortalaması: her soru eşit sayılır, cevabı olmayan ve değerlendirilemeyen sorular atlanır", () => {
    // İlk soruyu 100 kişi, ikinciyi 2 kişi çözdü: ortalama %50 ile %100'ün ortasıdır.
    expect(
      quizAverage([
        { total: 100, correct: 50 },
        { total: 2, correct: 2 },
      ]),
    ).toBe(75);
    expect(
      quizAverage([
        { total: 4, correct: 1 },
        { total: 0, correct: 0 },
        { total: 9, correct: null },
      ]),
    ).toBe(25);
    expect(quizAverage([{ total: 3, correct: 0 }])).toBe(0);
    expect(quizAverage([{ total: 0, correct: 0 }])).toBeNull();
    expect(quizAverage([])).toBeNull();
  });

  it("sunucudan gelen sonuç doğrulanır", () => {
    expect(isQuizSummary({ items: [summaryItem()], average: 64 })).toBe(true);
    expect(isQuizSummary({ items: [], average: null })).toBe(true);
    expect(
      isQuizSummary({ items: [summaryItem({ correct: null, answer: null, answerText: "birkaç" })], average: 0 }),
    ).toBe(true);
    for (const average of [-1, 101, 12.5, "64", undefined]) {
      expect(isQuizSummary({ items: [], average }), String(average)).toBe(false);
    }
    expect(isQuizSummary({ average: 64 })).toBe(false);
    expect(isQuizSummary({ items: [summaryItem({ id: 0 })], average: null })).toBe(false);
    expect(isQuizSummary({ items: [summaryItem({ id: "3" as never })], average: null })).toBe(false);
    expect(isQuizSummary({ items: [summaryItem({ correct: "evet" as never })], average: null })).toBe(false);
    expect(isQuizSummary({ items: [summaryItem({ answer: "F" as never })], average: null })).toBe(false);
    expect(isQuizSummary({ items: [summaryItem({ answerText: 5 as never })], average: null })).toBe(false);
    expect(isQuizSummary({ items: [null], average: null })).toBe(false);
    expect(isQuizSummary(null)).toBe(false);
  });
});

describe("deneme sınavı", () => {
  const texts = DEFAULT_SETTINGS.quiz;
  /** Sınavda bir soru: cevaplandıysa seçilen şık A; doğru mu bilgisi sonuçtan. */
  const item = (id: number, answered: boolean, overrides: Partial<QuizResult> = {}): QuizExamItem => ({
    id,
    answered,
    result: sampleResult({ choice: answered ? "A" : null, correct: null, ...overrides }),
  });

  it("türler, sınavın adresi ve formdaki alan adları", () => {
    expect(isQuizMode("practice")).toBe(true);
    expect(isQuizMode("exam")).toBe(true);
    expect(isQuizMode("sinav")).toBe(false);
    expect(examPath("yazim-kurallari")).toBe("/kendini-dene/yazim-kurallari/sinav");
    expect(examFieldName("choice", 12)).toBe("secim-12");
    expect(examFieldName("text", "7")).toBe("cevap-7");
    expect(EXAM_FIELD_RE.exec("secim-12")?.slice(1)).toEqual(["secim", "12"]);
    expect(EXAM_FIELD_RE.exec("cevap-7")?.slice(1)).toEqual(["cevap", "7"]);
    for (const name of ["secim", "secim-", "secim-1a", "secim-1234567890123", "cevap-12 ", "isim-1"]) {
      expect(EXAM_FIELD_RE.test(name), name).toBe(false);
    }
  });

  it("puan: doğru, yanlış, boş ve değerlendirilmeyen; net yalnız 4 yanlış 1 doğruyu götürürse", () => {
    const items = [
      item(1, true, { correct: true }),
      item(2, true, { correct: true }),
      item(3, true, { correct: false }),
      item(4, false),
      // Kabul edilen cevabı girilmemiş açık uçlu soru: cevaplandı ama değerlendirilmedi.
      item(5, true, { kind: "text", choice: null, correct: null }),
    ];
    expect(quizScore({ penalty: true, items })).toEqual({
      total: 5,
      answered: 4,
      correct: 2,
      wrong: 1,
      blank: 1,
      ungraded: 1,
      graded: true,
      net: 1.75,
    });
    expect(quizScore({ penalty: false, items }).net).toBeNull();
    // Net eksiye düşebilir; hiç cevap yoksa sıfırdır.
    expect(quizScore({ penalty: true, items: [item(1, true, { correct: false })] }).net).toBe(-0.25);
    expect(quizScore({ penalty: true, items: [item(1, false)] })).toMatchObject({ blank: 1, net: 0 });
    expect(quizScore({ penalty: true, items: [] })).toMatchObject({ total: 0, graded: false, net: null });
  });

  it("sonuç gösterilmeyen kategoride puan yok; yalnız cevaplanan soru sayısı", () => {
    const hidden = { reveal: "none" as const, correct: null, answer: null, explanation: null };
    const score = quizScore({ penalty: true, items: [item(1, true, hidden), item(2, false, hidden)] });
    expect(score).toMatchObject({ answered: 1, blank: 1, ungraded: 0, graded: false, net: null });
    expect(quizAnsweredLine(texts, score)).toBe(`1 / 2 ${texts.answeredLabel}`);
  });

  it("sonucun sayıları sırayla: doğru, yanlış, boş, (varsa) değerlendirilmeyen ve (açıksa) net", () => {
    const items = [item(1, true, { correct: true }), item(2, true, { correct: false }), item(3, false)];
    expect(quizScoreItems(texts, quizScore({ penalty: false, items }))).toEqual([
      { key: "correct", label: texts.correctCountLabel, value: "1" },
      { key: "wrong", label: texts.wrongCountLabel, value: "1" },
      { key: "blank", label: texts.blankCountLabel, value: "1" },
    ]);
    const withText = [...items, item(4, true, { kind: "text", choice: null, correct: null })];
    expect(
      quizScoreItems(texts, quizScore({ penalty: true, items: withText })).map((entry) => [entry.key, entry.value]),
    ).toEqual([
      ["correct", "1"],
      ["wrong", "1"],
      ["blank", "1"],
      ["ungraded", "1"],
      ["net", "0,75"],
    ]);
  });

  it("net Türkçe biçimde: virgüllü, en çok iki basamak", () => {
    expect(quizNet(9.25)).toBe("9,25");
    expect(quizNet(10)).toBe("10");
    expect(quizNet(-0.5)).toBe("-0,5");
    expect(quizNet(1234.75)).toBe("1.234,75");
    expect(quizNet(0)).toBe("0");
  });

  it("kalan süre: dakika ve saniye, bir saatten uzunsa saat de; yukarı yuvarlanır, eksiye düşmez", () => {
    expect(quizClock(5 * 60_000)).toBe("5:00");
    expect(quizClock(59_001)).toBe("1:00");
    expect(quizClock(59_000)).toBe("0:59");
    expect(quizClock(1)).toBe("0:01");
    expect(quizClock(0)).toBe("0:00");
    expect(quizClock(-5_000)).toBe("0:00");
    expect(quizClock(12 * 60_000 + 34_000)).toBe("12:34");
    expect(quizClock(65 * 60_000 + 9_000)).toBe("1:05:09");
    expect(quizClock(300 * 60_000)).toBe("5:00:00");
  });

  it("sorunun sonucunun ilk satırı ve sonuç özetindeki numaranın durumu", () => {
    expect(quizExamVerdict(texts, item(1, false, { correct: null }))).toEqual({
      tone: "neutral",
      text: texts.unansweredLabel,
    });
    expect(quizExamVerdict(texts, item(1, true, { correct: true }))).toEqual({
      tone: "correct",
      text: texts.correctText,
    });
    expect(quizMarkState(false, null)).toBe("none");
    expect(quizMarkState(true, true)).toBe("correct");
    expect(quizMarkState(true, false)).toBe("wrong");
    expect(quizMarkState(true, null)).toBe("answered");
    expect(quizMarkLabel(texts, "correct")).toBe(texts.correctText);
    expect(quizMarkLabel(texts, "wrong")).toBe(texts.wrongText);
    expect(quizMarkLabel(texts, "answered")).toBe(texts.receivedText);
    expect(quizMarkLabel(texts, "none")).toBe(texts.unansweredLabel);
  });

  it("sunucudan gelen sınav sonucu doğrulanır", () => {
    const valid = { penalty: true, items: [item(3, true, { correct: true }), item(9, false)] };
    expect(isQuizExamResult(valid)).toBe(true);
    expect(isQuizExamResult({ penalty: false, items: [] })).toBe(true);
    expect(isQuizExamResult({ ...valid, penalty: "evet" })).toBe(false);
    expect(isQuizExamResult({ penalty: true })).toBe(false);
    expect(isQuizExamResult({ penalty: true, items: [{ ...item(3, true), id: 0 }] })).toBe(false);
    expect(isQuizExamResult({ penalty: true, items: [{ ...item(3, true), id: "3" }] })).toBe(false);
    expect(isQuizExamResult({ penalty: true, items: [{ ...item(3, true), answered: 1 }] })).toBe(false);
    expect(isQuizExamResult({ penalty: true, items: [{ id: 3, answered: true, result: {} }] })).toBe(false);
    expect(isQuizExamResult(null)).toBe(false);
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

describe("deneme sınavında sonucun zamanı ve sonuç bağlantısı", () => {
  const NOW = Date.parse("2026-12-14T17:00:00.000Z");

  it("sonuç, zaman girilmemişse hep, girilmişse zaman gelince açıktır", () => {
    expect(examResultsOpen(null, NOW)).toBe(true);
    expect(examResultsOpen("2026-12-14T17:00:00.001Z", NOW)).toBe(false);
    expect(examResultsOpen("2026-12-14T17:00:00.000Z", NOW)).toBe(true);
    expect(examResultsOpen("2026-12-14T16:59:59.999Z", NOW)).toBe(true);
    // Okunamayan zaman (panel kaydetmez) sonucu kapatmaz.
    expect(examResultsOpen("yarın", NOW)).toBe(true);
  });

  it("sonuç henüz açılmadı yanıtında yalnız zaman vardır", () => {
    const pending = { pending: true, resultsAt: "2026-12-14T17:00:00.000Z", resultsAtText: "14 Aralık 2026 Pazartesi" };
    expect(isQuizExamPending(pending)).toBe(true);
    expect(isQuizExamPending({ ...pending, pending: false })).toBe(false);
    expect(isQuizExamPending({ ...pending, resultsAt: null })).toBe(false);
    expect(isQuizExamPending({ ...pending, resultsAtText: "a".repeat(121) })).toBe(false);
    expect(isQuizExamPending({ penalty: false, items: [] })).toBe(false);
    expect(isQuizExamPending(null)).toBe(false);
  });

  it("sonuç bağlantısı soruların sırasını ve cevapları taşır; boş bırakılan soru sırada kalır", () => {
    const hash = examLinkHash([
      { id: 12, kind: "choice", choice: "C", text: null },
      { id: 7, kind: "text", choice: null, text: "  Herkes & bir kaç = 100% #doğru  " },
      { id: 3, kind: "choice", choice: null, text: null },
      { id: 40, kind: "text", choice: null, text: "   " },
    ]);
    expect(hash.startsWith(EXAM_LINK_PREFIX)).toBe(true);
    // Sonuç bağlantısının # sonrasında başka bir # ya da boşluk yoktur (bağlantı tek parça kopyalanır).
    expect(hash.slice(1)).not.toMatch(/[#\s]/);
    expect(parseExamLinkHash(hash)).toEqual({
      order: ["12", "7", "3", "40"],
      answers: { "12": { c: "C", t: null }, "7": { c: null, t: "Herkes & bir kaç = 100% #doğru" } },
    });
    // Yazılan cevap en çok textAnswerMax karakterle bağlantıya girer.
    const long = examLinkHash([
      { id: 5, kind: "text", choice: null, text: "a".repeat(QUIZ_LIMITS.textAnswerMax + 20) },
    ]);
    expect(parseExamLinkHash(long)?.answers["5"]?.t).toHaveLength(QUIZ_LIMITS.textAnswerMax);
  });

  it("bozuk ya da başka bir # bağlantısı sonuç bağlantısı sayılmaz", () => {
    expect(parseExamLinkHash("")).toBeNull();
    expect(parseExamLinkHash("#sonuc")).toBeNull();
    expect(parseExamLinkHash("#soru-12")).toBeNull();
    expect(parseExamLinkHash(EXAM_LINK_PREFIX)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}secim-1=F`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}secim-1=a`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}secim-1=A&secim-1=B`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}soru-1=A`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}secim-x=A`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}cevap-1=${"a".repeat(QUIZ_LIMITS.textAnswerMax + 1)}`)).toBeNull();
    expect(parseExamLinkHash(`${EXAM_LINK_PREFIX}secim-1=A&cevap-2=`)).toEqual({
      order: ["1", "2"],
      answers: { "1": { c: "A", t: null } },
    });
  });
});
