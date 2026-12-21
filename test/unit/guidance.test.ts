// Rehberliğin saf kuralları: sayıların toplanması ve denetimi, konuların sırası, çubuk ve sayı satırı, tarayıcıda
// saklanan kayıtlar, toplam sayfasının isteği, öğrenciye gösterilen rapor (notlar ve öneriler), panelin listesi ve
// genel bakışı, panelde düzenlenen kurallar ve yazılar.
import { describe, expect, it } from "vitest";
import { hasGuidance } from "../../src/admin/quiz-checks.ts";
import { isLinkAddress } from "../../src/admin/resources.ts";
import { findPageForm, settingSections } from "../../src/admin/settings-forms.ts";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import type { GuidanceItemRow, GuidanceTopicRow } from "../../src/data/guidance.ts";
import type { GroupListRow, OverviewQuestionRow, OverviewTopicRow } from "../../src/data/guidance-admin.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { guidanceReport } from "../../src/services/guidance.ts";
import {
  GUIDANCE_BAR_PIECES,
  GUIDANCE_LIMITS,
  GUIDANCE_PATH,
  type GuidanceExamRecord,
  type GuidanceRules,
  type GuidanceTally,
  type GuidanceTopicRef,
  guidanceDoneJson,
  guidanceItemKey,
  guidanceLine,
  guidancePieces,
  guidanceRate,
  guidanceRecordsJson,
  isGuidanceTotalResponse,
  parseGuidanceDone,
  parseGuidanceRecords,
  parseGuidanceTallies,
  parseGuidanceTotalRequest,
  rankGuidance,
  readExamGuidance,
  sumGuidanceTallies,
  tallyQuestions,
  withGuidanceRecord,
} from "../../src/shared/guidance.ts";
import { passageGroups, quizAnswerCounts } from "../../src/shared/quiz.ts";
import { filterTree, overviewRows } from "../../src/views/admin/guidance.tsx";

const RULES: GuidanceRules = { focusCount: 3, focusMin: 1, order: "balanced", countBlank: true };

const PARAGRAF = { id: 3, name: "Paragraf", sort: 3 };
const YAZIM = { id: 6, name: "Yazım Kuralları", sort: 6 };
const topic = (id: number, name: string, group: GuidanceTopicRef["group"], sort = id): GuidanceTopicRef => ({
  id,
  name,
  sort,
  group,
});
const TOPICS = new Map(
  [
    topic(1, "Ana düşünce", PARAGRAF),
    topic(2, "Yardımcı düşünce", PARAGRAF),
    topic(3, "Anlatım biçimleri", PARAGRAF),
    topic(4, "de, ki, mi", YAZIM),
    topic(5, "Büyük harfler", YAZIM),
  ].map((item) => [item.id, item]),
);
const names = (rows: { topic: { name: string } }[]) => rows.map((row) => row.topic.name);

describe("sayılar", () => {
  it("sınavın soruları gizli kategoriye göre sayılır; kategorisi ya da sonucu olmayan soru sayılmaz", () => {
    expect(
      tallyQuestions([
        { topicId: 1, state: "wrong" },
        { topicId: 4, state: "correct" },
        { topicId: 1, state: "blank" },
        { topicId: 1, state: "correct" },
        { topicId: null, state: "wrong" },
        // Kabul edilen cevabı olmayan soru değerlendirilmez.
        { topicId: 4, state: null },
      ]),
    ).toEqual([
      [1, 1, 1, 1],
      [4, 1, 0, 0],
    ]);
    expect(tallyQuestions([])).toEqual([]);
  });

  it("denemelerin sayıları kategoriye göre toplanır; verilen diziler değişmez", () => {
    const first: GuidanceTally[] = [[1, 0, 2, 1]];
    const second: GuidanceTally[] = [
      [1, 3, 0, 0],
      [2, 1, 1, 0],
    ];
    expect(sumGuidanceTallies([first, second])).toEqual([
      [1, 3, 2, 1],
      [2, 1, 1, 0],
    ]);
    expect(first).toEqual([[1, 0, 2, 1]]);
    expect(sumGuidanceTallies([])).toEqual([]);
  });

  it("dışarıdan gelen sayılar denetlenir: bozuk biçim reddedilir, hepsi sıfır olan kategori atlanır", () => {
    expect(
      parseGuidanceTallies([
        [1, 2, 3, 4],
        [2, 0, 0, 0],
      ]),
    ).toEqual([[1, 2, 3, 4]]);
    expect(parseGuidanceTallies([])).toEqual([]);
    for (const bad of [
      null,
      "1,2,3,4",
      { 0: [1, 1, 1, 1] },
      [[1, 1, 1]],
      [[1, 1, 1, 1, 1]],
      [["1", 1, 1, 1]],
      [[0, 1, 1, 1]],
      [[1.5, 1, 1, 1]],
      [[1, -1, 1, 1]],
      [[1, 0.5, 1, 1]],
      [[1, Number.NaN, 1, 1]],
      [[1, GUIDANCE_LIMITS.countMax + 1, 0, 0]],
      [null],
    ]) {
      expect(parseGuidanceTallies(bad), JSON.stringify(bad)).toBeNull();
    }
    const many = Array.from({ length: GUIDANCE_LIMITS.topicsMax + 1 }, (_, index) => [index + 1, 1, 0, 0]);
    expect(parseGuidanceTallies(many)).toBeNull();
    expect(parseGuidanceTallies(many.slice(1))).toHaveLength(GUIDANCE_LIMITS.topicsMax);
  });
});

