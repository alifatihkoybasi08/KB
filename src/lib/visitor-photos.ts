// Ziyaretçi fotoğraflarının (soru ve yorum fotoğrafları) payı ve günlük sınırı (göç 0013; docs/MIMARI.md "Soru-cevap").
// Boyutlar visitor_photo_bytes tablosundan okunur: tetikleyiciler fotoğraf eklenince ve silinince günceller, denetim iki
// satır okur. Pay, deponun (R2) ücretsiz alanında hocanın videolarına ve ses kayıtlarına yer bırakır; günlük sınır payın
// bir günde dolmasını önler. İkisi de panelden ayarlanır (Ayarlar → Soru alma).
import { nowIso } from "./db.ts";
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

export async function visitorPhotoBytes(db: D1Database, nowMs: number): Promise<VisitorPhotoBytes> {
  const row = await db
    .prepare(
      `SELECT COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = 'all'), 0) AS total,
              COALESCE((SELECT bytes FROM visitor_photo_bytes WHERE period = ?1), 0) AS today`,
    )
    .bind(nowIso(nowMs).slice(0, 10))
    .first<VisitorPhotoBytes>();
  return { total: row?.total ?? 0, today: row?.today ?? 0 };
}

/** Eklenecek fotoğraflar (bayt) payı ya da günlük sınırı aşıyorsa ziyaretçiye gösterilecek hata; aşmıyorsa null. */
export function photoLimitError(usage: VisitorPhotoBytes, adding: number, limits: PhotoLimits): string | null {
  if (adding <= 0) return null;
  if (usage.total + adding > limits.photoShareMb * MB) return PHOTO_SHARE_FULL;
  if (usage.today + adding > limits.photoDailyMb * MB) return PHOTO_DAY_FULL;
  return null;
}

/** Gönderimdeki fotoğrafları denetler: fotoğraf yoksa veritabanına gidilmez. */
export async function checkVisitorPhotos(
  db: D1Database,
  images: readonly { bytes: Uint8Array }[],
  limits: PhotoLimits,
  nowMs: number,
): Promise<string | null> {
  const adding = images.reduce((sum, image) => sum + image.bytes.length, 0);
  if (adding === 0) return null;
  return photoLimitError(await visitorPhotoBytes(db, nowMs), adding, limits);
}

/** Paneldeki gösterge için: payın bayt karşılığı. */
export function photoShareBytes(limits: PhotoLimits): number {
  return limits.photoShareMb * MB;
}
