// Zamanlanmış görevlerin cron ifadeleri. wrangler.jsonc içindeki "triggers.crons" listeleriyle (yerel ve
// canlı) birebir aynı olmalıdır; test/unit/config.test.ts bunu denetler.
//
// Not: Bu sabitler src/index.ts içinden dışa aktarılmaz. Workers, giriş modülünün dışa aktardığı her adı
// bir giriş noktası (fetch/scheduled işleyicisi) sayar ve işlev olmayan bir değer görünce başlamaz.

/** Her 15 dakikada bir: kuyruklar (bekleyen e-postaların gönderimi, silinecek dosyaların depodan silinmesi). */
export const QUEUE_CRON = "*/15 * * * *";

/** Her gün 03:15 UTC (06:15 TSİ): saklama süresi dolan kayıtların temizliği ve YouTube eşitlemesi. */
export const DAILY_CRON = "15 3 * * *";
