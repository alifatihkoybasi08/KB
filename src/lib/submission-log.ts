// Günlük gönderim sınırlarının kaydı (göç 0011). Soru ve yorum sınırları bu tablodan sayılır: gönderen kişi gönderdiğini
// takip bağlantısıyla silse de gönderim o gün sınıra sayılır. Her satırda yalnız türü, cihaz ve bağlantı özeti (soru ve
// yorum satırlarındaki özetlerin aynısı) ve zamanı vardır. Satırlar SUBMISSION_LOG_DAYS gün sonra bakım göreviyle silinir.
//
// Cihaz sınırı cihaz çereziyle sayılır. Çerezi gelmeyen gönderimler (çerezleri kapalı tarayıcı ya da form gönderen bir
// program) aynı bağlantıdan geliyorsa tek cihazdan gelmiş sayılır: çerez göndermemek cihaz sınırını kaldırmaz. Aynı ağdaki
// çerezli ziyaretçilerin gönderimleri bu sayıya girmez; kimse başkasının yüzünden sınıra takılmaz.
//
// Sınır iki kez denetlenir: gönderim başında (fotoğraflar yüklenmeden, anlaşılır uyarı için) ve gönderimi yazan toplu
// işlemin (batch) içinde, gönderimin yazılma koşulu olarak (underDailyLimits). Aynı anda gelen gönderimler başta aynı
// sayıyı görse de toplu işlemler sırayla çalışır: sınırı birlikte aşamazlar.
import { addDays, type SqlGuard } from "./db.ts";

export type SubmissionKind = "question" | "comment";

/** Kaydın tutulduğu süre (gün): sınır son 24 saati sayar, bir günlük pay bırakılır. */
export const SUBMISSION_LOG_DAYS = 2;

export interface RecentSubmissions {
  /** Bu cihazın gönderimleri; çerezi gelmeyen gönderimde aynı bağlantının çerezsiz gönderimleri. */
  device: number;
  ip: number;
}

/** Dolan sınır: cihazınki, çerezi gelmeyen gönderimlerinki (bağlantı başına tek cihaz) ya da bağlantınınki. */
export type FilledLimit = "device" | "cookieless" | "ip";

/** Çerezi gelmeyen gönderimlerin sınırı dolunca gösterilen uyarı (soru ve yorum formu). */
export const COOKIELESS_LIMIT_MESSAGE =
  "Tarayıcında çerezler kapalı görünüyor. Çerezsiz gönderimler internet bağlantısı başına sayılır ve bugünkü sınır doldu. Çerezlere izin verip yeniden gönder ya da yarın tekrar dene.";

/** Ayarlardaki günlük sınırlar (Ayarlar → Soru alma, Ayarlar → Yorumlar). */
export interface DailyLimits {
  perDevicePerDay: number;
  perIpPerDay: number;
}

/** Sınırların saydığı gönderimler: sayıyı veren iki alt sorgu. Özeti olmayan sınırın sayısı her zaman 0'dır. */
function counts(
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  nowMs: number,
): { device: SqlGuard; ip: SqlGuard } {
  const since = addDays(nowMs, -1);
  const select = (where: string, hash: string | null): SqlGuard => ({
    sql: `(SELECT COUNT(*) FROM submission_log WHERE kind = ? AND ${where} AND created_at > ?)`,
    params: [kind, hash ?? "", since],
  });
  return {
    device: deviceHash ? select("device_hash = ?", deviceHash) : select("ip_hash = ? AND device_hash IS NULL", ipHash),
    ip: select("ip_hash = ?", ipHash),
  };
}

/**
 * Son 24 saatte bu cihazdan ve bu bağlantıdan yapılan gönderimleri sayan sorgu. Gönderimi yazan toplu işlemde de
 * kullanılır: gönderim yazılmazsa hangi sınırın dolduğunu söyler.
 */
export function recentSubmissionsStatement(
  db: D1Database,
  kind: SubmissionKind,
  deviceHash: string | null,
  ipHash: string | null,
  nowMs: number,
): D1PreparedStatement {
  const { device, ip } = counts(kind, deviceHash, ipHash, nowMs);
  return db.prepare(`SELECT ${device.sql} AS device_count, ${ip.sql} AS ip_count`).bind(...device.params, ...ip.params);
}

/** recentSubmissionsStatement sonucunun satırı. */
export function readRecentSubmissions(row: Record<string, unknown> | null | undefined): RecentSubmissions {
  return { device: Number(row?.device_count ?? 0), ip: Number(row?.ip_count ?? 0) };
}

/** Son 24 saatte bu cihazdan ve bu bağlantıdan yapılan gönderimlerin sayısı. */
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

/** Dolan sınır: önce cihazınki, sonra bağlantınınki. */
export function exceededLimit(
  recent: RecentSubmissions,
  deviceHash: string | null,
  limits: DailyLimits,
): FilledLimit | null {
  if (recent.device >= limits.perDevicePerDay) return deviceHash ? "device" : "cookieless";
  if (recent.ip >= limits.perIpPerDay) return "ip";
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
  const { device, ip } = counts(kind, deviceHash, ipHash, nowMs);
  return {
    sql: `${device.sql} < ? AND ${ip.sql} < ?`,
    params: [...device.params, limits.perDevicePerDay, ...ip.params, limits.perIpPerDay],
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
