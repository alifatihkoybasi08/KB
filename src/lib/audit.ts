// Yönetim işlemleri kaydı. Kayıt, değişikliği yapan sorgularla aynı toplu işlemde (batch) yazılır:
// ya ikisi birlikte kalıcı olur ya hiçbiri.
import { nowIso, type SqlGuard } from "./db.ts";

/** Kayıt türleri, yani işlemin yapıldığı tablolar; işlem kaydı ekranı bunları Türkçe adlarıyla gösterir. */
export const AUDIT_ENTITY_LABELS = {
  books: "Kitap",
  publishers: "Yayınevi",
  videos: "Video",
  video_series: "Seri",
  exams: "Sınav",
  topics: "Konu",
  announcements: "Duyuru",
  social_links: "Sosyal medya",
  questions: "Soru",
  contact_messages: "Mesaj",
  settings: "Ayar",
  admins: "Yönetici",
  email_outbox: "E-posta",
  live_streams: "Canlı yayın",
  live_questions: "Canlı soru",
  quiz_categories: "Kendini Dene kategorisi",
  quiz_questions: "Kendini Dene sorusu",
  quiz_passages: "Ortak metin",
  guidance_groups: "Rehberlik ana konusu",
  guidance_topics: "Gizli kategori",
  notes: "Ders notu",
  note_categories: "Ders notu kategorisi",
  question_sets: "Soru seti",
  question_set_items: "Set sorusu",
  answer_videos: "Cevap videosu",
  answer_audios: "Cevap ses kaydı",
  question_comments: "Yorum",
  calendar_entries: "Takvim kaydı",
  calendar_types: "Takvim türü",
} as const;

export type AuditEntity = keyof typeof AUDIT_ENTITY_LABELS;

/** İşlem kaydı sorgusu. `onlyIf` verilirse kayıt yalnız bu koşul toplu işlem sırasında doğruysa yazılır. */
export function auditStatement(
  db: D1Database,
  actor: string,
  action: string,
  entity: AuditEntity,
  entityId: string | number,
  detail: Record<string, unknown> = {},
  onlyIf?: SqlGuard,
): D1PreparedStatement {
  const values = [nowIso(), actor, action, entity, String(entityId), JSON.stringify(detail)];
  if (!onlyIf) {
    return db
      .prepare("INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(...values);
  }
  return db
    .prepare(
      `INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) SELECT ?, ?, ?, ?, ?, ? WHERE ${onlyIf.sql}`,
    )
    .bind(...values, ...onlyIf.params);
}

/** Hemen önceki sorgu en az bir satırı değiştirdiyse doğru olan koşul; o sorgunun hemen ardına konmalıdır. */
export const PREVIOUS_CHANGED: SqlGuard = { sql: "changes() > 0", params: [] };

export const AUDIT_LABELS: Record<string, string> = {
  "auth.login": "Panele giriş",
  "auth.enroll": "İki adımlı doğrulama kuruldu",
  "auth.reset_2fa": "İki adımlı doğrulama sıfırlandı",
  "auth.recovery_regenerated": "Kurtarma kodları yenilendi",
  "auth.logout": "Çıkış",
  "question.answer_public": "Soru cevaplandı ve yayınlandı",
  "question.answer_private": "Soru soran kişiye özel cevaplandı",
  "question.save": "Soru taslağı kaydedildi",
  "question.reject": "Soru reddedildi",
  "question.spam": "Soru istenmeyen olarak işaretlendi",
  "question.delete": "Soru silindi",
  "question.unpublish": "Soru yayından kaldırıldı",
  "question.deleted_by_asker": "Soru, soran kişi tarafından silindi",
  "message.update": "Mesaj durumu değişti",
  "message.delete": "Mesaj silindi",
  "settings.update": "Ayarlar güncellendi",
  "content.update": "Sayfa metni güncellendi",
  "resource.create": "Kayıt eklendi",
  "resource.update": "Kayıt güncellendi",
  "resource.delete": "Kayıt silindi",
  "youtube.sync": "YouTube eşitlemesi",
  "live.end": "Canlı yayın panelden bitirildi",
  "live.started": "Canlı yayın başladı (YouTube bildirdi)",
  "live.ended": "Canlı yayın bitti (YouTube bildirdi)",
  "live.auto_end": "Canlı yayın 12 saat dolduğu için bitti",
  "live.chat_settings": "Canlı sohbetin modu değişti",
  "live.chat_delete": "Canlı sohbetten mesaj silindi",
  "live.chat_block": "Canlı sohbette izleyici engellendi",
  "live.chat_unblock": "Canlı sohbette engel kaldırıldı",
  "live.chat_clear": "Canlı sohbet temizlendi",
  "live.question_create": "Canlı soru eklendi",
  "live.question_update": "Canlı soru düzenlendi",
  "live.question_publish": "Canlı soru yayınlandı",
  "live.question_close": "Canlı soru kapatıldı",
  "live.question_delete": "Canlı soru silindi",
  "live.set_start": "Soru seti sırayla verilmeye başlandı",
  "live.set_end": "Soru seti bitti",
  "live.set_stop": "Soru seti panelden bitirildi",
  "quiz.reset_stats": "Kendini Dene sorusunun istatistiği sıfırlandı",
  "guidance.item_add": "Rehberlik önerisi eklendi",
  "guidance.item_update": "Rehberlik önerisi düzenlendi",
  "guidance.item_move": "Rehberlik önerisinin sırası değişti",
  "guidance.item_delete": "Rehberlik önerisi silindi",
  "guidance.topic_open": "Gizli kategori yeni sorularda seçilebilir yapıldı",
  "guidance.topic_close": "Gizli kategori seçim listesinden kaldırıldı",
  "video.upload": "Cevap videosu yüklendi",
  "video.delete": "Cevap videosu silindi",
  "audio.upload": "Cevap ses kaydı yüklendi",
  "audio.delete": "Cevap ses kaydı silindi",
  "comment.publish": "Yorum yayınlandı",
  "comment.save": "Yorum kaydedildi",
  "comment.reject": "Yorum yayınlanmadı",
  "comment.unpublish": "Yorum yayından kaldırıldı",
  "comment.delete": "Yorum silindi",
  "comment.deleted_by_author": "Yorum, yazan kişi tarafından silindi",
};
