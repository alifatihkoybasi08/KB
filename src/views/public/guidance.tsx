// Rehberlik: deneme sınavından sonraki analiz ve bütün denemelerin toplamı.
//
// Analizin bölümü (GuidanceReportView) her zaman sunucuda çizilir: betik kapalıyken sonuç sayfasının içinde gelir, betik
// açıkken sınavın ve toplam sayfasının JSON yanıtında HTML olarak döner ve sayfaya yerleşir (src/client/guidance.ts).
// Sınavda soru numaraları önce sınavın kendi sırasıyla yazılır; betik onları öğrencinin gördüğü sıraya çevirir.
//
// Toplam sayfası herkese aynıdır ve önbelleğe alınır: içinde öğrencinin hiçbir bilgisi yoktur. Betik, tarayıcıda biriken
// sayıları aynı adrese gönderip analizi alır; sunucu hiçbir şey saklamaz.
import { ASSETS } from "../../generated/assets.ts";
import { formatNumber } from "../../lib/format.ts";
import type {
  GuidanceEntry,
  GuidanceQuestion,
  GuidanceRecommendation,
  GuidanceReport,
  GuidanceSettings,
} from "../../services/guidance.ts";
import {
  GUIDANCE_PATH,
  type GuidanceCounts,
  type GuidanceState,
  guidanceLine,
  guidancePieces,
} from "../../shared/guidance.ts";
import { QUIZ_PATH, questionAnchor } from "../../shared/quiz.ts";
import { Icon, type IconName } from "../icon.tsx";
import { EmptyState, ExternalLabel, Markdown, Notice, PageHead } from "./components.tsx";

const CLEAR_ID = "analizi-sil";

const KIND_ICONS: Record<GuidanceRecommendation["kind"], IconName> = {
  note: "book",
  video: "play",
  quiz: "question",
  book: "book",
  link: "external",
};

function kindLabel(texts: GuidanceSettings, item: GuidanceRecommendation): string {
  switch (item.kind) {
    case "note":
      return texts.noteKindLabel;
    case "video":
      return texts.videoKindLabel;
    case "quiz":
      return item.mode === "exam" ? texts.examKindLabel : texts.quizKindLabel;
    case "book":
      return texts.bookKindLabel;
    case "link":
      return texts.linkKindLabel;
  }
}

/** Soruların çubuğu: süs değil özet; sayılar hemen altında yazıyla da vardır, ekran okuyucuya okunmaz. */
function GuidanceBar(props: { counts: GuidanceCounts }) {
  return (
    <span class="guidance-bar" aria-hidden="true">
      {guidancePieces(props.counts).map((state) => (
        <span class={`guidance-bar__piece guidance-bar__piece--${state}`} />
      ))}
    </span>
  );
}

/** Çubuktaki renklerin anlamı: yalnız raporda geçenler. */
function GuidanceLegend(props: { texts: GuidanceSettings; report: GuidanceReport }) {
  const { texts, report } = props;
  const labels: Record<GuidanceState, string> = {
    wrong: texts.wrongLabel,
    blank: texts.blankLabel,
    correct: texts.correctLabel,
  };
  const states = (["wrong", "blank", "correct"] as const).filter((state) =>
    report.groups.some((group) => group[state] > 0),
  );
  return (
    <ul class="guidance-legend" aria-hidden="true">
      {states.map((state) => (
        <li>
          <span class={`guidance-bar__piece guidance-bar__piece--${state}`} />
          {labels[state]}
        </li>
      ))}
    </ul>
  );
}

/** "Sorular: 4, 9, 17": her numara sonuçtaki sorusuna gider. */
function QuestionNumbers(props: { texts: GuidanceSettings; questions: GuidanceQuestion[] }) {
  return (
    <span class="guidance-topic__questions">
      {props.texts.questionsLabel}:{" "}
      <span data-guidance-questions>
        {props.questions.map((question, index) => (
          <>
            {index > 0 ? ", " : null}
            <a href={`#${questionAnchor(question.id)}`} data-guidance-question={String(question.id)}>
              {formatNumber(question.number)}
            </a>
          </>
        ))}
      </span>
    </span>
  );
}

function Recommendation(props: { texts: GuidanceSettings; item: GuidanceRecommendation }) {
  const { texts, item } = props;
  return (
    <li class="guidance-item" data-guidance-item={item.key}>
      <a
        class="guidance-item__link"
        href={item.href}
        target={item.external ? "_blank" : undefined}
        rel={item.external ? "noopener noreferrer" : undefined}
      >
        <Icon name={KIND_ICONS[item.kind]} />
        <span class="guidance-item__kind">{kindLabel(texts, item)}</span>
        <span class="guidance-item__title">
          {item.title}
          {item.detail ? <span class="guidance-item__detail"> · {item.detail}</span> : null}
          {item.external ? <ExternalLabel /> : null}
        </span>
        <Icon name="arrow-right" class="guidance-item__arrow" />
      </a>
      {texts.checklist ? (
        // Betik açar: işaret yalnız öğrencinin tarayıcısında durur.
        <button class="guidance-item__done" type="button" aria-pressed="false" data-guidance-done={item.key} hidden>
          <span class="guidance-item__box">
            <Icon name="check" />
          </span>
          <span class="guidance-item__done-label">{texts.doneLabel}</span>
        </button>
      ) : null}
      {item.note ? <p class="guidance-item__note">{item.note}</p> : null}
    </li>
  );
}

