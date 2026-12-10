-- Kendini Dene: hocanın panelden eklediği sorular (ör. tabela ve broşürlerdeki yazım yanlışları) ve ziyaretçilerin
-- cevapları.
--   * quiz_categories: soru grupları ("Yazım yanlışları", ileride "KPSS deneme sınavı" gibi). is_active ile sitede
--     açılıp kapanır, sort_order gösterim sırasıdır. Kategori, içinde soru varken silinemez.
--       - mode: practice (alıştırma: cevap her sorudan sonra görünür) ya da exam (deneme sınavı; sonraki fazda).
--       - reveal: cevaptan sonra ne gösterilir: answer (doğru cevap ve açıklama), result (yalnız doğru mu yanlış
--         mı), none (yalnız "cevabın alındı").
--       - show_stats: her şıkkı kaç kişinin seçtiği gösterilir mi.
--       - default_prompt: sorunun kendi metni boşsa gösterilen soru cümlesi.
--   * quiz_questions: kind choice (şıklı; 2–5 şık option_a..option_e, doğru şık correct) ya da text (yazarak cevap;
--     kabul edilen cevaplar accepted içinde satır satır; boşsa ziyaretçi açıklamaya bakıp kendini değerlendirir).
--     Görsel isteğe bağlıdır (MEDIA kovası); genişlik ve yükseklik sayfa kaymasın diye saklanır.
--   * Sayılar sorunun satırındadır (answer_count, correct_count, count_a..count_e): sayfalar cevap tablosunu
--     taramadan çizilir ve sayılar, kişi başı kayıtlar silindikten sonra da kalır. Sayılar sürüm sayılmaz: yazılmaları
--     updated_at'i değiştirmez (panelde sürüm çakışmasına yol açmaz).
--   * quiz_answers: bir cihazın bir soruya verdiği İLK cevap (istatistiğe yalnız ilk cevap sayılır). Cihaz yalnız geri
--     çevrilemeyen özetiyle (HMAC) tutulur. Yazarak verilen cevabın metni saklanmaz, yalnız doğru mu yanlış mı olduğu.
--     Kayıtlar 30 gün sonra silinir (KVKK; bakım görevi, src/services/maintenance.ts). WITHOUT ROWID: tablo birincil
--     anahtarın kendisidir, cevap başına bir dizin yazması eksilir.
--   * quiz_ip_counts: aynı ağdan (IP özeti) bir günde (UTC) istatistiğe sayılan cevaplar; question_id 0 satırı ağın
--     bütün sorulardaki toplamıdır. Sınır denetimi cevap başına iki satır okur: aynı IP'yi paylaşan çok kullanıcıda
--     (okul ağı, mobil operatör) cevap kayıtlarını saymak her cevapta o ağın günlük bütün cevaplarını okurdu. Satırlar
--     ertesi gün silinir: IP özeti en çok iki gün durur.
--   * quiz_day_counts: bütün siteden bir günde (UTC) istatistiğe sayılan cevaplar. Sayılan her cevap birkaç satır
--     yazar; günlük sınır, veritabanının günlük yazma hakkını sitenin geri kalanına (sorular, iletişim, panel) bırakır.
--     Satırlar ertesi gün silinir.
-- Göç yalnız yeni tablo ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu tabloları görmez.
CREATE TABLE quiz_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 80 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '',
  default_prompt TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'practice' CHECK (mode IN ('practice', 'exam')),
  reveal TEXT NOT NULL DEFAULT 'answer' CHECK (reveal IN ('answer', 'result', 'none')),
  show_stats INTEGER NOT NULL DEFAULT 1 CHECK (show_stats IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES quiz_categories (id),
  kind TEXT NOT NULL DEFAULT 'choice' CHECK (kind IN ('choice', 'text')),
  prompt TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  image_width INTEGER,
  image_height INTEGER,
  image_alt TEXT NOT NULL DEFAULT '',
  option_a TEXT NOT NULL DEFAULT '',
  option_b TEXT NOT NULL DEFAULT '',
  option_c TEXT NOT NULL DEFAULT '',
  option_d TEXT NOT NULL DEFAULT '',
  option_e TEXT NOT NULL DEFAULT '',
  correct TEXT CHECK (correct IS NULL OR correct IN ('A', 'B', 'C', 'D', 'E')),
  accepted TEXT NOT NULL DEFAULT '',
  case_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (case_sensitive IN (0, 1)),
  explanation_md TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  answer_count INTEGER NOT NULL DEFAULT 0 CHECK (answer_count >= 0),
  correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
  count_a INTEGER NOT NULL DEFAULT 0 CHECK (count_a >= 0),
  count_b INTEGER NOT NULL DEFAULT 0 CHECK (count_b >= 0),
  count_c INTEGER NOT NULL DEFAULT 0 CHECK (count_c >= 0),
  count_d INTEGER NOT NULL DEFAULT 0 CHECK (count_d >= 0),
  count_e INTEGER NOT NULL DEFAULT 0 CHECK (count_e >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX quiz_questions_category ON quiz_questions (category_id, status, sort_order, id);

CREATE TABLE quiz_answers (
  question_id INTEGER NOT NULL REFERENCES quiz_questions (id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL CHECK (length(device_hash) = 64),
  choice TEXT CHECK (choice IS NULL OR choice IN ('A', 'B', 'C', 'D', 'E')),
  is_correct INTEGER CHECK (is_correct IS NULL OR is_correct IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (question_id, device_hash)
) STRICT, WITHOUT ROWID;
CREATE INDEX quiz_answers_created ON quiz_answers (created_at);

CREATE TABLE quiz_ip_counts (
  ip_hash TEXT NOT NULL CHECK (length(ip_hash) = 64),
  day TEXT NOT NULL CHECK (length(day) = 10),
  question_id INTEGER NOT NULL CHECK (question_id >= 0),
  answers INTEGER NOT NULL DEFAULT 0 CHECK (answers >= 0),
  PRIMARY KEY (ip_hash, day, question_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE quiz_day_counts (
  day TEXT PRIMARY KEY CHECK (length(day) = 10),
  answers INTEGER NOT NULL DEFAULT 0 CHECK (answers >= 0)
) STRICT, WITHOUT ROWID;
