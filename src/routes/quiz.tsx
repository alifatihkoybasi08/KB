// Kendini Dene: kategoriler, bir kategorinin soruları, alıştırmada tek sorunun cevabı ve deneme sınavının cevapları.
//
// Sayfalar herkese aynıdır ve önbelleğe alınır; doğru şık, açıklama ve sayılar sayfada yoktur, cevabın yanıtıyla gelir.
// Cevap, betik çalışıyorsa sayfa yenilenmeden (JSON) gönderilir; çalışmıyorsa form gönderilir ve sonuç ayrı bir
// sayfada gelir. Sonuç sayfası ziyaretçiye özeldir (cihaz çerezi), önbelleğe alınmaz. Alıştırmanın sonunda betik,
// tarayıcıda saklı cevaplarla yanlışların doğrularını ve herkesin ortalamasını ister (…/sonuc). Deneme sınavında bütün
// cevaplar sınavın sonunda birlikte gönderilir (…/sinav); kategoride sonucun zamanı ileride ise yanıtta yalnız
// "Cevapların kaydedildi" ve zaman vardır.
//
// Rehberlik: sınavın sonucuyla birlikte analizi de döner (src/services/guidance.ts). Bütün denemelerin toplamı
// /kendini-dene/rehberlik adresindedir: öğrencinin tarayıcısında biriken sayılar gönderilir, analiz döner; sunucuda
// hiçbir şey saklanmaz.
import { type Context, Hono } from "hono";
import { listExamNames } from "../data/guidance.ts";
import { getQuizCategory, listQuizCategories } from "../data/quiz.ts";
import { formatLongDateTime } from "../lib/format.ts";
import { ensureDeviceHash, formText, ipHash, readBounded, readForm } from "../lib/forms.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { analyze, analyzeExam } from "../services/guidance.ts";
import { answerQuiz, practiceSummary, type QuizGivenAnswer, submitExam } from "../services/quiz.ts";
import { type ExamGuidance, GUIDANCE_PATH, parseGuidanceTotalRequest } from "../shared/guidance.ts";
import {
  EXAM_FIELD_RE,
  EXAM_LOOKUP_FIELD,
  type ExamLinkEntry,
  QUIZ_PATH,
  type QuizExamPending,
  quizPath,
} from "../shared/quiz.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { GuidanceReportView, GuidanceTotalPage } from "../views/public/guidance.tsx";
import { QuizAnswerPage, QuizCategoryPage, QuizIndexPage } from "../views/public/quiz.tsx";
import { QuizExamPage, QuizExamPendingPage, QuizExamResultPage } from "../views/public/quiz-exam.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

/** Seçilen şık ya da en çok 200 karakterlik cevap: form birkaç yüz bayttır. */
const ANSWER_BODY_LIMIT = 4 * 1024;

const MISSING_MESSAGE = "Bu soru yayından kaldırılmış olabilir. Sayfayı yenileyip tekrar dene.";

/**
 * Birlikte gönderilen cevaplar (alıştırmanın sonu, deneme sınavı): soru başına seçilen şık ya da en çok 200 karakterlik
 * cevap. Yazarak cevaplanan yüz soruluk bir sınavın formu bile bu sınırın epey altında kalır.
 */
const ANSWERS_BODY_LIMIT = 256 * 1024;

const PRACTICE_MISSING_MESSAGE = "Bu alıştırma şu an yayında değil. Sayfayı yenileyip tekrar dene.";
const EXAM_MISSING_MESSAGE = "Bu sınav şu an yayında değil. Sayfayı yenileyip tekrar dene.";

/** Toplam analizin isteği: en çok yüz denemenin kısa adı ve dört yüz kategorinin sayıları birkaç kilobayttır. */
const GUIDANCE_BODY_LIMIT = 32 * 1024;

