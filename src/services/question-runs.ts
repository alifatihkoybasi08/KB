// Soru setinin yayında sırayla verilmesi (live_question_runs; kurallar src/shared/question-sets.ts'de).
//
// Hoca Canlı sohbet ekranında seti seçip "Sırayla ver" der: setin ilk sorusu canlı soru olarak yayınlanır (yayındaki
// soru kapanır) ve yayının "süren seti" yazılır. Sonraki sorular:
//   * süresiz sette hoca "Sıradaki soru"ya bastıkça gelir (yayındaki soru kapanır, sıradaki yayınlanır);
//   * süreli sette sohbet odasının zamanlayıcısıyla gelir (src/chat/room.ts → tickRun): soru süresi dolunca soru
//     kapanır, sonuç "sonuç süresi" kadar görünür, sonra sıradaki soru yayınlanır. Hoca beklemeden "Sıradaki
//     soru"ya basabilir, seti duraklatabilir.
// Setin son sorusu kapanınca (süre dolunca ya da hoca kapatınca: src/services/live-questions.ts) set biter. "Seti
// bitir" seti hemen bitirir; yayındaki soru açık kalır. Set sürerken başka soru yayınlanamaz.
//
// Her adım tek bir toplu işlemdir ve süren setin sürümüne (updated_at) bağlıdır: panelden basılan düğme ile
// zamanlayıcı aynı adımı aynı anda atmaya kalksa da yalnız biri yazar. Setin sorusu yayınlandığı anki hâliyle canlı
// soruya kopyalanır; sonradan değişen set sorusu yayınlanmış soruyu değiştirmez, silinen set sorusu atlanır.

import { QUESTIONS_PER_STREAM } from "../data/live-questions.ts";
import { RUN_COLUMNS, SET_ITEM_COLUMNS } from "../data/question-sets.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nextVersion, nowIso, type SqlGuard } from "../lib/db.ts";
import { effectiveStatus, isLiveStatus } from "../shared/live.ts";
import type { QuestionValue } from "../shared/live-question.ts";
import {
  isLastPosition,
  itemToQuestion,
  type QuestionRun,
  SET_LIMITS,
  type SetItemRow,
  toQuestionRun,
} from "../shared/question-sets.ts";
import { questionLabel } from "./live-questions.ts";

/** Zamanlayıcının işlem kaydındaki adı. */
export const RUN_TIMER_ACTOR = "soru seti zamanlayıcısı";

/**
 * Yapılamama nedenleri: ended yayın bitti; set set bulunamadı; empty sette yayınlanabilir soru yok; running yayında
 * zaten süren bir set var; limit yayındaki soru sınırı (50) aşılır; none süren set yok; conflict set bu arada
 * ilerledi (başka bir düğme ya da zamanlayıcı); timed duraklatma yalnız süreli sette.
 */
export type RunFailure = "ended" | "set" | "empty" | "running" | "limit" | "none" | "conflict" | "timed";

export type RunResult = { ok: true; run: QuestionRun | null } | { ok: false; reason: RunFailure };

function fail(reason: RunFailure): RunResult {
  return { ok: false, reason };
}

const STREAM_OPEN = "EXISTS (SELECT 1 FROM live_streams WHERE id = ? AND status != 'ended')";
const NO_RUN = "NOT EXISTS (SELECT 1 FROM live_question_runs WHERE stream_id = ?)";
const RUN_AT = "EXISTS (SELECT 1 FROM live_question_runs WHERE stream_id = ? AND updated_at = ?)";
const UNDER_LIMIT = "(SELECT COUNT(*) FROM live_questions WHERE stream_id = ?) < ?";
/** Yayındaki soruyu kapatırken sürümü en az 1 ms ilerletir (src/services/live-questions.ts ile aynı). */
const CLOSE_SET = `status = 'closed', closed_at = ?,
  updated_at = max(?, strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'))`;

