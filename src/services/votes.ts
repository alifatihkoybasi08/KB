// Soru oyları: ziyaretçi yayındaki bir soruyu beğenir ya da beğenmez. Üyelik yoktur; ziyaretçi, tarayıcısına
// yazılan rastgele cihaz çerezinin özetiyle (HMAC) tanınır. Aynı cihaz bir soruya tek oy verir, oyunu
// değiştirebilir ya da geri alabilir.
//
// Sayılar (like_count, dislike_count) sorunun satırında tutulur ve her oyda, oy kaydıyla aynı toplu işlemde
// (transaction) güncellenir: eski oyun payı düşülür, yeni oyun payı eklenir. Böylece aynı anda gelen iki
// istek sayıları bozamaz. Oy kayıtları 30 gün sonra silinir (KVKK); sayılar korunur.
//
// Her oy işlemi (vermek, değiştirmek, geri almak) birkaç satır yazar. Günlük sayaçlar (vote_counts, göç 0013) bunu
// cihaz, ağ ve site başına sınırlar; sınırdaki istek hiçbir şey yazmaz. Oyu değişmeyen istek sayılmaz. Yeni oyda
// ayrıca ağ başına oy sınırları (oy kayıtlarından sayılır) vardır. Sınırlar iki kez denetlenir: önce okunan durumla
// (doğru uyarı için), sonra toplu işlemin her yazmasında aynı koşulla (VOTE_ALLOWED); aynı anda gelen istekler okumada
// sınırın altında görünse de toplu işlemler sırayla çalıştığı için sınırı birlikte aşamaz.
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

const V = LIMITS.votes;

/**
 * Bir oy işleminin yazılabilmesinin koşulu; toplu işlemdeki her yazmanın WHERE'inde aynen durur. Parametreler: ?1 soru,
 * ?2 cihaz özeti, ?3 ağ özeti (yoksa NULL), ?4 gün, ?5 son 24 saatin başı, ?6 oy (1, -1 ya da 0). Sınırlar koddaki
 * sabit sayılardır. Soru yayında olmalı; cihazın, sitenin ve ağın bugünkü oy işlemleri sınırın altında olmalı; yeni oyda
 * (cihazın bu soruda oyu yoksa) ağdan son 24 saatte verilen yeni oylar da. voteLimitError aynı kuralları okunan durumla
 * uygular.
 */
const VOTE_ALLOWED = `EXISTS (SELECT 1 FROM questions WHERE id = ?1 AND status = 'published')
  AND COALESCE((SELECT actions FROM vote_counts WHERE scope = 'device' AND hash = ?2 AND day = ?4), 0) < ${V.actionsPerDevicePerDay}
  AND COALESCE((SELECT actions FROM vote_counts WHERE scope = 'site' AND hash = '' AND day = ?4), 0) < ${V.actionsPerDay}
  AND (?3 IS NULL
       OR COALESCE((SELECT actions FROM vote_counts WHERE scope = 'ip' AND hash = ?3 AND day = ?4), 0) < ${V.actionsPerIpPerDay})
  AND (?6 = 0 OR ?3 IS NULL
       OR EXISTS (SELECT 1 FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2)
       OR ((SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND question_id = ?1 AND created_at >= ?5)
             < ${V.perIpPerQuestionPerDay}
           AND (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND created_at >= ?5) < ${V.perIpPerDay}))`;

/** Sorunun, bu cihazın oyunun ve sınırların o anki durumu (parametreler VOTE_ALLOWED'daki gibi). */
const VOTE_STATE = `SELECT q.id, q.slug, q.like_count AS likes, q.dislike_count AS dislikes,
         q.status = 'published' AS published,
         (SELECT value FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2) AS current,
         COALESCE((SELECT actions FROM vote_counts WHERE scope = 'device' AND hash = ?2 AND day = ?4), 0) AS device_actions,
         COALESCE((SELECT actions FROM vote_counts WHERE scope = 'ip' AND hash = ?3 AND day = ?4), 0) AS ip_actions,
         COALESCE((SELECT actions FROM vote_counts WHERE scope = 'site' AND hash = '' AND day = ?4), 0) AS site_actions,
         (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND question_id = ?1 AND created_at >= ?5) AS ip_question,
         (SELECT COUNT(*) FROM question_votes WHERE ip_hash = ?3 AND created_at >= ?5) AS ip_day,
         ${VOTE_ALLOWED} AS allowed
    FROM questions q WHERE q.id = ?1`;

interface VoteState {
  id: number;
  slug: string;
  likes: number;
  dislikes: number;
  published: number;
  current: 1 | -1 | null;
  device_actions: number;
  ip_actions: number;
  site_actions: number;
  ip_question: number;
  ip_day: number;
  allowed: number;
}

