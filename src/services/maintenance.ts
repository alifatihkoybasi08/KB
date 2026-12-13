// Zamanlanmış bakım: saklama süresi dolan kişisel verilerin silinmesi (KVKK: veri en aza indirme).
//
//   * Cevapsız kalan sorular ve fotoğrafları: ayardaki süre (varsayılan 365 gün) sonunda silinir.
//   * Reddedilen ve istenmeyen sorular: 90 gün sonra silinir.
//   * İletişim mesajları: ayardaki süre (varsayılan 730 gün) sonunda silinir.
//   * IP ve cihaz özetleri (yalnız günlük sınır için): 30 gün sonra boşaltılır.
//   * Soru oyu kayıtları (cihaz ve IP özetleri): 30 gün sonra silinir; sorunun oy sayıları korunur.
//   * Kendini Dene cevap kayıtları (cihaz özeti): 30 gün sonra silinir; sorunun cevap sayıları korunur. Ağların ve
//     sitenin günlük cevap sayaçları (ağınki IP özetiyle; yalnız günlük sınır için) gün bitince silinir.
//   * Bildirim e-postası (şifreli): cevap verildiğinde silinir; unutulan kalırsa 365 gün sonra boşaltılır.
//   * Giden e-posta kayıtları 30 gün, süresi dolan oturumlar hemen, işlem kaydı 2 yıl sonra silinir.
//   * Silinen soruların fotoğrafları ve cevap dosyaları (video, ses kaydı) aynı işlemde "silinecek" diye işaretlenir;
//     depodan kuyruk görevi siler.
import type { Bindings } from "../bindings.ts";
import { addDays, nowIso } from "../lib/db.ts";
import { loadSettings } from "../lib/settings.ts";
import { discardAnswerMediaStatements, discardImageFilesStatements } from "../lib/storage.ts";
import { quizDay } from "./quiz.ts";

const BATCH = 200;

/**
 * Koşula uyan soruları (en çok BATCH tane) fotoğrafları ve cevap dosyalarıyla siler ve silinen soru sayısını döner.
 * Silinecek sorular toplu işlemin içinde seçilir: bütün sorgular aynı kümeyi görür ve seçimden sonra cevaplanan bir
 * soru silinmez. Dosyalar aynı işlemde "silinecek" diye işaretlenir; depodan kuyruk görevi siler (lib/storage.ts).
 * (Cevaplanmadan bırakılan ya da reddedilen soruya hoca video ya da ses kaydı yüklemiş olabilir.) O anda süren bir
 * yükleme varsa yarım kalan parçalarını R2 yedi gün içinde kendisi siler (lib/videos.ts).
 */
async function deleteQuestions(env: Bindings, where: string, params: (string | number)[]): Promise<number> {
  const db = env.DB;
  const target = `SELECT id FROM questions WHERE ${where} ORDER BY id LIMIT ${BATCH}`;
  const results = await db.batch([
    ...discardImageFilesStatements(db, { sql: `question_id IN (${target})`, params }, "all"),
    ...discardAnswerMediaStatements(db, { sql: `question_id IN (${target})`, params }),
    db.prepare(`DELETE FROM email_outbox WHERE question_id IN (${target})`).bind(...params),
    // RETURNING ile sayılır: D1'in "changes" değeri zincirleme silinen fotoğraf satırlarını da sayabilir.
    db.prepare(`DELETE FROM questions WHERE id IN (${target}) RETURNING id`).bind(...params),
  ]);
  return results.at(-1)?.results.length ?? 0;
}

export async function runRetention(env: Bindings, nowMs = Date.now()): Promise<Record<string, number>> {
  const db = env.DB;
  const settings = await loadSettings(db);
  const now = nowIso(nowMs);
  const summary: Record<string, number> = {};

  summary.unansweredQuestions = await deleteQuestions(env, "status = 'pending' AND created_at < ?", [
    addDays(nowMs, -settings.retention.unansweredQuestionDays),
  ]);
  summary.rejectedQuestions = await deleteQuestions(env, "status IN ('rejected', 'spam') AND updated_at < ?", [
    addDays(nowMs, -90),
  ]);

  const results = await db.batch([
    db
      .prepare("DELETE FROM contact_messages WHERE created_at < ?")
      .bind(addDays(nowMs, -settings.retention.contactMessageDays)),
    db
      .prepare(
        "UPDATE questions SET ip_hash = NULL, device_hash = NULL WHERE created_at < ? AND (ip_hash IS NOT NULL OR device_hash IS NOT NULL)",
      )
      .bind(addDays(nowMs, -30)),
    db
      .prepare("UPDATE contact_messages SET ip_hash = NULL WHERE created_at < ? AND ip_hash IS NOT NULL")
      .bind(addDays(nowMs, -30)),
    db.prepare("DELETE FROM question_votes WHERE created_at < ?").bind(addDays(nowMs, -30)),
    // Kendini Dene: kişi başı cevap kayıtları (cihaz özeti); sorunun toplu sayıları korunur.
    db.prepare("DELETE FROM quiz_answers WHERE created_at < ?").bind(addDays(nowMs, -30)),
    // Kendini Dene: ağların günlük sayaçları yalnız o günün sınırı içindir (görev her gece, UTC gün değiştikten sonra).
    db.prepare("DELETE FROM quiz_ip_counts WHERE day < ?").bind(quizDay(nowMs)),
    db.prepare("DELETE FROM quiz_day_counts WHERE day < ?").bind(quizDay(nowMs)),
    db
      .prepare("UPDATE questions SET notify_enc = NULL WHERE created_at < ? AND notify_enc IS NOT NULL")
      .bind(addDays(nowMs, -365)),
    db
      .prepare("DELETE FROM email_outbox WHERE status IN ('sent', 'failed', 'stored') AND created_at < ?")
      .bind(addDays(nowMs, -30)),
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM audit_log WHERE at < ?").bind(addDays(nowMs, -730)),
  ]);
  const names = [
    "contactMessages",
    "ipHashes",
    "contactIpHashes",
    "voteRecords",
    "quizAnswers",
    "quizIpCounts",
    "quizDayCounts",
    "notifyAddresses",
    "outbox",
    "sessions",
    "auditLog",
  ];
  results.forEach((result, index) => {
    summary[names[index] ?? `step${index}`] = result.meta.changes;
  });
  return summary;
}