/** Konunun notu ve önerileri. */
function Advice(props: { texts: GuidanceSettings; entry: GuidanceEntry; fallback: boolean }) {
  const { texts, entry } = props;
  const empty = entry.advice.length === 0 && entry.items.length === 0;
  return (
    <>
      {entry.advice.map((advice) => (
        <Markdown source={advice} top={4} class="guidance-topic__advice" />
      ))}
      {entry.items.length > 0 ? (
        <ul class="guidance-items">
          {entry.items.map((item) => (
            <Recommendation texts={texts} item={item} />
          ))}
        </ul>
      ) : null}
      {entry.above ? <p class="guidance-topic__plain">{texts.sameItemsText}</p> : null}
      {empty && !entry.above && props.fallback && texts.noItemsText ? (
        <p class="guidance-topic__plain">{texts.noItemsText}</p>
      ) : null}
    </>
  );
}

/** Öne çıkan konu: sırası, ana konusu, çubuğu, sayıları, hocanın notu ve önerileri. */
function FocusTopic(props: { texts: GuidanceSettings; entry: GuidanceEntry; index: number }) {
  const { texts, entry } = props;
  return (
    <li class="guidance-topic">
      <div class="guidance-topic__head">
        <h3 class="guidance-topic__name">
          {formatNumber(props.index + 1)}. {entry.topic.name}
        </h3>
        <span class="guidance-topic__group">{entry.topic.group.name}</span>
      </div>
      <GuidanceBar counts={entry} />
      <p class="guidance-topic__count">
        {guidanceLine(texts, entry)}
        {texts.showQuestions && entry.questions.length > 0 ? (
          <>
            {" · "}
            <QuestionNumbers texts={texts} questions={entry.questions} />
          </>
        ) : null}
      </p>
      <Advice texts={texts} entry={entry} fallback />
    </li>
  );
}

/** Eksiği olan öteki konu: tek satır; notu ya da önerisi varsa satır açılır. */
function RestTopic(props: { texts: GuidanceSettings; entry: GuidanceEntry }) {
  const { texts, entry } = props;
  const row = (
    <>
      <span class="guidance-row__name">
        {entry.topic.name} <span class="guidance-row__group">{entry.topic.group.name}</span>
      </span>
      <span class="guidance-row__count">{guidanceLine(texts, entry)}</span>
    </>
  );
  const questions = texts.showQuestions && entry.questions.length > 0;
  if (entry.advice.length === 0 && entry.items.length === 0 && !questions) {
    return <li class="guidance-row">{row}</li>;
  }
  return (
    <li>
      <details class="guidance-more">
        <summary class="guidance-row">{row}</summary>
        <div class="guidance-more__body">
          {questions ? (
            <p class="guidance-topic__count">
              <QuestionNumbers texts={texts} questions={entry.questions} />
            </p>
          ) : null}
          <Advice texts={texts} entry={entry} fallback={false} />
        </div>
      </details>
    </li>
  );
}

