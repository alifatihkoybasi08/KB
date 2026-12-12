// Yönetim: cevap videoları (Soru-Cevap, 5. aşama). "Cevap videoları" sayfası (depo göstergesi ve liste) ile soru
// ekranındaki video alanı. Yükleme tarayıcıda yapılır (src/client/video-upload.ts).
import { formatDateTime, formatShortDateTime } from "../../lib/format.ts";
import type { VideoListItem, VideoOrder } from "../../services/videos.ts";
import { STATUS_ADMIN_LABELS } from "../../shared/status.ts";
import { excerpt } from "../../shared/text.ts";
import {
  formatBytes,
  formatVideoDuration,
  type StorageUsage,
  storageLevel,
  storageSummary,
  VIDEO_MAX_SECONDS,
} from "../../shared/video.ts";
import { CsrfField, EmptyRow, StatusBadge } from "./layout.tsx";

export const VIDEO_PAGE = "/yonetim/videolar";
/** Soru ekranındaki "Videoyu sil" düğmelerinin gönderdiği form (cevap formunun dışında; iç içe form olmaz). */
export const VIDEO_DELETE_FORM = "video-sil-formu";

const DELETE_CONFIRM = "Video kalıcı olarak silinsin mi? Sitedeki cevaptan da kalkar. Bu işlem geri alınamaz.";

/** Deponun doluluğu: çubuk, özet ve dökümü. Alan dolmak üzereyse uyarı. */
export function StorageMeter(props: { usage: StorageUsage }) {
  const { usage } = props;
  const level = storageLevel(usage);
  const percent = Math.min(100, (usage.usedBytes / usage.limitBytes) * 100);
  const other = Math.max(0, usage.usedBytes - usage.videoBytes - usage.uploadingBytes);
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
        <dt>Fotoğraflar ve diğer dosyalar</dt>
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
          Depo dolu: yeni video yüklenemez. Eski videoları silerek yer açın.
        </p>
      ) : level === "warning" ? (
        <p class="storage__note">Depo dolmak üzere. Eski videoları silerek yer açabilirsiniz.</p>
      ) : null}
    </section>
  );
}

const ORDER_TABS: { key: VideoOrder; label: string }[] = [
  { key: "yeni", label: "En yeni" },
  { key: "eski", label: "En eski" },
  { key: "buyuk", label: "En büyük" },
];

export function videoListHref(order: VideoOrder): string {
  return order === "yeni" ? VIDEO_PAGE : `${VIDEO_PAGE}?sira=${order}`;
}

export function VideoListView(props: { csrf: string; order: VideoOrder; items: VideoListItem[]; usage: StorageUsage }) {
  const total = props.items.reduce((sum, item) => sum + item.byte_size, 0);
  const next = videoListHref(props.order);
  return (
    <>
      <StorageMeter usage={props.usage} />
      <div class="video-list">
        <h2 class="video-list__title">Videolar</h2>
        <ul class="tabs" aria-label="Sıralama">
          {ORDER_TABS.map((tab) => (
            <li>
              <a href={videoListHref(tab.key)} aria-current={tab.key === props.order ? "page" : undefined}>
                {tab.label}
              </a>
            </li>
          ))}
        </ul>
        {props.items.length === 0 ? (
          <EmptyRow>
            <p>Henüz cevap videosu yok. Video, sorunun cevap ekranındaki "Cevap videosu" alanından yüklenir.</p>
          </EmptyRow>
        ) : (
          <>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th scope="col">Soru</th>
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
                  {props.items.map((item) => (
                    <tr>
                      <td class="table__primary">
                        <div class="video-list__question">
                          <a href={`/yonetim/sorular/${item.question_id}`}>
                            #{item.question_id} · {excerpt(item.question_text, 90)}
                          </a>
                          {item.status === "uploading" ? <span class="badge badge--pending">Yükleniyor</span> : null}
                        </div>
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
                        <StatusBadge status={item.question_status} label={STATUS_ADMIN_LABELS[item.question_status]} />
                      </td>
                      <td class="table__actions">
                        <form
                          method="post"
                          action={`${VIDEO_PAGE}/sil`}
                          class="inline-form"
                          data-confirm={DELETE_CONFIRM}
                        >
                          <CsrfField token={props.csrf} />
                          <input type="hidden" name="video" value={String(item.id)} />
                          <input type="hidden" name="sonra" value={next} />
                          <button class="button button--danger button--small" type="submit">
                            Sil<span class="visually-hidden">: soru #{item.question_id} videosu</span>
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p class="field__hint">
              {props.items.length} video, toplam {formatBytes(total)}. Silinen video sitedeki cevaptan da kalkar;
              cevabın metni ve fotoğrafları yerinde kalır.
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

export function VideoPreview(props: { video: AdminVideo }) {
  const { video } = props;
  return (
    <div class="video-preview">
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
        <button
          class="button button--danger button--small"
          type="submit"
          form={VIDEO_DELETE_FORM}
          name="video"
          value={String(video.id)}
          data-confirm={DELETE_CONFIRM}
        >
          Videoyu sil
        </button>
      </div>
    </div>
  );
}

/**
 * Cevap formundaki video alanı. Dosya kutusunun adı yoktur: video formla gönderilmez, seçilince betik çevirip ayrıca
 * yükler ve soruya bağlar.
 */
export function VideoField(props: { csrf: string; questionId: number; video: AdminVideo | null }) {
  return (
    <div
      class="field video-field"
      data-video-field
      data-question={String(props.questionId)}
      data-csrf={props.csrf}
      data-max-seconds={String(VIDEO_MAX_SECONDS)}
    >
      <label class="field__label" for="cevap-videosu">
        Cevap videosu
      </label>
      <p class="field__hint" id="cevap-videosu-ipucu">
        En çok 10 dakika. Video seçilince tarayıcınızda küçültülür (720p) ve yüklenir; bitene kadar sayfayı kapatmayın.
        Soru yayınlanırsa video da sitede görünür.
      </p>
      <div data-video-current>{props.video ? <VideoPreview video={props.video} /> : null}</div>
      <input
        type="file"
        id="cevap-videosu"
        accept="video/*"
        aria-describedby="cevap-videosu-ipucu cevap-videosu-alan"
        data-video-input
      />
      <div class="video-upload" data-video-progress hidden>
        <p class="video-upload__step" aria-live="polite" data-video-step />
        <progress class="video-upload__bar" max={100} value={0} aria-hidden="true" data-video-bar />
        <p class="field__hint video-upload__detail" data-video-detail />
        <button class="button button--outline button--small" type="button" data-video-cancel>
          Vazgeç
        </button>
      </div>
      <p class="field__error" role="alert" data-video-error hidden />
      <p class="video-field__done" role="status" data-video-done hidden />
      <p class="field__hint" id="cevap-videosu-alan">
        <span data-video-space />
        <a href={VIDEO_PAGE}>Cevap videoları</a> sayfasında depodaki boş alanı görür, eski videoları silebilirsiniz.
      </p>
      <noscript>
        <p class="field__error">Video yüklemek için tarayıcınızda JavaScript açık olmalı.</p>
      </noscript>
    </div>
  );
}

/** "Videoyu sil" düğmelerinin formu: cevap formunun dışında durur. */
export function VideoDeleteForm(props: { csrf: string; questionId: number }) {
  return (
    <form id={VIDEO_DELETE_FORM} method="post" action={`${VIDEO_PAGE}/sil`} hidden>
      <CsrfField token={props.csrf} />
      <input type="hidden" name="sonra" value={`/yonetim/sorular/${props.questionId}`} />
    </form>
  );
}