interface StreamRow {
  status: unknown;
  starts_at: unknown;
}

function streamEnded(row: StreamRow | undefined | null, nowMs: number): boolean {
  if (!row) return true;
  const status = isLiveStatus(row.status) ? row.status : "ended";
  return effectiveStatus(status, Date.parse(String(row.starts_at ?? "")), nowMs) === "ended";
}

function wholeSeconds(value: unknown, min: number, max: number): number | null {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isSafeInteger(number)) return null;
  return Math.min(Math.max(number, min), max);
}

/** Yayının durumu, süren seti ve setin yayındaki sorusunun metni (işlem kaydı için). */
interface RunState {
  stream: StreamRow | null;
  run: QuestionRun | null;
  questionBody: string;
}

async function readState(db: D1Database, streamId: number): Promise<RunState> {
  const [streams, runs] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT status, starts_at FROM live_streams WHERE id = ?").bind(streamId),
    db
      .prepare(
        `SELECT ${RUN_COLUMNS.split(", ")
          .map((column) => `r.${column}`)
          .join(", ")}, q.body AS question_body
           FROM live_question_runs r LEFT JOIN live_questions q ON q.id = r.question_id
          WHERE r.stream_id = ?`,
      )
      .bind(streamId),
  ]);
  const row = runs?.results[0];
  return {
    stream: (streams?.results[0] as StreamRow | undefined) ?? null,
    run: toQuestionRun(row),
    questionBody: String(row?.question_body ?? ""),
  };
}

/**
 * Soruyu yayınlayan sorgular: yayındaki soru kapanır, yeni soru eklenir, işlem kaydı yazılır. guard doğru değilse
 * hiçbiri yazmaz. İşlem kaydı soru eklendiyse yazılır (changes() > 0): ardından gelen sorgu bu zinciri sürdürebilir.
 */
function publishStatements(
  db: D1Database,
  input: { streamId: number; value: QuestionValue; at: string; guard: SqlGuard; actor: string; setName: string },
): D1PreparedStatement[] {
  const { streamId, value, at, guard, actor } = input;
  return [
    db
      .prepare(`UPDATE live_questions SET ${CLOSE_SET} WHERE stream_id = ? AND status = 'open' AND ${guard.sql}`)
      .bind(at, at, streamId, ...guard.params),
    db
      .prepare(
        `INSERT INTO live_questions (stream_id, kind, body, options, correct, status, opened_at, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, 'open', ?, ?, ? WHERE ${guard.sql}
         RETURNING id`,
      )
      .bind(
        streamId,
        value.kind,
        value.body,
        JSON.stringify(value.options),
        value.correct,
        at,
        at,
        at,
        ...guard.params,
      ),
    // Hemen ardından: last_insert_rowid() bu toplu işlemde az önce eklenen soruyu gösterir.
    db
      .prepare(
        `INSERT INTO audit_log (at, actor, action, entity, entity_id, detail)
         SELECT ?, ?, 'live.question_publish', 'live_questions', CAST(last_insert_rowid() AS TEXT), ?
          WHERE changes() > 0`,
      )
      .bind(at, actor, JSON.stringify({ label: questionLabel(value.body), stream: streamId, set: input.setName })),
  ];
}

/** Yapılamayan adımın nedeni: set bu arada değişti mi, yoksa soru sınırı mı doldu. */
async function whyNotPublished(db: D1Database, run: QuestionRun): Promise<RunFailure> {
  const [runs, counts] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT updated_at FROM live_question_runs WHERE stream_id = ?").bind(run.streamId),
    db.prepare("SELECT COUNT(*) AS n FROM live_questions WHERE stream_id = ?").bind(run.streamId),
  ]);
  const current = runs?.results[0];
  if (!current || String(current.updated_at) !== run.version) return "conflict";
  return Number(counts?.results[0]?.n ?? 0) >= QUESTIONS_PER_STREAM ? "limit" : "conflict";
}

