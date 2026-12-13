-- Soru-Cevap: ses kaydıyla cevap. Hoca cevabın formunda bir ses dosyası seçer ya da tarayıcıda mikrofonla kaydeder;
-- tarayıcı sesi AAC'li M4A'ya (MP4) çevirir ve UPLOADS kovasına (kapalı) yükler. Yükleme cevap videolarınınkiyle aynıdır
-- (R2 çok parçalı yükleme; src/routes/admin/videos.tsx, src/services/videos.ts).
--   * Bir sorunun en çok bir cevap dosyası olur: hazır bir video (answer_videos) YA DA hazır bir ses kaydı. Tek tablodaki
--     sınırı aşağıdaki benzersiz dizin, iki tablo arasındakini yükleme tamamlanırken çalışan koşullu sorgu sağlar
--     (src/services/videos.ts). Yenisini eklemek için önce şimdiki silinir; yükleme eskisinin yerine geçmez.
--   * Ses, soru yayındayken /ses/<id> adresinden herkese, yayında değilken yalnız imzalı (süreli) adresle sunulur.
--   * status: uploading (yükleme sürüyor; upload_id R2'nin çok parçalı yükleme kimliğidir) ya da ready.
--   * byte_size ve duration_ms tarayıcının bildirdiği değerlerdir. Boyut her parçanın uzunluğuyla ve yükleme
--     tamamlanınca depodaki dosyanın boyutuyla denetlenir; süre en çok 10 dakika (depo sahibinin kararı, 12 Aralık 2026).
--   * file_name: hocanın seçtiği dosyanın adı ya da tarayıcıdaki kaydın adı (panelde tanımak için).
-- Dosyalar storage_trash kurallarıyla silinir (src/lib/storage.ts). Yarıda kalan yüklemeleri bakım görevi temizler.
-- Göç yalnız yeni bir tablo ekler; arada çalışan eski kod onu görmez.
CREATE TABLE answer_audios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  audio_key TEXT NOT NULL UNIQUE CHECK (length(audio_key) BETWEEN 1 AND 200),
  upload_id TEXT CHECK (upload_id IS NULL OR length(upload_id) BETWEEN 1 AND 2000),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 40000000),
  duration_ms INTEGER NOT NULL CHECK (duration_ms BETWEEN 1 AND 600000),
  file_name TEXT NOT NULL DEFAULT '' CHECK (length(file_name) <= 200),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ready_at TEXT,
  CHECK ((status = 'ready') = (ready_at IS NOT NULL)),
  CHECK (status = 'ready' OR upload_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX answer_audios_ready ON answer_audios (question_id) WHERE status = 'ready';
CREATE INDEX answer_audios_question ON answer_audios (question_id);
CREATE INDEX answer_audios_uploading ON answer_audios (created_at) WHERE status = 'uploading';
