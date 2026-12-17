// Yönetim: yorumlar (Soru-Cevap). Onay kuyruğu ve yorum ekranı: sitede görünecek metin, fotoğraf, hocanın cevabı ve
// cevabın dosyası (video ya da ses kaydı). Kurallar src/services/comment-moderation.ts'te.
import { ASSETS } from "../../generated/assets.ts";
import { formatDateTime, formatShortDateTime } from "../../lib/format.ts";
import type { AdminCommentImage, AdminCommentRow, AdminReplyItem } from "../../services/comment-moderation.ts";
import { ANONYMOUS_NAME } from "../../services/comments.ts";
import { LIMITS } from "../../shared/limits.ts";
import { COMMENT_ADMIN_LABELS, type CommentStatus } from "../../shared/status.ts";
import { excerpt } from "../../shared/text.ts";
import { TextAreaField, TextField } from "../public/components.tsx";
import { AdminPagination, CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";
import { type AdminAudio, type AdminVideo, MediaDeleteForm, MediaField } from "./videos.tsx";

export const COMMENTS_PAGE = "/yonetim/yorumlar";

export type CommentTab = CommentStatus | "hepsi";

export const COMMENT_TABS: { key: CommentTab; label: string }[] = [
  { key: "pending", label: "Bekleyen" },
  { key: "published", label: "Yayında" },
  { key: "rejected", label: "Yayınlanmayan" },
  { key: "hepsi", label: "Hepsi" },
];

export interface AdminCommentListItem {
  id: number;
  question_id: number;
  parent_id: number | null;
  status: CommentStatus;
  body: string;
  question_text: string;
  has_image: number;
  has_reply: number;
  created_at: string;
}

export function CommentListView(props: {
  tab: CommentTab;
  counts: Record<string, number>;
  items: AdminCommentListItem[];
  page: number;
  totalPages: number;
  search: string;
  /** Yalnız bir sorunun yorumları (soru ekranındaki bağlantı). */
  question: { id: number; text: string } | null;
}) {
  const href = (tab: string, page = 1) => {
    const params = new URLSearchParams({ durum: tab });
    if (props.question) params.set("soru", String(props.question.id));
    if (props.search) params.set("ara", props.search);
    if (page > 1) params.set("sayfa", String(page));
    return `${COMMENTS_PAGE}?${params.toString()}`;
  };
  return (
    <>
      {props.question ? (
        <p class="comment-filter">
          Yalnız <a href={`/yonetim/sorular/${props.question.id}`}>soru #{props.question.id}</a> (
          {excerpt(props.question.text, 80)}) için yazılanlar.{" "}
          <a href={`${COMMENTS_PAGE}?durum=${props.tab}`}>Bütün yorumları göster</a>
        </p>
      ) : null}
      <ul class="tabs">
        {COMMENT_TABS.map((tab) => (
          <li>
            <a href={href(tab.key)} aria-current={tab.key === props.tab ? "page" : undefined}>
              {tab.label}
              {props.counts[tab.key] !== undefined ? <span class="badge">{props.counts[tab.key]}</span> : null}
            </a>
          </li>
        ))}
      </ul>
      <form class="admin-search" method="get" action={COMMENTS_PAGE}>
        <input type="hidden" name="durum" value={props.tab} />
        {props.question ? <input type="hidden" name="soru" value={String(props.question.id)} /> : null}
        <label class="visually-hidden" for="yorum-ara">
          Yorumlarda ara
        </label>
        <input
          class="input"
          id="yorum-ara"
          type="search"
          name="ara"
          value={props.search}
          placeholder="Yorum metninde ara"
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
              ? "Bu bölümde aramaya uyan yorum yok."
              : props.tab === "pending"
                ? "Onay bekleyen yorum yok."
                : "Bu bölümde yorum yok."}
          </p>
        </EmptyRow>
      ) : (
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Yorum</th>
                <th scope="col">Soru</th>
                <th scope="col">Fotoğraf</th>
                <th scope="col">Cevabınız</th>
                <th scope="col">Gönderilme</th>
                <th scope="col">Durum</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => (
                <tr>
                  <td class="table__primary">
                    <a href={`${COMMENTS_PAGE}/${item.id}`}>
                      #{item.id} · {excerpt(item.body, 110)}
                    </a>
                    {item.parent_id !== null ? (
                      <span class="table__muted comment-kind">Yorum #{item.parent_id} için cevap</span>
                    ) : null}
                  </td>
                  <td data-label="Soru">
                    <a href={`/yonetim/sorular/${item.question_id}`}>
                      #{item.question_id} · {excerpt(item.question_text, 50)}
                    </a>
                  </td>
                  <td data-label="Fotoğraf">{item.has_image ? "Var" : "—"}</td>
                  <td data-label="Cevabınız">{item.has_reply ? "Var" : "—"}</td>
                  <td class="table__muted" data-label="Gönderilme">
                    {formatShortDateTime(item.created_at)}
                  </td>
                  <td data-label="Durum">
                    <StatusBadge status={item.status} label={COMMENT_ADMIN_LABELS[item.status]} />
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

export interface CommentDraft {
  publicBody: string;
  nickname: string;
  imagePublic: boolean;
  replyMd: string;
  /** Formun açıldığı sürüm (updated_at); yeniden çizimde korunur. */
  version: string;
}

export function CommentEditView(props: {
  csrf: string;
  comment: AdminCommentRow;
  image: (AdminCommentImage & { src: string }) | null;
  video: AdminVideo | null;
  audio: AdminAudio | null;
  replies: AdminReplyItem[];
  /** Yorumun sitedeki yeri (soru, yorum ve cevapsa bağlı olduğu yorum yayındaysa). */
  publicPath: string | null;
  errors: Record<string, string>;
  /** Hatalı gönderimde formun yeniden doldurulması için. */
  draft?: Partial<CommentDraft> | undefined;
}) {
  const { comment, errors, draft = {} } = props;
  const value = <T,>(draftValue: T | undefined, fallback: T): T => (draftValue === undefined ? fallback : draftValue);
  const isReply = comment.parent_id !== null;
  const noun = isReply ? "Cevap" : "Yorum";
  const action = `${COMMENTS_PAGE}/${comment.id}`;
  const questionShown = comment.question_status === "published";
  const deleteConfirm =
    props.replies.length > 0
      ? `Yorum, fotoğrafı, cevabınız (dosyasıyla) ve bu yoruma yazılan ${props.replies.length} cevap kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`
      : `${noun}, fotoğrafı ve cevabınız (dosyasıyla) kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`;

  return (
    <div class="answer-layout">
      <section class="card question-original" aria-labelledby="ozgun-yorum">
        <h2 class="card__title" id="ozgun-yorum">
          {isReply ? "Yazılan cevap" : "Yazılan yorum"}
        </h2>
        <div class="question-original__text">{comment.body}</div>
        <dl class="meta-list">
          <dt>Durum</dt>
          <dd>
            <StatusBadge status={comment.status} label={COMMENT_ADMIN_LABELS[comment.status]} />
          </dd>
          <dt>Gönderilme</dt>
          <dd>{formatDateTime(comment.created_at)}</dd>
          {comment.published_at ? (
            <>
              <dt>Yayınlanma</dt>
              <dd>{formatDateTime(comment.published_at)}</dd>
            </>
          ) : null}
          <dt>Takma ad</dt>
          <dd>{comment.nickname || "—"}</dd>
          <dt>Soru</dt>
          <dd>
            <a href={`/yonetim/sorular/${comment.question_id}`}>
              #{comment.question_id} · {excerpt(comment.question_text, 90)}
            </a>
            {questionShown ? null : (
              <span class="table__muted"> (soru sitede yayında değil; yorumları da görünmez)</span>
            )}
          </dd>
          {isReply ? (
            <>
              <dt>Cevap yazılan yorum</dt>
              <dd>
                <a href={`${COMMENTS_PAGE}/${comment.parent_id}`}>
                  #{comment.parent_id} · {comment.parent_nickname || ANONYMOUS_NAME}:{" "}
                  {excerpt(comment.parent_text ?? "", 90)}
                </a>
                {comment.parent_status && comment.parent_status !== "published" ? (
                  <span class="table__muted">
                    {" "}
                    ({COMMENT_ADMIN_LABELS[comment.parent_status]}; o yayınlanmadıkça bu cevap sitede görünmez)
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          {props.publicPath ? (
            <>
              <dt>Sitede</dt>
              <dd>
                <a href={props.publicPath} target="_blank" rel="noopener">
                  Yerini aç
                </a>
              </dd>
            </>
          ) : null}
        </dl>
        {props.image ? (
          <div class="photo-grid">
            <div class="photo">
              <a href={props.image.src} target="_blank" rel="noopener">
                <img
                  src={props.image.src}
                  alt={isReply ? "Cevaptaki fotoğraf" : "Yorumdaki fotoğraf"}
                  width={props.image.width}
                  height={props.image.height}
                />
              </a>
              <label class="check">
                <input
                  type="checkbox"
                  name="acik_fotograf"
                  value="1"
                  form="yorum-formu"
                  checked={value(draft.imagePublic, props.image.is_public === 1)}
                />
                <span>Yayında göster</span>
              </label>
            </div>
          </div>
        ) : null}
      </section>

      <form class="form" id="yorum-formu" method="post" action={action}>
        <CsrfField token={props.csrf} />
        <input type="hidden" name="surum" value={value(draft.version, comment.updated_at)} />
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
          <h2 class="form-section__title">{isReply ? "Yayınlanacak cevap" : "Yayınlanacak yorum"}</h2>
          <TextAreaField
            name="public_body"
            label={isReply ? "Cevap metni" : "Yorum metni"}
            hint="Yazanın metni değişmez; burada yazım düzeltmesi yapabilir, kişisel bilgileri çıkarabilirsiniz. Sitede bu metin görünür."
            maxLength={LIMITS.comment.bodyMax}
            rows={5}
            value={value(draft.publicBody, comment.public_body)}
            error={errors.public_body}
          />
          <TextField
            name="nickname"
            label="Takma ad"
            optional
            maxLength={LIMITS.comment.nicknameMax}
            hint={`Boş bırakılırsa “${ANONYMOUS_NAME}” görünür.`}
            value={value(draft.nickname, comment.nickname)}
            error={errors.nickname}
          />
        </div>

        <div class="form-section">
          <h2 class="form-section__title">Cevabınız</h2>
          <div class="field">
            <label class="field__label" for="alan-reply_md">
              Cevap metni <span class="field__optional">(isteğe bağlı)</span>
            </label>
            <p class="field__hint" id="alan-reply_md-ipucu">
              Yorumun altında görünür; yorum yayınlanmasa da yazan kişi takip bağlantısında görür. **kalın**, *italik*,
              madde için satır başına "- " yazabilirsiniz. Bağlantı: [metin](https://...)
            </p>
            <textarea
              class="textarea"
              id="alan-reply_md"
              name="reply_md"
              rows={6}
              maxlength={LIMITS.answer.bodyMax}
              aria-describedby="alan-reply_md-ipucu"
              aria-invalid={errors.reply_md ? "true" : undefined}
            >
              {value(draft.replyMd, comment.reply_md)}
            </textarea>
            {errors.reply_md ? <p class="field__error">{errors.reply_md}</p> : null}
          </div>
          <MediaField
            csrf={props.csrf}
            questionId={comment.question_id}
            commentId={comment.id}
            video={props.video}
            audio={props.audio}
          />
        </div>

        <div class="actions-bar">
          {comment.status === "published" ? null : (
            <button class="button" type="submit" name="islem" value="yayinla">
              Yayınla
            </button>
          )}
          <button
            class={comment.status === "published" ? "button" : "button button--outline"}
            type="submit"
            name="islem"
            value="kaydet"
          >
            Kaydet
          </button>
          {comment.status === "rejected" ? null : (
            <button
              class="button button--outline"
              type="submit"
              name="islem"
              value="reddet"
              data-confirm={
                comment.status === "published"
                  ? isReply
                    ? "Cevap yayından kaldırılsın mı?"
                    : "Yorum yayından kaldırılsın mı? Altındaki cevaplar da sitede görünmez."
                  : `${noun} yayınlanmasın mı?`
              }
            >
              {comment.status === "published" ? "Yayından kaldır" : "Yayınlama"}
            </button>
          )}
        </div>
      </form>

      {props.replies.length > 0 ? (
        <section class="card answer-danger" aria-labelledby="yorumun-cevaplari">
          <h2 class="card__title" id="yorumun-cevaplari">
            Bu yoruma yazılan cevaplar
          </h2>
          <ul class="list-plain">
            {props.replies.map((reply) => (
              <li>
                <a href={`${COMMENTS_PAGE}/${reply.id}`}>
                  #{reply.id} · {reply.nickname || ANONYMOUS_NAME}: {excerpt(reply.body, 100)}
                </a>
                <StatusBadge status={reply.status} label={COMMENT_ADMIN_LABELS[reply.status]} />
                <span class="table__muted">{formatShortDateTime(reply.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div class="danger-zone answer-danger">
        <h2 class="form-section__title">Diğer işlemler</h2>
        <form method="post" action={action}>
          <CsrfField token={props.csrf} />
          <button
            class="button button--danger button--small"
            type="submit"
            name="islem"
            value="sil"
            data-confirm={deleteConfirm}
          >
            Kalıcı olarak sil
          </button>
        </form>
      </div>
      <MediaDeleteForm csrf={props.csrf} next={action} />
      <script type="module" src={ASSETS.videoJs} />
    </div>
  );
}
