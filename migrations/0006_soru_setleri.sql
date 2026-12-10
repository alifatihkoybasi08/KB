-- Soru setleri: hocanın yayından önce hazırladığı, yayında sırayla verdiği canlı sorular.
--   * question_sets: setin adı (yalnız panelde görünür), soru süresi ve sonuç süresi. question_seconds boşsa sorular
--     hoca "Sıradaki soru"ya bastıkça gelir; doluysa her soru bu kadar saniye sonra kendiliğinden kapanır, sonucu
--     result_seconds kadar görünür, sonra sıradaki soru gelir.
--   * question_set_items: setin soruları (live_questions ile aynı kurallar: şıklı 2–5 şık ya da açık uçlu; doğru şık
--     isteğe bağlı). Şıklar ayrı sütunlardadır (panel formu); yayınlanırken canlı soruya kopyalanır. Set silinince
--     soruları da silinir.
--   * live_question_runs: bir yayında süren set (yayın başına en çok bir satır; set bitince ya da durdurulunca
--     silinir). Soru yöneticinin içeriğidir, kişisel veri yoktur.
--       - items: başlarken setin soru numaraları, sırasıyla (JSON). Sonradan değişen sıra bu seti etkilemez; sorunun
--         metni yayınlandığı anda okunur, silinen soru atlanır.
--       - position: items içinde güncel sorunun yeri (0'dan). question_id: o soru için yayınlanan canlı soru.
--       - phase: asking (soru yayında; süreliyse due_at'te kapanır) ya da showing (süreli sette soru kapandı, sonuç
--         görünüyor; due_at'te sıradaki soru gelir).
--       - paused_ms: süreli set duraklatıldıysa evrede kalan süre (ms); o sırada due_at boştur.
--       - updated_at: sürüm. Panel düğmeleri ve sohbet odasının zamanlayıcısı yalnız okudukları sürüm hâlâ
--         geçerliyse yazar: aynı adım iki kez atılmaz.
-- Göç yalnız yeni tablo ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu tabloları görmez.
CREATE TABLE question_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  question_seconds INTEGER CHECK (question_seconds IS NULL OR question_seconds BETWEEN 10 AND 600),
  result_seconds INTEGER NOT NULL DEFAULT 10 CHECK (result_seconds BETWEEN 0 AND 120),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE question_set_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id INTEGER NOT NULL REFERENCES question_sets (id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'choice' CHECK (kind IN ('choice', 'open')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
  option_a TEXT NOT NULL DEFAULT '' CHECK (length(option_a) <= 120),
  option_b TEXT NOT NULL DEFAULT '' CHECK (length(option_b) <= 120),
  option_c TEXT NOT NULL DEFAULT '' CHECK (length(option_c) <= 120),
  option_d TEXT NOT NULL DEFAULT '' CHECK (length(option_d) <= 120),
  option_e TEXT NOT NULL DEFAULT '' CHECK (length(option_e) <= 120),
  correct TEXT CHECK (correct IS NULL OR correct IN ('A', 'B', 'C', 'D', 'E')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX question_set_items_set ON question_set_items (set_id, sort_order, id);

CREATE TABLE live_question_runs (
  stream_id INTEGER PRIMARY KEY REFERENCES live_streams (id) ON DELETE CASCADE,
  set_id INTEGER REFERENCES question_sets (id) ON DELETE SET NULL,
  set_name TEXT NOT NULL,
  items TEXT NOT NULL CHECK (json_valid(items) AND json_type(items) = 'array'),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  question_id INTEGER,
  question_seconds INTEGER CHECK (question_seconds IS NULL OR question_seconds BETWEEN 10 AND 600),
  result_seconds INTEGER NOT NULL DEFAULT 0 CHECK (result_seconds BETWEEN 0 AND 120),
  phase TEXT NOT NULL DEFAULT 'asking' CHECK (phase IN ('asking', 'showing')),
  due_at TEXT,
  paused_ms INTEGER CHECK (paused_ms IS NULL OR paused_ms >= 0),
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
