-- Ders notları: hocanın sitede yalnız okunan notları (indirilemez; spiral defter görünümünde gösterilir).
--   * note_categories: notların grupları ("Paragraf", "Dil bilgisi"). is_active ile sitede açılıp kapanır,
--     sort_order İçindekiler'deki sırasıdır. İçinde not varken silinemez.
--   * notes: notun kendisi. body_html, panelde yapıştırılan metnin temizlenmiş hâlidir: yalnız izin verilen öğeler
--     (paragraf, başlık, liste, tablo, kalın, fosforlu kalem, görsel...) kalır, öznitelikler süzülür
--     (src/shared/notes.ts). Görseller MEDIA kovasında ders-notlari/ altındadır ve metinde anahtarlarıyla anılır
--     (<img data-gorsel="...">); depo ile veritabanı arasındaki kurallar src/lib/storage.ts'tedir.
--     status: published (sitede) ya da draft (taslak). sort_order kategorideki sırasıdır.
-- Göç yalnız yeni tablo ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu tabloları görmez.
CREATE TABLE note_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES note_categories (id),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  summary TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '' CHECK (length(body_html) <= 300000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('published', 'draft')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX notes_category ON notes (category_id, sort_order, id);
