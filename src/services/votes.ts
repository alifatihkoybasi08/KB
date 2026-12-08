// Soru oyları: ziyaretçi yayındaki bir soruyu beğenir ya da beğenmez. Üyelik yoktur; ziyaretçi, tarayıcısına
// yazılan rastgele cihaz çerezinin özetiyle (HMAC) tanınır. Aynı cihaz bir soruya tek oy verir, oyunu
// değiştirebilir ya da geri alabilir.
//
// Sayılar (like_count, dislike_count) sorunun satırında tutulur ve her oyda, oy kaydıyla aynı toplu işlemde
// (transaction) güncellenir: eski oyun payı düşülür, yeni oyun payı eklenir. Böylece aynı anda gelen iki
// istek sayıları bozamaz. Oy kayıtları 30 gün sonra silinir (KVKK); sayılar korunur.
import { addDays, nowIso } from "../lib/db.ts";
import { HttpError } from "../lib/http.ts";
import { LIMITS } from "../shared/limits.ts";

/** 1: beğendim, -1: beğenmedim, 0: oyumu geri alıyorum. */
export type VoteValue = -1 | 0 | 1;

export interface VoteResult {
  /** Sorunun sitedeki adresi (yönlendirme ve önbellek temizliği için). */
  path: string;
  /** Bu cihazın işlemden sonraki oyu. */
  mine: VoteValue;
  likes: number;
  dislikes: number;
  /** Oy değişti mi (aynı oy ikinci kez verildiyse değişmez). */
  changed: boolean;
}

export function parseVote(value: unknown): VoteValue | null {
  if (value === "1") return 1;
  if (value === "-1") return -1;
  if (value === "0") return 0;
  return null;
}

/** Bu cihazın bu sorudaki payı: oy kaydı varsa değeri kadar beğeni ya da beğenmeme. */
const SHARE = (value: 1 | -1) =>
  `(SELECT COUNT(*) FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2 AND value = ${value})`;

/**
 * Oyu kaydeder ve sorunun güncel sayılarını döner. Soru yayında değilse null döner. Aynı ağdan kısa sürede
 * çok sayıda yeni oy gelirse 429 hatası verir (oyu değiştirmek ve geri almak her zaman serbesttir).
 */
export async function castVote(
  db: D1Database,
  input: { questionId: number; voterHash: string; ipHash: string | null; value: VoteValue; nowMs?: number },
): Promise<VoteResult | null> {
  const { questionId, voterHash, ipHash, value } = input;
  const nowMs = input.nowMs ?? Date.now();
  const since = addDays(nowMs, -1);
  const state = await db
    .prepare(
      `SELECT q.id, q.slug, q.like_count AS likes, q.dislike_count AS dislikes,
              (SELECT value FROM question_votes WHERE question_id = q.id AND voter_hash = ?2) AS current,
              (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND created_at >= ?4) AS ip_day,
              (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND question_id = q.id AND created_at >= ?4) AS ip_question
         FROM questions q WHERE q.id = ?1 AND q.status = 'published'`,
    )
    .bind(questionId, voterHash, ipHash, since)
    .first<{
      id: number;
      slug: string;
      likes: number;
      dislikes: number;
      current: 1 | -1 | null;
      ip_day: number;
      ip_question: number;
    }>();
  if (!state) return null;
  const path = state.slug ? `/sorular/${state.id}-${state.slug}` : `/sorular/${state.id}`;
  const current: VoteValue = state.current ?? 0;
  if (current === value) {
    return { path, mine: current, likes: state.likes, dislikes: state.dislikes, changed: false };
  }
  // Sınır yalnız yeni oyda uygulanır: oyunu değiştiren ya da geri alan ziyaretçi hiçbir zaman engellenmez.
  if (current === 0 && ipHash) {
    if (state.ip_question >= LIMITS.votes.perIpPerQuestionPerDay || state.ip_day >= LIMITS.votes.perIpPerDay) {
      throw new HttpError(429, "Bu ağdan kısa sürede çok fazla oy verildi. Lütfen daha sonra tekrar dene.");
    }
  }

  const statements = [
    // Eski oyun payı düşülür ve kaydı silinir.
    db
      .prepare(
        `UPDATE questions SET like_count = MAX(0, like_count - ${SHARE(1)}),
                              dislike_count = MAX(0, dislike_count - ${SHARE(-1)})
          WHERE id = ?1`,
      )
      .bind(questionId, voterHash),
    db.prepare("DELETE FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2").bind(questionId, voterHash),
  ];
  if (value !== 0) {
    statements.push(
      // Soru bu arada yayından kalktıysa oy yazılmaz.
      db
        .prepare(
          `INSERT INTO question_votes (question_id, voter_hash, value, ip_hash, created_at)
           SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM questions WHERE id = ?1 AND status = 'published')`,
        )
        .bind(questionId, voterHash, value, ipHash, nowIso(nowMs)),
      // Yeni oyun payı eklenir (kayıt yazılamadıysa pay sıfırdır).
      db
        .prepare(
          `UPDATE questions SET like_count = like_count + ${SHARE(1)}, dislike_count = dislike_count + ${SHARE(-1)}
            WHERE id = ?1`,
        )
        .bind(questionId, voterHash),
    );
  }
  statements.push(
    db
      .prepare(
        `SELECT like_count AS likes, dislike_count AS dislikes,
                COALESCE((SELECT value FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2), 0) AS mine
           FROM questions WHERE id = ?1`,
      )
      .bind(questionId, voterHash),
  );
  const results = await db.batch<{ likes: number; dislikes: number; mine: VoteValue }>(statements);
  const after = results.at(-1)?.results[0];
  if (!after) return null;
  return { path, mine: after.mine, likes: after.likes, dislikes: after.dislikes, changed: true };
}
