-- Soru-Cevap: video ile cevap (5. aşama). Hoca cevabın formunda videoyu seçer; tarayıcı videoyu 720p H.264 MP4'e
-- çevirir ve parçalar hâlinde UPLOADS kovasına (kapalı) yükler (R2 çok parçalı yükleme, src/routes/admin/videos.tsx).
-- Bir sorunun en çok bir hazır videosu olur; yeni video yüklenince eskisi silinir. Video, soru yayındayken
-- /video/<id> adresinden herkese, yayında değilken yalnız imzalı (süreli) adresle sunulur (takip sayfası, panel).
--   * status: uploading (yükleme sürüyor; upload_id R2'nin çok parçalı yükleme kimliğidir) ya da ready.
--   * byte_size, duration_ms, width ve height tarayıcının bildirdiği değerlerdir. Boyut her parçanın uzunluğuyla ve
--     yükleme tamamlanınca depodaki dosyanın boyutuyla denetlenir; süre en çok 10 dakika (depo sahibinin kararı).
--   * file_name: hocanın seçtiği dosyanın adı (panelde videoyu tanımak için).
-- Dosyalar storage_trash kurallarıyla silinir (src/lib/storage.ts). Yarıda kalan yüklemeleri bakım görevi temizler.
-- Göç yalnız yeni bir tablo ekler; arada çalışan eski kod onu görmez.
CREATE TABLE answer_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  video_key TEXT NOT NULL UNIQUE CHECK (length(video_key) BETWEEN 1 AND 200),
  poster_key TEXT UNIQUE CHECK (poster_key IS NULL OR length(poster_key) BETWEEN 1 AND 200),
  upload_id TEXT CHECK (upload_id IS NULL OR length(upload_id) BETWEEN 1 AND 2000),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 300000000),
  duration_ms INTEGER NOT NULL CHECK (duration_ms BETWEEN 1 AND 600000),
  width INTEGER NOT NULL CHECK (width BETWEEN 2 AND 4096),
  height INTEGER NOT NULL CHECK (height BETWEEN 2 AND 4096),
  file_name TEXT NOT NULL DEFAULT '' CHECK (length(file_name) <= 200),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ready_at TEXT,
  CHECK ((status = 'ready') = (ready_at IS NOT NULL)),
  CHECK (status = 'ready' OR upload_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX answer_videos_ready ON answer_videos (question_id) WHERE status = 'ready';
CREATE INDEX answer_videos_question ON answer_videos (question_id);
CREATE INDEX answer_videos_uploading ON answer_videos (created_at) WHERE status = 'uploading';
