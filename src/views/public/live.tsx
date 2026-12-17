// Canlı yayın: ana sayfadaki geri sayım penceresi, betik kapalıyken onun yerine görünen not ve yayın sayfası.
//
// Geri sayım tarayıcıda, sunucunun saatine göre işler (src/client/live.ts). Sayfa kenarda 2 dakikaya kadar
// önbellekte kalabildiği için sayfaya yazılmış saat eski olabilir, cihazın saati de yanlış olabilir. Bu yüzden
// sunucunun çizdiği rakamlar gösterilmez: tarayıcı saati önbelleğe alınmayan küçük bir yanıttan öğrenene kadar
// yayının tarihi görünür, sonra aynı yerde sayaç işler.
//
// Durumlar (data-live-state): "pending" saat henüz öğrenilmedi (tarih görünür), "planned" sayaç işliyor,
// "live" yayın saati geldi, "ended" yayın bitti. Bütün durumların içeriği aynı ızgara hücresinde üst üste
// durur ve yalnız görünürlüğü değişir; böylece durum değişince kutunun yüksekliği değişmez, sayfa kaymaz.
//
// Ekran okuyucu saniyelik değişimi okumaz: rakamlar aria-hidden, yayının tarihi düz metindir. Yayın saati
// gelince çıkan düğme ya da etiket kibar (polite) bir canlı bölgede bir kez okunur.
import type { AppConfig } from "../../config.ts";
import type { LiveStream } from "../../data/live.ts";
import { formatLongDateTime } from "../../lib/format.ts";
import { LIVE_SOURCE } from "../../lib/live-source.ts";
import type { Settings } from "../../lib/settings.ts";
import type { ContentFilterData } from "../../shared/content-filter.ts";
import { countdownParts, effectiveStatus, LIVE_PATH, type LiveStatus, pad2 } from "../../shared/live.ts";
import { Icon } from "../icon.tsx";
import { ChatPanel, type ChatTexts, type QuestionTexts } from "./chat.tsx";
import { Breadcrumb, EmptyState, Markdown, PageHead, Player } from "./components.tsx";

export type LiveTexts = Settings["live"];

/** Sayfanın ilk çizimindeki durum: planlı yayında saat öğrenilene kadar "pending". */
type ViewState = "pending" | "live" | "ended";

const UNITS = [
  ["days", "gün"],
  ["hours", "saat"],
  ["minutes", "dakika"],
  ["seconds", "saniye"],
] as const;

/** Sayaç rakamları. Gün sıfırsa gün birimi gizlenir. */
export function Countdown(props: { startsAt: string; nowMs: number }) {
  const parts = countdownParts(Date.parse(props.startsAt) - props.nowMs);
  return (
    <span class="countdown" aria-hidden="true" data-countdown>
      {UNITS.map(([unit, label]) => (
        <span class="countdown__unit" data-unit={unit} hidden={unit === "days" && parts.days === 0}>
          <span class="countdown__value">{unit === "days" ? String(parts.days) : pad2(parts[unit])}</span>
          <span class="countdown__label">{label}</span>
        </span>
      ))}
    </span>
  );
}

function viewState(stream: LiveStream, nowMs: number): ViewState {
  const status: LiveStatus = effectiveStatus(stream.status, Date.parse(stream.starts_at), nowMs);
  return status === "planned" ? "pending" : status;
}

/** Sayfadaki yayın bilgisi: tarayıcı betiği sayacı ve durumu buna göre işletir. */
function liveData(stream: LiveStream) {
  return {
    "data-live": String(stream.id),
    "data-live-starts": stream.starts_at,
    "data-live-status": stream.status,
  };
}

/**
 * Kalan süre: başlık, altında tarih (saat öğrenilene kadar) ya da aynı yerde sayaç. Ekran okuyucu yalnız
 * başlığı ve tarihi okur; görünen tarih ile rakamlar ona kapalıdır.
 */