/** Seti seçip başlatır: setin ilk sorusu yayınlanır (yayındaki soru kapanır). */
export async function startRun(
  db: D1Database,
  input: { streamId: number; setId: number; actor: string },
  nowMs: number = Date.now(),
): Promise<RunResult> {
  const { streamId, setId, actor } = input;
  const [streams, sets, items, runs, counts] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT status, starts_at FROM live_streams WHERE id = ?").bind(streamId),
    db.prepare("SELECT name, question_seconds, result_seconds FROM question_sets WHERE id = ?").bind(setId),
    db
      .prepare(`SELECT ${SET_ITEM_COLUMNS} FROM question_set_items WHERE set_id = ? ORDER BY sort_order, id LIMIT ?`)
      .bind(setId, SET_LIMITS.itemsMax),
    db.prepare("SELECT stream_id FROM live_question_runs WHERE stream_id = ?").bind(streamId),
    db.prepare("SELECT COUNT(*) AS n FROM live_questions WHERE stream_id = ?").bind(streamId),
  ]);
  if (streamEnded(streams?.results[0] as StreamRow | undefined, nowMs)) return fail("ended");
  const set = sets?.results[0];
  if (!set) return fail("set");
  if ((runs?.results.length ?? 0) > 0) return fail("running");
  const valid = (items?.results ?? []).flatMap((row) => {
    const value = itemToQuestion(row as unknown as SetItemRow);
    return value ? [{ id: Number(row.id), value }] : [];
  });
  const first = valid[0];
  if (!first) return fail("empty");
  if (Number(counts?.results[0]?.n ?? 0) + valid.length > QUESTIONS_PER_STREAM) return fail("limit");

  const at = nowIso(nowMs);
  const setName = String(set.name ?? "");
  const questionSeconds = wholeSeconds(
    set.question_seconds,
    SET_LIMITS.questionSecondsMin,
    SET_LIMITS.questionSecondsMax,
  );
  const resultSeconds = wholeSeconds(set.result_seconds, 0, SET_LIMITS.resultSecondsMax) ?? 0;
  const dueMs = questionSeconds === null ? null : nowMs + questionSeconds * 1000;
  const guard: SqlGuard = {
    sql: `${NO_RUN} AND ${UNDER_LIMIT} AND ${STREAM_OPEN}`,
    params: [streamId, streamId, QUESTIONS_PER_STREAM, streamId],
  };
  const itemIds = valid.map((item) => item.id);
  const results = await db.batch<{ id: number }>([
    ...publishStatements(db, { streamId, value: first.value, at, guard, actor, setName }),
    // Soru yayınlandıysa (bir önceki işlem kaydı yazıldıysa) süren set yazılır. Yayındaki tek soru az önce eklenen
    // sorudur (yayında aynı anda tek soru olur).
    db
      .prepare(
        `INSERT INTO live_question_runs (stream_id, set_id, set_name, items, position, question_id, question_seconds,
                                         result_seconds, phase, due_at, paused_ms, started_at, updated_at)
         SELECT ?, ?, ?, ?, 0, (SELECT id FROM live_questions WHERE stream_id = ? AND status = 'open'), ?, ?, 'asking',
                ?, NULL, ?, ?
          WHERE changes() > 0`,
      )
      .bind(
        streamId,
        setId,
        setName,
        JSON.stringify(itemIds),
        streamId,
        questionSeconds,
        resultSeconds,
        dueMs === null ? null : nowIso(dueMs),
        at,
        at,
      ),
    auditStatement(
      db,
      actor,
      "live.set_start",
      "question_sets",
      setId,
      { label: setName, stream: streamId },
      PREVIOUS_CHANGED,
    ),
  ]);
  const questionId = results[1]?.results[0]?.id;
  if ((results[3]?.meta.changes ?? 0) === 0 || questionId === undefined) {
    // Bu arada başka bir set başladı, soru sınırı doldu ya da yayın bitti.
    const state = await readState(db, streamId);
    if (streamEnded(state.stream, Date.now())) return fail("ended");
    return fail(state.run ? "running" : "limit");
  }
  return {
    ok: true,
    run: {
      streamId,
      setId,
      setName,
      items: itemIds,
      position: 0,
      questionId: Number(questionId),
      questionSeconds,
      resultSeconds,
      phase: "asking",
      dueAt: dueMs,
      pausedMs: null,
      version: at,
    },
  };
}

