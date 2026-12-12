// Zamanlanmış görevlerin cron ifadeleri. wrangler.jsonc içindeki "triggers.crons" listeleriyle (yerel ve
// canlı) birebir aynı olmalıdır; test/unit/config.test.ts bunu denetler.
//
// Not: Bu sabitler src/index.ts içinden dışa aktarılmaz. Workers, giriş modülünün dışa aktardığı her adı
// bir giriş noktası (fetch/scheduled işleyicisi) sayar ve işlev olmayan bir değer görünce başlamaz.

/**
 * Her dakika: canlı yayın durumu (src/services/live.ts). Yayın penceresi dışında yalnız tek bir okuma sorgusu
 * çalışır; YouTube'a istek yalnız yayın saatinden 15 dakika önce başlayıp en çok 12 saat süren pencerede atılır.
 */
export const LIVE_CRON = "* * * * *";

/**
 * Her 15 dakikada bir: kuyruklar (bekleyen e-postaların gönderimi, silinecek dosyaların depodan silinmesi, yarıda kalan
 * video yüklemelerinin temizliği).
 */
export const QUEUE_CRON = "*/15 * * * *";

/** Her gün 03:15 UTC (06:15 TSİ): saklama süresi dolan kayıtların temizliği ve YouTube eşitlemesi. */
export const DAILY_CRON = "15 3 * * *";
