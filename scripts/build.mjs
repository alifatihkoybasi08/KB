// İstemci tarafı derlemesi. "wrangler dev" ve "wrangler deploy" bu betiği kendiliğinden çalıştırır.
//   1. src/client/*.ts  -> public/assets/js/<ad>-<özet>.js   (esbuild, küçültülmüş)
//   2. src/styles/*.css -> public/assets/css/<ad>-<özet>.css (yazı tipleri public/assets/fonts altına)
//   3. src/assets/icons.svg -> public/assets/img/icons-<özet>.svg; imza logosu (imza.svg) ve logonun solundaki
//      animasyon (maskot.webp, ilk karesiyle) da aynı yere
//   4. src/generated/assets.ts: dosya adlarının listesi (sunucu sayfalara doğru adresleri yazar)
//   5. src/generated/guide.ts: docs/KULLANIM-KILAVUZU.md (yönetim panelinde gösterilir)
//   6. public/_headers: statik dosyaların önbellek ve güvenlik başlıkları
//   7. src/generated/themes.css: renk temalarının CSS değişkenleri (src/shared/themes.ts'ten; site.css
//      içe aktarır). site-colors.css: aynı değişkenler, paneldeki takvim için (admin.css içe aktarır)
//   8. Her tema için sekme simgesi -> public/assets/img/favicon-<tema>-<özet>.svg, simgenin PNG kopyaları
//      (sharp ile) ve alt bilgideki kalem ucu işareti
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import sharp from "sharp";
import { prepareAnimation } from "../src/lib/animation.ts";
import {
  faviconMarkSymbol,
  scopedThemesCss,
  squareFavicon,
  THEMES,
  themedFavicon,
  themesCss,
} from "../src/shared/themes.ts";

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

// Tema değişkenleri CSS derlemesinden önce yazılmalı: site.css ve admin.css bu dosyaları içe aktarır.
await writeIfChanged("src/generated/themes.css", themesCss());
await writeIfChanged("src/generated/site-colors.css", scopedThemesCss());

const common = { bundle: true, minify: true, metafile: true, logLevel: "warning", legalComments: "none" };

const jsOptions = {
  ...common,
  outdir: `${outdir}/js`,
  entryNames: "[name]-[hash]",
  format: "esm",
  target: ["es2022", "chrome109", "safari15.4", "firefox115"],
  sourcemap: "linked",
};

const js = await esbuild.build({
  ...jsOptions,
  entryPoints: {
    site: "src/client/site.ts",
    admin: "src/client/admin.ts",
    chat: "src/client/chat.ts",
    quiz: "src/client/quiz.ts",
    notebook: "src/client/notebook.ts",
  },
});

// Soru ekranındaki video yükleyici: çevirici (Mediabunny) büyük, yalnız o sayfada yüklenir. Mediabunny MPL-2.0
// lisanslıdır; dosyanın başındaki not lisansı ve kaynak kodunun nereden alınacağını söyler (MPL-2.0, madde 3.2).
const mediabunny = JSON.parse(await readFile("node_modules/mediabunny/package.json", "utf8"));
const videoJs = await esbuild.build({
  ...jsOptions,
  entryPoints: { video: "src/client/video-upload.ts" },
  banner: {
    js: `/*! Mediabunny ${mediabunny.version} (MPL-2.0, https://mozilla.org/MPL/2.0/). Kaynak kodu: https://github.com/Vanilagy/mediabunny ve https://www.npmjs.com/package/mediabunny/v/${mediabunny.version} */`,
  },
});

// Paneldeki ders notu düzenleyicisi: ProseMirror büyük, yalnız not formunda yüklenir. ProseMirror ve yardımcı
// paketleri (orderedmap, rope-sequence, w3c-keyname) MIT lisanslıdır; lisans, telif ve izin notunun bütün kopyalarda
// bulunmasını ister: metin dosyanın başına konur, telif satırındaki e-posta adresi çıkarılır.
const prosemirrorLicense = (await readFile("node_modules/prosemirror-model/LICENSE", "utf8"))
  .replace(/\s*<[^>]*@[^>]*>/g, "")
  .trim();
