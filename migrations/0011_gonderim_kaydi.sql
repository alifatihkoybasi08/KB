-- Günlük gönderim sınırlarının kaydı. Soru ve yorum sınırları (Ayarlar → Soru alma, Ayarlar → Yorumlar) bu tablodan
-- sayılır: soran ya da yorum yazan kişi gönderdiğini takip bağlantısıyla silse de gönderim o gün sınıra sayılır. Önceden
-- sınır soru ve yorum satırlarından sayılıyordu; silen kişi sınırı sıfırlayıp yeniden gönderebiliyordu.
--   * Her satır bir gönderimdir: türü, cihaz ve bağlantı özeti (soru ve yorum satırlarındaki özetlerin aynısı) ve zamanı.
--     Gönderilen metin ya da başka bir bilgi tutulmaz.
--   * Satırlar iki gün sonra bakım göreviyle silinir (sınır son 24 saati sayar).
-- Göç yalnız yeni tablo ekler ve son 24 saatin gönderimlerini mevcut satırlardan doldurur: canlıya koddan önce uygulanır,
-- arada çalışan eski kod bu tabloyu görmez.
CREATE TABLE submission_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('question', 'comment')),
  device_hash TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX submission_log_device ON submission_log (kind, device_hash, created_at);
CREATE INDEX submission_log_ip ON submission_log (kind, ip_hash, created_at);
CREATE INDEX submission_log_created ON submission_log (created_at);

INSERT INTO submission_log (kind, device_hash, ip_hash, created_at)
  SELECT 'question', device_hash, ip_hash, created_at FROM questions
   WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
     AND (device_hash IS NOT NULL OR ip_hash IS NOT NULL);

INSERT INTO submission_log (kind, device_hash, ip_hash, created_at)
  SELECT 'comment', device_hash, ip_hash, created_at FROM question_comments
   WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
     AND (device_hash IS NOT NULL OR ip_hash IS NOT NULL);
