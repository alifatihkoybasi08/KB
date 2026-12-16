-- Kaynak tüketimi sınırları (ikinci güvenlik incelemesi, Faz 3; docs/DEVIR.md).
--
--   * vote_counts: bir günde (UTC) bir cihazdan (cihaz çerezinin özeti), bir ağdan (IP özeti) ve bütün siteden yapılan
--     oy işlemleri (oy vermek, değiştirmek, geri almak). scope: 'device', 'ip' ya da 'site'; site satırında özet boş
--     metindir. Her oy işlemi birkaç satır yazar; sayaçlar bunu cihaz, ağ ve site başına sınırlar, denetim üç satır
--     okur. Satırlar ertesi gün bakım göreviyle silinir: özetler en çok iki gün durur.
--   * visitor_photo_bytes: ziyaretçi fotoğraflarının (soru ve yorum fotoğrafları, UPLOADS kovası) toplam boyutu
--     (period 'all') ve bir günde (UTC, period 'YYYY-MM-DD') yüklenenlerin boyutu. Tetikleyiciler eklemede ikisini
--     artırır, silmede toplamı azaltır: sorunun ya da yorumun silinmesiyle zincirleme silinen fotoğraflar da sayılır.
--     Günlük satırlar ertesi gün bakım göreviyle silinir. Toplam satırı var olan fotoğraflardan başlatılır.
-- Göç yalnız yeni tablo ve tetikleyici ekler: canlıya koddan önce uygulanır. Arada çalışan eski kod bu tabloları
-- okumaz; tetikleyiciler eski kodun eklediği ve sildiği fotoğrafları da sayar.
CREATE TABLE vote_counts (
  scope TEXT NOT NULL CHECK (scope IN ('device', 'ip', 'site')),
  hash TEXT NOT NULL CHECK ((scope = 'site' AND hash = '') OR (scope <> 'site' AND length(hash) = 64)),
  day TEXT NOT NULL CHECK (length(day) = 10),
  actions INTEGER NOT NULL DEFAULT 0 CHECK (actions >= 0),
  PRIMARY KEY (scope, hash, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE visitor_photo_bytes (
  period TEXT PRIMARY KEY CHECK (period = 'all' OR length(period) = 10),
  bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0)
) STRICT, WITHOUT ROWID;

INSERT INTO visitor_photo_bytes (period, bytes)
VALUES (
  'all',
  (SELECT COALESCE(SUM(byte_size), 0) FROM question_images WHERE kind = 'question')
    + (SELECT COALESCE(SUM(byte_size), 0) FROM comment_images)
);

INSERT INTO visitor_photo_bytes (period, bytes)
SELECT day, SUM(bytes) FROM (
  SELECT substr(created_at, 1, 10) AS day, byte_size AS bytes FROM question_images WHERE kind = 'question'
  UNION ALL
  SELECT substr(created_at, 1, 10) AS day, byte_size AS bytes FROM comment_images
) WHERE day = strftime('%Y-%m-%d', 'now') GROUP BY day;

CREATE TRIGGER visitor_photo_added AFTER INSERT ON question_images WHEN NEW.kind = 'question'
BEGIN
  INSERT OR IGNORE INTO visitor_photo_bytes (period, bytes) VALUES (substr(NEW.created_at, 1, 10), 0);
  UPDATE visitor_photo_bytes SET bytes = bytes + NEW.byte_size WHERE period IN ('all', substr(NEW.created_at, 1, 10));
END;

CREATE TRIGGER visitor_photo_removed AFTER DELETE ON question_images WHEN OLD.kind = 'question'
BEGIN
  UPDATE visitor_photo_bytes SET bytes = MAX(0, bytes - OLD.byte_size) WHERE period = 'all';
END;

CREATE TRIGGER comment_photo_added AFTER INSERT ON comment_images
BEGIN
  INSERT OR IGNORE INTO visitor_photo_bytes (period, bytes) VALUES (substr(NEW.created_at, 1, 10), 0);
  UPDATE visitor_photo_bytes SET bytes = bytes + NEW.byte_size WHERE period IN ('all', substr(NEW.created_at, 1, 10));
END;

CREATE TRIGGER comment_photo_removed AFTER DELETE ON comment_images
BEGIN
  UPDATE visitor_photo_bytes SET bytes = MAX(0, bytes - OLD.byte_size) WHERE period = 'all';
END;
