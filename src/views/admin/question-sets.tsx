// Panelde soru setleri: setin kaydındaki "Setin soruları" bölümü, set sorusunun kaydındaki bağlantılar ve Canlı
// sohbet ekranının "Canlı soru" kartındaki set bölümü (seti seçip sırayla verme, süren setin durumu ve düğmeleri).
// Kartın set bölümü yönetici bağlantısıyla canlı güncellenir (src/client/moderation-question.ts).
import type { SetItem, SetSummary } from "../../data/question-sets.ts";
import { QUESTION_KIND_LABELS } from "../../shared/live-question.ts";
import {
  itemToQuestion,
  type RunView,
  runPositionText,
  runStateText,
  setTimingLabel,
} from "../../shared/question-sets.ts";
import { CsrfField } from "./layout.tsx";
import { QuestionOptions } from "./live-questions.tsx";

const SETS_PATH = "/yonetim/icerik/soru-setleri";
const ITEMS_PATH = "/yonetim/icerik/set-sorulari";

/** Süren setin panel işlemlerinin adresi: <taban>/baslat, sonraki, duraklat, devam, bitir. */
export function runBase(streamId: number): string {
  return `/yonetim/icerik/canli-yayinlar/${streamId}/soru-seti`;
}

export const START_CONFIRM = "Yayındaki soru kapanacak ve setin ilk sorusu izleyicilere gösterilecek. Emin misiniz?";
export const STOP_CONFIRM =
  "Set bitecek: sıradaki sorular verilmez. Yayındaki soru açık kalır, isterseniz kapatabilirsiniz. Emin misiniz?";

// ---------------------------------------------------------------------------------------------------
// Setin ve set sorusunun kaydı

