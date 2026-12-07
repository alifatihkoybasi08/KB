// Yerel geliştirme ortamını hazırlar ("npm run setup" ilk adımı).
//   * Node.js sürümünü denetler.
//   * .dev.vars yoksa .dev.vars.example dosyasından oluşturur.
//   * HASH_SECRET boşsa rastgele bir değerle doldurur.
//   * Zorunlu değerlerden eksik ya da boş olanı (ör. eski bir .dev.vars'ta) örnek dosyadaki değerle tamamlar.
// Dolu değerlere dokunmaz; istediğiniz kadar çalıştırabilirsiniz.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const MIN_NODE = [22, 18, 0];
const current = process.versions.node.split(".").map(Number);
const tooOld = MIN_NODE.some((part, index) => {
  const same = MIN_NODE.slice(0, index).every((value, i) => value === current[i]);
  return same && (current[index] ?? 0) < part;
});
if (tooOld) {
  console.error(
    `Node.js ${process.versions.node} kurulu; bu proje en az ${MIN_NODE.join(".")} ister. ` +
      "https://nodejs.org adresinden güncel LTS sürümünü (24) kurup yeniden deneyin.",
  );
  process.exit(1);
}

const TARGET = ".dev.vars";
const EXAMPLE = ".dev.vars.example";
const REQUIRED = ["HASH_SECRET", "ADMIN_EMAILS", "NOTIFY_EMAIL"];

const existed = existsSync(TARGET);
const example = await readFile(EXAMPLE, "utf8");
const lines = (existed ? await readFile(TARGET, "utf8") : example).split(/\r?\n/);

function valueIn(source, key) {
  const match = new RegExp(`^\\s*${key}\\s*=(.*)$`, "m").exec(source);
  return match ? (match[1] ?? "").trim() : "";
}

while (lines.length > 0 && (lines.at(-1) ?? "").trim() === "") lines.pop();

const filled = [];
for (const key of REQUIRED) {
  const fallback = key === "HASH_SECRET" ? randomBytes(48).toString("base64url") : valueIn(example, key);
  const pattern = new RegExp(`^\\s*${key}\\s*=`);
  const index = lines.findIndex((line) => pattern.test(line));
  if (index === -1) {
    lines.push(`${key}=${fallback}`);
    filled.push(key);
  } else if (valueIn(lines[index] ?? "", key) === "") {
    lines[index] = `${key}=${fallback}`;
    filled.push(key);
  }
}

if (!existed || filled.length > 0) {
  // 0600: dosyayı yalnız bilgisayardaki kendi kullanıcınız okuyabilir.
  await writeFile(TARGET, `${lines.join("\n").replace(/\n+$/, "")}\n`, { mode: 0o600 });
}

if (!existed) console.log("✔ .dev.vars oluşturuldu (rastgele HASH_SECRET ve deneme hesaplarıyla).");
else if (filled.length > 0) console.log(`✔ .dev.vars içindeki eksik değerler tamamlandı: ${filled.join(", ")}.`);
else console.log("✔ .dev.vars zaten hazır; değiştirilmedi.");
