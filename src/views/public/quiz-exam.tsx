// Kendini Dene: deneme sınavı sayfaları (kategorinin türü "Deneme sınavı").
//
// Sınav sayfası herkese aynıdır ve önbelleğe alınır; doğru şık ve açıklama sayfada yoktur. Sayfada sınavın girişi
// (soru sayısı, süre, kurallar), bütün soruları içeren tek bir form, sonuç bölümü ve sınavı bitirirken açılan pencere
// vardır. Betik (src/client/quiz-exam.ts) açıkken sınav "Sınava başla" ile başlar: sorular karışık sırayla tek tek
// gelir, cevaplar tarayıcıda saklanır, süre işler; sınav bitince cevaplar birlikte gönderilir ve sonuç aynı sayfada
// açılır. Betik kapalıyken sorular alt alta görünür, form "Sınavı bitir" ile gönderilir ve sonuç ayrı bir sayfada gelir
// (QuizExamResultPage; süre ve karışık sıra yalnız betikle çalışır). Sonucun görünüşü iki yolda da aynıdır.
//
// Kategoride sonucun açılacağı zaman ileride ise sınav bitince sonuç yerine "Cevapların kaydedildi" bölümü açılır:
// sonucun zamanı ve ziyaretçinin sonuç bağlantısı (ExamPending; betik kapalıyken QuizExamPendingPage).
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import type { QuizCategory, QuizQuestion } from "../../data/quiz.ts";
import { ASSETS } from "../../generated/assets.ts";
import { formatLongDateTime, formatNumber } from "../../lib/format.ts";
import {
  EXAM_LOOKUP_FIELD,
  type ExamLinkEntry,
  examFieldName,
  examLinkHash,
  examPath,
  examResultsOpen,
  QUIZ_PATH,
  type QuizExamResult,
  type QuizExamScore,
  questionAnchor,
  quizClientTexts,
  quizClock,
  quizExamAnsweredLine,
  quizExamScore,
  quizExamScoreItems,
  quizExamVerdict,
  quizMarkLabel,
  quizMarkState,
  quizNumber,
  quizPath,
} from "../../shared/quiz.ts";
import { Icon } from "../icon.tsx";
import { EmptyState, PageHead } from "./components.tsx";
import {
  QuizAnswerField,
  QuizFigure,
  QuizPassageBox,
  QuizPrompt,
  QuizResultView,
  type QuizTexts,
  quizCrumbs,
  startsPassage,
} from "./quiz.tsx";

const CONFIRM_ID = "sinav-bitir";
const LINK_ID = "sonuc-baglantisi";

function questionLabel(texts: QuizTexts, index: number, total: number): string {
  return `${texts.questionLabel} ${quizNumber(index + 1)} / ${quizNumber(total)}`;
}