describe("konuların sırası", () => {
  it("dengeli sırada eksik sayısı ve oranı birlikte sayılır; öne çıkan sayısı ayardan gelir", () => {
    const ranking = rankGuidance(
      [
        [1, 45, 5, 0], // 50 soruda 5 eksik: 0,5
        [2, 1, 2, 1], // 4 soruda 3 eksik: 2,25
        [4, 0, 1, 0], // 1 soruda 1 eksik: 1
        [5, 3, 0, 0], // eksik yok
      ],
      TOPICS,
      { ...RULES, focusCount: 2 },
    );
    expect(names(ranking.focus)).toEqual(["Yardımcı düşünce", "de, ki, mi"]);
    expect(names(ranking.rest)).toEqual(["Ana düşünce"]);
    expect(names(ranking.strong)).toEqual(["Büyük harfler"]);
    expect(ranking.focus[0]).toMatchObject({ correct: 1, wrong: 2, blank: 1, total: 4, missing: 3 });
  });

  it("eksik sayısına ya da oranına göre sıralama ayardan seçilir", () => {
    const tallies: GuidanceTally[] = [
      [1, 45, 5, 0],
      [2, 1, 2, 1],
      [4, 0, 1, 0],
    ];
    const order = (rule: GuidanceRules["order"]) =>
      names(rankGuidance(tallies, TOPICS, { ...RULES, order: rule }).focus);
    expect(order("count")).toEqual(["Ana düşünce", "Yardımcı düşünce", "de, ki, mi"]);
    expect(order("rate")).toEqual(["de, ki, mi", "Yardımcı düşünce", "Ana düşünce"]);
  });

  it("eşitlikte, eksiklerin daha çok toplandığı ana konunun kategorisi, sonra paneldeki sıra öndedir", () => {
    const ranking = rankGuidance(
      [
        [4, 1, 1, 0],
        [2, 1, 1, 0],
        [1, 1, 1, 0],
        // Paragrafta bir eksik daha var: Paragraf'ın kategorileri öne geçer.
        [3, 5, 1, 0],
      ],
      TOPICS,
      RULES,
    );
    expect(names(ranking.focus)).toEqual(["Ana düşünce", "Yardımcı düşünce", "de, ki, mi"]);
  });

  it("aynı oranlı puanlar kayan nokta yüzünden farklı çıkmaz", () => {
    // 1/3 ile 3/9 aynı oran; eksiği çok olan öndedir.
    const ranking = rankGuidance(
      [
        [1, 2, 1, 0],
        [4, 6, 3, 0],
      ],
      TOPICS,
      { ...RULES, order: "rate" },
    );
    expect(names(ranking.focus)).toEqual(["de, ki, mi", "Ana düşünce"]);
  });

  it("öne çıkmak için en az eksik soru: altındaki konular öteki konulara iner", () => {
    const ranking = rankGuidance(
      [
        [1, 0, 1, 0],
        [4, 1, 2, 0],
      ],
      TOPICS,
      { ...RULES, focusMin: 2 },
    );
    expect(names(ranking.focus)).toEqual(["de, ki, mi"]);
    expect(names(ranking.rest)).toEqual(["Ana düşünce"]);
  });

  it("boşlar eksik sayılmazsa yalnız boşu olan konu ne eksik ne iyi listesindedir", () => {
    const tallies: GuidanceTally[] = [
      [1, 0, 0, 2],
      [2, 2, 0, 1],
      [4, 1, 1, 1],
    ];
    const counted = rankGuidance(tallies, TOPICS, RULES);
    expect(names(counted.focus)).toEqual(["Ana düşünce", "de, ki, mi", "Yardımcı düşünce"]);
    const ignored = rankGuidance(tallies, TOPICS, { ...RULES, countBlank: false });
    expect(names(ignored.focus)).toEqual(["de, ki, mi"]);
    expect(ignored.rest).toEqual([]);
    // Doğrusu olan konu iyi sayılır; hiç cevaplanmayan konu sayılmaz.
    expect(names(ignored.strong)).toEqual(["Yardımcı düşünce"]);
  });

  it("ana konular toplanır; en çok zorlanılan ana konu yalnız söylemeye değerse yazar", () => {
    const ranking = rankGuidance(
      [
        [4, 2, 0, 0],
        [1, 0, 2, 0],
        [2, 1, 1, 0],
      ],
      TOPICS,
      RULES,
    );
    expect(ranking.groups.map((row) => [row.group.name, row.total, row.missing])).toEqual([
      ["Paragraf", 4, 3],
      ["Yazım Kuralları", 2, 0],
    ]);
    expect(ranking.weakest?.group.name).toBe("Paragraf");

    // Tek ana konu, tek eksik ya da başa baş iki ana konu: yazmaz.
    expect(rankGuidance([[1, 0, 3, 0]], TOPICS, RULES).weakest).toBeNull();
    const single: GuidanceTally[] = [
      [1, 0, 1, 0],
      [4, 1, 0, 0],
    ];
    expect(rankGuidance(single, TOPICS, RULES).weakest).toBeNull();
    const tie: GuidanceTally[] = [
      [1, 1, 2, 0],
      [4, 1, 2, 0],
    ];
    expect(rankGuidance(tie, TOPICS, RULES).weakest).toBeNull();
  });

  it("sitede artık olmayan kategorinin sayıları atlanır", () => {
    const ranking = rankGuidance(
      [
        [999, 0, 5, 0],
        [1, 1, 0, 0],
      ],
      TOPICS,
      RULES,
    );
    expect(ranking.focus).toEqual([]);
    expect(names(ranking.strong)).toEqual(["Ana düşünce"]);
    expect(rankGuidance([[999, 0, 5, 0]], TOPICS, RULES).groups).toEqual([]);
  });
});

