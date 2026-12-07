-- Migration number: 0001  İlk şema
--
-- Kurallar:
--   * Bütün tablolar STRICT: sütun tipleri SQLite tarafından zorlanır.
--   * Zamanlar ISO-8601 UTC metin olarak tutulur (2026-12-07T09:30:00.000Z); ekranda Europe/Istanbul gösterilir.
--   * Evet/hayır alanları 0/1 tamsayıdır ve CHECK ile sınırlıdır.
--   * Kimlikler AUTOINCREMENT: silinen bir satırın kimliği yeni bir satıra hiç verilmez. Böylece eski bir
--     sayfadan gelen "sil" ya da "kaydet" isteği, aynı numarayı almış başka bir kayda dokunamaz.
--   * Kişisel veri en aza indirilir: IP ve cihaz yalnız HMAC özeti olarak, bildirim e-postası yalnız
--     şifreli olarak tutulur ve saklama süresi dolunca zamanlanmış görev tarafından silinir.

-- Site ayarları ve sayfa metinleri (anahtar -> JSON değer).
CREATE TABLE settings (
  key TEXT PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 64),
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT ''
) STRICT;

-- Yöneticiler. Kimin yönetici olabileceğini ADMIN_EMAILS gizli değeri belirler; buradaki satır
-- ilk girişte oluşur ve iki adımlı doğrulama bilgisini taşır.
CREATE TABLE admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  totp_secret_enc TEXT,
  totp_pending_enc TEXT,
  totp_enabled_at TEXT,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Tek kullanımlık kurtarma kodları (yalnız özetleri).
CREATE TABLE admin_recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (admin_id, code_hash)
) STRICT;

-- Yönetim oturumları. Çerezdeki rastgele anahtarın yalnız SHA-256 özeti tutulur.
CREATE TABLE admin_sessions (
  id TEXT PRIMARY KEY CHECK (length(id) = 64),
  admin_id INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_agent TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX admin_sessions_admin ON admin_sessions (admin_id);
CREATE INDEX admin_sessions_expires ON admin_sessions (expires_at);

-- Yönetim işlemleri kaydı. "detail" kişisel veri içermez.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail))
) STRICT;
CREATE INDEX audit_log_at ON audit_log (at DESC);

-- Sınavlar (ALES, DGS, ...).
CREATE TABLE exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Konular (Sözcükte Anlam, Paragraf, Sözel Mantık, ...).
CREATE TABLE topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE publishers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  website_url TEXT NOT NULL DEFAULT '' CHECK (website_url = '' OR website_url LIKE 'https://%'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  subtitle TEXT NOT NULL DEFAULT '',
  publisher_id INTEGER REFERENCES publishers (id) ON DELETE SET NULL,
  co_authors TEXT NOT NULL DEFAULT '',
  isbn TEXT NOT NULL DEFAULT '',
  page_count TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  edition_year INTEGER CHECK (edition_year IS NULL OR edition_year BETWEEN 1990 AND 2100),
  description_md TEXT NOT NULL DEFAULT '',
  cover_key TEXT,
  cover_width INTEGER,
  cover_height INTEGER,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX books_listing ON books (status, sort_order, id);

CREATE TABLE book_exams (
  book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  exam_id INTEGER NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, exam_id)
) STRICT;
CREATE INDEX book_exams_exam ON book_exams (exam_id);

-- Satın alma bağlantıları. En küçük sort_order birincil "Satın al" düğmesidir.
CREATE TABLE book_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  url TEXT NOT NULL CHECK (url LIKE 'https://%'),
  sort_order INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX book_links_book ON book_links (book_id, sort_order);

-- Video serileri (YouTube oynatma listeleri veya elle oluşturulan gruplar).
CREATE TABLE video_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description_md TEXT NOT NULL DEFAULT '',
  youtube_playlist_id TEXT UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  youtube_id TEXT NOT NULL UNIQUE CHECK (length(youtube_id) = 11 AND youtube_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 100 AND slug NOT GLOB '*[^a-z0-9-]*'),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  youtube_title TEXT NOT NULL DEFAULT '',
  description_md TEXT NOT NULL DEFAULT '',
  series_id INTEGER REFERENCES video_series (id) ON DELETE SET NULL,
  series_position INTEGER,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  published_at TEXT,
  thumbnail_key TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX videos_series ON videos (series_id, series_position);
CREATE INDEX videos_listing ON videos (status, published_at DESC);

CREATE TABLE video_exams (
  video_id INTEGER NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  exam_id INTEGER NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, exam_id)
) STRICT;
CREATE INDEX video_exams_exam ON video_exams (exam_id);

CREATE TABLE video_topics (
  video_id INTEGER NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topics (id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, topic_id)
) STRICT;
CREATE INDEX video_topics_topic ON video_topics (topic_id);

