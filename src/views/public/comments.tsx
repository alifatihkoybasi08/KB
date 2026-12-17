// Soru-Cevap: cevaplara yorumlar. Soru sayfasındaki yorumlar bölümü, yorum formu, gönderildi sayfası ve yorum takibi.
// Kurallar src/services/comments.ts'te.
import type { AppConfig } from "../../config.ts";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { HeadingTop } from "../../lib/markdown.ts";
import type { CommentView, TrackedComment } from "../../services/comments.ts";
import { LIMITS } from "../../shared/limits.ts";
import { COMMENT_STATUS_LABELS, type CommentStatus } from "../../shared/status.ts";
import { excerpt } from "../../shared/text.ts";
import { Icon } from "../icon.tsx";
import {
  CheckField,
  ErrorSummary,
  Honeypot,
  initial,
  Markdown,
  Notice,
  PageHead,
  PlainText,
  TextAreaField,
  TextField,
  TurnstileWidget,
  teacherInitials,
} from "./components.tsx";

/** Soru sayfasında videonun ve ses kaydının başlıkları (Sayfa metinleri → Soru-Cevap). */
export interface MediaLabels {
  video: string;
  audio: string;
}

/** Yorum formunun adresi; cevapta cevap yazılan yorum sorgu parametresidir. */
export function commentFormPath(questionId: number, parentId?: number): string {
  return parentId === undefined ? `/sorular/${questionId}/yorum` : `/sorular/${questionId}/yorum?cevap=${parentId}`;
}

