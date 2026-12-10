// Panelde canlı sohbet (moderasyon) ekranı: /yonetim/canli-sohbet/<yayın>.
//
// Sayfa odanın o anki durumuyla çizilir ve betik olmadan da kullanılır: her işlem (onayla, reddet, sil, engelle,
// engeli kaldır, mod değiştir, temizle, yönetici olarak yaz) ayrı bir form gönderimidir. Betik çalışınca
// (src/client/moderation.ts) ekran yönetici bağlantısıyla canlı güncellenir ve formlar sayfa yenilenmeden gider.
// Yeni gelen öğeler sayfadaki şablonlardan (<template>) çoğaltılır; satır içi betik yoktur.
import type { RoomSnapshot } from "../../chat/room.ts";
import type { LiveStream } from "../../data/live.ts";
import type { LiveQuestion } from "../../data/live-questions.ts";
import type { SetSummary } from "../../data/question-sets.ts";
import { formatLongDateTime, formatTime } from "../../lib/format.ts";
import type { ChatBlock, ChatMessage } from "../../shared/chat.ts";
import { LIMITS } from "../../shared/limits.ts";
import { CHAT_MODE_LABELS, CHAT_MODES, type ChatMode, LIVE_PATH, LIVE_STATUS_LABELS } from "../../shared/live.ts";
import { CsrfField, StatusBadge } from "./layout.tsx";
import { ChatQuestionCard } from "./live-questions.tsx";
import { RunBlock } from "./question-sets.tsx";

const STATUS_LABELS: Record<string, string> = LIVE_STATUS_LABELS;
const ENDED_TEXT = "Yayın bitti; sohbet kapandı. Mesajlar ve engeller en çok 24 saat sonra kendiliğinden silinir.";

const MODE_HINTS: Record<ChatMode, string> = {
  closed: "Kimse yazamaz; yazılmış mesajlar görünmeye devam eder.",
  admins: "Yalnız siz (bu ekrandan) yazarsınız; izleyiciler okur.",
  approval: "İzleyicinin mesajı onayınızdan sonra herkese görünür; yazan “onay bekliyor” görür.",
  open: "Kurallardan (yasaklı kelime, bağlantı, uzunluk, yavaş mod) geçen mesaj hemen görünür.",
};

export function chatBase(streamId: number): string {
  return `/yonetim/canli-sohbet/${streamId}`;
}

function ActionForm(props: {
  base: string;
  action: string;
  csrf: string;
  field: string;
  value: number | string;
  label: string;
  class: string;
  confirm?: string;
}) {
  return (
    <form
      method="post"
      action={`${props.base}/${props.action}`}
      class="inline-form"
      data-mod-form
      data-confirm={props.confirm}
    >
      <CsrfField token={props.csrf} />
      <input type="hidden" name={props.field} value={String(props.value)} data-mod-value />
      <button class={props.class} type="submit">
        {props.label}
      </button>
    </form>
  );
}

const BLOCK_CONFIRM =
  "Bu izleyici bu yayının sohbetinde engellenecek ve bütün mesajları silinecek. Engel en çok 24 saat sürer. Emin misiniz?";

/** Mesaj bir canlı soruya cevapsa küçük etiket ("Soruya cevap"). */
function AnswerTag(props: { label: string; shown: boolean }) {
  return (
    <span class="badge mod-msg__answer" data-mod-answer hidden={!props.shown}>
      {props.label}
    </span>
  );
}

