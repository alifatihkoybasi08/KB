// Panelde canlı yayın kaydının düzenleme ekranındaki ek bölüm: yayının güncel durumu ve "Yayını bitir".
import { formatDateTime } from "../../lib/format.ts";
import { LIVE_STATUS_LABELS } from "../../shared/live.ts";
import { CsrfField, StatusBadge } from "./layout.tsx";

const STATUS_LABELS: Record<string, string> = LIVE_STATUS_LABELS;

function timeOrDash(value: unknown): string {
  return typeof value === "string" && value ? formatDateTime(value) : "—";
}

export function LiveStreamActions(props: { csrf: string; row: Record<string, unknown>; canCheck: boolean }) {
  const { row } = props;
  const status = String(row.status ?? "");
  const checkedAt = typeof row.checked_at === "string" && row.checked_at ? row.checked_at : null;
  return (
    <section class="form-section live-actions" aria-labelledby="yayin-durumu-baslik">
      <h2 class="form-section__title" id="yayin-durumu-baslik">
        Yayının durumu
      </h2>
      <dl class="meta-list">
        <dt>Durum</dt>
        <dd>
          <StatusBadge status={status} label={STATUS_LABELS[status] ?? status} />
        </dd>
        <dt>Başladı</dt>
        <dd>{timeOrDash(row.live_at)}</dd>
        <dt>Bitti</dt>
        <dd>{timeOrDash(row.ended_at)}</dd>
        <dt>YouTube denetimi</dt>
        <dd>
          {props.canCheck
            ? checkedAt
              ? `En son ${formatDateTime(checkedAt)}`
              : "Yayın saatinden 15 dakika önce başlar, dakikada bir yapılır."
            : "YouTube anahtarı tanımlı olmadığı için yapılmıyor. Yayın bitince aşağıdaki düğmeyle bitirin; bitirilmezse başlangıçtan 12 saat sonra kendiliğinden biter."}
        </dd>
      </dl>
      <p>
        <a class="button button--navy button--small" href={`/yonetim/canli-sohbet/${String(row.id)}`}>
          Canlı sohbeti yönet
        </a>
      </p>
      {status !== "ended" ? (
        <form
          method="post"
          action={`/yonetim/icerik/canli-yayinlar/${String(row.id)}/bitir`}
          data-confirm="Yayın bitmiş sayılacak; ana sayfadaki geri sayım penceresi ve yayın sayfasındaki sayaç kalkacak. Emin misiniz?"
        >
          <CsrfField token={props.csrf} />
          <button class="button button--outline button--small" type="submit">
            Yayını bitir
          </button>
        </form>
      ) : null}
    </section>
  );
}