/** JSON gövdesi; türü ya da biçimi JSON değilse hata. */
async function readJson(c: Context<AppEnv>, maxBytes: number): Promise<unknown> {
  const type = (c.req.header("Content-Type") ?? "").toLowerCase();
  if (!type.startsWith("application/json")) throw new HttpError(415, "JSON bekleniyordu.");
  return readBounded(c.req.raw, maxBytes, undefined, async (raw): Promise<unknown> => {
    try {
      return await raw.json();
    } catch {
      throw new HttpError(400, "Gövde geçerli JSON değil.");
    }
  });
}

/** Birlikte gönderilen cevaplar (secim-<kimlik>, cevap-<kimlik>); öteki alanlar yok sayılır. */
function givenAnswers(form: FormData): Map<number, QuizGivenAnswer> {
  const answers = new Map<number, QuizGivenAnswer>();
  for (const name of new Set(form.keys())) {
    const match = EXAM_FIELD_RE.exec(name);
    if (!match) continue;
    const id = Number(match[2]);
    const value = formText(form, name) || null;
    const answer = answers.get(id) ?? { choice: null, text: null };
    if (match[1] === "secim") answer.choice = value;
    else answer.text = value;
    answers.set(id, answer);
  }
  return answers;
}

export const quizRoutes = new Hono<AppEnv>();

quizRoutes.get(QUIZ_PATH, async (c) => {
  const [chrome, categories] = await Promise.all([loadChrome(c), listQuizCategories(c.env.DB)]);
  const texts = chrome.settings.quiz;
  const { guidance } = chrome.settings;
  // Toplam analizin kutusu, sonunda analiz çıkan en az bir deneme sınavı varsa görünür.
  const guided = guidance.enabled && guidance.totalEnabled && categories.some((category) => category.guided === 1);
  return renderPublic(
    c,
    chrome,
    {
      title: texts.title,
      description: excerpt(markdownToText(texts.introMd), 160) || undefined,
      path: QUIZ_PATH,
      nav: "quiz",
      quiz: true,
      // Soru yokken sayfa arama motorlarına kapalıdır (boş sayfa dizine girmesin).
      noindex: categories.length === 0,
    },
    <QuizIndexPage texts={texts} categories={categories} guidance={guided ? guidance : null} />,
    { cacheable: true },
  );
});

// Bütün denemelerin toplam analizi. Sayfada öğrencinin hiçbir bilgisi yoktur (herkese aynıdır); betik tarayıcıda
// biriken sayıları aynı adrese gönderir. Kategorilerin adresinden (/kendini-dene/<kısa ad>) önce tanımlanır; panel bu
// kısa adı kategoriye vermez.
quizRoutes.get(GUIDANCE_PATH, async (c) => {
  const chrome = await loadChrome(c);
  const texts = chrome.settings.guidance;
  if (!texts.enabled || !texts.totalEnabled) throw new HttpError(404);
  return renderPublic(
    c,
    chrome,
    { title: texts.totalTitle, path: GUIDANCE_PATH, nav: "quiz", quiz: true, noindex: true },
    <GuidanceTotalPage texts={texts} quizTitle={chrome.settings.quiz.title} />,
    { cacheable: true },
  );
});

quizRoutes.post(GUIDANCE_PATH, async (c) => {
  const input = parseGuidanceTotalRequest(await readJson(c, GUIDANCE_BODY_LIMIT));
  if (!input) throw new HttpError(422, "Analiz bilgileri okunamadı. Sayfayı yenileyip tekrar dene.");
  const [{ settings, report }, exams] = await Promise.all([
    analyze(c.env.DB, input.tallies),
    listExamNames(c.env.DB, input.exams),
  ]);
  if (!settings.enabled || !settings.totalEnabled) throw new HttpError(404);
  c.header("Cache-Control", "no-store");
  return c.json({
    html: report ? String(<GuidanceReportView texts={settings} report={report} title={settings.focusTitle} />) : "",
    exams: Object.fromEntries(exams.map((exam) => [exam.slug, exam.name])),
  });
});

