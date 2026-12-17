// Soru sorma, takip ve "Sorularım" sayfaları.
import type { AppConfig } from "../../config.ts";
import type { Exam } from "../../data/public.ts";
import { formatDateTime, maskEmail } from "../../lib/format.ts";
import { LIMITS } from "../../shared/limits.ts";
import { type QuestionStatus, STATUS_LABELS } from "../../shared/status.ts";
import { Icon } from "../icon.tsx";
import {
  CheckField,
  ErrorSummary,
  Honeypot,
  Markdown,
  Notice,
  PageHead,
  SelectField,
  TextAreaField,
  TextField,
  TurnstileWidget,
} from "./components.tsx";
import { QaThread, type ThreadData } from "./questions.tsx";

export interface AskFormValues {
  exam: string;
  body: string;
  book: string;
  bookPage: string;
  nickname: string;
  email: string;
  consent: boolean;
}

export const EMPTY_ASK_VALUES: AskFormValues = {
  exam: "",
  body: "",
  book: "",
  bookPage: "",
  nickname: "",
  email: "",
  consent: false,
};

export const ASK_FIELD_LABELS: Record<string, string> = {
  sinav: "Sınav",
  soru: "Sorun",
  fotograf: "Fotoğraflar",
  kitap: "Kitap",
  sayfa: "Sayfa ve soru no",
  takma_ad: "Takma ad",
  eposta: "E-posta",
  onay: "Onay",
  dogrulama: "Doğrulama",
};

export interface AskFormState {
  values: AskFormValues;
  errors: Record<string, string>;
  /** Formun üstünde gösterilen genel uyarı (günlük sınır, geçici hata vb.). */
  problem?: { title: string; message: string } | undefined;
  stamp: string;
  idempotencyKey: string;
}

function AskSteps(props: { perDay: number; studentEmails: boolean }) {
  return (
    <aside class="ask-aside">
      <div class="panel panel--ink">
        <h2>Nasıl işliyor?</h2>
        <ol class="steps">
          <li>Sorunu yaz, istersen fotoğrafını ekle. Üye olman gerekmez.</li>
          <li>Gönderince sana özel bir takip bağlantısı verilir. Bu bağlantıyı sakla.</li>
          <li>
            {props.studentEmails
              ? "Cevapladığımda bağlantıdan görebilirsin; e-posta bıraktıysan haber de veririm."
              : "Cevapladığımda bağlantıdan görebilirsin; ara ara bağlantına göz at."}
          </li>
          <li>Herkese yararlı olacak soruları adın olmadan sitede yayınlarım.</li>
        </ol>
      </div>
      <div class="panel">
        <h2>Bilmen gerekenler</h2>
        <ul class="ask-facts">
          <li>Bir günde en çok {props.perDay} soru gönderebilirsin.</li>
          <li>Fotoğrafların yalnız bende görünür; yalnız benim seçtiğim fotoğraf yayınlanır.</li>
          <li>
            Gönderdiğin sorular bu cihazda <a href="/sorularim">Sorularım</a> sayfasında listelenir.
          </li>
        </ul>
      </div>
    </aside>
  );
}

