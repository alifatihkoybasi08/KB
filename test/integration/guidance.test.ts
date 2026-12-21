// Rehberlik, öğrenci tarafı: sınavın sonucuyla gelen analiz (betikle ve betiksiz), önerilerin kuralları, analizin
// çıkmadığı durumlar, gizli kategorinin sınav sayfasında hiç yazmaması, sonucun zamanı, ortak metin, bütün denemelerin
// toplamı (sayfa, istek, sınırlar) ve hiçbir şeyin saklanmaması.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import {
  GUIDANCE_PATH,
  type GuidanceTotalResponse,
  isGuidanceTotalResponse,
  readExamGuidance,
} from "../../src/shared/guidance.ts";
import { isQuizExamPending, isQuizExamResult } from "../../src/shared/quiz.ts";
import {
  EXAM_SLUG,
  groupId,
  insert,
  insertExam,
  insertQuestion,
  insertVideo,
  saveSetting,
  topicId,
  visibleText,
} from "./guidance-support.ts";
import { Browser, chunkedBody, freshDatabase } from "./helpers.ts";

beforeEach(freshDatabase);

const texts = DEFAULT_SETTINGS.guidance;

/** Sınavı gönderir: soru -> seçilen şık. Boş bırakılan soru gönderilmez. */
async function submit(answers: Record<number, string>, json = true, slug = EXAM_SLUG): Promise<Response> {
  const form = new FormData();
  for (const [id, choice] of Object.entries(answers)) form.set(`secim-${id}`, choice);
  return new Browser().fetch(`/kendini-dene/${slug}/sinav`, {
    method: "POST",
    body: form,
    ...(json ? { headers: { Accept: "application/json" } } : {}),
  });
}

/** Sınavın JSON yanıtındaki analiz; yoksa null. */
async function analysisOf(answers: Record<number, string>, slug = EXAM_SLUG) {
  const response = await submit(answers, true, slug);
  expect(response.status, await response.clone().text()).toBe(200);
  const body: unknown = await response.json();
  expect(isQuizExamResult(body)).toBe(true);
  return readExamGuidance(body);
}