/** Setin kaydının altındaki bölüm: setin soruları, yayında verilecekleri sırayla. */
export function SetItemsSection(props: { setId: number; items: SetItem[] }) {
  return (
    <section class="form-section live-questions" aria-labelledby="set-sorulari-baslik" id="set-sorulari">
      <h2 class="form-section__title" id="set-sorulari-baslik">
        Setin soruları
      </h2>
      <p class="field__hint">
        Yayında bu sırayla verilir. Sırayı her sorunun “Sıra” alanından değiştirebilirsiniz; hepsi 0 ise eklendikleri
        sırayla verilir.
      </p>
      {props.items.length === 0 ? (
        <p class="q-empty">Henüz soru yok.</p>
      ) : (
        <ol class="q-list">
          {props.items.map((item, index) => {
            const value = itemToQuestion(item);
            const kind = item.kind === "open" ? "open" : "choice";
            return (
              <li class="q-item" id={`set-sorusu-${item.id}`}>
                <p class="q-item__head">
                  <span class="q-item__kind">
                    {index + 1}. {QUESTION_KIND_LABELS[kind]}
                  </span>
                  {value ? null : <span class="badge badge--draft">Eksik: yayında atlanır</span>}
                </p>
                <p class="q-item__body">{item.body}</p>
                {value && value.kind === "choice" ? (
                  <QuestionOptions options={value.options} correct={value.correct} tally={null} />
                ) : null}
                <div class="q-item__actions">
                  <a class="button button--outline button--small" href={`${ITEMS_PATH}/${item.id}`}>
                    Düzenle
                  </a>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p>
        <a class="button button--small" href={`${ITEMS_PATH}/yeni?set=${props.setId}`}>
          Bu sete soru ekle
        </a>
      </p>
    </section>
  );
}

/**
 * Set sorusunun kaydının altındaki bölüm: aynı sete yeni soru, setin bütün soruları. Formun kaydet düğmelerinden
 * ayrı durur (formdan sonraki diğer bölümler gibi).
 */
export function SetItemLinks(props: { setId: number; setName?: string | undefined }) {
  return (
    <section class="form-section set-links" aria-labelledby="set-baglantilari-baslik">
      <h2 class="form-section__title" id="set-baglantilari-baslik">
        {props.setName ? `Set: ${props.setName}` : "Set"}
      </h2>
      <div class="button-row">
        <a class="button button--small" href={`${ITEMS_PATH}/yeni?set=${props.setId}`}>
          Aynı sete yeni soru ekle
        </a>
        <a class="button button--outline button--small" href={`${SETS_PATH}/${props.setId}#set-sorulari`}>
          Setin bütün soruları
        </a>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------
// Canlı sohbet ekranı

function RunForm(props: {
  base: string;
  action: "sonraki" | "duraklat" | "devam" | "bitir";
  csrf: string;
  label: string;
  class: string;
  hidden: boolean;
  version?: string;
  confirm?: string;
}) {
  return (
    <form
      method="post"
      action={`${props.base}/${props.action}`}
      class="inline-form"
      data-mod-form
      data-mod-run-action={props.action}
      data-confirm={props.confirm}
      hidden={props.hidden}
    >
      <CsrfField token={props.csrf} />
      {props.version !== undefined ? (
        <input type="hidden" name="surum" value={props.version} data-mod-run-version />
      ) : null}
      <button class={props.class} type="submit">
        {props.label}
      </button>
    </form>
  );
}

/** "Sırayla ver" listesindeki setin yazısı: "Paragraf soruları (10 soru, düğmeyle)". */
export function setOptionLabel(set: SetSummary): string {
  const timing = setTimingLabel(set.questionSeconds, set.resultSeconds);
  return `${set.name} (${set.count} soru, ${timing.charAt(0).toLocaleLowerCase("tr")}${timing.slice(1)})`;
}

/**
 * Canlı soru kartındaki set bölümü. Set yokken hazır setlerden biri seçilip "Sırayla ver"e basılır; set sürerken
 * setin adı, sorunun sırası, kalan süre ve düğmeler görünür. ended: yayın bitti (set başlatılamaz).
 */
export function RunBlock(props: {
  csrf: string;
  streamId: number;
  run: RunView | null;
  sets: SetSummary[];
  ended: boolean;
  /** Yayında açık soru var: "Sırayla ver" onay sorar. */
  anyOpen: boolean;
}) {
  const { run, csrf } = props;
  const base = runBase(props.streamId);
  const last = run ? run.p >= run.of : false;
  return (
    <div
      class="mod-run"
      data-mod-run
      data-mod-run-start-confirm={START_CONFIRM}
      data-mod-run-initial={run ? JSON.stringify(run) : undefined}
    >
      <h3 class="mod-q__subtitle">Soru seti</h3>
      <div class="mod-run__live" data-mod-run-live hidden={!run}>
        <p class="mod-run__head">
          <strong class="mod-run__name" data-mod-run-name>
            {run?.n ?? ""}
          </strong>
          <span class="mod-run__pos" data-mod-run-pos>
            {run ? runPositionText(run) : ""}
          </span>
        </p>
        <p class="mod-run__state" data-mod-run-state>
          {run ? runStateText(run, run.left) : ""}
        </p>
        <div class="mod-run__actions">
          <RunForm
            base={base}
            action="sonraki"
            csrf={csrf}
            label="Sıradaki soru"
            class="button button--navy button--small"
            version={run?.v ?? ""}
            hidden={!run || last}
          />
          <RunForm
            base={base}
            action="duraklat"
            csrf={csrf}
            label="Duraklat"
            class="button button--outline button--small"
            hidden={!run || run.qs === null || run.pz}
          />
          <RunForm
            base={base}
            action="devam"
            csrf={csrf}
            label="Devam et"
            class="button button--outline button--small"
            hidden={!run?.pz}
          />
          <RunForm
            base={base}
            action="bitir"
            csrf={csrf}
            label="Seti bitir"
            class="link-button mod-danger"
            confirm={STOP_CONFIRM}
            hidden={!run}
          />
        </div>
      </div>
      <form
        method="post"
        action={`${base}/baslat`}
        class="mod-run__start"
        data-mod-form
        data-mod-run-action="baslat"
        data-mod-run-start
        data-confirm={props.anyOpen ? START_CONFIRM : undefined}
        hidden={run !== null || props.ended || props.sets.length === 0}
      >
        <CsrfField token={csrf} />
        <label class="visually-hidden" for="mod-soru-seti">
          Hazır set
        </label>
        <div class="mod-run__pick">
          <select class="select" id="mod-soru-seti" name="set" required>
            {props.sets.map((set) => (
              <option value={String(set.id)}>{setOptionLabel(set)}</option>
            ))}
          </select>
          <button class="button button--navy button--small" type="submit">
            Sırayla ver
          </button>
        </div>
      </form>
      <p class="mod-empty" data-mod-run-empty hidden={run !== null || props.ended || props.sets.length > 0}>
        Hazır set yok. Setleri <a href={SETS_PATH}>Canlı yayın → Soru setleri</a> bölümünde hazırlarsınız.
      </p>
      <p class="field__hint" data-mod-run-note hidden={!run}>
        Set sürerken hazır sorular yayınlanamaz; önce seti bitirin.
      </p>
    </div>
  );
}
