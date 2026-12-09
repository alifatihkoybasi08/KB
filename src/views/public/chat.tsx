// Yayın sayfasındaki canlı sohbet bölümü. Sunucu yalnız bölümün iskeletini çizer: mesajlar ve izleyicinin durumu
// tarayıcıya sohbet bağlantısından gelir (src/client/chat.ts). Sayfa kenar önbelleğinde kalabildiği için
// iskelette kişiye özel bilgi yoktur; betik çalışmazsa yerinde bir not görünür.
//
// İskelet, sohbetin moduna göre yeni bir izleyicinin göreceği hâliyle çizilir (mesaj penceresi, mod notu,
// katılma formu): bağlantı kurulunca sayfa kaymaz. Bağlantı durumu mesaj penceresinin üstünde, akışın dışında
// görünür.
//
// Yazılar panelden değişir (Sayfa metinleri → Canlı sohbet). Panelden eklenen yasaklı kelimeler tarayıcıya
// yalnız özet (cyrb53) olarak gider: tarayıcı gönderimden önce uyarır, asıl kararı sohbet odası verir.
import type { AppConfig } from "../../config.ts";
import type { Settings } from "../../lib/settings.ts";
import { CHAT_JOIN_ACTION } from "../../shared/chat.ts";
import type { ContentFilterData } from "../../shared/content-filter.ts";
import { LIMITS } from "../../shared/limits.ts";
import type { ChatMode } from "../../shared/live.ts";
import { Markdown } from "./components.tsx";

export type ChatTexts = Settings["chat"];

/** Tarayıcının mesajlara yazdığı kısa etiketler. */
export interface ChatLabels {
  pending: string;
  rejected: string;
  badge: string;
}

function Note(props: { name: string; text: string; shown?: boolean }) {
  return (
    <p class={`chat__note chat__note--${props.name}`} data-chat-note={props.name} hidden={!props.shown}>
      {props.text}
    </p>
  );
}

export function ChatPanel(props: {
  config: AppConfig;
  texts: ChatTexts;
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
  const labels: ChatLabels = { pending: texts.pendingLabel, rejected: texts.rejectedLabel, badge: texts.adminBadge };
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
          <ol class="chat__list" role="log" aria-label="Sohbet mesajları" tabindex={0} data-chat-list />
          <p class="chat__empty" data-chat-empty hidden>
            {texts.emptyText}
          </p>
          <p class="chat__status" role="status" data-chat-status hidden>
            Sohbete bağlanılıyor…
          </p>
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
            {texts.joinNoteMd ? <Markdown source={texts.joinNoteMd} class="chat-join__note" /> : null}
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
            <Markdown source={texts.rulesMd} class="chat__rules-body" />
          </details>
        ) : null}
      </div>
    </section>
  );
}
