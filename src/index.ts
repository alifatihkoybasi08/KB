// Worker giriş noktası: HTTP istekleri (fetch) ve zamanlanmış görevler (scheduled).
import { createApp } from "./app.tsx";
import type { Bindings } from "./bindings.ts";
import { loadConfig } from "./config.ts";
import { DAILY_CRON, LIVE_CRON, QUEUE_CRON } from "./crons.ts";
import { deliverPendingEmails } from "./lib/email.ts";
import { purgeDue } from "./lib/storage.ts";
import { cleanupStaleMediaUploads } from "./lib/videos.ts";
import { syncYouTube } from "./lib/youtube.ts";
import { pollLiveStreams } from "./services/live.ts";
import { runRetention } from "./services/maintenance.ts";

// Canlı sohbet odası (Durable Object). Sınıf, Worker'ın ana modülünden dışa aktarılmalıdır (wrangler.jsonc).
export { ChatRoom } from "./chat/room.ts";

const app = createApp();

const EMAILS_PER_RUN = 15;

export default {
  fetch: app.fetch,

  async scheduled(controller: ScheduledController, env: Bindings, _ctx: ExecutionContext): Promise<void> {
    const result = loadConfig(env);
    if (!result.ok) {
      console.error(JSON.stringify({ msg: "scheduled_config_invalid", cron: controller.cron, errors: result.errors }));
      return;
    }
    const config = result.config;
    if (controller.cron === LIVE_CRON) {
      // Canlı yayın durumu: pencere dışında yalnız bir okuma sorgusu; YouTube'a en çok bir istek.
      const live = await pollLiveStreams(env, config);
      if (live.changed > 0 || live.error) console.log(JSON.stringify({ msg: "live_poll", ...live }));
      return;
    }
    if (controller.cron === QUEUE_CRON) {
      // Kuyruklar birbirinden bağımsızdır: biri hata verse de diğerleri çalışır.
      // Ücretsiz planda bir çağrı en çok 50 veritabanı sorgusu yapabilir: e-posta başına iki sorgu (sahiplenme ve
      // sonuç) + bir okuma ile 15 e-posta 31 sorgu, depo temizliği en çok 3, yarıda kalan video ve ses yüklemelerinin
      // temizliği tablo başına en çok 3 sorgu tutar (depoya tablo başına en çok 6 istek: 5 yüklemenin iptali ve bir
      // silme). Kalanlar sonraki turda.
      const [email, storage, videos] = await Promise.allSettled([
        deliverPendingEmails(env, config, EMAILS_PER_RUN),
        purgeDue(env),
        cleanupStaleMediaUploads(env),
      ]);
      if (videos.status === "fulfilled" && videos.value > 0) {
        console.log(JSON.stringify({ msg: "media_upload_cleanup", removed: videos.value }));
      }
      if (email.status === "fulfilled" && email.value.sent + email.value.retried + email.value.failed > 0) {
        console.log(JSON.stringify({ msg: "email_delivery", ...email.value }));
      }
      if (storage.status === "fulfilled" && storage.value > 0) {
        console.log(JSON.stringify({ msg: "storage_purge", purged: storage.value }));
      }
      if (email.status === "rejected" || storage.status === "rejected" || videos.status === "rejected") {
        console.error(
          JSON.stringify({
            msg: "queue_failed",
            email: email.status === "rejected" ? String(email.reason) : "ok",
            storage: storage.status === "rejected" ? String(storage.reason) : "ok",
            videos: videos.status === "rejected" ? String(videos.reason) : "ok",
          }),
        );
        throw new Error("Kuyruk görevlerinden biri başarısız oldu.");
      }
      return;
    }
    if (controller.cron !== DAILY_CRON) {
      console.error(JSON.stringify({ msg: "scheduled_unknown_cron", cron: controller.cron }));
      return;
    }
    // Günlük görevler: biri başarısız olsa da diğeri çalışır; hata loglanır ve görev başarısız sayılır.
    const [retention, youtube] = await Promise.allSettled([
      runRetention(env),
      syncYouTube(env, config, "zamanlanmış görev"),
    ]);
    console.log(
      JSON.stringify({
        msg: "daily_maintenance",
        retention: retention.status === "fulfilled" ? retention.value : String(retention.reason),
        youtube: youtube.status === "fulfilled" ? youtube.value : String(youtube.reason),
      }),
    );
    if (retention.status === "rejected" || youtube.status === "rejected") {
      throw new Error("Günlük bakım görevlerinden biri başarısız oldu.");
    }
  },
} satisfies ExportedHandler<Bindings>;
