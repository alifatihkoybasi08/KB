-- Takvim: hocanın panelden planladığı, ziyaretçilerin aylık ve yıllık gördüğü günler (deneme, canlı yayın, ders notu...
-- ne zaman paylaşılacak). Kişisel veri yoktur.
--   * calendar_types: kayıt türleri. Ad ve renk panelden değişir. tone, temanın renklerinden birinin adıdır
--     (src/shared/calendar.ts); renk kodu saklanmaz, tür sitenin temasıyla birlikte renk değiştirir.
--     content_kind, türün karşıladığı içeriktir ve yalnız burada, hazır türlere yazılır: 'live' türü, panelde planlanan
--     canlı yayınların takvime kendiliğinden yazıldığı türdür (silinemez); ötekilerde içeriğin kendi sayfasından
--     "Takvime ekle" denince bu tür seçili gelir.
--   * calendar_entries: takvimin kayıtları. day, Türkiye takvimindeki gündür ('YYYY-MM-DD'), start_time isteğe bağlı
--     saattir ('SS:DD', Türkiye saati, boş olabilir). Kayıt sitedeki bir içeriğe (deneme, ders notu, video, kitap) ya da
--     bir adrese bağlanabilir; ikisi birden olmaz. İçerik yayında değilken kayıt görünür, bağlantı çıkmaz; içerik silinirse
--     kayıt bağlantısız kalır. status: published (sitede) ya da draft (yalnız panelde).
--   * live_streams.show_on_calendar: 0 ise yayın takvime kendiliğinden yazılmaz.
-- Göç yalnız yeni tablo, varsayılan değerli sütun ve dizin ekler: canlıya koddan önce uygulanır, arada çalışan eski kod
-- bunları görmez.
CREATE TABLE calendar_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 30),
  tone TEXT NOT NULL CHECK (
    tone IN ('ink', 'accent', 'highlight', 'ink-soft', 'accent-soft', 'ink-line', 'accent-line')
  ),
  content_kind TEXT NOT NULL DEFAULT '' CHECK (content_kind IN ('', 'live', 'quiz', 'note', 'video', 'book')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE UNIQUE INDEX calendar_types_content ON calendar_types (content_kind) WHERE content_kind <> '';

CREATE TABLE calendar_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER NOT NULL REFERENCES calendar_types (id),
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND day IS date(day)),
  start_time TEXT NOT NULL DEFAULT ''
    CHECK (start_time = '' OR (start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  quiz_id INTEGER REFERENCES quiz_categories (id) ON DELETE SET NULL,
  note_id INTEGER REFERENCES notes (id) ON DELETE SET NULL,
  video_id INTEGER REFERENCES videos (id) ON DELETE SET NULL,
  book_id INTEGER REFERENCES books (id) ON DELETE SET NULL,
  link_url TEXT NOT NULL DEFAULT '' CHECK (length(link_url) <= 500),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Kayıt en çok bir yere bağlanır: sitedeki bir içerik ya da bir adres.
  CHECK (
    (quiz_id IS NOT NULL) + (note_id IS NOT NULL) + (video_id IS NOT NULL) + (book_id IS NOT NULL) + (link_url <> '') <= 1
  )
) STRICT;

CREATE INDEX calendar_entries_day ON calendar_entries (day, start_time, id);
CREATE INDEX calendar_entries_type ON calendar_entries (type_id);

ALTER TABLE live_streams ADD COLUMN show_on_calendar INTEGER NOT NULL DEFAULT 1 CHECK (show_on_calendar IN (0, 1));

INSERT INTO calendar_types (name, tone, content_kind, sort_order) VALUES
  ('Deneme', 'ink', 'quiz', 10),
  ('Canlı yayın', 'accent', 'live', 20),
  ('Ders notu', 'highlight', 'note', 30),
  ('Video', 'ink-soft', 'video', 40),
  ('Kitap', 'accent-soft', 'book', 50),
  ('Sınav', 'ink-line', '', 60),
  ('Diğer', 'accent-line', '', 70);
