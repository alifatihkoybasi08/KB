// Yönetim: soru listesi ve cevaplama ekranı.

import { ASSETS } from "../../generated/assets.ts";
import { formatClock, formatDateTime, formatNumber, formatShortDateTime } from "../../lib/format.ts";
import type { AdminImageRow, AdminQuestionRow } from "../../services/answers.ts";
import { LIMITS } from "../../shared/limits.ts";
import { type QuestionStatus, STATUS_ADMIN_LABELS } from "../../shared/status.ts";
import { excerpt } from "../../shared/text.ts";
import { SelectField, TextAreaField, TextField } from "../public/components.tsx";
import { AdminPagination, CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";
import { type AdminAudio, type AdminVideo, MediaDeleteForm, MediaField } from "./videos.tsx";

export interface AdminQuestionListItem {
  id: number;
  status: QuestionStatus;
  body: string;
  exam_name: string | null;
  image_count: number;
  wants_email: number;
  created_at: string;
  answered_at: string | null;
}

export const QUESTION_TABS: { key: QuestionStatus | "hepsi"; label: string }[] = [
  { key: "pending", label: "Bekleyen" },
  { key: "published", label: "Yayında" },
  { key: "private", label: "Özel cevap" },
  { key: "rejected", label: "Reddedilen" },
  { key: "spam", label: "İstenmeyen" },
  { key: "hepsi", label: "Hepsi" },
];

export function QuestionListView(props: {
  tab: QuestionStatus | "hepsi";
  counts: Record<string, number>;
  items: AdminQuestionListItem[];
  page: number;
  totalPages: number;
  search: string;
}) {
  const href = (tab: string, page = 1) => {
    const params = new URLSearchParams({ durum: tab });
    if (props.search) params.set("ara", props.search);
    if (page > 1) params.set("sayfa", String(page));
    return `/yonetim/sorular?${params.toString()}`;
  };
  return (
    <>
      <ul class="tabs">
        {QUESTION_TABS.map((tab) => (
          <li>
            <a href={href(tab.key)} aria-current={tab.key === props.tab ? "page" : undefined}>
              {tab.label}
              {props.counts[tab.key] !== undefined ? <span class="badge">{props.counts[tab.key]}</span> : null}
            </a>
          </li>
        ))}
      </ul>
      <form class="admin-search" method="get" action="/yonetim/sorular">
        <input type="hidden" name="durum" value={props.tab} />
        <label class="visually-hidden" for="soru-ara">
          Sorularda ara
        </label>
        <input
          class="input"
          id="soru-ara"
          type="search"
          name="ara"
          value={props.search}
          placeholder="Soru metninde ara"
          maxlength={100}
        />
        <button class="button button--navy button--small" type="submit">
          Ara
        </button>
      </form>
      {props.items.length === 0 ? (
        <EmptyRow>
          <p>
            {props.search
              ? "Bu bölümde aramaya uyan soru yok."
              : props.tab === "pending"
                ? "Bekleyen soru yok. Elinize sağlık!"
                : "Bu bölümde soru yok."}
          </p>
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Soru</th>
                <th scope="col">Sınav</th>
                <th scope="col">Fotoğraf</th>
                <th scope="col">Bildirim</th>
                <th scope="col">Gönderilme</th>
                <th scope="col">Durum</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr>
                  <td class="table__primary">
                    <a href={`/yonetim/sorular/${item.id}`}>
                      #{item.id} · {excerpt(item.body, 110)}
                    </a>
                  </td>
                  <td data-label="Sınav">{item.exam_name ?? "—"}</td>
                  <td data-label="Fotoğraf">{item.image_count > 0 ? item.image_count : "—"}</td>
                  <td class="table__muted" data-label="Bildirim">
                    {item.wants_email ? "E-posta istiyor" : "—"}
                  </td>
                  <td class="table__muted" data-label="Gönderilme">
                    {formatShortDateTime(item.created_at)}
                  </td>
                  <td data-label="Durum">
                    <StatusBadge status={item.status} label={STATUS_ADMIN_LABELS[item.status]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AdminPagination page={props.page} totalPages={props.totalPages} href={(page) => href(props.tab, page)} />
    </>
  );
}

export interface Option {
  value: string;
  label: string;
}

export function QuestionEditView(props: {
  csrf: string;
  question: AdminQuestionRow;
  images: (AdminImageRow & { src: string })[];
  /** Panelden yüklenen cevap videosu ya da ses kaydı (src/views/admin/videos.tsx); en çok biri olur. */
  video: AdminVideo | null;
  audio: AdminAudio | null;
  exams: Option[];
  topics: Option[];
  books: Option[];
  videos: Option[];
  errors: Record<string, string>;
  /** Hatalı gönderimde formun yeniden doldurulması için. */
  draft?: Partial<{
    publicBody: string;
    nickname: string;
    showNickname: boolean;
    examId: string;
    topicId: string;
    bookId: string;
    bookPage: string;
    answerMd: string;
    videoId: string;
    videoStart: string;
    rejectionReason: string;
    /** Formun açıldığı sürüm (updated_at); yeniden çizimde korunur. */
    version: string;
    publicImageIds: number[];
  }>;
  publicPath: string | null;
  bookTitle: string | null;
  wantsEmail: boolean;
  /** Cevaba yazılan yorumlar (yorumlara cevaplar dahil). */
  comments: { total: number; pending: number };
  /** Öğrenciye e-posta gönderimi açık mı (STUDENT_EMAIL). */
  studentEmails: boolean;
}) {
  const { question, errors, draft = {} } = props;
  const studentImages = props.images.filter((image) => image.kind === "question");
  const answerImages = props.images.filter((image) => image.kind === "answer");
  const publicIds = new Set(
    draft.publicImageIds ?? studentImages.filter((image) => image.is_public).map((image) => image.id),
  );
  const value = <T,>(draftValue: T | undefined, fallback: T): T => (draftValue === undefined ? fallback : draftValue);
  const closed = question.status === "spam";

  return (
    <div class="answer-layout">
      <section class="card question-original" aria-labelledby="ozgun-soru">
        <h2 class="card__title" id="ozgun-soru">
          Öğrencinin sorusu
        </h2>
        <div class="question-original__text">{question.body}</div>
        <dl class="meta-list">
          <dt>Durum</dt>
          <dd>
            <StatusBadge status={question.status} label={STATUS_ADMIN_LABELS[question.status]} />
          </dd>
          <dt>Gönderilme</dt>
          <dd>{formatDateTime(question.created_at)}</dd>
          {question.answered_at ? (
            <>
              <dt>Cevaplanma</dt>
              <dd>
                {formatDateTime(question.answered_at)}
                {question.answered_by ? ` (${question.answered_by})` : ""}
              </dd>
            </>
          ) : null}
          <dt>Takma ad</dt>
          <dd>{question.nickname || "—"}</dd>
          <dt>Kitap</dt>
          <dd>
            {props.bookTitle ?? "—"}
            {question.book_page ? `, ${question.book_page}` : ""}
          </dd>
          <dt>E-posta</dt>
          <dd>
            {props.wantsEmail
              ? props.studentEmails
                ? "Cevaplandığında haber bekliyor"
                : "Haber istedi; öğrenci e-postaları kapalı olduğu için gönderilmeyecek"
              : question.answered_at
                ? "—"
                : "İstemedi"}
          </dd>
          {props.publicPath ? (
            <>
              <dt>Sitede</dt>
              <dd>
                <a href={props.publicPath} target="_blank" rel="noopener">
                  Sayfayı aç
                </a>
              </dd>
            </>
          ) : null}
          {question.status === "published" || question.like_count + question.dislike_count > 0 ? (
            <>
              <dt>Ziyaretçi oyları</dt>
              <dd>
                {formatNumber(question.like_count)} beğendi · {formatNumber(question.dislike_count)} beğenmedi
              </dd>
            </>
          ) : null}
          {props.comments.total > 0 ? (
            <>
              <dt>Yorumlar</dt>
              <dd>
                <a href={`/yonetim/yorumlar?durum=hepsi&soru=${question.id}`}>
                  {formatNumber(props.comments.total)} yorum
                  {props.comments.pending > 0 ? `, ${formatNumber(props.comments.pending)} onay bekliyor` : ""}
                </a>
              </dd>
            </>
          ) : null}
        </dl>
        {studentImages.length > 0 ? (
          <div class="photo-grid">
            {studentImages.map((image, index) => (
              <div class="photo">
                <a href={image.src} target="_blank" rel="noopener">
                  <img
                    src={image.src}
                    alt={`Öğrencinin fotoğrafı ${index + 1}`}
                    width={image.width}
                    height={image.height}
                  />
                </a>
                <label class="check">
                  <input
                    type="checkbox"
                    name="acik_fotograf"
                    value={String(image.id)}
                    form="cevap-formu"
                    checked={publicIds.has(image.id)}
                    disabled={closed}
                  />
                  <span>Yayında göster</span>
                </label>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <form
        class="form"
        id="cevap-formu"
        method="post"
        enctype="multipart/form-data"
        action={`/yonetim/sorular/${question.id}`}
      >
        <CsrfField token={props.csrf} />
        <input type="hidden" name="surum" value={value(draft.version, question.updated_at)} />
        {errors._ ? (
          <div class="flash flash--error" role="alert">
            {errors._}
          </div>
        ) : Object.keys(errors).length > 0 ? (
          <div class="flash flash--error" role="alert">
            Kaydedilmedi: işaretli alanları düzeltin.
          </div>
        ) : null}

        <div class="form-section">
          <h2 class="form-section__title">Yayınlanacak soru</h2>
          <TextAreaField
            name="public_body"
            label="Soru metni"
            hint="Öğrencinin metni değişmez; burada yazım düzeltmesi yapabilir, kişisel bilgileri çıkarabilirsiniz. Sitede bu metin görünür."
            maxLength={3000}
            rows={6}
            value={value(draft.publicBody, question.public_body || question.body)}
            error={errors.public_body}
          />
          <div class="form-grid">
            <TextField
              name="nickname"
              label="Takma ad"
              optional
              maxLength={LIMITS.question.nicknameMax}
              value={value(draft.nickname, question.nickname)}
              error={errors.nickname}
            />
            <div class="field">
              <span class="field__label">Görünürlük</span>
              <label class="check">
                <input
                  type="checkbox"
                  name="show_nickname"
                  value="1"
                  checked={value(draft.showNickname, question.show_nickname === 1)}
                />
                <span>Takma ad sitede görünsün</span>
              </label>
            </div>
            <SelectField
              name="exam_id"
              label="Sınav"
              placeholder="—"
              options={props.exams}
              value={value(draft.examId, String(question.exam_id ?? ""))}
            />
            <SelectField
              name="topic_id"
              label="Konu"
              placeholder="—"
              options={props.topics}
              value={value(draft.topicId, String(question.topic_id ?? ""))}
            />
            <SelectField
              name="book_id"
              label="Kitap"
              placeholder="—"
              options={props.books}
              value={value(draft.bookId, String(question.book_id ?? ""))}
            />
            <TextField
              name="book_page"
              label="Sayfa / soru no"
              optional
              maxLength={60}
              value={value(draft.bookPage, question.book_page)}
              error={errors.book_page}
            />
          </div>
        </div>

        <div class="form-section">
          <h2 class="form-section__title">Cevap</h2>
          <div class="field">
            <label class="field__label" for="alan-answer_md">
              Cevap metni
            </label>
            <p class="field__hint" id="alan-answer_md-ipucu">
              **kalın**, *italik*, madde için satır başına "- ", başlık için "## " yazabilirsiniz. Bağlantı:
              [metin](https://...)
            </p>
            <textarea
              class="textarea textarea--tall"
              id="alan-answer_md"
              name="answer_md"
              maxlength={LIMITS.answer.bodyMax}
              aria-describedby="alan-answer_md-ipucu"
              aria-invalid={errors.answer_md ? "true" : undefined}
            >
              {value(draft.answerMd, question.answer_md)}
            </textarea>
            {errors.answer_md ? <p class="field__error">{errors.answer_md}</p> : null}
          </div>

          <div class="field">
            <label class="field__label" for="cevap-fotograf">
              Çözüm fotoğrafları (en çok {LIMITS.answer.imagesMax})
            </label>
            {answerImages.length > 0 ? (
              <div class="photo-grid">
                {answerImages.map((image, index) => (
                  <div class="photo">
                    <img
                      src={image.src}
                      alt={`Çözüm fotoğrafı ${index + 1}`}
                      width={image.width}
                      height={image.height}
                    />
                    <label class="check">
                      <input type="checkbox" name="cevap_fotograf_sil" value={String(image.id)} />
                      <span>Sil</span>
                    </label>
                  </div>
                ))}
              </div>
            ) : null}
            <input
              type="file"
              id="cevap-fotograf"
              name="cevap_fotograf"
              accept="image/jpeg,image/png,image/webp"
              multiple
              aria-describedby="cevap-foto-ipucu"
            />
            <p class="field__hint" id="cevap-foto-ipucu">
              Soru yayınlanırsa çözüm fotoğrafları da sitede görünür.
            </p>
            {errors.answer_images ? <p class="field__error">{errors.answer_images}</p> : null}
          </div>

          {closed ? null : (
            <MediaField csrf={props.csrf} questionId={question.id} video={props.video} audio={props.audio} />
          )}

          <div class="form-grid">
            <SelectField
              name="video_id"
              label="Videolu anlatım"
              optional
              placeholder="Video yok"
              options={props.videos}
              value={value(draft.videoId, String(question.answer_video_id ?? ""))}
              error={errors.video_id}
            />
            <TextField
              name="video_start"
              label="Başlangıç (dk:sn)"
              optional
              maxLength={8}
              placeholder="12:30"
              value={value(
                draft.videoStart,
                question.answer_video_start ? formatClock(question.answer_video_start) : "",
              )}
              error={errors.video_start}
            />
          </div>
        </div>

        <div class="form-section">
          <h2 class="form-section__title">Reddetme açıklaması</h2>
          <TextAreaField
            name="rejection_reason"
            label="Soru cevaplanmayacaksa neden?"
            optional
            hint="Yalnız “Reddet” seçilirse soran kişiye gösterilir. Örnek: Soru çok bulanık çıkmış, yeniden çekip gönderebilir misin?"
            maxLength={LIMITS.answer.rejectionMax}
            rows={3}
            value={value(draft.rejectionReason, question.rejection_reason)}
            error={errors.rejection_reason}
          />
        </div>

        {closed ? null : (
          <div class="actions-bar">
            <button class="button" type="submit" name="islem" value="yayinla">
              Cevapla ve sitede yayınla
            </button>
            <button class="button button--outline" type="submit" name="islem" value="ozel">
              Yalnız soran kişiye cevapla
            </button>
            <button class="button button--outline" type="submit" name="islem" value="kaydet">
              Taslak olarak kaydet
            </button>
            <button
              class="button button--outline"
              type="submit"
              name="islem"
              value="reddet"
              data-confirm="Soru reddedilsin mi?"
            >
              Reddet
            </button>
          </div>
        )}
      </form>

      <div class="danger-zone answer-danger">
        <h2 class="form-section__title">Diğer işlemler</h2>
        <div class="button-row">
          {question.status === "published" ? (
            <form method="post" action={`/yonetim/sorular/${question.id}`}>
              <CsrfField token={props.csrf} />
              <button
                class="button button--outline button--small"
                type="submit"
                name="islem"
                value="kaldir"
                data-confirm="Soru sitede yayından kaldırılsın mı? Soran kişi cevabı görmeye devam eder."
              >
                Yayından kaldır
              </button>
            </form>
          ) : null}
          {question.status !== "spam" ? (
            <form method="post" action={`/yonetim/sorular/${question.id}`}>
              <CsrfField token={props.csrf} />
              <button
                class="button button--danger button--small"
                type="submit"
                name="islem"
                value="spam"
                data-confirm="Soru istenmeyen olarak işaretlensin; fotoğrafları, cevap dosyası ve yorumları silinsin mi?"
              >
                İstenmeyen olarak işaretle
              </button>
            </form>
          ) : null}
          <form method="post" action={`/yonetim/sorular/${question.id}`}>
            <CsrfField token={props.csrf} />
            <button
              class="button button--danger button--small"
              type="submit"
              name="islem"
              value="sil"
              data-confirm="Soru, fotoğrafları, cevap dosyası (video ya da ses kaydı), cevabı ve yorumları kalıcı olarak silinsin mi? Bu işlem geri alınamaz."
            >
              Kalıcı olarak sil
            </button>
          </form>
        </div>
      </div>
      {closed ? null : (
        <>
          <MediaDeleteForm csrf={props.csrf} next={`/yonetim/sorular/${question.id}`} />
          <script type="module" src={ASSETS.videoJs} />
        </>
      )}
    </div>
  );
}
