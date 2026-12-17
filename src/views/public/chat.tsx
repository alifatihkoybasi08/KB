// Yayın sayfasındaki canlı sohbet bölümü. Sunucu yalnız bölümün iskeletini çizer: mesajlar ve izleyicinin durumu
// tarayıcıya sohbet bağlantısından gelir (src/client/chat.ts). Sayfa kenar önbelleğinde kalabildiği için
// iskelette kişiye özel bilgi yoktur; betik çalışmazsa yerinde bir not görünür.
//
// İskelet, sohbetin moduna göre yeni bir izleyicinin göreceği hâliyle çizilir (mesaj penceresi, mod notu,
// katılma formu): bağlantı kurulunca sayfa kaymaz. Bağlantı durumu mesaj penceresinin üstünde, akışın dışında
// görünür.
//
// Canlı soru kartı (src/client/live-question.ts) mesaj penceresinin içinde, mesajların altındadır ve soru gelene kadar
// gizlidir. Süreli soru setinde sorunun kapanmasına kalan süre kartın başlığının yanında görünür. Pencerenin yüksekliği
// sabittir: kart açılıp kapanınca mesaj listesi yalnız alttan kısalıp uzar, listenin üst kenarı ve sayfa kaymaz. Soru
// sayfaya bağlantıdan gelir; sayfanın HTML'inde soru (ve doğru şık) yoktur. Kart, biçimi değişince bu iskeletin
// kopyasıyla baştan çizilir; bu yüzden kartın doğrulama kutusu ve ekran okuyucu duyuruları kartın dışındadır.
//
// Yazılar panelden değişir (Sayfa metinleri → Canlı sohbet ve Canlı soru). Panelden eklenen yasaklı kelimeler
// tarayıcıya yalnız özet (cyrb53) olarak gider: tarayıcı gönderimden önce uyarır, asıl kararı sohbet odası verir.
import type { AppConfig } from "../../config.ts";
import type { Settings } from "../../lib/settings.ts";
import { CHAT_JOIN_ACTION } from "../../shared/chat.ts";
import type { ContentFilterData } from "../../shared/content-filter.ts";
import { LIMITS } from "../../shared/limits.ts";
import type { ChatMode } from "../../shared/live.ts";
import type { QuestionCardTexts } from "../../shared/live-question.ts";
import { Markdown } from "./components.tsx";

export type ChatTexts = Settings["chat"];
export type QuestionTexts = Settings["liveQuestion"];

/** Tarayıcının mesajlara yazdığı kısa etiketler. */
export interface ChatLabels {
  pending: string;
  rejected: string;
  badge: string;
  answer: string;
}

function Note(props: { name: string; text: string; shown?: boolean }) {
  return (
    <p class={`chat__note chat__note--${props.name}`} data-chat-note={props.name} hidden={!props.shown}>
      {props.text}
    </p>
  );
}

