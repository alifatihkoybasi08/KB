// Soru setleri (D1): panelin ve Canlı sohbet ekranının okuduğu hâlleri. Setler ve soruları panelin genel kayıt
// düzeniyle yazılır (src/admin/resources.ts: soru-setleri, set-sorulari); yayında süren set
// src/services/question-runs.ts'de.
import { type QuestionRun, SET_LIMITS, type SetItemRow, toQuestionRun } from "../shared/question-sets.ts";

/** Canlı sohbet ekranındaki set listesinin bir satırı. */
export interface SetSummary {
  id: number;
  name: string;
  /** Setteki soru sayısı (yayında en çok SET_LIMITS.itemsMax kadarı verilir). */
  count: number;
  questionSeconds: number | null;
  resultSeconds: number;
}

/** Setin panelde gösterilen sorusu. */
export interface SetItem extends SetItemRow {
  sort_order: number;
}

export const RUN_COLUMNS =
  "stream_id, set_id, set_name, items, position, question_id, question_seconds, result_seconds, phase, due_at, paused_ms, updated_at";

export const SET_ITEM_COLUMNS = "id, kind, body, option_a, option_b, option_c, option_d, option_e, correct";

function seconds(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isSafeInteger(number) ? number : null;
}

/** Sorusu olan setler, panelde verilen sırayla (Canlı sohbet ekranındaki "Sırayla ver" listesi). */
export async function listSetsForPicker(db: D1Database): Promise<SetSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.name, s.question_seconds, s.result_seconds, COUNT(i.id) AS count
         FROM question_sets s JOIN question_set_items i ON i.set_id = s.id
        GROUP BY s.id ORDER BY s.sort_order, s.id LIMIT 200`,
    )
    .all<Record<string, unknown>>();
  return results.map((row) => ({
    id: Number(row.id),
    name: String(row.name ?? ""),
    count: Math.min(Number(row.count ?? 0), SET_LIMITS.itemsMax),
    questionSeconds: seconds(row.question_seconds),
    resultSeconds: seconds(row.result_seconds) ?? 0,
  }));
}

/** Setin soruları, yayında verilecekleri sırayla. */
export async function listSetItems(db: D1Database, setId: number): Promise<SetItem[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SET_ITEM_COLUMNS}, sort_order FROM question_set_items WHERE set_id = ? ORDER BY sort_order, id LIMIT ?`,
    )
    .bind(setId, SET_LIMITS.itemsMax * 2)
    .all<SetItem>();
  return results;
}

/** Yayında süren set (yoksa null). */
export async function getRun(db: D1Database, streamId: number): Promise<QuestionRun | null> {
  const row = await db
    .prepare(`SELECT ${RUN_COLUMNS} FROM live_question_runs WHERE stream_id = ?`)
    .bind(streamId)
    .first<Record<string, unknown>>();
  return toQuestionRun(row);
}