quizRoutes.get(`${QUIZ_PATH}/:slug{[a-z0-9-]{1,80}}`, async (c) => {
  const slug = c.req.param("slug");
  const [chrome, found] = await Promise.all([loadChrome(c), getQuizCategory(c.env.DB, slug)]);
  if (!found) throw new HttpError(404);
  const { category, questions } = found;
  const texts = chrome.settings.quiz;
  const image = questions.find((question) => question.image_key)?.image_key;
  return renderPublic(
    c,
    chrome,
    {
      title: category.name,
      description:
        category.description.replace(/\s+/g, " ") || excerpt(markdownToText(texts.introMd), 160) || undefined,
      path: quizPath(category.slug),
      image: image ? mediaUrl(chrome.config, image) : null,
      nav: "quiz",
      quiz: true,
      noindex: questions.length === 0,
    },
    category.mode === "exam" ? (
      <QuizExamPage
        config={chrome.config}
        texts={texts}
        category={category}
        questions={questions}
        guidanceNote={
          chrome.settings.guidance.enabled && category.guided === 1 ? chrome.settings.guidance.examNoteText : ""
        }
      />
    ) : (
      <QuizCategoryPage config={chrome.config} texts={texts} category={category} questions={questions} />
    ),
    { cacheable: true },
  );
});

// Cevap. Betik çalışıyorsa JSON (sonuç kartın içinde açılır), çalışmıyorsa sonuç sayfası döner.
quizRoutes.post(`${QUIZ_PATH}/:slug{[a-z0-9-]{1,80}}/:id{[0-9]{1,12}}/cevap`, async (c) => {
  const slug = c.req.param("slug");
  const questionId = Number(c.req.param("id"));
  const form = await readForm(c, ANSWER_BODY_LIMIT);
  const text = formText(form, "cevap");
  const json = (c.req.header("Accept") ?? "").includes("application/json");
  const answer = answerQuiz(c.env.DB, {
    slug,
    questionId,
    deviceHash: await ensureDeviceHash(c),
    ipHash: await ipHash(c),
    choice: formText(form, "secim") || null,
    text: text || null,
  });

  if (json) {
    const outcome = await answer;
    if (outcome.kind === "missing") throw new HttpError(404, MISSING_MESSAGE);
    if (outcome.kind === "invalid") throw new HttpError(422, outcome.message);
    c.header("Cache-Control", "no-store");
    return c.json(outcome.result);
  }

  const [outcome, chrome, found] = await Promise.all([answer, loadChrome(c), getQuizCategory(c.env.DB, slug)]);
  if (outcome.kind === "missing") throw new HttpError(404, MISSING_MESSAGE);
  if (outcome.kind === "invalid") throw new HttpError(422, outcome.message);
  const index = found ? found.questions.findIndex((question) => question.id === questionId) : -1;
  const question = found?.questions[index];
  // Soru, cevap ile sayfa okuması arasında yayından kalktıysa.
  if (!found || !question) throw new HttpError(404, MISSING_MESSAGE);
  const texts = chrome.settings.quiz;
  return renderPublic(
    c,
    chrome,
    { title: found.category.name, path: quizPath(found.category.slug), nav: "quiz", noindex: true },
    <QuizAnswerPage
      config={chrome.config}
      texts={texts}
      category={found.category}
      question={question}
      index={index}
      total={found.questions.length}
      next={found.questions[index + 1] ?? null}
      result={outcome.result}
      submittedText={question.kind === "text" ? text : undefined}
    />,
    { headers: { "Cache-Control": "no-store" } },
  );
});

// Alıştırmanın sonucu (yalnız betik ister): cevaplar yeniden değerlendirilir, hiçbir şey yazılmaz. Cihaz çerezi de
// okunmaz: sonuç, gönderilen cevaplardan çıkar.
quizRoutes.post(`${QUIZ_PATH}/:slug{[a-z0-9-]{1,80}}/sonuc`, async (c) => {
  const form = await readForm(c, ANSWERS_BODY_LIMIT);
  const summary = await practiceSummary(c.env.DB, c.req.param("slug"), givenAnswers(form));
  if (!summary) throw new HttpError(404, PRACTICE_MISSING_MESSAGE);
  c.header("Cache-Control", "no-store");
  return c.json(summary);
});