export function AskPage(props: {
  config: AppConfig;
  introMd: string;
  open: boolean;
  closedMessage: string;
  perDay: number;
  exams: Exam[];
  books: { slug: string; title: string }[];
  state: AskFormState;
}) {
  const { state } = props;
  const { values, errors } = state;
  return (
    <>
      <PageHead title="Soru sor" />
      <section class="section section--tight">
        <div class="container ask-layout">
          <div>
            {props.introMd ? <Markdown source={props.introMd} top={2} class="ask-intro" /> : null}
            {props.open ? (
              <form
                class="form"
                method="post"
                action="/soru-sor"
                enctype="multipart/form-data"
                accept-charset="utf-8"
                data-ask-form
                data-max-images={String(LIMITS.question.imagesMax)}
                data-max-edge={String(LIMITS.question.clientMaxEdge)}
              >
                {state.problem ? (
                  <Notice kind="error" title={state.problem.title} role="alert">
                    <p>{state.problem.message}</p>
                  </Notice>
                ) : null}
                <ErrorSummary errors={errors} labels={ASK_FIELD_LABELS} />
                <input type="hidden" name="damga" value={state.stamp} />
                <input type="hidden" name="islem" value={state.idempotencyKey} />
                <Honeypot />
                <div class="form-grid">
                  <SelectField
                    full
                    name="sinav"
                    label="Hangi sınava hazırlanıyorsun?"
                    optional
                    placeholder="Seç"
                    options={props.exams.map((exam) => ({ value: exam.slug, label: exam.name }))}
                    value={values.exam}
                    error={errors.sinav}
                  />
                  <TextAreaField
                    full
                    name="soru"
                    label="Sorun"
                    required
                    minLength={LIMITS.question.bodyMin}
                    maxLength={LIMITS.question.bodyMax}
                    rows={8}
                    hint="Soruyu ve nerede takıldığını yaz. Fotoğraf eklediysen hangi soruyu sorduğunu belirt."
                    value={values.body}
                    error={errors.soru}
                  />
                  <div class="field field--full">
                    <div class="upload">
                      <label class="upload__head" for="alan-fotograf">
                        <Icon name="camera" />
                        <span>
                          Fotoğraf ekle
                          <span class="field__optional">(isteğe bağlı, en çok {LIMITS.question.imagesMax})</span>
                        </span>
                      </label>
                      <p class="field__hint" id="alan-fotograf-ipucu">
                        JPEG, PNG veya WebP. Soruyu düz ve aydınlık bir yerde çekersen daha kolay okurum.
                      </p>
                      <input
                        type="file"
                        id="alan-fotograf"
                        name="fotograf"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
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
                  {props.books.length > 0 ? (
                    <SelectField
                      name="kitap"
                      label="Kitaplarımdan birinden mi?"
                      optional
                      placeholder="Hayır"
                      options={props.books.map((book) => ({ value: book.slug, label: book.title }))}
                      value={values.book}
                      error={errors.kitap}
                    />
                  ) : null}
                  <TextField
                    name="sayfa"
                    label="Sayfa ve soru no"
                    optional
                    maxLength={LIMITS.question.bookPageMax}
                    placeholder="Örneğin: s. 42, 7. soru"
                    value={values.bookPage}
                    error={errors.sayfa}
                  />
                  <TextField
                    name="takma_ad"
                    label="Takma ad"
                    optional
                    minLength={LIMITS.question.nicknameMin}
                    maxLength={LIMITS.question.nicknameMax}
                    autocomplete="nickname"
                    hint="Sorun yayınlanırsa yanında bu ad görünür. Boş bırakırsan “Bir öğrenci” yazar. Gerçek adını ve soyadını yazma."
                    value={values.nickname}
                    error={errors.takma_ad}
                  />
                  {props.config.email.students ? (
                    <TextField
                      name="eposta"
                      type="email"
                      label="E-posta"
                      optional
                      maxLength={LIMITS.emailMax}
                      autocomplete="email"
                      inputmode="email"
                      hint="Cevapladığımda haber vermem için. Adresin şifreli saklanır, yalnız bu iş için kullanılır ve haber verildikten sonra silinir."
                      value={values.email}
                      error={errors.eposta}
                    />
                  ) : null}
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
                        'ni okudum. Sorumun ve eklediğim fotoğrafların bu metinde anlatıldığı şekilde işlenmesini kabul
                        ediyorum.
                      </>
                    }
                  />
                  <TurnstileWidget config={props.config} action="soru" error={errors.dogrulama} />
                </div>
                <div class="form-actions">
                  <button class="button button--wide-mobile" type="submit" data-submit-label="Gönderiliyor…">
                    Soruyu gönder
                  </button>
                  <p class="form-note">Gönderdikten sonra soruyu değiştiremezsin; gerekirse yeni soru gönder.</p>
                </div>
              </form>
            ) : (
              <Notice kind="warning" title="Soru alımı şu an kapalı">
                <p>{props.closedMessage}</p>
              </Notice>
            )}
          </div>
          <AskSteps perDay={props.perDay} studentEmails={props.config.email.students} />
        </div>
      </section>
    </>
  );
}

export function trackingUrl(config: AppConfig, token: string): string {
  return `${config.origin}/soru-takip#${token}`;
}

