// Önizleme kopyasını baştan üretir ve denetler: temiz demo verisi, yerel sunucu, tarama, denetim.
//
// Kullanım: node scripts/onizleme/generate.mjs <çıktı klasörü> <önek> [--kapaksiz]
//
//   1. .wrangler/onizleme sıfırdan kurulur: .dev.vars (yoksa), derleme, veritabanı göçleri, örnek içerik.
//      Geliştirme verisine (.wrangler/state) ve uçtan uca test verisine (.wrangler/e2e) dokunulmaz.
//   2. Video kapakları YouTube'dan indirilir. İndirilemeyen kapak olursa durur (önizlemede yedek kapak görünmesin);
//      yine de devam etmek için --kapaksiz.
//   3. wrangler dev bu veriyle http://127.0.0.1:8787 adresinde açılır ("npm run dev" açıksa önce durdurun).
//   4. crawl.mjs siteyi ve yönetim panelini tarar, <çıktı klasörü>/<önek>/ altına yazar.
//   5. verify.mjs çıktıyı GitHub Pages gibi sunup denetler.
// Bir adım başarısız olursa sunucu kapatılır ve çıkış kodu 1 olur. Yayınlama: scripts/onizleme/README.md.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { kapaksiz: { type: "boolean", default: false } },
});
const [outArg, prefix] = positionals;
if (positionals.length !== 2 || !outArg || !/^[a-z0-9-]+$/.test(prefix ?? "")) {
  console.error("Kullanım: node scripts/onizleme/generate.mjs <çıktı klasörü> <önek> [--kapaksiz]");
  process.exit(2);
}
// Çıktı klasörü komutun çalıştırıldığı yere göredir; sonra proje köküne geçilir.
const outRoot = resolve(outArg);
const root = fileURLToPath(new URL("../..", import.meta.url));
const fromRoot = relative(root, outRoot);
if (!isAbsolute(fromRoot) && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`)) {
  console.error("Çıktı klasörü proje klasörünün dışında olmalı (ör. geçici bir klasör).");
  process.exit(2);
}
process.chdir(root);

const PERSIST = ".wrangler/onizleme";
const LOG = join(PERSIST, "sunucu.log");
const PORT = 8787; // crawl.mjs bu adresi tarar
const WRANGLER = ["node_modules/wrangler/bin/wrangler.js"];
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };

function run(args) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env });
  if (result.status !== 0) throw new Error(`Adım başarısız: node ${args.join(" ")}`);
}

/** 127.0.0.1:<port> üzerinde yanıt veren bir sunucu var mı? */
async function listening(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

/** Kapak görseli indirilemeyen video sayısı. */
function videosWithoutCover() {
  const result = spawnSync(
    process.execPath,
    [
      ...WRANGLER,
      "d1",
      "execute",
      "DB",
      "--local",
      "--persist-to",
      PERSIST,
      "--json",
      "--command",
      "SELECT COUNT(*) AS n FROM videos WHERE thumbnail_key IS NULL",
    ],
    { env, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`Video kapakları denetlenemedi:\n${result.stderr}`);
  return Number(JSON.parse(result.stdout)[0].results[0].n);
}

let server;
let failed = false;
try {
  if (await listening(PORT)) {
    throw new Error(`${PORT} portunda çalışan bir sunucu var ("npm run dev" açıksa durdurun).`);
  }
  await rm(PERSIST, { recursive: true, force: true });
  run(["scripts/setup-local.mjs"]);
  run(["scripts/build.mjs"]);
  run([...WRANGLER, "d1", "migrations", "apply", "DB", "--local", "--persist-to", PERSIST]);
  run(["scripts/seed.mjs", "--persist-to", PERSIST]);
  const missing = videosWithoutCover();
  if (missing > 0 && !values.kapaksiz) {
    throw new Error(
      `${missing} videonun kapak görseli YouTube'dan indirilemedi; önizlemede yedek kapak görünürdü. ` +
        "İnternet erişimini (i.ytimg.com) denetleyin ya da bilerek devam etmek için --kapaksiz ekleyin.",
    );
  }

  mkdirSync(PERSIST, { recursive: true });
  const log = openSync(LOG, "w");
  server = spawn(
    process.execPath,
    [
      ...WRANGLER,
      "dev",
      "--port",
      String(PORT),
      "--ip",
      "127.0.0.1",
      "--persist-to",
      PERSIST,
      "--show-interactive-dev-session=false",
    ],
    { stdio: ["ignore", log, log], env },
  );
  closeSync(log);

  run(["scripts/onizleme/crawl.mjs", outRoot, prefix]);
  run(["scripts/onizleme/verify.mjs", outRoot, prefix]);
  console.log(`✔ Önizleme hazır ve denetlendi: ${join(outRoot, prefix)}`);
} catch (error) {
  failed = true;
  console.error(`✖ ${error.message}`);
  if (server) console.error(`  Yerel sunucunun günlüğü: ${join(root, LOG)}`);
} finally {
  if (server && server.exitCode === null) {
    const exited = new Promise((done) => server.once("exit", done));
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(force);
  }
}
process.exitCode = failed ? 1 : 0;
