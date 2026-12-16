// Ziyaretçi fotoğraflarının (soru ve yorum fotoğrafları) payı ve günlük sınırı (göç 0013; docs/MIMARI.md "Soru-cevap").
// Boyutlar visitor_photo_bytes tablosundan okunur: tetikleyiciler fotoğraf eklenince ve silinince günceller, denetim iki
// satır okur. Pay, deponun (R2) ücretsiz alanında hocanın videolarına ve ses kayıtlarına yer bırakır; günlük sınır payın
// bir günde dolmasını önler. İkisi de panelden ayarlanır (Ayarlar → Soru alma). Gönderim başındaki denetimden sonra
// aynı kural gönderimi yazan toplu işlemde de uygulanır (photoRoomGuard): aynı anda gelen gönderimler sınırı birlikte
// aşamaz.
import { nowIso, type SqlGuard } from "./db.ts";
import type { Settings } from "./settings.ts";

const MB = 1000 * 1000;

/** Ziyaretçi fotoğraflarının UPLOADS kovasındaki klasörleri: soru ve yorum fotoğrafları (hocanınkiler "cevaplar/"). */
export const QUESTION_PHOTO_PREFIX = "sorular/";
export const COMMENT_PHOTO_PREFIX = "yorumlar/";

export interface VisitorPhotoBytes {
  /** Bütün ziyaretçi fotoğraflarının toplam boyutu (bayt). */
  total: number;
  /** Bugün (UTC) yüklenenlerin toplamı (bayt); silinenler de sayılır. */
  today: number;
}

export type PhotoLimits = Pick<Settings["questions"], "photoShareMb" | "photoDailyMb">;

export const PHOTO_SHARE_FULL = "Şu an yeni fotoğraf kabul edilemiyor. Fotoğrafı çıkarıp yeniden gönderebilirsin.";
export const PHOTO_DAY_FULL =
  "Bugün yüklenebilecek fotoğraf sınırına ulaşıldı. Fotoğrafı çıkarıp yeniden gönderebilir ya da yarın tekrar deneyebilirsin.";

/** Payın günü (UTC): tetikleyiciler fotoğrafın created_at değerinin ilk on karakterini kullanır. */
function photoDay(nowMs: number): string {
  return nowIso(nowMs).slice(0, 10);
}

/** Ziyaretçi fotoğraflarının boyutlarını okuyan sorgu; gönderimi yazan toplu işlemde de kullanılır. */
export function visitorPhotoBytesStatement(db: D1Database, nowMs: number): D1PreparedStatement {
  return db
    .prepare(
      `SELECT COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = 'all'), 0) AS total,
              COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = ?1), 0) AS today`,
    )
    .bind(photoDay(nowMs));
}

/** visitorPhotoBytesStatement sonucunun satırı. */
export function readVisitorPhotoBytes(row: Record<string, unknown> | null | undefined): VisitorPhotoBytes {
  return { total: Number(row?.total ?? 0), today: Number(row?.today ?? 0) };
}

export async function visitorPhotoBytes(db: D1Database, nowMs: number): Promise<VisitorPhotoBytes> {
  return readVisitorPhotoBytes(await visitorPhotoBytesStatement(db, nowMs).first<Record<string, unknown>>());
}

/** Eklenecek fotoğraflar (bayt) payı ya da günlük sınırı aşıyorsa ziyaretçiye gösterilecek hata; aşmıyorsa null. */
export function photoLimitError(usage: VisitorPhotoBytes, adding: number, limits: PhotoLimits): string | null {
  if (adding <= 0) return null;
  if (usage.total + adding > limits.photoShareMb * MB) return PHOTO_SHARE_FULL;
  if (usage.today + adding > limits.photoDailyMb * MB) return PHOTO_DAY_FULL;
  return null;
}

/**
 * Gönderimi yazan sorgunun koşulu: eklenecek fotoğraflar (bayt) payı ve günlük sınırı aşmıyor (photoLimitError ile aynı
 * kural, toplu işlemin içinde). Fotoğraf yoksa koşul her zaman doğrudur.
 */
export function photoRoomGuard(adding: number, limits: PhotoLimits, nowMs: number): SqlGuard {
  if (adding <= 0) return { sql: "1", params: [] };
  return {
    sql: `(COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = 'all'), 0) + ? <= ?
      AND COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = ?), 0) + ? <= ?)`,
    params: [adding, limits.photoShareMb * MB, photoDay(nowMs), adding, limits.photoDailyMb * MB],
  };
}

/** Gönderimdeki fotoğrafların toplam boyutu (bayt). */
export function photoBytes(images: readonly { bytes: Uint8Array }[]): number {
  return images.reduce((sum, image) => sum + image.bytes.length, 0);
}

/** Gönderimdeki fotoğrafları denetler: fotoğraf yoksa veritabanına gidilmez. */
export async function checkVisitorPhotos(
  db: D1Database,
  images: readonly { bytes: Uint8Array }[],
  limits: PhotoLimits,
  nowMs: number,
): Promise<string | null> {
  const adding = photoBytes(images);
  if (adding === 0) return null;
  return photoLimitError(await visitorPhotoBytes(db, nowMs), adding, limits);
}

/** Paneldeki gösterge için: payın bayt karşılığı. */
export function photoShareBytes(limits: PhotoLimits): number {
  return limits.photoShareMb * MB;
}
