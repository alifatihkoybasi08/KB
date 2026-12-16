// Günlük gönderim sınırlarının kaydı (göç 0011). Soru ve yorum sınırları bu tablodan sayılır: gönderen kişi gönderdiğini
// takip bağlantısıyla silse de gönderim o gün sınıra sayılır. Her satırda yalnız türü, cihaz ve bağlantı özeti (soru ve
// yorum satırlarındaki özetlerin aynısı) ve zamanı vardır. Satırlar SUBMISSION_LOG_DAYS gün sonra bakım göreviyle silinir.
import { addDays, type SqlGuard } from "./db.ts";

export type SubmissionKind = "question" | "comment";

/** Kaydın tutulduğu süre (gün): sınır son 24 saati sayar, bir günlük pay bırakılır. */
export const SUBMISSION_LOG_DAYS = 2;

/** Son 24 saatte bu cihazdan ve bu bağlantıdan yapılan gönderimlerin sayısı (özet yoksa 0). */
export async function recentSubmissions(
  db: D1Database,
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  nowMs: number,
): Promise<{ device: number; ip: number }> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM submission_log WHERE kind = ?1 AND device_hash = ?2 AND created_at > ?4) AS device_count,
              (SELECT COUNT(*) FROM submission_log WHERE kind = ?1 AND ip_hash = ?3 AND created_at > ?4) AS ip_count`,
    )
    .bind(kind, deviceHash ?? "", ipHash ?? "", addDays(nowMs, -1))
    .first<{ device_count: number; ip_count: number }>();
  return { device: row?.device_count ?? 0, ip: row?.ip_count ?? 0 };
}

/**
 * Gönderimi kaydeden sorgu. Gönderimi yazan toplu işleme (batch) eklenir: gönderim yazılmazsa kayıt da yazılmaz.
 * onlyIf verilirse kayıt yalnız bu koşul doğruysa yazılır (ör. koşullu yazılan yorum gerçekten yazıldıysa).
 */
export function logSubmissionStatement(
  db: D1Database,
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  createdAt: string,
  onlyIf?: SqlGuard,
): D1PreparedStatement {
  const insert = "INSERT INTO submission_log (kind, device_hash, ip_hash, created_at)";
  if (onlyIf) {
    return db
      .prepare(`${insert} SELECT ?, ?, ?, ? WHERE ${onlyIf.sql}`)
      .bind(kind, deviceHash, ipHash, createdAt, ...onlyIf.params);
  }
  return db.prepare(`${insert} VALUES (?, ?, ?, ?)`).bind(kind, deviceHash, ipHash, createdAt);
}