describe("sayı satırı ve çubuk", () => {
  const texts = DEFAULT_SETTINGS.guidance;

  it("eksikler yazar; eksik yoksa doğru sayısı", () => {
    expect(guidanceLine(texts, { correct: 1, wrong: 2, blank: 1 })).toBe("4 soruda 2 yanlış, 1 boş");
    expect(guidanceLine(texts, { correct: 0, wrong: 0, blank: 2 })).toBe("2 soruda 2 boş");
    expect(guidanceLine(texts, { correct: 3, wrong: 0, blank: 0 })).toBe("3 soruda 3 doğru");
    expect(guidanceLine(texts, { correct: 1500, wrong: 1000, blank: 0 })).toBe("2.500 soruda 1.000 yanlış");
  });

  it("çubukta soru başına bir parça vardır: önce yanlışlar, sonra boşlar, sonra doğrular", () => {
    expect(guidancePieces({ correct: 1, wrong: 2, blank: 1 })).toEqual(["wrong", "wrong", "blank", "correct"]);
    expect(guidancePieces({ correct: 0, wrong: 0, blank: 0 })).toEqual([]);
  });

  it("çok soruda parçalar orana göre bölünür; hiçbir sayı çubukta kaybolmaz", () => {
    const share = (correct: number, wrong: number, blank: number) => {
      const pieces = guidancePieces({ correct, wrong, blank });
      expect(pieces).toHaveLength(Math.min(correct + wrong + blank, GUIDANCE_BAR_PIECES));
      return ["wrong", "blank", "correct"].map((state) => pieces.filter((piece) => piece === state).length);
    };
    expect(share(20, 10, 10)).toEqual([5, 5, 10]);
    expect(share(39, 1, 0)).toEqual([1, 0, 19]);
    expect(share(998, 1, 1)).toEqual([1, 1, 18]);
    // Her bölüşümde toplam 20 parçadır.
    for (let wrong = 0; wrong <= 40; wrong++)
      for (let blank = 0; blank <= 40 - wrong; blank += 3) share(40, wrong, blank);
  });

  it("doğru oranı yüzdedir; soru yoksa yoktur", () => {
    expect(guidanceRate({ correct: 7, wrong: 6, blank: 2 })).toBe(47);
    expect(guidanceRate({ correct: 0, wrong: 0, blank: 0 })).toBeNull();
  });
});

