// Soru setleri: hocanın yayından önce hazırladığı, yayında sırayla verilen canlı sorular. Aynı kod Worker'da (panel),
// sohbet odasında (src/chat/room.ts) ve tarayıcıda (src/client/moderation-question.ts, src/client/live-question.ts)
// çalışır: sınırlar, setin sorusunun canlı soruya dönüşmesi, süren setin satırı ve yöneticiye giden hâli. Yalnız
// saf işlevler içerir.
//
// Kurallar (depo sahibinin kararları, 10 Aralık 2026):
//   * Hoca seti Canlı sohbet ekranında seçip "Sırayla ver" der; setin ilk sorusu yayınlanır (yayındaki soru kapanır).
//   * Sette soru süresi yoksa sıradaki soru hoca "Sıradaki soru"ya basınca gelir.
//   * Süre varsa her soru o kadar saniye sonra kendiliğinden kapanır, sonucu "sonuç süresi" kadar görünür, sonra
//     sıradaki soru gelir. Süreli set duraklatılabilir; "Sıradaki soru" beklemeden geçer.
//   * Set sürerken başka soru yayınlanamaz (önce set bitirilir). Setin son sorusu kapanınca set biter.
import { OPTION_LETTERS, QUESTION_LIMITS, type QuestionValue } from "./live-question.ts";

export const SET_LIMITS = {
  nameMax: 80,
  questionSecondsMin: 10,
  questionSecondsMax: 600,
  resultSecondsMax: 120,
  /** Bir sette en çok bu kadar soru olur (bir yayında en çok 50 canlı soru olabildiği için). */
  itemsMax: 50,
} as const;

export const SET_OPTION_COLUMNS = ["option_a", "option_b", "option_c", "option_d", "option_e"] as const;

/** Setin sorusunun satırı (question_set_items). */
export interface SetItemRow {
  id: number;
  kind: string;
  body: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string;
  /** Doğru şıkkın harfi ya da boş (belirtilmedi). */
  correct: string | null;
}

/**
 * Setin sorusu yayınlanırken canlı soruya dönüşür: şıklar sondaki boşlar atılarak, doğru şık harften sıraya.
 * Panel kaydı soruyu zaten denetler; bozuk satır (ör. elle yazılmış) null döner ve atlanır.
 */
export function itemToQuestion(row: SetItemRow): QuestionValue | null {
  const body = String(row.body ?? "").trim();
  if (body === "" || [...body].length > QUESTION_LIMITS.bodyMax) return null;
  if (row.kind === "open") return { kind: "open", body, options: [], correct: null };
  if (row.kind !== "choice") return null;
  const raw = SET_OPTION_COLUMNS.map((column) => String(row[column] ?? "").trim());
  const last = raw.reduce((found, option, index) => (option ? index : found), -1);
  const options = raw.slice(0, last + 1);
  if (options.length < QUESTION_LIMITS.optionsMin || options.some((option) => option === "")) return null;
  const correctIndex = OPTION_LETTERS.indexOf(row.correct as (typeof OPTION_LETTERS)[number]);
  return {
    kind: "choice",
    body,
    options,
    correct: correctIndex >= 0 && correctIndex < options.length ? correctIndex : null,
  };
}

export type RunPhase = "asking" | "showing";

/** Bir yayında süren set (live_question_runs satırının çözülmüş hâli). */
export interface QuestionRun {
  streamId: number;
  /** Setin numarası; set sonradan silindiyse null. */
  setId: number | null;
  setName: string;
  /** Setin soru numaraları, başlarkenki sırasıyla. */
  items: number[];
  /** Güncel sorunun items içindeki yeri (0'dan). */
  position: number;
  /** Güncel soru için yayınlanan canlı soru. */
  questionId: number | null;
  /** Soru süresi (sn); null: sıradaki soru düğmeyle gelir. */
  questionSeconds: number | null;
  resultSeconds: number;
  phase: RunPhase;
  /** Süreli sette sıradaki adımın zamanı (ms); duraklatılmışsa ya da süresizse null. */
  dueAt: number | null;
  /** Duraklatılmışsa evrede kalan süre (ms). */
  pausedMs: number | null;
  /** Sürüm (updated_at). */
  version: string;
}

function integer(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isSafeInteger(number) ? number : null;
}

