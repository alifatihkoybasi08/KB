-- Kendini Dene: deneme sınavı. quiz_categories.mode (göç 0005'te ayrıldı) artık panelde seçilir: practice (alıştırma:
-- cevap her sorudan sonra görünür) ya da exam (deneme sınavı: sorular karışık sırayla gelir, cevaplar sınavın sonunda
-- birlikte gönderilir, sonuç ve cevaplar sınav bitince görünür). Deneme sınavının iki ayarı eklenir:
--   * time_limit_minutes: sınavın süresi (dakika, 1–300). Boşsa süre sınırı yoktur. Süre ziyaretçinin tarayıcısında
--     tutulur (sınav sunucuda saklanmaz); süre dolunca cevaplar kendiliğinden gönderilir.
--   * wrong_penalty: 1 ise net hesaplanır: her 4 yanlış cevap 1 doğru cevabı götürür (net = doğru − yanlış / 4).
-- Alıştırma kategorilerinde iki ayar da kullanılmaz.
-- Göç yalnız varsayılan değerli sütun ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu sütunları görmez
-- ve bütün kategoriler alıştırma olarak kalır.
ALTER TABLE quiz_categories ADD COLUMN time_limit_minutes INTEGER
  CHECK (time_limit_minutes IS NULL OR time_limit_minutes BETWEEN 1 AND 300);
ALTER TABLE quiz_categories ADD COLUMN wrong_penalty INTEGER NOT NULL DEFAULT 0 CHECK (wrong_penalty IN (0, 1));