/** Hocanın bir yoruma cevabı: yazı ve (varsa) video ya da ses kaydı. */
function TeacherReply(props: {
  reply: NonNullable<CommentView["reply"]>;
  teacherName: string;
  labels: MediaLabels;
  headingTop: HeadingTop;
}) {
  const { reply } = props;
  return (
    <div class="comment-reply">
      <div class="comment__who">
        <span class="avatar avatar--small" aria-hidden="true">
          {teacherInitials(props.teacherName)}
        </span>
        <div>
          <strong>{props.teacherName}</strong>
          {reply.date ? <span>{formatDate(reply.date)}</span> : null}
        </div>
      </div>
      {reply.markdown ? <Markdown source={reply.markdown} top={props.headingTop} class="comment__text" /> : null}
      {reply.upload ? (
        <div class="qa-video comment-reply__media">
          <p class="qa-video__label">{props.labels.video}</p>
          {/* biome-ignore lint/a11y/useMediaCaption: Hocanın yüklediği videoların altyazı dosyası yok; cevabın metni sayfada. */}
          <video
            class="qa-video__file"
            src={reply.upload.src}
            poster={reply.upload.poster ?? undefined}
            width={reply.upload.width}
            height={reply.upload.height}
            preload={reply.upload.poster ? "none" : "metadata"}
            controls
            playsinline
            aria-label={props.labels.video}
          />
        </div>
      ) : null}
      {reply.audio ? (
        <div class="qa-video qa-audio comment-reply__media">
          <p class="qa-video__label">{props.labels.audio}</p>
          {/* biome-ignore lint/a11y/useMediaCaption: Hocanın ses kayıtlarının yazıya dökümü yok; cevabın metni sayfada. */}
          <audio
            class="qa-audio__file"
            src={reply.audio.src}
            preload="metadata"
            controls
            aria-label={props.labels.audio}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Bir yorum: yazanın adı ve günü, metni, fotoğrafı, hocanın cevabı ve altında (soruya yazılmış yorumsa) cevapları.
 * Soru sayfası ve takip sayfası ortak.
 */
export function CommentItem(props: {
  comment: CommentView;
  teacherName: string;
  labels: MediaLabels;
  /** "Cevap yaz" bağlantısı: yalnız soruya yazılmış yorumlarda ve yorum alımı açıkken. */
  reply?: { href: string; label: string } | null;
  /** Takip sayfasında kişinin kendi yorumu. */
  own?: boolean;
  /**
   * Hocanın cevabındaki başlıkların düzeyi (src/lib/markdown.ts): soru sayfasında yorumlar bir bölüm başlığının (h2)
   * altındadır (3), takip sayfasında doğrudan sayfa başlığının altında (2).
   */
  headingTop: HeadingTop;
}) {
  const { comment } = props;
  return (
    <li class={props.own ? "comment comment--own" : "comment"} id={`yorum-${comment.id}`}>
      <article class="comment__body">
        <div class="comment__who">
          <span class="avatar avatar--student avatar--small" aria-hidden="true">
            {initial(comment.name)}
          </span>
          <div>
            <strong>{comment.name}</strong>
            <span>{formatDate(comment.date)}</span>
          </div>
        </div>
        <PlainText text={comment.text} class="comment__text" />
        {comment.image ? (
          <a class="comment__image" href={comment.image.src} target="_blank" rel="noopener">
            <img
              src={comment.image.src}
              alt="Yorumdaki fotoğraf"
              width={comment.image.width}
              height={comment.image.height}
              loading="lazy"
              decoding="async"
            />
            <span class="visually-hidden"> (büyük hali yeni sekmede açılır)</span>
          </a>
        ) : null}
        {comment.reply ? (
          <TeacherReply
            reply={comment.reply}
            teacherName={props.teacherName}
            labels={props.labels}
            headingTop={props.headingTop}
          />
        ) : null}
        {props.reply ? (
          <p class="comment__actions">
            <a href={props.reply.href} rel="nofollow">
              {props.reply.label}
              <span class="visually-hidden"> ({comment.name} adlı kişinin yorumuna)</span>
            </a>
          </p>
        ) : null}
      </article>
      {comment.replies.length > 0 ? (
        <ol class="comment__replies">
          {comment.replies.map((reply) => (
            <CommentItem
              comment={reply}
              teacherName={props.teacherName}
              labels={props.labels}
              headingTop={props.headingTop}
            />
          ))}
        </ol>
      ) : null}
    </li>
  );
}

export interface CommentsData {
  questionId: number;
  threads: CommentView[];
  /** Yorumlar ve cevaplar birlikte. */
  count: number;
  open: boolean;
  closedMessage: string;
  texts: { title: string; intro: string; empty: string; commentButton: string; replyButton: string };
  labels: MediaLabels;
}

/** Soru sayfasındaki yorumlar bölümü (cevabın altında). */
export function CommentsSection(props: { teacherName: string; data: CommentsData }) {
  const { data } = props;
  return (
    <section class="comments" id="yorumlar" aria-labelledby="yorumlar-baslik">
      <div class="comments__head">
        <h2 id="yorumlar-baslik">
          {data.texts.title}
          {data.count > 0 ? <span class="comments__count"> ({data.count})</span> : null}
        </h2>
        {data.open ? (
          <a class="button button--small" href={commentFormPath(data.questionId)} rel="nofollow">
            {data.texts.commentButton}
          </a>
        ) : null}
      </div>
      {data.open ? (
        data.texts.intro ? (
          <p class="comments__intro">{data.texts.intro}</p>
        ) : null
      ) : (
        <Notice kind="warning">
          <p>{data.closedMessage}</p>
        </Notice>
      )}
      {data.threads.length > 0 ? (
        <ol class="comments__list">
          {data.threads.map((thread) => (
            <CommentItem
              comment={thread}
              teacherName={props.teacherName}
              labels={data.labels}
              reply={
                data.open ? { href: commentFormPath(data.questionId, thread.id), label: data.texts.replyButton } : null
              }
              headingTop={3}
            />
          ))}
        </ol>
      ) : data.open ? (
        <p class="comments__empty">{data.texts.empty}</p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Yorum formu

export interface CommentFormValues {
  body: string;
  nickname: string;
  consent: boolean;
}

export const EMPTY_COMMENT_VALUES: CommentFormValues = { body: "", nickname: "", consent: false };

export const COMMENT_FIELD_LABELS: Record<string, string> = {
  yorum: "Yorumun",
  fotograf: "Fotoğraf",
  takma_ad: "Takma ad",
  onay: "Onay",
  dogrulama: "Doğrulama",
};

export interface CommentFormState {
  values: CommentFormValues;
  errors: Record<string, string>;
  /** Formun üstünde gösterilen genel uyarı (günlük sınır, geçici hata vb.). */
  problem?: { title: string; message: string } | undefined;
  stamp: string;
  idempotencyKey: string;
}

/** Cevap yazılan yorum: formun üstünde gösterilir. */
export interface ParentComment {
  id: number;
  name: string;
  text: string;
}

/** Formun üstünde: yorumun yazıldığı soru ve (cevapsa) cevap yazılan yorum. */
function CommentTarget(props: { question: { path: string; text: string }; parent: ParentComment | null }) {
  if (props.parent) {
    return (
      <div class="comment-target">
        <p class="comment-target__label">Cevap yazdığın yorum</p>
        <blockquote class="comment-target__quote">
          <p>
            <strong>{props.parent.name}:</strong> {excerpt(props.parent.text, 300)}
          </p>
        </blockquote>
        <p class="comment-target__question">
          Soru: <a href={props.question.path}>{excerpt(props.question.text, 160)}</a>
        </p>
      </div>
    );
  }
  return (
    <div class="comment-target">
      <p class="comment-target__label">Yorum yazdığın soru</p>
      <p class="comment-target__question">
        <a href={props.question.path}>{excerpt(props.question.text, 200)}</a>
      </p>
    </div>
  );
}

export function CommentFormPage(props: {
  config: AppConfig;
  title: string;
  question: { id: number; path: string; text: string };
  parent: ParentComment | null;
  formMd: string;
  open: boolean;
  closedMessage: string;
  perDay: number;
  state: CommentFormState;
}) {
  const { state, parent } = props;
  const { values, errors } = state;
  const labels = parent ? { ...COMMENT_FIELD_LABELS, yorum: "Cevabın" } : COMMENT_FIELD_LABELS;
  return (
    <>
      <PageHead title={props.title} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <CommentTarget question={props.question} parent={parent} />
          {props.formMd ? <Markdown source={props.formMd} top={2} class="ask-intro" /> : null}
          {props.open ? (
            <form
              class="form"
              method="post"
              action={commentFormPath(props.question.id)}
              enctype="multipart/form-data"
              accept-charset="utf-8"
              data-ask-form
              data-max-images={String(LIMITS.comment.imagesMax)}
              data-max-edge={String(LIMITS.question.clientMaxEdge)}
            >
              {state.problem ? (
                <Notice kind="error" title={state.problem.title} role="alert">
                  <p>{state.problem.message}</p>
                </Notice>
              ) : null}
              <ErrorSummary errors={errors} labels={labels} />
              <input type="hidden" name="damga" value={state.stamp} />
              <input type="hidden" name="islem" value={state.idempotencyKey} />
              {parent ? <input type="hidden" name="cevap" value={String(parent.id)} /> : null}
              <Honeypot />
              <div class="form-grid">
                <TextAreaField
                  full
                  name="yorum"
                  label={parent ? "Cevabın" : "Yorumun"}
                  required
                  minLength={LIMITS.comment.bodyMin}
                  maxLength={LIMITS.comment.bodyMax}
                  rows={6}
                  value={values.body}
                  error={errors.yorum}
                />
                <div class="field field--full">
                  <div class="upload">
                    <label class="upload__head" for="alan-fotograf">
                      <Icon name="camera" />
                      <span>
                        Fotoğraf ekle
                        <span class="field__optional">(isteğe bağlı, en çok {LIMITS.comment.imagesMax})</span>
                      </span>
                    </label>
                    <p class="field__hint" id="alan-fotograf-ipucu">
                      JPEG, PNG veya WebP. {parent ? "Cevabın" : "Yorumun"} onaylanırsa fotoğraf da onunla birlikte
                      görünebilir; kendini ya da başkalarını tanıtan bir fotoğraf ekleme.
                    </p>
                    <input
                      type="file"
                      id="alan-fotograf"
                      name="fotograf"
                      accept="image/jpeg,image/png,image/webp"
                      aria-invalid={errors.fotograf ? "true" : undefined}
                      aria-describedby={
                        errors.fotograf ? "alan-fotograf-hata alan-fotograf-ipucu" : "alan-fotograf-ipucu"
                      }
                    />
                    <ul class="previews" data-previews hidden />
                    {errors.fotograf ? (
                      <p class="field__error" id="alan-fotograf-hata">
                        {errors.fotograf}
                      </p>
                    ) : null}
                  </div>
                </div>
                <TextField
                  full
                  name="takma_ad"
                  label="Takma ad"
                  optional
                  minLength={LIMITS.comment.nicknameMin}
                  maxLength={LIMITS.comment.nicknameMax}
                  autocomplete="nickname"
                  hint={`${parent ? "Cevabın" : "Yorumun"} yayınlanırsa yanında bu ad görünür. Boş bırakırsan “Bir öğrenci” yazar. Gerçek adını ve soyadını yazma.`}
                  value={values.nickname}
                  error={errors.takma_ad}
                />
                <CheckField
                  name="onay"
                  required
                  checked={values.consent}
                  error={errors.onay}
                  label={
                    <>
                      <a href="/kvkk" target="_blank" rel="noopener">
                        KVKK Aydınlatma Metni
                      </a>
                      'ni okudum. {parent ? "Cevabımın" : "Yorumumun"} ve eklediğim fotoğrafın bu metinde anlatıldığı
                      şekilde işlenmesini, onaylanırsa takma adımla sitede yayınlanmasını kabul ediyorum.
                    </>
                  }
                />
                <TurnstileWidget config={props.config} action="yorum" error={errors.dogrulama} />
              </div>
              <div class="form-actions">
                <button class="button button--wide-mobile" type="submit" data-submit-label="Gönderiliyor…">
                  {parent ? "Cevabı gönder" : "Yorumu gönder"}
                </button>
                <p class="form-note">
                  Gönderdikten sonra değiştiremezsin. Bir günde en çok {props.perDay} yorum ya da cevap yazabilirsin.
                </p>
              </div>
            </form>
          ) : (
            <Notice kind="warning" title="Yorum alımı şu an kapalı">
              <p>{props.closedMessage}</p>
            </Notice>
          )}
        </div>
      </section>
    </>
  );
}

/** Soru ya da cevap yazılan yorum artık yayında değil (form açılırken ya da gönderilirken). */
export function CommentGonePage(props: { questionPath: string | null }) {
  return (
    <>
      <PageHead title="Bu soruya yorum yazılamıyor" narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <Notice kind="warning">
            <p>Yorum yazmak istediğin soru ya da cevap yazmak istediğin yorum artık sitede yayında değil.</p>
          </Notice>
          <div class="button-row done-actions">
            {props.questionPath ? (
              <a class="button" href={props.questionPath}>
                Soruya dön
              </a>
            ) : null}
            <a class={props.questionPath ? "button button--outline" : "button"} href="/sorular">
              Cevaplanan sorular
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Gönderildi, takip ve silme

export function commentTrackingUrl(config: AppConfig, token: string): string {
  return `${config.origin}/yorum-takip#${token}`;
}

export function CommentDonePage(props: {
  config: AppConfig;
  afterSubmitMd: string;
  token: string;
  excerpt: string;
  createdAt: string;
  isReply: boolean;
  /** Soru hâlâ yayındaysa sayfası ("Soruya dön"). */
  questionPath: string | null;
  repeated: boolean;
}) {
  const url = commentTrackingUrl(props.config, props.token);
  const noun = props.isReply ? "Cevabın" : "Yorumun";
  return (
    <>
      <PageHead title={`${noun} bana ulaştı`} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          {props.repeated ? (
            <Notice kind="warning" title={props.isReply ? "Bu cevap zaten gönderilmiş" : "Bu yorum zaten gönderilmiş"}>
              <p>Aynı formu ikinci kez gönderdin; {noun.toLocaleLowerCase("tr")} yalnız bir kez kaydedildi.</p>
            </Notice>
          ) : null}
          {props.afterSubmitMd ? <Markdown source={props.afterSubmitMd} top={2} /> : null}
          <div
            class="token-box"
            data-save-comment
            data-token={props.token}
            data-excerpt={props.excerpt}
            data-created={props.createdAt}
          >
            <strong>Takip bağlantın</strong>
            <code class="token-box__url" id="takip-baglantisi">
              {url}
            </code>
            <div class="button-row">
              <button class="button button--ink button--small" type="button" data-copy="takip-baglantisi" hidden>
                <Icon name="copy" /> Bağlantıyı kopyala
              </button>
              <a class="button button--small" href={url}>
                Takip sayfasını aç
              </a>
            </div>
            <p class="form-note">
              Bu bağlantıyı bir yere kaydet:{" "}
              {props.isReply ? "cevabının durumunu ve ona yazdığım cevabı" : "yorumunun durumunu ve gelen cevapları"} bu
              bağlantıyla görebilir, istersen {props.isReply ? "cevabını" : "yorumunu"} silebilirsin. Bağlantı bu
              cihazda <a href="/sorularim">Sorularım</a> sayfasına da kaydedildi.
            </p>
          </div>
          <div class="button-row done-actions">
            {props.questionPath ? (
              <a class="button button--outline" href={props.questionPath}>
                Soruya dön
              </a>
            ) : null}
            <a class="button button--outline" href="/sorular">
              Cevaplanan sorular
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

export function CommentTrackFormPage(props: { error?: string | undefined; value?: string }) {
  return (
    <>
      <PageHead
        title="Yorum takibi"
        lead="Yorum ya da cevap gönderince verilen takip bağlantısını ya da bağlantının sonundaki kodu yapıştır."
        narrow
      />
      <section class="section section--tight">
        <div class="container container--narrow">
          <form class="form" method="post" action="/yorum-takip" data-track-form>
            <TextField
              name="takip"
              label="Takip bağlantısı veya kodu"
              required
              maxLength={300}
              autocomplete="off"
              value={props.value}
              error={props.error}
            />
            <div class="form-actions">
              <button class="button" type="submit" data-submit-label="Açılıyor…">
                Yorumumu göster
              </button>
              <a href="/sorularim">Bu cihazdan yazdığım yorumlar</a>
            </div>
          </form>
        </div>
      </section>
    </>
  );
}

const STATUS_HELP: Record<CommentStatus, { comment: string; reply: string }> = {
  pending: {
    comment: "Yorumunu aldım. Onayladığımda soru sayfasında görünecek.",
    reply: "Cevabını aldım. Onayladığımda soru sayfasında, cevap yazdığın yorumun altında görünecek.",
  },
  published: {
    comment: "Yorumunu onayladım; soru sayfasında yayında.",
    reply: "Cevabını onayladım; soru sayfasında yayında.",
  },
  rejected: {
    comment: "Yorumunu sitede yayınlamadım.",
    reply: "Cevabını sitede yayınlamadım.",
  },
};

export function CommentTrackResultPage(props: {
  teacherName: string;
  labels: MediaLabels;
  token: string;
  tracked: TrackedComment;
}) {
  const { tracked } = props;
  const { status, isReply } = tracked;
  const help = STATUS_HELP[status][isReply ? "reply" : "comment"];
  // Yayında olduğu hâlde sitede görünmüyorsa nedeni.
  const hidden =
    status !== "published" || tracked.publicPath
      ? null
      : tracked.question === null
        ? `Yorum yazdığın soru şu an sitede yayında değil; ${isReply ? "cevabın" : "yorumun"} da görünmüyor.`
        : "Cevap yazdığın yorum şu an sitede yayında değil; cevabın da görünmüyor.";
  return (
    <>
      <PageHead title={isReply ? "Cevabının durumu" : "Yorumunun durumu"} narrow>
        <p class="track-status">
          <span class={`status status--${status}`}>{COMMENT_STATUS_LABELS[status]}</span>
          <span class="track-status__date">Gönderildi: {formatDateTime(tracked.createdAt)}</span>
        </p>
      </PageHead>
      <section class="section section--tight">
        <div class="container container--narrow">
          <div data-remember-comment data-token={props.token} data-status={status} hidden />
          <Notice kind={status === "rejected" ? "warning" : status === "pending" ? undefined : "success"}>
            <p>{help}</p>
            {hidden ? <p>{hidden}</p> : null}
            {tracked.publicPath ? (
              <p>
                <a href={tracked.publicPath}>Sitedeki yerini aç</a>
              </p>
            ) : null}
          </Notice>
          {tracked.question ? (
            <div class="comment-target">
              <p class="comment-target__label">Yorum yazdığın soru</p>
              <p class="comment-target__question">
                <a href={tracked.question.path}>{tracked.question.text}</a>
              </p>
            </div>
          ) : null}
          {tracked.parent ? (
            <div class="track-thread">
              <p class="comment-target__label">Cevap yazdığın yorum</p>
              <ol class="comments__list">
                <CommentItem
                  comment={tracked.parent}
                  teacherName={props.teacherName}
                  labels={props.labels}
                  headingTop={2}
                />
              </ol>
            </div>
          ) : null}
          <div class="track-thread">
            <p class="comment-target__label">{isReply ? "Cevabın" : "Yorumun"}</p>
            <ol class="comments__list">
              <CommentItem
                comment={tracked.comment}
                teacherName={props.teacherName}
                labels={props.labels}
                own
                headingTop={2}
              />
            </ol>
          </div>
          <details class="track-delete">
            <summary>{isReply ? "Cevabımı silmek istiyorum" : "Yorumumu silmek istiyorum"}</summary>
            <form class="form" method="post" action="/yorum-takip/sil">
              <input type="hidden" name="takip" value={props.token} />
              <p>
                {isReply
                  ? "Cevabın, fotoğrafın ve ona yazdığım cevap kalıcı olarak silinir"
                  : "Yorumun, fotoğrafın, ona yazdığım cevap ve yorumuna yazılan bütün cevaplar kalıcı olarak silinir"}
                {status === "published" ? "; sitedeki yeri de kaldırılır" : ""}. Bu işlem geri alınamaz.
              </p>
              <CheckField
                name="silme_onayi"
                required
                label={`Evet, ${isReply ? "cevabımın" : "yorumumun"} kalıcı olarak silinmesini istiyorum.`}
              />
              <div class="form-actions">
                <button class="button button--ink" type="submit">
                  {isReply ? "Cevabımı sil" : "Yorumumu sil"}
                </button>
              </div>
            </form>
          </details>
        </div>
      </section>
    </>
  );
}

export function CommentDeletedPage(props: { token: string; isReply: boolean }) {
  return (
    <>
      <PageHead title={props.isReply ? "Cevabın silindi" : "Yorumun silindi"} narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <div data-forget-comment data-token={props.token} hidden />
          <Notice kind="success">
            <p>
              {props.isReply
                ? "Cevabın, fotoğrafın ve ona yazdığım cevap kalıcı olarak silindi."
                : "Yorumun, fotoğrafın, ona yazdığım cevap ve yorumuna yazılan cevaplar kalıcı olarak silindi."}
            </p>
          </Notice>
          <div class="button-row done-actions">
            <a class="button" href="/sorular">
              Soru-Cevap
            </a>
            <a class="button button--outline" href="/">
              Ana sayfa
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