-- Öğrenci soruları.
--   pending   : cevap bekliyor (yalnız yönetim panelinde görünür)
--   published : cevaplandı ve sitede yayında
--   private   : cevaplandı, yalnız soran kişi takip bağlantısıyla görür
--   rejected  : cevaplanmayacak (gerekçe soran kişiye gösterilir)
--   spam      : kötüye kullanım; fotoğraflar silinir
CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'private', 'rejected', 'spam')),
  exam_id INTEGER REFERENCES exams (id) ON DELETE SET NULL,
  topic_id INTEGER REFERENCES topics (id) ON DELETE SET NULL,
  book_id INTEGER REFERENCES books (id) ON DELETE SET NULL,
  book_page TEXT NOT NULL DEFAULT '' CHECK (length(book_page) <= 60),
  nickname TEXT NOT NULL DEFAULT '' CHECK (length(nickname) <= 30),
  show_nickname INTEGER NOT NULL DEFAULT 1 CHECK (show_nickname IN (0, 1)),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  public_body TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  answer_md TEXT NOT NULL DEFAULT '',
  answer_video_id INTEGER REFERENCES videos (id) ON DELETE SET NULL,
  answer_video_start INTEGER CHECK (answer_video_start IS NULL OR answer_video_start >= 0),
  rejection_reason TEXT NOT NULL DEFAULT '',
  tracking_hash TEXT NOT NULL UNIQUE CHECK (length(tracking_hash) = 64),
  idempotency_key TEXT NOT NULL UNIQUE,
  device_hash TEXT,
  ip_hash TEXT,
  notify_enc TEXT,
  consent_version TEXT NOT NULL,
  search_text TEXT NOT NULL DEFAULT '',
  answered_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  answered_at TEXT,
  published_at TEXT
) STRICT;
CREATE INDEX questions_status ON questions (status, created_at DESC);
CREATE INDEX questions_published ON questions (published_at DESC) WHERE status = 'published';
CREATE INDEX questions_exam ON questions (exam_id, status);
CREATE INDEX questions_topic ON questions (topic_id, status);
CREATE INDEX questions_device ON questions (device_hash, created_at) WHERE device_hash IS NOT NULL;
CREATE INDEX questions_ip ON questions (ip_hash, created_at) WHERE ip_hash IS NOT NULL;

-- Soru ve çözüm fotoğrafları. Ham kopya UPLOADS'ta (kapalı) durur; yayınlanan fotoğrafın bir kopyası
-- MEDIA'ya (açık) yazılır ve yayından kalkınca silinir.
CREATE TABLE question_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('question', 'answer')),
  upload_key TEXT NOT NULL UNIQUE,
  media_key TEXT UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX question_images_question ON question_images (question_id, kind, sort_order);

-- Ana sayfanın üstündeki duyuru şeridi. Aynı anda en fazla bir duyuru gösterilir.
CREATE TABLE announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 200),
  link_url TEXT NOT NULL DEFAULT '' CHECK (link_url = '' OR link_url LIKE 'https://%' OR link_url LIKE '/%'),
  link_label TEXT NOT NULL DEFAULT '',
  starts_at TEXT,
  ends_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE social_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL CHECK (platform IN ('youtube', 'instagram', 'x', 'tiktok', 'facebook', 'linkedin', 'telegram', 'website')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  url TEXT NOT NULL CHECK (url LIKE 'https://%'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- İletişim formu mesajları.
CREATE TABLE contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 30),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'archived')),
  ip_hash TEXT,
  consent_version TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX contact_messages_status ON contact_messages (status, created_at DESC);
CREATE INDEX contact_messages_ip ON contact_messages (ip_hash, created_at) WHERE ip_hash IS NOT NULL;

-- Giden e-posta kuyruğu. Alıcı ve içerik şifreli tutulur, gönderimden sonra silinir.
--   pending   : gönderilecek (zamanlanmış görev yeniden dener)
--   sent      : gönderildi
--   failed    : deneme hakkı bitti
--   stored    : EMAIL_MODE=outbox; gönderilmedi, yönetim panelinde okunabilir
CREATE TABLE email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  recipient_hint TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  payload_enc TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'stored')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_error TEXT NOT NULL DEFAULT '',
  question_id INTEGER REFERENCES questions (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at TEXT
) STRICT;
CREATE INDEX email_outbox_due ON email_outbox (status, next_attempt_at);
CREATE INDEX email_outbox_created ON email_outbox (created_at DESC);

-- Depodan (R2) silinecek soru ve çözüm fotoğrafları ("işlem kutusu" deseni, src/lib/storage.ts).
-- Dosyayı gereksiz kılan değişiklikle aynı toplu işlemde yazılır; dosya silinince satır da silinir. Yeni yazılan
-- dosya önce bekleme payıyla buraya eklenir ve onu kullanan kayıt yazılınca çıkarılır. Zamanı gelen satırları
-- (not_before <= şimdi) zamanlanmış görev siler: yarıda kalan bir istekten depoda sahipsiz dosya kalmaz.
CREATE TABLE storage_trash (
  bucket TEXT NOT NULL CHECK (bucket IN ('uploads', 'media')),
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  not_before TEXT NOT NULL,
  PRIMARY KEY (bucket, key)
) STRICT;
CREATE INDEX storage_trash_due ON storage_trash (not_before);
