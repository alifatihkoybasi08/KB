// Soru oyları: ziyaretçi yayındaki bir soruyu beğenir ya da beğenmez. Üyelik yoktur; ziyaretçi, tarayıcısına
// yazılan rastgele cihaz çerezinin özetiyle (HMAC) tanınır. Aynı cihaz bir soruya tek oy verir, oyunu
// değiştirebilir ya da geri alabilir.
//
// Sayılar (like_count, dislike_count) sorunun satırında tutulur ve her oyda, oy kaydıyla aynı toplu işlemde
// (transaction) güncellenir: eski oyun payı düşülür, yeni oyun payı eklenir. Böylece aynı anda gelen iki
// istek sayıları bozamaz. Oy kayıtları 30 gün sonra silinir (KVKK); sayılar korunur.
//
// Her oy işlemi (vermek, değiştirmek, geri almak) birkaç satır yazar. Günlük sayaçlar (vote_counts, göç 0013) bunu
// cihaz, ağ ve site başına sınırlar: denetim üç satır okur, sınırdaki istek hiçbir şey yazmaz. Oyu değişmeyen istek
// sayılmaz. Yeni oyda ayrıca ağ başına oy sınırları (oy kayıtlarından sayılır) vardır.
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

/** Oy sayaçlarının günü (UTC); bakım görevi önceki günlerin satırlarını siler. */
export function voteDay(nowMs: number): string {
  return nowIso(nowMs).slice(0, 10);
}

/** Bir oy işlemini cihazın, ağın ve sitenin günlük sayacına ekleyen sorgular (oyla aynı toplu işlemde). */
function countVoteStatements(db: D1Database, voterHash: string, ipHash: string | null, day: string) {
  const upsert = `INSERT INTO vote_counts (scope, hash, day, actions) VALUES (?1, ?2, ?3, 1)
                  ON CONFLICT (scope, hash, day) DO UPDATE SET actions = actions + 1`;
  const statements = [db.prepare(upsert).bind("device", voterHash, day), db.prepare(upsert).bind("site", "", day)];
  if (ipHash) statements.push(db.prepare(upsert).bind("ip", ipHash, day));
  return statements;
}

/**
 * Oyu kaydeder ve sorunun güncel sayılarını döner. Soru yayında değilse null döner. Bugünkü oy işlemleri cihazın,
 * ağın ya da sitenin sınırındaysa ya da aynı ağdan kısa sürede çok sayıda yeni oy geldiyse 429 hatası verir.
 */
export async function castVote(
  db: D1Database,
  input: { questionId: number; voterHash: string; ipHash: string | null; value: VoteValue; nowMs?: number },
): Promise<VoteResult | null> {
  const { questionId, voterHash, ipHash, value } = input;
  const nowMs = input.nowMs ?? Date.now();
  const day = voteDay(nowMs);
  const state = await db
    .prepare(
      `SELECT q.id, q.slug, q.like_count AS likes, q.dislike_count AS dislikes,
              (SELECT value FROM question_votes WHERE question_id = q.id AND voter_hash = ?2) AS current,
              COALESCE((SELECT actions FROM vote_counts WHERE scope = 'device' AND hash = ?2 AND day = ?4), 0) AS device_actions,
              COALESCE((SELECT actions FROM vote_counts WHERE scope = 'ip' AND hash = ?3 AND day = ?4), 0) AS ip_actions,
              COALESCE((SELECT actions FROM vote_counts WHERE scope = 'site' AND hash = '' AND day = ?4), 0) AS site_actions
         FROM questions q WHERE q.id = ?1 AND q.status = 'published'`,
    )
    .bind(questionId, voterHash, ipHash ?? "", day)
    .first<{
      id: number;
      slug: string;
      likes: number;
      dislikes: number;
      current: 1 | -1 | null;
      device_actions: number;
      ip_actions: number;
      site_actions: number;
    }>();
  if (!state) return null;
  const path = state.slug ? `/sorular/${state.id}-${state.slug}` : `/sorular/${state.id}`;
  const current: VoteValue = state.current ?? 0;
  if (current === value) {
    return { path, mine: current, likes: state.likes, dislikes: state.dislikes, changed: false };
  }
  if (state.site_actions >= LIMITS.votes.actionsPerDay) {
    throw new HttpError(429, "Bugün çok sayıda oy verildi. Oylar yarın yeniden açılacak.");
  }
  if (state.device_actions >= LIMITS.votes.actionsPerDevicePerDay) {
    throw new HttpError(429, "Bugün çok fazla oy verdin ya da oyunu çok kez değiştirdin. Yarın tekrar dene.");
  }
  if (ipHash && state.ip_actions >= LIMITS.votes.actionsPerIpPerDay) {
    throw new HttpError(429, "Bu ağdan bugün çok fazla oy verildi. Lütfen daha sonra tekrar dene.");
  }
  // Yeni oyda ağ başına oy sınırları da uygulanır (son 24 saatteki oy kayıtlarından sayılır).
  if (current === 0 && ipHash) {
    const recent = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?1 AND created_at >= ?2) AS ip_day,
                (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?1 AND question_id = ?3 AND created_at >= ?2) AS ip_question`,
      )
      .bind(ipHash, addDays(nowMs, -1), questionId)
      .first<{ ip_day: number; ip_question: number }>();
    if (
      (recent?.ip_question ?? 0) >= LIMITS.votes.perIpPerQuestionPerDay ||
      (recent?.ip_day ?? 0) >= LIMITS.votes.perIpPerDay
    ) {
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
  statements.push(...countVoteStatements(db, voterHash, ipHash, day));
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