// Deneme sınavının cevapları (sınavın sonunda hepsi birlikte). Betik çalışıyorsa JSON (sonuç sayfada açılır),
// çalışmıyorsa sonuç sayfası döner. Sonuç henüz açılmadıysa ikisinde de yalnız sonucun zamanı vardır.
quizRoutes.post(`${QUIZ_PATH}/:slug{[a-z0-9-]{1,80}}/sinav`, async (c) => {
  const slug = c.req.param("slug");
  const form = await readForm(c, ANSWERS_BODY_LIMIT);
  const answers = givenAnswers(form);
  const json = (c.req.header("Accept") ?? "").includes("application/json");
  const submitted = submitExam(c.env.DB, {
    slug,
    deviceHash: await ensureDeviceHash(c),
    ipHash: await ipHash(c),
    answers,
    lookup: formText(form, EXAM_LOOKUP_FIELD) === "1",
  });

  if (json) {
    const outcome = await submitted;
    if (outcome.kind === "missing") throw new HttpError(404, EXAM_MISSING_MESSAGE);
    if (outcome.kind === "invalid") throw new HttpError(422, outcome.message);
    c.header("Cache-Control", "no-store");
    if (outcome.kind === "pending") {
      const pending: QuizExamPending = {
        pending: true,
        resultsAt: outcome.resultsAt,
        resultsAtText: formatLongDateTime(outcome.resultsAt),
      };
      return c.json(pending);
    }
    const analysis = await analyzeExam(c.env.DB, slug, outcome.guidance);
    const guidance: ExamGuidance | undefined = analysis
      ? {
          html: String(
            <GuidanceReportView
              texts={analysis.settings}
              report={analysis.report}
              title={analysis.settings.title}
              totalLink={analysis.settings.totalEnabled}
            />,
          ),
          tallies: analysis.tallies,
        }
      : undefined;
    return c.json({ ...outcome.result, guidance });
  }

  const [outcome, chrome, found] = await Promise.all([submitted, loadChrome(c), getQuizCategory(c.env.DB, slug)]);
  if (outcome.kind === "missing") throw new HttpError(404, EXAM_MISSING_MESSAGE);
  if (outcome.kind === "invalid") throw new HttpError(422, outcome.message);
  // Kategori, cevaplar ile sayfa okuması arasında gizlendiyse.
  if (!found) throw new HttpError(404, EXAM_MISSING_MESSAGE);
  if (outcome.kind === "pending") {
    // Betik kapalıyken: cevaplar sayfadaki sırayla sonuç bağlantısına ve "Sonucu göster" formuna yazılır.
    const entries: ExamLinkEntry[] = found.questions.map((question) => {
      const answer = answers.get(question.id);
      return { id: question.id, kind: question.kind, choice: answer?.choice ?? null, text: answer?.text ?? null };
    });
    return renderPublic(
      c,
      chrome,
      { title: found.category.name, path: quizPath(found.category.slug), nav: "quiz", noindex: true },
      <QuizExamPendingPage
        config={chrome.config}
        texts={chrome.settings.quiz}
        category={found.category}
        resultsAtText={formatLongDateTime(outcome.resultsAt)}
        entries={entries}
      />,
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const typed = new Map<number, string>();
  for (const [id, answer] of answers) if (answer.text) typed.set(id, answer.text);
  const analysis = await analyzeExam(c.env.DB, slug, outcome.guidance);
  return renderPublic(
    c,
    chrome,
    { title: found.category.name, path: quizPath(found.category.slug), nav: "quiz", noindex: true },
    <QuizExamResultPage
      config={chrome.config}
      texts={chrome.settings.quiz}
      category={found.category}
      questions={found.questions}
      result={outcome.result}
      typed={typed}
      analysis={
        // Toplam analiz tarayıcıda birikir: betik kapalıyken bağlantısı yazılmaz.
        analysis ? (
          <GuidanceReportView texts={analysis.settings} report={analysis.report} title={analysis.settings.title} />
        ) : null
      }
    />,
    { headers: { "Cache-Control": "no-store" } },
  );
});