/** Okunan durumda oy işlemini durduran sınır; yoksa null. Kurallar VOTE_ALLOWED'dakilerle aynıdır. */
function voteLimitError(state: VoteState, value: VoteValue, ipHash: string | null): HttpError | null {
  if (state.site_actions >= V.actionsPerDay) {
    return new HttpError(429, "Bugün çok sayıda oy verildi. Oylar yarın yeniden açılacak.");
  }
  if (state.device_actions >= V.actionsPerDevicePerDay) {
    return new HttpError(429, "Bugün çok fazla oy verdin ya da oyunu çok kez değiştirdin. Yarın tekrar dene.");
  }
  if (ipHash && state.ip_actions >= V.actionsPerIpPerDay) {
    return new HttpError(429, "Bu ağdan bugün çok fazla oy verildi. Lütfen daha sonra tekrar dene.");
  }
  if (
    ipHash &&
    value !== 0 &&
    state.current === null &&
    (state.ip_question >= V.perIpPerQuestionPerDay || state.ip_day >= V.perIpPerDay)
  ) {
    return new HttpError(429, "Bu ağdan kısa sürede çok fazla oy verildi. Lütfen daha sonra tekrar dene.");
  }
  return null;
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
  const params = [questionId, voterHash, ipHash, voteDay(nowMs), addDays(nowMs, -1), value] as const;
  const state = await db
    .prepare(VOTE_STATE)
    .bind(...params)
    .first<VoteState>();
  if (!state?.published) return null;
  const path = state.slug ? `/sorular/${state.id}-${state.slug}` : `/sorular/${state.id}`;
  const current: VoteValue = state.current ?? 0;
  if (current === value) {
    return { path, mine: current, likes: state.likes, dislikes: state.dislikes, changed: false };
  }
  const limited = voteLimitError(state, value, ipHash);
  if (limited) throw limited;

  // Her yazma VOTE_ALLOWED'a bağlıdır ve koşul hepsinde aynı sonucu verir: koşulun okuduğu sayaçlar en son yazılır,
  // oy kaydı da silinip yeniden eklenmez (eklenir ya da değiştirilir), yani "bu cihazın oyu var mı" sorusunun cevabı
  // ancak koşul tuttuysa ve evet yönünde değişir. Toplu işlemler sırayla çalıştığı için aynı anda gelen istekler
  // sınırı birlikte aşamaz. İlk sorgu, koşulun bu toplu işlemdeki sonucunu ve dolan sınırı okur.
  const statements = [
    db.prepare(VOTE_STATE).bind(...params),
    // Eski oyun payı düşülür.
    db
      .prepare(
        `UPDATE questions SET like_count = MAX(0, like_count - ${SHARE(1)}),
                              dislike_count = MAX(0, dislike_count - ${SHARE(-1)})
          WHERE id = ?1 AND ${VOTE_ALLOWED}`,
      )
      .bind(...params),
  ];
  if (value === 0) {
    statements.push(
      db
        .prepare(`DELETE FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2 AND ${VOTE_ALLOWED}`)
        .bind(...params),
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO question_votes (question_id, voter_hash, value, ip_hash, created_at)
           SELECT ?1, ?2, ?6, ?3, ?7 WHERE ${VOTE_ALLOWED}
           ON CONFLICT (question_id, voter_hash) DO UPDATE
             SET value = excluded.value, ip_hash = excluded.ip_hash, created_at = excluded.created_at`,
        )
        .bind(...params, nowIso(nowMs)),
      // Yeni oyun payı eklenir.
      db
        .prepare(
          `UPDATE questions SET like_count = like_count + ${SHARE(1)}, dislike_count = dislike_count + ${SHARE(-1)}
            WHERE id = ?1 AND ${VOTE_ALLOWED}`,
        )
        .bind(...params),
    );
  }
  statements.push(
    // İşlem cihazın, sitenin ve ağın günlük sayacına sayılır: tek sorguda, koşul bütün satırlar için yazmadan önce
    // değerlendirilir (sorgu yazdığı tabloyu okuduğu için SQLite seçilen satırları önce ayrı bir tabloya alır).
    db
      .prepare(
        `INSERT INTO vote_counts (scope, hash, day, actions)
         SELECT column1, column2, ?4, 1 FROM (VALUES ('device', ?2), ('site', ''), ('ip', ?3))
          WHERE column2 IS NOT NULL AND ${VOTE_ALLOWED}
         ON CONFLICT (scope, hash, day) DO UPDATE SET actions = actions + 1`,
      )
      .bind(...params),
    db
      .prepare(
        `SELECT like_count AS likes, dislike_count AS dislikes,
                COALESCE((SELECT value FROM question_votes WHERE question_id = ?1 AND voter_hash = ?2), 0) AS mine
           FROM questions WHERE id = ?1`,
      )
      .bind(questionId, voterHash),
  );
  const results = await db.batch(statements);
  const measured = results[0]?.results[0] as VoteState | undefined;
  if (!measured?.allowed) {
    // Okumadan sonra soru yayından kalktı ya da aynı anda gelen istekler sınırı doldurdu: hiçbir şey yazılmadı.
    if (!measured?.published) return null;
    throw voteLimitError(measured, value, ipHash) ?? new Error("Oy yazılmadı ama dolan bir sınır da bulunamadı.");
  }
  const after = results.at(-1)?.results[0] as { likes: number; dislikes: number; mine: VoteValue } | undefined;
  if (!after) return null;
  return { path, mine: after.mine, likes: after.likes, dislikes: after.dislikes, changed: true };
}
