// Kendini Dene sayfaları: kategoriler, bir kategorinin soruları ve betik kapalıyken cevabın sonucu. Deneme sınavının
// sayfaları src/views/public/quiz-exam.tsx dosyasındadır; soru kartının parçalarını ve sonucu buradan alır.
//
// Kategori sayfası herkese aynıdır ve önbelleğe alınır: bütün sorular sırayla listelenir, her sorunun kendi formu
// vardır. Betik (src/client/quiz.ts) açıksa sorular tek tek gösterilir, cevap sayfa yenilenmeden gönderilir ve sonuç
// kartın içinde açılır; ziyaretçinin cevapları tarayıcıda saklanır, sonunda sonucu gösterilir (QuizEnd). Betik kapalıyken
// form gönderilir ve sonuç ayrı bir sayfada gelir (QuizAnswerPage). Sonucun görünüşü iki yolda da aynıdır: betik,
// buradaki QuizResultView ile aynı yapıyı kurar.
import type { AppConfig } from "../../config.ts";
import type { QuizCategory, QuizCategorySummary, QuizPassage, QuizQuestion } from "../../data/quiz.ts";
import { ASSETS } from "../../generated/assets.ts";
import { formatNumber } from "../../lib/format.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import { underlinePieces } from "../../shared/markup.ts";
import {
  QUIZ_LETTERS,
  QUIZ_LIMITS,
  QUIZ_PATH,
  type QuizResult,
  type QuizVerdictTone,
  questionAnchor,
  quizCardText,
  quizClientTexts,
  quizPath,
  quizTotalLine,
  quizVerdict,
  sharePercents,
} from "../../shared/quiz.ts";
import { Icon } from "../icon.tsx";
import { type Crumb, EmptyState, Markdown, PageHead, Prose } from "./components.tsx";
import { GuidanceBand } from "./guidance.tsx";

export type QuizTexts = Settings["quiz"];

export function quizCrumbs(texts: QuizTexts, category?: QuizCategory): Crumb[] {
  return category
    ? [{ href: "/", label: "Ana sayfa" }, { href: QUIZ_PATH, label: texts.title }, { label: category.name }]
    : [{ href: "/", label: "Ana sayfa" }, { label: texts.title }];
}

// ---------------------------------------------------------------------------------------------------
// Kategoriler