/**
 * Seti bitirir (süren setin satırı silinir). closeQuestion: yayındaki soru da kapanır (son sorunun süresi dolunca).
 * reason: işlem kaydı için (stopped: hoca bitirdi; last: son soru kapandı; ended: yayın bitti; limit: soru sınırı).
 */
async function endRun(
  db: D1Database,
  state: RunState & { run: QuestionRun },
  input: { actor: string; nowMs: number; reason: "stopped" | "last" | "ended" | "limit"; closeQuestion: boolean },
): Promise<RunResult> {
  const { run } = state;
  const at = nowIso(input.nowMs);
  const statements: D1PreparedStatement[] = [];
  if (input.closeQuestion) {
    statements.push(
      db
        .prepare(`UPDATE live_questions SET ${CLOSE_SET} WHERE stream_id = ? AND status = 'open' AND ${RUN_AT}`)
        .bind(at, at, run.streamId, run.streamId, run.version),
      auditStatement(
        db,
        input.actor,
        "live.question_close",
        "live_questions",
        run.questionId ?? "",
        { label: questionLabel(state.questionBody), stream: run.streamId, set: run.setName },
        PREVIOUS_CHANGED,
      ),
    );
  }
  statements.push(
    db.prepare("DELETE FROM live_question_runs WHERE stream_id = ? AND updated_at = ?").bind(run.streamId, run.version),
    auditStatement(
      db,
      input.actor,
      input.reason === "stopped" ? "live.set_stop" : "live.set_end",
      "question_sets",
      run.setId ?? "",
      { label: run.setName, stream: run.streamId, reason: input.reason },
      PREVIOUS_CHANGED,
    ),
  );
  const results = await db.batch(statements);
  const deleted = results[input.closeQuestion ? 2 : 0]?.meta.changes ?? 0;
  return deleted > 0 ? { ok: true, run: null } : fail("conflict");
}

/**
 * Sıradaki soruyu yayınlar (yayındaki soru kapanır). Silinmiş ya da bozuk set sorusu atlanır; sırada soru kalmadıysa
 * set biter (yayındaki soru da kapanır).
 */
