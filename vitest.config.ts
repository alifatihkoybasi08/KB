// Birim ve entegrasyon testleri gerçek Workers çalışma ortamında (workerd, Miniflare) koşar.
// Her test dosyası boş bir yerel veritabanıyla başlar; şema test/setup.ts içinde migrations/ klasöründen kurulur.
// Uçtan uca (tarayıcı) testleri ayrıdır: playwright.config.ts.
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("migrations");
  return {
    plugins: [
      cloudflareTest({
        main: "./src/index.ts",
        wrangler: { configPath: "./wrangler.jsonc" },
        // Çalışma ortamının ayrıntılı günlüğü kapalı: testler arasında sohbet odaları (Durable Object) silinirken
        // yazılan iç bilgi satırları hata gibi görünmesin. Testlerin kendi çıktısı ve hatalar yine görünür.
        verbose: false,
        miniflare: {
          // Testler .dev.vars dosyasına bağlı kalmasın: sabit, yalnız testte kullanılan değerler.
          bindings: {
            HASH_SECRET: "test-gizli-deger-en-az-otuz-iki-bayt-uzunlugunda-0123456789",
            ADMIN_EMAILS: "hoca@demo.test,yonetici@demo.test",
            NOTIFY_EMAIL: "hoca@demo.test",
            TURNSTILE_SECRET_KEY: "",
            YOUTUBE_API_KEY: "",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      include: ["test/unit/**/*.test.ts", "test/integration/**/*.test.ts"],
      setupFiles: ["./test/setup.ts"],
    },
  };
});
