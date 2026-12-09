// İstemci tarafı derlemesi. "wrangler dev" ve "wrangler deploy" bu betiği kendiliğinden çalıştırır.
//   1. src/client/*.ts  -> public/assets/js/<ad>-<özet>.js   (esbuild, küçültülmüş)
//   2. src/styles/*.css -> public/assets/css/<ad>-<özet>.css (yazı tipleri public/assets/fonts altına)
//   3. src/assets/icons.svg -> public/assets/img/icons-<özet>.svg
//   4. src/generated/assets.ts: dosya adlarının listesi (sunucu sayfalara doğru adresleri yazar)
//   5. src/generated/guide.ts: docs/KULLANIM-KILAVUZU.md (yönetim panelinde gösterilir)
//   6. public/_headers: statik dosyaların önbellek ve güvenlik başlıkları
//   7. src/generated/themes.css: renk temalarının CSS değişkenleri (src/shared/themes.ts'ten; site.css
//      içe aktarır) ve her tema için sekme simgesi -> public/assets/img/favicon-<tema>-<özet>.svg
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { THEMES, themedFavicon, themesCss } from "../src/shared/themes.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const outdir = "public/assets";

// "wrangler dev" bütün src klasörünü izler ve bu betiği her değişiklikte yeniden çalıştırır. Üretilen
// dosyalar da src altında olduğundan, yalnız içerik gerçekten değişince yazılırlar; yoksa her yazma
// yeni bir derlemeyi tetikler ve sonsuz döngü oluşurdu.
async function writeIfChanged(path, content) {
  const previous = await readFile(path, "utf8").catch(() => null);
  if (previous !== content) await writeFile(path, content);
}
await Promise.all(["js", "css", "fonts", "img"].map((dir) => rm(`${outdir}/${dir}`, { recursive: true, force: true })));
await mkdir("src/generated", { recursive: true });
await mkdir(`${outdir}/img`, { recursive: true });

// Tema değişkenleri CSS derlemesinden önce yazılmalı: site.css bu dosyayı içe aktarır.
await writeIfChanged("src/generated/themes.css", themesCss());

const common = { bundle: true, minify: true, metafile: true, logLevel: "warning", legalComments: "none" };

const js = await esbuild.build({
  ...common,
  entryPoints: { site: "src/client/site.ts", admin: "src/client/admin.ts", chat: "src/client/chat.ts" },
  outdir: `${outdir}/js`,
  entryNames: "[name]-[hash]",
  format: "esm",
  target: ["es2022", "chrome109", "safari15.4", "firefox115"],
  sourcemap: "linked",
});

const css = await esbuild.build({
  ...common,
  entryPoints: { site: "src/styles/site.css", admin: "src/styles/admin.css" },
  outdir,
  entryNames: "css/[name]-[hash]",
  assetNames: "fonts/[name]-[hash]",
  loader: { ".woff2": "file" },
  target: ["chrome109", "safari15.4", "firefox115"],
});

function outputFor(result, entry) {
  for (const [file, meta] of Object.entries(result.metafile.outputs)) {
    if (meta.entryPoint === entry && !file.endsWith(".map"))
      return `/${relative("public", file).split("\\").join("/")}`;
  }
  throw new Error(`Derleme çıktısı bulunamadı: ${entry}`);
}

const hash = (content) => createHash("sha256").update(content).digest("hex").slice(0, 10);

const icons = await readFile("src/assets/icons.svg");
const iconsName = `icons-${hash(icons)}.svg`;
await writeFile(`${outdir}/img/${iconsName}`, icons);

// Üst bölümdeki imza logosu: tek çizimlik bir SVG sembolü, rengini sayfadan alır.
const signature = await readFile("src/assets/imza.svg");
const signatureName = `imza-${hash(signature)}.svg`;
await writeFile(`${outdir}/img/${signatureName}`, signature);

const faviconSvg = await readFile("public/favicon.svg", "utf8");
const favicons = {};
for (const theme of THEMES) {
  const svg = themedFavicon(faviconSvg, theme.colors);
  const name = `favicon-${theme.id}-${hash(svg)}.svg`;
  await writeFile(`${outdir}/img/${name}`, svg);
  favicons[theme.id] = `/assets/img/${name}`;
}

const manifest = {
  siteJs: outputFor(js, "src/client/site.ts"),
  adminJs: outputFor(js, "src/client/admin.ts"),
  chatJs: outputFor(js, "src/client/chat.ts"),
  siteCss: outputFor(css, "src/styles/site.css"),
  adminCss: outputFor(css, "src/styles/admin.css"),
  icons: `/assets/img/${iconsName}`,
  signature: `/assets/img/${signatureName}`,
  favicons,
};
// Derlemenin kimliği: dosya adlarından biri değişince değişir. Sayfa önbelleğinin anahtarındadır
// (src/lib/page-cache.ts): yeni yayından sonra, artık olmayan dosyaları çağıran eski sayfalar sunulmaz.
manifest.build = hash(JSON.stringify(manifest));

await writeIfChanged(
  "src/generated/assets.ts",
  `// scripts/build.mjs tarafından üretilir, elle düzenlenmez.\nexport const ASSETS = ${JSON.stringify(manifest, null, 2)} as const;\n`,
);

const guide = await readFile("docs/KULLANIM-KILAVUZU.md", "utf8");
await writeIfChanged(
  "src/generated/guide.ts",
  `// scripts/build.mjs tarafından docs/KULLANIM-KILAVUZU.md dosyasından üretilir, elle düzenlenmez.\nexport const GUIDE_MD = ${JSON.stringify(guide)};\n`,
);

await writeIfChanged(
  "public/_headers",
  [
    "# scripts/build.mjs tarafından üretilir. Statik dosyaların (Worker çalışmadan sunulan) başlıkları.",
    "/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "  X-Content-Type-Options: nosniff",
    "  Cross-Origin-Resource-Policy: same-origin",
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "",
  ].join("\n"),
);

console.log(
  `build: ${Object.values(manifest)
    .filter((value) => typeof value === "string" && value.startsWith("/"))
    .join(", ")}, ${THEMES.length} tema, derleme ${manifest.build}`,
);
