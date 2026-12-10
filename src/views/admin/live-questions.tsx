// Panelde canlı sorular: soru formu (yeni ve taslak), yayın kaydındaki "Canlı sorular" bölümü ve Canlı sohbet
// ekranındaki soru kartı. Sohbet ekranındaki kart, yönetici bağlantısıyla canlı güncellenir
// (src/client/moderation.ts); şık satırları ve cevaplar sayfadaki şablonlardan çoğaltılır.
//
// Sonuç çubukları <progress> öğesidir: genişlik için satır içi stil gerekmez (sıkı CSP). Çubuk ekran okuyucuya
// kapalıdır; yüzde ve sayı metin olarak yazılır.
import type { Child } from "hono/jsx";
import type { LiveQuestion } from "../../data/live-questions.ts";
import { formatShortDateTime, formatTime } from "../../lib/format.ts";
import { CHAT_MODE_LABELS } from "../../shared/live.ts";
import {
  lettersOnly,
  OPTION_LETTERS,
  QUESTION_KIND_LABELS,
  QUESTION_LIMITS,
  QUESTION_STATUS_LABELS,
  type QuestionAnswer,
  type QuestionInput,
  type QuestionStatus,
  type QuestionTally,
  type QuestionView,
  sharePercents,
} from "../../shared/live-question.ts";
import { SelectField, TextAreaField } from "../public/components.tsx";
import { CsrfField, StatusBadge } from "./layout.tsx";

/** İşlemden sonra dönülecek ekran: yayının kaydı ya da Canlı sohbet ekranı. */
export type QuestionReturn = "kayit" | "sohbet";

export function questionBase(streamId: number): string {
  return `/yonetim/icerik/canli-yayinlar/${streamId}/sorular`;
}

export function questionReturnPath(streamId: number, back: QuestionReturn): string {
  return back === "sohbet"
    ? `/yonetim/canli-sohbet/${streamId}`
    : `/yonetim/icerik/canli-yayinlar/${streamId}#canli-sorular`;
}

/** Soru durumlarının panel rozetleri (yayın rozetlerinin renkleriyle). */
const BADGES: Record<QuestionStatus, string> = { draft: "draft", open: "live", closed: "ended" };

export function QuestionBadge(props: { status: QuestionStatus }) {
  return <StatusBadge status={BADGES[props.status]} label={QUESTION_STATUS_LABELS[props.status]} />;
}

export const CLOSE_CONFIRM =
  "Soru kapanacak: cevap alınmaz, izleyiciler sonucu görür. Kapanan soru yeniden açılmaz. Emin misiniz?";
export const REPLACE_CONFIRM = "Yayındaki soru kapanacak ve bu soru izleyicilere gösterilecek. Emin misiniz?";
const DELETE_CONFIRM =
  "Soru kalıcı olarak silinecek. Yayındaysa izleyicilerin ekranından kalkar; verilen cevaplar da silinir. Emin misiniz?";

/** Şıklı sorunun bir şıkkı: harf, yazı, yüzde ve sayı, çubuk; doğru şık işaretli. */
export function QuestionOptionRow(props: {
  index: number;
  text: string;
  showText: boolean;
  count: number | null;
  percent: number;
  correct: boolean;
}) {
  return (
    <li class={props.correct ? "q-result q-result--correct" : "q-result"} data-index={String(props.index)}>
      <span class="q-result__letter" data-q-letter>
        {OPTION_LETTERS[props.index] ?? ""}
      </span>
      <span class="q-result__text" data-q-text hidden={!props.showText}>
        {props.text}
      </span>
      <span class="q-result__count" data-q-count hidden={props.count === null}>
        <strong data-q-percent>%{props.percent}</strong> <span data-q-number>({props.count ?? 0})</span>
      </span>
      <progress class="q-result__bar" max={100} value={props.percent} aria-hidden="true" data-q-bar />
      <span class="q-result__mark" data-q-mark hidden={!props.correct}>
        Doğru cevap
      </span>
    </li>
  );
}

/** Şıklar ve (varsa) sonuç. tally null ise sayılar gösterilmez (taslak ya da yayındaki soru). */
export function QuestionOptions(props: { options: string[]; correct: number | null; tally: QuestionTally | null }) {
  const counts = props.options.map((_, index) => props.tally?.c[index] ?? 0);
  const percents = sharePercents(counts);
  const showText = !lettersOnly(props.options);
  return (
    <ol class="q-results">
      {props.options.map((text, index) => (
        <QuestionOptionRow
          index={index}
          text={text}
          showText={showText}
          count={props.tally ? (counts[index] ?? 0) : null}
          percent={props.tally ? (percents[index] ?? 0) : 0}
          correct={props.correct === index}
        />
      ))}
    </ol>
  );
}

