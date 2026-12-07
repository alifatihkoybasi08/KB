// Yerel veritabanını ve yerel görsel deposunu siler (.wrangler/state). Yalnız bu bilgisayardaki demo
// verisini etkiler; canlı ortama hiçbir şekilde dokunmaz. "npm run db:reset" bundan sonra tabloları yeniden
// oluşturur ve örnek verileri yükler.
//
// Önce "npm run dev" ile açtığınız yerel sunucuyu durdurun (Ctrl+C); açık dosyalar silinemeyebilir.
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

await rm(".wrangler/state", { recursive: true, force: true });
console.log("✔ Yerel veriler silindi (.wrangler/state).");
