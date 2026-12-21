// Panelde Kendini Dene sorusunun düzenleme ekranındaki istatistik bölümü: toplam cevap, şık başına sayılar ve yüzdeler,
// doğru cevap oranı, sitedeki yeri ve istatistiği sıfırlama. Sonuç çubukları canlı sorudaki gibi <progress> öğesidir
// (satır içi stil gerekmez); yüzde ve sayı metin olarak yazılır.
import { stripUnderline } from "../../shared/markup.ts";
import {
  COUNT_COLUMNS,
  filledOptions,
  isQuizLetter,
  OPTION_COLUMNS,
  parseAccepted,
  QUIZ_LETTERS,
  type QuizCountsRow,
  quizNumber,
  quizStatsSummary,
  sharePercents,
} from "../../shared/quiz.ts";
import { ExternalLabel } from "../public/components.tsx";
import { CsrfField } from "./layout.tsx";

export const QUIZ_RESET_CONFIRM =
  "Bu sorunun bütün cevap sayıları sıfırlanacak ve geri alınamaz. Ziyaretçilerin bundan sonraki cevapları yeniden sayılır. Emin misiniz?";

export function quizResetPath(id: number): string {
  return `/yonetim/icerik/kendini-dene/${id}/istatistigi-sifirla`;
}

export function QuizStatsSection(props: {
  csrf: string;
  row: Record<string, unknown>;
  /** Soru sitede görünüyorsa kategorinin sayfasındaki yeri. */
  publicUrl: string | null;
}) {
  const row = props.row as unknown as QuizCountsRow & { id: number };
  const summary = quizStatsSummary(row);
  const options = filledOptions(OPTION_COLUMNS.map((column) => String(row[column] ?? "")));
  const counts = COUNT_COLUMNS.slice(0, options.length).map((column) => Number(row[column]) || 0);
  const percents = sharePercents(counts);
  const correct = isQuizLetter(row.correct) ? QUIZ_LETTERS.indexOf(row.correct) : -1;
  return (
    <section class="form-section quiz-stats" id="istatistik" aria-labelledby="istatistik-baslik">
      <h2 class="form-section__title" id="istatistik-baslik">
        İstatistik
      </h2>
      <dl class="meta-list">
        <dt>Toplam cevap</dt>
        <dd>{quizNumber(summary.total)}</dd>
        <dt>Doğru cevap oranı</dt>
        <dd>
          {summary.correctRate === null
            ? row.kind === "text" && parseAccepted(String(row.accepted ?? "")).length === 0
              ? "Kabul edilen cevap girilmediği için hesaplanmıyor."
              : "Henüz cevap yok."
            : `%${summary.correctRate}`}
        </dd>
      </dl>
      {row.kind === "choice" && options.length > 0 ? (
        <ol class="q-results">
          {options.map((text, index) => (
            <li class={index === correct ? "q-result q-result--correct" : "q-result"}>
              <span class="q-result__letter">{QUIZ_LETTERS[index]}</span>
              <span class="q-result__text">{stripUnderline(text)}</span>
              <span class="q-result__count">
                <strong>%{percents[index] ?? 0}</strong> <span>({quizNumber(counts[index] ?? 0)})</span>
              </span>
              <progress class="q-result__bar" max={100} value={percents[index] ?? 0} aria-hidden="true" />
              {index === correct ? <span class="q-result__mark">Doğru cevap</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      <p class="field__hint">
        Her cihazın bir soruya verdiği ilk cevap sayılır. Şıkları ya da doğru cevabı soru cevaplanmaya başladıktan sonra
        değiştirdiyseniz eski sayılar yeni şıklarla karışır; istatistiği sıfırlayın.
      </p>
      <div class="button-row">
        {props.publicUrl ? (
          <a class="preview-link" href={props.publicUrl} target="_blank" rel="noopener">
            Soruyu sitede gör <ExternalLabel />
          </a>
        ) : null}
        <form method="post" action={quizResetPath(row.id)} class="inline-form" data-confirm={QUIZ_RESET_CONFIRM}>
          <CsrfField token={props.csrf} />
          <button class="button button--outline button--small" type="submit" disabled={Number(row.answer_count) === 0}>
            İstatistiği sıfırla
          </button>
        </form>
      </div>
    </section>
  );
}
