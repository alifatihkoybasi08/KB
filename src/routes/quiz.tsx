// Kendini Dene: kategoriler, bir kategorinin soruları ve cevap.
//
// Sayfalar herkese aynıdır ve önbelleğe alınır; doğru şık, açıklama ve sayılar sayfada yoktur, cevabın yanıtıyla gelir.
// Cevap, betik çalışıyorsa sayfa yenilenmeden (JSON) gönderilir; çalışmıyorsa form gönderilir ve sonuç ayrı bir
// sayfada gelir. Sonuç sayfası ziyaretçiye özeldir (cihaz çerezi), önbelleğe alınmaz.
import { Hono } from "hono";
import { getQuizCategory, listQuizCategories } from "../data/quiz.ts";
import { ensureDeviceHash, formText, ipHash, readForm } from "../lib/forms.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { answerQuiz } from "../services/quiz.ts";
import { QUIZ_PATH, quizPath } from "../shared/quiz.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { QuizAnswerPage, QuizCategoryPage, QuizIndexPage } from "../views/public/quiz.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

/** Seçilen şık ya da en çok 200 karakterlik cevap: form birkaç yüz bayttır. */
const ANSWER_BODY_LIMIT = 4 * 1024;

const MISSING_MESSAGE = "Bu soru yayından kaldırılmış olabilir. Sayfayı yenileyip tekrar dene.";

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
    <QuizCategoryPage config={chrome.config} texts={texts} category={category} questions={questions} />,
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
