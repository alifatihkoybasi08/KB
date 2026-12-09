// Canlı soruların panelden yazılması: ekleme, düzenleme (yalnız taslak), yayınlama, kapatma ve silme. Her işlem
// tek bir toplu işlemdir (batch) ve işlem kaydıyla birlikte yazılır; koşulu (sürüm, durum, soru sınırı) tutmazsa
// hiçbir şey yazılmaz. İşlemden sonra yayının sohbet odası uyarılır (src/routes/admin/live-questions.tsx): oda yeni
// durumu okur, izleyicilere bildirir ve kapanan sorunun sonucunu yazar.
//
// Bir yayında aynı anda tek soru yayında olur (veritabanında benzersiz dizin de var): soru yayınlanırken yayındaki
// soru aynı toplu işlemde kapanır.
import { QUESTIONS_PER_STREAM } from "../data/live-questions.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nextVersion, nowIso } from "../lib/db.ts";
import type { QuestionValue } from "../shared/live-question.ts";

export type QuestionWrite = { ok: true; id: number; version: string } | { ok: false; reason: "limit" | "conflict" };

/** İşlem kaydında sorunun kısa hâli (soru yöneticinin içeriğidir, kişisel veri değildir). */
export function questionLabel(body: string): string {
  const chars = [...body.replace(/\s+/g, " ").trim()];
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : chars.join("");
}

/**
 * Yayındaki (başka) soruyu kapatır. Sürümü en az 1 ms ilerler: eski sürümle açılmış bir form artık yazamaz.
 * guard: yalnız bu koşul doğruysa kapatılır (yayınlanacak soru gerçekten yayınlanabiliyorsa).
 */
function closeOpenStatement(
  db: D1Database,
  streamId: number,
  exceptId: number,
  at: string,
  guard: { sql: string; params: (string | number)[] },
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE live_questions
          SET status = 'closed', closed_at = ?,
              updated_at = max(?, strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'))
        WHERE stream_id = ? AND status = 'open' AND id != ? AND ${guard.sql}`,
    )
    .bind(at, at, streamId, exceptId, ...guard.params);
}

/** Yeni soru: taslak olarak ya da hemen yayınlanarak. Yayında en çok QUESTIONS_PER_STREAM soru olabilir. */
export async function createLiveQuestion(
  db: D1Database,
  input: { streamId: number; value: QuestionValue; actor: string; publish: boolean },
  nowMs: number = Date.now(),
): Promise<QuestionWrite> {
  const { streamId, value, actor, publish } = input;
  const at = nowIso(nowMs);
  const underLimit = {
    sql: "(SELECT COUNT(*) FROM live_questions WHERE stream_id = ?) < ?",
    params: [streamId, QUESTIONS_PER_STREAM],
  };
  const statements: D1PreparedStatement[] = [];
  if (publish) statements.push(closeOpenStatement(db, streamId, 0, at, underLimit));
  statements.push(
    db
      .prepare(
        `INSERT INTO live_questions (stream_id, kind, body, options, correct, status, opened_at, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${underLimit.sql}
         RETURNING id`,
      )
      .bind(
        streamId,
        value.kind,
        value.body,
        JSON.stringify(value.options),
        value.correct,
        publish ? "open" : "draft",
        publish ? at : null,
        at,
        at,
        ...underLimit.params,
      ),
    // Hemen ardından: last_insert_rowid() bu toplu işlemde az önce eklenen soruyu gösterir.
    db
      .prepare(
        `INSERT INTO audit_log (at, actor, action, entity, entity_id, detail)
         SELECT ?, ?, ?, 'live_questions', CAST(last_insert_rowid() AS TEXT), ? WHERE changes() > 0`,
      )
      .bind(
        at,
        actor,
        publish ? "live.question_publish" : "live.question_create",
        JSON.stringify({ label: questionLabel(value.body), stream: streamId }),
      ),
  );
  const results = await db.batch<{ id: number }>(statements);
  const inserted = results[publish ? 1 : 0]?.results[0];
  if (!inserted) return { ok: false, reason: "limit" };
  return { ok: true, id: Number(inserted.id), version: at };
}

/** Taslağı kaydeder (yayınlanmış ya da kapanmış soru değişmez); istenirse aynı işlemde yayınlar. */
export async function updateLiveQuestion(
  db: D1Database,
  input: { streamId: number; id: number; version: string; value: QuestionValue; actor: string; publish: boolean },
  nowMs: number = Date.now(),
): Promise<QuestionWrite> {
  const { streamId, id, version, value, actor, publish } = input;
  const saved = nextVersion(version, nowMs);
  const at = nowIso(nowMs);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE live_questions SET kind = ?, body = ?, options = ?, correct = ?, updated_at = ?
          WHERE id = ? AND stream_id = ? AND status = 'draft' AND updated_at = ?`,
      )
      .bind(value.kind, value.body, JSON.stringify(value.options), value.correct, saved, id, streamId, version),
  ];
  let final = saved;
  if (publish) {
    final = nextVersion(saved, nowMs);
    // Kayıt yazıldıysa taslağın sürümü artık "saved"dır: yayındaki soru yalnız o zaman kapanır.
    const savedNow = {
      sql: "EXISTS (SELECT 1 FROM live_questions WHERE id = ? AND status = 'draft' AND updated_at = ?)",
      params: [id, saved],
    };
    statements.push(
      closeOpenStatement(db, streamId, id, at, savedNow),
      db
        .prepare(
          `UPDATE live_questions SET status = 'open', opened_at = ?, updated_at = ?
            WHERE id = ? AND status = 'draft' AND updated_at = ?`,
        )
        .bind(at, final, id, saved),
    );
  }
  statements.push(
    auditStatement(
      db,
      actor,
      publish ? "live.question_publish" : "live.question_update",
      "live_questions",
      id,
      { label: questionLabel(value.body), stream: streamId },
      PREVIOUS_CHANGED,
    ),
  );
  const results = await db.batch(statements);
  const changed = results[publish ? 2 : 0]?.meta.changes ?? 0;
  return changed > 0 ? { ok: true, id, version: final } : { ok: false, reason: "conflict" };
}

