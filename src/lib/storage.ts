// Soru ve çözüm fotoğraflarının depo (R2) ile veritabanı arasında tutarlı yönetimi: "işlem kutusu" deseni.
//
// R2 ile D1 arasında ortak bir işlem (transaction) yoktur. Tutarlılığı storage_trash tablosu sağlar:
//
//   * Yeni dosya: depoya yazılmadan ÖNCE reserve() ile "kullanılmazsa silinecek" diye işaretlenir (bekleme
//     payıyla). Onu kullanan kayıt, forgetStatements() ile AYNI toplu işlemde işareti kaldırır. Kayıt hiç
//     yazılmazsa (hata, sürüm çakışması, yarıda kalan istek) dosyayı bakım görevi (purgeDue) siler.
//   * Gereksiz kalan dosya: onu gereksiz kılan değişiklikle AYNI toplu işlemde "hemen silinecek" diye
//     işaretlenir; işlemden sonra purge() siler. Depo hata verirse ya da istek yarıda kalırsa bakım görevi
//     yeniden dener. Böylece silinen bir sorunun fotoğrafı depoda unutulmaz (KVKK: silme hakkı).
//
// Sonuç: veritabanı hiçbir anda depoda olmayan bir dosyayı göstermez; depodaki her soru fotoğrafı ya bir satırca
// kullanılır ya da bu tabloda işaretlidir. Anahtarlar rastgeledir ve hiçbir zaman yeniden kullanılmaz.
import type { Bindings } from "../bindings.ts";
import { nowIso, type SqlGuard } from "./db.ts";

export type BucketName = "uploads" | "media";

export interface StoredObject {
  bucket: BucketName;
  key: string;
}

/** Yazımı süren bir isteğin dosyasına bakım görevinin dokunmaması için bekleme payı. */
export const WRITE_GRACE_MS = 60 * 60 * 1000;

/** Bir sorgudaki dosya sayısı (D1: sorgu başına en çok 100 parametre, dosya başına 2). */
const PER_STATEMENT = 40;
/** R2: tek silme isteğinde en çok 1000 anahtar. */
const PER_DELETE = 1000;

const ON_CONFLICT = "ON CONFLICT (bucket, key) DO UPDATE SET not_before = min(not_before, excluded.not_before)";

function chunks<T>(items: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
  return groups;
}

function bucketOf(env: Bindings, name: BucketName): R2Bucket {
  return name === "uploads" ? env.UPLOADS : env.MEDIA;
}

