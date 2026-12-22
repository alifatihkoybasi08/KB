// Kendini Dene: sayfalar, menü ve ana sayfa şeridi, cevap ve istatistik, kategorinin gösterim ayarları, sınırlar,
// betik kapalıyken sonuç sayfası, alıştırmanın sonucu (yanlışların doğruları, herkesin ortalaması), deneme sınavı (sayfa, cevapların birlikte değerlendirilmesi, net, sınırlar, aynı anda
// gelen gönderimler, betik kapalıyken sonuç, sonucun zamanı), önbellek, panel (kategori ve soru kaydı, denetimler, liste süzgeci,
// istatistiği sıfırlama, silme) ve KVKK saklama süresi.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hmacHex } from "../../src/lib/crypto.ts";
import { formatLongDateTime } from "../../src/lib/format.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { quizDay } from "../../src/services/quiz.ts";
import {
  EXAM_LOOKUP_FIELD,
  examLinkHash,
  isQuizExamPending,
  isQuizExamResult,
  isQuizResult,
  isQuizSummary,
  QUIZ_LIMITS,
  type QuizExamResult,
  type QuizResult,
  type QuizSummary,
  quizClientTexts,
  quizScore,
} from "../../src/shared/quiz.ts";
import { Browser, freshDatabase, hiddenValue, ORIGIN, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const texts = DEFAULT_SETTINGS.quiz;
const SLUG = "yazim-yanlislari";
const MISSING = "Bu soru yayından kaldırılmış olabilir. Sayfayı yenileyip tekrar dene.";
const EXAM_MISSING = "Bu sınav şu an yayında değil. Sayfayı yenileyip tekrar dene.";
const CACHED = { PUBLIC_CACHE_SECONDS: "120" };

interface CategoryFields {
  slug: string;
  name: string;
  description: string;
  default_prompt: string;
  mode: "practice" | "exam";
  time_limit_minutes: number | null;
  wrong_penalty: number;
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
    mode: "practice",
    time_limit_minutes: null,
    wrong_penalty: 0,
    reveal: "answer",
    show_stats: 1,
    sort_order: 0,
    is_active: 1,
    ...fields,
  };
  const inserted = await env.DB.prepare(
    `INSERT INTO quiz_categories (slug, name, description, default_prompt, mode, time_limit_minutes, wrong_penalty,
                                  reveal, show_stats, sort_order, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      row.slug,
      row.name,
      row.description,
      row.default_prompt,
      row.mode,
      row.time_limit_minutes,
      row.wrong_penalty,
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

  it("açıklamanın yalnız ilk satırı karttadır; tamamı kategorinin sayfasında ve sayfa açıklamasında", async () => {
    const first = "Tabelalar, kapı notları ve pazar kartonları.";
    const note = "Görsellerin bir bölümü temsilîdir.";
    await insertQuestion(await insertCategory({ description: `${first}\n${note}` }));
    const visitor = new Browser();
    const index = await (await visitor.get("/kendini-dene")).text();
    expect(index).toContain(`<p class="quiz-category__text">${first}</p>`);
    expect(index).not.toContain(note);
    const page = await (await visitor.get(`/kendini-dene/${SLUG}`)).text();
    expect(page).toContain(`<p class="page-head__lead">${first}\n${note}</p>`);
    expect(page).toContain(`<meta name="description" content="${first} ${note}"`);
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
    // Sonuç gösterilmese de cevap değerlendirilip saklanır.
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

// ---------------------------------------------------------------------------------------------------
// Deneme sınavı

const EXAM_SLUG = "yazim-denemesi";

/** Deneme sınavı kategorisi: 4 yanlış 1 doğruyu götürür, süre 30 dakika. */
function insertExam(fields: Partial<CategoryFields> = {}): Promise<number> {
  return insertCategory({
    slug: EXAM_SLUG,
    name: "Yazım denemesi",
    mode: "exam",
    time_limit_minutes: 30,
    wrong_penalty: 1,
    ...fields,
  });
}

function submitExam(
  browser: Browser,
  fields: Record<string, string>,
  init: { slug?: string; json?: boolean; origin?: string | null } = {},
): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return browser.fetch(`/kendini-dene/${init.slug ?? EXAM_SLUG}/sinav`, {
    method: "POST",
    body: form,
    headers: init.json === false ? {} : { Accept: "application/json" },
    origin: init.origin,
  });
}

async function examJson(browser: Browser, fields: Record<string, string>, slug = EXAM_SLUG): Promise<QuizExamResult> {
  const response = await submitExam(browser, fields, { slug });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body: unknown = await response.json();
  expect(isQuizExamResult(body)).toBe(true);
  return body as QuizExamResult;
}

/** Sınavın sorusunun sonucu (kimliğe göre). */
function examItem(result: QuizExamResult, id: number) {
  const item = result.items.find((entry) => entry.id === id);
  if (!item) throw new Error(`Sonuçta ${id} numaralı soru yok.`);
  return item;
}

describe("Alıştırmanın sonucu", () => {
  const PRACTICE_MISSING = "Bu alıştırma şu an yayında değil. Sayfayı yenileyip tekrar dene.";

  function summary(browser: Browser, fields: Record<string, string>, slug = SLUG): Promise<Response> {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return browser.fetch(`/kendini-dene/${slug}/sonuc`, {
      method: "POST",
      body: form,
      headers: { Accept: "application/json" },
    });
  }

  async function summaryJson(fields: Record<string, string>, slug = SLUG): Promise<QuizSummary> {
    const response = await summary(new Browser(), fields, slug);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    // Cihaz tanınmaz: çerez verilmez.
    expect(response.headers.get("Set-Cookie")).toBeNull();
    const body: unknown = await response.json();
    expect(isQuizSummary(body)).toBe(true);
    return body as QuizSummary;
  }

  /** Sorunun sayıları doğrudan yazılır: [A, B] ya da yazarak cevaplı soruda [cevap, doğru]. */
  async function setCounts(id: number, first: number, second: number, kind: "choice" | "text" = "choice") {
    await env.DB.prepare(
      kind === "choice"
        ? "UPDATE quiz_questions SET count_a = ?, count_b = ? WHERE id = ?"
        : "UPDATE quiz_questions SET answer_count = ?, correct_count = ? WHERE id = ?",
    )
      .bind(first, second, id)
      .run();
  }

  it("cevaplanan soruların doğruları ve herkesin ortalaması döner; cevaplanmayanın doğrusu ele verilmez, hiçbir şey yazılmaz", async () => {
    const categoryId = await insertCategory();
    const wrong = await insertQuestion(categoryId, { sort_order: 1 });
    const right = await insertQuestion(categoryId, { sort_order: 2 });
    const blank = await insertQuestion(categoryId, { sort_order: 3 });
    const text = await textQuestion(categoryId, { sort_order: 4, accepted: "birkaç\nbirkaçı" });
    const draft = await insertQuestion(categoryId, { sort_order: 5, status: "draft" });
    await setCounts(wrong, 1, 3); // doğru cevap oranı %75
    await setCounts(right, 1, 1); // %50
    await setCounts(text, 4, 1, "text"); // %25; "blank" sorusunun hiç cevabı yok, hesaba girmez
    await setCounts(draft, 100, 0);

    expect(
      await summaryJson({
        [`secim-${wrong}`]: "A",
        [`secim-${right}`]: "B",
        [`cevap-${text}`]: "bir kaç",
        // Yayında olmayan soru, listede olmayan şık ve başka bir kimlik yanıta girmez.
        [`secim-${draft}`]: "A",
        [`secim-${blank}`]: "E",
        "secim-999999": "A",
      }),
    ).toEqual({
      items: [
        { id: wrong, correct: false, answer: "B", answerText: null },
        { id: right, correct: true, answer: "B", answerText: null },
        { id: text, correct: false, answer: null, answerText: "birkaç" },
      ],
      average: 50,
    });
    // Sayılar ve kayıtlar değişmez.
    expect(await answerTotal()).toBe(0);
    expect(await counts(wrong)).toMatchObject({ count_a: 1, count_b: 3 });
    expect(await siteDayCount(quizDay(Date.now()))).toBeNull();
    // Hiç cevap gönderilmezse yalnız ortalama vardır.
    expect(await summaryJson({})).toEqual({ items: [], average: 50 });
  });

  it("kabul edilen cevabı olmayan soru değerlendirilmez ve ortalamaya girmez; hiç cevap yokken ortalama yoktur", async () => {
    const categoryId = await insertCategory();
    const open = await textQuestion(categoryId, { accepted: "" });
    await setCounts(open, 5, 0, "text");
    expect(await summaryJson({ [`cevap-${open}`]: "bir kaç" })).toEqual({
      items: [{ id: open, correct: null, answer: null, answerText: null }],
      average: null,
    });
  });

  it("kategorinin ayarları: yalnız sonuç, istatistik kapalı ve hiçbiri", async () => {
    const result = await insertCategory({ slug: "yalniz-sonuc", reveal: "result" });
    const resultQuestion = await insertQuestion(result);
    await setCounts(resultQuestion, 1, 3);
    expect(await summaryJson({ [`secim-${resultQuestion}`]: "A" }, "yalniz-sonuc")).toEqual({
      items: [{ id: resultQuestion, correct: false, answer: null, answerText: null }],
      average: 75,
    });

    const quiet = await insertCategory({ slug: "istatistiksiz", show_stats: 0 });
    const quietQuestion = await insertQuestion(quiet);
    await setCounts(quietQuestion, 1, 3);
    expect(await summaryJson({ [`secim-${quietQuestion}`]: "A" }, "istatistiksiz")).toEqual({
      items: [{ id: quietQuestion, correct: false, answer: "B", answerText: null }],
      average: null,
    });

    // Doğru mu yanlış mı gösterilmeyen kategoride istatistik açık olsa da ortalama dönmez.
    const none = await insertCategory({ slug: "sonucsuz", reveal: "none", show_stats: 1 });
    const noneQuestion = await insertQuestion(none);
    await setCounts(noneQuestion, 1, 3);
    expect(await summaryJson({ [`secim-${noneQuestion}`]: "A" }, "sonucsuz")).toEqual({
      items: [{ id: noneQuestion, correct: null, answer: null, answerText: null }],
      average: null,
    });
  });

  it("görünmeyen kategorinin, sorusu olmayanın ve deneme sınavının sonucu verilmez; başka siteden istek reddedilir", async () => {
    const hidden = await insertCategory({ slug: "gizli", is_active: 0 });
    await insertQuestion(hidden);
    await insertCategory({ slug: "bos" });
    const exam = await insertCategory({ slug: "sinav", mode: "exam" });
    const examQuestion = await insertQuestion(exam);
    const visitor = new Browser();
    for (const slug of ["gizli", "bos", "olmayan"]) {
      expect(await problem(await summary(visitor, {}, slug)), slug).toEqual({ status: 404, detail: PRACTICE_MISSING });
    }
    // Deneme sınavının doğruları sınav bitmeden buradan öğrenilemez.
    expect(await problem(await summary(visitor, { [`secim-${examQuestion}`]: "A" }, "sinav"))).toEqual({
      status: 404,
      detail: PRACTICE_MISSING,
    });
    const foreign = await visitor.fetch(`/kendini-dene/${SLUG}/sonuc`, {
      method: "POST",
      body: new FormData(),
      headers: { Accept: "application/json" },
      origin: "https://baska-site.example",
    });
    expect(foreign.status).toBe(403);
    // Adres yalnız gönderimle çalışır.
    expect((await visitor.get("/kendini-dene/sinav/sonuc")).status).toBe(404);
  });

  it("sayfadaki bölümler kategorinin ayarına göredir; yazıları panelden gelir", async () => {
    const sections = async (slug: string) => {
      const html = await (await new Browser().get(`/kendini-dene/${slug}`)).text();
      return {
        success: html.includes("data-quiz-success"),
        average: html.includes("data-quiz-average"),
        mistakes: html.includes("data-quiz-mistakes"),
        html,
      };
    };
    for (const [slug, fields, expected] of [
      ["hepsi", {}, { success: true, average: true, mistakes: true }],
      ["istatistiksiz", { show_stats: 0 }, { success: true, average: false, mistakes: true }],
      ["yalniz-sonuc", { reveal: "result" }, { success: true, average: true, mistakes: false }],
      ["sonucsuz", { reveal: "none" }, { success: false, average: false, mistakes: false }],
    ] as const) {
      await insertQuestion(await insertCategory({ slug, ...fields }));
      expect(await sections(slug), slug).toMatchObject(expected);
    }
    const { html } = await sections("hepsi");
    for (const label of [texts.successLabel, texts.averageLabel, texts.averageNote, texts.mistakesTitle]) {
      expect(html).toContain(asHtml(label));
    }
    // Açıklaması panelden silinen ortalamanın altında boş satır kalmaz.
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('quiz', ?)")
      .bind(JSON.stringify({ averageNote: "", averageLabel: "Bütün öğrenciler" }))
      .run();
    const edited = await sections("hepsi");
    expect(edited.html).toContain("Bütün öğrenciler");
    expect(edited.html).not.toContain('class="quiz-note" data-quiz-average');
  });
});

describe("Kendini Dene deneme sınavı", () => {
  it("sınavın sayfası: giriş, sorular tek formda; doğru cevap ve açıklama sayfada yoktur", async () => {
    const examId = await insertExam();
    const choice = await insertQuestion(examId);
    const text = await textQuestion(examId, { sort_order: 1 });
    await insertQuestion(examId, { status: "draft", prompt: "Taslaktaki soru", sort_order: 2 });
    const visitor = new Browser();
    visitor.envOverride = CACHED;

    const response = await visitor.get(`/kendini-dene/${EXAM_SLUG}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cache")).toBe("MISS");
    const html = await response.text();
    expect(html).toContain(`data-quiz-exam="${EXAM_SLUG}"`);
    expect(html).toContain('data-quiz-minutes="30"');
    expect(html).toContain(`<li>2 ${asHtml(texts.questionCountLabel)}</li><li>30 ${asHtml(texts.minutesLabel)}</li>`);
    expect(html).toContain(asHtml(texts.penaltyText));
    expect(html).toContain(asHtml(texts.examIntroText));
    expect(html).toContain(`href="#sinav" data-exam-begin="true">${asHtml(texts.examStartLabel)}</a>`);
    expect(html).toContain('<span class="quiz-timer__clock" data-exam-clock="true">30:00</span>');
    expect(html).toContain(
      `<form class="quiz-exam__form" id="sinav" method="post" action="/kendini-dene/${EXAM_SLUG}/sinav"`,
    );
    expect(html).toContain(`name="secim-${choice}"`);
    expect(html).toContain(`name="cevap-${text}"`);
    // Sorular sayfadaki sırayla numaralanır; tek tek cevaplanmaz (zorunlu alan ve "Cevapla" düğmesi yoktur).
    expect(html).toContain(`>${asHtml(texts.questionLabel)} 1 / 2</h2>`);
    expect(html).toContain(`>${asHtml(texts.questionLabel)} 2 / 2</h2>`);
    expect(html).not.toContain('required=""');
    expect(html).not.toContain("data-quiz-form");
    expect(html).not.toContain(`>${asHtml(texts.answerLabel)}</button>`);
    expect(html).toContain(asHtml(texts.finishExamLabel));
    expect(html).toContain(asHtml(texts.confirmTitle));
    // Taslak soru, doğru cevap, kabul edilen cevap ve açıklama sayfada yoktur.
    expect(html).not.toContain("Taslaktaki soru");
    expect(html).not.toContain("birkaç");
    expect(html).not.toContain("bitişik yazılır");
    expect(html).not.toContain("s ile yazılır");
    // Betiğe giden yazılar ayarlardan gelir.
    const embedded = /data-quiz-texts="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(JSON.parse(fromHtml(embedded))).toEqual(quizClientTexts(texts));

    // Cevaplar önbelleği etkilemez.
    expect((await visitor.get(`/kendini-dene/${EXAM_SLUG}`)).headers.get("X-Cache")).toBe("HIT");
    await examJson(visitor, { [`secim-${choice}`]: "B" });
    expect((await visitor.get(`/kendini-dene/${EXAM_SLUG}`)).headers.get("X-Cache")).toBe("HIT");

    // Kategoriler sayfasında sınavın kartı türünü ve süresini söyler.
    const index = await (await new Browser().get("/kendini-dene")).text();
    expect(index).toContain('data-quiz-mode="exam"');
    expect(index).toContain(`2 ${asHtml(texts.questionCountLabel)} · 30 ${asHtml(texts.minutesLabel)}`);

    // Süresiz ve yanlışların doğruyu götürmediği sınavda süre ve kural yazılmaz.
    await env.DB.prepare("UPDATE quiz_categories SET time_limit_minutes = NULL, wrong_penalty = 0 WHERE id = ?")
      .bind(examId)
      .run();
    const plain = await (await new Browser().get(`/kendini-dene/${EXAM_SLUG}`)).text();
    expect(plain).toContain('data-quiz-minutes=""');
    expect(plain).not.toContain("data-exam-timer");
    expect(plain).not.toContain(asHtml(texts.penaltyText));
    expect(plain).not.toContain(asHtml(texts.minutesLabel));
  });

  it("cevaplar birlikte değerlendirilir: doğru, yanlış, boş ve net döner; cihaz başına ilk cevap sayılır", async () => {
    const examId = await insertExam();
    const first = await insertQuestion(examId);
    const second = await insertQuestion(examId, { option_c: "Herkes'e indirim", sort_order: 1 });
    const text = await textQuestion(examId, { sort_order: 2 });
    const blank = await insertQuestion(examId, { sort_order: 3 });
    const ip = "198.51.100.20";
    const browser = new Browser(ip);

    const result = await examJson(browser, {
      [`secim-${first}`]: "B",
      [`secim-${second}`]: "A",
      [`cevap-${text}`]: "  Birkaç  ",
      // Sınavda olmayan soru ve tanınmayan alanlar yok sayılır.
      "secim-999999": "A",
      isim: "Ali",
    });
    expect(result.penalty).toBe(true);
    // Sonuç kategorideki sırayla gelir (tarayıcı, ziyaretçinin gördüğü sıraya dizer).
    expect(result.items.map((item) => item.id)).toEqual([first, second, text, blank]);
    expect(examItem(result, first)).toEqual({
      id: first,
      answered: true,
      result: {
        kind: "choice",
        reveal: "answer",
        choice: "B",
        correct: true,
        answer: "B",
        answerText: null,
        explanation: "<p><strong>Herkes</strong> sözcüğü s ile yazılır; yönelme ekiyle “herkese” olur.</p>\n",
        stats: { counts: [0, 1], total: 1, correct: null },
        counted: true,
        repeat: false,
      },
    });
    expect(examItem(result, second)).toMatchObject({
      answered: true,
      result: { choice: "A", correct: false, answer: "B", stats: { counts: [1, 0, 0], total: 1 }, counted: true },
    });
    expect(examItem(result, text)).toMatchObject({
      answered: true,
      result: { kind: "text", choice: null, correct: true, answerText: "birkaç", counted: true },
    });
    // Boş bırakılan soru: doğru cevap ve açıklama yine gösterilir; sayılmaz.
    expect(examItem(result, blank)).toMatchObject({
      answered: false,
      result: { choice: null, correct: null, answer: "B", stats: { counts: [0, 0], total: 0 }, counted: false },
    });
    expect(quizScore(result)).toMatchObject({ correct: 2, wrong: 1, blank: 1, ungraded: 0, net: 1.75 });

    expect(await counts(first)).toMatchObject({ answer_count: 1, correct_count: 1, count_a: 0, count_b: 1 });
    expect(await counts(second)).toMatchObject({ answer_count: 1, correct_count: 0, count_a: 1, count_b: 0 });
    expect(await counts(text)).toMatchObject({ answer_count: 1, correct_count: 1, count_a: 0, count_b: 0 });
    expect(await counts(blank)).toMatchObject({ answer_count: 0 });
    // Yazılan metin saklanmaz, yalnız doğru mu yanlış mı olduğu.
    expect((await answerRows(text)).map(({ choice, is_correct }) => ({ choice, is_correct }))).toEqual([
      { choice: null, is_correct: 1 },
    ]);
    expect(await answerTotal()).toBe(3);
    const today = quizDay(Date.now());
    expect(await siteDayCount(today)).toBe(3);
    expect(await ipCounts(ip)).toEqual([
      { day: today, question_id: 0, answers: 3 },
      { day: today, question_id: first, answers: 1 },
      { day: today, question_id: second, answers: 1 },
      { day: today, question_id: text, answers: 1 },
    ]);

    // Aynı cihaz sınavı yeniden çözer: cevaplar yeniden değerlendirilir; yalnız ilk kez cevaplanan soru sayılır.
    const again = await examJson(browser, { [`secim-${first}`]: "A", [`secim-${blank}`]: "B" });
    expect(examItem(again, first).result).toMatchObject({ choice: "A", correct: false, counted: false, repeat: true });
    expect(examItem(again, second)).toMatchObject({ answered: false, result: { counted: false, repeat: false } });
    expect(examItem(again, blank).result).toMatchObject({ correct: true, counted: true, repeat: false });
    expect(quizScore(again)).toMatchObject({ correct: 1, wrong: 1, blank: 2, net: 0.75 });
    expect(await counts(first)).toMatchObject({ answer_count: 1, count_a: 0, count_b: 1 });
    expect(await counts(blank)).toMatchObject({ answer_count: 1, correct_count: 1, count_b: 1 });
    expect(await siteDayCount(today)).toBe(4);

    // Başka bir cihazın cevapları sayılır; hiç cevap vermeyen gönderim bir şey yazmaz.
    expect(
      examItem(await examJson(new Browser("192.0.2.80"), { [`secim-${first}`]: "B" }), first).result,
    ).toMatchObject({ counted: true, stats: { counts: [0, 2], total: 2 } });
    const empty = await examJson(new Browser("192.0.2.81"), {});
    expect(empty.items.every((item) => !item.answered && !item.result.counted)).toBe(true);
    expect(quizScore(empty)).toMatchObject({ blank: 4, net: 0 });
    expect(await answerTotal()).toBe(5);
  });

  it("kategorinin ayarları sınavın sonunda uygulanır: yalnız sonuç, hiçbiri ve istatistik kapalı", async () => {
    const resultOnly = await insertExam({ slug: "yalniz-sonuc", reveal: "result", show_stats: 0, wrong_penalty: 0 });
    const resultQuestion = await insertQuestion(resultOnly);
    const shown = await examJson(new Browser(), { [`secim-${resultQuestion}`]: "A" }, "yalniz-sonuc");
    expect(shown.penalty).toBe(false);
    expect(examItem(shown, resultQuestion).result).toMatchObject({
      reveal: "result",
      correct: false,
      answer: null,
      answerText: null,
      explanation: null,
      stats: null,
    });
    expect(quizScore(shown)).toMatchObject({ graded: true, wrong: 1, net: null });

    const hidden = await insertExam({ slug: "gizli-sonuc", reveal: "none", show_stats: 0 });
    const hiddenChoice = await insertQuestion(hidden);
    const hiddenText = await textQuestion(hidden, { sort_order: 1 });
    const none = await examJson(new Browser("203.0.113.31"), { [`secim-${hiddenChoice}`]: "B" }, "gizli-sonuc");
    for (const item of none.items) {
      expect(item.result).toMatchObject({
        correct: null,
        answer: null,
        answerText: null,
        explanation: null,
        stats: null,
      });
    }
    expect(examItem(none, hiddenText).answered).toBe(false);
    // Puan gösterilmez (net de); cevap yine değerlendirilip saklanır.
    expect(quizScore(none)).toMatchObject({ graded: false, answered: 1, net: null });
    expect((await answerRows(hiddenChoice))[0]?.is_correct).toBe(1);
  });

  it("geçersiz gönderim: şıklarda olmayan harf boş sayılır, uzun yazılı cevap reddedilir; görünmeyen sınav bulunmaz", async () => {
    const examId = await insertExam();
    const choice = await insertQuestion(examId);
    const text = await textQuestion(examId, { sort_order: 1 });
    const browser = new Browser();

    // C şıkkı bu soruda yok (ör. sınav sürerken kaldırıldı): soru boş sayılır.
    for (const letter of ["C", "E", "x", "BB"]) {
      const result = await examJson(browser, { [`secim-${choice}`]: letter });
      expect(examItem(result, choice).answered, letter).toBe(false);
    }
    expect(
      await problem(await submitExam(browser, { [`cevap-${text}`]: "a".repeat(QUIZ_LIMITS.textAnswerMax + 1) })),
    ).toEqual({ status: 422, detail: `Cevap en çok ${QUIZ_LIMITS.textAnswerMax} karakter olabilir.` });
    expect(
      (await submitExam(browser, { [`secim-${choice}`]: "B" }, { origin: "https://baska-site.example" })).status,
    ).toBe(403);
    expect(await answerTotal()).toBe(0);

    // Gizli kategori, olmayan kategori ve yayında sorusu olmayan sınav.
    await insertExam({ slug: "gizli", is_active: 0 }).then((id) => insertQuestion(id));
    const draftOnly = await insertExam({ slug: "taslak" });
    await insertQuestion(draftOnly, { status: "draft" });
    for (const slug of ["gizli", "olmayan-sinav", "taslak"]) {
      expect(await problem(await submitExam(browser, {}, { slug })), slug).toEqual({
        status: 404,
        detail: EXAM_MISSING,
      });
    }

    // Alıştırmanın tek soruluk cevabı sınavın sorusuna kapalıdır (sonuç sınav bitmeden öğrenilmesin); alıştırma
    // kategorisi de sınav olarak gönderilemez.
    expect(await problem(await answer(browser, choice, { secim: "B" }, { slug: EXAM_SLUG }))).toEqual({
      status: 404,
      detail: MISSING,
    });
    const practice = await insertCategory();
    const practiceQuestion = await insertQuestion(practice);
    expect(await problem(await submitExam(browser, { [`secim-${practiceQuestion}`]: "B" }, { slug: SLUG }))).toEqual({
      status: 404,
      detail: EXAM_MISSING,
    });
    expect(await answerTotal()).toBe(0);
  });

  it("sınırlar: ağın ya da sitenin günlük sınırı aşılınca sınav değerlendirilir ama sayılmaz", async () => {
    const examId = await insertExam();
    const first = await insertQuestion(examId);
    const second = await insertQuestion(examId, { sort_order: 1 });
    const ip = "198.51.100.30";
    const ipHash = await hmacHex(env.HASH_SECRET, "ip", ip);
    const today = quizDay(Date.now());
    const setIpCount = (questionId: number, answers: number) =>
      env.DB.prepare(
        `INSERT INTO quiz_ip_counts (ip_hash, day, question_id, answers) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (ip_hash, day, question_id) DO UPDATE SET answers = excluded.answers`,
      )
        .bind(ipHash, today, questionId, answers)
        .run();
    const both = { [`secim-${first}`]: "B", [`secim-${second}`]: "A" };

    // Soru başına sınır: yalnız o soru sayılmaz.
    await setIpCount(first, QUIZ_LIMITS.perIpPerQuestionPerDay);
    let result = await examJson(new Browser(ip), both);
    expect(examItem(result, first).result).toMatchObject({ correct: true, counted: false, repeat: false });
    expect(examItem(result, second).result).toMatchObject({ correct: false, counted: true });
    expect(await counts(first)).toMatchObject({ answer_count: 0 });
    expect(await counts(second)).toMatchObject({ answer_count: 1 });

    // Ağın günlük sınırı: hiçbir cevap sayılmaz.
    await setIpCount(0, QUIZ_LIMITS.perIpPerDay);
    result = await examJson(new Browser(ip), both);
    expect(result.items.map((item) => item.result.counted)).toEqual([false, false]);
    expect(quizScore(result)).toMatchObject({ correct: 1, wrong: 1 });

    // Sitenin günlük sınırı.
    await env.DB.prepare(
      "INSERT INTO quiz_day_counts (day, answers) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET answers = excluded.answers",
    )
      .bind(today, QUIZ_LIMITS.perSitePerDay)
      .run();
    result = await examJson(new Browser("192.0.2.90"), both);
    expect(result.items.map((item) => item.result.counted)).toEqual([false, false]);
    expect(await siteDayCount(today)).toBe(QUIZ_LIMITS.perSitePerDay);
    expect(await counts(first)).toMatchObject({ answer_count: 0 });
    expect(await counts(second)).toMatchObject({ answer_count: 1 });
    expect(await answerTotal()).toBe(1);
  });

  it("kayıt yazılamazsa sonuç yine döner; toplu işlemden hiçbir şey yazılmaz", async () => {
    const examId = await insertExam();
    const first = await insertQuestion(examId);
    const second = await insertQuestion(examId, { sort_order: 1 });
    await env.DB.prepare(
      "CREATE TRIGGER quiz_answers_fail BEFORE INSERT ON quiz_answers BEGIN SELECT RAISE(ABORT, 'yazma reddedildi'); END",
    ).run();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await examJson(new Browser("203.0.113.41"), { [`secim-${first}`]: "B", [`secim-${second}`]: "A" });
      expect(result.items.map((item) => item.result)).toMatchObject([
        { correct: true, stats: { counts: [0, 0], total: 0 }, counted: false, repeat: false },
        { correct: false, stats: { counts: [0, 0], total: 0 }, counted: false, repeat: false },
      ]);
      const logged = errors.mock.calls.map((call) => String(call[0]));
      expect(logged.some((line) => line.includes('"msg":"quiz_exam_write_failed"'))).toBe(true);
    } finally {
      errors.mockRestore();
      await env.DB.prepare("DROP TRIGGER quiz_answers_fail").run();
    }
    // Sayılar, ağın ve sitenin sayaçları da yazılmadı.
    expect(await counts(first)).toMatchObject({ answer_count: 0, count_b: 0 });
    expect(await counts(second)).toMatchObject({ answer_count: 0, count_a: 0 });
    expect(await ipCounts("203.0.113.41")).toEqual([]);
    expect(await siteDayCount(quizDay(Date.now()))).toBeNull();
  });

  it("aynı cihazdan aynı anda gelen iki gönderim bir kez sayılır", async () => {
    const examId = await insertExam();
    const first = await insertQuestion(examId);
    const second = await insertQuestion(examId, { sort_order: 1 });
    const browser = new Browser("198.51.100.40");
    // Cihaz çerezi ilk gönderimde yazılır (boş gönderim hiçbir şey saymaz).
    await examJson(browser, {});
    const fields = { [`secim-${first}`]: "B", [`secim-${second}`]: "A" };
    const results = await Promise.all([examJson(browser, fields), examJson(browser, fields)]);
    const counted = results.flatMap((result) => result.items.filter((item) => item.result.counted));
    expect(counted.map((item) => item.id).sort()).toEqual([first, second].sort());
    // Sayılmayan gönderim, bu cihazın ilk cevabının sayıldığını söyler.
    for (const result of results) {
      for (const item of result.items) expect(item.result.counted !== item.result.repeat).toBe(true);
    }
    expect(await counts(first)).toMatchObject({ answer_count: 1, count_b: 1 });
    expect(await counts(second)).toMatchObject({ answer_count: 1, count_a: 1 });
    expect(await siteDayCount(quizDay(Date.now()))).toBe(2);
    expect(await ipCounts("198.51.100.40")).toMatchObject([
      { question_id: 0, answers: 2 },
      { answers: 1 },
      { answers: 1 },
    ]);
  });

  it("betik kapalıyken sınavın sonucu ayrı bir sayfada gösterilir", async () => {
    const examId = await insertExam();
    const first = await insertQuestion(examId);
    const text = await textQuestion(examId, { sort_order: 1 });
    const blank = await insertQuestion(examId, { sort_order: 2 });
    const browser = new Browser();

    const response = await submitExam(
      browser,
      { [`secim-${first}`]: "A", [`cevap-${text}`]: "bir kaç" },
      { json: false },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toContain("text/html");
    let html = await response.text();
    expect(html).toContain(NOINDEX);
    expect(html).toContain('<div class="quiz-exam quiz-exam--done">');
    // Sonuç: doğru 0, yanlış 2, boş 1, net -0,5.
    const score = [
      ...html.matchAll(/<div class="quiz-score__item quiz-score__item--(\w+)"><dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g),
    ].map((match) => [match[1], fromHtml(match[2] ?? ""), match[3]]);
    expect(score).toEqual([
      ["correct", texts.correctCountLabel, "0"],
      ["wrong", texts.wrongCountLabel, "2"],
      ["blank", texts.blankCountLabel, "1"],
      ["net", texts.netLabel, "-0,5"],
    ]);
    // Soru numaraları sınavdaki sırayla, sonuçlarıyla; her biri sorunun sonucuna götürür.
    expect(html).toContain(`<a class="quiz-mark quiz-mark--wrong" href="#soru-${first}">`);
    expect(html).toContain(`<a class="quiz-mark quiz-mark--wrong" href="#soru-${text}">`);
    expect(html).toContain(`<a class="quiz-mark quiz-mark--none" href="#soru-${blank}">`);
    expect(html).toContain(asHtml(texts.reviewTitle));
    expect(html).toContain(`<dt>${asHtml(texts.mineLabel)}</dt><dd>bir kaç</dd>`);
    expect(html).toContain(`<dt>${asHtml(texts.correctLabel)}</dt><dd>birkaç</dd>`);
    expect(html).toContain(`quiz-verdict quiz-verdict--neutral`);
    expect(html).toContain(asHtml(texts.unansweredLabel));
    expect(html).toContain("<strong>Herkes</strong>");
    expect(html).toContain(`href="/kendini-dene/${EXAM_SLUG}">${asHtml(texts.restartLabel)}</a>`);

    // Yeniden çözen ziyaretçiye "daha önce cevaplamıştın" notu gösterilmez: sınavda sonuç zaten sınavın sonundadır.
    html = await (await submitExam(browser, { [`secim-${first}`]: "B" }, { json: false })).text();
    expect(html).toContain('quiz-score__item--correct"><dt>');
    expect(html).not.toContain(asHtml(texts.repeatText));

    const invalid = await submitExam(
      browser,
      { [`cevap-${text}`]: "a".repeat(QUIZ_LIMITS.textAnswerMax + 1) },
      { json: false },
    );
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).toContain(`Cevap en çok ${QUIZ_LIMITS.textAnswerMax} karakter olabilir.`);
  });
});