/** D1 satırından süren set; bozuksa null (bozuk satır set yokmuş gibi işlenir). */
export function toQuestionRun(row: Record<string, unknown> | undefined | null): QuestionRun | null {
  if (!row) return null;
  let items: number[];
  try {
    const value: unknown = JSON.parse(String(row.items ?? ""));
    if (!Array.isArray(value)) return null;
    items = value.filter((item): item is number => Number.isSafeInteger(item) && item > 0);
  } catch {
    return null;
  }
  const streamId = integer(row.stream_id);
  const position = integer(row.position);
  if (streamId === null || position === null || position < 0 || items.length === 0) return null;
  if (row.phase !== "asking" && row.phase !== "showing") return null;
  const due = row.due_at === null || row.due_at === undefined ? Number.NaN : Date.parse(String(row.due_at));
  const pausedMs = integer(row.paused_ms);
  return {
    streamId,
    setId: integer(row.set_id),
    setName: String(row.set_name ?? ""),
    items,
    position: Math.min(position, items.length - 1),
    questionId: integer(row.question_id),
    questionSeconds: integer(row.question_seconds),
    resultSeconds: Math.max(0, integer(row.result_seconds) ?? 0),
    phase: row.phase,
    dueAt: Number.isFinite(due) ? due : null,
    pausedMs: pausedMs !== null && pausedMs >= 0 ? pausedMs : null,
    version: String(row.updated_at ?? ""),
  };
}

/** Setin güncel sorusu son soru mu. */
export function isLastPosition(run: Pick<QuestionRun, "items" | "position">): boolean {
  return run.position >= run.items.length - 1;
}

/**
 * Süren setin yöneticiye giden hâli (Canlı sohbet ekranındaki set kartı). Kısa alan adları: n setin adı, p güncel
 * sorunun sırası (1'den), of toplam soru, ph evre, left evrenin bitmesine kalan süre (ms; süresiz sette null), pz
 * duraklatıldı mı, qs soru süresi, rs sonuç süresi, v sürüm (düğmelerin sürüm koşulu için).
 */
export interface RunView {
  n: string;
  p: number;
  of: number;
  ph: RunPhase;
  left: number | null;
  pz: boolean;
  qs: number | null;
  rs: number;
  v: string;
}

export function runView(run: QuestionRun, nowMs: number): RunView {
  const paused = run.pausedMs !== null;
  const left = paused ? run.pausedMs : run.dueAt === null ? null : Math.max(0, run.dueAt - nowMs);
  return {
    n: run.setName,
    p: run.position + 1,
    of: run.items.length,
    ph: run.phase,
    left,
    pz: paused,
    qs: run.questionSeconds,
    rs: run.resultSeconds,
    v: run.version,
  };
}

export function isRunView(value: unknown): value is RunView {
  if (typeof value !== "object" || value === null) return false;
  const run = value as Record<string, unknown>;
  return (
    typeof run.n === "string" &&
    Number.isSafeInteger(run.p) &&
    Number.isSafeInteger(run.of) &&
    (run.p as number) >= 1 &&
    (run.p as number) <= (run.of as number) &&
    (run.ph === "asking" || run.ph === "showing") &&
    (run.left === null || (typeof run.left === "number" && Number.isFinite(run.left) && run.left >= 0)) &&
    typeof run.pz === "boolean" &&
    (run.qs === null || Number.isSafeInteger(run.qs)) &&
    Number.isSafeInteger(run.rs) &&
    typeof run.v === "string"
  );
}

/**
 * Yayındaki sorunun kendiliğinden kapanmasına kalan süre (ms): yalnız süreli setin yayındaki sorusu için ve set
 * duraklatılmamışken. İzleyicinin soru kartındaki geri sayım bununla çalışır.
 */
export function questionTimeLeft(run: QuestionRun | null, questionId: number, nowMs: number): number | null {
  if (run?.phase !== "asking" || run.questionId !== questionId || run.dueAt === null) return null;
  return Math.max(0, run.dueAt - nowMs);
}

/** Geri sayımın yazısı: "1:05", "0:09". */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Setin panelde kısa anlatımı: "Süreli: soru 30 sn, sonuç 10 sn" ya da "Düğmeyle". */
export function setTimingLabel(questionSeconds: number | null, resultSeconds: number): string {
  if (questionSeconds === null) return "Düğmeyle";
  return resultSeconds > 0
    ? `Süreli: soru ${questionSeconds} sn, sonuç ${resultSeconds} sn`
    : `Süreli: soru ${questionSeconds} sn`;
}

/** Set kartındaki sorunun sırası: "Soru 3/10". */
export function runPositionText(run: Pick<RunView, "p" | "of">): string {
  return `Soru ${run.p}/${run.of}`;
}

/**
 * Canlı sohbet ekranındaki set kartının durum yazısı. left: evrenin bitmesine kalan süre (ms; süresiz sette
 * kullanılmaz).
 */
export function runStateText(run: Pick<RunView, "p" | "of" | "ph" | "pz" | "qs">, left: number | null): string {
  const last = run.p >= run.of;
  if (run.qs === null) {
    return last ? "Son soru: soruyu kapatınca set biter." : "Sıradaki soruyu “Sıradaki soru” düğmesiyle verirsiniz.";
  }
  const time = formatCountdown(left ?? 0);
  if (run.pz) return `Duraklatıldı (kalan ${time}).`;
  if (run.ph === "showing") return `Sonuç gösteriliyor; sıradaki soru ${time} sonra.`;
  return last ? `Son soru ${time} sonra kapanacak; ardından set biter.` : `Soru ${time} sonra kapanacak.`;
}
