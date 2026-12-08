-- Canlı yayınlar: Kadir Hoca'nın YouTube'da "Liste dışı" olarak açtığı yayınlar sitede izlenir.
--   * Yayın kaynağı tek bir yerde tanımlıdır (src/lib/live-source.ts). source_id bugün YouTube video kimliğidir;
--     başka bir kaynağa geçilirse yalnız o dosya değişir.
--   * starts_at panelde Türkiye saatiyle girilir, burada UTC (ISO 8601) olarak durur.
--   * status: planned (planlandı), live (canlı), ended (bitti). YouTube anahtarı varsa yayın penceresi boyunca
--     (başlangıçtan 15 dakika önce başlar, en çok 12 saat sürer) dakikada bir YouTube'a sorulup güncellenir
--     (src/services/live.ts). Başlangıcından 12 saat geçen yayın her durumda bitmiş sayılır.
--   * chat_mode ve slow_mode_seconds sitedeki sohbetin kurallarıdır: closed (yorum kapalı), admins (sadece
--     yönetici), approval (yönetici onaylı paylaşım), open (herkese açık).
CREATE TABLE live_streams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description_md TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 64),
  starts_at TEXT NOT NULL,
  show_on_home INTEGER NOT NULL DEFAULT 1 CHECK (show_on_home IN (0, 1)),
  chat_mode TEXT NOT NULL DEFAULT 'approval' CHECK (chat_mode IN ('closed', 'admins', 'approval', 'open')),
  slow_mode_seconds INTEGER NOT NULL DEFAULT 0 CHECK (slow_mode_seconds BETWEEN 0 AND 600),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'live', 'ended')),
  -- YouTube'un bildirdiği gerçek başlangıç ve bitiş; panelden bitirilince bitiş o an olur.
  live_at TEXT,
  ended_at TEXT,
  -- Son YouTube sorgusunun zamanı (yalnız bilgi için; sürüm sayılmaz, updated_at'i değiştirmez).
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- Sitedeki pencere ve yayın sayfası, dakikalık durum denetimi yalnız bitmemiş yayınlara bakar.
CREATE INDEX live_streams_open ON live_streams (starts_at) WHERE status != 'ended';