function ActionButton(props: {
  action: string;
  csrf: string;
  label: string;
  class: string;
  version?: string;
  back: QuestionReturn;
  confirm?: string | undefined;
  mod?: boolean;
  hidden?: boolean;
}) {
  return (
    <form
      method="post"
      action={props.action}
      class="inline-form"
      data-confirm={props.confirm}
      data-mod-form={props.mod ? "" : undefined}
      hidden={props.hidden}
    >
      <CsrfField token={props.csrf} />
      {props.version !== undefined ? <input type="hidden" name="surum" value={props.version} /> : null}
      <input type="hidden" name="donus" value={props.back} />
      <button class={props.class} type="submit">
        {props.label}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------
// Yayının kaydındaki bölüm

function QuestionSummary(props: { question: LiveQuestion }) {
  const q = props.question;
  if (q.status === "draft") return null;
  if (q.status === "open") {
    return <p class="field__hint">Sonuç Canlı sohbet ekranında canlı görünür; soru kapanınca burada da görünür.</p>;
  }
  if (!q.result) {
    return <p class="field__hint">Sonuç kaydedilmedi (cevaplar sayılamadan silinmiş olabilir).</p>;
  }
  return (
    <p class="q-item__total">
      Toplam cevap: <strong>{String(q.result.n)}</strong>
    </p>
  );
}

export function StreamQuestionsSection(props: {
  csrf: string;
  streamId: number;
  questions: LiveQuestion[];
  /** Yayın bitti: soru yayınlanamaz. */
  ended: boolean;
  /** Yayında soru seti sürüyor: başka soru yayınlanamaz. */
  running: boolean;
}) {
  const base = questionBase(props.streamId);
  const anyOpen = props.questions.some((q) => q.status === "open");
  return (
    <section class="form-section live-questions" aria-labelledby="canli-sorular-baslik" id="canli-sorular">
      <h2 class="form-section__title" id="canli-sorular-baslik">
        Canlı sorular
      </h2>
      <p class="field__hint">
        Yayın sırasında izleyicilere sorulan şıklı ya da açık uçlu sorular. Soruları önceden taslak olarak hazırlayın,
        yayında Canlı sohbet ekranından tek tıkla yayınlayın. Aynı anda tek soru yayında olur: yenisi yayınlanınca
        eskisi kapanır. Soruyu kapatınca izleyiciler sonucu görür. Birçok soruyu sırayla vermek için Canlı yayın → Soru
        setleri bölümünde set hazırlayabilirsiniz; setten verilen sorular da burada görünür.
      </p>
      {props.running ? (
        <p class="field__hint">
          Bu yayında şu an bir soru seti sürüyor: set bitene kadar taslaklar yayınlanamaz (seti Canlı sohbet ekranından
          bitirebilirsiniz).
        </p>
      ) : null}
      {props.questions.length === 0 ? (
        <p class="q-empty">Henüz soru yok.</p>
      ) : (
        <ol class="q-list">
          {props.questions.map((q) => (
            <li class="q-item" id={`soru-${q.id}`}>
              <p class="q-item__head">
                <QuestionBadge status={q.status} />
                <span class="q-item__kind">{QUESTION_KIND_LABELS[q.kind]}</span>
                {q.openedAt ? <span class="q-item__time">{formatShortDateTime(q.openedAt)}</span> : null}
              </p>
              <p class="q-item__body">{q.body}</p>
              {q.kind === "choice" ? (
                <QuestionOptions
                  options={q.options}
                  correct={q.correct}
                  tally={q.status === "closed" ? q.result : null}
                />
              ) : null}
              <QuestionSummary question={q} />
              <div class="q-item__actions">
                {q.status === "draft" ? (
                  <a class="button button--outline button--small" href={`${base}/${q.id}`}>
                    Düzenle
                  </a>
                ) : null}
                {q.status === "draft" && !props.ended && !props.running ? (
                  <ActionButton
                    action={`${base}/${q.id}/yayinla`}
                    csrf={props.csrf}
                    label="Yayınla"
                    class="button button--navy button--small"
                    version={q.updatedAt}
                    back="kayit"
                    confirm={anyOpen ? REPLACE_CONFIRM : undefined}
                  />
                ) : null}
                {q.status === "open" ? (
                  <ActionButton
                    action={`${base}/${q.id}/kapat`}
                    csrf={props.csrf}
                    label="Soruyu kapat"
                    class="button button--navy button--small"
                    back="kayit"
                    confirm={CLOSE_CONFIRM}
                  />
                ) : null}
                <ActionButton
                  action={`${base}/${q.id}/sil`}
                  csrf={props.csrf}
                  label="Sil"
                  class="link-button mod-danger"
                  version={q.updatedAt}
                  back="kayit"
                  confirm={DELETE_CONFIRM}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      <p>
        <a class="button button--small" href={`${base}/yeni`}>
          Yeni soru
        </a>
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Soru formu

const FIELD_LABELS: Record<string, string> = {
  tur: "Sorunun türü",
  soru: "Soru",
  dogru: "Doğru şık",
  ...Object.fromEntries(OPTION_LETTERS.map((letter, index) => [`sik_${index}`, `${letter} şıkkı`])),
};

function QuestionFormErrors(props: { errors: Record<string, string> }) {
  const entries = Object.entries(props.errors);
  if (entries.length === 0) return null;
  return (
    <div class="flash flash--error" role="alert" id="form-hatalari" tabindex={-1}>
      <strong>Kaydedilmedi.</strong>
      <ul class="list-plain">
        {entries.map(([name, message]) => {
          const label = FIELD_LABELS[name];
          return <li>{label ? <a href={`#alan-${name}`}>{`${label}: ${message}`}</a> : message}</li>;
        })}
      </ul>
    </div>
  );
}

export function LiveQuestionForm(props: {
  csrf: string;
  streamId: number;
  /** Düzenlenen taslak (yeni soruda null). */
  question: LiveQuestion | null;
  values: QuestionInput;
  errors: Record<string, string>;
  version?: string | undefined;
  back: QuestionReturn;
  /** Yayın bitmediyse ve soru seti sürmüyorsa soru hemen yayınlanabilir. */
  canPublish: boolean;
  /** Yayında soru seti sürüyor (yayınlanamamasının nedeni). */
  running?: boolean;
  /** Başka bir soru yayında: yayınlarken onay sorulur. */
  anyOpen: boolean;
}) {
  const { values, errors } = props;
  const base = questionBase(props.streamId);
  const action = props.question ? `${base}/${props.question.id}` : `${base}/yeni`;
  const kind = values.kind === "open" ? "open" : "choice";
  return (
    <form class="form question-form" method="post" action={action} data-unsaved-warning>
      <CsrfField token={props.csrf} />
      {props.question ? <input type="hidden" name="surum" value={props.version ?? props.question.updatedAt} /> : null}
      <input type="hidden" name="donus" value={props.back} />
      <QuestionFormErrors errors={errors} />
      <div class="form-section">
        <div class="form-grid">
          <fieldset class="field field--full field-group" id="alan-tur">
            <legend>Sorunun türü</legend>
            <div class="checks">
              <label class="check" for="alan-tur-choice">
                <input type="radio" id="alan-tur-choice" name="tur" value="choice" checked={kind === "choice"} />
                <span>{QUESTION_KIND_LABELS.choice} (A–E)</span>
              </label>
              <label class="check" for="alan-tur-open">
                <input type="radio" id="alan-tur-open" name="tur" value="open" checked={kind === "open"} />
                <span>{QUESTION_KIND_LABELS.open}</span>
              </label>
            </div>
            <p class="field__hint">
              Şıklı soruyu izleyiciler takma ad almadan, tek tıkla cevaplar. Açık uçlu cevaplar sohbet “
              {CHAT_MODE_LABELS.open}” ya da “{CHAT_MODE_LABELS.approval}” iken takma adla sohbete düşer (onaylıda
              onayınızdan sonra); “{CHAT_MODE_LABELS.admins}” ve “{CHAT_MODE_LABELS.closed}” iken yalnız size gelir.
            </p>
            {errors.tur ? <p class="field__error">{errors.tur}</p> : null}
          </fieldset>
          <TextAreaField
            name="soru"
            label="Soru"
            value={values.body}
            maxLength={QUESTION_LIMITS.bodyMax}
            rows={3}
            required
            full
            error={errors.soru}
            hint="İzleyicilerin ekranında sohbet penceresinde, mesajların altında görünür. Soru yayında ekranda da görünüyorsa kısa yazabilirsiniz (ör. “Ekrandaki sorunun cevabı?”)."
          />
          <fieldset class="field field--full field-group question-form__choices" id="alan-siklar">
            <legend>Şıklar</legend>
            <p class="field__hint">
              En az iki şık; A'dan başlayarak sırayla yazın, kullanmadığınız şıkları boş bırakın. Şıklar ekranda
              görünüyorsa yalnız harflerini (A, B, C…) yazabilirsiniz: sitede yalnız harf düğmeleri çıkar.
            </p>
            <div class="question-form__options">
              {OPTION_LETTERS.map((letter, index) => {
                const name = `sik_${index}`;
                const error = errors[name];
                return (
                  <div class="question-form__option">
                    <label class="question-form__letter" for={`alan-${name}`}>
                      {letter}
                      <span class="visually-hidden"> şıkkı</span>
                    </label>
                    <input
                      class="input"
                      id={`alan-${name}`}
                      name={name}
                      value={values.options[index] ?? ""}
                      maxlength={QUESTION_LIMITS.optionMax}
                      aria-invalid={error ? "true" : undefined}
                      aria-describedby={error ? `alan-${name}-hata` : undefined}
                    />
                    {error ? (
                      <p class="field__error question-form__error" id={`alan-${name}-hata`}>
                        {error}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
          <div class="field--full question-form__choices question-form__correct">
            <SelectField
              name="dogru"
              label="Doğru şık"
              optional
              value={values.correct}
              options={OPTION_LETTERS.map((letter) => ({ value: letter, label: letter }))}
              placeholder="— Belirtilmedi —"
              error={errors.dogru}
              hint="Soru yayındayken hiçbir yolla izleyicilere gitmez; soru kapanınca sonuçla birlikte gösterilir (Sayfa metinleri → Canlı soru'dan kapatılabilir)."
            />
          </div>
        </div>
      </div>
      <div class="form-actions">
        <button class="button" type="submit" name="yayinla" value="0">
          {props.question ? "Taslağı kaydet" : "Taslak olarak kaydet"}
        </button>
        {props.canPublish ? (
          <button
            class="button button--navy"
            type="submit"
            name="yayinla"
            value="1"
            data-confirm={props.anyOpen ? REPLACE_CONFIRM : undefined}
          >
            Kaydet ve yayınla
          </button>
        ) : null}
        <a class="button button--outline" href={questionReturnPath(props.streamId, props.back)}>
          Vazgeç
        </a>
      </div>
      {props.canPublish ? null : (
        <p class="field__hint">
          {props.running
            ? "Yayında soru seti sürerken başka soru yayınlanamaz; taslak olarak kaydedebilirsiniz."
            : "Yayın bittiği için soru yayınlanamaz; taslak olarak kaydedebilirsiniz."}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------
// Canlı sohbet ekranındaki kart

export function AnswerItem(props: { answer: QuestionAnswer | null }) {
  const a = props.answer;
  return (
    <li class="mod-msg mod-answer">
      <div class="mod-msg__body">
        <p class="mod-msg__meta">
          <strong class="mod-msg__nick" data-mod-nick>
            {a ? (a.n ?? "Takma adsız izleyici") : ""}
          </strong>
          <time class="mod-msg__time" data-mod-time>
            {a ? formatTime(a.at) : ""}
          </time>
        </p>
        <p class="mod-msg__text" data-mod-text>
          {a?.b ?? ""}
        </p>
      </div>
    </li>
  );
}

function DraftItem(props: {
  csrf: string;
  base: string;
  question: LiveQuestion;
  anyOpen: boolean;
  ended: boolean;
  running: boolean;
}) {
  const q = props.question;
  return (
    <li class="mod-draft" data-id={String(q.id)}>
      <p class="mod-draft__body">
        <span class="mod-draft__kind">{QUESTION_KIND_LABELS[q.kind]}</span> {q.body}
      </p>
      <div class="mod-draft__actions">
        {props.ended ? null : (
          <ActionButton
            action={`${props.base}/${q.id}/yayinla`}
            csrf={props.csrf}
            label="Yayınla"
            class="button button--navy button--small"
            version={q.updatedAt}
            back="sohbet"
            confirm={props.anyOpen ? REPLACE_CONFIRM : undefined}
            mod
            hidden={props.running}
          />
        )}
        <a class="link-button" href={`${props.base}/${q.id}?donus=sohbet`}>
          Düzenle
        </a>
      </div>
    </li>
  );
}

export function ChatQuestionCard(props: {
  csrf: string;
  streamId: number;
  question: QuestionView | null;
  answers: QuestionAnswer[];
  drafts: LiveQuestion[];
  ended: boolean;
  /** Yayında soru seti sürüyor: hazır sorular yayınlanamaz. */
  running: boolean;
  /** Soru seti bölümü (src/views/admin/question-sets.tsx → RunBlock). */
  runBlock: Child;
}) {
  const q = props.question;
  const base = questionBase(props.streamId);
  const open = q?.st === "open";
  const anyOpen = open;
  return (
    <section
      class="card mod-question"
      aria-labelledby="mod-soru-baslik"
      data-mod-question
      data-mod-question-base={base}
      data-mod-question-id={q ? String(q.id) : ""}
      data-mod-replace-confirm={REPLACE_CONFIRM}
    >
      <h2 class="card__title" id="mod-soru-baslik">
        Canlı soru
      </h2>
      <div class="mod-q" data-mod-q hidden={!q}>
        <p class="mod-q__meta">
          <span data-mod-q-status>
            <QuestionBadge status={open ? "open" : "closed"} />
          </span>
          <span class="mod-q__kind" data-mod-q-kind>
            {q ? QUESTION_KIND_LABELS[q.k] : ""}
          </span>
        </p>
        <p class="mod-q__body" data-mod-q-body>
          {q?.b ?? ""}
        </p>
        <div class="mod-q__options" data-mod-q-options>
          {q && q.k === "choice" ? <QuestionOptions options={q.o} correct={q.x ?? null} tally={q.r ?? null} /> : null}
        </div>
        <p class="mod-q__total">
          Toplam cevap: <strong data-mod-q-total>{String(q?.r?.n ?? 0)}</strong>
        </p>
        <form
          method="post"
          action={q ? `${base}/${q.id}/kapat` : base}
          class="mod-q__close"
          data-mod-form
          data-mod-q-close
          data-confirm={CLOSE_CONFIRM}
          hidden={!open}
        >
          <CsrfField token={props.csrf} />
          <input type="hidden" name="donus" value="sohbet" />
          <button class="button button--navy button--small" type="submit">
            Soruyu kapat
          </button>
        </form>
        <div class="mod-q__answers" data-mod-q-answers hidden={q?.k !== "open"}>
          <h3 class="mod-q__subtitle">Yalnız size gelen cevaplar</h3>
          <ol class="mod-list" aria-live="polite" data-mod-q-answer-list>
            {props.answers.map((answer) => (
              <AnswerItem answer={answer} />
            ))}
          </ol>
          <p class="mod-empty" data-mod-q-answers-empty hidden={props.answers.length > 0}>
            Henüz cevap yok.
          </p>
          <p class="field__hint">
            Sohbet “{CHAT_MODE_LABELS.open}” ya da “{CHAT_MODE_LABELS.approval}” iken açık uçlu cevaplar takma adla
            sohbete düşer (“Soruya cevap” etiketiyle); burada “{CHAT_MODE_LABELS.admins}” ve “{CHAT_MODE_LABELS.closed}”
            iken gelen cevaplar görünür.
          </p>
        </div>
      </div>
      <p class="mod-empty" data-mod-q-empty hidden={q !== null}>
        Yayında soru yok.
      </p>
      {props.runBlock}
      <h3 class="mod-q__subtitle">Hazır sorular</h3>
      <ul class="mod-list" data-mod-drafts>
        {props.drafts.map((question) => (
          <DraftItem
            csrf={props.csrf}
            base={base}
            question={question}
            anyOpen={anyOpen}
            ended={props.ended}
            running={props.running}
          />
        ))}
      </ul>
      <p class="mod-empty" data-mod-drafts-empty hidden={props.drafts.length > 0}>
        Hazır soru yok.
      </p>
      <p class="mod-q__new">
        <a class="button button--outline button--small" href={`${base}/yeni?donus=sohbet`}>
          Yeni soru yaz
        </a>
      </p>
      <template data-mod-template="option">
        <QuestionOptionRow index={0} text="" showText count={0} percent={0} correct={false} />
      </template>
      <template data-mod-template="answer">
        <AnswerItem answer={null} />
      </template>
    </section>
  );
}