async function advance(
  db: D1Database,
  state: RunState & { run: QuestionRun },
  actor: string,
  nowMs: number,
): Promise<RunResult> {
  const { run } = state;
  const remaining = run.items.slice(run.position + 1);
  let next: { position: number; value: QuestionValue } | null = null;
  if (remaining.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT ${SET_ITEM_COLUMNS} FROM question_set_items WHERE id IN (${remaining.map(() => "?").join(", ")})`,
      )
      .bind(...remaining)
      .all<SetItemRow>();
    const byId = new Map(results.map((row) => [Number(row.id), row]));
    for (const [index, id] of remaining.entries()) {
      const row = byId.get(id);
      const value = row ? itemToQuestion(row) : null;
      if (value) {
        next = { position: run.position + 1 + index, value };
        break;
      }
    }
  }
  if (!next) return endRun(db, state, { actor, nowMs, reason: "last", closeQuestion: true });

  const at = nowIso(nowMs);
  const version = nextVersion(run.version, nowMs);
  const dueMs = run.questionSeconds === null ? null : nowMs + run.questionSeconds * 1000;
  const guard: SqlGuard = {
    sql: `${RUN_AT} AND ${UNDER_LIMIT}`,
    params: [run.streamId, run.version, run.streamId, QUESTIONS_PER_STREAM],
  };
  const results = await db.batch<{ id: number }>([
    ...publishStatements(db, { streamId: run.streamId, value: next.value, at, guard, actor, setName: run.setName }),
    // Soru yayınlandıysa (bir önceki işlem kaydı yazıldıysa) set ilerler.
    db
      .prepare(
        `UPDATE live_question_runs
            SET position = ?, question_id = (SELECT id FROM live_questions WHERE stream_id = ? AND status = 'open'),
                phase = 'asking', due_at = ?, paused_ms = NULL, updated_at = ?
          WHERE stream_id = ? AND updated_at = ? AND changes() > 0`,
      )
      .bind(next.position, run.streamId, dueMs === null ? null : nowIso(dueMs), version, run.streamId, run.version),
  ]);
  const questionId = results[1]?.results[0]?.id;
  if ((results[3]?.meta.changes ?? 0) === 0 || questionId === undefined) return fail(await whyNotPublished(db, run));
  return {
    ok: true,
    run: {
      ...run,
      position: next.position,
      questionId: Number(questionId),
      phase: "asking",
      dueAt: dueMs,
      pausedMs: null,
      version,
    },
  };
}

/** "Sıradaki soru": hocanın gördüğü sürüm hâlâ geçerliyse sıradaki soru yayınlanır. */
export async function nextQuestion(
  db: D1Database,
  input: { streamId: number; version: string; actor: string },
  nowMs: number = Date.now(),
): Promise<RunResult> {
  const state = await readState(db, input.streamId);
  const run = state.run;
  if (!run) return fail("none");
  if (streamEnded(state.stream, nowMs)) {
    await endRun(db, { ...state, run }, { actor: input.actor, nowMs, reason: "ended", closeQuestion: false });
    return fail("ended");
  }
  // Soru bu arada kendiliğinden ilerlediyse (süre doldu) bir soru daha atlanmaz.
  if (run.version !== input.version) return fail("conflict");
  return advance(db, { ...state, run }, input.actor, nowMs);
}

/** Süreli seti duraklatır: evrenin kalan süresi saklanır, zamanlayıcı durur. */
export async function pauseRun(
  db: D1Database,
  input: { streamId: number },
  nowMs: number = Date.now(),
): Promise<RunResult> {
  const { run } = await readState(db, input.streamId);
  if (!run) return fail("none");
  if (run.questionSeconds === null) return fail("timed");
  if (run.pausedMs !== null || run.dueAt === null) return { ok: true, run };
  const pausedMs = Math.max(0, run.dueAt - nowMs);
  const version = nextVersion(run.version, nowMs);
  const result = await db
    .prepare(
      `UPDATE live_question_runs SET due_at = NULL, paused_ms = ?, updated_at = ?
        WHERE stream_id = ? AND updated_at = ?`,
    )
    .bind(pausedMs, version, run.streamId, run.version)
    .run();
  if ((result.meta.changes ?? 0) === 0) return fail("conflict");
  return { ok: true, run: { ...run, dueAt: null, pausedMs, version } };
}

/** Duraklatılan seti sürdürür: kalan süre şimdiden başlar. */
export async function resumeRun(
  db: D1Database,
  input: { streamId: number },
  nowMs: number = Date.now(),
): Promise<RunResult> {
  const { run } = await readState(db, input.streamId);
  if (!run) return fail("none");
  if (run.pausedMs === null) return { ok: true, run };
  const dueMs = nowMs + run.pausedMs;
  const version = nextVersion(run.version, nowMs);
  const result = await db
    .prepare(
      `UPDATE live_question_runs SET due_at = ?, paused_ms = NULL, updated_at = ?
        WHERE stream_id = ? AND updated_at = ?`,
    )
    .bind(nowIso(dueMs), version, run.streamId, run.version)
    .run();
  if ((result.meta.changes ?? 0) === 0) return fail("conflict");
  return { ok: true, run: { ...run, dueAt: dueMs, pausedMs: null, version } };
}

/** "Seti bitir": set hemen biter; yayındaki soru açık kalır (hoca isterse kapatır). */
export async function stopRun(
  db: D1Database,
  input: { streamId: number; actor: string },
  nowMs: number = Date.now(),
): Promise<RunResult> {
  // Zamanlayıcı tam o anda seti ilerletirse sürüm değişir: bir kez daha denenir.
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await readState(db, input.streamId);
    const run = state.run;
    if (!run) return fail("none");
    const result = await endRun(
      db,
      { ...state, run },
      {
        actor: input.actor,
        nowMs,
        reason: "stopped",
        closeQuestion: false,
      },
    );
    if (result.ok) return result;
  }
  return fail("conflict");
}

/** Zamanlayıcının adımı: "changed" bir şey yazıldı (sohbet odası bağlantılara bildirir), "idle" yapılacak bir şey yok. */
export type TickResult = "changed" | "idle";

/**
 * Süreli setin zamanı gelen adımı (sohbet odasının zamanlayıcısı çağırır: src/chat/room.ts). Soru süresi dolduysa
 * soru kapanır (son soruysa set biter; sonuç süresi varsa sonuç gösterilir, yoksa sıradaki soru gelir); sonuç süresi
 * dolduysa sıradaki soru yayınlanır. Yayın bittiyse set de biter. Soru sınırı dolduğu için sıradaki soru
 * yayınlanamıyorsa set biter (yoksa zamanlayıcı boşuna yeniden denerdi).
 */
export async function tickRun(db: D1Database, streamId: number, nowMs: number = Date.now()): Promise<TickResult> {
  const state = await readState(db, streamId);
  const run = state.run;
  if (!run) return "idle";
  const current = { ...state, run };
  const actor = RUN_TIMER_ACTOR;
  if (streamEnded(state.stream, nowMs)) {
    const ended = await endRun(db, current, { actor, nowMs, reason: "ended", closeQuestion: false });
    return ended.ok ? "changed" : "idle";
  }
  if (run.questionSeconds === null || run.dueAt === null || run.dueAt > nowMs) return "idle";
  if (run.phase === "asking" && isLastPosition(run)) {
    const ended = await endRun(db, current, { actor, nowMs, reason: "last", closeQuestion: true });
    return ended.ok ? "changed" : "idle";
  }
  if (run.phase === "asking" && run.resultSeconds > 0) {
    // Soru kapanır; sonuç "sonuç süresi" kadar görünür.
    const at = nowIso(nowMs);
    const results = await db.batch([
      db
        .prepare(`UPDATE live_questions SET ${CLOSE_SET} WHERE stream_id = ? AND status = 'open' AND ${RUN_AT}`)
        .bind(at, at, streamId, streamId, run.version),
      auditStatement(
        db,
        actor,
        "live.question_close",
        "live_questions",
        run.questionId ?? "",
        { label: questionLabel(state.questionBody), stream: streamId, set: run.setName },
        PREVIOUS_CHANGED,
      ),
      db
        .prepare(
          `UPDATE live_question_runs SET phase = 'showing', due_at = ?, updated_at = ?
            WHERE stream_id = ? AND updated_at = ?`,
        )
        .bind(nowIso(nowMs + run.resultSeconds * 1000), nextVersion(run.version, nowMs), streamId, run.version),
    ]);
    return (results[2]?.meta.changes ?? 0) > 0 ? "changed" : "idle";
  }
  const advanced = await advance(db, current, actor, nowMs);
  if (advanced.ok) return "changed";
  if (advanced.reason === "limit") {
    const ended = await endRun(db, current, { actor, nowMs, reason: "limit", closeQuestion: true });
    return ended.ok ? "changed" : "idle";
  }
  return "idle";
}
