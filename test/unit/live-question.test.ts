// Canlı sorunun saf kuralları: yüzde hesabı, şıkların sohbetteki yazısı, panelde girilen sorunun denetimi,
// veritabanındaki ve bağlantıdan gelen verinin denetimi, cevap çerçeveleri, hata açıklamaları ve panel metinleri.
import { describe, expect, it } from "vitest";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import { toLiveQuestion } from "../../src/data/live-questions.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { questionLabel } from "../../src/services/live-questions.ts";
import {
  ANSWER_ERROR_MESSAGES,
  answerErrorText,
  CHAT_ERROR_MESSAGES,
  parseClientFrame,
  parseServerFrame,
} from "../../src/shared/chat.ts";
import { CONSENT_VERSION, LIMITS } from "../../src/shared/limits.ts";
import {
  choiceText,
  emptyTally,
  isAnswerMark,
  isQuestionAnswer,
  isQuestionView,
  isTally,
  lettersOnly,
  parseOptions,
  parseTally,
  QUESTION_KIND_LABELS,
  QUESTION_KINDS,
  QUESTION_LIMITS,
  QUESTION_STATUS_LABELS,
  QUESTION_STATUSES,
  sharePercents,
  validateQuestion,
} from "../../src/shared/live-question.ts";

describe("şıkların yüzdeleri", () => {
  it("hiç cevap yoksa hepsi 0", () => {
    expect(sharePercents([0, 0, 0])).toEqual([0, 0, 0]);
    expect(sharePercents([])).toEqual([]);
  });

  it("toplam her zaman 100; eksik puan kesri en büyük olana, eşitlikte öndeki şıkka gider", () => {
    expect(sharePercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(sharePercents([2, 1])).toEqual([67, 33]);
    expect(sharePercents([1, 2])).toEqual([33, 67]);
    expect(sharePercents([5, 0, 0, 0])).toEqual([100, 0, 0, 0]);
    expect(sharePercents([1, 1, 1, 1, 1, 1, 1])).toEqual([15, 15, 14, 14, 14, 14, 14]);
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 200; round++) {
      const counts = Array.from({ length: 2 + Math.floor(random() * 4) }, () => Math.floor(random() * 1000));
      if (Math.max(...counts) === 0) counts[0] = 1;
      const shares = sharePercents(counts);
      expect(
        shares.reduce((sum, share) => sum + share, 0),
        counts.join(","),
      ).toBe(100);
      const total = counts.reduce((sum, count) => sum + count, 0);
      counts.forEach((count, index) => {
        expect(Math.abs((shares[index] ?? 0) - (count * 100) / total)).toBeLessThan(1);
      });
    }
  });

  it("bozuk sayılar (eksi, kesirli, sayı olmayan) sıfır ya da aşağı yuvarlanmış sayılır", () => {
    expect(sharePercents([-3, 1])).toEqual([0, 100]);
    expect(sharePercents([Number.NaN, 1.9, 1])).toEqual([0, 50, 50]);
    expect(sharePercents([Number.POSITIVE_INFINITY, 1])).toEqual([0, 100]);
  });
});

describe("şıkların yazısı", () => {
  it("şıklar yalnız sırasıyla harflerse (soru ekranda gösteriliyorsa) harf görünür", () => {
    expect(lettersOnly(["A", "B", "C"])).toBe(true);
    expect(lettersOnly([" a", "b ", "c", "d", "e"])).toBe(true);
    expect(lettersOnly(["A", "C"])).toBe(false);
    expect(lettersOnly(["A", "B) iki"])).toBe(false);
    expect(lettersOnly([])).toBe(false);
  });

  it("sohbete düşen şıklı cevap harf ve şıkkın yazısıdır; yalnız harfli soruda yalnız harf", () => {
    const options = ["Değerini yitirmek", "Gözden düşmek", "Önem kazanmak"];
    expect(choiceText(options, 0)).toBe("A) Değerini yitirmek");
    expect(choiceText(options, 2)).toBe("C) Önem kazanmak");
    expect(choiceText(["A", "B", "C", "D"], 1)).toBe("B");
  });

  it("boş sonuç şık sayısı kadar sıfırdır; açık uçlu soruda şık sayısı yoktur", () => {
    expect(emptyTally("choice", 3)).toEqual({ c: [0, 0, 0], n: 0 });
    expect(emptyTally("open", 3)).toEqual({ c: [], n: 0 });
  });
});