const total = (body: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
  new Browser().fetch(GUIDANCE_PATH, { method: "POST", body: JSON.stringify(body), headers });

async function totalOf(body: unknown): Promise<GuidanceTotalResponse> {
  const response = await total(body);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const value: unknown = await response.json();
  if (!isGuidanceTotalResponse(value)) throw new Error("Toplam analizin yanıtı beklenen biçimde değil.");
  return value;
}

/** Üç gizli kategoride beş soruluk deneme: ana düşünce 2, de/ki 2, deyimler 1; sırayla. */
async function smallExam(fields: Parameters<typeof insertExam>[0] = {}) {
  const exam = await insertExam(fields);
  const main = await topicId("Ana düşünce");
  const spelling = await topicId("“de”, “ki” ve “mi”nin yazımı");
  const idioms = await topicId("Deyimler");
  const questions: number[] = [];
  for (const [index, topic] of [main, spelling, main, idioms, spelling].entries()) {
    questions.push(await insertQuestion(exam, { guidance_topic_id: topic, sort_order: index + 1 }));
  }
  const [q1 = 0, q2 = 0, q3 = 0, q4 = 0, q5 = 0] = questions;
  return { exam, main, spelling, idioms, q1, q2, q3, q4, q5 };
}

describe("sınavın sonunda rehberlik analizi", () => {
  it("yanlış ve boş soruların konuları sıralanır; öneriler, soru numaraları ve sayılar gelir", async () => {
    const { main, spelling, idioms, q1, q2, q3, q4 } = await smallExam();
    const video = await insertVideo("ana-dusunce", "Paragrafta ana düşünce");
    await insert("guidance_items", { topic_id: main, kind: "video", video_id: video, note: "Önce bunu izle." });
    await insert("guidance_items", {
      topic_id: main,
      kind: "link",
      url: "https://sozluk.gov.tr/",
      title: "TDK Sözlük",
      sort_order: 2,
    });
    await env.DB.prepare("UPDATE guidance_topics SET advice_md = ? WHERE id = ?")
      .bind("Önce **ne anlatılıyor** diye sor.", main)
      .run();

    // Ana düşünce: iki yanlış; de/ki: bir doğru, bir boş; deyimler: doğru.
    const guidance = await analysisOf({ [q1]: "A", [q2]: "B", [q3]: "A", [q4]: "B" });
    expect(guidance?.tallies).toEqual([
      [main, 0, 2, 0],
      [spelling, 1, 0, 1],
      [idioms, 1, 0, 0],
    ]);
    const html = guidance?.html ?? "";
    const text = visibleText(html);
    expect(text).toContain(`${texts.title} ${texts.introText}`);
    // En çok zorlanılan konu önce; numaralar sınavdaki sıradadır ve sonuçtaki soruya götürür.
    expect(text).toMatch(/1\. Ana düşünce Paragraf 2 soruda 2 yanlış · Sorular: 1 ?, 3/);
    expect(text).toMatch(/2\. “de”, “ki” ve “mi”nin yazımı Yazım Kuralları 2 soruda 1 boş · Sorular: 5/);
    expect(html).toContain(`href="#soru-${q1}"`);
    expect(html).toContain(`href="#soru-${q3}"`);
    expect(html).toContain("<strong>ne anlatılıyor</strong>");
    // Öneriler: videonun adresi sitede, bağlantı yeni sekmede.
    expect(html).toContain('href="/videolar/ana-dusunce"');
    expect(html).toMatch(/<a[^>]*href="https:\/\/sozluk\.gov\.tr\/"[^>]*rel="noopener[^"]*"/);
    expect(text).toContain("Önce bunu izle.");
    expect(html).toContain(`data-guidance-item="video-${video}"`);
    // Önerisi olmayan konuda genel öğüt, eksiği olmayan konu "İyi olduğun konular"da.
    expect(text).toContain(texts.noItemsText);
    expect(text).toMatch(new RegExp(`${texts.strongTitle} Deyimler`));
    // En çok zorlanılan ana konu ve toplam sayfasının bağlantısı.
    expect(text).toContain(`${texts.weakestLabel}: Paragraf (2 soruda 2 yanlış)`);
    expect(html).toContain(`href="${GUIDANCE_PATH}"`);
  });

  it("betik kapalıyken analiz sonuç sayfasındadır; toplamın bağlantısı yazılmaz", async () => {
    const { q1, q2, q3, q4, q5 } = await smallExam();
    const response = await submit({ [q1]: "A", [q2]: "B", [q3]: "B", [q4]: "B", [q5]: "B" }, false);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const html = await response.text();
    const text = visibleText(html);
    expect(text).toContain(texts.title);
    expect(text).toMatch(/1\. Ana düşünce Paragraf 2 soruda 1 yanlış · Sorular: 1/);
    // Toplam, tarayıcının deposunda birikir: betik yokken bağlantısı boş bir sayfaya götürürdü.
    expect(html).not.toContain(`href="${GUIDANCE_PATH}"`);
    // Analiz puanın altında, soruların üstünde.
    expect(html.indexOf(texts.title)).toBeLessThan(html.indexOf('class="quiz-exam__review"'));
  });

  it("bütün sorular doğruysa eksik konu yazılmaz, kutlama cümlesi görünür", async () => {
    const { q1, q2, q3, q4, q5 } = await smallExam();
    const guidance = await analysisOf({ [q1]: "B", [q2]: "B", [q3]: "B", [q4]: "B", [q5]: "B" });
    const text = visibleText(guidance?.html ?? "");
    expect(text).toContain(texts.perfectText);
    expect(text).not.toContain(texts.introText);
    expect(text).not.toContain(texts.weakestLabel);
  });

  it("gizli kategorisi olmayan ve otomatik değerlendirilemeyen sorular analize girmez", async () => {
    const exam = await insertExam();
    const topic = await topicId("Deyimler");
    const known = await insertQuestion(exam, { guidance_topic_id: topic, sort_order: 1 });
    const unknown = await insertQuestion(exam, { sort_order: 2 });
    // Kabul edilen cevabı girilmemiş açık uçlu soru: doğru da yanlış da sayılmaz, boş bırakılınca da eksik olmaz.
    const open = await insertQuestion(exam, {
      kind: "text",
      option_a: "",
      option_b: "",
      correct: null,
      guidance_topic_id: topic,
      sort_order: 3,
    });
    const first = await analysisOf({ [known]: "A", [unknown]: "A" });
    expect(first?.tallies).toEqual([[topic, 0, 1, 0]]);
    expect(open).toBeGreaterThan(0);
  });

  it("gizli kategorinin adı sınav sayfasında ve sınavdan önceki hiçbir yanıtta yazmaz", async () => {
    await smallExam();
    for (const path of [`/kendini-dene/${EXAM_SLUG}`, "/kendini-dene"]) {
      const html = await (await new Browser().get(path)).text();
      expect(html, path).toContain("Türkçe denemesi");
      for (const name of ["Ana düşünce", "Deyimler", "Yazım Kuralları", "Paragraf"]) {
        expect(html, `${path}: ${name}`).not.toContain(name);
      }
      expect(html).not.toMatch(/guidance_topic|data-topic|gizli kategori/i);
    }
    // Girişte, sonunda analiz çıkacağı söylenir.
    const page = visibleText(await (await new Browser().get(`/kendini-dene/${EXAM_SLUG}`)).text());
    expect(page).toContain(texts.examNoteText);
  });

  it("sınavda, sitede ya da sonuç gösterilmiyorsa analiz çıkmaz ve girişte söz edilmez", async () => {
    const { exam, q1 } = await smallExam();
    const answers = { [q1]: "A" };
    const introduces = async () =>
      visibleText(await (await new Browser().get(`/kendini-dene/${EXAM_SLUG}`)).text()).includes(texts.examNoteText);
    expect(await analysisOf(answers)).not.toBeNull();
    expect(await introduces()).toBe(true);

    await env.DB.prepare("UPDATE quiz_categories SET show_guidance = 0 WHERE id = ?").bind(exam).run();
    expect(await analysisOf(answers)).toBeNull();
    expect(await introduces()).toBe(false);

    // "Hiçbirini gösterme": sonuç söylenmeyen sınavda analiz de sonucu ele vermez.
    await env.DB.prepare("UPDATE quiz_categories SET show_guidance = 1, reveal = 'none' WHERE id = ?").bind(exam).run();
    expect(await analysisOf(answers)).toBeNull();
    expect(await introduces()).toBe(false);

    await env.DB.prepare("UPDATE quiz_categories SET reveal = 'answer' WHERE id = ?").bind(exam).run();
    await saveSetting("guidance", { ...texts, enabled: false });
    expect(await analysisOf(answers)).toBeNull();
    expect(await introduces()).toBe(false);
  });

  it("alıştırmada analiz yoktur", async () => {
    const { exam, q1 } = await smallExam({ mode: "practice" });
    const response = await submit({ [q1]: "A" });
    expect(response.status).toBe(404);
    const page = await (await new Browser().get(`/kendini-dene/${EXAM_SLUG}`)).text();
    expect(page).not.toContain(texts.examNoteText);
    expect(exam).toBeGreaterThan(0);
  });

  it("sonucun zamanı ilerideyse analiz de o zamana kadar gelmez", async () => {
    const { exam, q1 } = await smallExam({ results_at: new Date(Date.now() + 3_600_000).toISOString() });
    const early = await submit({ [q1]: "A" });
    const pending: unknown = await early.json();
    expect(isQuizExamPending(pending)).toBe(true);
    expect(readExamGuidance(pending)).toBeNull();
    expect(JSON.stringify(pending)).not.toContain("Ana düşünce");
    const page = await (await submit({ [q1]: "A" }, false)).text();
    expect(page).not.toContain("Ana düşünce");

    await env.DB.prepare("UPDATE quiz_categories SET results_at = ? WHERE id = ?")
      .bind(new Date(Date.now() - 60_000).toISOString(), exam)
      .run();
    expect((await analysisOf({ [q1]: "A" }))?.html).toContain("Ana düşünce");
  });

  it("yayından kalkan içerik önerilmez; çözülen deneme kendisine önerilmez", async () => {
    const { exam, main, q1 } = await smallExam();
    const draft = await insertVideo("taslak-video", "Taslak video", { status: "draft" });
    const other = await insertExam({ slug: "ikinci-deneme", name: "İkinci deneme", is_active: 0 });
    await insertQuestion(other);
    await insert("guidance_items", { topic_id: main, kind: "video", video_id: draft });
    await insert("guidance_items", { topic_id: main, kind: "quiz", quiz_id: exam });
    await insert("guidance_items", { topic_id: main, kind: "quiz", quiz_id: other });
    const hidden = (await analysisOf({ [q1]: "A" }))?.html ?? "";
    expect(hidden).not.toContain("Taslak video");
    expect(hidden).not.toContain(`href="/kendini-dene/${EXAM_SLUG}"`);
    expect(hidden).not.toContain("İkinci deneme");

    await env.DB.batch([
      env.DB.prepare("UPDATE videos SET status = 'published' WHERE id = ?").bind(draft),
      env.DB.prepare("UPDATE quiz_categories SET is_active = 1 WHERE id = ?").bind(other),
    ]);
    const visible = (await analysisOf({ [q1]: "A" }))?.html ?? "";
    expect(visible).toContain('href="/videolar/taslak-video"');
    expect(visible).toContain('href="/kendini-dene/ikinci-deneme"');
    expect(visibleText(visible)).toContain(texts.examKindLabel);
  });

  it("önerisi olmayan konuda ana konunun notu ve önerileri bir kez gösterilir", async () => {
    const exam = await insertExam();
    const paragraph = await groupId("Paragraf");
    const main = await topicId("Ana düşünce");
    const support = await topicId("Yardımcı düşünce");
    const [first, second] = [
      await insertQuestion(exam, { guidance_topic_id: main, sort_order: 1 }),
      await insertQuestion(exam, { guidance_topic_id: support, sort_order: 2 }),
    ];
    await env.DB.prepare("UPDATE guidance_groups SET advice_md = 'Her gün beş paragraf çöz.' WHERE id = ?")
      .bind(paragraph)
      .run();
    const video = await insertVideo("paragraf", "Paragraf soruları");
    await insert("guidance_items", { group_id: paragraph, kind: "video", video_id: video });

    const html = (await analysisOf({ [first]: "A", [second]: "A" }))?.html ?? "";
    expect(html.match(/href="\/videolar\/paragraf"/g)).toHaveLength(1);
    expect(html.match(/Her gün beş paragraf çöz\./g)).toHaveLength(1);
    expect(visibleText(html)).toContain(texts.sameItemsText);
  });

  it("aynı ortak metnin soruları sınavda art ardadır; metin her sorunun üstünde yazar", async () => {
    const exam = await insertExam();
    const passage = await insert("quiz_passages", {
      category_id: exam,
      title: "Kitap okumak (panelde görünen ad)",
      body_md: "Okumak ++düşünmektir++.",
    });
    const first = await insertQuestion(exam, { prompt: "Birinci soru", passage_id: passage, sort_order: 1 });
    const alone = await insertQuestion(exam, { prompt: "Metinsiz soru", sort_order: 2 });
    const last = await insertQuestion(exam, { prompt: "Üçüncü soru", passage_id: passage, sort_order: 3 });
    const html = await (await new Browser().get(`/kendini-dene/${EXAM_SLUG}`)).text();
    const order = [...html.matchAll(/data-quiz-question="(\d+)"/g)].map((match) => Number(match[1]));
    expect(order).toEqual([first, last, alone]);
    expect(html.match(/Okumak <u>düşünmektir<\/u>\./g)).toHaveLength(2);
    expect(html).not.toContain("panelde görünen ad");
    // Metin ilk sorusunda açık, sonrakinde kapalı gelir.
    expect(html.match(/<details class="quiz-passage" open/g)).toHaveLength(1);

    // Sonuç da aynı sırayla döner: tarayıcı ve sunucu soruları aynı numarayla anar.
    const result: unknown = await (await submit({ [first]: "A" })).json();
    expect(isQuizExamResult(result) && result.items.map((item) => item.id)).toEqual([first, last, alone]);
  });
});

describe("bütün denemelerin toplam analizi", () => {
  it("sayfa herkese aynıdır, arama motorlarına kapalıdır; giriş sayfası ona götürür", async () => {
    // Analiz çıkan bir deneme yokken kutu da yoktur; sayfa yine açılır (tarayıcıda eski denemeler kalmış olabilir).
    expect(await (await new Browser().get("/kendini-dene")).text()).not.toContain(GUIDANCE_PATH);
    await smallExam();
    const index = await (await new Browser().get("/kendini-dene")).text();
    expect(index).toContain(`href="${GUIDANCE_PATH}"`);
    expect(visibleText(index)).toContain(texts.bandText);

    const page = await new Browser().get(GUIDANCE_PATH);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toMatch(/<meta name="robots" content="noindex/);
    expect(html).toContain(`data-guidance-total="${GUIDANCE_PATH}"`);
    expect(visibleText(html)).toContain(texts.totalTitle);
    // Site haritasında yer almaz.
    expect(await (await new Browser().get("/sitemap.xml")).text()).not.toContain(GUIDANCE_PATH);
  });

  it("gönderilen sayıların analizi döner; denemelerin bugünkü adları gelir; hiçbir şey saklanmaz", async () => {
    const { main, spelling } = await smallExam();
    const before = await env.DB.prepare(
      "SELECT (SELECT COUNT(*) FROM quiz_answers) AS answers, (SELECT COUNT(*) FROM audit_log) AS audit",
    ).first();
    const response = await totalOf({
      exams: [EXAM_SLUG, "silinmis-deneme"],
      tallies: [
        [main, 4, 6, 2],
        [spelling, 9, 1, 0],
        [999_999, 0, 5, 0],
      ],
    });
    expect(response.exams).toEqual({ [EXAM_SLUG]: "Türkçe denemesi" });
    const text = visibleText(response.html);
    expect(text).toContain(texts.focusTitle);
    expect(text).toMatch(/1\. Ana düşünce Paragraf 12 soruda 6 yanlış, 2 boş/);
    // Soru numarası bir sınava aittir: toplamda yazılmaz.
    expect(text).not.toContain(`${texts.questionsLabel}:`);
    expect(
      await env.DB.prepare(
        "SELECT (SELECT COUNT(*) FROM quiz_answers) AS answers, (SELECT COUNT(*) FROM audit_log) AS audit",
      ).first(),
    ).toEqual(before);
  });

  it("silinmiş kategorilerden başka bir şey yoksa analiz boş döner", async () => {
    expect(await totalOf({ exams: [], tallies: [[999_999, 1, 2, 3]] })).toEqual({ html: "", exams: {} });
    expect(await totalOf({ exams: [], tallies: [] })).toEqual({ html: "", exams: {} });
  });

  it("biçimi bozuk, JSON olmayan ve sınırı aşan istekler reddedilir", async () => {
    const statuses = async (body: unknown) => (await total(body)).status;
    expect(await statuses({ exams: [], tallies: "x" })).toBe(422);
    expect(await statuses({ exams: ["Büyük Harf"], tallies: [] })).toBe(422);
    expect(await statuses({ exams: [], tallies: [[1, -1, 0, 0]] })).toBe(422);
    expect(await statuses(null)).toBe(422);
    expect((await total({ exams: [], tallies: [] }, { "Content-Type": "text/plain" })).status).toBe(415);
    const send = (body: BodyInit) =>
      new Browser().fetch(GUIDANCE_PATH, {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
      });
    expect((await send("{")).status).toBe(400);
    // Boyut sınırı Content-Length gelmese de uygulanır.
    const long = `{"exams":[],"tallies":[],"x":"${"a".repeat(40 * 1024)}"}`;
    expect((await send(long)).status).toBe(413);
    expect((await send(chunkedBody(long))).status).toBe(413);
  });

  it("başka siteden gönderim kabul edilmez", async () => {
    const response = await new Browser().fetch(GUIDANCE_PATH, {
      method: "POST",
      body: JSON.stringify({ exams: [], tallies: [] }),
      headers: { "Content-Type": "application/json" },
      origin: "https://ornek.com",
    });
    expect(response.status).toBe(403);
  });

  it("toplam ya da bölüm kapalıysa sayfa, istek ve bağlantılar yoktur", async () => {
    const { q1 } = await smallExam();
    for (const off of [{ totalEnabled: false }, { enabled: false }]) {
      await saveSetting("guidance", { ...texts, ...off });
      expect((await new Browser().get(GUIDANCE_PATH)).status, JSON.stringify(off)).toBe(404);
      expect((await total({ exams: [], tallies: [] })).status).toBe(404);
      expect(await (await new Browser().get("/kendini-dene")).text()).not.toContain(GUIDANCE_PATH);
    }
    // Yalnız toplam kapalıyken sınavın analizi çıkar, toplamın bağlantısı çıkmaz.
    await saveSetting("guidance", { ...texts, totalEnabled: false });
    const html = (await analysisOf({ [q1]: "A" }))?.html ?? "";
    expect(html).toContain("Ana düşünce");
    expect(html).not.toContain(GUIDANCE_PATH);
  });
});