describe("tarayıcıda saklanan kayıtlar", () => {
  const record = (slug: string, at: number, tallies: GuidanceTally[] = [[1, 1, 0, 0]]): GuidanceExamRecord => ({
    slug,
    name: `Deneme ${slug}`,
    at,
    tallies,
  });

  it("yazılan kayıt aynen okunur, yeniden eskiye sıralanır", () => {
    const json = guidanceRecordsJson([record("bir", 1), record("iki", 2)]);
    expect(parseGuidanceRecords(json)).toEqual([record("iki", 2), record("bir", 1)]);
  });

  it("aynı denemenin yeni sonucu eskisinin yerine geçer; sınırı aşan en eski denemeler atılır", () => {
    const again = withGuidanceRecord([record("bir", 1), record("iki", 2)], record("bir", 3, [[2, 0, 1, 0]]));
    expect(again).toEqual([record("bir", 3, [[2, 0, 1, 0]]), record("iki", 2)]);
    const full = Array.from({ length: GUIDANCE_LIMITS.examsMax }, (_, index) => record(`d-${index}`, index));
    const next = withGuidanceRecord(full, record("yeni", 1000));
    expect(next).toHaveLength(GUIDANCE_LIMITS.examsMax);
    expect(next[0]?.slug).toBe("yeni");
    expect(next.some((item) => item.slug === "d-0")).toBe(false);
  });

  it("bozuk depo boş sayılır; bozuk kayıtlar tek tek atlanır", () => {
    for (const raw of [null, "", "{bozuk", "null", "[]", '{"exams":{}}', "42"]) {
      expect(parseGuidanceRecords(raw), String(raw)).toEqual([]);
    }
    const mixed = JSON.stringify({
      exams: [
        record("saglam", 5),
        record("saglam", 9),
        { ...record("isimsiz", 1), name: 7 },
        { ...record("zamansiz", 1), at: "dün" },
        { ...record("sayisiz", 1), tallies: [] },
        { ...record("bozuk-sayi", 1), tallies: [[1, -1, 0, 0]] },
        record("Kötü Ad", 1),
        null,
        "metin",
      ],
    });
    expect(parseGuidanceRecords(mixed)).toEqual([record("saglam", 5)]);
  });

  it("“Tamamladım” işaretleri: yalnız önerinin adı biçimindekiler okunur, sınırı aşan en eskiler atılır", () => {
    expect(guidanceItemKey("video", 13)).toBe("video-13");
    expect([...parseGuidanceDone('["video-13","note-2","kitap-1","video-","<b>",5]')]).toEqual(["video-13", "note-2"]);
    expect(parseGuidanceDone(null).size).toBe(0);
    expect(parseGuidanceDone("{").size).toBe(0);
    expect(parseGuidanceDone('{"a":1}').size).toBe(0);
    const many = new Set(Array.from({ length: GUIDANCE_LIMITS.doneMax + 2 }, (_, index) => `link-${index}`));
    const kept = parseGuidanceDone(guidanceDoneJson(many));
    expect(kept.size).toBe(GUIDANCE_LIMITS.doneMax);
    expect(kept.has("link-0")).toBe(false);
    expect(kept.has(`link-${GUIDANCE_LIMITS.doneMax + 1}`)).toBe(true);
  });
});