export function QuizIndexPage(props: {
  texts: QuizTexts;
  categories: QuizCategorySummary[];
  /** Bütün denemelerin toplam analizine götüren kutunun yazıları; kutu gösterilmeyecekse null. */
  guidance: Settings["guidance"] | null;
}) {
  const { texts, categories } = props;
  return (
    <>
      <PageHead title={texts.title} breadcrumb={quizCrumbs(texts)}>
        {texts.introMd ? <Markdown source={texts.introMd} top={2} class="quiz-intro" /> : null}
      </PageHead>
      <section class="section">
        <div class="container">
          {categories.length === 0 ? (
            <EmptyState>
              <p>{texts.emptyText}</p>
            </EmptyState>
          ) : (
            <ul
              class="quiz-categories"
              data-quiz-index
              data-continue-label={texts.continueLabel}
              data-finish-label={texts.finishLabel}
            >
              {categories.map((category) => (
                <li
                  class="quiz-category"
                  data-quiz-category={category.slug}
                  data-quiz-count={String(category.question_count)}
                  data-quiz-mode={category.mode}
                >
                  <h2 class="quiz-category__title">
                    <a href={quizPath(category.slug)}>{category.name}</a>
                  </h2>
                  {category.description ? (
                    <p class="quiz-category__text">{quizCardText(category.description)}</p>
                  ) : null}
                  <div class="quiz-category__foot">
                    <span class="quiz-category__count">
                      {formatNumber(category.question_count)} {texts.questionCountLabel}
                      {category.mode === "exam" && category.time_limit_minutes
                        ? ` · ${formatNumber(category.time_limit_minutes)} ${texts.minutesLabel}`
                        : null}
                    </span>
                    <a class="button button--small" href={quizPath(category.slug)} data-quiz-category-start>
                      {texts.startLabel}
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {props.guidance ? <GuidanceBand texts={props.guidance} /> : null}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Soru kartı

/** Şıkkın yazısı: düz metindir, yalnız altı çizili parça ("++metin++") işlenir. */
export function QuizOptionText(props: { text: string }) {
  return <>{underlinePieces(props.text).map((piece) => (piece.underline ? <u>{piece.text}</u> : piece.text))}</>;
}

/**
 * Birkaç sorunun bağlı olduğu ortak metin: her sorunun kartında, sorunun üstünde durur ve kapatılabilir. Sorular tek
 * tek gösterilirken (betik) hepsinde açıktır; alt alta listede yalnız metnin ilk sorusunda.
 */
export function QuizPassageBox(props: { config: AppConfig; texts: QuizTexts; passage: QuizPassage; open: boolean }) {
  const { passage } = props;
  return (
    <details class="quiz-passage" open={props.open} data-quiz-passage-box>
      <summary class="quiz-passage__title">{props.texts.passageLabel}</summary>
      <div class="quiz-passage__body">
        <QuizFigure config={props.config} image={passage} eager={false} />
        {passage.body_md.trim() ? <Markdown source={passage.body_md} top={3} class="quiz-passage__text" /> : null}
      </div>
    </details>
  );
}

/** Sorudan önceki soru aynı ortak metne bağlı değil mi: metin alt alta listede burada açık gelir. */
export function startsPassage(questions: readonly QuizQuestion[], index: number): boolean {
  const passage = questions[index]?.passage;
  return Boolean(passage) && questions[index - 1]?.passage?.id !== passage?.id;
}

export function QuizPrompt(props: { question: QuizQuestion; category: QuizCategory }) {
  if (props.question.prompt.trim())
    return <Markdown source={props.question.prompt} top={3} class="quiz-card__prompt" />;
  const fallback = props.category.default_prompt.trim();
  return fallback ? <p class="quiz-card__prompt">{fallback}</p> : null;
}

export function QuizFigure(props: {
  config: AppConfig;
  /** Sorunun ya da ortak metnin görseli. */
  image: Pick<QuizQuestion, "image_key" | "image_width" | "image_height" | "image_alt">;
  eager: boolean;
}) {
  const { image } = props;
  const src = mediaUrl(props.config, image.image_key);
  if (!src) return null;
  return (
    <figure class="quiz-card__figure">
      {/* Görsel tam boyutunda yeni sekmede açılır: tabeladaki küçük yazılar için. */}
      <a class="quiz-card__zoom" href={src} target="_blank" rel="noopener">
        <img
          src={src}
          alt={image.image_alt}
          width={image.image_width ?? 1200}
          height={image.image_height ?? 800}
          loading={props.eager ? undefined : "lazy"}
          decoding="async"
        />
        <span class="visually-hidden">(görseli tam boyutunda yeni sekmede aç)</span>
      </a>
    </figure>
  );
}

/**
 * Sorunun cevap alanı: şıklı soruda şıklar (radyo düğmeleri), yazarak cevaplanan soruda metin kutusu. Alıştırmada
 * alan adları secim ve cevaptır, cevap zorunludur; deneme sınavında soru başına ayrı addır ve soru boş bırakılabilir.
 */
export function QuizAnswerField(props: {
  texts: QuizTexts;
  question: QuizQuestion;
  label: string;
  name: string;
  required: boolean;
}) {
  const { texts, question } = props;
  if (question.kind === "choice") {
    return (
      <fieldset class="quiz-card__fieldset" data-quiz-field>
        <legend class="visually-hidden">{props.label}</legend>
        <ol class="quiz-options">
          {question.options.map((option, index) => (
            <li>
              <label class="quiz-option">
                <input
                  class="quiz-option__input"
                  type="radio"
                  name={props.name}
                  value={QUIZ_LETTERS[index]}
                  required={props.required}
                />
                <span class="quiz-option__letter" aria-hidden="true">
                  {QUIZ_LETTERS[index]}
                </span>
                <span class="quiz-option__text">
                  <QuizOptionText text={option} />
                </span>
              </label>
            </li>
          ))}
        </ol>
      </fieldset>
    );
  }
  const id = `${questionAnchor(question.id)}-cevap`;
  return (
    <div class="quiz-card__field" data-quiz-field>
      <label class="visually-hidden" for={id}>
        {props.label}
      </label>
      {/* Yazım sorusunda tarayıcının yazım denetimi ve otomatik düzeltmesi cevabı ele verir: kapalıdır. */}
      <input
        class="input quiz-card__input"
        id={id}
        name={props.name}
        type="text"
        required={props.required}
        maxlength={QUIZ_LIMITS.textAnswerMax}
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck={false}
        placeholder={texts.textPlaceholder}
      />
    </div>
  );
}

function QuizForm(props: { texts: QuizTexts; category: QuizCategory; question: QuizQuestion; label: string }) {
  const { texts, question } = props;
  return (
    <form
      class="quiz-card__form"
      method="post"
      action={`${quizPath(props.category.slug)}/${question.id}/cevap`}
      data-quiz-form
    >
      <QuizAnswerField
        texts={texts}
        question={question}
        label={props.label}
        name={question.kind === "choice" ? "secim" : "cevap"}
        required
      />
      <p class="field__error quiz-card__error" role="alert" data-quiz-error hidden />
      <div class="quiz-card__actions">
        <button class="button" type="submit">
          {texts.answerLabel}
        </button>
      </div>
    </form>
  );
}

/** Cevabın sonucu. Betik aynı yapıyı tarayıcıda kurar (src/client/quiz-dom.ts, renderResult). */
export function QuizResultView(props: {
  texts: QuizTexts;
  question: QuizQuestion;
  result: QuizResult;
  /** Yazarak cevaplanan soruda ziyaretçinin yazdığı. */
  submittedText?: string | undefined;
  /** Sonucun ilk satırı (deneme sınavında boş bırakılan soruda "Cevaplanmadı"); yoksa quizVerdict. */
  verdict?: { tone: QuizVerdictTone; text: string };
  /** "İstatistiğe ilk cevabın sayıldı" notu gösterilmesin (deneme sınavında her soruda tekrarlanırdı). */
  hideRepeat?: boolean;
}) {
  const { texts, question, result } = props;
  const stats = result.stats;
  const shares = stats ? sharePercents(stats.counts) : [];
  const verdict = props.verdict ?? quizVerdict(texts, result);
  return (
    <div class="quiz-card__result">
      <p class={`quiz-verdict quiz-verdict--${verdict.tone}`}>
        {verdict.tone === "neutral" ? null : <Icon name={verdict.tone === "correct" ? "check" : "close"} />}
        <span>{verdict.text}</span>
      </p>
      {result.kind === "choice" ? (
        <ol class={result.answer ? "quiz-results quiz-results--revealed" : "quiz-results"}>
          {question.options.map((option, index) => {
            const letter = QUIZ_LETTERS[index];
            const correct = letter === result.answer;
            const mine = letter === result.choice;
            const share = shares[index] ?? 0;
            return (
              <li
                class={[
                  "quiz-result",
                  correct ? "quiz-result--correct" : "",
                  mine ? "quiz-result--mine" : "",
                  stats ? "" : "quiz-result--plain",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <span class="quiz-result__letter" aria-hidden="true">
                  {letter}
                </span>
                <span class="quiz-result__label">
                  <span class="quiz-result__option">
                    <span class="visually-hidden">{letter}) </span>
                    <QuizOptionText text={option} />
                  </span>
                  {correct || mine ? (
                    <span class="quiz-result__tags">
                      {correct ? (
                        <span class="quiz-result__tag quiz-result__tag--correct">{texts.correctLabel}</span>
                      ) : null}
                      {mine ? <span class="quiz-result__tag">{texts.mineLabel}</span> : null}
                    </span>
                  ) : null}
                </span>
                {stats ? (
                  <>
                    <span class="quiz-result__share">%{share}</span>
                    <progress class="quiz-result__bar" max={100} value={share} aria-hidden="true">
                      %{share}
                    </progress>
                  </>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : props.submittedText || result.answerText ? (
        <dl class="quiz-text-result">
          {props.submittedText ? (
            <div>
              <dt>{texts.mineLabel}</dt>
              <dd>{props.submittedText}</dd>
            </div>
          ) : null}
          {result.answerText ? (
            <div>
              <dt>{texts.correctLabel}</dt>
              <dd>{result.answerText}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {stats ? <p class="quiz-total">{quizTotalLine(texts, stats)}</p> : null}
      {result.repeat && !props.hideRepeat ? <p class="quiz-note">{texts.repeatText}</p> : null}
      {result.explanation ? (
        <div class="quiz-explanation">
          <h3 class="quiz-explanation__title">{texts.explanationTitle}</h3>
          <Prose html={result.explanation} />
        </div>
      ) : null}
    </div>
  );
}

function QuizCard(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  question: QuizQuestion;
  index: number;
  total: number;
  /** Ortak metin açık gelsin mi (sorunun ortak metni varsa). */
  passageOpen: boolean;
  answered?: { result: QuizResult; submittedText?: string };
}) {
  const { texts, question } = props;
  const anchor = questionAnchor(question.id);
  const label = `${texts.questionLabel} ${props.index + 1} / ${props.total}`;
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
      {props.answered ? (
        <QuizResultView
          texts={texts}
          question={question}
          result={props.answered.result}
          submittedText={props.answered.submittedText}
        />
      ) : (
        <>
          <QuizForm texts={texts} category={props.category} question={question} label={label} />
          <div class="quiz-card__result" data-quiz-result hidden />
          <div class="quiz-card__nav button-row" data-quiz-nav hidden />
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------------------------------
// Alıştırmanın sonu

/** Yüzdenin satırı: yazısı, sayısı ve çubuğu. Sayıyı ve çubuğu betik yazar. */
function ShareLine(props: { label: string }) {
  return (
    <>
      <dt>{props.label}</dt>
      <dd class="quiz-compare__value" data-quiz-share />
      <dd class="quiz-compare__track" aria-hidden="true">
        <progress class="quiz-result__bar" max={100} value={0} />
      </dd>
    </>
  );
}

/**
 * Son sorudan sonra gösterilen sonuç; bölümleri ve yazıları burada, sayıları betikte (src/client/quiz.ts). Kategorinin
 * ayarına göre: başarı yüzdesi (sonuç gösteriliyorsa), herkesin ortalaması (istatistik de gösteriliyorsa) ve yanlışların
 * doğruları (doğru cevap gösteriliyorsa).
 */
function QuizEnd(props: { texts: QuizTexts; category: QuizCategory }) {
  const { texts, category } = props;
  const average = category.show_stats === 1;
  return (
    <div class="quiz__end" id="sonuc" data-quiz-summary hidden>
      <section class="quiz-summary" aria-labelledby="sonuc-baslik">
        <h2 class="quiz-summary__title" id="sonuc-baslik">
          {texts.summaryTitle}
        </h2>
        <div class="quiz-summary__result" data-quiz-score />
        {category.reveal === "none" ? null : (
          <div class="quiz-compare" data-quiz-compare hidden>
            <dl class="quiz-compare__list">
              <div class="quiz-compare__row quiz-compare__row--mine" data-quiz-success>
                <ShareLine label={texts.successLabel} />
              </div>
              {average ? (
                <div class="quiz-compare__row" data-quiz-average>
                  <ShareLine label={texts.averageLabel} />
                </div>
              ) : null}
            </dl>
            {average && texts.averageNote ? (
              <p class="quiz-note" data-quiz-average>
                {texts.averageNote}
              </p>
            ) : null}
            <p class="field__error" role="alert" data-quiz-summary-error hidden />
          </div>
        )}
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
      {category.reveal === "answer" ? (
        <section class="quiz-summary" aria-labelledby="yanlislar-baslik" data-quiz-mistakes hidden>
          <h2 class="quiz-summary__title" id="yanlislar-baslik">
            {texts.mistakesTitle}
          </h2>
          <ol class="quiz-mistakes" data-quiz-mistakes-list />
        </section>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Kategori sayfası

export function QuizCategoryPage(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  questions: QuizQuestion[];
}) {
  const { config, texts, category, questions } = props;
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
              class="quiz"
              data-quiz={category.slug}
              data-quiz-reveal={category.reveal}
              data-quiz-icons={ASSETS.icons}
              data-quiz-texts={JSON.stringify(quizClientTexts(texts))}
            >
              <ol class="quiz__list">
                {questions.map((question, index) => (
                  <li
                    class="quiz__item"
                    id={questionAnchor(question.id)}
                    data-quiz-question={String(question.id)}
                    data-quiz-kind={question.kind}
                  >
                    <QuizCard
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
              <QuizEnd texts={texts} category={category} />
            </div>
          )}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Betik kapalıyken cevabın sonucu

export function QuizAnswerPage(props: {
  config: AppConfig;
  texts: QuizTexts;
  category: QuizCategory;
  question: QuizQuestion;
  index: number;
  total: number;
  next: QuizQuestion | null;
  result: QuizResult;
  submittedText?: string;
}) {
  const { texts, category, next } = props;
  return (
    <>
      <PageHead title={category.name} breadcrumb={quizCrumbs(texts, category)} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <QuizCard
            config={props.config}
            texts={texts}
            category={category}
            question={props.question}
            index={props.index}
            total={props.total}
            passageOpen
            answered={{ result: props.result, submittedText: props.submittedText }}
          />
          <div class="button-row quiz-card__links">
            {next ? (
              <a class="button" href={`${quizPath(category.slug)}#${questionAnchor(next.id)}`}>
                {texts.nextLabel}
              </a>
            ) : null}
            <a class={next ? "button button--outline" : "button"} href={quizPath(category.slug)}>
              {category.name}
            </a>
            <a class="link-arrow" href={QUIZ_PATH}>
              {texts.allLabel}
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
