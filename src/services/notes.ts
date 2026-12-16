// Ders notlarının resimleri. Resim panelde not yazılırken yüklenir ve notun metninde anahtarıyla anılır
// (<img data-gorsel="ders-notlari/<20 onaltılık>.jpg">). Depo (R2) ile veritabanı arasındaki kurallar
// lib/storage.ts'teki "işlem kutusu" desenidir:
//
//   * Yükleme (storeNoteImage): dosya önce "kullanılmazsa silinecek" diye işaretlenir, sonra depoya yazılır. Bekleme
//     payı 24 saattir: resim not yazılırken yüklenir, not ancak hoca kaydedince yazılır.
//   * Kayıt (noteImageStatements): metinde geçen resimlerin işaretleri notu yazan toplu işlemde kaldırılır; metinden
//     çıkan ve hiçbir notta geçmeyen resimler aynı işlemde "hemen silinecek" diye işaretlenir, işlemden sonra silinir.
//   * Silme: notun resimleri, başka bir notta geçmiyorsa aynı işlemde işaretlenir ve silinir.
//
// Aynı resim birden çok notta geçebilir (panelde bir nottan kopyalanıp ötekine yapıştırılırsa); onu kullanan son not
// da bırakınca silinir. Kaydedilmeyen notun resimlerini bekleme payı dolunca bakım görevi siler.
import type { Bindings } from "../bindings.ts";
import { randomBytes, toHex } from "../lib/crypto.ts";
import { nowIso, type SqlGuard } from "../lib/db.ts";
import { HttpError } from "../lib/http.ts";
import { sanitizeImage } from "../lib/images.ts";
import { putPublicObject } from "../lib/media.ts";
import { discardUnusedNoteImagesStatements, forgetStatements, reserve, type StoredObject } from "../lib/storage.ts";
import { storageUsage } from "../lib/videos.ts";
import { NOTE_IMAGE_PREFIX, noteImageKeys } from "../shared/notes.ts";
import { formatBytes, STORAGE_LIMIT_BYTES, storageFree } from "../shared/video.ts";

/** Yüklenen resmin, notu kaydetmeden önce bekleyebileceği en uzun süre. */
export const NOTE_IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;

/** Bir sorguda denetlenen anahtar sayısı (D1: sorgu başına en çok 100 parametre). */
const KEYS_PER_STATEMENT = 80;

export interface StoredNoteImage {
  key: string;
  width: number;
  height: number;
}

/**
 * Resmi doğrular, üst verisini siler ve depoya yazar. Geçersiz dosyada ImageError, depo doluysa 422 fırlatır (ücretsiz
 * alan aşılmaz; video ve ses yüklemesindeki kural). Anahtar rastgeledir: aynı dosya iki kez yüklenirse iki ayrı resim
 * olur (biri silinince öteki bozulmaz).
 */
export async function storeNoteImage(env: Bindings, bytes: Uint8Array, nowMs = Date.now()): Promise<StoredNoteImage> {
  const image = sanitizeImage(bytes);
  const usage = await storageUsage(env);
  if (usage.usedBytes + image.bytes.byteLength > STORAGE_LIMIT_BYTES) {
    throw new HttpError(
      422,
      `Depoda yer yok: resim ${formatBytes(image.bytes.byteLength)}, boş alan ${formatBytes(storageFree(usage))}. ` +
        "Öğrenciler → Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açabilirsiniz.",
    );
  }
  const key = `${NOTE_IMAGE_PREFIX}/${toHex(randomBytes(10))}.${image.extension}`;
  await reserve(env.DB, [{ bucket: "media", key }], nowMs, NOTE_IMAGE_GRACE_MS);
  await putPublicObject(env.MEDIA, key, image);
  return { key, width: image.width, height: image.height };
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
  return groups;
}

/** Metinde olup önceki metinde olmayan resimler (kayıtta yalnız bunların depoda olduğu denetlenir). */
export function addedNoteImages(html: string, previousHtml: string): string[] {
  const previous = new Set(noteImageKeys(previousHtml));
  return noteImageKeys(html).filter((key) => !previous.has(key));
}

/**
 * Anahtarlardan depoda bulunmayacak olanlar: ne yüklenip bekleyen (bekleme payı dolmamış) bir resim ne de bir notta
 * geçen bir resim. Not 24 saatten uzun süre kaydedilmeden açık kaldıysa resimleri silinmiş olabilir.
 */
export async function missingNoteImages(
  db: D1Database,
  keys: readonly string[],
  nowMs = Date.now(),
): Promise<string[]> {
  if (keys.length === 0) return [];
  const results = await db.batch<{ key: string }>(
    chunks(keys, KEYS_PER_STATEMENT).map((group) =>
      db
        .prepare(
          `SELECT column1 AS key FROM (VALUES ${group.map(() => "(?)").join(", ")})
            WHERE NOT EXISTS (SELECT 1 FROM storage_trash t
                               WHERE t.bucket = 'media' AND t.key = column1 AND t.not_before > ?)
              AND NOT EXISTS (SELECT 1 FROM notes n WHERE instr(n.body_html, 'data-gorsel="' || column1 || '"') > 0)`,
        )
        .bind(...group, nowIso(nowMs)),
    ),
  );
  return results.flatMap((result) => result.results.map((row) => row.key));
}

/**
 * Notu yazan toplu işleme, notu yazan sorgulardan SONRA eklenecek sorgular:
 *   * forget: metindeki resimlerin "silinecek" işaretini kaldırır. guard verilirse yalnız koşul doğruysa (güncellemede:
 *     not bu işlemde gerçekten yazıldıysa). Eklemede koşul gerekmez: ekleme olmazsa işlemin tamamı geri alınır.
 *   * discard: önceki metinden çıkan ve hiçbir notta geçmeyen resimleri "hemen silinecek" diye işaretler; sonuçları
 *     (RETURNING bucket, key) işlemden sonra purge()'e verilir.
 */
export function noteImageStatements(
  db: D1Database,
  html: string,
  previousHtml: string,
  guard?: SqlGuard,
  nowMs = Date.now(),
): { forget: D1PreparedStatement[]; discard: D1PreparedStatement[] } {
  const keys = noteImageKeys(html);
  const kept = new Set(keys);
  const removed = noteImageKeys(previousHtml).filter((key) => !kept.has(key));
  const objects: StoredObject[] = keys.map((key) => ({ bucket: "media", key }));
  return {
    forget: forgetStatements(db, objects, guard),
    discard: discardUnusedNoteImagesStatements(db, removed, nowMs),
  };
}