/** Sohbetteki bir mesaj (akışta). Yönetici mesajı engellenemez. */
export function FeedItem(props: {
  base: string;
  csrf: string;
  message: ChatMessage | null;
  badge: string;
  answerLabel: string;
}) {
  const m = props.message;
  const admin = Boolean(m?.a);
  return (
    <li
      class={admin ? "mod-msg mod-msg--admin" : "mod-msg"}
      data-id={m ? String(m.id) : ""}
      data-q={m?.q === undefined ? "" : String(m.q)}
    >
      <div class="mod-msg__body">
        <p class="mod-msg__meta">
          <strong class="mod-msg__nick" data-mod-nick>
            {m?.n ?? ""}
          </strong>
          <span class="badge mod-msg__badge" data-mod-badge hidden={!admin}>
            {props.badge}
          </span>
          <AnswerTag label={props.answerLabel} shown={Boolean(m?.r)} />
          <time class="mod-msg__time" data-mod-time>
            {m ? formatTime(m.at) : ""}
          </time>
        </p>
        <p class="mod-msg__text" data-mod-text>
          {m?.b ?? ""}
        </p>
      </div>
      <div class="mod-msg__actions">
        <ActionForm
          base={props.base}
          action="sil"
          csrf={props.csrf}
          field="mesaj"
          value={m?.id ?? ""}
          label="Sil"
          class="link-button"
        />
        <span class="mod-msg__block" data-mod-block hidden={admin}>
          <ActionForm
            base={props.base}
            action="engelle"
            csrf={props.csrf}
            field="mesaj"
            value={m?.id ?? ""}
            label="Engelle"
            class="link-button mod-danger"
            confirm={BLOCK_CONFIRM}
          />
        </span>
      </div>
    </li>
  );
}

/** Onay kuyruğundaki mesaj. */
export function QueueItem(props: { base: string; csrf: string; message: ChatMessage | null; answerLabel: string }) {
  const m = props.message;
  return (
    <li class="mod-msg mod-msg--queued" data-id={m ? String(m.id) : ""}>
      <div class="mod-msg__body">
        <p class="mod-msg__meta">
          <strong class="mod-msg__nick" data-mod-nick>
            {m?.n ?? ""}
          </strong>
          <AnswerTag label={props.answerLabel} shown={Boolean(m?.r)} />
          <time class="mod-msg__time" data-mod-time>
            {m ? formatTime(m.at) : ""}
          </time>
        </p>
        <p class="mod-msg__text" data-mod-text>
          {m?.b ?? ""}
        </p>
      </div>
      <div class="mod-msg__actions mod-msg__actions--queue">
        <ActionForm
          base={props.base}
          action="onayla"
          csrf={props.csrf}
          field="mesaj"
          value={m?.id ?? ""}
          label="Onayla"
          class="button button--navy button--small"
        />
        <ActionForm
          base={props.base}
          action="reddet"
          csrf={props.csrf}
          field="mesaj"
          value={m?.id ?? ""}
          label="Reddet"
          class="button button--outline button--small"
        />
        <ActionForm
          base={props.base}
          action="engelle"
          csrf={props.csrf}
          field="mesaj"
          value={m?.id ?? ""}
          label="Engelle"
          class="link-button mod-danger"
          confirm={BLOCK_CONFIRM}
        />
      </div>
    </li>
  );
}

export function BlockItem(props: { base: string; csrf: string; block: ChatBlock | null }) {
  const b = props.block;
  return (
    <li class="mod-block" data-id={b ? String(b.id) : ""}>
      <span>
        <strong data-mod-nick>{b?.n ?? ""}</strong>{" "}
        <span class="mod-msg__time" data-mod-time>
          {b ? formatTime(b.at) : ""}
        </span>
      </span>
      <ActionForm
        base={props.base}
        action="engel-kaldir"
        csrf={props.csrf}
        field="engel"
        value={b?.id ?? ""}
        label="Engeli kaldır"
        class="link-button"
      />
    </li>
  );
}

