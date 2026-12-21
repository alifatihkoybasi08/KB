-- Rehberlik: deneme sınavındaki yanlış ve boş cevaplardan öğrencinin eksik konularını bulup ne çalışacağını söyleyen
-- modül. Kendini Dene'nin üstüne kurulur; üyelik ve yeni kişisel veri yoktur (toplam analiz öğrencinin tarayıcısında
-- tutulur).
--   * guidance_groups: ana konular ("Paragraf", "Sözcükte Anlam"). Sitedeki konulardan (topics: videoların ve soruların
--     herkese açık süzgeci) bilerek ayrıdır: buraya eklenen konu sitenin süzgeçlerinde ve soru formunda görünmez.
--   * guidance_topics: gizli kategoriler ("Ana düşünce", "Kesin yargı"). Panelde soruya bağlanır, soru sayfasında hiç
--     yazmaz; adı yalnız sınavdan sonraki analizde görünür. is_active 0 ise yeni sorularda seçilemez, eski sorulardaki
--     yerini ve analizini korur. Soruda kullanılan kategori silinemez.
--   * advice_md: hocanın o kategori (ya da ana konu) için yazdığı kısa not (Markdown).
--   * guidance_items: öneriler ("şu ders notunu oku, şu videoyu izle"). Öneri ya bir gizli kategoriye ya da bir ana konuya
--     bağlıdır. Sitedeki içeriği (ders notu, video, alıştırma, kitap) kimliğiyle gösterir: başlık ve adres o içerikten
--     okunur, yayından kalkan içerik öğrenciye önerilmez, silinen içeriğin önerileri de silinir. Bağlantı türünde adres
--     ve başlık elle yazılır.
--   * quiz_passages: ortak metinler. Bir metne bağlı soru grubu ("4–6. soruları aşağıdaki metne göre cevaplayın").
--     title yalnız panelde görünür. Metin, sorularıyla aynı Kendini Dene kategorisindedir.
--   * quiz_questions.guidance_topic_id: sorunun gizli kategorisi; passage_id: bağlı olduğu ortak metin.
--   * quiz_categories.show_guidance: 0 ise bu denemenin sonunda analiz çıkmaz (Türkçe dışında bir deneme gibi) ve
--     sorularında gizli kategori aranmaz. Alıştırmalarda okunmaz.
-- Hazır gelen ana konular ve gizli kategoriler Türkçe sınavlarının konu listesidir; panelden değiştirilir, silinir.
-- Göç yalnız yeni tablo, varsayılan değerli sütun ve dizin ekler: canlıya koddan önce uygulanır, arada çalışan eski kod
-- bunları görmez.
CREATE TABLE guidance_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 80),
  advice_md TEXT NOT NULL DEFAULT '' CHECK (length(advice_md) <= 2000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE guidance_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES guidance_groups (id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  advice_md TEXT NOT NULL DEFAULT '' CHECK (length(advice_md) <= 2000),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (group_id, name)
) STRICT;

CREATE TABLE guidance_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id INTEGER REFERENCES guidance_topics (id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES guidance_groups (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'video', 'quiz', 'book', 'link')),
  note_id INTEGER REFERENCES notes (id) ON DELETE CASCADE,
  video_id INTEGER REFERENCES videos (id) ON DELETE CASCADE,
  quiz_id INTEGER REFERENCES quiz_categories (id) ON DELETE CASCADE,
  book_id INTEGER REFERENCES books (id) ON DELETE CASCADE,
  url TEXT NOT NULL DEFAULT '' CHECK (length(url) <= 500),
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 150),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Öneri tek yere bağlıdır: gizli kategori ya da ana konu.
  CHECK ((topic_id IS NULL) <> (group_id IS NULL)),
  -- Türün gösterdiği içerik vardır, ötekiler boştur.
  CHECK ((kind = 'note') = (note_id IS NOT NULL)),
  CHECK ((kind = 'video') = (video_id IS NOT NULL)),
  CHECK ((kind = 'quiz') = (quiz_id IS NOT NULL)),
  CHECK ((kind = 'book') = (book_id IS NOT NULL)),
  CHECK ((kind = 'link') = (url <> '')),
  CHECK (kind <> 'link' OR title <> '')
) STRICT;
CREATE INDEX guidance_items_topic ON guidance_items (topic_id, sort_order, id);
CREATE INDEX guidance_items_group ON guidance_items (group_id, sort_order, id);

