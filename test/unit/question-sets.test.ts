// Soru setlerinin saf kuralları: setin sorusunun canlı soruya dönüşmesi, süren setin satırının çözülmesi, yöneticiye
// ve izleyiciye giden kalan süre, geri sayımın yazısı ve Canlı sohbet ekranındaki set kartının yazıları.
import { describe, expect, it } from "vitest";
import {
  formatCountdown,
  isLastPosition,
  isRunView,
  itemToQuestion,
  type QuestionRun,
  questionTimeLeft,
  runPositionText,
  runStateText,
  runView,
  type SetItemRow,
  setTimingLabel,
  toQuestionRun,
} from "../../src/shared/question-sets.ts";

function item(fields: Partial<SetItemRow>): SetItemRow {
  return {
    id: 1,
    kind: "choice",
    body: "Soru",
    option_a: "",
    option_b: "",
    option_c: "",
    option_d: "",
    option_e: "",
    correct: null,
    ...fields,
  };
}

describe("setin sorusu canlı soruya dönüşür", () => {
  it("şıklı soru: boşluklar kırpılır, sondaki boş şıklar atılır, doğru şık harften sıraya çevrilir", () => {
    expect(itemToQuestion(item({ body: "  Hangisi?  ", option_a: " Bir ", option_b: "İki", correct: "B" }))).toEqual({
      kind: "choice",
      body: "Hangisi?",
      options: ["Bir", "İki"],
      correct: 1,
    });
    expect(itemToQuestion(item({ option_a: "A", option_b: "B", option_c: "C" }))?.correct).toBeNull();
  });

  it("açık uçlu soruda şık ve doğru şık yok sayılır", () => {
    expect(itemToQuestion(item({ kind: "open", option_a: "Bir", correct: "A" }))).toEqual({
      kind: "open",
      body: "Soru",
      options: [],
      correct: null,
    });
  });

  it("bozuk satır (elle yazılmış) atlanır: boş ya da uzun soru, arada boş şık, tek şık, bilinmeyen tür", () => {
    expect(itemToQuestion(item({ body: "   ", kind: "open" }))).toBeNull();
    expect(itemToQuestion(item({ body: "ş".repeat(301), kind: "open" }))).toBeNull();
    expect(itemToQuestion(item({ body: "ş".repeat(300), kind: "open" }))).not.toBeNull();
    expect(itemToQuestion(item({ option_a: "Bir", option_c: "Üç" }))).toBeNull();
    expect(itemToQuestion(item({ option_a: "Bir" }))).toBeNull();
    expect(itemToQuestion(item({ kind: "anket", option_a: "Bir", option_b: "İki" }))).toBeNull();
    // Doğru şık yazılmamış bir şıkkı gösteriyorsa belirtilmemiş sayılır.
    expect(itemToQuestion(item({ option_a: "Bir", option_b: "İki", correct: "D" }))?.correct).toBeNull();
  });
});