function markStatements(
  db: D1Database,
  objects: readonly StoredObject[],
  notBefore: string,
  onlyIf?: SqlGuard,
): D1PreparedStatement[] {
  return chunks(objects, PER_STATEMENT).map((group) =>
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT column1, column2, ? FROM (VALUES ${group.map(() => "(?, ?)").join(", ")})
          WHERE ${onlyIf?.sql ?? "true"} ${ON_CONFLICT}`,
      )
      .bind(notBefore, ...group.flatMap((object) => [object.bucket, object.key]), ...(onlyIf?.params ?? [])),
  );
}

/**
 * Depoya yazmadan önce çağrılır: dosyalar, onları kullanan kayıt yazılmazsa silinecek diye işaretlenir. graceMs:
 * kaydın yazılması için beklenen en uzun süre (ders notunun resmi, not yazılırken yüklenir: daha uzun).
 */
export async function reserve(
  db: D1Database,
  objects: readonly StoredObject[],
  nowMs = Date.now(),
  graceMs = WRITE_GRACE_MS,
): Promise<void> {
  if (objects.length === 0) return;
  await db.batch(markStatements(db, objects, nowIso(nowMs + graceMs)));
}

/** Dosyaları kullanan kayıtla aynı toplu işlemde: işaretleri kaldırır (koşul verilirse yalnız koşul doğruysa). */
export function forgetStatements(
  db: D1Database,
  objects: readonly StoredObject[],
  onlyIf?: SqlGuard,
): D1PreparedStatement[] {
  return chunks(objects, PER_STATEMENT).map((group) =>
    db
      .prepare(
        `DELETE FROM storage_trash WHERE (bucket, key) IN (VALUES ${group.map(() => "(?, ?)").join(", ")})
            AND ${onlyIf?.sql ?? "true"}`,
      )
      .bind(...group.flatMap((object) => [object.bucket, object.key]), ...(onlyIf?.params ?? [])),
  );
}

/** Dosyaları gereksiz kılan değişiklikle aynı toplu işlemde: hemen silinecek diye işaretler. */
export function discardStatements(
  db: D1Database,
  objects: readonly StoredObject[],
  onlyIf?: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return markStatements(db, objects, nowIso(nowMs), onlyIf);
}

/**
 * question_images satırlarının dosyalarını hemen silinecek diye işaretleyen sorgular; satırları silen ya da
 * değiştiren sorgudan ÖNCE, aynı toplu işlemde çalıştırılır. Sonuçları (RETURNING bucket, key) purge()'e verilir.
 * `where`, question_images üzerinde bir koşuldur (ör. "question_id = ?").
 */
export function discardImageFilesStatements(
  db: D1Database,
  where: SqlGuard,
  files: "all" | "media",
  nowMs = Date.now(),
): D1PreparedStatement[] {
  const columns: [BucketName, "upload_key" | "media_key"][] =
    files === "all"
      ? [
          ["uploads", "upload_key"],
          ["media", "media_key"],
        ]
      : [["media", "media_key"]];
  return columns.map(([bucket, column]) =>
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT '${bucket}', ${column}, ? FROM question_images WHERE ${column} IS NOT NULL AND (${where.sql})
         ${ON_CONFLICT} RETURNING bucket, key`,
      )
      .bind(nowIso(nowMs), ...where.params),
  );
}

/**
 * Ders notlarının resimleri: hiçbir notun metninde geçmeyen dosyaları hemen silinecek diye işaretleyen sorgular.
 * Notu değiştiren ya da silen sorgudan SONRA, aynı toplu işlemde çalıştırılır: o anki metinlere bakılır (resim başka
 * bir notta da geçiyorsa silinmez; not yazılamadıysa eski metin yerinde durduğu için resim de silinmez). Sonuçları
 * (RETURNING bucket, key) purge()'e verilir.
 */
export function discardUnusedNoteImagesStatements(
  db: D1Database,
  keys: readonly string[],
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return chunks(keys, PER_STATEMENT * 2).map((group) =>
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT 'media', column1, ? FROM (VALUES ${group.map(() => "(?)").join(", ")})
          WHERE NOT EXISTS (SELECT 1 FROM notes WHERE instr(body_html, 'data-gorsel="' || column1 || '"') > 0)
         ${ON_CONFLICT} RETURNING bucket, key`,
      )
      .bind(nowIso(nowMs), ...group),
  );
}

/**
 * comment_images satırlarının dosyalarını (yorum fotoğrafları, UPLOADS'ta) hemen silinecek diye işaretleyen sorgu;
 * satırları silen sorgudan ÖNCE, aynı toplu işlemde çalıştırılır. `where`, comment_images üzerinde bir koşuldur
 * (ör. "comment_id = ?").
 */
export function discardCommentImageFilesStatements(
  db: D1Database,
  where: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT 'uploads', upload_key, ? FROM comment_images WHERE (${where.sql})
         ${ON_CONFLICT} RETURNING bucket, key`,
      )
      .bind(nowIso(nowMs), ...where.params),
  ];
}

/**
 * Yorumların bütün dosyaları: fotoğrafları ve hocanın cevaplarındaki videolar, kapaklar ve ses kayıtları. `comments`,
 * question_comments'tan kimlik seçen bir sorgudur (ör. "SELECT id FROM question_comments WHERE question_id = ?").
 */