CREATE TABLE quiz_passages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL REFERENCES quiz_categories (id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body_md TEXT NOT NULL DEFAULT '' CHECK (length(body_md) <= 8000),
  image_key TEXT,
  image_width INTEGER,
  image_height INTEGER,
  image_alt TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX quiz_passages_category ON quiz_passages (category_id, id);

ALTER TABLE quiz_categories ADD COLUMN show_guidance INTEGER NOT NULL DEFAULT 1 CHECK (show_guidance IN (0, 1));
ALTER TABLE quiz_questions ADD COLUMN guidance_topic_id INTEGER REFERENCES guidance_topics (id);
ALTER TABLE quiz_questions ADD COLUMN passage_id INTEGER REFERENCES quiz_passages (id);
CREATE INDEX quiz_questions_guidance_topic ON quiz_questions (guidance_topic_id);
CREATE INDEX quiz_questions_passage ON quiz_questions (passage_id);

INSERT INTO guidance_groups (name, sort_order) VALUES
  ('Sözcükte Anlam', 1),
  ('Cümlede Anlam', 2),
  ('Paragraf', 3),
  ('Sözel Mantık', 4),
  ('Anlatım Bozuklukları', 5),
  ('Yazım Kuralları', 6),
  ('Noktalama İşaretleri', 7),
  ('Ses Bilgisi', 8),
  ('Sözcükte Yapı', 9),
  ('Sözcük Türleri', 10),
  ('Cümle Bilgisi', 11);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Sözcüğün cümledeki anlamı', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Altı çizili sözle anlatılmak istenen', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Boşluğa uygun sözcük', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Gerçek, yan ve mecaz anlam', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Terim anlam', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Eş, yakın ve zıt anlamlı sözcükler', 6),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Sesteş sözcükler', 7),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Somut–soyut, genel–özel, nicel–nitel anlam', 8),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Deyimler', 9),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Atasözleri', 10),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'İkilemeler', 11),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Anlam'), 'Söz sanatları', 12);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Cümle yorumu', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Kesin yargı', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Yakın anlamlı cümleler', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Cümle oluşturma', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Cümle tamamlama', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Neden–sonuç, amaç–sonuç ve koşul', 6),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Öznel ve nesnel anlatım', 7),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Doğrudan ve dolaylı anlatım', 8),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Örtülü anlam', 9),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Cümlenin anlatım özellikleri', 10),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümlede Anlam'), 'Cümlede kavramlar (tanım, öneri, eleştiri, varsayım…)', 11);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Konu ve başlık', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Ana düşünce', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Yardımcı düşünce', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Anlatım biçimleri', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Düşünceyi geliştirme yolları', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Anlatım ilkeleri', 6),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Akışı bozan cümle', 7),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Paragrafı ikiye bölme', 8),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Paragraf oluşturma', 9),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Cümlelerin yerini değiştirme', 10),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Boşluk tamamlama', 11),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Paragrafa cümle yerleştirme', 12),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Karşılıklı konuşma (soru–cevap)', 13),
  ((SELECT id FROM guidance_groups WHERE name = 'Paragraf'), 'Metinleri karşılaştırma', 14);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Sıralama', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Gruplama ve eşleştirme', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Tablo ve grafik yorumlama', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Koşullu akıl yürütme', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Şifreleme', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözel Mantık'), 'Çıkarım yapma', 6);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Anlatım Bozuklukları'), 'Anlama dayalı anlatım bozuklukları', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Anlatım Bozuklukları'), 'Yapıya dayalı anlatım bozuklukları', 2);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), 'Büyük harflerin yazımı', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), '“de”, “ki” ve “mi”nin yazımı', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), 'Birleşik sözcüklerin yazımı', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), 'Sayıların yazımı', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), 'Kısaltmaların ve eklerin yazımı', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Yazım Kuralları'), 'Yazımı karıştırılan sözcükler', 6);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Noktalama İşaretleri'), 'Nokta, virgül ve noktalı virgül', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Noktalama İşaretleri'), 'İki nokta, üç nokta, soru ve ünlem işareti', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Noktalama İşaretleri'), 'Kesme, tırnak, ayraç ve çizgiler', 3);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Ses Bilgisi'), 'Ses uyumları', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Ses Bilgisi'), 'Ses olayları', 2);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Yapı'), 'Kök ve ekler', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcükte Yapı'), 'Basit, türemiş ve birleşik sözcükler', 2);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'İsimler', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Sıfatlar', 2),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Zamirler', 3),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Zarflar', 4),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Edat, bağlaç ve ünlem', 5),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'İsim ve sıfat tamlamaları', 6),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Fiilde kip ve kişi', 7),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Ek fiil', 8),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Fiilimsiler', 9),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Fiilde yapı', 10),
  ((SELECT id FROM guidance_groups WHERE name = 'Sözcük Türleri'), 'Fiilde çatı', 11);

INSERT INTO guidance_topics (group_id, name, sort_order) VALUES
  ((SELECT id FROM guidance_groups WHERE name = 'Cümle Bilgisi'), 'Cümlenin ögeleri', 1),
  ((SELECT id FROM guidance_groups WHERE name = 'Cümle Bilgisi'), 'Cümle türleri', 2);
