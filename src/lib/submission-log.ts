// Günlük gönderim sınırlarının kaydı (göç 0011). Soru ve yorum sınırları bu tablodan sayılır: gönderen kişi gönderdiğini
// takip bağlantısıyla silse de gönderim o gün sınıra sayılır. Her satırda yalnız türü, cihaz ve bağlantı özeti (soru ve
// yorum satırlarındaki özetlerin aynısı) ve zamanı vardır. Satırlar SUBMISSION_LOG_DAYS gün sonra bakım göreviyle silinir.
//
// Sınır iki kez denetlenir: gönderim başında (fotoğraflar yüklenmeden, anlaşılır uyarı için) ve gönderimi yazan toplu
// işlemin (batch) içinde, gönderimin yazılma koşulu olarak (underDailyLimits). Aynı anda gelen gönderimler başta aynı
// sayıyı görse de toplu işlemler sırayla çalışır: sınırı birlikte aşamazlar.
import { addDays, type SqlGuard } from "./db.ts";

export type SubmissionKind = "question" | "comment";

/** Kaydın tutulduğu süre (gün): sınır son 24 saati sayar, bir günlük pay bırakılır. */
export const SUBMISSION_LOG_DAYS = 2;

export interface RecentSubmissions {
  device: number;
  ip: number;
}

/** Ayarlardaki günlük sınırlar (Ayarlar → Soru alma, Ayarlar → Yorumlar). */
export interface DailyLimits {
  perDevicePerDay: number;
  perIpPerDay: number;
}

/**
 * Son 24 saatte bu cihazdan ve bu bağlantıdan yapılan gönderimleri sayan sorgu (özet yoksa 0). Gönderimi yazan toplu
 * işlemde de kullanılır: gönderim yazılmazsa hangi sınırın dolduğunu söyler.
 */
export function recentSubmissionsStatement(
  db: D1Database,
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  nowMs: number,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM submission_log WHERE kind = ?1 AND device_hash = ?2 AND created_at > ?4) AS device_count,
              (SELECT COUNT(*) FROM submission_log WHERE kind = ?1 AND ip_hash = ?3 AND created_at > ?4) AS ip_count`,
    )
    .bind(kind, deviceHash ?? "", ipHash ?? "", addDays(nowMs, -1));
}

/** recentSubmissionsStatement sonucunun satırı. */
export function readRecentSubmissions(row: Record<string, unknown> | null | undefined): RecentSubmissions {
  return { device: Number(row?.device_count ?? 0), ip: Number(row?.ip_count ?? 0) };
}

/** Son 24 saatte bu cihazdan ve bu bağlantıdan yapılan gönderimlerin sayısı (özet yoksa 0). */
export async function recentSubmissions(
  db: D1Database,
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  nowMs: number,
): Promise<RecentSubmissions> {
  return readRecentSubmissions(
    await recentSubmissionsStatement(db, kind, deviceHash, ipHash, nowMs).first<Record<string, unknown>>(),
  );
}

/** Dolan sınır: önce cihazınki, sonra bağlantınınki. Özeti olmayan sınır sayılmaz. */
export function exceededLimit(
  recent: RecentSubmissions,
  deviceHash: string | null,
  ipHash: string | null,
  limits: DailyLimits,
): "device" | "ip" | null {
  if (deviceHash && recent.device >= limits.perDevicePerDay) return "device";
  if (ipHash && recent.ip >= limits.perIpPerDay) return "ip";
  return null;
}

/**
 * Gönderimi yazan sorgunun koşulu: cihazın ve bağlantının son 24 saatteki gönderimleri sınırın altında (exceededLimit
 * ile aynı kural, toplu işlemin içinde).
 */
export function underDailyLimits(
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  limits: DailyLimits,
  nowMs: number,
): SqlGuard {
  const since = addDays(nowMs, -1);
  return {
    sql: `(? IS NULL OR (SELECT COUNT(*) FROM submission_log WHERE kind = ? AND device_hash = ? AND created_at > ?) < ?)
      AND (? IS NULL OR (SELECT COUNT(*) FROM submission_log WHERE kind = ? AND ip_hash = ? AND created_at > ?) < ?)`,
    params: [
      deviceHash,
      kind,
      deviceHash,
      since,
      limits.perDevicePerDay,
      ipHash,
      kind,
      ipHash,
      since,
      limits.perIpPerDay,
    ],
  };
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