function Clock(props: { stream: LiveStream; texts: LiveTexts; nowMs: number; class: string }) {
  const { stream } = props;
  const when = formatLongDateTime(stream.starts_at);
  return (
    <div class={`live-clock ${props.class}`}>
      <p class="live-clock__label">
        {props.texts.countdownLabel}
        <span class="visually-hidden">
          : <time datetime={stream.starts_at}>{when}</time>
        </span>
      </p>
      <div class="live-clock__face" aria-hidden="true">
        <span class="live-clock__when">{when}</span>
        <Countdown startsAt={stream.starts_at} nowMs={props.nowMs} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Ana sayfa

/**
 * Ana sayfanın köşesindeki pencere (telefonda ekranın altındaki şerit). Betik çalışınca görünür; betik yoksa
 * yerinde LiveNote vardır. Sayfanın akışında yer kaplamaz, belirdiğinde ya da küçüldüğünde içerik kaymaz.
 * Kapatılınca küçük bir simgeye dönüşür; simgeye basınca yeniden açılır.
 */
export function LivePopup(props: { stream: LiveStream; texts: LiveTexts; nowMs: number }) {
  const { stream, texts } = props;
  return (
    <aside class="live-pop" aria-labelledby="canli-pencere-baslik" hidden data-live-pop {...liveData(stream)}>
      <div class="live-pop__card" id="canli-pencere" data-live-card>
        <p class="live-pop__eyebrow">
          <span class="live-dot" aria-hidden="true" />
          {texts.title}
        </p>
        <h2 class="live-pop__title" id="canli-pencere-baslik">
          <a href={LIVE_PATH}>{stream.title}</a>
        </h2>
        <div class="live-state" data-live-state={viewState(stream, props.nowMs)}>
          <Clock stream={stream} texts={texts} nowMs={props.nowMs} class="live-pop__clock" />
          <div class="live-state__on" aria-live="polite">
            <a class="button live-pop__join" href={LIVE_PATH} data-live-on>
              {texts.joinLabel}
            </a>
          </div>
        </div>
        <button
          class="live-pop__close"
          type="button"
          data-live-collapse
          aria-label="Pencereyi küçült"
          aria-controls="canli-pencere"
        >
          <Icon name="close" />
        </button>
      </div>
      <button
        class="live-pop__icon"
        type="button"
        hidden
        data-live-expand
        aria-controls="canli-pencere"
        aria-expanded="false"
      >
        <Icon name="live" />
        <span class="visually-hidden">
          {texts.title}: {stream.title}
        </span>
      </button>
    </aside>
  );
}

/** Betik kapalıyken ana sayfanın üstünde: yayının adı, tarihi ve yayın sayfasının bağlantısı. */
export function LiveNote(props: { stream: LiveStream; texts: LiveTexts; nowMs: number }) {
  const { stream, texts } = props;
  const live = viewState(stream, props.nowMs) === "live";
  return (
    <noscript>
      <div class="live-note">
        <p class="container live-note__inner">
          <strong>{live ? texts.liveLabel : texts.title}:</strong> <span>{stream.title}</span>
          {live ? null : (
            <>
              {" · "}
              <time datetime={stream.starts_at}>{formatLongDateTime(stream.starts_at)}</time>
            </>
          )}
          {" · "}
          <a href={LIVE_PATH}>{live ? texts.joinLabel : texts.pageLinkLabel}</a>
        </p>
      </div>
    </noscript>
  );
}

// ---------------------------------------------------------------------------------------------------
// Yayın sayfası

function PastLink(props: { href: string; label: string }) {
  return (
    <a class="link-arrow" href={props.href}>
      {props.label}
      <Icon name="arrow-right" />
    </a>
  );
}

export function LivePage(props: {
  config: AppConfig;
  texts: LiveTexts;
  stream: LiveStream | null;
  nowMs: number;
  pastHref: string;
  chat: { texts: ChatTexts; question: QuestionTexts; filter: ContentFilterData; reserved: string[] };
}) {
  const { config, texts, stream } = props;
  if (!stream) {
    return (
      <>
        <PageHead title={texts.title} narrow breadcrumb={[{ href: "/", label: "Ana sayfa" }, { label: texts.title }]} />
        <section class="section">
          <div class="container container--narrow">
            <EmptyState>
              <Markdown source={texts.emptyMd} top={2} />
              <p>
                <PastLink href={props.pastHref} label={texts.pastLabel} />
              </p>
            </EmptyState>
          </div>
        </section>
      </>
    );
  }

  return (
    <section class="section section--tight">
      <div class="container" data-live-page {...liveData(stream)}>
        <Breadcrumb items={[{ href: "/", label: "Ana sayfa" }, { label: texts.title }]} />
        <div class="live-layout">
          <div class="live-layout__main">
            <Player
              config={config}
              youtubeId={stream.source_id}
              title={stream.title}
              thumbnailKey={null}
              eager
              embed={{ src: LIVE_SOURCE.embedUrl(stream.source_id), watch: LIVE_SOURCE.watchUrl(stream.source_id) }}
            />
            <h1 class="live-layout__title">{stream.title}</h1>
            <p class="video-meta">
              <time datetime={stream.starts_at}>{formatLongDateTime(stream.starts_at)}</time>
            </p>
          </div>
          <aside class="live-layout__side" aria-label={texts.title}>
            <div class="live-status">
              <p class="live-status__head">{texts.title}</p>
              <div class="live-state live-status__body" data-live-state={viewState(stream, props.nowMs)}>
                <Clock stream={stream} texts={texts} nowMs={props.nowMs} class="live-status__clock" />
                <div class="live-state__on" aria-live="polite">
                  <p class="live-status__live" data-live-on>
                    <span class="live-dot" aria-hidden="true" />
                    {texts.liveLabel}
                  </p>
                </div>
                <div class="live-state__off" aria-live="polite">
                  <div data-live-off>
                    <p class="live-status__ended">{texts.endedLabel}</p>
                    <PastLink href={props.pastHref} label={texts.pastLabel} />
                  </div>
                </div>
              </div>
            </div>
            <ChatPanel
              config={config}
              texts={props.chat.texts}
              question={props.chat.question}
              streamId={stream.id}
              mode={stream.chat_mode}
              filter={props.chat.filter}
              reserved={props.chat.reserved}
            />
          </aside>
          <div class="live-layout__info">
            {stream.description_md ? <Markdown source={stream.description_md} top={2} /> : null}
            {texts.introMd ? <Markdown source={texts.introMd} top={2} /> : null}
            <p class="live-layout__past">
              <PastLink href={props.pastHref} label={texts.pastLabel} />
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
