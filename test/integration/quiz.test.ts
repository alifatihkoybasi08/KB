// Kendini Dene: sayfalar, menü ve ana sayfa şeridi, cevap ve istatistik, kategorinin gösterim ayarları, sınırlar,
// betik kapalıyken sonuç sayfası, önbellek, panel (kategori ve soru kaydı, denetimler, liste süzgeci, istatistiği
// sıfırlama, silme) ve KVKK saklama süresi.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hmacHex } from "../../src/lib/crypto.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { quizDay } from "../../src/services/quiz.ts";
import { isQuizResult, QUIZ_LIMITS, type QuizResult, quizClientTexts } from "../../src/shared/quiz.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const texts = DEFAULT_SETTINGS.quiz;
const SLUG = "yazim-yanlislari";
const MISSING = "Bu soru yayından kaldırılmış olabilir. Sayfayı yenileyip tekrar dene.";
const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

interface CategoryFields {
  slug: string;
  name: string;
  description: string;
  default_prompt: string;
  reveal: "answer" | "result" | "none";
  show_stats: number;
  sort_order: number;
  is_active: number;
}

async function insertCategory(fields: Partial<CategoryFields> = {}): Promise<number> {
  const row: CategoryFields = {
    slug: SLUG,
    name: "Yazım yanlışları",
    description: "Tabela ve broşürlerdeki yazım yanlışları.",
    default_prompt: "Görseldeki ifadenin doğru yazımı hangisidir?",
    reveal: "answer",
    show_stats: 1,
    sort_order: 0,
    is_active: 1,
    ...fields,
  };
  const inserted = await env.DB.prepare(
    `INSERT INTO quiz_categories (slug, name, description, default_prompt, reveal, show_stats, sort_order, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      row.slug,
      row.name,
      row.description,
      row.default_prompt,
      row.reveal,
      row.show_stats,
      row.sort_order,
      row.is_active,
    )
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

interface QuestionFields {
  kind: "choice" | "text";
  prompt: string;
  image_alt: string;
  option_a: string;
  option_b: string;
  option_c: string;
  correct: string | null;
  accepted: string;
  case_sensitive: number;
  explanation_md: string;
  status: "draft" | "published";
  sort_order: number;
}

async function insertQuestion(categoryId: number, fields: Partial<QuestionFields> = {}): Promise<number> {
  const row: QuestionFields = {
    kind: "choice",
    prompt: "",
    image_alt: "Bir mağaza camındaki indirim afişi.",
    option_a: "Herkeze indirim",
    option_b: "Herkese indirim",
    option_c: "",
    correct: "B",
    accepted: "",
    case_sensitive: 0,
    explanation_md: "**Herkes** sözcüğü s ile yazılır; yönelme ekiyle “herkese” olur.",
    status: "published",
    sort_order: 0,
    ...fields,
  };
  const inserted = await env.DB.prepare(
    `INSERT INTO quiz_questions (category_id, kind, prompt, image_alt, option_a, option_b, option_c, correct, accepted,
                                 case_sensitive, explanation_md, status, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      categoryId,
      row.kind,
      row.prompt,
      row.image_alt,
      row.option_a,
      row.option_b,
      row.option_c,
      row.correct,
      row.accepted,
      row.case_sensitive,
      row.explanation_md,
      row.status,
      row.sort_order,
    )
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

/** Yazarak cevaplanan soru (kabul edilen cevap: birkaç). */
function textQuestion(categoryId: number, fields: Partial<QuestionFields> = {}): Promise<number> {
  return insertQuestion(categoryId, {
    kind: "text",
    prompt: "Görseldeki **bir kaç** sözcüğünü doğru yaz.",
    option_a: "",
    option_b: "",
    correct: null,
    accepted: "birkaç",
    explanation_md: "“Birkaç” her zaman bitişik yazılır.",
    ...fields,
  });
}

function answer(
  browser: Browser,
  id: number,
  fields: Record<string, string>,
  init: { slug?: string; json?: boolean; origin?: string | null } = {},
): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return browser.fetch(`/kendini-dene/${init.slug ?? SLUG}/${id}/cevap`, {
    method: "POST",
    body: form,
    headers: init.json === false ? {} : { Accept: "application/json" },
    origin: init.origin,
  });
}

async function answerJson(
  browser: Browser,
  id: number,
  fields: Record<string, string>,
  slug = SLUG,
): Promise<QuizResult> {
  const response = await answer(browser, id, fields, { slug });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body: unknown = await response.json();
  expect(isQuizResult(body)).toBe(true);
  return body as QuizResult;
}

async function problem(response: Response): Promise<{ status: number; detail: string | undefined }> {
  const body = (await response.json()) as { detail?: string };
  return { status: response.status, detail: body.detail };
}

async function counts(id: number) {
  return env.DB.prepare(
    `SELECT answer_count, correct_count, count_a, count_b, count_c, count_d, count_e
       FROM quiz_questions WHERE id = ?`,
  )
    .bind(id)
    .first<Record<string, number>>();
}

async function answerRows(id: number) {
  const rows = await env.DB.prepare(
    "SELECT device_hash, choice, is_correct FROM quiz_answers WHERE question_id = ? ORDER BY created_at, device_hash",
  )
    .bind(id)
    .all<{ device_hash: string; choice: string | null; is_correct: number | null }>();
  return rows.results;
}

/** Sitenin o günkü sayacı: bütün siteden istatistiğe sayılan cevaplar. */
async function siteDayCount(day: string): Promise<number | null> {
  const row = await env.DB.prepare("SELECT answers FROM quiz_day_counts WHERE day = ?")
    .bind(day)
    .first<{ answers: number }>();
  return row?.answers ?? null;
}

/** Ağın günlük sayaçları (question_id 0: bütün sorulardaki toplam). */
async function ipCounts(ip: string) {
  const rows = await env.DB.prepare(
    "SELECT day, question_id, answers FROM quiz_ip_counts WHERE ip_hash = ? ORDER BY day, question_id",
  )
    .bind(await hmacHex(env.HASH_SECRET, "ip", ip))
    .all<{ day: string; question_id: number; answers: number }>();
  return rows.results;
}

async function answerTotal(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_answers").first<{ n: number }>();
  return row?.n ?? 0;
}

const asHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const fromHtml = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

const NOINDEX = '<meta name="robots" content="noindex, nofollow"/>';
const QUIZ_BAND = 'aria-labelledby="kendini-dene-bandi-baslik"';
const ASK_BAND = 'aria-labelledby="soru-bandi-baslik"';
const NAV_LINK = 'href="/kendini-dene"';

describe("Kendini Dene sayfaları", () => {
  it("yayında sorusu yokken menüde ve ana sayfada görünmez; ana sayfada Soru sor şeridi hiç yoktur", async () => {
    const visitor = new Browser();
    const home = async () => (await visitor.get("/")).text();

    let html = await home();
    expect(html).not.toContain(ASK_BAND);
    expect(html).not.toContain(QUIZ_BAND);
    expect(html).not.toContain("band--highlight");
    expect(html).not.toContain(NAV_LINK);
    const empty = await visitor.get("/kendini-dene");
    expect(empty.status).toBe(200);
    const emptyHtml = await empty.text();
    expect(emptyHtml).toContain(asHtml(texts.emptyText));
    expect(emptyHtml).toContain(NOINDEX);

    // Taslak soru ve gizli kategorideki soru sayılmaz.
    const categoryId = await insertCategory();
    const questionId = await insertQuestion(categoryId, { status: "draft" });
    const hidden = await insertCategory({ slug: "gizli", name: "Gizli kategori", is_active: 0 });
    await insertQuestion(hidden);
    html = await home();
    expect(html).not.toContain(QUIZ_BAND);
    expect(html).not.toContain(NAV_LINK);

    await env.DB.prepare("UPDATE quiz_questions SET status = 'published' WHERE id = ?").bind(questionId).run();
    html = await home();
    expect(html).toContain(QUIZ_BAND);
    expect(html).not.toContain(ASK_BAND);
    expect(html).toContain(asHtml(DEFAULT_SETTINGS.home.quizBandTitle));
    expect(html).toContain(NAV_LINK);

    const index = await (await visitor.get("/kendini-dene")).text();
    expect(index).not.toContain(NOINDEX);
    expect(index).toContain(`data-quiz-category="${SLUG}"`);
    expect(index).toContain('data-quiz-count="1"');
    expect(index).toContain("Yazım yanlışları");
    expect(index).not.toContain("Gizli kategori");

    const sitemap = await (await visitor.get("/sitemap.xml")).text();
    expect(sitemap).toContain("<loc>http://localhost:8787/kendini-dene</loc>");
    expect(sitemap).toContain(`<loc>http://localhost:8787/kendini-dene/${SLUG}</loc>`);
    expect(sitemap).not.toContain("/kendini-dene/gizli");
  });

  it("kategori sayfası soruları sırayla listeler; doğru cevap, kabul edilen cevap ve açıklama sayfada yoktur", async () => {
    const categoryId = await insertCategory();
    const choice = await insertQuestion(categoryId, { sort_order: 2 });
    const text = await textQuestion(categoryId, { sort_order: 1 });
    const draft = await insertQuestion(categoryId, { status: "draft", option_a: "Taslak şık" });

    const response = await new Browser().get(`/kendini-dene/${SLUG}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).not.toContain(NOINDEX);
    expect(html.indexOf(`id="soru-${text}"`)).toBeGreaterThan(0);
    expect(html.indexOf(`id="soru-${text}"`)).toBeLessThan(html.indexOf(`id="soru-${choice}"`));
    expect(html).not.toContain(`soru-${draft}`);
    expect(html).not.toContain("Taslak şık");
    expect(html).toContain(`action="/kendini-dene/${SLUG}/${choice}/cevap"`);
    expect(html).toContain(`action="/kendini-dene/${SLUG}/${text}/cevap"`);
    expect(html).toContain("Herkeze indirim");
    expect(html).toContain('name="secim" value="B"');
    expect(html).not.toContain('name="secim" value="C"');
    expect(html).toContain('name="cevap"');
    expect(html).toContain(`maxlength="${QUIZ_LIMITS.textAnswerMax}"`);
    // Soru metni boşsa kategorinin varsayılan soru metni görünür.
    expect(html).toContain("Görseldeki ifadenin doğru yazımı hangisidir?");
    expect(html).toContain("<strong>bir kaç</strong>");
    // Cevap ve açıklama yalnız cevaptan sonra, cevabın yanıtıyla gelir.
    expect(html).not.toContain("ile yazılır");
    expect(html).not.toContain("bitişik yazılır");
    expect(html).not.toContain("birkaç");
    // Betiğin yazıları sayfadadır ve panelden gelen ayarlarla aynıdır.
    const raw = /data-quiz-texts="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(JSON.parse(fromHtml(raw))).toEqual(quizClientTexts(texts));
  });

  it("gizli ya da olmayan kategori bulunmaz; sorusu olmayan kategori arama motorlarına kapalıdır", async () => {
    await insertCategory({ slug: "gizli", is_active: 0 });
    await insertCategory({ slug: "bos", name: "Boş kategori" });
    const visitor = new Browser();
    expect((await visitor.get("/kendini-dene/gizli")).status).toBe(404);
    expect((await visitor.get("/kendini-dene/olmayan")).status).toBe(404);
    expect((await visitor.get("/kendini-dene/Buyuk-Harf")).status).toBe(404);
    const empty = await visitor.get("/kendini-dene/bos");
    expect(empty.status).toBe(200);
    const html = await empty.text();
    expect(html).toContain(asHtml(texts.emptyText));
    expect(html).toContain(NOINDEX);
  });
});

describe("Kendini Dene cevapları", () => {
  it("şıklı soru değerlendirilir; doğru şık, açıklama ve sayılar döner; cihaz başına ilk cevap sayılır", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    const before = await env.DB.prepare("SELECT updated_at FROM quiz_questions WHERE id = ?")
      .bind(id)
      .first<{ updated_at: string }>();
    const first = new Browser("203.0.113.10");

    const wrong = await answerJson(first, id, { secim: "A" });
    expect(wrong).toMatchObject({
      kind: "choice",
      reveal: "answer",
      choice: "A",
      correct: false,
      answer: "B",
      answerText: null,
      stats: { counts: [1, 0], total: 1, correct: null },
      counted: true,
      repeat: false,
    });
    expect(wrong.explanation).toContain("<strong>Herkes</strong>");
    // Cevap kaydında cihaz çerezinin kendisi değil özeti durur; IP cevap kaydına hiç yazılmaz.
    const device = first.cookies.get("kb_cihaz") ?? "";
    expect(device).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await answerRows(id)).toEqual([
      { device_hash: await hmacHex(env.HASH_SECRET, "device", device), choice: "A", is_correct: 0 },
    ]);
    // IP'nin özeti yalnız ağın o günkü sayaçlarında durur: bütün sorular (0) ve bu soru.
    const today = quizDay(Date.now());
    const firstCounts = [
      { day: today, question_id: 0, answers: 1 },
      { day: today, question_id: id, answers: 1 },
    ];
    expect(await ipCounts(first.ip)).toEqual(firstCounts);
    expect(await siteDayCount(today)).toBe(1);

    // Aynı cihazın ikinci cevabı değerlendirilir ama sayılmaz; sayaçlar da artmaz.
    const again = await answerJson(first, id, { secim: "B" });
    expect(again).toMatchObject({ choice: "B", correct: true, counted: false, repeat: true });
    expect(again.stats).toEqual({ counts: [1, 0], total: 1, correct: null });
    expect(await ipCounts(first.ip)).toEqual(firstCounts);
    expect(await siteDayCount(today)).toBe(1);

    const second = await answerJson(new Browser("203.0.113.11"), id, { secim: "B" });
    expect(second).toMatchObject({ correct: true, counted: true, repeat: false });
    expect(second.stats).toEqual({ counts: [1, 1], total: 2, correct: null });
    // Sitenin sayacı artar; yeni ağın sayaçları ayrı tutulur.
    expect(await siteDayCount(today)).toBe(2);
    expect(await ipCounts("203.0.113.11")).toEqual([
      { day: today, question_id: 0, answers: 1 },
      { day: today, question_id: id, answers: 1 },
    ]);
    expect(await ipCounts(first.ip)).toEqual(firstCounts);
    expect(await counts(id)).toEqual({
      answer_count: 2,
      correct_count: 1,
      count_a: 1,
      count_b: 1,
      count_c: 0,
      count_d: 0,
      count_e: 0,
    });
    // Sayılar sürüm sayılmaz: panelde açık düzenleme formu çakışmaya düşmez.
    const after = await env.DB.prepare("SELECT updated_at FROM quiz_questions WHERE id = ?")
      .bind(id)
      .first<{ updated_at: string }>();
    expect(after?.updated_at).toBe(before?.updated_at);
  });

  it("yazarak verilen cevap kabul edilen cevaplarla karşılaştırılır; yazılan metin saklanmaz", async () => {
    const categoryId = await insertCategory();
    const id = await textQuestion(categoryId, { accepted: "birkaç\nbirkaç tane" });

    const right = await answerJson(new Browser("203.0.113.20"), id, { cevap: "  Birkaç. " });
    expect(right).toMatchObject({
      kind: "text",
      choice: null,
      correct: true,
      answer: null,
      answerText: "birkaç",
      stats: { counts: [], total: 1, correct: 1 },
      counted: true,
    });
    expect(right.explanation).toContain("bitişik yazılır");
    const wrong = await answerJson(new Browser("203.0.113.21"), id, { cevap: "bir kaç" });
    expect(wrong).toMatchObject({ correct: false, answerText: "birkaç", stats: { total: 2, correct: 1 } });

    const rows = await answerRows(id);
    expect(rows.map((row) => row.choice)).toEqual([null, null]);
    expect(rows.map((row) => row.is_correct).sort()).toEqual([0, 1]);
    const stored = await env.DB.prepare("SELECT * FROM quiz_answers").all();
    expect(JSON.stringify(stored.results)).not.toMatch(/kaç/i);

    const browser = new Browser("203.0.113.22");
    expect(await problem(await answer(browser, id, { cevap: "   " }))).toEqual({
      status: 422,
      detail: "Cevabını yaz.",
    });
    expect(await problem(await answer(browser, id, { cevap: "a".repeat(QUIZ_LIMITS.textAnswerMax + 1) }))).toEqual({
      status: 422,
      detail: `Cevap en çok ${QUIZ_LIMITS.textAnswerMax} karakter olabilir.`,
    });
    expect(await counts(id)).toMatchObject({ answer_count: 2, correct_count: 1 });
  });

  it("kabul edilen cevabı olmayan soruda ziyaretçi açıklamaya bakıp kendini değerlendirir", async () => {
    const categoryId = await insertCategory();
    const id = await textQuestion(categoryId, { accepted: "", explanation_md: "Doğrusu: **birkaç**." });
    const result = await answerJson(new Browser(), id, { cevap: "bir kaç" });
    expect(result).toMatchObject({ correct: null, answerText: null, stats: { total: 1, correct: null } });
    expect(result.explanation).toContain("<strong>birkaç</strong>");
    expect((await answerRows(id))[0]?.is_correct).toBeNull();
  });

  it("kategorinin ayarları: yalnız doğru mu yanlış mı, hiçbiri ve istatistik kapalı", async () => {
    const result = await insertCategory({ slug: "yalniz-sonuc", reveal: "result" });
    const resultQuestion = await insertQuestion(result);
    expect(await answerJson(new Browser(), resultQuestion, { secim: "A" }, "yalniz-sonuc")).toMatchObject({
      reveal: "result",
      correct: false,
      answer: null,
      answerText: null,
      explanation: null,
      stats: { counts: [1, 0], total: 1 },
    });

    const exam = await insertCategory({ slug: "deneme", reveal: "none", show_stats: 0 });
    const examChoice = await insertQuestion(exam);
    const examText = await textQuestion(exam);
    expect(await answerJson(new Browser("203.0.113.30"), examChoice, { secim: "B" }, "deneme")).toEqual({
      kind: "choice",
      reveal: "none",
      choice: "B",
      correct: null,
      answer: null,
      answerText: null,
      explanation: null,
      stats: null,
      counted: true,
      repeat: false,
    });
    expect(await answerJson(new Browser("203.0.113.30"), examText, { cevap: "birkaç" }, "deneme")).toMatchObject({
      correct: null,
      answerText: null,
      explanation: null,
      stats: null,
    });
    // Sonuç gösterilmese de cevap değerlendirilip saklanır (ileride deneme sınavının puanı için).
    expect((await answerRows(examChoice))[0]?.is_correct).toBe(1);
    expect((await answerRows(examText))[0]?.is_correct).toBe(1);
  });

  it("yayında olmayan, başka kategorideki ya da gizli kategorideki soruya ve geçersiz şıkka cevap verilmez", async () => {
    const categoryId = await insertCategory();
    const other = await insertCategory({ slug: "baska" });
    const hidden = await insertCategory({ slug: "gizli", is_active: 0 });
    const published = await insertQuestion(categoryId);
    const draft = await insertQuestion(categoryId, { status: "draft" });
    const elsewhere = await insertQuestion(other);
    const inHidden = await insertQuestion(hidden);
    const browser = new Browser();

    expect(await problem(await answer(browser, draft, { secim: "B" }))).toEqual({ status: 404, detail: MISSING });
    expect(await problem(await answer(browser, elsewhere, { secim: "B" }))).toEqual({ status: 404, detail: MISSING });
    expect(await problem(await answer(browser, inHidden, { secim: "B" }, { slug: "gizli" }))).toEqual({
      status: 404,
      detail: MISSING,
    });
    expect(await problem(await answer(browser, 999_999, { secim: "B" }))).toEqual({ status: 404, detail: MISSING });
    expect(await problem(await answer(browser, published, { secim: "C" }))).toEqual({
      status: 422,
      detail: "Bir şık seç.",
    });
    expect(await problem(await answer(browser, published, {}))).toEqual({ status: 422, detail: "Bir şık seç." });
    expect((await answer(browser, published, { secim: "B" }, { origin: "https://baska-site.example" })).status).toBe(
      403,
    );
    expect(await answerTotal()).toBe(0);
    expect(await counts(published)).toMatchObject({ answer_count: 0 });
  });

  it("aynı ağdan bir günde çok cevap gelirse cevap değerlendirilir ama istatistiğe sayılmaz", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    const ip = "198.51.100.7";
    const ipHash = await hmacHex(env.HASH_SECRET, "ip", ip);
    const today = quizDay(Date.now());
    const setCount = (day: string, questionId: number, answers: number) =>
      env.DB.prepare(
        `INSERT INTO quiz_ip_counts (ip_hash, day, question_id, answers) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (ip_hash, day, question_id) DO UPDATE SET answers = excluded.answers`,
      )
        .bind(ipHash, day, questionId, answers)
        .run();

    // Soru başına sınır
    await setCount(today, id, QUIZ_LIMITS.perIpPerQuestionPerDay);
    const limited = await answerJson(new Browser(ip), id, { secim: "B" });
    expect(limited).toMatchObject({ correct: true, answer: "B", counted: false, repeat: false });
    expect(await counts(id)).toMatchObject({ answer_count: 0, count_b: 0 });
    // Sayılmayan cevap kaydedilmez, ağın sayaçlarını da artırmaz.
    expect(await answerTotal()).toBe(0);
    expect(await ipCounts(ip)).toEqual([{ day: today, question_id: id, answers: QUIZ_LIMITS.perIpPerQuestionPerDay }]);
    expect(await answerJson(new Browser("192.0.2.55"), id, { secim: "B" })).toMatchObject({ counted: true });
    // Dünkü sayaçlar sınıra girmez.
    const yesterday = quizDay(Date.now() - 24 * 60 * 60 * 1000);
    await env.DB.prepare("UPDATE quiz_ip_counts SET day = ? WHERE ip_hash = ?").bind(yesterday, ipHash).run();
    expect(await answerJson(new Browser(ip), id, { secim: "B" })).toMatchObject({ counted: true });

    // Günlük sınır (bütün sorular)
    await env.DB.prepare("DELETE FROM quiz_ip_counts").run();
    await setCount(today, 0, QUIZ_LIMITS.perIpPerDay);
    expect(await answerJson(new Browser(ip), id, { secim: "A" })).toMatchObject({ correct: false, counted: false });
    expect(await answerJson(new Browser("192.0.2.56"), id, { secim: "A" })).toMatchObject({ counted: true });
    expect(await counts(id)).toMatchObject({ answer_count: 3, count_a: 1, count_b: 2 });
  });

  it("bütün siteden bir günde sayılan cevaplar sınıra ulaşınca cevap değerlendirilir ama sayılmaz", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    const today = quizDay(Date.now());
    await env.DB.prepare("INSERT INTO quiz_day_counts (day, answers) VALUES (?, ?)")
      .bind(today, QUIZ_LIMITS.perSitePerDay - 1)
      .run();

    // Sınırdan önceki son cevap sayılır.
    expect(await answerJson(new Browser("203.0.113.50"), id, { secim: "B" })).toMatchObject({ counted: true });
    expect(await siteDayCount(today)).toBe(QUIZ_LIMITS.perSitePerDay);
    // Sonrakiler değerlendirilir, sonucu ve sayıları gösterilir; hiçbir şey yazılmaz.
    const limited = await answerJson(new Browser("203.0.113.51"), id, { secim: "A" });
    expect(limited).toMatchObject({
      correct: false,
      answer: "B",
      stats: { counts: [0, 1], total: 1 },
      counted: false,
      repeat: false,
    });
    expect(await siteDayCount(today)).toBe(QUIZ_LIMITS.perSitePerDay);
    expect(await ipCounts("203.0.113.51")).toEqual([]);
    expect(await answerTotal()).toBe(1);
    // Dünkü sayaç sınıra girmez.
    const yesterday = quizDay(Date.now() - 24 * 60 * 60 * 1000);
    await env.DB.prepare("UPDATE quiz_day_counts SET day = ?").bind(yesterday).run();
    expect(await answerJson(new Browser("203.0.113.52"), id, { secim: "A" })).toMatchObject({ counted: true });
    expect(await siteDayCount(today)).toBe(1);
    expect(await counts(id)).toMatchObject({ answer_count: 2, count_a: 1, count_b: 1 });
  });

  it("kayıt yazılamazsa cevap yine değerlendirilir; toplu işlemden hiçbir şey yazılmaz", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    // Veritabanının yazmayı reddettiği durumu (ör. günlük yazma sınırı) bir tetikleyiciyle canlandırır.
    await env.DB.prepare(
      "CREATE TRIGGER quiz_answers_fail BEFORE INSERT ON quiz_answers BEGIN SELECT RAISE(ABORT, 'yazma reddedildi'); END",
    ).run();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await answerJson(new Browser("203.0.113.40"), id, { secim: "B" });
      expect(result).toMatchObject({
        correct: true,
        answer: "B",
        stats: { counts: [0, 0], total: 0 },
        counted: false,
        repeat: false,
      });
      const logged = errors.mock.calls.map((call) => String(call[0]));
      expect(logged.some((line) => line.includes('"msg":"quiz_answer_write_failed"'))).toBe(true);
    } finally {
      errors.mockRestore();
      await env.DB.prepare("DROP TRIGGER quiz_answers_fail").run();
    }
    expect(await counts(id)).toMatchObject({ answer_count: 0, count_b: 0 });
    expect(await ipCounts("203.0.113.40")).toEqual([]);
    expect(await siteDayCount(quizDay(Date.now()))).toBeNull();
  });

  it("betik kapalıyken cevap ayrı bir sonuç sayfasında gösterilir", async () => {
    const categoryId = await insertCategory();
    const choice = await insertQuestion(categoryId);
    const text = await textQuestion(categoryId, { sort_order: 1 });
    const browser = new Browser();

    const response = await answer(browser, choice, { secim: "A" }, { json: false });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toContain("text/html");
    let html = await response.text();
    expect(html).toContain(NOINDEX);
    expect(html).toContain("quiz-verdict quiz-verdict--wrong");
    expect(html).toContain(asHtml(texts.wrongText));
    expect(html).toContain("quiz-result quiz-result--correct");
    expect(html).toContain("quiz-result quiz-result--mine");
    expect(html).toContain(`${texts.totalLabel}: 1`);
    expect(html).toContain("<strong>Herkes</strong>");
    expect(html).toContain(`href="/kendini-dene/${SLUG}#soru-${text}"`);
    expect(html).toContain(asHtml(texts.nextLabel));
    expect(html).not.toContain(asHtml(texts.repeatText));

    // Aynı soruyu yeniden cevaplayan, ilk cevabının sayıldığını görür.
    html = await (await answer(browser, choice, { secim: "B" }, { json: false })).text();
    expect(html).toContain("quiz-verdict quiz-verdict--correct");
    expect(html).toContain(asHtml(texts.repeatText));

    // Son soru: sonraki soru bağlantısı yok; yazılan cevap ve doğru cevap görünür.
    html = await (await answer(browser, text, { cevap: "bir kaç" }, { json: false })).text();
    expect(html).toContain(`<dt>${asHtml(texts.mineLabel)}</dt><dd>bir kaç</dd>`);
    expect(html).toContain(`<dt>${asHtml(texts.correctLabel)}</dt><dd>birkaç</dd>`);
    expect(html).not.toContain("#soru-");
    expect(html).toContain(`href="/kendini-dene/${SLUG}"`);

    const invalid = await answer(browser, choice, {}, { json: false });
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).toContain("Bir şık seç.");
  });
});

describe("Kendini Dene önbelleği", () => {
  it("cevaplar önbelleği etkilemez; panelde soru değişince kategori sayfası, ana sayfa ve menü yenilenir", async () => {
    const categoryId = await insertCategory();
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;

    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("MISS");
    expect((await visitor.get("/")).headers.get("X-Cache")).toBe("HIT");

    // Panelden ilk soru eklenince ana sayfanın önbellekteki kopyası silinir: şerit ve menü bağlantısı görünür.
    const newPage = await (await admin.get("/yonetim/icerik/kendini-dene/yeni")).text();
    const form = questionForm(hiddenValue(newPage, "_csrf"), "", { category_id: String(categoryId) });
    const created = await admin.post("/yonetim/icerik/kendini-dene/yeni", form);
    expect(created.status, await created.clone().text()).toBe(303);
    const location = created.headers.get("Location") ?? "";
    const id = Number(location.split("/").pop());
    const home = await visitor.get("/");
    expect(home.headers.get("X-Cache")).toBe("MISS");
    const homeHtml = await home.text();
    expect(homeHtml).toContain(QUIZ_BAND);
    expect(homeHtml).toContain(NAV_LINK);

    const page = `/kendini-dene/${SLUG}`;
    expect((await visitor.get(page)).headers.get("X-Cache")).toBe("MISS");
    expect((await visitor.get(page)).headers.get("X-Cache")).toBe("HIT");
    const answered = await answer(visitor, id, { secim: "A" });
    expect(answered.status).toBe(200);
    expect((await visitor.get(page)).headers.get("X-Cache")).toBe("HIT");

    const editPage = await (await admin.get(location)).text();
    const edit = questionForm(hiddenValue(editPage, "_csrf"), hiddenValue(editPage, "surum"), {
      category_id: String(categoryId),
      option_a: "Herkeze büyük indirim",
    });
    expect((await admin.post(location, edit)).status).toBe(303);
    const fresh = await visitor.get(page);
    expect(fresh.headers.get("X-Cache")).toBe("MISS");
    expect(await fresh.text()).toContain("Herkeze büyük indirim");
  });
});

/** Panelde soru formu: şıklı, doğru şık B. */
function questionForm(csrf: string, version: string, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  const values: Record<string, string> = {
    _csrf: csrf,
    surum: version,
    category_id: "",
    kind: "choice",
    image_alt: "",
    prompt: "Afişteki ifadenin doğru yazımı hangisidir?",
    option_a: "Herkeze indirim",
    option_b: "Herkese indirim",
    option_c: "",
    option_d: "",
    option_e: "",
    correct: "B",
    accepted: "",
    explanation_md: "**Herkes** sözcüğü s ile yazılır.",
    status: "published",
    sort_order: "0",
    ...fields,
  };
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return form;
}

describe("Kendini Dene paneli", () => {
  async function saveCategory(admin: Browser, fields: Record<string, string>): Promise<Response> {
    const page = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler/yeni")).text();
    const form = new FormData();
    const values: Record<string, string> = {
      _csrf: hiddenValue(page, "_csrf"),
      surum: "",
      name: "Yazım yanlışları",
      slug: "",
      description: "",
      default_prompt: "",
      reveal: "answer",
      show_stats: "1",
      sort_order: "0",
      is_active: "1",
      ...fields,
    };
    for (const [name, value] of Object.entries(values)) form.set(name, value);
    return admin.post("/yonetim/icerik/kendini-dene-kategoriler/yeni", form);
  }

  async function newQuestion(admin: Browser, fields: Record<string, string>): Promise<Response> {
    const page = await (await admin.get("/yonetim/icerik/kendini-dene/yeni")).text();
    return admin.post("/yonetim/icerik/kendini-dene/yeni", questionForm(hiddenValue(page, "_csrf"), "", fields));
  }

  it("kategori ve sorular panelden eklenir; türüne uymayan ya da eksik soru kaydedilmez", async () => {
    const admin = await signedInAdmin();
    // Adres alanı betiğe addan üretileceğini söyler (src/client/admin.ts, initSlugs).
    const form = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler/yeni")).text();
    expect(form).toMatch(/<input[^>]*name="slug"[^>]*data-slug-from="alan-name"/);
    const saved = await saveCategory(admin, {});
    expect(saved.status, await saved.clone().text()).toBe(303);
    const category = await env.DB.prepare("SELECT id, slug, reveal, show_stats, is_active FROM quiz_categories").first<{
      id: number;
      slug: string;
    }>();
    expect(category).toMatchObject({ slug: SLUG, reveal: "answer", show_stats: 1, is_active: 1 });
    const categoryId = String(category?.id);

    const rejected = async (fields: Record<string, string>, message: string) => {
      const response = await newQuestion(admin, { category_id: categoryId, ...fields });
      expect(response.status).toBe(422);
      expect(await response.text()).toContain(asHtml(message));
    };
    // Soru metni de kategorinin varsayılan soru metni de boş.
    await rejected({ prompt: "" }, "Bu kategorinin varsayılan soru metni boş.");
    await rejected({ correct: "" }, "Doğru şıkkı seçin.");
    await rejected({ correct: "C" }, "Doğru şık, doldurduğunuz şıklardan biri olmalı.");
    await rejected({ option_b: "", correct: "A" }, "Şıklı soruda en az iki şık gerekir");
    await rejected({ option_d: "Herkesse indirim" }, "Şıkları sırayla doldurun");
    await rejected({ accepted: "herkese" }, "Kabul edilen cevaplar yalnız yazarak cevaplanan soruda kullanılır");
    await rejected({ kind: "text", correct: "", accepted: "birkaç" }, "Yazarak cevaplanan soruda şık olmaz");
    await rejected(
      { kind: "text", option_a: "", option_b: "", correct: "", accepted: "", explanation_md: "" },
      "en az bir kabul edilen cevap ya da bir açıklama gerekir",
    );
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_questions").first<{ n: number }>())?.n).toBe(0);

    const choice = await newQuestion(admin, { category_id: categoryId, case_sensitive: "1" });
    expect(choice.status, await choice.clone().text()).toBe(303);
    const text = await newQuestion(admin, {
      category_id: categoryId,
      kind: "text",
      prompt: "Görseldeki **bir kaç** sözcüğünü doğru yaz.",
      option_a: "",
      option_b: "",
      correct: "",
      accepted: "birkaç",
      case_sensitive: "1",
      explanation_md: "",
    });
    expect(text.status, await text.clone().text()).toBe(303);
    const rows = await env.DB.prepare(
      "SELECT kind, correct, case_sensitive, status FROM quiz_questions ORDER BY id",
    ).all();
    // Büyük/küçük harf ayrımı yalnız yazarak cevaplanan soruda saklanır.
    expect(rows.results).toEqual([
      { kind: "choice", correct: "B", case_sensitive: 0, status: "published" },
      { kind: "text", correct: null, case_sensitive: 1, status: "published" },
    ]);
    const audit = await env.DB.prepare(
      "SELECT entity, action FROM audit_log WHERE entity LIKE 'quiz_%' ORDER BY id",
    ).all();
    expect(audit.results).toEqual([
      { entity: "quiz_categories", action: "resource.create" },
      { entity: "quiz_questions", action: "resource.create" },
      { entity: "quiz_questions", action: "resource.create" },
    ]);

    const page = await (await new Browser().get(`/kendini-dene/${SLUG}`)).text();
    expect(page).toContain("Afişteki ifadenin doğru yazımı hangisidir?");
    expect(page).toContain("<strong>bir kaç</strong>");

    // Varsayılan soru metni girilince soru metni boş bırakılabilir.
    const page2 = await (await admin.get(`/yonetim/icerik/kendini-dene-kategoriler/${categoryId}`)).text();
    const edit = new FormData();
    for (const [name, value] of Object.entries({
      _csrf: hiddenValue(page2, "_csrf"),
      surum: hiddenValue(page2, "surum"),
      name: "Yazım yanlışları",
      slug: SLUG,
      description: "",
      default_prompt: "Görseldeki ifadenin doğru yazımı hangisidir?",
      reveal: "answer",
      show_stats: "1",
      sort_order: "0",
      is_active: "1",
    }))
      edit.set(name, value);
    expect((await admin.post(`/yonetim/icerik/kendini-dene-kategoriler/${categoryId}`, edit)).status).toBe(303);
    expect((await newQuestion(admin, { category_id: categoryId, prompt: "" })).status).toBe(303);
  });

  it("liste kategoriye göre süzülür; cevap sayısı ve doğru cevap oranı görünür", async () => {
    const spelling = await insertCategory();
    const exam = await insertCategory({ slug: "kpss-deneme", name: "KPSS deneme sınavı", sort_order: 1 });
    const first = await insertQuestion(spelling, { image_alt: "", option_a: "Yalnış park", option_b: "Yanlış park" });
    await insertQuestion(exam, { prompt: "Hangi cümlede **yazım yanlışı** vardır?" });
    await env.DB.prepare("UPDATE quiz_questions SET count_a = 1, count_b = 3, answer_count = 4 WHERE id = ?")
      .bind(first)
      .run();
    const admin = await signedInAdmin();

    const all = await (await admin.get("/yonetim/icerik/kendini-dene")).text();
    expect(all).toContain("Yalnış park · Yanlış park");
    expect(all).toContain("Hangi cümlede yazım yanlışı vardır?");
    expect(all).toContain('<th scope="col">Cevap</th>');
    expect(all).toContain("%75");

    const filtered = await (await admin.get(`/yonetim/icerik/kendini-dene?kategori=${exam}`)).text();
    expect(filtered).toContain("Hangi cümlede yazım yanlışı vardır?");
    expect(filtered).not.toContain("Yalnış park · Yanlış park");
    expect(filtered).toMatch(new RegExp(`<option value="${exam}" selected="">`));

    const categories = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler")).text();
    expect(categories).toContain("KPSS deneme sınavı");
    expect(categories).toContain('<th scope="col">Soru</th>');
  });

  it("sorunun istatistiği panelde görünür ve sıfırlanır; sonra gelen cevaplar yeniden sayılır", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    const visitors = [new Browser("203.0.113.1"), new Browser("203.0.113.2"), new Browser("203.0.113.3")];
    for (const [index, visitor] of visitors.entries()) {
      await answerJson(visitor, id, { secim: index === 0 ? "A" : "B" });
    }
    const admin = await signedInAdmin();
    const path = `/yonetim/icerik/kendini-dene/${id}`;
    const page = await (await admin.get(path)).text();
    expect(page).toContain('id="istatistik"');
    expect(page).toContain("<dt>Toplam cevap</dt><dd>3</dd>");
    expect(page).toContain("<dt>Doğru cevap oranı</dt><dd>%67</dd>");
    expect(page).toContain(`href="/kendini-dene/${SLUG}#soru-${id}"`);

    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    const reset = await admin.post(`${path}/istatistigi-sifirla`, form);
    expect(reset.status).toBe(303);
    expect(reset.headers.get("Location")).toBe(`${path}#istatistik`);
    expect(await counts(id)).toEqual({
      answer_count: 0,
      correct_count: 0,
      count_a: 0,
      count_b: 0,
      count_c: 0,
      count_d: 0,
      count_e: 0,
    });
    expect(await answerTotal()).toBe(0);
    const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE entity = 'quiz_questions'").all();
    expect(audit.results.map((row) => row.action)).toEqual(["quiz.reset_stats"]);
    const after = await (await admin.get(path)).text();
    expect(after).toContain("İstatistik sıfırlandı.");
    expect(after).toMatch(/<button[^>]*disabled[^>]*>\s*İstatistiği sıfırla/);

    expect(await answerJson(visitors[0] as Browser, id, { secim: "B" })).toMatchObject({
      counted: true,
      repeat: false,
    });

    const missing = await admin.post("/yonetim/icerik/kendini-dene/999999/istatistigi-sifirla", form);
    expect(missing.headers.get("Location")).toBe("/yonetim/icerik/kendini-dene");
  });

  it("sorusu olan kategori silinemez; soru silinince cevap kayıtları da silinir", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    await answerJson(new Browser(), id, { secim: "B" });
    const admin = await signedInAdmin();
    const categoryPath = `/yonetim/icerik/kendini-dene-kategoriler/${categoryId}`;
    const categoryPage = await (await admin.get(categoryPath)).text();
    expect(categoryPage).toContain("Sorusu olan kategori silinemez");
    expect(categoryPage).not.toContain(`action="${categoryPath}/sil"`);

    const form = new FormData();
    form.set("_csrf", hiddenValue(categoryPage, "_csrf"));
    const blocked = await admin.post(`${categoryPath}/sil`, form);
    expect(blocked.status).toBe(303);
    expect(blocked.headers.get("Location")).toBe(categoryPath);
    expect(await (await admin.get(categoryPath)).text()).toContain("Sorusu olan kategori silinemez");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_categories").first<{ n: number }>())?.n).toBe(1);

    const deleted = await admin.post(`/yonetim/icerik/kendini-dene/${id}/sil`, form);
    expect(deleted.status).toBe(303);
    expect(await answerTotal()).toBe(0);
    const removed = await admin.post(`${categoryPath}/sil`, form);
    expect(removed.headers.get("Location")).toBe("/yonetim/icerik/kendini-dene-kategoriler");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_categories").first<{ n: number }>())?.n).toBe(0);
    const audit = await env.DB.prepare(
      "SELECT entity, action FROM audit_log WHERE entity LIKE 'quiz_%' ORDER BY id",
    ).all();
    expect(audit.results).toEqual([
      { entity: "quiz_questions", action: "resource.delete" },
      { entity: "quiz_categories", action: "resource.delete" },
    ]);
  });
});

describe("Kendini Dene ve KVKK", () => {
  it("cevap kayıtları 30 gün sonra, günlük sayaçlar ertesi gün silinir; sorunun sayıları kalır", async () => {
    const categoryId = await insertCategory();
    const id = await insertQuestion(categoryId);
    await answerJson(new Browser("203.0.113.1"), id, { secim: "A" });
    await answerJson(new Browser("203.0.113.2"), id, { secim: "B" });
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE quiz_answers SET created_at = ? WHERE choice = 'A'").bind(old).run();
    // Birinci ağın sayaçları ve sitenin bir sayacı dünden kalmış olsun.
    const today = quizDay(Date.now());
    const yesterday = quizDay(Date.now() - 24 * 60 * 60 * 1000);
    await env.DB.prepare("UPDATE quiz_ip_counts SET day = ? WHERE ip_hash = ?")
      .bind(yesterday, await hmacHex(env.HASH_SECRET, "ip", "203.0.113.1"))
      .run();
    await env.DB.prepare("INSERT INTO quiz_day_counts (day, answers) VALUES (?, 7)").bind(yesterday).run();

    const summary = await runRetention(env);
    expect(summary.quizAnswers).toBe(1);
    expect(summary.quizIpCounts).toBe(2);
    expect(summary.quizDayCounts).toBe(1);
    expect((await answerRows(id)).map((row) => row.choice)).toEqual(["B"]);
    expect(await ipCounts("203.0.113.1")).toEqual([]);
    expect(await ipCounts("203.0.113.2")).toHaveLength(2);
    expect(await siteDayCount(yesterday)).toBeNull();
    expect(await siteDayCount(today)).toBe(2);
    expect(await counts(id)).toMatchObject({ answer_count: 2, count_a: 1, count_b: 1 });
  });
});
