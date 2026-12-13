-- Soru-Cevap: cevaplara yorum. Depo sahibinin kararları (13 Aralık 2026):
--   * Yayındaki bir soruya herkes yorum yazar; ziyaretçiler birbirinin yorumuna da cevap yazabilir (forum gibi).
--   * Her yorum ve cevap yönetici onayından sonra sitede görünür.
--   * Yorumu yazan kişi takip bağlantısıyla izler: onay durumu, hocanın cevabı ve yoruma gelen cevaplar. Yorumunu
--     oradan kendisi silebilir.
--   * Yorumda yazı (en çok sorunun yarısı kadar: 1000 karakter) ve en çok bir fotoğraf olur.
--   * Hoca her yoruma yazıyla ve bir dosyayla (ses kaydı ya da video) cevap verebilir.
--
-- question_comments: yorumlar ve cevapları. Yorumların iki düzeyi vardır: parent_id boşsa yorum, doluysa o yoruma
-- yazılmış cevaptır (cevaba cevap yazılmaz; dizi yorumun altında akar). Yorum silinince cevapları da silinir.
--   * status: pending (onay bekliyor), published (yayında), rejected (yayınlanmadı).
--   * body: yazanın özgün metni (değişmez); public_body: sitede görünen metin (yönetici düzeltebilir).
--   * reply_md: hocanın bu yoruma cevabı (yazı). Cevabın dosyası answer_videos ya da answer_audios'ta, comment_id ile
--     durur (cevap dosyalarıyla aynı yükleme yolu ve depo kuralları; yoruma en çok bir dosya).
--   * Takip bağlantısı soru takibindeki gibidir: tracking_hash, bağlantının yalnız SHA-256 özeti.
--   * device_hash ve ip_hash yalnız günlük sınır içindir; 30 gün sonra boşaltılır.
-- comment_images: yorumun fotoğrafı (en çok bir tane). Dosya UPLOADS kovasında (kapalı) durur; Worker sunar: herkese
-- yalnız yorum, sorusu ve (cevapsa) bağlı olduğu yorum yayındayken, diğer durumda imzalı (süreli) adresle.
--
-- Göç yeni tablolar ve üç boş sütun ekler. Cevap dosyalarının "soruda tek hazır dosya" dizinleri yalnız sorunun kendi
-- dosyalarını (comment_id boş) kapsayacak biçimde yeniden kurulur. Arada çalışan eski kod yeni tabloları görmez ve
-- comment_id dolu satır henüz olmadığı için dizinlerin değişmesi onun için bir şey değiştirmez.
CREATE TABLE question_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES question_comments (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
  nickname TEXT NOT NULL DEFAULT '' CHECK (length(nickname) <= 30),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  public_body TEXT NOT NULL DEFAULT '' CHECK (length(public_body) <= 1000),
  reply_md TEXT NOT NULL DEFAULT '' CHECK (length(reply_md) <= 10000),
  replied_at TEXT,
  replied_by TEXT NOT NULL DEFAULT '',
  tracking_hash TEXT NOT NULL UNIQUE CHECK (length(tracking_hash) = 64),
  idempotency_key TEXT NOT NULL UNIQUE,
  device_hash TEXT,
  ip_hash TEXT,
  consent_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  published_at TEXT
) STRICT;
CREATE INDEX question_comments_question ON question_comments (question_id, status, created_at);
CREATE INDEX question_comments_parent ON question_comments (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX question_comments_status ON question_comments (status, created_at DESC);
CREATE INDEX question_comments_device ON question_comments (device_hash, created_at) WHERE device_hash IS NOT NULL;
CREATE INDEX question_comments_ip ON question_comments (ip_hash, created_at) WHERE ip_hash IS NOT NULL;

CREATE TABLE comment_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id INTEGER NOT NULL REFERENCES question_comments (id) ON DELETE CASCADE,
  upload_key TEXT NOT NULL UNIQUE CHECK (length(upload_key) BETWEEN 1 AND 200),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX comment_images_comment ON comment_images (comment_id);

-- Hocanın yoruma cevabının dosyası: sorunun cevap dosyalarıyla aynı tablolarda, comment_id ile. question_id yorumun
-- sorusudur; soru silinince dosyalar soruyla birlikte silinir (mevcut silme yolları dosyaları da işaretler).
ALTER TABLE answer_videos ADD COLUMN comment_id INTEGER REFERENCES question_comments (id) ON DELETE CASCADE;
ALTER TABLE answer_audios ADD COLUMN comment_id INTEGER REFERENCES question_comments (id) ON DELETE CASCADE;

DROP INDEX answer_videos_ready;
CREATE UNIQUE INDEX answer_videos_ready ON answer_videos (question_id) WHERE status = 'ready' AND comment_id IS NULL;
CREATE UNIQUE INDEX answer_videos_comment_ready ON answer_videos (comment_id)
  WHERE status = 'ready' AND comment_id IS NOT NULL;
CREATE INDEX answer_videos_comment ON answer_videos (comment_id) WHERE comment_id IS NOT NULL;

DROP INDEX answer_audios_ready;
CREATE UNIQUE INDEX answer_audios_ready ON answer_audios (question_id) WHERE status = 'ready' AND comment_id IS NULL;
CREATE UNIQUE INDEX answer_audios_comment_ready ON answer_audios (comment_id)
  WHERE status = 'ready' AND comment_id IS NOT NULL;
CREATE INDEX answer_audios_comment ON answer_audios (comment_id) WHERE comment_id IS NOT NULL;

-- Hocaya giden "yeni yorum" e-postası yorumuna bağlanır: yorum silinince kuyrukta bekleyen e-postası (yorumdan bir
-- alıntıyla) da silinir, sorulardaki question_id gibi.
ALTER TABLE email_outbox ADD COLUMN comment_id INTEGER REFERENCES question_comments (id) ON DELETE SET NULL;
CREATE INDEX email_outbox_comment ON email_outbox (comment_id) WHERE comment_id IS NOT NULL;