/** Canlı soru kartının iskeleti: soru, şıklar ve sonuçlar tarayıcıda yazılır. */
function QuestionCard(props: { texts: QuestionTexts }) {
  const { texts } = props;
  const cardTexts: QuestionCardTexts = {
    answered: texts.answeredText,
    closed: texts.closedText,
    correct: texts.correctLabel,
    mine: texts.mineLabel,
    total: texts.totalLabel,
    hide: texts.hideLabel,
    show: texts.showLabel,
  };
  return (
    <section
      class="chat-q"
      aria-labelledby="canli-soru-baslik"
      data-chat-q
      data-chat-q-texts={JSON.stringify(cardTexts)}
      hidden
    >
      <div class="chat-q__head">
        <h3 class="chat-q__title" id="canli-soru-baslik">
          {texts.title}
        </h3>
        {/* Geri sayım (süreli soru setinde, soru açıkken). Saniyede bir değiştiği için ekran okuyucuya
            kendiliğinden okunmaz (timer). */}
        <span class="chat-q__timer" role="timer" data-chat-q-timer hidden>
          <span class="chat-q__timer-label">{texts.timerLabel}</span>{" "}
          <span class="chat-q__clock" data-chat-q-clock>
            0:00
          </span>
        </span>
        <button
          class="chat-q__toggle"
          type="button"
          aria-expanded="true"
          aria-controls="canli-soru-icerik"
          data-chat-q-toggle
        >
          {texts.hideLabel}
        </button>
      </div>
      <div class="chat-q__body" id="canli-soru-icerik" data-chat-q-body>
        <p class="chat-q__text" data-chat-q-text />
        {/* Durum, toplam cevap sayısı ve hata sorunun hemen altında: sonuç kartın içinde kaysa da (uzun soru, dar
            ekran) görünür kalırlar. Durum ekran okuyucuya kartın dışındaki kalıcı bölgelerden duyurulur (ChatPanel). */}
        <div class="chat-q__meta">
          <p class="chat-q__status" data-chat-q-status hidden />
          <p class="chat-q__total" data-chat-q-total hidden />
        </div>
        <p class="field__error chat-q__error" id="canli-soru-hata" data-chat-q-error hidden />
        <ol class="chat-q__options" data-chat-q-options hidden />
        {/* Katılma formu kartın hemen altında (sohbetin alt bölümünde). */}
        <p class="chat-q__join" data-chat-q-join hidden>
          {texts.joinText}
        </p>
        <p class="chat-q__private" data-chat-q-private hidden>
          {texts.privateText}
        </p>
        <form class="chat-q__form" method="post" novalidate data-chat-q-form hidden>
          <label class="visually-hidden" for="canli-soru-cevap">
            Cevabın
          </label>
          <textarea
            class="textarea chat-q__input"
            id="canli-soru-cevap"
            name="cevap"
            rows={2}
            maxlength={LIMITS.chat.messageMax}
            placeholder={texts.placeholder}
            aria-describedby="canli-soru-hata"
          />
          <div class="chat-q__row">
            <span class="counter" data-chat-q-count>
              0 / {LIMITS.chat.messageMax}
            </span>
            <button class="button button--small" type="submit">
              {texts.sendLabel}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

export function ChatPanel(props: {
  config: AppConfig;
  texts: ChatTexts;
  /** Canlı soru kartının yazıları. */
  question: QuestionTexts;
  streamId: number;
  /** Sayfa çizilirkenki sohbet modu: iskelet buna göre çizilir (bağlantı gelince sayfa kaymasın). */
  mode: ChatMode;
  /** Panelden eklenen yasaklı kelimelerin özetleri. */
  filter: ContentFilterData;
  /** İzleyicilerin alamayacağı adlar (yönetici adı, sitenin adı). */
  reserved: string[];
}) {
  const { texts } = props;
  const siteKey = props.config.turnstile.mode === "off" ? "" : props.config.turnstile.siteKey;
  const labels: ChatLabels = {
    pending: texts.pendingLabel,
    rejected: texts.rejectedLabel,
    badge: texts.adminBadge,
    answer: props.question.chatLabel,
  };
  const writable = props.mode === "open" || props.mode === "approval";
  return (
    <section
      class="chat"
      aria-labelledby="sohbet-baslik"
      data-chat
      data-chat-stream={String(props.streamId)}
      data-chat-sitekey={siteKey}
      data-chat-action={CHAT_JOIN_ACTION}
      data-chat-filter={JSON.stringify(props.filter)}
      data-chat-reserved={JSON.stringify(props.reserved)}
      data-chat-labels={JSON.stringify(labels)}
    >
      <h2 class="chat__head" id="sohbet-baslik">
        {texts.title}
      </h2>
      <div class="chat__body">
        <div class="chat__window">
          <div class="chat__feed">
            <ol class="chat__list" role="log" aria-label="Sohbet mesajları" tabindex={0} data-chat-list />
            <p class="chat__empty" data-chat-empty hidden>
              {texts.emptyText}
            </p>
            <p class="chat__status" role="status" data-chat-status hidden>
              Sohbete bağlanılıyor…
            </p>
          </div>
          {/* Canlı sorunun bot doğrulaması: yalnız ziyaretçinin bir şey yapması gerekirse görünür. */}
          <div class="chat-q__check" data-chat-q-turnstile hidden />
          <QuestionCard texts={props.question} />
          <p class="visually-hidden" role="status" data-chat-q-say />
          <p class="visually-hidden" role="alert" data-chat-q-alert />
        </div>
        <div class="chat__foot" data-chat-foot>
          <Note name="closed" text={texts.closedText} shown={props.mode === "closed"} />
          <Note name="admins" text={texts.adminsText} shown={props.mode === "admins"} />
          <Note name="approval" text={texts.approvalText} shown={props.mode === "approval"} />
          <Note name="blocked" text={texts.blockedText} />
          <Note name="ended" text={texts.endedText} />
          <form class="chat-join" method="post" novalidate data-chat-join hidden={!writable}>
            <label class="field__label" for="sohbet-takma-ad">
              {texts.nicknameLabel}
            </label>
            <div class="chat-join__row">
              <input
                class="input chat-join__input"
                id="sohbet-takma-ad"
                name="takma_ad"
                type="text"
                minlength={LIMITS.chat.nicknameMin}
                maxlength={LIMITS.chat.nicknameMax}
                autocomplete="nickname"
                autocapitalize="off"
                spellcheck={false}
                required
                aria-describedby="sohbet-takma-ad-hata"
              />
              <button class="button button--small chat-join__button" type="submit">
                {texts.joinLabel}
              </button>
            </div>
            <div class="chat-join__check" data-chat-turnstile hidden />
            <p class="field__error" id="sohbet-takma-ad-hata" role="alert" data-chat-join-error hidden />
            {texts.joinNoteMd ? <Markdown source={texts.joinNoteMd} top={3} class="chat-join__note" /> : null}
          </form>
          <form class="chat-compose" method="post" novalidate data-chat-compose hidden>
            <p class="chat-compose__me">
              {texts.nicknameLabel}: <strong data-chat-me />
            </p>
            <label class="visually-hidden" for="sohbet-mesaj">
              Mesaj
            </label>
            <textarea
              class="textarea chat-compose__text"
              id="sohbet-mesaj"
              name="mesaj"
              rows={2}
              maxlength={LIMITS.chat.messageMax}
              placeholder={texts.placeholder}
              aria-describedby="sohbet-mesaj-uyari"
              data-chat-text
            />
            <div class="chat-compose__row">
              <span class="counter" data-chat-count>
                0 / {LIMITS.chat.messageMax}
              </span>
              <button class="button button--small" type="submit" data-chat-send>
                {texts.sendLabel}
              </button>
            </div>
            <p class="field__error chat-compose__warn" id="sohbet-mesaj-uyari" role="alert" data-chat-warn hidden />
          </form>
        </div>
        <noscript>
          <p class="chat__note">Sohbeti görmek ve sohbete yazmak için tarayıcında JavaScript açık olmalı.</p>
        </noscript>
        {texts.rulesMd ? (
          <details class="chat__rules">
            <summary>{texts.rulesTitle}</summary>
            <Markdown source={texts.rulesMd} top={3} class="chat__rules-body" />
          </details>
        ) : null}
      </div>
    </section>
  );
}
