// Canlı sorular (D1, live_questions): panelin okuduğu hâlleri. Yazmalar src/services/live-questions.ts'de, kişi
// başı cevaplar sohbet odasında (src/chat/room.ts).
import {
  isQuestionKind,
  isQuestionStatus,
  parseOptions,
  parseTally,
  type QuestionKind,
  type QuestionStatus,
  type QuestionTally,
} from "../shared/live-question.ts";

/** Bir yayında en çok bu kadar soru olabilir. */
export const QUESTIONS_PER_STREAM = 50;

export interface LiveQuestion {
  id: number;
  streamId: number;
  kind: QuestionKind;
  body: string;
  options: string[];
  /** Doğru şık (0 = A) ya da belirtilmedi. */
  correct: number | null;
  status: QuestionStatus;
  openedAt: string | null;
  closedAt: string | null;
  /** Soru kapanınca sohbet odasının yazdığı toplu sonuç. */
  result: QuestionTally | null;
  updatedAt: string;
}

const COLUMNS = "id, stream_id, kind, body, options, correct, status, opened_at, closed_at, result, updated_at";

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export function toLiveQuestion(row: Record<string, unknown>): LiveQuestion | null {
  if (!isQuestionKind(row.kind) || !isQuestionStatus(row.status)) return null;
  const options = row.kind === "choice" ? parseOptions(row.options) : [];
  const correct = Number(row.correct);
  return {
    id: Number(row.id),
    streamId: Number(row.stream_id),
    kind: row.kind,
    body: String(row.body ?? ""),
    options,
    correct:
      row.correct !== null && Number.isInteger(correct) && correct >= 0 && correct < options.length ? correct : null,
    status: row.status,
    openedAt: text(row.opened_at),
    closedAt: text(row.closed_at),
    result: parseTally(row.result),
    updatedAt: String(row.updated_at ?? ""),
  };
}

/**
 * Yayının soruları, panelde gösterildiği sırayla: yayındaki soru, taslaklar (yazıldıkları sırayla), sonra kapanan
 * sorular (en son yayınlanan önde).
 */
export async function listStreamQuestions(db: D1Database, streamId: number): Promise<LiveQuestion[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM live_questions WHERE stream_id = ? ORDER BY id LIMIT ?`)
    .bind(streamId, QUESTIONS_PER_STREAM * 2)
    .all<Record<string, unknown>>();
  const questions = results.flatMap((row) => toLiveQuestion(row) ?? []);
  const rank = { open: 0, draft: 1, closed: 2 } as const;
  return questions.sort((a, b) => {
    if (a.status !== b.status) return rank[a.status] - rank[b.status];
    if (a.status === "closed") return (b.openedAt ?? "").localeCompare(a.openedAt ?? "") || b.id - a.id;
    return a.id - b.id;
  });
}

export async function getLiveQuestion(db: D1Database, streamId: number, id: number): Promise<LiveQuestion | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM live_questions WHERE id = ? AND stream_id = ?`)
    .bind(id, streamId)
    .first<Record<string, unknown>>();
  return row ? toLiveQuestion(row) : null;
}
