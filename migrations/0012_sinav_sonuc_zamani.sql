-- Kendini Dene: deneme sınavında sonucun ve doğru cevapların açılacağı zaman (quiz_categories.results_at, ISO UTC).
--   * Boşsa (NULL, varsayılan) bugünkü davranış sürer: sonuç ve doğru cevaplar sınav bitince görünür.
--   * Doluysa bu zamandan önce gönderilen cevaplar değerlendirilip istatistiğe sayılır ama yanıtta yalnız "Cevapların
--     kaydedildi" ve sonucun açılacağı zaman döner. Ziyaretçi sonucunu zaman gelince aynı tarayıcıda (cevaplar
--     tarayıcıda saklıdır) ya da kendisine verilen sonuç bağlantısıyla görür. Zamandan sonra gönderilen cevaplar sonucu
--     hemen gösterir ama istatistiğe sayılmaz (doğru cevaplar artık biliniyor olabilir).
-- Sunucuda yeni kişisel veri tutulmaz. Alıştırma kategorilerinde kullanılmaz.
-- Göç yalnız boş değerli bir sütun ekler: canlıya koddan önce uygulanır, arada çalışan eski kod bu sütunu görmez.
ALTER TABLE quiz_categories ADD COLUMN results_at TEXT;