describe("Deneme sınavında sonucun zamanı", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const setResultsAt = (id: number, value: string | null) =>
    env.DB.prepare("UPDATE quiz_categories SET results_at = ? WHERE id = ?").bind(value, id).run();
  const answers = async (id: number) =>
    (await env.DB.prepare("SELECT answer_count AS n FROM quiz_questions WHERE id = ?").bind(id).first<{ n: number }>())
      ?.n;
  const records = async () =>
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_answers").first<{ n: number }>())?.n;

  it("zamandan önce cevaplar sayılır, yanıtta yalnız zaman vardır; sonuca bakmak sayılmaz; zamandan sonra sonuç görünür", async () => {
    const examId = await insertExam();
    const future = new Date(Date.now() + 3 * DAY).toISOString();
    await setResultsAt(examId, future);
    const first = await insertQuestion(examId);
    const text = await textQuestion(examId, { sort_order: 1 });
    const visitor = new Browser();

    // Sınavın girişinde sonucun zamanı yazar; "sınavı bitirince görünür" yazmaz. "Cevapların kaydedildi" bölümü gizlidir.
    let page = await (await visitor.get(`/kendini-dene/${EXAM_SLUG}`)).text();
    expect(page).toContain(
      `<p class="quiz-start__rule">${asHtml(texts.resultsAtLabel)}: ${asHtml(formatLongDateTime(future))}</p>`,
    );
    expect(page).not.toContain(asHtml(texts.resultsOnFinishText));
    expect(page).toMatch(
      /<section class="quiz-summary quiz-pending" id="kaydedildi"[^>]*data-exam-pending="true" hidden="">/,
    );
    expect(page).toContain(asHtml(texts.reopenText));

    const response = await submitExam(visitor, { [`secim-${first}`]: "B", [`cevap-${text}`]: "birkaç" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const raw = await response.text();
    const pending: unknown = JSON.parse(raw);
    expect(isQuizExamPending(pending)).toBe(true);
    expect(pending).toEqual({ pending: true, resultsAt: future, resultsAtText: formatLongDateTime(future) });
    // Puan, doğru cevap, açıklama ve sayılar yanıtta yoktur.
    expect(raw).not.toContain("items");
    expect(raw).not.toContain("Herkes");
    // Cevaplar istatistiğe sayıldı.
    expect(await answers(first)).toBe(1);
    expect(await answers(text)).toBe(1);
    expect(await records()).toBe(2);

    // Aynı tarayıcıda ya da sonuç bağlantısıyla başka bir cihazda sonuca bakmak sayılmaz; zamandan önce yine zaman döner.
    const again = await (await submitExam(visitor, { [EXAM_LOOKUP_FIELD]: "1", [`secim-${first}`]: "B" })).json();
    expect(again).toMatchObject({ pending: true, resultsAt: future });
    const other = new Browser();
    const linked = await (await submitExam(other, { [EXAM_LOOKUP_FIELD]: "1", [`secim-${first}`]: "A" })).json();
    expect(linked).toMatchObject({ pending: true });
    expect(await answers(first)).toBe(1);
    expect(await records()).toBe(2);
    // Başka bir cihazın sınavı (zamandan önce) sayılır.
    expect(await (await submitExam(other, { [`secim-${first}`]: "A" })).json()).toMatchObject({ pending: true });
    expect(await answers(first)).toBe(2);
    expect(await records()).toBe(3);

    // Hoca zamanı öne alır: sonuç ve doğru cevaplar görünür; gönderimler artık sayılmaz.
    await setResultsAt(examId, new Date(Date.now() - 60_000).toISOString());
    const result = await examJson(visitor, {
      [EXAM_LOOKUP_FIELD]: "1",
      [`secim-${first}`]: "B",
      [`cevap-${text}`]: "birkaç",
    });
    expect(examItem(result, first).result).toMatchObject({ correct: true, answer: "B", counted: false });
    expect(examItem(result, text).result).toMatchObject({ correct: true, answerText: "birkaç", counted: false });
    expect(quizScore(result)).toMatchObject({ correct: 2, wrong: 0, blank: 0 });
    const late = await examJson(new Browser(), { [`secim-${first}`]: "A" });
    expect(examItem(late, first).result).toMatchObject({ correct: false, answer: "B", counted: false });
    expect(await answers(first)).toBe(2);
    expect(await records()).toBe(3);

    // Zaman geçince sınavın girişi sonucun sınav bitince görüneceğini söyler.
    page = await (await visitor.get(`/kendini-dene/${EXAM_SLUG}`)).text();
    expect(page).toContain(asHtml(texts.resultsOnFinishText));
    expect(page).not.toContain(`${asHtml(texts.resultsAtLabel)}:`);

    // Zaman silinince bugünkü davranış döner: sonuç sınav bitince görünür ve ilk gönderim sayılır.
    await setResultsAt(examId, null);
    const plain = await examJson(new Browser(), { [`secim-${first}`]: "B" });
    expect(examItem(plain, first).result).toMatchObject({ correct: true, counted: true });
    expect(await answers(first)).toBe(3);
  });

  it("betik kapalıyken: sonuç açılmadan cevapların kaydedildiği sayfa, sonuç bağlantısı ve Sonucu göster düğmesi", async () => {
    const examId = await insertExam();
    const future = new Date(Date.now() + DAY).toISOString();
    await setResultsAt(examId, future);
    const first = await insertQuestion(examId);
    const text = await textQuestion(examId, { sort_order: 1 });
    const blank = await insertQuestion(examId, { sort_order: 2 });
    const browser = new Browser();

    const response = await submitExam(
      browser,
      { [`secim-${first}`]: "A", [`cevap-${text}`]: "bir kaç & tek" },
      { json: false },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain(NOINDEX);
    expect(html).toMatch(/<section class="quiz-summary quiz-pending" id="kaydedildi"[^>]*data-exam-pending="true">/);
    expect(html).toContain(asHtml(texts.pendingTitle));
    expect(html).toContain(asHtml(texts.pendingText));
    expect(html).toContain(`<strong data-exam-results-at="true">${asHtml(formatLongDateTime(future))}</strong>`);
    // Betik kapalıyken "sayfayı yeniden aç" yazmaz; onun yerine Sonucu göster düğmesi vardır.
    expect(html).not.toContain(asHtml(texts.reopenText));
    const link = `${ORIGIN}/kendini-dene/${EXAM_SLUG}${examLinkHash([
      { id: first, kind: "choice", choice: "A", text: null },
      { id: text, kind: "text", choice: null, text: "bir kaç & tek" },
      { id: blank, kind: "choice", choice: null, text: null },
    ])}`;
    expect(html).toContain(`data-exam-link="true">${asHtml(link)}</code>`);
    expect(html).toContain(`<input type="hidden" name="${EXAM_LOOKUP_FIELD}" value="1"/>`);
    expect(html).toContain(`<input type="hidden" name="secim-${first}" value="A"/>`);
    expect(html).toContain(`<input type="hidden" name="cevap-${text}" value="bir kaç &amp; tek"/>`);
    expect(html).not.toContain(`name="secim-${blank}"`);
    expect(html).toContain(`<button class="button" type="submit">${asHtml(texts.showResultLabel)}</button>`);
    // Puan, doğru cevap ve açıklama yoktur.
    expect(html).not.toContain("quiz-score");
    expect(html).not.toContain("birkaç");
    expect(html).not.toContain("s ile yazılır");
    expect(await records()).toBe(2);

    // Zamandan önce Sonucu göster yine aynı sayfayı açar; sayılmaz.
    const lookup = { [EXAM_LOOKUP_FIELD]: "1", [`secim-${first}`]: "A", [`cevap-${text}`]: "bir kaç & tek" };
    expect(await (await submitExam(new Browser(), lookup, { json: false })).text()).toContain(
      asHtml(texts.pendingTitle),
    );
    expect(await records()).toBe(2);
    // Zaman gelince sonuç görünür.
    await setResultsAt(examId, new Date(Date.now() - 1000).toISOString());
    const shown = await (await submitExam(browser, lookup, { json: false })).text();
    expect(shown).toContain('quiz-score__item quiz-score__item--wrong"><dt>');
    expect(shown).toContain(`<dt>${asHtml(texts.correctLabel)}</dt><dd>birkaç</dd>`);
    expect(shown).not.toContain(asHtml(texts.pendingTitle));
    expect(await records()).toBe(2);
  });

  it("sonucun zamanı panelden Türkiye saatiyle girilir, düzeltilir ve silinir", async () => {
    const admin = await signedInAdmin();
    const saveExam = async (fields: Record<string, string>) => {
      const page = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler/yeni")).text();
      const form = new FormData();
      const values: Record<string, string> = {
        _csrf: hiddenValue(page, "_csrf"),
        surum: "",
        name: "ALES denemesi",
        slug: "ales-denemesi",
        description: "",
        default_prompt: "",
        mode: "exam",
        time_limit_minutes: "",
        reveal: "answer",
        show_stats: "1",
        sort_order: "0",
        is_active: "1",
        ...fields,
      };
      for (const [name, value] of Object.entries(values)) form.set(name, value);
      return admin.post("/yonetim/icerik/kendini-dene-kategoriler/yeni", form);
    };
    const page = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler/yeni")).text();
    expect(page).toMatch(/<input(?=[^>]*type="datetime-local")(?=[^>]*name="results_at")[^>]*>/);

    const invalid = await saveExam({ results_at: "2026-02-31T20:00" });
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).toContain("Geçerli bir tarih ve saat seçin.");

    const saved = await saveExam({ results_at: "2026-12-20T20:00" });
    expect(saved.status, await saved.clone().text()).toBe(303);
    const row = await env.DB.prepare("SELECT id, results_at FROM quiz_categories WHERE slug = 'ales-denemesi'").first<{
      id: number;
      results_at: string;
    }>();
    expect(row?.results_at).toBe("2026-12-20T17:00:00.000Z");
    const edit = await (await admin.get(`/yonetim/icerik/kendini-dene-kategoriler/${row?.id}`)).text();
    expect(edit).toMatch(
      /name="results_at"[^>]*value="2026-12-20T20:00"|value="2026-12-20T20:00"[^>]*name="results_at"/,
    );

    // Boş bırakılan zaman kaydedilmez (NULL): sonuç sınav bitince görünür.
    const plain = await saveExam({ name: "Süresiz deneme", slug: "suresiz-deneme" });
    expect(plain.status, await plain.clone().text()).toBe(303);
    expect(
      await env.DB.prepare("SELECT results_at FROM quiz_categories WHERE slug = 'suresiz-deneme'").first(),
    ).toEqual({ results_at: null });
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
      mode: "practice",
      time_limit_minutes: "",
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
      mode: "practice",
      time_limit_minutes: "",
      reveal: "answer",
      show_stats: "1",
      sort_order: "0",
      is_active: "1",
    }))
      edit.set(name, value);
    expect((await admin.post(`/yonetim/icerik/kendini-dene-kategoriler/${categoryId}`, edit)).status).toBe(303);
    expect((await newQuestion(admin, { category_id: categoryId, prompt: "" })).status).toBe(303);
  });

  it("deneme sınavı panelden ayarlanır: tür, süre ve 4 yanlış 1 doğruyu götürür", async () => {
    const admin = await signedInAdmin();
    const rejected = async (fields: Record<string, string>, message: string) => {
      const response = await saveCategory(admin, { slug: "deneme", ...fields });
      expect(response.status).toBe(422);
      expect(await response.text()).toContain(asHtml(message));
    };
    await rejected({ mode: "" }, "Bir seçim yapın.");
    await rejected({ mode: "sinav" }, "Listeden bir seçim yapın.");
    await rejected({ mode: "exam", time_limit_minutes: "0" }, "1 ile 300 arasında bir sayı yazın.");
    await rejected({ mode: "exam", time_limit_minutes: "301" }, "1 ile 300 arasında bir sayı yazın.");
    await rejected({ mode: "exam", time_limit_minutes: "1,5" }, "Tam sayı yazın.");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM quiz_categories").first<{ n: number }>())?.n).toBe(0);

    const saved = await saveCategory(admin, {
      name: "ALES Türkçe denemesi",
      slug: "ales-denemesi",
      mode: "exam",
      time_limit_minutes: "40",
      wrong_penalty: "1",
    });
    expect(saved.status, await saved.clone().text()).toBe(303);
    const row = await env.DB.prepare(
      "SELECT id, mode, time_limit_minutes, wrong_penalty FROM quiz_categories WHERE slug = 'ales-denemesi'",
    ).first<{ id: number }>();
    expect(row).toMatchObject({ mode: "exam", time_limit_minutes: 40, wrong_penalty: 1 });
    // Süre boş bırakılırsa sınav süresizdir; kutu işaretlenmezse yanlışlar doğruyu götürmez.
    const plain = await saveCategory(admin, { name: "Süresiz deneme", slug: "suresiz", mode: "exam" });
    expect(plain.status, await plain.clone().text()).toBe(303);
    expect(
      await env.DB.prepare(
        "SELECT time_limit_minutes, wrong_penalty FROM quiz_categories WHERE slug = 'suresiz'",
      ).first(),
    ).toEqual({ time_limit_minutes: null, wrong_penalty: 0 });

    // Kategoriler listesinde türü görünür.
    const list = await (await admin.get("/yonetim/icerik/kendini-dene-kategoriler")).text();
    expect(list.match(/>Deneme sınavı</g)).toHaveLength(2);
    expect(list).not.toContain(">exam<");
    // Sitede sınav sayfası açılır (sorusu yokken boş).
    expect((await new Browser().get("/kendini-dene/ales-denemesi")).status).toBe(200);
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

  it("yazarak cevaplanan soruda doğru oranı: cevap yoksa 'Henüz cevap yok', kabul edilen cevap yoksa hesaplanmaz", async () => {
    const categoryId = await insertCategory();
    const graded = await textQuestion(categoryId);
    const ungraded = await textQuestion(categoryId, { accepted: "", explanation_md: "Açık uçlu: kendi cümlenle yaz." });
    const admin = await signedInAdmin();
    const rate = async (id: number) =>
      /<dt>Doğru cevap oranı<\/dt><dd>([^<]*)<\/dd>/.exec(
        await (await admin.get(`/yonetim/icerik/kendini-dene/${id}`)).text(),
      )?.[1];
    expect(await rate(graded)).toBe("Henüz cevap yok.");
    expect(await rate(ungraded)).toBe("Kabul edilen cevap girilmediği için hesaplanmıyor.");
    await answerJson(new Browser("203.0.113.7"), graded, { cevap: "birkaç" });
    await answerJson(new Browser("203.0.113.8"), ungraded, { cevap: "Bir cümle." });
    expect(await rate(graded)).toBe("%100");
    expect(await rate(ungraded)).toBe("Kabul edilen cevap girilmediği için hesaplanmıyor.");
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