const noteEditorJs = await esbuild.build({
  ...jsOptions,
  entryPoints: { "note-editor": "src/client/note-editor.ts" },
  banner: {
    js: `/*! ProseMirror (https://prosemirror.net), orderedmap, rope-sequence ve w3c-keyname. MIT lisansı:\n${prosemirrorLicense} */`,
  },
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

/** Stil dosyasının çağırdığı yazı tipinin yayınlanan adresi (sayfa başında önceden istenir). */
function fontFile(name) {
  for (const [file, meta] of Object.entries(css.metafile.outputs)) {
    if (file.endsWith(".woff2") && Object.keys(meta.inputs).some((input) => input.endsWith(`/${name}.woff2`)))
      return `/${relative("public", file).split("\\").join("/")}`;
  }
  throw new Error(`Yazı tipi derlemede yok: ${name}`);
}

const hash = (content) => createHash("sha256").update(content).digest("hex").slice(0, 10);

const icons = await readFile("src/assets/icons.svg");
const iconsName = `icons-${hash(icons)}.svg`;
await writeFile(`${outdir}/img/${iconsName}`, icons);

// Üst bölümdeki imza logosu: tek çizimlik bir SVG sembolü, rengini sayfadan alır.
const signature = await readFile("src/assets/imza.svg");
const signatureName = `imza-${hash(signature)}.svg`;
await writeFile(`${outdir}/img/${signatureName}`, signature);

// Logonun solundaki animasyon (panelden değiştirilebilir: Ayarlar → Görünüm). Tur sayısı ve "hareketi azalt" için ilk
// kare, panelden yüklenen dosyalardaki kuralla hazırlanır (src/lib/animation.ts).
const mascot = prepareAnimation(new Uint8Array(await readFile("src/assets/maskot.webp")));

// Sitenin simgesi (public/favicon.svg) her tema için: sekme simgesi (SVG), eski tarayıcılar için 32 piksellik
// PNG, iPhone ana ekranı (180, kare zemin), Android ana ekranı (192 ve 512; maskelenen 512, kare zemin ve
// güvenli alanda küçültülmüş uç). Alt bilgideki işaret de aynı çizimden gelir.
const faviconSvg = await readFile("public/favicon.svg", "utf8");
const png = (svg, size) =>
  sharp(Buffer.from(svg.replace("<svg ", `<svg width="${size}" height="${size}" `)))
    .png({ compressionLevel: 9 })
    .toBuffer();
async function writeImage(prefix, content, ext) {
  const name = `${prefix}-${hash(content)}.${ext}`;
  await writeFile(`${outdir}/img/${name}`, content);
  return `/assets/img/${name}`;
}
const favicons = {};
const appIcons = {};
for (const theme of THEMES) {
  const svg = themedFavicon(faviconSvg, theme.colors);
  favicons[theme.id] = await writeImage(`favicon-${theme.id}`, svg, "svg");
  const [png32, apple, png192, png512, maskable] = await Promise.all([
    png(svg, 32),
    png(squareFavicon(svg), 180),
    png(svg, 192),
    png(svg, 512),
    png(squareFavicon(svg, 0.8), 512),
  ]);
  appIcons[theme.id] = {
    png32: await writeImage(`favicon-${theme.id}-32`, png32, "png"),
    apple: await writeImage(`apple-touch-icon-${theme.id}`, apple, "png"),
    png192: await writeImage(`icon-${theme.id}-192`, png192, "png"),
    png512: await writeImage(`icon-${theme.id}-512`, png512, "png"),
    maskable: await writeImage(`icon-${theme.id}-maskable`, maskable, "png"),
  };
}
const mark = await writeImage("kalem-ucu", faviconMarkSymbol(faviconSvg, "kalem-ucu"), "svg");
if (!mascot.still) throw new Error("src/assets/maskot.webp hareketli olmalı.");
const mascotAssets = {
  src: await writeImage("maskot", mascot.bytes, "webp"),
  still: await writeImage("maskot-ilk-kare", mascot.still, "webp"),
  playMs: mascot.playMs,
};

const manifest = {
  siteJs: outputFor(js, "src/client/site.ts"),
  adminJs: outputFor(js, "src/client/admin.ts"),
  chatJs: outputFor(js, "src/client/chat.ts"),
  quizJs: outputFor(js, "src/client/quiz.ts"),
  notebookJs: outputFor(js, "src/client/notebook.ts"),
  noteEditorJs: outputFor(noteEditorJs, "src/client/note-editor.ts"),
  videoJs: outputFor(videoJs, "src/client/video-upload.ts"),
  siteCss: outputFor(css, "src/styles/site.css"),
  adminCss: outputFor(css, "src/styles/admin.css"),
  fonts: {
    body: ["hanken-grotesk-latin-wght-normal", "hanken-grotesk-latin-ext-wght-normal"].map(fontFile),
    display: ["fraunces-latin-wght-normal", "fraunces-latin-ext-wght-normal"].map(fontFile),
  },
  icons: `/assets/img/${iconsName}`,
  signature: `/assets/img/${signatureName}`,
  mascot: mascotAssets,
  mark,
  favicons,
  appIcons,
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