export function discardCommentFilesStatements(
  db: D1Database,
  comments: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  const where = { sql: `comment_id IN (${comments.sql})`, params: comments.params };
  return [
    ...discardCommentImageFilesStatements(db, where, nowMs),
    ...discardVideoFilesStatements(db, where, nowMs),
    ...discardAudioFilesStatements(db, where, nowMs),
  ];
}

/**
 * answer_videos satırlarının dosyalarını (video ve kapak, UPLOADS'ta) hemen silinecek diye işaretleyen sorgular;
 * satırları silen sorgudan ÖNCE, aynı toplu işlemde çalıştırılır. `where`, answer_videos üzerinde bir koşuldur.
 */
export function discardVideoFilesStatements(
  db: D1Database,
  where: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return (["video_key", "poster_key"] as const).map((column) =>
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT 'uploads', ${column}, ? FROM answer_videos WHERE ${column} IS NOT NULL AND (${where.sql})
         ${ON_CONFLICT} RETURNING bucket, key`,
      )
      .bind(nowIso(nowMs), ...where.params),
  );
}

/** answer_audios satırları için aynısı (ses dosyası, UPLOADS'ta). `where`, answer_audios üzerinde bir koşuldur. */
export function discardAudioFilesStatements(
  db: D1Database,
  where: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO storage_trash (bucket, key, not_before)
         SELECT 'uploads', audio_key, ? FROM answer_audios WHERE (${where.sql})
         ${ON_CONFLICT} RETURNING bucket, key`,
      )
      .bind(nowIso(nowMs), ...where.params),
  ];
}

/**
 * Bir sorunun (ya da soruların) bütün cevap dosyaları: videolar, kapakları ve ses kayıtları. `where` iki tabloda da
 * geçerli bir koşuldur (ör. "question_id = ?").
 */
export function discardAnswerMediaStatements(
  db: D1Database,
  where: SqlGuard,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return [...discardVideoFilesStatements(db, where, nowMs), ...discardAudioFilesStatements(db, where, nowMs)];
}

/** Toplu işlem sonuçlarından RETURNING bucket, key satırlarını toplar. */
export function returnedObjects(results: readonly D1Result<unknown>[]): StoredObject[] {
  return results.flatMap((result) => (result.results ?? []) as StoredObject[]);
}

/**
 * İşaretli dosyaları hemen siler ve işaretlerini kaldırır. Depo hata verirse işaret kalır ve bakım görevi
 * yeniden dener; bu yüzden hata yalnız günlüğe yazılır. Silinen dosya sayısını döner.
 */
export async function purge(env: Bindings, objects: readonly StoredObject[]): Promise<number> {
  let purged = 0;
  for (const name of ["uploads", "media"] as const) {
    const keys = objects.filter((object) => object.bucket === name).map((object) => object.key);
    for (const group of chunks(keys, PER_DELETE)) {
      try {
        await bucketOf(env, name).delete(group);
        await env.DB.batch(
          forgetStatements(
            env.DB,
            group.map((key) => ({ bucket: name, key })),
          ),
        );
        purged += group.length;
      } catch (error) {
        console.error(
          JSON.stringify({ msg: "storage_purge_failed", bucket: name, count: group.length, error: String(error) }),
        );
      }
    }
  }
  return purged;
}

/** Bakım görevi: zamanı gelmiş bütün işaretli dosyaları siler (yarıda kalan isteklerden artakalanlar dahil). */
export async function purgeDue(env: Bindings, nowMs = Date.now(), limit = 400): Promise<number> {
  const rows = await env.DB.prepare(
    "SELECT bucket, key FROM storage_trash WHERE not_before <= ? ORDER BY not_before LIMIT ?",
  )
    .bind(nowIso(nowMs), limit)
    .all<StoredObject>();
  return purge(env, rows.results);
}