describe("panelde girilen soru", () => {
  const choice = (options: string[], correct = "", body = "Altı çizili sözün anlamı nedir?") =>
    validateQuestion({ kind: "choice", body, options, correct });

  it("şıklı soru: boşluklar kırpılır, sondaki boş şıklar atılır, doğru şık harften sıraya çevrilir", () => {
    const result = choice(["  Birinci ", "İkinci", "Üçüncü", "", ""], "B", "  Soru metni  ");
    expect(result.errors).toEqual({});
    expect(result.value).toEqual({
      kind: "choice",
      body: "Soru metni",
      options: ["Birinci", "İkinci", "Üçüncü"],
      correct: 1,
    });
    expect(choice(["Bir", "İki"]).value?.correct).toBeNull();
  });

  it("açık uçlu soruda şıklar ve doğru şık yok sayılır", () => {
    const result = validateQuestion({ kind: "open", body: "Ne düşünüyorsun?", options: ["A", "B"], correct: "A" });
    expect(result.errors).toEqual({});
    expect(result.value).toEqual({ kind: "open", body: "Ne düşünüyorsun?", options: [], correct: null });
  });

  it("tür ve soru zorunludur; soru en çok 300 karakterdir (harf sayısıyla)", () => {
    expect(validateQuestion({ kind: "anket", body: "Soru", options: [], correct: "" }).errors).toEqual({
      tur: "Sorunun türünü seçin.",
    });
    expect(validateQuestion({ kind: "open", body: "   ", options: [], correct: "" }).errors.soru).toBe("Soruyu yazın.");
    const limit = QUESTION_LIMITS.bodyMax;
    expect(validateQuestion({ kind: "open", body: "ş".repeat(limit), options: [], correct: "" }).value).not.toBeNull();
    const long = validateQuestion({ kind: "open", body: "ş".repeat(limit + 1), options: [], correct: "" });
    expect(long.value).toBeNull();
    expect(long.errors.soru).toBe(`Soru en çok ${limit} karakter olabilir.`);
  });

  it("şıklar A'dan başlayarak arada boşluk bırakmadan yazılır; en az iki şık olmalı", () => {
    expect(choice(["Bir", "", "Üç"]).errors).toEqual({
      sik_1: "B şıkkı boş kalamaz: şıkları A'dan başlayarak sırayla yazın.",
    });
    expect(choice(["", "İki"]).errors.sik_0).toBe("A şıkkı boş kalamaz: şıkları A'dan başlayarak sırayla yazın.");
    expect(choice(["Bir"]).errors).toEqual({ sik_0: "Şıklı soruda en az 2 şık olmalı." });
    expect(choice([]).errors).toEqual({ sik_0: "Şıklı soruda en az 2 şık olmalı." });
  });

  it("aynı şık iki kez yazılamaz (büyük-küçük harf Türkçe kurallarıyla karşılaştırılır)", () => {
    expect(choice(["İstanbul", "Ankara", "istanbul"]).errors).toEqual({ sik_2: "Bu şık A şıkkıyla aynı." });
    expect(choice(["Irmak", "ırmak"]).errors).toEqual({ sik_1: "Bu şık A şıkkıyla aynı." });
  });

  it("şık en çok 120 karakterdir; beşten fazla şık alınmaz", () => {
    const limit = QUESTION_LIMITS.optionMax;
    expect(choice(["Bir", "ğ".repeat(limit + 1)]).errors).toEqual({
      sik_1: `Şık en çok ${limit} karakter olabilir.`,
    });
    expect(choice(["Bir", "ğ".repeat(limit)]).errors).toEqual({});
    expect(choice(["1", "2", "3", "4", "5", "6"]).value?.options).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("doğru şık listedeki ve yazılmış şıklardan biri olmalı", () => {
    expect(choice(["Bir", "İki"], "F").errors).toEqual({ dogru: "Doğru şıkkı listeden seçin." });
    expect(choice(["Bir", "İki"], "C").errors).toEqual({
      dogru: "C şıkkı yazılmadı; doğru şık yazılan şıklardan biri olmalı.",
    });
    expect(choice(["Bir", "İki"], "A").value?.correct).toBe(0);
  });

  it("işlem kaydındaki kısa hâl en çok 80 karakterdir, satırlar teke iner", () => {
    expect(questionLabel("  Bir\n\niki  üç ")).toBe("Bir iki üç");
    const label = questionLabel("ş".repeat(120));
    expect([...label]).toHaveLength(80);
    expect(label.endsWith("…")).toBe(true);
    expect(questionLabel("ş".repeat(80))).toBe("ş".repeat(80));
  });
});

describe("veritabanındaki soru", () => {
  const row = {
    id: 4,
    stream_id: 2,
    kind: "choice",
    body: "Soru",
    options: '["Bir","İki"]',
    correct: 1,
    status: "closed",
    opened_at: "2026-12-12T17:00:00.000Z",
    closed_at: "2026-12-12T17:05:00.000Z",
    result: '{"c":[3,5],"n":8}',
    updated_at: "2026-12-12T17:05:00.000Z",
  };

  it("satır panelin okuduğu hâle çevrilir", () => {
    expect(toLiveQuestion(row)).toEqual({
      id: 4,
      streamId: 2,
      kind: "choice",
      body: "Soru",
      options: ["Bir", "İki"],
      correct: 1,
      status: "closed",
      openedAt: "2026-12-12T17:00:00.000Z",
      closedAt: "2026-12-12T17:05:00.000Z",
      result: { c: [3, 5], n: 8 },
      updatedAt: "2026-12-12T17:05:00.000Z",
    });
  });

  it("bozuk alanlar güvenli değerlere iner; türü ya da durumu bilinmeyen satır atılır", () => {
    expect(toLiveQuestion({ ...row, correct: 2 })?.correct).toBeNull();
    expect(toLiveQuestion({ ...row, correct: null })?.correct).toBeNull();
    expect(toLiveQuestion({ ...row, options: "bozuk" })?.options).toEqual([]);
    expect(toLiveQuestion({ ...row, result: "{}" })?.result).toBeNull();
    expect(toLiveQuestion({ ...row, kind: "open" })?.options).toEqual([]);
    expect(toLiveQuestion({ ...row, kind: "anket" })).toBeNull();
    expect(toLiveQuestion({ ...row, status: "silindi" })).toBeNull();
  });

  it("şık listesi ve sonuç JSON'u denetlenir", () => {
    expect(parseOptions('["Bir", 2, "İki"]')).toEqual(["Bir", "İki"]);
    expect(parseOptions('{"a":1}')).toEqual([]);
    expect(parseOptions("[")).toEqual([]);
    expect(parseOptions(null)).toEqual([]);
    expect(parseTally('{"c":[1,2],"n":3}')).toEqual({ c: [1, 2], n: 3 });
    expect(parseTally('{"c":[],"n":4}')).toEqual({ c: [], n: 4 });
    for (const raw of ['{"c":[-1],"n":1}', '{"c":[1.5],"n":1}', '{"c":[1]}', '{"n":1}', "[", "", null]) {
      expect(parseTally(raw), String(raw)).toBeNull();
    }
    expect(isTally({ c: [0], n: 0 })).toBe(true);
    expect(isTally({ c: [0], n: -1 })).toBe(false);
  });
});

describe("bağlantıdan gelen soru verisi", () => {
  const view = { id: 3, k: "choice", b: "Soru", o: ["Bir", "İki", "Üç"], st: "open" };

  it("soru biçimi denetlenir; doğru şık yazılan şıklardan biri olmalı", () => {
    expect(isQuestionView(view)).toBe(true);
    expect(isQuestionView({ ...view, st: "closed", r: { c: [1, 0, 2], n: 3 }, x: 2 })).toBe(true);
    expect(isQuestionView({ ...view, k: "open", o: [] })).toBe(true);
    // Süreli soru setinde kalan süre (ms).
    expect(isQuestionView({ ...view, e: 0 })).toBe(true);
    expect(isQuestionView({ ...view, e: 29_500 })).toBe(true);
    for (const bad of [
      { ...view, e: -1 },
      { ...view, e: "30" },
      { ...view, e: Number.POSITIVE_INFINITY },
      { ...view, x: 3 },
      { ...view, x: -1 },
      { ...view, x: 1.5 },
      { ...view, st: "draft" },
      { ...view, k: "anket" },
      { ...view, o: ["Bir", 2] },
      { ...view, r: { c: [1], n: "1" } },
      { ...view, id: "3" },
      null,
    ]) {
      expect(isQuestionView(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("cihazın cevabı ve yöneticiye giden açık uçlu cevap denetlenir", () => {
    expect(isAnswerMark({ id: 3 })).toBe(true);
    expect(isAnswerMark({ id: 3, ch: 1 })).toBe(true);
    expect(isAnswerMark({ id: 3, ch: "1" })).toBe(false);
    expect(isAnswerMark({ ch: 1 })).toBe(false);
    expect(isQuestionAnswer({ n: "Ayşe", b: "Paragraf", at: 1 })).toBe(true);
    expect(isQuestionAnswer({ n: null, b: "Paragraf", at: 1 })).toBe(true);
    expect(isQuestionAnswer({ n: 1, b: "Paragraf", at: 1 })).toBe(false);
    expect(isQuestionAnswer({ n: "Ayşe", at: 1 })).toBe(false);
  });

  it("türlerin ve durumların paneldeki adları eksiksiz", () => {
    expect(Object.keys(QUESTION_KIND_LABELS).sort()).toEqual([...QUESTION_KINDS].sort());
    expect(Object.keys(QUESTION_STATUS_LABELS).sort()).toEqual([...QUESTION_STATUSES].sort());
  });
});

describe("cevap çerçeveleri", () => {
  it("tarayıcıdan gelen cevap ya şık ya yazıdır; fazla alanlar atılır", () => {
    expect(parseClientFrame('{"t":"answer","q":3,"c":"a1","ch":1,"x":1}')).toEqual({
      t: "answer",
      q: 3,
      c: "a1",
      ch: 1,
    });
    expect(parseClientFrame('{"t":"answer","q":3,"c":"a1","text":"Paragraf","ticket":"abc"}')).toEqual({
      t: "answer",
      q: 3,
      c: "a1",
      text: "Paragraf",
      ticket: "abc",
    });
    for (const raw of [
      '{"t":"answer","q":3,"c":"a1"}',
      '{"t":"answer","q":3,"c":"a1","ch":1,"text":"B"}',
      '{"t":"answer","q":3,"c":"a1","ch":5}',
      '{"t":"answer","q":3,"c":"a1","ch":-1}',
      '{"t":"answer","q":3,"c":"a1","ch":1.5}',
      '{"t":"answer","q":3,"c":"a1","ch":"1"}',
      '{"t":"answer","q":3,"c":"a1","text":1}',
      '{"t":"answer","q":0,"c":"a1","ch":1}',
      '{"t":"answer","q":"3","c":"a1","ch":1}',
      '{"t":"answer","q":3,"c":"a 1","ch":1}',
      '{"t":"answer","q":3,"ch":1}',
      '{"t":"answer","q":3,"c":"a1","ch":1,"ticket":1}',
      `{"t":"answer","q":3,"c":"a1","ch":1,"ticket":"${"a".repeat(1025)}"}`,
    ]) {
      expect(parseClientFrame(raw), raw).toBeNull();
    }
  });

  it("sunucudan gelen soru çerçeveleri denetlenir", () => {
    const view = { id: 3, k: "choice", b: "Soru", o: ["Bir", "İki"], st: "open" };
    expect(parseServerFrame(JSON.stringify({ t: "q", q: view }))).toEqual({ t: "q", q: view });
    expect(parseServerFrame('{"t":"q","q":null}')).toEqual({ t: "q", q: null });
    expect(parseServerFrame(JSON.stringify({ t: "q", q: { ...view, x: 2 } }))).toBeNull();
    expect(parseServerFrame('{"t":"qres","id":3,"r":{"c":[1,2],"n":3}}')).not.toBeNull();
    expect(parseServerFrame('{"t":"qres","id":3,"r":{"c":[1,2]}}')).toBeNull();
    expect(parseServerFrame('{"t":"answered","id":3,"c":"a1","ch":1,"r":{"c":[1,0],"n":1}}')).not.toBeNull();
    expect(parseServerFrame('{"t":"answered","id":3}')).toEqual({ t: "answered", id: 3 });
    expect(parseServerFrame('{"t":"answered","id":3,"ch":"1"}')).toBeNull();
    expect(parseServerFrame('{"t":"verified"}')).toEqual({ t: "verified" });
    // Süren soru setinin yöneticiye giden hâli.
    const run = { n: "Paragraf", p: 2, of: 5, ph: "asking", left: 12_000, pz: false, qs: 30, rs: 10, v: "s1" };
    expect(parseServerFrame(JSON.stringify({ t: "run", run }))).toEqual({ t: "run", run });
    expect(parseServerFrame('{"t":"run","run":null}')).toEqual({ t: "run", run: null });
    expect(parseServerFrame(JSON.stringify({ t: "run", run: { ...run, p: 6 } }))).toBeNull();
    expect(parseServerFrame('{"t":"run"}')).toBeNull();
    const answer = { n: "Ayşe", b: "Paragraf", at: 1 };
    expect(parseServerFrame(JSON.stringify({ t: "qanswer", id: 3, a: answer }))).not.toBeNull();
    expect(parseServerFrame(JSON.stringify({ t: "qanswer", id: 3, a: { ...answer, b: 1 } }))).toBeNull();
    expect(parseServerFrame(JSON.stringify({ t: "qanswers", id: 3, answers: [answer] }))).not.toBeNull();
    expect(parseServerFrame(JSON.stringify({ t: "qanswers", id: 3, answers: [{}] }))).toBeNull();
    const message = { id: 9, n: "Ayşe", b: "A) Bir", at: 1, r: 1 };
    expect(parseServerFrame(JSON.stringify({ t: "msg", m: message }))).not.toBeNull();
    expect(parseServerFrame(JSON.stringify({ t: "msg", m: { ...message, r: true } }))).toBeNull();
  });

  it("ilk çerçeve (hello) yayındaki soruyu, bu cihazın cevabını ve doğrulamayı taşıyabilir", () => {
    const hello = {
      t: "hello",
      now: 1,
      role: "viewer",
      mode: "open",
      slow: 0,
      status: "live",
      startsAt: "2026-12-12T17:00:00.000Z",
      me: null,
      device: true,
      blocked: false,
      mine: [],
    };
    const q = { id: 3, k: "choice", b: "Soru", o: ["Bir", "İki"], st: "open" };
    expect(parseServerFrame(JSON.stringify({ ...hello, q, qa: { id: 3, ch: 0 }, verified: true }))).not.toBeNull();
    expect(parseServerFrame(JSON.stringify({ ...hello, q: null, qa: null }))).not.toBeNull();
    expect(parseServerFrame(JSON.stringify({ ...hello, q: { ...q, st: "draft" } }))).toBeNull();
    expect(parseServerFrame(JSON.stringify({ ...hello, qa: { ch: 0 } }))).toBeNull();
    expect(parseServerFrame(JSON.stringify({ ...hello, verified: "evet" }))).toBeNull();
  });
});

describe("cevabın hata açıklamaları", () => {
  it("cevaba özgü açıklama önce gelir; yoksa sohbetinki, o da yoksa genel bir açıklama", () => {
    expect(answerErrorText("join")).toBe("Cevabın sohbette takma adınla görüneceği için önce sohbete katıl.");
    expect(answerErrorText("long")).toBe(`Cevap en çok ${LIMITS.chat.messageMax} karakter olabilir.`);
    expect(answerErrorText("answered")).toBe(CHAT_ERROR_MESSAGES.answered);
    expect(answerErrorText("qclosed")).toBe(CHAT_ERROR_MESSAGES.qclosed);
    expect(answerErrorText("bilinmeyen")).toBe("Cevap gönderilemedi. Lütfen tekrar dene.");
  });

  it("odanın cevaba verebileceği her hatanın cevaptan söz eden bir açıklaması var", () => {
    // src/chat/room.ts → answerProblem, answer ve commitAnswer'ın gönderdiği kodlar.
    const codes = [
      "ended",
      "qclosed",
      "device",
      "blocked",
      "choice",
      "empty",
      "long",
      "link",
      "filter",
      "join",
      "answered",
      "verify",
      "busy",
      "queue",
    ];
    for (const code of codes) {
      expect(code in CHAT_ERROR_MESSAGES, code).toBe(true);
      const text = answerErrorText(code);
      expect(text.length, code).toBeGreaterThan(10);
      // "Mesajın…" gibi sohbete özgü sözler cevapta görünmez (onay kuyruğundaki mesajlar dışında).
      expect(text, code).not.toMatch(/mesaj(?! çok fazla)/i);
    }
    for (const code of Object.keys(ANSWER_ERROR_MESSAGES)) expect(code in CHAT_ERROR_MESSAGES, code).toBe(true);
  });
});

describe("panelde düzenlenen canlı soru ayarları", () => {
  it("her ayar Sayfa metinleri → Canlı soru formunda bir kez yer alır", () => {
    const form = findPageForm("canli-soru");
    expect(form?.key).toBe("liveQuestion");
    const names = (form?.fields ?? []).map((field) => field.name);
    expect([...names].sort()).toEqual(Object.keys(DEFAULT_SETTINGS.liveQuestion).sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it("varsayılanlar depo sahibinin kararlarıyla aynı", () => {
    expect(DEFAULT_SETTINGS.liveQuestion.choicesInChat).toBe(false);
    expect(DEFAULT_SETTINGS.liveQuestion.revealCorrect).toBe(true);
    expect(DEFAULT_SETTINGS.liveQuestion.timerLabel).toBe("Kalan süre");
  });
});

describe("KVKK varsayılan metni", () => {
  /** Metnin numaralı bölümü (## 2. … bir sonraki başlığa kadar). */
  const section = (number: number) =>
    DEFAULT_KVKK_MD.split(/\n## /).find((part) => part.startsWith(`${number}. `)) ?? "";

  it("canlı yayında sorulan sorulara verilen cevapları ve saklama süresini anlatır", () => {
    expect(section(2)).toContain("yayında sorulan sorulara verdiğiniz cevaplar");
    expect(section(2)).toContain("şıklı bir soruyu cevaplamak için de takma ad istenmez");
    expect(section(3)).toMatch(/Canlı yayında sorulan sorulara verdiğiniz cevapların alınması[^\n]*meşru menfaati/);
    expect(section(4)).toContain("yayında sorulan soruları cevaplamanız");
    expect(section(6)).toMatch(/yayında sorulan sorulara verilen cevaplar[^\n]*en geç 24 saat içinde silinir/);
    expect(section(7)).toContain("tek oy ya da tek cevap");
  });

  it("onay sürümü ile sayfadaki güncelleme tarihi aynı günü gösterir", () => {
    const months = [
      "Ocak",
      "Şubat",
      "Mart",
      "Nisan",
      "Mayıs",
      "Haziran",
      "Temmuz",
      "Ağustos",
      "Eylül",
      "Ekim",
      "Kasım",
      "Aralık",
    ];
    const [year, month, day] = CONSENT_VERSION.split("-").map(Number);
    expect(DEFAULT_SETTINGS.kvkk.updatedOn).toBe(`${day} ${months[(month ?? 0) - 1]} ${year}`);
  });
});