/** Analizin bölümü. Sınavın sonucunda ve toplam sayfasında aynıdır; başlığı değişir. */
export function GuidanceReportView(props: {
  texts: GuidanceSettings;
  report: GuidanceReport;
  title: string;
  /** Sınavın sonucunda: bütün denemelerin toplamına bağlantı (kapalıysa yok). */
  totalLink?: boolean;
}) {
  const { texts, report } = props;
  const perfect = report.focus.length === 0 && report.rest.length === 0;
  const { weakest } = report;
  return (
    <section class="guidance" id="rehberlik" aria-labelledby="rehberlik-baslik" data-guidance>
      <div class="guidance__head">
        <h2 class="guidance__title" id="rehberlik-baslik">
          {props.title}
        </h2>
        {perfect ? <p class="guidance__lead">{texts.perfectText}</p> : null}
        {report.focus.length > 0 && texts.introText ? <p class="guidance__lead">{texts.introText}</p> : null}
        {weakest ? (
          <p class="guidance__weakest">
            {texts.weakestLabel}: <strong>{weakest.group.name}</strong>{" "}
            <span class="guidance__weakest-count">({guidanceLine(texts, weakest)})</span>
          </p>
        ) : null}
        {report.focus.length > 0 ? <GuidanceLegend texts={texts} report={report} /> : null}
      </div>
      {report.focus.length > 0 ? (
        <ol class="guidance-list">
          {report.focus.map((entry, index) => (
            <FocusTopic texts={texts} entry={entry} index={index} />
          ))}
        </ol>
      ) : null}
      {report.rest.length > 0 ? (
        <div class="guidance__part">
          <h3 class="guidance__subtitle">{texts.restTitle}</h3>
          <ul class="guidance-rows">
            {report.rest.map((entry) => (
              <RestTopic texts={texts} entry={entry} />
            ))}
          </ul>
        </div>
      ) : null}
      {texts.showGroups && report.groups.length > 1 ? (
        <div class="guidance__part">
          <h3 class="guidance__subtitle">{texts.groupsTitle}</h3>
          <ul class="guidance-groups">
            {report.groups.map((group) => (
              <li class="guidance-group">
                <span class="guidance-group__name">{group.group.name}</span>
                <GuidanceBar counts={group} />
                <span class="guidance-group__count">{guidanceLine(texts, group)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {texts.showStrong && report.strong.length > 0 ? (
        <div class="guidance__part">
          <h3 class="guidance__subtitle">{texts.strongTitle}</h3>
          <ul class="guidance-strong">
            {report.strong.map((row) => (
              <li>
                <Icon name="check" />
                {row.topic.name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {props.totalLink ? (
        <p class="guidance__total">
          <a class="link-arrow" href={GUIDANCE_PATH}>
            {texts.totalLinkLabel}
            <Icon name="arrow-right" />
          </a>
        </p>
      ) : null}
    </section>
  );
}

/** Kendini Dene'nin giriş sayfasında toplam analize götüren kutu. */
export function GuidanceBand(props: { texts: GuidanceSettings }) {
  const { texts } = props;
  return (
    <aside class="guidance-band" aria-labelledby="rehberlik-bandi">
      <div>
        <h2 class="guidance-band__title" id="rehberlik-bandi">
          {texts.totalTitle}
        </h2>
        {texts.bandText ? <p class="guidance-band__text">{texts.bandText}</p> : null}
      </div>
      <a class="button button--ink button--small" href={GUIDANCE_PATH}>
        {texts.totalLinkLabel}
      </a>
    </aside>
  );
}

/** Bütün denemelerin toplam analizi (/kendini-dene/rehberlik). */
export function GuidanceTotalPage(props: { texts: GuidanceSettings; quizTitle: string }) {
  const { texts } = props;
  return (
    <>
      <PageHead
        title={texts.totalTitle}
        breadcrumb={[
          { href: "/", label: "Ana sayfa" },
          { href: QUIZ_PATH, label: props.quizTitle },
          { label: texts.totalTitle },
        ]}
        narrow
      >
        {texts.totalIntroMd ? <Markdown source={texts.totalIntroMd} top={2} class="quiz-intro" /> : null}
      </PageHead>
      <section class="section section--tight">
        <div class="container container--narrow">
          <div
            class="guidance-total"
            data-guidance-total={GUIDANCE_PATH}
            data-guidance-icons={ASSETS.icons}
            data-guidance-correct={texts.correctLabel}
          >
            <noscript>
              <Notice kind="warning">
                <p>
                  Bu sayfa JavaScript ile çalışır. Tarayıcında JavaScript kapalıyken her denemenin analizini, sınavı
                  bitirince açılan sonuç sayfasında görürsün.
                </p>
              </Notice>
            </noscript>
            {/* Betik gösterir: tarayıcıda deneme yoksa boş durum, varsa analiz ve hesaba katılan denemeler. */}
            <div data-guidance-empty hidden>
              <EmptyState>
                <p>{texts.emptyText}</p>
                <a class="button" href={QUIZ_PATH}>
                  {texts.emptyButton}
                </a>
              </EmptyState>
            </div>
            <p class="guidance-total__status" role="status" data-guidance-status hidden>
              {texts.loadingText}
            </p>
            <div class="guidance-total__error" role="alert" data-guidance-error hidden>
              <p>{texts.errorText}</p>
              <button class="button button--small" type="button" data-guidance-retry>
                {texts.retryLabel}
              </button>
            </div>
            <div data-guidance-report hidden />
            <section class="guidance" aria-labelledby="denemeler-baslik" data-guidance-exams hidden>
              <h2 class="guidance__title" id="denemeler-baslik">
                {texts.examsTitle}
              </h2>
              <ul class="guidance-exams__list" data-guidance-exam-list />
              <p class="form-note">{texts.privacyText}</p>
              <div class="button-row">
                <button class="button button--outline button--small" type="button" data-guidance-clear>
                  <Icon name="trash" /> {texts.clearLabel}
                </button>
              </div>
            </section>
            <dialog
              class="buy-dialog quiz-dialog"
              id={CLEAR_ID}
              aria-labelledby={`${CLEAR_ID}-baslik`}
              data-guidance-confirm
            >
              <div class="buy-dialog__box">
                <h2 class="quiz-dialog__title" id={`${CLEAR_ID}-baslik`}>
                  {texts.clearLabel}
                </h2>
                <p class="quiz-dialog__text">{texts.clearConfirmText}</p>
                <div class="button-row">
                  <button class="button" type="button" data-guidance-confirm-clear>
                    {texts.clearLabel}
                  </button>
                  <button class="button button--outline" type="button" data-guidance-confirm-back>
                    {texts.cancelLabel}
                  </button>
                </div>
              </div>
            </dialog>
          </div>
        </div>
      </section>
    </>
  );
}