export function AskDonePage(props: {
  config: AppConfig;
  afterSubmitMd: string;
  token: string;
  excerpt: string;
  createdAt: string;
  email: string;
  repeated: boolean;
}) {
  const url = trackingUrl(props.config, props.token);
  return (
    <>
      <PageHead title="Sorun bana ulaştı" narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          {props.repeated ? (
            <Notice kind="warning" title="Bu soru zaten gönderilmiş">
              <p>Aynı formu ikinci kez gönderdin; sorun yalnız bir kez kaydedildi.</p>
            </Notice>
          ) : null}
          {props.afterSubmitMd ? <Markdown source={props.afterSubmitMd} top={2} /> : null}
          <div
            class="token-box"
            data-save-question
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
              Bu bağlantıyı bir yere kaydet: cevabı yalnız bu bağlantıyla görebilirsin. Bağlantı bu cihazda{" "}
              <a href="/sorularim">Sorularım</a> sayfasına da kaydedildi.
            </p>
          </div>
          {props.email ? (
            <Notice kind="success">
              <p>Cevapladığımda {maskEmail(props.email)} adresine haber vereceğim.</p>
            </Notice>
          ) : null}
          <div class="button-row done-actions">
            <a class="button button--outline" href="/soru-sor">
              Yeni soru sor
            </a>
            <a class="button button--outline" href="/sorular">
              Cevaplanan sorular
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

export function TrackFormPage(props: { error?: string | undefined; value?: string }) {
  return (
    <>
      <PageHead
        title="Soru takibi"
        lead="Soru gönderince verilen takip bağlantısını ya da bağlantının sonundaki kodu yapıştır."
        narrow
      />
      <section class="section section--tight">
        <div class="container container--narrow">
          <form class="form" method="post" action="/soru-takip" data-track-form>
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
                Sorumu göster
              </button>
              <a href="/sorularim">Bu cihazdan sorduğum sorular</a>
            </div>
          </form>
        </div>
      </section>
    </>
  );
}

const STATUS_HELP: Record<QuestionStatus, string> = {
  pending: "Sorunu aldım. Cevapladığımda bu sayfada göreceksin.",
  published: "Sorunu cevapladım ve herkese yararlı olacağı için sitede de yayınladım.",
  private: "Sorunu cevapladım. Cevap yalnız bu bağlantıyla görülebilir.",
  rejected: "Bu soruyu cevaplayamadım.",
  spam: "Bu soru yayın kurallarına uymadığı için kaldırıldı.",
};

export function TrackResultPage(props: {
  config: AppConfig;
  teacherName: string;
  token: string;
  status: QuestionStatus;
  createdAt: string;
  rejectionReason: string;
  publicPath: string | null;
  thread: ThreadData;
}) {
  const { status } = props;
  return (
    <>
      <PageHead title="Sorunun durumu" narrow>
        <p class="track-status">
          <span class={`status status--${status}`}>{STATUS_LABELS[status]}</span>
          <span class="track-status__date">Gönderildi: {formatDateTime(props.createdAt)}</span>
        </p>
      </PageHead>
      <section class="section section--tight">
        <div class="container container--narrow">
          <div data-remember-question data-token={props.token} data-status={status} hidden />
          <Notice
            kind={status === "rejected" || status === "spam" ? "warning" : status === "pending" ? undefined : "success"}
          >
            <p>{STATUS_HELP[status]}</p>
            {status === "rejected" && props.rejectionReason ? (
              <p>
                <strong>Neden:</strong> {props.rejectionReason}
              </p>
            ) : null}
            {props.publicPath ? (
              <p>
                <a href={props.publicPath}>Sitedeki sayfasını aç</a>
              </p>
            ) : null}
          </Notice>
          {status === "spam" ? null : (
            <div class="track-thread">
              <QaThread config={props.config} teacherName={props.teacherName} thread={props.thread} />
            </div>
          )}
          <details class="track-delete">
            <summary>Sorumu silmek istiyorum</summary>
            <form class="form" method="post" action="/soru-takip/sil">
              <input type="hidden" name="takip" value={props.token} />
              <p>
                Sorun, fotoğrafların ve cevabı kalıcı olarak silinir
                {status === "published" ? "; sitedeki sayfası da kaldırılır" : ""}. Bu işlem geri alınamaz.
              </p>
              <CheckField name="silme_onayi" required label="Evet, sorumun kalıcı olarak silinmesini istiyorum." />
              <div class="form-actions">
                <button class="button button--ink" type="submit">
                  Sorumu sil
                </button>
              </div>
            </form>
          </details>
        </div>
      </section>
    </>
  );
}

export function TrackDeletedPage(props: { token: string }) {
  return (
    <>
      <PageHead title="Sorun silindi" narrow />
      <section class="section section--tight">
        <div class="container container--narrow">
          <div data-forget-question data-token={props.token} hidden />
          <Notice kind="success">
            <p>Sorun, fotoğrafların ve cevabı kalıcı olarak silindi.</p>
          </Notice>
          <div class="button-row done-actions">
            <a class="button" href="/soru-sor">
              Yeni soru sor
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

export function MyQuestionsPage() {
  return (
    <>
      <PageHead
        title="Sorularım"
        lead="Bu cihazdan gönderdiğin sorular ve yorumlar. Liste yalnız bu tarayıcıda saklanır; başka bir cihazdan göremezsin."
        narrow
      />
      <section class="section section--tight">
        <div class="container container--narrow">
          <noscript>
            <Notice kind="warning">
              <p>
                Bu sayfa JavaScript ile çalışır. Takip bağlantın varsa <a href="/soru-takip">soru takibi</a> ya da{" "}
                <a href="/yorum-takip">yorum takibi</a> sayfasını kullanabilirsin.
              </p>
            </Notice>
          </noscript>
          <ul class="my-questions" data-my-questions hidden />
          <div class="empty" data-my-questions-empty hidden>
            <p>Bu cihazda kayıtlı soru yok.</p>
            <p>
              <a class="button" href="/soru-sor">
                Soru sor
              </a>
            </p>
          </div>
          <div class="my-comments" data-my-comments-section hidden>
            <h2 class="my-comments__title">Yorumlarım</h2>
            <ul class="my-questions" data-my-comments hidden />
          </div>
          <p class="form-note my-questions-note">
            Takip bağlantın başka bir yerde kayıtlıysa <a href="/soru-takip">soru takibi</a> ya da{" "}
            <a href="/yorum-takip">yorum takibi</a> sayfasından açabilirsin.
          </p>
        </div>
      </section>
    </>
  );
}
