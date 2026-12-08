-- Soru-Cevap oyları: ziyaretçiler yayındaki soruları beğenir ya da beğenmez.
--   * Her cihaz (rastgele cihaz çerezi, kb_cihaz) bir soruya en çok bir oy verir; oyunu değiştirebilir ya da
--     geri alabilir. Cihaz ve IP adresi yalnız geri çevrilemeyen özetleriyle (HMAC) tutulur.
--   * Sayılar sorunun satırında tutulur: sayfalar oy tablosunu taramadan çizilir ve sayılar, oy kayıtları
--     silindikten sonra da korunur.
--   * Oy kayıtları 30 gün sonra silinir (KVKK; bakım görevi, src/services/maintenance.ts).
ALTER TABLE questions ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0);
ALTER TABLE questions ADD COLUMN dislike_count INTEGER NOT NULL DEFAULT 0 CHECK (dislike_count >= 0);

CREATE TABLE question_votes (
  question_id INTEGER NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  voter_hash TEXT NOT NULL CHECK (length(voter_hash) = 64),
  value INTEGER NOT NULL CHECK (value IN (-1, 1)),
  ip_hash TEXT CHECK (ip_hash IS NULL OR length(ip_hash) = 64),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (question_id, voter_hash)
) STRICT;
CREATE INDEX question_votes_ip ON question_votes (ip_hash, created_at) WHERE ip_hash IS NOT NULL;
CREATE INDEX question_votes_created ON question_votes (created_at);