/** Sınavın sonucu: doğru, yanlış, boş ve (açıksa) net; sonuç gösterilmeyen kategoride cevaplanan soru sayısı. */
export function ExamScore(props: { texts: QuizTexts; score: QuizExamScore }) {
  const { texts, score } = props;
  if (!score.graded) return <p class="quiz-summary__score">{quizExamAnsweredLine(texts, score)}</p>;
  return (
    <dl class="quiz-score">
      {quizExamScoreItems(texts, score).map((item) => (
        <div class={`quiz-score__item quiz-score__item--${item.key}`}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ExamCard(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  question: QuizQuestion;
  index: number;
  total: number;
  /** Ortak metin açık gelsin mi (betik kapalıyken: metnin ilk sorusunda). */
  passageOpen: boolean;
}) {
  const { texts, question } = props;
  const anchor = questionAnchor(question.id);
  const label = questionLabel(texts, props.index, props.total);
  return (
    <article class="quiz-card" aria-labelledby={`${anchor}-baslik`}>
      <h2 class="quiz-card__count" id={`${anchor}-baslik`}>
        {label}
      </h2>
      {question.passage ? (
        <QuizPassageBox config={props.config} texts={texts} passage={question.passage} open={props.passageOpen} />
      ) : null}
      <QuizFigure config={props.config} image={question} eager={props.index === 0} />
      <QuizPrompt question={question} category={props.category} />
      <QuizAnswerField
        texts={texts}
        question={question}
        label={label}
        name={examFieldName(question.kind, question.id)}
        required={false}
      />
      <div class="quiz-card__clear-row" data-exam-clear-row hidden>
        <button class="quiz-card__clear" type="button" data-exam-clear>
          {texts.clearLabel}
        </button>
      </div>
      <div class="quiz-card__result" data-quiz-result hidden />
      <div class="quiz-card__nav button-row" data-quiz-nav hidden />
    </article>
  );
}

/**
 * Sonuç henüz açılmadı: cevaplar kaydedildi; sonucun açılacağı zaman ve ziyaretçinin sonuç bağlantısı (sınav sayfasının
 * adresi ve # sonrasında cevapları). Sınav sayfasında gizli durur, betik zamanı ve bağlantıyı yazıp açar.
 */
function ExamPending(props: {
  texts: QuizTexts;
  resultsAtText: string;
  link: string;
  /** Sınav sayfasında (betik açıkken) gizli başlar. */
  hidden?: boolean;
  /** Betik açıkken: sayfayı yeniden açınca sonucun görüneceği yazılır. */
  script?: boolean;
  children?: unknown;
}) {
  const { texts } = props;
  return (
    <section
      class="quiz-summary quiz-pending"
      id="kaydedildi"
      aria-labelledby="kaydedildi-baslik"
      data-exam-pending
      hidden={props.hidden}
    >
      <h2 class="quiz-summary__title" id="kaydedildi-baslik">
        {texts.pendingTitle}
      </h2>
      {texts.pendingText ? <p class="quiz-pending__text">{texts.pendingText}</p> : null}
      <p class="quiz-pending__when">
        <span class="quiz-pending__label">{texts.resultsAtLabel}</span>
        <strong data-exam-results-at>{props.resultsAtText}</strong>
      </p>
      {props.script && texts.reopenText ? <p class="quiz-pending__text">{texts.reopenText}</p> : null}
      <div class="token-box quiz-pending__link">
        <strong>{texts.resultLinkLabel}</strong>
        <code class="token-box__url" id={LINK_ID} data-exam-link>
          {props.link}
        </code>
        <div class="button-row">
          <button class="button button--ink button--small" type="button" data-copy={LINK_ID} hidden>
            <Icon name="copy" /> Bağlantıyı kopyala
          </button>
        </div>
        {texts.resultLinkNote ? <p class="form-note">{texts.resultLinkNote}</p> : null}
      </div>
      {props.children}
      <div class="button-row">
        <a class="button button--outline" href={QUIZ_PATH}>
          {texts.allLabel}
        </a>
      </div>
    </section>
  );
}

/** Deneme sınavı kategorisinin sayfası. */
export function QuizExamPage(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  questions: QuizQuestion[];
  /** Sınavın sonunda rehberlik analizi çıkacağını söyleyen cümle; analiz yoksa boş. */
  guidanceNote: string;
}) {
  const { config, texts, category, questions } = props;
  const minutes = category.time_limit_minutes;
  // Sonuç sonraki bir zamanda açılacaksa girişte o zaman yazar; açıldıysa ya da zaman yoksa sonuç sınav bitince görünür.
  const resultsLater = category.results_at && !examResultsOpen(category.results_at, Date.now());
  const resultsAtText = category.results_at ? formatLongDateTime(category.results_at) : "";
  const introText = [texts.examIntroText, resultsLater ? "" : texts.resultsOnFinishText, props.guidanceNote]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <PageHead
        title={category.name}
        breadcrumb={quizCrumbs(texts, category)}
        lead={category.description || undefined}
        narrow
      />
      <section class="section section--tight">
        <div class="container container--narrow">
          {questions.length === 0 ? (
            <EmptyState>
              <p>{texts.emptyText}</p>
            </EmptyState>
          ) : (
            <div
              class="quiz-exam"
              data-quiz-exam={category.slug}
              data-quiz-name={category.name}
              data-quiz-minutes={minutes ? String(minutes) : ""}
              data-quiz-icons={ASSETS.icons}
              data-quiz-texts={JSON.stringify(quizClientTexts(texts))}
            >
              <div class="quiz-card quiz-start" data-exam-start>
                <ul class="quiz-start__facts">
                  <li>
                    {formatNumber(questions.length)} {texts.questionCountLabel}
                  </li>
                  {minutes ? (
                    <li>
                      {formatNumber(minutes)} {texts.minutesLabel}
                    </li>
                  ) : null}
                </ul>
                {category.wrong_penalty === 1 ? <p class="quiz-start__rule">{texts.penaltyText}</p> : null}
                {resultsLater ? (
                  <p class="quiz-start__rule">
                    {texts.resultsAtLabel}: {resultsAtText}
                  </p>
                ) : null}
                {introText ? <p class="quiz-start__text">{introText}</p> : null}
                <div class="button-row">
                  {/* Betik kapalıyken sorulara götürür; betik açıkken sınavı başlatır. */}
                  <a class="button" href="#sinav" data-exam-begin>
                    {texts.examStartLabel}
                  </a>
                </div>
              </div>

              <section class="quiz-summary" id="sonuc" aria-labelledby="sonuc-baslik" data-exam-summary hidden>
                <h2 class="quiz-summary__title" id="sonuc-baslik">
                  {texts.summaryTitle}
                </h2>
                <p class="quiz-summary__note" data-exam-timeup hidden>
                  {texts.timeUpText}
                </p>
                <div class="quiz-summary__result" data-exam-score />
                <p class="field__error" role="alert" data-exam-summary-error hidden />
                <ol class="quiz-summary__list" data-quiz-marks />
                <div class="button-row">
                  <button class="button" type="button" data-quiz-restart>
                    {texts.restartLabel}
                  </button>
                  <a class="button button--outline" href={QUIZ_PATH}>
                    {texts.allLabel}
                  </a>
                </div>
              </section>

              {/* Rehberlik analizi: sınavın sonucuyla birlikte gelir (src/views/public/guidance.tsx). */}
              <div class="quiz-exam__guidance" data-exam-guidance hidden />

              <ExamPending texts={texts} resultsAtText={resultsAtText} link="" hidden script />

              {minutes ? (
                <p class="quiz-timer" role="timer" data-exam-timer hidden>
                  <span class="quiz-timer__label">{texts.timerLabel}</span>
                  <span class="quiz-timer__clock" data-exam-clock>
                    {quizClock(minutes * 60_000)}
                  </span>
                </p>
              ) : null}

              <form class="quiz-exam__form" id="sinav" method="post" action={examPath(category.slug)} data-exam-form>
                <h2 class="quiz-exam__review" data-exam-review hidden>
                  {texts.reviewTitle}
                </h2>
                <ol class="quiz__list" data-exam-list>
                  {questions.map((question, index) => (
                    <li
                      class="quiz__item"
                      id={questionAnchor(question.id)}
                      data-quiz-question={String(question.id)}
                      data-quiz-kind={question.kind}
                      data-quiz-passage={question.passage ? String(question.passage.id) : undefined}
                    >
                      <ExamCard
                        config={config}
                        texts={texts}
                        category={category}
                        question={question}
                        index={index}
                        total={questions.length}
                        passageOpen={startsPassage(questions, index)}
                      />
                    </li>
                  ))}
                </ol>
                <div class="quiz-exam__foot" data-exam-foot>
                  <ol class="quiz-exam__map" data-exam-map hidden />
                  <p class="field__error quiz-exam__error" role="alert" data-exam-error hidden />
                  <div class="button-row">
                    <button class="button" type="submit" data-exam-finish>
                      {texts.finishExamLabel}
                    </button>
                  </div>
                </div>
              </form>

              <dialog
                class="buy-dialog quiz-dialog"
                id={CONFIRM_ID}
                aria-labelledby={`${CONFIRM_ID}-baslik`}
                data-exam-confirm
              >
                <div class="buy-dialog__box">
                  <h2 class="quiz-dialog__title" id={`${CONFIRM_ID}-baslik`}>
                    {texts.confirmTitle}
                  </h2>
                  {texts.confirmText ? <p class="quiz-dialog__text">{texts.confirmText}</p> : null}
                  <p class="quiz-dialog__text quiz-dialog__blank" data-exam-blank hidden>
                    {texts.blankWarningLabel}: <strong data-exam-blank-count />
                  </p>
                  <div class="button-row">
                    <button class="button" type="button" data-exam-confirm-finish>
                      {texts.finishExamLabel}
                    </button>
                    <button class="button button--outline" type="button" data-exam-confirm-back>
                      {texts.backLabel}
                    </button>
                  </div>
                </div>
              </dialog>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

/** Betik kapalıyken deneme sınavının sonucu: sonuç bölümü ve soruların sonuçları (sınavdaki sırayla). */
export function QuizExamResultPage(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  questions: QuizQuestion[];
  result: QuizExamResult;
  /** Yazarak cevaplanan sorularda ziyaretçinin yazdıkları (soru kimliğine göre). */
  typed: ReadonlyMap<number, string>;
  /** Rehberlik analizi (GuidanceReportView); yoksa null. */
  analysis: Child;
}) {
  const { config, texts, category } = props;
  const questions = new Map(props.questions.map((question) => [question.id, question]));
  // Sonuç ile sayfa okuması arasında yayından kalkan soru atlanır.
  const items = props.result.items.filter((item) => questions.has(item.id));
  const score = quizExamScore({ penalty: props.result.penalty, items });
  return (
    <>
      <PageHead title={category.name} breadcrumb={quizCrumbs(texts, category)} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <div class="quiz-exam quiz-exam--done">
            <section class="quiz-summary" id="sonuc" aria-labelledby="sonuc-baslik">
              <h2 class="quiz-summary__title" id="sonuc-baslik">
                {texts.summaryTitle}
              </h2>
              <div class="quiz-summary__result">
                <ExamScore texts={texts} score={score} />
              </div>
              <ol class="quiz-summary__list">
                {items.map((item, index) => {
                  const state = quizMarkState(item.answered, item.result.correct);
                  return (
                    <li>
                      <a class={`quiz-mark quiz-mark--${state}`} href={`#${questionAnchor(item.id)}`}>
                        <span class="visually-hidden">{texts.questionLabel} </span>
                        <span class="quiz-mark__number">{quizNumber(index + 1)}</span>
                        {state === "correct" || state === "wrong" ? (
                          <Icon name={state === "correct" ? "check" : "close"} />
                        ) : null}
                        <span class="visually-hidden">: {quizMarkLabel(texts, state)}</span>
                      </a>
                    </li>
                  );
                })}
              </ol>
              <div class="button-row">
                <a class="button" href={quizPath(category.slug)}>
                  {texts.restartLabel}
                </a>
                <a class="button button--outline" href={QUIZ_PATH}>
                  {texts.allLabel}
                </a>
              </div>
            </section>
            {props.analysis}
            <h2 class="quiz-exam__review">{texts.reviewTitle}</h2>
            <ol class="quiz__list">
              {items.map((item, index) => {
                const question = questions.get(item.id);
                if (!question) return null;
                const anchor = questionAnchor(item.id);
                return (
                  <li class="quiz__item" id={anchor}>
                    <article class="quiz-card" aria-labelledby={`${anchor}-baslik`}>
                      <h2 class="quiz-card__count" id={`${anchor}-baslik`}>
                        {questionLabel(texts, index, items.length)}
                      </h2>
                      {question.passage ? (
                        <QuizPassageBox config={config} texts={texts} passage={question.passage} open={false} />
                      ) : null}
                      <QuizFigure config={config} image={question} eager={index === 0} />
                      <QuizPrompt question={question} category={category} />
                      <QuizResultView
                        texts={texts}
                        question={question}
                        result={item.result}
                        submittedText={question.kind === "text" ? props.typed.get(item.id) : undefined}
                        verdict={quizExamVerdict(texts, item)}
                        hideRepeat
                      />
                    </article>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Betik kapalıyken deneme sınavının cevapları gönderildi ama sonuç henüz açılmadı: "Cevapların kaydedildi", sonucun
 * zamanı, sonuç bağlantısı ve "Sonucu göster" düğmesi (cevaplar gizli alanlarda yeniden gönderilir; bu gönderim
 * istatistiğe sayılmaz, zamandan önce yine bu sayfa gelir).
 */
export function QuizExamPendingPage(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  resultsAtText: string;
  /** Cevaplar, sayfadaki sırayla (boş bırakılan sorular dahil). */
  entries: ExamLinkEntry[];
}) {
  const { config, texts, category, entries } = props;
  const link = `${config.origin}${quizPath(category.slug)}${examLinkHash(entries)}`;
  return (
    <>
      <PageHead title={category.name} breadcrumb={quizCrumbs(texts, category)} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <div class="quiz-exam quiz-exam--done">
            <ExamPending texts={texts} resultsAtText={props.resultsAtText} link={link}>
              <form method="post" action={examPath(category.slug)}>
                <input type="hidden" name={EXAM_LOOKUP_FIELD} value="1" />
                {entries.map((entry) => {
                  const value = entry.kind === "choice" ? entry.choice : entry.text;
                  return value ? (
                    <input type="hidden" name={examFieldName(entry.kind, entry.id)} value={value} />
                  ) : null;
                })}
                <div class="button-row">
                  <button class="button" type="submit">
                    {texts.showResultLabel}
                  </button>
                </div>
              </form>
            </ExamPending>
          </div>
        </div>
      </section>
    </>
  );
}