describe("süren set", () => {
  const row = {
    stream_id: 4,
    set_id: 2,
    set_name: "Paragraf",
    items: "[11, 12, 13]",
    position: 1,
    question_id: 40,
    question_seconds: 30,
    result_seconds: 10,
    phase: "asking",
    due_at: "2026-12-10T12:00:30.000Z",
    paused_ms: null,
    updated_at: "2026-12-10T12:00:00.000Z",
  };
  const run = toQuestionRun(row) as QuestionRun;
  const now = Date.parse("2026-12-10T12:00:10.000Z");

  it("satır çözülür", () => {
    expect(run).toEqual({
      streamId: 4,
      setId: 2,
      setName: "Paragraf",
      items: [11, 12, 13],
      position: 1,
      questionId: 40,
      questionSeconds: 30,
      resultSeconds: 10,
      phase: "asking",
      dueAt: Date.parse("2026-12-10T12:00:30.000Z"),
      pausedMs: null,
      version: "2026-12-10T12:00:00.000Z",
    });
    expect(toQuestionRun({ ...row, set_id: null, question_seconds: null, due_at: null })).toMatchObject({
      setId: null,
      questionSeconds: null,
      dueAt: null,
    });
    expect(isLastPosition(run)).toBe(false);
    expect(isLastPosition({ items: [1, 2], position: 1 })).toBe(true);
  });

  it("bozuk satır set yokmuş gibi işlenir; yer listenin dışındaysa son soruya iner", () => {
    for (const bad of [
      { ...row, items: "bozuk" },
      { ...row, items: "{}" },
      { ...row, items: "[]" },
      { ...row, phase: "bekliyor" },
      { ...row, position: -1 },
      { ...row, stream_id: null },
    ]) {
      expect(toQuestionRun(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(toQuestionRun(null)).toBeNull();
    expect(toQuestionRun({ ...row, position: 9 })?.position).toBe(2);
    expect(toQuestionRun({ ...row, paused_ms: -5 })?.pausedMs).toBeNull();
    expect(toQuestionRun({ ...row, items: '[11, "x", 0, 12]' })?.items).toEqual([11, 12]);
  });

  it("yöneticiye giden hâli: sıra 1'den, kalan süre; duraklatılmışsa saklanan süre", () => {
    expect(runView(run, now)).toEqual({
      n: "Paragraf",
      p: 2,
      of: 3,
      ph: "asking",
      left: 20_000,
      pz: false,
      qs: 30,
      rs: 10,
      v: "2026-12-10T12:00:00.000Z",
    });
    expect(runView({ ...run, dueAt: null, pausedMs: 7_000 }, now)).toMatchObject({ left: 7_000, pz: true });
    expect(runView({ ...run, questionSeconds: null, dueAt: null }, now).left).toBeNull();
    // Süresi geçmiş adım (zamanlayıcı birazdan atar) eksi süre göstermez.
    expect(runView(run, now + 60_000).left).toBe(0);
    expect(isRunView(runView(run, now))).toBe(true);
  });

  it("bağlantıdan gelen set verisi denetlenir", () => {
    const view = runView(run, now);
    for (const bad of [
      { ...view, p: 0 },
      { ...view, p: 4 },
      { ...view, ph: "bekliyor" },
      { ...view, left: -1 },
      { ...view, left: "10" },
      { ...view, pz: "hayır" },
      { ...view, qs: 1.5 },
      { ...view, v: 1 },
      null,
    ]) {
      expect(isRunView(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(isRunView({ ...view, left: null, qs: null })).toBe(true);
  });

  it("izleyicinin geri sayımı yalnız süreli setin yayındaki sorusu için ve set duraklatılmamışken", () => {
    expect(questionTimeLeft(run, 40, now)).toBe(20_000);
    expect(questionTimeLeft(run, 41, now)).toBeNull();
    expect(questionTimeLeft({ ...run, phase: "showing" }, 40, now)).toBeNull();
    expect(questionTimeLeft({ ...run, dueAt: null, pausedMs: 5_000 }, 40, now)).toBeNull();
    expect(questionTimeLeft(null, 40, now)).toBeNull();
    expect(questionTimeLeft(run, 40, now + 60_000)).toBe(0);
  });
});

describe("yazılar", () => {
  it("geri sayım dakika:saniye; kalan kesir yukarı yuvarlanır (sıfır gelince soru kapanır)", () => {
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(-500)).toBe("0:00");
    expect(formatCountdown(1)).toBe("0:01");
    expect(formatCountdown(9_000)).toBe("0:09");
    expect(formatCountdown(59_001)).toBe("1:00");
    expect(formatCountdown(65_000)).toBe("1:05");
    expect(formatCountdown(600_000)).toBe("10:00");
  });

  it("setin verilişi", () => {
    expect(setTimingLabel(null, 10)).toBe("Düğmeyle");
    expect(setTimingLabel(30, 10)).toBe("Süreli: soru 30 sn, sonuç 10 sn");
    expect(setTimingLabel(30, 0)).toBe("Süreli: soru 30 sn");
  });

  it("Canlı sohbet ekranındaki set kartı: sıra ve durum", () => {
    const view = { p: 2, of: 5, ph: "asking" as const, pz: false, qs: 30 };
    expect(runPositionText(view)).toBe("Soru 2/5");
    expect(runStateText({ ...view, qs: null }, null)).toBe("Sıradaki soruyu “Sıradaki soru” düğmesiyle verirsiniz.");
    expect(runStateText({ ...view, qs: null, p: 5 }, null)).toBe("Son soru: soruyu kapatınca set biter.");
    expect(runStateText(view, 42_000)).toBe("Soru 0:42 sonra kapanacak.");
    expect(runStateText({ ...view, p: 5 }, 9_000)).toBe("Son soru 0:09 sonra kapanacak; ardından set biter.");
    expect(runStateText({ ...view, ph: "showing" }, 8_000)).toBe("Sonuç gösteriliyor; sıradaki soru 0:08 sonra.");
    expect(runStateText({ ...view, pz: true }, 75_000)).toBe("Duraklatıldı (kalan 1:15).");
  });
});
