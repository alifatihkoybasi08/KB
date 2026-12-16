// Kendini Dene: kategoriler, bir kategorinin soruları, alıştırmada tek sorunun cevabı ve deneme sınavının cevapları.
//
// Sayfalar herkese aynıdır ve önbelleğe alınır; doğru şık, açıklama ve sayılar sayfada yoktur, cevabın yanıtıyla gelir.
// Cevap, betik çalışıyorsa sayfa yenilenmeden (JSON) gönderilir; çalışmıyorsa form gönderilir ve sonuç ayrı bir
// sayfada gelir. Sonuç sayfası ziyaretçiye özeldir (cihaz çerezi), önbelleğe alınmaz. Deneme sınavında bütün
// cevaplar sınavın sonunda birlikte gönderilir (…/sinav); kategoride sonucun zamanı ileride ise yanıtta yalnız
// "Cevapların kaydedildi" ve zaman vardır.
import { Hono } from "hono";
import { getQuizCategory, listQuizCategories } from "../data/quiz.ts";
import { formatLongDateTime } from "../lib/format.ts";
import { ensureDeviceHash, formText, ipHash, readForm } from "../lib/forms.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { answerQuiz, type QuizExamAnswer, submitExam } from "../services/quiz.ts";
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
import { QuizAnswerPage, QuizCategoryPage, QuizIndexPage } from "../views/public/quiz.tsx";
import { QuizExamPage, QuizExamPendingPage, QuizExamResultPage } from "../views/public/quiz-exam.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

/** Seçilen şık ya da en çok 200 karakterlik cevap: form birkaç yüz bayttır. */
const ANSWER_BODY_LIMIT = 4 * 1024;

const MISSING_MESSAGE = "Bu soru yayından kaldırılmış olabilir. Sayfayı yenileyip tekrar dene.";

/**
 * Deneme sınavının cevapları: soru başına seçilen şık ya da en çok 200 karakterlik cevap. Yazarak cevaplanan yüz
 * soruluk bir sınavın formu bile bu sınırın epey altında kalır.
 */
const EXAM_BODY_LIMIT = 256 * 1024;

const EXAM_MISSING_MESSAGE = "Bu sınav şu an yayında değil. Sayfayı yenileyip tekrar dene.";

/** Formdaki deneme sınavı cevapları (secim-<kimlik>, cevap-<kimlik>); öteki alanlar yok sayılır. */
function examAnswers(form: FormData): Map<number, QuizExamAnswer> {
  const answers = new Map<number, QuizExamAnswer>();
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
    <QuizIndexPage texts={texts} categories={categories} />,
    { cacheable: true },
  );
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
      description: category.description || excerpt(markdownToText(texts.introMd), 160) || undefined,
      path: quizPath(category.slug),
      image: image ? mediaUrl(chrome.config, image) : null,
      nav: "quiz",
      quiz: true,
      noindex: questions.length === 0,
    },
    category.mode === "exam" ? (
      <QuizExamPage config={chrome.config} texts={texts} category={category} questions={questions} />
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

// Deneme sınavının cevapları (sınavın sonunda hepsi birlikte). Betik çalışıyorsa JSON (sonuç sayfada açılır),
// çalışmıyorsa sonuç sayfası döner. Sonuç henüz açılmadıysa ikisinde de yalnız sonucun zamanı vardır.
quizRoutes.post(`${QUIZ_PATH}/:slug{[a-z0-9-]{1,80}}/sinav`, async (c) => {
  const slug = c.req.param("slug");
  const form = await readForm(c, EXAM_BODY_LIMIT);
  const answers = examAnswers(form);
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
    return c.json(outcome.result);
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
    />,
    { headers: { "Cache-Control": "no-store" } },
  );
});
