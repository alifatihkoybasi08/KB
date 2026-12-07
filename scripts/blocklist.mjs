// Uygunsuz ifade listesini günceller: düz metin bir kelime dosyasını okur, kelimelerin yalnız özetlerini (cyrb53)
// src/shared/content-filter-data.ts dosyasına yazar. Kelimelerin kendisi depoya hiç girmez.
//
// Kullanım:
//   npm run blocklist -- <kelime-dosyası>             yeni kelimeleri mevcut listeye ekler
//   npm run blocklist -- <kelime-dosyası> --replace   mevcut listeyi dosyadakilerle tamamen değiştirir
//
// Dosya biçimi (her satıra bir giriş, # ile başlayan satırlar açıklamadır):
//   kelime    yalnız kelimenin kendisi engellenir
//   +kök      kökle başlayan bütün ekli halleri engellenir (kök en az 4 harf)
//   !kelime   yanlış alarmı düzeltir: bu kelime hiçbir kurala takılmaz
//
// Kelime dosyasını depo klasörünün DIŞINDA tutun ve hiçbir yere yüklemeyin. Panelden eklenen kelimeler için
// bu betik gerekmez (Ayarlar > Soru-cevap > Ek kelimeler).
import { readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { canonical, hash, MIN_PREFIX } from "../src/shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../src/shared/content-filter-data.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const OUTPUT = resolve(root, "src/shared/content-filter-data.ts");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { replace: { type: "boolean", default: false } },
});

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const [input] = positionals;
if (!input || positionals.length > 1) {
  fail("Kullanım: npm run blocklist -- <kelime-dosyası> [--replace]");
}
const inputPath = resolve(process.cwd(), input);
const insideRepo = !relative(root, inputPath).startsWith("..");
if (insideRepo) {
  console.warn("! Kelime dosyası depo klasörünün içinde. Depoya eklemeyin; işiniz bitince silin ya da dışarı taşıyın.");
}

let text;
try {
  text = await readFile(inputPath, "utf8");
} catch {
  fail(`Dosya okunamadı: ${input}`);
}

const added = { exact: new Set(), prefix: new Set(), allow: new Set() };
const problems = [];
for (const [index, line] of text.split(/\r?\n/).entries()) {
  const entry = line.trim();
  if (!entry || entry.startsWith("#")) continue;
  const mode = entry[0] === "+" ? "prefix" : entry[0] === "!" ? "allow" : "exact";
  const word = canonical(mode === "exact" ? entry : entry.slice(1).trim());
  if (!/^[\p{L}\p{N}]+$/u.test(word)) {
    problems.push(`${index + 1}. satır: yalnız harf ve rakam içeren tek bir kelime olmalı`);
    continue;
  }
  if (mode === "prefix" && word.length < MIN_PREFIX) {
    problems.push(`${index + 1}. satır: kök en az ${MIN_PREFIX} harf olmalı (kısa kökler masum kelimeleri de yakalar)`);
    continue;
  }
  added[mode].add(hash(word));
}
if (problems.length > 0) fail(`Dosyada hata var, hiçbir şey yazılmadı:\n  ${problems.join("\n  ")}`);

const merged = {};
for (const key of ["exact", "prefix", "allow"]) {
  const base = values.replace ? [] : CONTENT_FILTER_DATA[key];
  merged[key] = [...new Set([...base, ...added[key]])].sort();
}

const list = (items) => {
  const inline = `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;
  // Biome biçimiyle aynı: satıra sığan liste tek satırda, sığmayan her öğe ayrı satırda.
  if (inline.length <= 100) return inline;
  return `[\n${items.map((item) => `    ${JSON.stringify(item)},`).join("\n")}\n  ]`;
};

const source = `// scripts/blocklist.mjs ile üretilir, elle düzenlenmez.
// Uygunsuz ifade listesinin özetleridir (cyrb53); kelimelerin kendisi bu depoda yoktur.
// İlk sürüm alifatihkoybasi.com deposundaki listeden alınmıştır (aynı algoritma, aynı özetler).
import type { ContentFilterData } from "./content-filter.ts";

export const CONTENT_FILTER_DATA: ContentFilterData = {
  exact: ${list(merged.exact)},
  prefix: ${list(merged.prefix)},
  allow: ${list(merged.allow)},
};
`;
await writeFile(OUTPUT, source, "utf8");

const before = CONTENT_FILTER_DATA;
console.log(`✔ ${relative(root, OUTPUT)} güncellendi${values.replace ? " (liste baştan yazıldı)" : ""}:`);
for (const key of ["exact", "prefix", "allow"]) {
  const label = { exact: "tam kelime", prefix: "kök", allow: "izinli" }[key];
  console.log(`  ${label}: ${before[key].length} → ${merged[key].length}`);
}
console.log('  Değişikliği denemek için: "npm test"');
