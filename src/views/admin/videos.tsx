// Yönetim: cevap dosyaları (Soru-Cevap): hocanın yüklediği video ya da ses kaydı. "Cevap dosyaları" sayfası (depo
// göstergesi ve liste) ile soru ve yorum ekranlarındaki "Cevap dosyası" alanı. Dosya seçme, tarayıcıda kayıt ve yükleme
// tarayıcıda yapılır (src/client/video-upload.ts). Bir soruya, hocanın bir yoruma cevabına da en çok bir dosya eklenir.
import { formatDateTime, formatShortDateTime } from "../../lib/format.ts";
import type { MediaListItem, VideoOrder } from "../../services/videos.ts";
import { STATUS_ADMIN_LABELS } from "../../shared/status.ts";
import { excerpt } from "../../shared/text.ts";
import {
  type AnswerMediaKind,
  AUDIO_MAX_SECONDS,
  formatBytes,
  formatVideoDuration,
  STORAGE_WARNING_RATIO,
  type StorageUsage,
  storageLevel,
  storageSummary,
} from "../../shared/video.ts";
import { CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";

/** Cevap dosyaları sayfası; videoların uçları da bunun altındadır. */
export const MEDIA_PAGE = "/yonetim/videolar";
/** Ses kayıtlarının uçları. */
export const AUDIO_BASE = "/yonetim/sesler";
/** Soru ekranındaki "sil" düğmelerinin gönderdiği form (cevap formunun dışında; iç içe form olmaz). */
export const MEDIA_DELETE_FORM = "cevap-dosyasi-sil-formu";

const KIND_LABELS: Record<AnswerMediaKind, string> = { video: "Video", audio: "Ses kaydı" };

const DELETE_CONFIRMS: Record<AnswerMediaKind, string> = {
  video: "Video kalıcı olarak silinsin mi? Sitedeki cevaptan da kalkar. Bu işlem geri alınamaz.",
  audio: "Ses kaydı kalıcı olarak silinsin mi? Sitedeki cevaptan da kalkar. Bu işlem geri alınamaz.",
};

/** Silme formunun adresi ve kimliğin alan adı. */
function deleteTarget(kind: AnswerMediaKind): { action: string; field: string } {
  return kind === "video"
    ? { action: `${MEDIA_PAGE}/sil`, field: "video" }
    : { action: `${AUDIO_BASE}/sil`, field: "ses" };
}

/** Ziyaretçi fotoğraflarının kullandığı alan (sınırın saydığı toplam) ve onlara ayrılan alan (Ayarlar → Soru alma). */
export interface PhotoShare {
  usedBytes: number;
  shareBytes: number;
}

/**
 * Deponun doluluğu: çubuk, özet ve dökümü. Alan dolmak üzereyse uyarı. Ziyaretçi fotoğrafları ayrılan alanla birlikte
 * gösterilir; o alan dolunca ziyaretçiler fotoğraf gönderemez.
 */
export function StorageMeter(props: { usage: StorageUsage; photos: PhotoShare }) {
  const { usage, photos } = props;
  const level = storageLevel(usage);
  const percent = Math.min(100, (usage.usedBytes / usage.limitBytes) * 100);
  const other = Math.max(
    0,
    usage.usedBytes - usage.videoBytes - usage.audioBytes - usage.uploadingBytes - usage.visitorPhotoBytes,
  );
  const photosFull = photos.usedBytes >= photos.shareBytes;
  const photosNearlyFull = !photosFull && photos.usedBytes >= photos.shareBytes * STORAGE_WARNING_RATIO;
  return (
    <section class={`card storage storage--${level}`} aria-labelledby="depo-baslik">
      <h2 class="card__title" id="depo-baslik">
        Depo
      </h2>
      <p class="storage__summary">{storageSummary(usage)}</p>
      <progress class="storage__bar" max={100} value={percent} aria-hidden="true" />
      <dl class="meta-list">
        <dt>Cevap videoları ve kapakları</dt>
        <dd>{formatBytes(usage.videoBytes)}</dd>
        <dt>Cevap ses kayıtları</dt>
        <dd>{formatBytes(usage.audioBytes)}</dd>
        <dt>Ziyaretçi fotoğrafları</dt>
        <dd data-visitor-photos>
          {formatBytes(photos.usedBytes)} (ayrılan alan: {formatBytes(photos.shareBytes)})
        </dd>
        <dt>Cevap fotoğrafları ve diğer dosyalar</dt>
        <dd>{formatBytes(other)}</dd>
        {usage.uploadingBytes > 0 ? (
          <>
            <dt>Süren yüklemeler</dt>
            <dd>{formatBytes(usage.uploadingBytes)}</dd>
          </>
        ) : null}
      </dl>
      {level === "full" ? (
        <p class="storage__note" role="alert">
          Depo dolu: yeni dosya yüklenemez. Eski videoları ve ses kayıtlarını silerek yer açın.
        </p>
      ) : level === "warning" ? (
        <p class="storage__note">Depo dolmak üzere. Eski videoları ve ses kayıtlarını silerek yer açabilirsiniz.</p>
      ) : null}
      {photosFull ? (
        <p class="storage__note" data-photo-share-note>
          Ziyaretçi fotoğraflarına ayrılan alan dolu: ziyaretçiler soru ve yorumlarına fotoğraf ekleyemiyor. Alanı
          Ayarlar → Soru alma'dan büyütebilir ya da eski soruları silerek yer açabilirsiniz.
        </p>
      ) : photosNearlyFull ? (
        <p class="storage__note" data-photo-share-note>
          Ziyaretçi fotoğraflarına ayrılan alan dolmak üzere (Ayarlar → Soru alma).
        </p>
      ) : null}
    </section>
  );
}

const ORDER_TABS: { key: VideoOrder; label: string }[] = [
  { key: "yeni", label: "En yeni" },
  { key: "eski", label: "En eski" },
  { key: "buyuk", label: "En büyük" },
];

export function mediaListHref(order: VideoOrder): string {
  return order === "yeni" ? MEDIA_PAGE : `${MEDIA_PAGE}?sira=${order}`;
}

/** "3 dosya (2 video, 1 ses kaydı)". */
function countText(items: MediaListItem[]): string {
  const videos = items.filter((item) => item.kind === "video").length;
  const audios = items.length - videos;
  const parts = [videos > 0 ? `${videos} video` : "", audios > 0 ? `${audios} ses kaydı` : ""].filter(Boolean);
  return `${items.length} dosya (${parts.join(", ")})`;
}

export function MediaListView(props: {
  csrf: string;
  order: VideoOrder;
  items: MediaListItem[];
  usage: StorageUsage;
  photos: PhotoShare;
}) {
  const total = props.items.reduce((sum, item) => sum + item.byte_size, 0);
  const next = mediaListHref(props.order);
  return (
    <>
      <StorageMeter usage={props.usage} photos={props.photos} />
      <div class="video-list">
        <h2 class="video-list__title">Dosyalar</h2>
        <ul class="tabs" aria-label="Sıralama">
          {ORDER_TABS.map((tab) => (
            <li>
              <a href={mediaListHref(tab.key)} aria-current={tab.key === props.order ? "page" : undefined}>
                {tab.label}
              </a>
            </li>
          ))}
        </ul>
        {props.items.length === 0 ? (
          <EmptyRow>
            <p>
              Henüz cevap dosyası yok. Video ya da ses kaydı, sorunun cevap ekranındaki "Cevap dosyası" alanından
              eklenir.
            </p>
          </EmptyRow>
        ) : (
          <>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th scope="col">Soru</th>
                    <th scope="col">Tür</th>
                    <th scope="col">Süre</th>
                    <th scope="col">Boyut</th>
                    <th scope="col">Yüklenme</th>
                    <th scope="col">Soru durumu</th>
                    <th scope="col">
                      <span class="visually-hidden">İşlem</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.items.map((item) => {
                    const target = deleteTarget(item.kind);
                    const noun = item.kind === "video" ? "videosu" : "ses kaydı";
                    const owner =
                      item.comment_id === null
                        ? `soru #${item.question_id}`
                        : `soru #${item.question_id}, yorum #${item.comment_id}`;
                    return (
                      <tr>
                        <td class="table__primary">
                          <div class="video-list__question">
                            <a href={`/yonetim/sorular/${item.question_id}`}>
                              #{item.question_id} · {excerpt(item.question_text, 90)}
                            </a>
                            {item.comment_id !== null ? (
                              <a class="video-list__comment" href={`/yonetim/yorumlar/${item.comment_id}`}>
                                Yorum #{item.comment_id} cevabı
                              </a>
                            ) : null}
                            {item.status === "uploading" ? <span class="badge badge--pending">Yükleniyor</span> : null}
                          </div>
                        </td>
                        <td class="video-list__kind" data-label="Tür">
                          {KIND_LABELS[item.kind]}
                        </td>
                        <td class="video-list__number" data-label="Süre">
                          {formatVideoDuration(item.duration_ms)}
                        </td>
                        <td class="video-list__number" data-label="Boyut">
                          {formatBytes(item.byte_size)}
                        </td>
                        <td class="table__muted" data-label="Yüklenme">
                          {formatShortDateTime(item.ready_at ?? item.created_at)}
                        </td>
                        <td data-label="Soru durumu">
                          <StatusBadge
                            status={item.question_status}
                            label={STATUS_ADMIN_LABELS[item.question_status]}
                          />
                        </td>
                        <td class="table__actions">
                          <form
                            method="post"
                            action={target.action}
                            class="inline-form"
                            data-confirm={DELETE_CONFIRMS[item.kind]}
                          >
                            <CsrfField token={props.csrf} />
                            <input type="hidden" name={target.field} value={String(item.id)} />
                            <input type="hidden" name="sonra" value={next} />
                            <button class="button button--danger button--small" type="submit">
                              Sil
                              <span class="visually-hidden">
                                : {owner} {noun}
                              </span>
                            </button>
                          </form>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p class="field__hint">
              {countText(props.items)}, toplam {formatBytes(total)}. Silinen dosya sitedeki cevaptan da kalkar; cevabın
              metni ve fotoğrafları yerinde kalır.
            </p>
          </>
        )}
      </div>
    </>
  );
}

/** Soru ekranında gösterilen video (adresler imzalı: soru yayında olmasa da oynar). */
export interface AdminVideo {
  id: number;
  src: string;
  poster: string | null;
  width: number;
  height: number;
  durationMs: number;
  byteSize: number;
  readyAt: string;
}

/** Soru ekranında dinlenen ses kaydı (adresi imzalı). */
export interface AdminAudio {
  id: number;
  src: string;
  durationMs: number;
  byteSize: number;
  readyAt: string;
}

function DeleteButton(props: { kind: AnswerMediaKind; id: number }) {
  const target = deleteTarget(props.kind);
  return (
    <button
      class="button button--danger button--small"
      type="submit"
      form={MEDIA_DELETE_FORM}
      formaction={target.action}
      name={target.field}
      value={String(props.id)}
      data-confirm={DELETE_CONFIRMS[props.kind]}
    >
      {props.kind === "video" ? "Videoyu sil" : "Ses kaydını sil"}
    </button>
  );
}

export function VideoPreview(props: { video: AdminVideo }) {
  const { video } = props;
  return (
    <div class="video-preview" data-media-kind="video">
      {/* biome-ignore lint/a11y/useMediaCaption: Hocanın yüklediği videoların altyazı dosyası yok (önizleme). */}
      <video
        class="video-preview__file"
        src={video.src}
        poster={video.poster ?? undefined}
        width={video.width}
        height={video.height}
        preload={video.poster ? "none" : "metadata"}
        controls
        playsinline
        aria-label="Yüklenen video"
      />
      <div class="video-preview__meta">
        <p class="field__hint">
          {formatVideoDuration(video.durationMs)} · {formatBytes(video.byteSize)} · {formatDateTime(video.readyAt)}
        </p>
        <DeleteButton kind="video" id={video.id} />
      </div>
    </div>
  );
}

export function AudioPreview(props: { audio: AdminAudio }) {
  const { audio } = props;
  return (
    <div class="video-preview" data-media-kind="audio">
      {/* biome-ignore lint/a11y/useMediaCaption: Hocanın yüklediği ses kayıtlarının yazıya dökümü yok (önizleme). */}
      <audio class="audio-preview__file" src={audio.src} preload="metadata" controls aria-label="Yüklenen ses kaydı" />
      <div class="video-preview__meta">
        <p class="field__hint">
          Ses kaydı · {formatVideoDuration(audio.durationMs)} · {formatBytes(audio.byteSize)} ·{" "}
          {formatDateTime(audio.readyAt)}
        </p>
        <DeleteButton kind="audio" id={audio.id} />
      </div>
    </div>
  );
}

/**
 * Cevap formundaki "Cevap dosyası" alanı. "Ses ya da video ekle" düğmesi seçenekleri açar: dosya seçmek ya da kamerayla,
 * mikrofonla kaydetmek. Dosya kutularının adı yoktur: dosya formla gönderilmez, betik hazırlayıp ayrıca yükler ve soruya
 * (yorum ekranında hocanın o yoruma cevabına) bağlar. Dosya varsa düğme pasiftir; basılınca uyarı çıkar (bir dosya).
 */
export function MediaField(props: {
  csrf: string;
  questionId: number;
  /** Yorum ekranı: dosya hocanın bu yoruma cevabına eklenir. */
  commentId?: number;
  video: AdminVideo | null;
  audio: AdminAudio | null;
}) {
  const current: AnswerMediaKind | "" = props.video ? "video" : props.audio ? "audio" : "";
  const forComment = props.commentId !== undefined;
  return (
    <div
      class="field media-field"
      data-media-field
      data-question={String(props.questionId)}
      data-comment={forComment ? String(props.commentId) : undefined}
      data-csrf={props.csrf}
      data-current={current}
      data-max-seconds={String(AUDIO_MAX_SECONDS)}
    >
      <span class="field__label" id="cevap-dosyasi-baslik">
        {forComment ? "Cevabınızın dosyası (video ya da ses kaydı)" : "Cevap dosyası (video ya da ses kaydı)"}
      </span>
      <p class="field__hint" id="cevap-dosyasi-ipucu">
        {forComment ? "Bir yoruma bir dosya eklenir" : "Bir soruya bir dosya eklenir"}, en çok 10 dakika. Dosyayı
        cihazınızdan seçebilir ya da burada kaydedebilirsiniz. Dosya tarayıcınızda küçültülüp (zaten küçükse olduğu
        gibi) yüklenir; bitene kadar sayfayı kapatmayın.{" "}
        {forComment
          ? "Yorum yayındaysa dosya da sitede yorumun altında görünür; yayınlanmasa da yorumu yazan kişi takip bağlantısında görür."
          : "Soru yayınlanırsa dosya da sitede görünür."}
      </p>
      <div data-media-current>
        {props.video ? <VideoPreview video={props.video} /> : null}
        {props.audio ? <AudioPreview audio={props.audio} /> : null}
      </div>
      <div class="media-add">
        <button
          class="button button--outline media-add__toggle"
          type="button"
          aria-expanded="false"
          aria-controls="cevap-dosyasi-secenekler"
          aria-disabled={current ? "true" : undefined}
          aria-describedby="cevap-dosyasi-ipucu cevap-dosyasi-alan"
          data-media-toggle
        >
          Ses ya da video ekle
        </button>
        <div class="media-add__options" id="cevap-dosyasi-secenekler" hidden data-media-options>
          {/* Düğmeler kendi kutusunda: dar ekranda ikisi birlikte başlığın altına geçer. İki "Dosya seç" düğmesi
              ekran okuyucuda başlığıyla (açıklama olarak) ayırt edilir. */}
          <div class="media-add__group">
            <span class="media-add__title" id="cevap-dosyasi-video">
              Video
            </span>
            <div class="media-add__buttons">
              <button
                class="button button--outline button--small"
                type="button"
                aria-describedby="cevap-dosyasi-video"
                data-media-pick="video"
              >
                Dosya seç
              </button>
              <button
                class="button button--outline button--small"
                type="button"
                aria-describedby="cevap-dosyasi-video"
                data-media-record="video"
              >
                Kamerayla kaydet
              </button>
            </div>
          </div>
          <div class="media-add__group">
            <span class="media-add__title" id="cevap-dosyasi-ses">
              Ses kaydı
            </span>
            <div class="media-add__buttons">
              <button
                class="button button--outline button--small"
                type="button"
                aria-describedby="cevap-dosyasi-ses"
                data-media-pick="audio"
              >
                Dosya seç
              </button>
              <button
                class="button button--outline button--small"
                type="button"
                aria-describedby="cevap-dosyasi-ses"
                data-media-record="audio"
              >
                Mikrofonla kaydet
              </button>
            </div>
          </div>
        </div>
        {/* Gizli dosya kutuları "Dosya seç" düğmeleriyle açılır; adları yine de ekran okuyucuya söylenir. */}
        <input
          type="file"
          id="cevap-videosu"
          accept="video/*"
          hidden
          aria-label="Cevap videosunun dosyası"
          data-media-input="video"
        />
        <input
          type="file"
          id="cevap-sesi"
          accept="audio/*"
          hidden
          aria-label="Cevap ses kaydının dosyası"
          data-media-input="audio"
        />
      </div>
      <p class="media-field__notice" role="alert" data-media-notice hidden />
      <div class="recorder" data-recorder hidden>
        <p class="recorder__title" data-recorder-title />
        {/* Kameranın canlı görüntüsü: sesi kapalı (hoparlörden geri dönmesin). Kayıt bitince önizleme oynatıcısı gelir. */}
        <video class="recorder__live" muted playsinline aria-label="Kameranın görüntüsü" hidden data-recorder-live />
        {/* biome-ignore lint/a11y/useMediaCaption: Kaydın önizlemesi; yazıya dökümü yok. */}
        <video
          class="recorder__review"
          controls
          playsinline
          aria-label="Kaydın önizlemesi"
          hidden
          data-recorder-video
        />
        {/* biome-ignore lint/a11y/useMediaCaption: Kaydın önizlemesi; yazıya dökümü yok. */}
        <audio class="recorder__review-audio" controls aria-label="Kaydın önizlemesi" hidden data-recorder-audio />
        <p class="recorder__status" aria-live="polite" data-recorder-status />
        <div class="button-row">
          <button class="button" type="button" hidden data-recorder-start>
            Kaydı başlat
          </button>
          <button class="button" type="button" hidden data-recorder-stop>
            Kaydı bitir
          </button>
          <button class="button" type="button" hidden data-recorder-use>
            Yükle
          </button>
          <button class="button button--outline" type="button" hidden data-recorder-again>
            Yeniden kaydet
          </button>
          <button class="button button--outline" type="button" hidden data-recorder-flip>
            Kamerayı çevir
          </button>
          <button class="button button--outline" type="button" data-recorder-close>
            Vazgeç
          </button>
        </div>
      </div>
      <div class="video-upload" data-media-progress hidden>
        <p class="video-upload__step" aria-live="polite" data-media-step />
        <progress class="video-upload__bar" max={100} value={0} aria-hidden="true" data-media-bar />
        <p class="field__hint video-upload__detail" data-media-detail />
        <button class="button button--outline button--small" type="button" data-media-cancel>
          Vazgeç
        </button>
      </div>
      <p class="field__error" role="alert" data-media-error hidden />
      <p class="video-field__done" role="status" data-media-done hidden />
      <p class="field__hint" id="cevap-dosyasi-alan">
        {/* Depodaki alan sayfa açıldıktan sonra sorulur (depo listelenir; sayfayı bekletmesin). O zamana kadar yer tutar. */}
        <span data-media-space>Depo: hesaplanıyor… </span>
        <a href={MEDIA_PAGE}>Cevap dosyaları</a> sayfasında depodaki boş alanı görür, eski dosyaları silebilirsiniz.
      </p>
      <noscript>
        <p class="field__error">Dosya eklemek için tarayıcınızda JavaScript açık olmalı.</p>
      </noscript>
    </div>
  );
}

/**
 * Cevap dosyasını silme düğmelerinin formu: cevap formunun dışında durur; düğme kendi adresini (formaction) verir.
 * `next`: silmeden sonra dönülecek ekran (soru ya da yorum ekranı).
 */
export function MediaDeleteForm(props: { csrf: string; next: string }) {
  return (
    <form id={MEDIA_DELETE_FORM} method="post" action={`${MEDIA_PAGE}/sil`} hidden>
      <CsrfField token={props.csrf} />
      <input type="hidden" name="sonra" value={props.next} />
    </form>
  );
}
