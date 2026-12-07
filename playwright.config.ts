// Uçtan uca testler: gerçek tarayıcıda (masaüstü ve mobil Chromium) sitenin ve yönetim panelinin akışları.
// Sunucu scripts/e2e-server.mjs ile her çalıştırmada temiz bir yerel veritabanıyla açılır (port 8788).
// Çalıştırma: npm run test:e2e
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 8788);

export default defineConfig({
  testDir: "test/e2e",
  // Testler aynı yerel veritabanını paylaşır: sırayla çalışır.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "tr-TR",
    timezoneId: "Europe/Istanbul",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "masaustu", use: { ...devices["Desktop Chrome"] } },
    { name: "mobil", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node scripts/e2e-server.mjs",
    url: `http://127.0.0.1:${PORT}/`,
    // Her çalıştırma temiz veriyle başlamalı: açık kalmış eski bir sunucu kullanılmaz.
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "ignore",
    stderr: "pipe",
    env: { E2E_PORT: String(PORT) },
  },
});
