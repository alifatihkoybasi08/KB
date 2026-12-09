-- Canlı soru: yayın sırasında (ya da yayından önce) izleyicilere sorulan şıklı ya da açık uçlu sorular.
--   * Soru yöneticinin içeriğidir, kişisel veri değildir. İzleyicilerin tek tek cevapları burada değil, yayının
--     sohbet odasında (Durable Object, src/chat/room.ts) durur ve 24 saat dolmadan silinir.
--   * kind: choice (şıklı, 2–5 şık) ya da open (açık uçlu). options şıkların JSON dizisidir (açık uçluda boş).
--     correct doğru şıkkın sırasıdır (0 = A); isteğe bağlıdır ve soru kapanmadan izleyiciye gönderilmez.
--   * status: draft (taslak), open (yayında), closed (kapandı). Bir yayında aynı anda tek soru yayında olur;
--     yenisi yayınlanınca eskisi kapanır. Kapanan soru yeniden açılmaz.
--   * result: soru kapanınca sohbet odasının yazdığı toplu sonuç (şık başına sayı ve toplam). Kişi başı cevaplar
--     silindikten sonra da panel sonucu gösterir. Sonuç sürüm sayılmaz: yazılması updated_at'i değiştirmez.
--   * updated_at panelde sürüm koşulu (409) için kullanılır.
-- Göç yalnız yeni tablo ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu tabloyu görmez.
CREATE TABLE live_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stream_id INTEGER NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('choice', 'open')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
  options TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(options) AND json_type(options) = 'array'),
  correct INTEGER CHECK (correct IS NULL OR correct BETWEEN 0 AND 4),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  opened_at TEXT,
  closed_at TEXT,
  result TEXT CHECK (result IS NULL OR json_valid(result)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX live_questions_stream ON live_questions (stream_id, id);

-- Bir yayında yayında olan en çok bir soru.
CREATE UNIQUE INDEX live_questions_open ON live_questions (stream_id) WHERE status = 'open';
