// Testlere özgü bağlamalar (vitest.config.ts içindeki miniflare.bindings).
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}

// Vite'ın "?raw" içe aktarması: dosyanın içeriği metin olarak gelir (yalnız testlerde kullanılır).
declare module "*?raw" {
  const content: string;
  export default content;
}