/** Taslağı yayınlar; yayındaki soru aynı işlemde kapanır. Taslak bu arada değiştiyse yayınlanmaz. */
export async function publishLiveQuestion(
  db: D1Database,
  input: { streamId: number; id: number; version: string; label: string; actor: string },
  nowMs: number = Date.now(),
): Promise<QuestionWrite> {
  const { streamId, id, version, actor } = input;
  const at = nowIso(nowMs);
  const final = nextVersion(version, nowMs);
  const isDraft = {
    sql: "EXISTS (SELECT 1 FROM live_questions WHERE id = ? AND stream_id = ? AND status = 'draft' AND updated_at = ?)",
    params: [id, streamId, version],
  };
  const results = await db.batch([
    closeOpenStatement(db, streamId, id, at, isDraft),
    db
      .prepare(
        `UPDATE live_questions SET status = 'open', opened_at = ?, updated_at = ?
          WHERE id = ? AND stream_id = ? AND status = 'draft' AND updated_at = ?`,
      )
      .bind(at, final, id, streamId, version),
    auditStatement(
      db,
      actor,
      "live.question_publish",
      "live_questions",
      id,
      { label: input.label, stream: streamId },
      PREVIOUS_CHANGED,
    ),
  ]);
  return (results[1]?.meta.changes ?? 0) > 0 ? { ok: true, id, version: final } : { ok: false, reason: "conflict" };
}

/** Yayındaki soruyu kapatır; sonucu sohbet odası sayıp yazar. Soru zaten kapandıysa false döner. */
export async function closeLiveQuestion(
  db: D1Database,
  input: { streamId: number; id: number; label: string; actor: string },
  nowMs: number = Date.now(),
): Promise<boolean> {
  const at = nowIso(nowMs);
  const [result] = await db.batch([
    db
      .prepare(
        `UPDATE live_questions
            SET status = 'closed', closed_at = ?,
                updated_at = max(?, strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'))
          WHERE id = ? AND stream_id = ? AND status = 'open'`,
      )
      .bind(at, at, input.id, input.streamId),
    auditStatement(
      db,
      input.actor,
      "live.question_close",
      "live_questions",
      input.id,
      { label: input.label, stream: input.streamId },
      PREVIOUS_CHANGED,
    ),
  ]);
  return (result?.meta.changes ?? 0) > 0;
}

/** Soruyu siler (sürüm koşuluyla). Odadaki cevapları route siler (forgetQuestion). */
export async function deleteLiveQuestion(
  db: D1Database,
  input: { streamId: number; id: number; version: string; label: string; actor: string },
): Promise<boolean> {
  const [result] = await db.batch([
    db
      .prepare("DELETE FROM live_questions WHERE id = ? AND stream_id = ? AND updated_at = ?")
      .bind(input.id, input.streamId, input.version),
    auditStatement(
      db,
      input.actor,
      "live.question_delete",
      "live_questions",
      input.id,
      { label: input.label, stream: input.streamId },
      PREVIOUS_CHANGED,
    ),
  ]);
  return (result?.meta.changes ?? 0) > 0;
}
