// Uçtan uca testlerin yerel sunucusu (playwright.config.ts başlatır, testler bitince durdurur).
//
// Her çalıştırmada .wrangler/e2e sıfırdan kurulur: şema, çevrimdışı örnek veri, ardından wrangler dev.
// Geliştirme verisine (.wrangler/state) dokunmaz; "npm run dev" ile aynı anda çalışabilir (farklı port).
import { spawn, spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const PERSIST = ".wrangler/e2e";
const PORT = process.env.E2E_PORT ?? "8788";
const WRANGLER = ["node_modules/wrangler/bin/wrangler.js"];
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };

function run(args) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (result.status !== 0) {
    console.error(`✖ Uçtan uca test sunucusu hazırlanamadı: node ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
}

await rm(PERSIST, { recursive: true, force: true });
run(["scripts/setup-local.mjs"]);
run([...WRANGLER, "d1", "migrations", "apply", "DB", "--local", "--persist-to", PERSIST]);
run(["scripts/seed.mjs", "--persist-to", PERSIST, "--offline"]);

// Bütün testler 127.0.0.1'den gelir ve cevap dosyası testleri her biri kendi sorusunu sorar (bir soruya bir dosya).
// Varsayılan "aynı bağlantıdan günde 10 soru" sınırı yalnız bu sunucuda yükseltilir; kayıtlı ayar varsayılanın
// üzerine alan alan yazılır, diğer soru ayarları varsayılanda kalır. Cihaz sınırı (günde 3) değişmez: her test kendi
// tarayıcı bağlamıyla, yani yeni bir cihaz çereziyle gelir.
run([
  ...WRANGLER,
  "d1",
  "execute",
  "DB",
  "--local",
  "--persist-to",
  PERSIST,
  "--command",
  `INSERT INTO settings (key, value) VALUES ('questions', '{"perIpPerDay":500}')`,
]);

// SITE_URL bu sunucunun adresi olmalı: takip bağlantıları ve e-posta içindeki adresler ondan üretilir.
const server = spawn(
  process.execPath,
  [
    ...WRANGLER,
    "dev",
    "--port",
    PORT,
    "--ip",
    "127.0.0.1",
    "--persist-to",
    PERSIST,
    "--var",
    `SITE_URL:http://127.0.0.1:${PORT}`,
    "--show-interactive-dev-session=false",
  ],
  { stdio: "inherit", env },
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code, signal) => process.exit(code ?? (signal ? 0 : 1)));