export function ChatModerationPage(props: {
  csrf: string;
  stream: LiveStream;
  snapshot: RoomSnapshot;
  adminName: string;
  badge: string;
  /** Soruya cevap olan mesajların etiketi (Sayfa metinleri → Canlı soru). */
  answerLabel: string;
  /** Yayının taslak soruları (Canlı soru kartında "Yayınla"). */
  drafts: LiveQuestion[];
  /** Sırayla verilebilecek soru setleri (Canlı soru kartında "Sırayla ver"). */
  sets: SetSummary[];
  ended: boolean;
}) {
  const { stream, snapshot, csrf } = props;
  const base = chatBase(stream.id);
  const writable = !props.ended && snapshot.mode !== "closed";
  return (
    <div
      class="mod"
      data-mod
      data-mod-stream={String(stream.id)}
      data-mod-socket={`${base}/baglan`}
      data-mod-ended={props.ended ? "1" : undefined}
    >
      <p class="mod__summary">
        <strong>{stream.title}</strong>
        <span>{formatLongDateTime(stream.starts_at)}</span>
        <span data-mod-stream-status>
          <StatusBadge status={stream.status} label={STATUS_LABELS[stream.status] ?? stream.status} />
        </span>
        <a href={LIVE_PATH} target="_blank" rel="noopener">
          Yayın sayfasını aç
        </a>
        <a href={`/yonetim/icerik/canli-yayinlar/${stream.id}`}>Yayının kaydı</a>
      </p>
      <p class="mod__status" data-mod-status data-ended-text={ENDED_TEXT}>
        {props.ended ? ENDED_TEXT : `Bağlı izleyici: ${snapshot.viewers}`}
      </p>
      <p class="flash mod__notice" role="status" data-mod-notice hidden />

      <div class="mod-layout">
        <section class="card mod-feed" aria-labelledby="mod-akis-baslik">
          <h2 class="card__title" id="mod-akis-baslik">
            Mesajlar
          </h2>
          <ol class="mod-list mod-feed__list" aria-live="polite" data-mod-feed>
            {snapshot.messages.map((message) => (
              <FeedItem base={base} csrf={csrf} message={message} badge={props.badge} answerLabel={props.answerLabel} />
            ))}
          </ol>
          <p class="mod-empty" data-mod-feed-empty hidden={snapshot.messages.length > 0}>
            Henüz görünen mesaj yok.
          </p>
          <form method="post" action={`${base}/yaz`} class="mod-write" data-mod-form data-mod-write hidden={!writable}>
            <CsrfField token={csrf} />
            <label class="field__label" for="mod-yaz">
              {props.adminName} olarak yaz
            </label>
            <textarea
              class="textarea mod-write__text"
              id="mod-yaz"
              name="mesaj"
              rows={2}
              maxlength={LIMITS.chat.messageMax}
              required
              data-counter={String(LIMITS.chat.messageMax)}
            />
            <div class="form-actions">
              <button class="button button--navy" type="submit">
                Gönder
              </button>
              <span class="field__hint">Mesajınız “{props.badge}” rozetiyle görünür.</span>
            </div>
          </form>
          <p class="field__hint mod-write__note" data-mod-write-note="closed" hidden={props.ended || writable}>
            Sohbet modu “{CHAT_MODE_LABELS.closed}” iken siz de yazamazsınız; yazmak için modu değiştirin.
          </p>
          <p class="field__hint mod-write__note" data-mod-write-note="ended" hidden={!props.ended}>
            Yayın bittiği için sohbete yazılamaz.
          </p>
        </section>

        <div class="mod-side">
          <ChatQuestionCard
            csrf={csrf}
            streamId={stream.id}
            question={snapshot.question}
            answers={snapshot.answers}
            drafts={props.drafts}
            ended={props.ended}
            running={snapshot.run !== null}
            runBlock={
              <RunBlock
                csrf={csrf}
                streamId={stream.id}
                run={snapshot.run}
                sets={props.sets}
                ended={props.ended}
                anyOpen={snapshot.question?.st === "open"}
              />
            }
          />

          <section class="card mod-queue" aria-labelledby="mod-kuyruk-baslik">
            <h2 class="card__title" id="mod-kuyruk-baslik">
              Onay kuyruğu{" "}
              <span
                class={snapshot.queue.length > 0 ? "count mod-count" : "count mod-count mod-count--zero"}
                data-mod-queue-count
              >
                {String(snapshot.queue.length)}
              </span>
            </h2>
            <ol class="mod-list" aria-live="polite" data-mod-queue>
              {snapshot.queue.map((message) => (
                <QueueItem base={base} csrf={csrf} message={message} answerLabel={props.answerLabel} />
              ))}
            </ol>
            <p class="mod-empty" data-mod-queue-empty hidden={snapshot.queue.length > 0}>
              Onay bekleyen mesaj yok.
            </p>
          </section>

          <section class="card mod-modes-card" aria-labelledby="mod-mod-baslik">
            <h2 class="card__title" id="mod-mod-baslik">
              Sohbet modu
            </h2>
            <form method="post" action={`${base}/ayarlar`} class="form mod-settings" data-mod-form data-mod-settings>
              <CsrfField token={csrf} />
              <input type="hidden" name="surum" value={snapshot.version} data-mod-version />
              <fieldset class="mod-modes">
                <legend class="visually-hidden">Sohbet modu</legend>
                {CHAT_MODES.map((mode) => (
                  <label class="mod-mode">
                    <input type="radio" name="mod" value={mode} checked={snapshot.mode === mode} />
                    <span>
                      <strong>{CHAT_MODE_LABELS[mode]}</strong>
                      <span class="field__hint">{MODE_HINTS[mode]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div class="field">
                <label class="field__label" for="mod-yavas">
                  Yavaş mod (saniye)
                </label>
                <input
                  class="input mod-settings__slow"
                  id="mod-yavas"
                  name="yavas"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  max="600"
                  value={String(snapshot.slow)}
                />
                <p class="field__hint">Bir izleyicinin iki mesajı arasındaki en kısa süre. 0: kapalı.</p>
              </div>
              <div class="form-actions">
                <button class="button button--navy" type="submit" disabled={props.ended}>
                  Kaydet
                </button>
                <span class="field__hint" data-mod-settings-note />
              </div>
            </form>
          </section>

          <section class="card mod-blocks" aria-labelledby="mod-engel-baslik">
            <h2 class="card__title" id="mod-engel-baslik">
              Engellenenler
            </h2>
            <ul class="mod-list" data-mod-blocks>
              {snapshot.blocks.map((block) => (
                <BlockItem base={base} csrf={csrf} block={block} />
              ))}
            </ul>
            <p class="mod-empty" data-mod-blocks-empty hidden={snapshot.blocks.length > 0}>
              Engellenen izleyici yok.
            </p>
            <p class="field__hint">Engel yalnız bu yayının sohbetinde geçerlidir ve en çok 24 saat sürer.</p>
          </section>

          <section class="danger-zone mod-clear" aria-labelledby="mod-temizle-baslik">
            <h2 class="form-section__title" id="mod-temizle-baslik">
              Sohbeti temizle
            </h2>
            <p class="field__hint">
              Görünen ve onay bekleyen bütün mesajlar silinir; izleyicilerin ekranından da kalkar.
            </p>
            <form
              method="post"
              action={`${base}/temizle`}
              data-mod-form
              data-confirm="Sohbetteki bütün mesajlar silinecek. Bu işlem geri alınamaz. Emin misiniz?"
            >
              <CsrfField token={csrf} />
              <button class="button button--danger button--small" type="submit">
                Sohbeti temizle
              </button>
            </form>
          </section>
        </div>
      </div>

      <template data-mod-template="feed">
        <FeedItem base={base} csrf={csrf} message={null} badge={props.badge} answerLabel={props.answerLabel} />
      </template>
      <template data-mod-template="queue">
        <QueueItem base={base} csrf={csrf} message={null} answerLabel={props.answerLabel} />
      </template>
      <template data-mod-template="block">
        <BlockItem base={base} csrf={csrf} block={null} />
      </template>
    </div>
  );
}

/** Planlanmış ya da süren yayın yokken. */
export function ChatModerationEmpty() {
  return (
    <div class="empty">
      <p>Şu an planlanmış ya da süren bir canlı yayın yok.</p>
      <p>
        <a href="/yonetim/icerik/canli-yayinlar">Canlı yayınlar</a> bölümünden yeni bir yayın planlayabilirsiniz.
      </p>
    </div>
  );
}