describe("sunucuyla konuşma", () => {
  it("toplam sayfasının isteği denetlenir", () => {
    const good = { exams: ["turkce-denemesi"], tallies: [[1, 0, 1, 0]] };
    expect(parseGuidanceTotalRequest(good)).toEqual(good);
    expect(parseGuidanceTotalRequest({ exams: [], tallies: [] })).toEqual({ exams: [], tallies: [] });
    for (const bad of [
      null,
      [],
      "x",
      { exams: "turkce-denemesi", tallies: [] },
      { exams: ["Türkçe Denemesi"], tallies: [] },
      { exams: ["../yonetim"], tallies: [] },
      { exams: [5], tallies: [] },
      { exams: Array.from({ length: GUIDANCE_LIMITS.examsMax + 1 }, (_, index) => `d-${index}`), tallies: [] },
      { exams: [], tallies: "yok" },
      { exams: [] },
    ]) {
      expect(parseGuidanceTotalRequest(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("yanıtlar denetlenir: biçimi bozuk yanıt gösterilmez", () => {
    expect(isGuidanceTotalResponse({ html: "", exams: {} })).toBe(true);
    expect(isGuidanceTotalResponse({ html: "<p>a</p>", exams: { a: "Deneme" } })).toBe(true);
    expect(isGuidanceTotalResponse({ html: "<p>a</p>", exams: { a: 5 } })).toBe(false);
    expect(isGuidanceTotalResponse({ html: null, exams: {} })).toBe(false);
    expect(isGuidanceTotalResponse({ html: "" })).toBe(false);
    expect(isGuidanceTotalResponse(null)).toBe(false);

    const guidance = { html: "<section></section>", tallies: [[1, 1, 0, 0]] };
    expect(readExamGuidance({ items: [], guidance })).toEqual(guidance);
    expect(readExamGuidance({ items: [] })).toBeNull();
    expect(readExamGuidance({ guidance: { ...guidance, html: "" } })).toBeNull();
    expect(readExamGuidance({ guidance: { ...guidance, tallies: "x" } })).toBeNull();
    expect(readExamGuidance(null)).toBeNull();
  });
});

describe("öğrenciye gösterilen rapor", () => {
  const topicRow = (id: number, name: string, group: number, advice = "", groupAdvice = ""): GuidanceTopicRow => ({
    id,
    name,
    advice_md: advice,
    sort_order: id,
    group_id: group,
    group_name: group === 3 ? "Paragraf" : "Yazım Kuralları",
    group_advice_md: groupAdvice,
    group_sort: group,
  });
  let nextItem = 0;
  const item = (owner: { topic?: number; group?: number }, fields: Partial<GuidanceItemRow> = {}): GuidanceItemRow => {
    nextItem += 1;
    return {
      id: nextItem,
      topic_id: owner.topic ?? null,
      group_id: owner.group ?? null,
      kind: "video",
      target_id: nextItem,
      title: `Video ${nextItem}`,
      slug: `video-${nextItem}`,
      url: "",
      note: "",
      sort_order: nextItem,
      duration_seconds: 2100,
      quiz_mode: null,
      visible: 1,
      ...fields,
    };
  };
  const settings = DEFAULT_SETTINGS.guidance;
  const wrong = (id: number, count = 1): GuidanceTally => [id, 0, count, 0];

  it("önerilerin adresi, türü, süresi ve notu; dış bağlantı ayrı işaretlenir", () => {
    const report = guidanceReport(
      settings,
      {
        topics: [topicRow(1, "Ana düşünce", 3)],
        items: [
          item(
            { topic: 1 },
            { target_id: 13, title: "Paragrafta Ana Düşünce", slug: "ana-dusunce", note: "Önce bunu izle." },
          ),
          item(
            { topic: 1 },
            { kind: "note", target_id: 2, title: "Ana düşünce notu", slug: "ana", duration_seconds: null },
          ),
          item(
            { topic: 1 },
            { kind: "quiz", target_id: 4, title: "Alıştırma", slug: "ana-alistirma", quiz_mode: "practice" },
          ),
          item({ topic: 1 }, { kind: "book", target_id: 5, title: "Soru Bankası", slug: "soru-bankasi" }),
          item({ topic: 1 }, { kind: "link", target_id: 90, title: "TDK", slug: "", url: "https://sozluk.gov.tr/" }),
          item({ topic: 1 }, { kind: "link", target_id: 91, title: "Soru sor", slug: "", url: "/soru-sor" }),
        ],
      },
      [wrong(1)],
      {},
    );
    // Bir konuda en çok beş öneri görünür (ayar): altıncı yoktur.
    expect(report?.focus[0]?.items).toEqual([
      {
        key: "video-13",
        kind: "video",
        mode: null,
        title: "Paragrafta Ana Düşünce",
        href: "/videolar/ana-dusunce",
        external: false,
        detail: "35 dk",
        note: "Önce bunu izle.",
      },
      expect.objectContaining({ key: "note-2", href: "/ders-notlari/ana", detail: "" }),
      expect.objectContaining({ key: "quiz-4", href: "/kendini-dene/ana-alistirma", mode: "practice" }),
      expect.objectContaining({ key: "book-5", href: "/yayinlar/soru-bankasi" }),
      expect.objectContaining({ key: "link-90", href: "https://sozluk.gov.tr/", external: true }),
    ]);
  });

  it("kendi önerisi ve notu olmayan konu ana konununkileri kullanır; ikinci konuda “yukarıda” denir", () => {
    const data = {
      topics: [
        topicRow(1, "Ana düşünce", 3, "Kendi notu", "Paragrafın notu"),
        topicRow(2, "Yardımcı düşünce", 3, "", "Paragrafın notu"),
        topicRow(3, "Anlatım biçimleri", 3, "", "Paragrafın notu"),
      ],
      items: [
        item({ topic: 1 }, { target_id: 1, title: "Kendi videosu" }),
        item({ group: 3 }, { target_id: 2, title: "Ana konunun videosu" }),
      ],
    };
    const titles = (rule: typeof settings.groupItems) => {
      const report = guidanceReport({ ...settings, groupItems: rule }, data, [wrong(1, 3), wrong(2, 2), wrong(3)]);
      return report?.focus.map((entry) => ({
        items: entry.items.map((row) => row.title),
        advice: entry.advice,
        above: entry.above,
      }));
    };
    expect(titles("empty")).toEqual([
      { items: ["Kendi videosu"], advice: ["Kendi notu"], above: false },
      { items: ["Ana konunun videosu"], advice: ["Paragrafın notu"], above: false },
      { items: [], advice: [], above: true },
    ]);
    expect(titles("always")).toEqual([
      { items: ["Kendi videosu", "Ana konunun videosu"], advice: ["Kendi notu", "Paragrafın notu"], above: false },
      { items: [], advice: [], above: true },
      { items: [], advice: [], above: true },
    ]);
    expect(titles("never")).toEqual([
      { items: ["Kendi videosu"], advice: ["Kendi notu"], above: false },
      { items: [], advice: [], above: false },
      { items: [], advice: [], above: false },
    ]);
  });

  it("çözülen deneme kendisine önerilmez; sitede kapalı içerik ve aynı içeriğin ikincisi görünmez", () => {
    const data = {
      topics: [topicRow(1, "Ana düşünce", 3)],
      items: [
        item({ topic: 1 }, { kind: "quiz", target_id: 7, slug: "bu-deneme", quiz_mode: "exam" }),
        item({ topic: 1 }, { target_id: 8, visible: 0 }),
        item({ topic: 1 }, { target_id: 9, title: "Görünen" }),
        item({ group: 3 }, { target_id: 9, title: "Görünen" }),
      ],
    };
    const keys = (options: { examSlug?: string }) =>
      guidanceReport({ ...settings, groupItems: "always" }, data, [wrong(1)], options)?.focus[0]?.items.map(
        (row) => row.key,
      );
    expect(keys({ examSlug: "bu-deneme" })).toEqual(["video-9"]);
    expect(keys({})).toEqual(["quiz-7", "video-9"]);
  });

  it("konunun altında eksik yapılan soruların numaraları; boşlar yalnız eksik sayılıyorsa", () => {
    const data = { topics: [topicRow(1, "Ana düşünce", 3)], items: [] };
    const questions = [
      { id: 40, topicId: 1, state: "wrong" },
      { id: 41, topicId: null, state: "wrong" },
      { id: 42, topicId: 1, state: "correct" },
      { id: 43, topicId: 1, state: "blank" },
    ] as const;
    const numbers = (countBlank: boolean) =>
      guidanceReport({ ...settings, countBlank }, data, tallyQuestions(questions), { questions })?.focus[0]?.questions;
    expect(numbers(true)).toEqual([
      { id: 40, number: 1 },
      { id: 43, number: 4 },
    ]);
    expect(numbers(false)).toEqual([{ id: 40, number: 1 }]);
  });

  it("sayıların hiçbiri sitedeki bir gizli kategoriye ait değilse rapor yoktur", () => {
    expect(guidanceReport(settings, { topics: [], items: [] }, [wrong(1)])).toBeNull();
  });
});

describe("ortak metnin soruları", () => {
  it("aynı metnin soruları ilk sorunun yerinde art arda gelir; metinsiz sorular tek başınadır", () => {
    const rows = [
      { id: 1, passage: null },
      { id: 2, passage: 7 },
      { id: 3, passage: null },
      { id: 4, passage: 7 },
      { id: 5, passage: 8 },
    ];
    expect(passageGroups(rows, (row) => row.passage).map((group) => group.map((row) => row.id))).toEqual([
      [1],
      [2, 4],
      [3],
      [5],
    ]);
  });
});

describe("panel: gizli kategorilerin listesi", () => {
  const row = (id: number, name: string, fields: Partial<GroupListRow["topics"][number]> = {}) => ({
    id,
    group_id: 1,
    name,
    is_active: 1,
    questions: 0,
    items: 0,
    ...fields,
  });
  const groups: GroupListRow[] = [
    {
      id: 1,
      name: "Paragraf",
      items: 2,
      topics: [row(1, "Ana düşünce", { questions: 3, items: 1 }), row(2, "Yardımcı düşünce", { is_active: 0 })],
    },
    { id: 2, name: "Boş ana konu", items: 0, topics: [] },
    { id: 3, name: "Yazım", items: 0, topics: [row(3, "İkilemelerin yazımı", { items: 4 })] },
  ];
  const shown = (filter: Parameters<typeof filterTree>[1], search = "") =>
    filterTree(groups, filter, search).map((group) => [group.name, ...group.topics.map((item) => item.name)]);

  it("süzgeçsiz listede boş ana konu da görünür; süzülünce görünmez", () => {
    expect(shown("hepsi")).toHaveLength(3);
    expect(shown("kullanilan")).toEqual([["Paragraf", "Ana düşünce"]]);
    expect(shown("kullanilmayan")).toEqual([
      ["Paragraf", "Yardımcı düşünce"],
      ["Yazım", "İkilemelerin yazımı"],
    ]);
    expect(shown("onerisiz")).toEqual([["Paragraf", "Yardımcı düşünce"]]);
    expect(shown("kapali")).toEqual([["Paragraf", "Yardımcı düşünce"]]);
  });

  it("arama Türkçe büyük ve küçük harfe bakmaz, süzgeçle birlikte çalışır", () => {
    expect(shown("hepsi", "ikilemelerin")).toEqual([["Yazım", "İkilemelerin yazımı"]]);
    expect(shown("hepsi", "DÜŞÜNCE")).toEqual([["Paragraf", "Ana düşünce", "Yardımcı düşünce"]]);
    expect(shown("kapali", "ana")).toEqual([]);
  });
});

describe("panel: genel bakış", () => {
  const question = (fields: Partial<OverviewQuestionRow>): OverviewQuestionRow => ({
    kind: "choice",
    correct: "A",
    accepted: "",
    answer_count: 0,
    correct_count: 0,
    count_a: 0,
    count_b: 0,
    count_c: 0,
    count_d: 0,
    count_e: 0,
    option_a: "1",
    option_b: "1",
    option_c: "",
    option_d: "",
    option_e: "",
    category_id: 1,
    topic_id: 1,
    explained: 1,
    ...fields,
  });
  const topicRow = (id: number, name: string, group: number, items = 0): OverviewTopicRow => ({
    id,
    name,
    group_id: group,
    group_name: group === 3 ? "Paragraf" : "Yazım",
    items,
    group_items: 2,
  });
  const data = {
    topics: [topicRow(1, "Ana düşünce", 3, 1), topicRow(2, "Yardımcı düşünce", 3), topicRow(4, "de, ki, mi", 6)],
    questions: [
      question({ count_a: 1, count_b: 3 }),
      question({ count_a: 3, count_b: 3, category_id: 2 }),
      question({ topic_id: 4, count_a: 9, count_b: 1 }),
      // Cevabı olmayan soru.
      question({ topic_id: 2 }),
      // Kabul edilen cevabı olmayan yazılı soru: cevabı sayılır, orana girmez.
      question({ topic_id: 4, kind: "text", correct: null, option_a: "", option_b: "", answer_count: 5 }),
      // Gizli kategorisi olmayan soru tabloya girmez.
      question({ topic_id: null, count_a: 50 }),
    ],
  };

  it("doğru oranı en düşük olan üsttedir; cevabı olmayan sondadır", () => {
    const rows = overviewRows(data, "kategori", null);
    expect(rows.map(({ name, questions, answers, rate }) => [name, questions, answers, rate])).toEqual([
      ["Ana düşünce", 2, 10, 40],
      ["de, ki, mi", 2, 15, 90],
      ["Yardımcı düşünce", 1, 0, null],
    ]);
    expect(rows[0]).toMatchObject({ parent: "Paragraf", items: 1, groupItems: 2 });
  });

  it("ana konulara göre ve tek denemeye göre toplanır", () => {
    expect(overviewRows(data, "ana", null).map((row) => [row.name, row.questions, row.answers, row.rate])).toEqual([
      ["Paragraf", 3, 10, 40],
      ["Yazım", 2, 15, 90],
    ]);
    expect(overviewRows(data, "kategori", 2).map((row) => [row.name, row.answers, row.rate])).toEqual([
      ["Ana düşünce", 6, 50],
    ]);
  });

  it("sorunun cevap sayıları: dolu şıkların toplamı ve şu anki doğru şık", () => {
    expect(quizAnswerCounts(question({ count_a: 3, count_b: 1, count_c: 9 }))).toEqual({ total: 4, correct: 3 });
    expect(quizAnswerCounts(question({ correct: "B", count_a: 3, count_b: 1 }))).toEqual({ total: 4, correct: 1 });
    expect(quizAnswerCounts(question({ kind: "text", accepted: "birkaç", answer_count: 5, correct_count: 2 }))).toEqual(
      {
        total: 5,
        correct: 2,
      },
    );
    expect(quizAnswerCounts(question({ kind: "text", answer_count: 5 }))).toEqual({ total: 5, correct: null });
  });
});

describe("panelde düzenlenen kurallar ve yazılar", () => {
  it("her kural ve yazı Rehberlik → Kurallar ve yazılar formunda bir kez yer alır", () => {
    const form = findPageForm("rehberlik");
    expect(form?.key).toBe("guidance");
    expect(form?.publicPath).toBe(GUIDANCE_PATH);
    const fields = (form?.fields ?? []).map((field) => field.name);
    expect([...fields].sort()).toEqual(Object.keys(DEFAULT_SETTINGS.guidance).sort());
    expect(new Set(fields).size).toBe(fields.length);
  });

  it("form dört başlıklı bölümden oluşur; ara başlığı olmayan formlar tek bölümdür", () => {
    const sections = settingSections(findPageForm("rehberlik")?.fields ?? []);
    expect(sections.map((section) => section.title)).toEqual([
      "Analizin kuralları",
      "Sınavın sonundaki analizin yazıları",
      "Önerilerin türleri",
      "Toplam analiz sayfası",
    ]);
    expect(sections.flatMap((section) => section.fields)).toHaveLength(findPageForm("rehberlik")?.fields.length ?? 0);
    const plain = settingSections(findPageForm("kendini-dene")?.fields ?? []);
    expect(plain).toHaveLength(1);
    expect(plain[0]?.title).toBeUndefined();
  });

  it("analiz yalnız sonucu gösterilen ve analizi açık denemede çıkar", () => {
    expect(hasGuidance({ mode: "exam", reveal: "answer", show_guidance: 1 })).toBe(true);
    expect(hasGuidance({ mode: "exam", reveal: "result", show_guidance: 1 })).toBe(true);
    expect(hasGuidance({ mode: "exam", reveal: "none", show_guidance: 1 })).toBe(false);
    expect(hasGuidance({ mode: "exam", reveal: "answer", show_guidance: 0 })).toBe(false);
    expect(hasGuidance({ mode: "practice", reveal: "answer", show_guidance: 1 })).toBe(false);
  });

  it("öneri bağlantısı https:// ile başlar ya da site içi bir sayfadır", () => {
    for (const good of ["https://sozluk.gov.tr/", "/sorular", "/videolar/ana-dusunce"]) {
      expect(isLinkAddress(good), good).toBe(true);
    }
    for (const bad of ["javascript:alert(1)", "http://ornek.com", "//ornek.com", "ornek.com", "/ornek sayfa", ""]) {
      expect(isLinkAddress(bad), bad).toBe(false);
    }
  });
});

describe("KVKK varsayılan metni: rehberlik analizi", () => {
  const cookies = DEFAULT_KVKK_MD.split(/\n## /).find((part) => part.startsWith("7. ")) ?? "";

  it("tarayıcıda ne saklandığını, toplam analizde siteye ne gittiğini ve nasıl silindiğini anlatır", () => {
    expect(cookies).toMatch(
      /rehberlik analizinin bilgileri \(hangi konuda kaç doğru, yanlış ve boş cevabınız olduğu, tamamladığınızı işaretlediğiniz öneriler\) de yalnız tarayıcınızda saklanır/,
    );
    expect(cookies).toMatch(
      /çözdüğünüz denemelerin listesi ile konu başına doğru, yanlış ve boş sayılarınız[^.]*adınız ve cihaz kimliğiniz olmadan siteye gönderilir; sitede saklanmaz\./,
    );
    expect(cookies).toContain("Bu bilgileri toplam analiz sayfasındaki düğmeyle");
  });
});
