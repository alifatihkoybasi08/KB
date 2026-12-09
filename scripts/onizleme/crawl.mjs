// Kadir Başar sitesinin statik önizleme kopyasını üretir (GitHub Pages gibi yalnız dosya sunan bir yer için).
//
// Genelde doğrudan değil, scripts/onizleme/generate.mjs üzerinden çalışır: temiz demo verisini ve yerel sunucuyu
// o kurar (ayrıntı: scripts/onizleme/README.md).
//
// Doğrudan kullanım: node scripts/onizleme/crawl.mjs <çıktı klasörü> <önek>
//   * Önce "node scripts/build.mjs" çalışmış olmalı (src/generated/ buradan okunur).
//   * Yerel sunucu http://127.0.0.1:8787 adresinde temiz demo verisiyle açık olmalı: panelin deneme hesabında
//     (hoca@demo.test) iki adımlı doğrulama henüz kurulmamış olmalı, kurulumu bu betik yapar.
//   * Çıktı: <çıktı klasörü>/<önek>/... ; bütün iç bağlantılar /<önek>/... biçimine çevrilir. Klasör her
//     çalıştırmada silinip yeniden yazılır.
//   * Taranamayan ya da bağlantısı çözülemeyen adres kalırsa çıkış kodu 1 olur.
//
// Yapılanlar:
//   * herkese açık sayfalar ve yönetim paneli (deneme hesabıyla giriş yapılıp) taranır;
//   * süzgeç bağlantıları (?sinav=ales gibi) ayrı klasörlere yazılır (statik sunucu sorgu dizgesini okumaz);
//   * her sayfaya noindex, önizleme şeridi ve form durdurucu eklenir;
//   * renk teması: şeritteki seçiciyle (ya da panelde Görünüm kaydedilince) bu tarayıcıda değişir; tema
//     adresleri (?tema=...) taranmaz, temayı sayfa çizilmeden önce _onizleme/tema.js uygular;
//   * canlı yayın sayacının sunucudan okuduğu saat yanıtı tarayıcıda üretilir (_onizleme/onizleme.js); yayın
//     saati geçtiyse yayın bir sonraki haftaya alınır ki geri sayım penceresi görünsün;
//   * canlı sohbet ve canlı soru sunucuyla canlı bağlantı (WebSocket) ister, burada çalışmaz: yayın sayfasında
//     sohbetin başlığı ve kuralları kalır, mesaj penceresi (soru kartı onun içindedir) ve formların yerine bunu
//     anlatan bir not gelir, sohbet betiği yüklenmez; paneldeki Canlı sohbet ekranı bağlantı açmaz, durum
//     satırında aynı bilgi görünür;
//   * giriş, doğrulama, çıkış ve API adresleri taranmaz.
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { chromium } from "@playwright/test";
import { ASSETS } from "../../src/generated/assets.ts";
import { base32Decode, currentStep, totpCode } from "../../src/lib/totp.ts";
import { THEMES } from "../../src/shared/themes.ts";

const [outRoot, prefix] = process.argv.slice(2);
if (!outRoot || !/^[a-z0-9-]+$/.test(prefix ?? "")) {
  throw new Error("Kullanım: node scripts/onizleme/crawl.mjs <çıktı klasörü> <önek>");
}

const BASE = "http://127.0.0.1:8787";
const DEV_ORIGINS = new Set(["http://127.0.0.1:8787", "http://localhost:8787"]);
const PUBLIC_ORIGIN = "https://alifatihkoybasi.com";
const ROOT = `/${prefix}`;
const OUT = join(outRoot, prefix);
const ADMIN_EMAIL = "hoca@demo.test";

// Çıktı klasörü her çalıştırmada silinip yeniden yazılır. Yanlış bir klasör verilirse veri kaybolmasın diye yalnız
// boş bir klasör ya da bu betiğin daha önce ürettiği bir kopya (içinde _onizleme/onizleme.js olan) silinir.
{
  const entries = await readdir(OUT).catch(() => []);
  const previous = await stat(join(OUT, "_onizleme", "onizleme.js")).catch(() => null);
  if (entries.length > 0 && !previous) {
    throw new Error(`${OUT} boş değil ve önceki bir önizleme kopyasına benzemiyor; silinmedi.`);
  }
}
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

const SEEDS = [
  "/",
  "/hakkimda",
  "/yayinlar",
  "/videolar",
  "/sorular",
  "/canli-yayin",
  "/soru-sor",
  "/sorularim",
  "/soru-takip",
  "/iletisim",
  "/kvkk",
  // Simgenin PNG kopyaları ve ana ekran bilgisi sayfalardaki bağlantılardan bulunur.
  "/favicon.svg",
  "/yonetim",
  "/yonetim/kilavuz",
  // Her temanın site simgesi (sayfalar yalnız kayıtlı temanınkini gösterir).
  ...Object.values(ASSETS.favicons),
];
// Taranmayan adresler: giriş/doğrulama/çıkış ekranları, API (canlı sorunun doğrulama ucu dahil), kaynak
// haritaları; canlı sohbetin betiği, yönetim ekranının bağlantı adresi (sohbet önizlemede çalışmaz; aşağıda,
// stubChat) ve Canlı sohbet ekranındaki soru kartının işlem adreslerinin kökü (data-mod-question-base; sayfa
// değildir, yalnız formlar bu köke eklenen adreslere gönderilir).
const NO_CRAWL = [
  /^\/yonetim\/(giris|dogrulama|cikis)(\/|$)/,
  /^\/api\//,
  /\.map$/,
  /^\/assets\/js\/chat-[A-Z0-9]+\.js$/,
  /^\/yonetim\/canli-sohbet\/\d+\/baglan$/,
  /^\/yonetim\/icerik\/canli-yayinlar\/\d+\/sorular$/,
];
// Açılınca durum değiştiren sayfalar (mesaj "okundu" olur): en sona bırakılır ki diğer sayfalardaki sayılar
// tutarlı kalsın.
const DEFERRED = [/^\/yonetim\/mesajlar\/\d+$/];

const EXTENSIONS = {
  "image/webp": ".webp",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
  "font/woff2": ".woff2",
  "text/css": ".css",
  "text/javascript": ".js",
  "application/javascript": ".js",
};

const sha = (value) => createHash("sha256").update(value).digest("hex");

// ---------------------------------------------------------------------------------------------------
// Sunucunun açılmasını bekle (en çok 3 dakika)

{
  const deadline = Date.now() + 180_000;
  for (;;) {
    try {
      const response = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) break;
    } catch {}
    if (Date.now() > deadline) throw new Error("Yerel sunucu açılmadı.");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

// ---------------------------------------------------------------------------------------------------
// Giriş (yönetim paneli için deneme hesabı + iki adımlı doğrulama kurulumu)

const browser = await chromium.launch();
const context = await browser.newContext({ locale: "tr-TR", timezoneId: "Europe/Istanbul", userAgent: USER_AGENT });
{
  const page = await context.newPage();
  await page.goto(`${BASE}/yonetim/giris`);
  await page.selectOption("#giris-eposta", ADMIN_EMAIL);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/yonetim\/dogrulama/);
  const enroll = page.locator("code.secret");
  if (!(await enroll.count())) throw new Error("Deneme hesabında doğrulama zaten kurulu; temiz veriyle başlayın.");
  const secret = (await enroll.textContent()).replace(/\s+/g, "");
  await page.fill("#kurulum-kodu", await totpCode(base32Decode(secret), currentStep()));
  await page.click("button[type=submit]");
  await page.waitForSelector("ul.recovery li");
  await page.click("text=Kaydettim, devam et");
  await page.waitForURL((url) => url.pathname === "/yonetim");
  await page.close();
}
const api = context.request;

// ---------------------------------------------------------------------------------------------------
// Tarama

/** key -> { key, url, status, type, kind, body, redirect, file, link } */
const records = new Map();
const queue = [];
const later = [];
const queued = new Set();

function keyOf(url) {
  // İmzalı özel görsel bağlantıları her sayfada farklı imza taşır; aynı görsel bir kez indirilir.
  if (/^\/gorsel\/\d+$/.test(url.pathname)) return url.pathname;
  return url.pathname + url.search;
}

function decodeEntities(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeAttribute(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/** İç adresse URL nesnesi, değilse null. */
function internalUrl(raw, base) {
  const value = raw.trim();
  if (!value || value.startsWith("#") || /^(mailto|tel|javascript|data|blob):/i.test(value)) return null;
  let url;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (!DEV_ORIGINS.has(url.origin)) return null;
  return url;
}

function enqueue(url) {
  // Tema önizleme adresleri (?tema=...) ayrı sayfa olarak taranmaz: temayı tarayıcıdaki betik uygular.
  if (url.searchParams.has("tema")) return;
  const key = keyOf(url);
  if (queued.has(key) || NO_CRAWL.some((re) => re.test(url.pathname))) return;
  queued.add(key);
  const target = new URL(url.pathname + url.search, BASE);
  (DEFERRED.some((re) => re.test(url.pathname)) ? later : queue).push({ key, url: target });
}

// HTML içindeki adres taşıyan öznitelikler. srcset virgülle ayrılmış liste taşır.
const ATTRIBUTE_RE = /(\s)(href|src|action|poster|content|srcset|data-[a-z0-9-]+)="([^"]*)"/g;
const ABSOLUTE_RE = /https?:\/\/(?:localhost|127\.0\.0\.1):8787(?:\/[^"'\s<>\\)]*)?/g;
const CSS_URL_RE = /url\(\s*(?:&quot;|["'])?([^"'()&\s]+)(?:&quot;|["'])?\s*\)/g;

function isUrlAttribute(name, value) {
  if (name === "href" || name === "src" || name === "action" || name === "poster" || name === "srcset") return true;
  // content ve data-* yalnız adres gibi görünüyorsa (meta og:url, og:image...).
  return /^(\/(?!\/)|https?:\/\/(localhost|127\.0\.0\.1):8787)/.test(value);
}

function srcsetUrls(value) {
  return value
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean);
}

function discoverHtml(html, pageUrl) {
  for (const match of html.matchAll(ATTRIBUTE_RE)) {
    const [, , name, rawValue] = match;
    const value = decodeEntities(rawValue);
    if (!isUrlAttribute(name, value) || name === "action") continue; // form hedefleri taranmaz
    const candidates = name === "srcset" ? srcsetUrls(value) : [value];
    for (const candidate of candidates) {
      const url = internalUrl(candidate, pageUrl);
      if (url) enqueue(url);
    }
  }
  for (const match of html.matchAll(CSS_URL_RE)) {
    const url = internalUrl(decodeEntities(match[1]), pageUrl);
    if (url) enqueue(url);
  }
}

function discoverCss(css, cssUrl) {
  for (const match of css.matchAll(CSS_URL_RE)) {
    const url = internalUrl(match[1], cssUrl);
    if (url) enqueue(url);
  }
}

async function fetchOne({ key, url }) {
  const response = await api.get(url.href, { maxRedirects: 0, failOnStatusCode: false, timeout: 30_000 });
  const status = response.status();
  const headers = response.headers();
  if (status >= 300 && status < 400 && headers.location) {
    const target = new URL(headers.location, url);
    records.set(key, { key, url, status, redirect: keyOf(target) });
    if (DEV_ORIGINS.has(target.origin)) enqueue(target);
    return;
  }
  const type = (headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  const body = await response.body();
  const kind =
    type === "text/html" ? "html" : type === "text/css" ? "css" : type.endsWith("javascript") ? "js" : "binary";
  records.set(key, { key, url, status, type, kind, body });
  if (status !== 200) return;
  if (kind === "html") discoverHtml(body.toString("utf8"), url);
  if (kind === "css") discoverCss(body.toString("utf8"), url);
}

async function drain(list) {
  while (list.length > 0) {
    const batch = list.splice(0, 6);
    await Promise.all(batch.map(fetchOne));
  }
}

for (const seed of SEEDS) enqueue(new URL(seed, BASE));
await drain(queue);
// Ertelenen sayfalar sırayla (her biri sonrakilerin kenar menü sayısını değiştirir).
for (const item of later.splice(0)) {
  await fetchOne(item);
  await drain(queue);
}
await browser.close();

// ---------------------------------------------------------------------------------------------------
// Dosya adları

function encodeSegments(path) {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function querySlug(search) {
  const query = search.slice(1);
  if (/^[a-z0-9=&-]{1,80}$/.test(query)) return query.replace(/&/g, "__").replace(/=/g, "-");
  return `h-${sha(search).slice(0, 12)}`;
}

for (const record of records.values()) {
  if (record.status !== 200) continue;
  const decoded = decodeURIComponent(record.url.pathname);
  if (decoded.split("/").includes("..")) throw new Error(`Geçersiz yol: ${decoded}`);
  if (record.kind === "html") {
    let dir = decoded.replace(/^\/+|\/+$/g, "");
    if (record.url.search) dir = `${dir ? `${dir}/` : ""}_q/${querySlug(record.url.search)}`;
    record.file = dir ? `${dir}/index.html` : "index.html";
    record.link = `${ROOT}/${dir ? `${encodeSegments(dir)}/` : ""}`;
  } else {
    let path = decoded.replace(/^\/+/, "");
    const signedImage = /^gorsel\/\d+$/.test(path);
    if (!extname(path) || signedImage) path += EXTENSIONS[record.type] ?? ".bin";
    if (record.url.search && !signedImage) {
      const extension = extname(path);
      path = `${path.slice(0, path.length - extension.length)}-${sha(record.url.search).slice(0, 10)}${extension}`;
    }
    record.file = path;
    record.link = `${ROOT}/${encodeSegments(path)}`;
  }
}

// Aynı dosyaya iki farklı adres düşmesin.
const files = new Map();
for (const record of records.values()) {
  if (!record.file) continue;
  const other = files.get(record.file);
  if (other) throw new Error(`Dosya çakışması: ${record.file} (${other} / ${record.key})`);
  files.set(record.file, record.key);
}

// ---------------------------------------------------------------------------------------------------
// Bağlantıların yeniden yazılması

const unresolved = new Map();

function mapUrl(url, absolute) {
  const theme = url.searchParams.get("tema");
  if (theme !== null) {
    if (!THEMES.some((t) => t.id === theme)) throw new Error(`Bilinmeyen tema bağlantısı: ${url.href}`);
    const plain = new URL(url.href);
    plain.searchParams.delete("tema");
    plain.hash = "";
    const mapped = mapUrl(plain, absolute);
    return `${mapped}${mapped.includes("?") ? "&" : "?"}tema=${theme}${url.hash}`;
  }
  let key = keyOf(url);
  for (let hop = 0; hop < 6 && records.get(key)?.redirect; hop++) key = records.get(key).redirect;
  const record = records.get(key);
  let link;
  if (record?.link) {
    link = record.link;
  } else {
    link = `${ROOT}${url.pathname}${url.search}`;
    unresolved.set(url.pathname + url.search, (unresolved.get(url.pathname + url.search) ?? 0) + 1);
  }
  return `${absolute ? PUBLIC_ORIGIN : ""}${link}${url.hash}`;
}

function rewriteValue(value, base, { trackUnresolved = true } = {}) {
  const url = internalUrl(value, base);
  if (!url) return value;
  const absolute = /^https?:/i.test(value.trim());
  if (!trackUnresolved) {
    return `${absolute ? PUBLIC_ORIGIN : ""}${ROOT}${url.pathname}${url.search}${url.hash}`;
  }
  return mapUrl(url, absolute);
}

function rewriteHtml(html, pageUrl) {
  let output = html.replace(ATTRIBUTE_RE, (whole, space, name, rawValue) => {
    const value = decodeEntities(rawValue);
    if (!isUrlAttribute(name, value)) return whole;
    let next;
    if (name === "srcset") {
      next = value
        .split(",")
        .map((part) => {
          const [first, ...rest] = part.trim().split(/\s+/);
          return [rewriteValue(first, pageUrl), ...rest].join(" ");
        })
        .join(", ");
    } else {
      // Form hedefleri (POST adresleri) taranmadığı için yalnız önek alır.
      next = rewriteValue(value, pageUrl, { trackUnresolved: name !== "action" });
    }
    return `${space}${name}="${escapeAttribute(next)}"`;
  });
  output = output.replace(CSS_URL_RE, (whole, raw) => {
    const value = decodeEntities(raw);
    const next = rewriteValue(value, pageUrl);
    return next === value ? whole : whole.replace(raw, escapeAttribute(next));
  });
  // JSON-LD, e-posta önizlemeleri gibi metin içindeki tam adresler (metinde & işareti &amp; olarak durur).
  output = output.replace(ABSOLUTE_RE, (value) => {
    const next = rewriteValue(decodeEntities(value), pageUrl);
    return value.includes("&amp;") ? next.replace(/&/g, "&amp;") : next;
  });
  return output;
}

// Canlı sohbet ve canlı soru sunucuyla canlı bağlantı (WebSocket) ister; statik kopyada çalışmaz. Sayfa, bağlantı
// adresleri önek almadan (rewriteHtml'den önce) düzenlenir.
const CHAT_NOTE =
  "Sohbet ve canlı soru bu önizleme kopyasında çalışmaz, çünkü sunucuyla canlı bağlantı gerektirir. Gerçek " +
  "sitede izleyiciler takma adla katılıp yazar ve mesajlar herkese anında görünür; Kadir Hoca'nın yayında sorduğu " +
  "sorular sohbet penceresinde açılır, izleyiciler cevaplar ve sonucu görür. Kadir Hoca sohbeti ve soruları " +
  "yönetim panelindeki Canlı sohbet ekranından yönetir.";
const MOD_NOTE =
  "Önizleme kopyası: canlı akış burada çalışmaz. Gerçek panelde mesajlar, onay kuyruğu, bağlı izleyici sayısı ve " +
  "canlı sorunun sonucu sayfa yenilenmeden gelir.";

function stubChat(html) {
  let output = html;
  if (output.includes("data-chat-stream=")) {
    // Yayın sayfası: başlık ve kurallar kalır; mesaj penceresi (içindeki soru kartıyla), formlar ve betik
    // kapalıyken görünen not gider.
    const start = output.indexOf('<div class="chat__window">');
    const end = start === -1 ? -1 : output.indexOf("</noscript>", start);
    if (end === -1) throw new Error("Sohbet bölümü beklenen biçimde değil");
    output =
      output.slice(0, start) +
      `<p class="chat__note onizleme-sohbet" data-onizleme-sohbet>${CHAT_NOTE}</p>` +
      output.slice(end + "</noscript>".length);
    output = output.replace(/ data-chat-stream="\d+"/, "");
    const before = output;
    output = output.replace(/<script type="module" src="\/assets\/js\/chat-[A-Z0-9]+\.js"><\/script>/, "");
    if (output === before) throw new Error("Sohbet betiği bulunamadı");
  }
  if (output.includes("data-mod-socket=")) {
    // Paneldeki Canlı sohbet ekranı: bağlantı açılmaz, durum satırında açıklama görünür.
    output = output.replace(/ data-mod-socket="[^"]*"/, "");
    const before = output;
    output = output.replace(/(<p class="mod__status" data-mod-status[^>]*>)[^<]*(<\/p>)/, `$1${MOD_NOTE}$2`);
    if (output === before) throw new Error("Canlı sohbet ekranının durum satırı bulunamadı");
  }
  return output;
}

const ROBOTS = '<meta name="robots" content="noindex, nofollow"/>';
const PREVIEW_STYLE = `<link rel="stylesheet" href="${ROOT}/_onizleme/onizleme.css"/>`;
// Önizleme betiği sitenin betiğinden önce çalışmalı: canlı yayın sayacı açılır açılmaz saat yanıtını ister ve
// o isteği önizleme betiği karşılar. Ertelenen betikler ve modüller belgedeki sırayla çalışır.
const PREVIEW_SCRIPT = `<script src="${ROOT}/_onizleme/onizleme.js" defer></script>`;
// Herkese açık sayfalarda tema, sayfa çizilmeden önce uygulanır (engelleyen küçük betik).
const THEME_SCRIPT = `<script src="${ROOT}/_onizleme/tema.js"></script>`;
const THEME_OPTIONS = THEMES.map((t) => `<option value="${t.id}">${escapeAttribute(t.name)}</option>`).join("");
const PUBLIC_BANNER =
  '<div class="onizleme-serit" role="note">' +
  '<p class="onizleme-serit__metin"><strong>Önizleme kopyası.</strong> Formlar burada gönderilmez. ' +
  `<a href="${ROOT}/yonetim/">Yönetim paneline göz atın&nbsp;→</a></p>` +
  `<label class="onizleme-serit__tema">Renk teması <select data-onizleme-tema>${THEME_OPTIONS}</select></label>` +
  "</div>";
const ADMIN_BANNER =
  '<div class="dev-banner dev-banner--inline onizleme-panel" role="note">' +
  "Önizleme kopyası: düğmeler burada çalışmaz. Gerçek panele Google hesabı ve doğrulama koduyla girilir." +
  "</div>";

function decorateHtml(html, isAdmin) {
  let output = html.replace(/<meta name="robots"[^>]*>/g, "");
  if (!output.includes("</head>")) throw new Error("</head> bulunamadı");
  output = output.replace("</head>", `${ROBOTS}${isAdmin ? "" : THEME_SCRIPT}${PREVIEW_STYLE}</head>`);
  const module = output.search(/<script type="module"/);
  if (module !== -1 && module < output.indexOf("</head>")) {
    output = `${output.slice(0, module)}${PREVIEW_SCRIPT}${output.slice(module)}`;
  } else {
    output = output.replace("</head>", `${PREVIEW_SCRIPT}</head>`);
  }
  if (isAdmin) {
    const before = output;
    output = output.replace(/<div class="dev-banner dev-banner--inline">[^<]*<\/div>/, ADMIN_BANNER);
    if (output === before) throw new Error("Panel şeridi bulunamadı");
  } else {
    const before = output;
    output = output.replace(/<body([^>]*)>/, (tag) => `${tag}${PUBLIC_BANNER}`);
    if (output === before) throw new Error("<body> bulunamadı");
  }
  return output;
}

function rewriteCss(css, cssUrl) {
  return css.replace(CSS_URL_RE, (whole, raw) => {
    const next = rewriteValue(raw, cssUrl);
    return next === raw ? whole : whole.replace(raw, next);
  });
}

const JS_REPLACEMENTS = [
  ['"/api/sorular/durum"', `"${ROOT}/api/sorular/durum"`],
  // Canlı yayının saat yanıtı: önizleme kopyasında bu isteği _onizleme/onizleme.js karşılar.
  ['"/api/canli-yayin/durum"', `"${ROOT}/api/canli-yayin/durum"`],
  ["`/soru-takip#", `\`${ROOT}/soru-takip/#`],
  // Tema önizlemesinde panel bağlantıları ayırt edilir (önizleme kopyasında bu kod çalışmaz; tutarlılık için).
  ['.startsWith("/yonetim")', `.startsWith("${ROOT}/yonetim")`],
];

function rewriteJs(js, name) {
  let output = js.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, "\n");
  if (name.includes("/site-")) {
    for (const [from, to] of JS_REPLACEMENTS) {
      if (!output.includes(from)) throw new Error(`Betikte beklenen adres bulunamadı: ${from}`);
      output = output.split(from).join(to);
    }
  }
  // Başka kök göreli adres kalmasın (beklenmeyen bir bağımlılık varsa görünsün).
  const leftovers = [...output.matchAll(/["'`]\/(?!\/)[a-z][a-z0-9/_-]*/g)]
    .map((m) => m[0])
    .filter((value) => !value.includes(ROOT));
  if (leftovers.length) console.warn(`! ${name}: kök göreli adres(ler): ${[...new Set(leftovers)].join(", ")}`);
  return output;
}

// ---------------------------------------------------------------------------------------------------
// Yazma

await rm(OUT, { recursive: true, force: true });
let bytes = 0;
const counts = { html: 0, css: 0, js: 0, binary: 0 };
for (const record of records.values()) {
  if (!record.file) continue;
  let body = record.body;
  if (record.kind === "html") {
    const isAdmin = record.url.pathname === "/yonetim" || record.url.pathname.startsWith("/yonetim/");
    body = decorateHtml(rewriteHtml(stubChat(body.toString("utf8")), record.url), isAdmin);
  } else if (record.kind === "css") {
    body = rewriteCss(body.toString("utf8"), record.url);
  } else if (record.kind === "js") {
    body = rewriteJs(body.toString("utf8"), record.url.pathname);
  }
  const target = join(OUT, record.file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, body);
  bytes += Buffer.byteLength(body);
  counts[record.kind]++;
}

// Önizleme şeridi, tema seçici ve form durdurucu.
const THEME_DATA = THEMES.map((t) => {
  const favicon = records.get(ASSETS.favicons[t.id])?.link;
  if (!favicon) throw new Error(`Tema simgesi indirilmedi: ${t.id}`);
  return { id: t.id, name: t.name, favicon };
});
const THEME_KEY = "kb-onizleme-tema";

await mkdir(join(OUT, "_onizleme"), { recursive: true });
await writeFile(
  join(OUT, "_onizleme", "onizleme.css"),
  `/* Önizleme kopyasına özel: şerit, tema seçici ve "bu bir önizleme" penceresi.
   Renkler sitenin tema değişkenlerinden gelir (panelde değişken yoksa yedek değerler). */
.onizleme-serit {
  position: relative;
  z-index: 60;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 22px;
  padding: 8px 16px;
  background: var(--highlight, #c5dd37);
  color: var(--ink, #003f72);
  font: 600 0.875rem/1.5 "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
  text-align: center;
}
.onizleme-serit__metin { margin: 0; }
.onizleme-serit strong { font-weight: 800; }
.onizleme-serit a { color: inherit; font-weight: 800; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }
.onizleme-serit__tema { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; font-weight: 800; }
.onizleme-serit select {
  margin: 0;
  padding: 2px 10px;
  border: 1.5px solid currentColor;
  border-radius: 999px;
  background-color: var(--bg, #ffffff);
  color: var(--ink, #003f72);
  font: inherit;
  font-size: max(16px, 1rem); /* iPhone'da 16 pikselden küçük seçici dokununca sayfayı büyütür */
  font-weight: 700;
  line-height: 1.4;
  cursor: pointer;
}
.onizleme-serit :focus-visible { outline: 3px solid var(--ink, #003f72); outline-offset: 2px; }
.onizleme-uyari {
  width: min(92vw, 440px);
  padding: 26px 26px 22px;
  border: 0;
  border-radius: 20px;
  background: #ffffff;
  color: var(--ink, #003f72);
  box-shadow: 0 24px 60px rgba(0, 30, 60, 0.28);
  font: 500 1rem/1.55 "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
}
.onizleme-uyari::backdrop { background: rgba(0, 30, 60, 0.45); }
.onizleme-uyari h2 { margin: 0 0 8px; font: 700 1.25rem/1.3 "Fraunces", Georgia, serif; }
.onizleme-uyari p { margin: 0 0 20px; }
.onizleme-uyari button {
  appearance: none;
  border: 0;
  border-radius: 999px;
  padding: 11px 24px;
  background: var(--ink, #003f72);
  color: #ffffff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.onizleme-uyari button:focus-visible { outline: 3px solid var(--highlight, #c5dd37); outline-offset: 3px; }
.chat .onizleme-sohbet { padding: 16px 20px; line-height: 1.5; }
`,
);
await writeFile(
  join(OUT, "_onizleme", "tema.js"),
  `// Önizleme kopyası: bu tarayıcıda seçilen renk temasını sayfa çizilmeden önce uygular.
// (Gerçek sitede temayı sunucu yazar; burada sayfalar dosya olduğu için seçim tarayıcıda saklanır.)
(() => {
  const KEY = ${JSON.stringify(THEME_KEY)};
  const IDS = ${JSON.stringify(THEME_DATA.map((t) => t.id))};
  const requested = new URLSearchParams(window.location.search).get("tema");
  let theme = IDS.includes(requested) ? requested : null;
  try {
    if (theme) window.localStorage.setItem(KEY, theme);
    else theme = window.localStorage.getItem(KEY);
  } catch {}
  if (IDS.includes(theme)) document.documentElement.setAttribute("data-theme", theme);
})();
`,
);
await writeFile(
  join(OUT, "_onizleme", "onizleme.js"),
  `// Önizleme kopyası: formlar gönderilmez, yerine ne olacağını anlatan bir pencere açılır.
// Renk teması şeritteki seçiciyle ya da panelde Ayarlar > Görünüm kaydedilince bu tarayıcıda değişir.
// Soru oyları ve canlı yayın sayacının saat yanıtı sunucu yerine bu tarayıcıda canlandırılır.
(() => {
  const ROOT = ${JSON.stringify(ROOT)};
  const THEMES = ${JSON.stringify(THEME_DATA)};
  const THEME_KEY = ${JSON.stringify(THEME_KEY)};
  const NOTES = [
    [/\\/soru-sor\\/?$/, "Soru bu kopyada gönderilmez. Gerçek sitede soru Kadir Hoca'ya iletilir ve öğrenciye bir takip bağlantısı verilir; soru cevaplanınca o bağlantıdan görülür."],
    [/\\/iletisim\\/?$/, "Mesaj bu kopyada gönderilmez. Gerçek sitede mesaj, yönetim panelindeki Mesajlar bölümüne düşer."],
    [/\\/sorular\\/?$/, "Arama bu kopyada çalışmaz. Gerçek sitede soru ve cevaplarda arama yapılır."],
    [/\\/sorular\\/\\d+\\/oy\\/?$/, "Oy bu kopyada kaydedilmez. Gerçek sitede oy sunucuya kaydedilir; herkes güncel sayıları ve beğenme oranını görür."],
    [/\\/soru-takip\\/?$/, "Takip bu kopyada çalışmaz. Gerçek sitede öğrenci, takip bağlantısıyla sorusunun durumunu ve cevabını görür."],
    [/\\/yonetim(\\/|$)/, "Bu bir önizleme: panel düğmeleri burada çalışmaz. Gerçek panelde bu işlem kaydedilir ve site hemen güncellenir."],
  ];
  const inPanel = window.location.pathname === ROOT + "/yonetim" || window.location.pathname.startsWith(ROOT + "/yonetim/");

  function storedTheme() {
    try {
      const value = window.localStorage.getItem(THEME_KEY);
      return THEMES.some((theme) => theme.id === value) ? value : null;
    } catch {
      return null;
    }
  }
  function storeTheme(id) {
    try {
      window.localStorage.setItem(THEME_KEY, id);
    } catch {}
  }
  function applyTheme(id) {
    const theme = THEMES.find((item) => item.id === id) ?? THEMES[0];
    const root = document.documentElement;
    root.setAttribute("data-theme", theme.id);
    const icon = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (icon) icon.setAttribute("href", theme.favicon);
    const color = document.querySelector('meta[name="theme-color"]');
    const background = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (color && background) color.setAttribute("content", background);
    const select = document.querySelector("select[data-onizleme-tema]");
    if (select) select.value = theme.id;
  }

  if (inPanel) {
    // Ayarlar > Görünüm: bu tarayıcıda kayıtlı tema işaretli görünür.
    const stored = storedTheme();
    const radio = stored ? document.getElementById("tema-" + stored) : null;
    if (radio) radio.checked = true;
  } else {
    applyTheme(document.documentElement.getAttribute("data-theme") ?? THEMES[0].id);
    const select = document.querySelector("select[data-onizleme-tema]");
    if (select) {
      select.addEventListener("change", () => {
        storeTheme(select.value);
        applyTheme(select.value);
      });
    }
  }

  let dialog = null;
  function show(message) {
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.className = "onizleme-uyari";
      dialog.setAttribute("aria-labelledby", "onizleme-uyari-baslik");
      const title = document.createElement("h2");
      title.id = "onizleme-uyari-baslik";
      title.textContent = "Önizleme kopyası";
      const text = document.createElement("p");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Tamam";
      button.addEventListener("click", () => dialog.close());
      dialog.append(title, text, button);
      document.body.append(dialog);
    }
    dialog.querySelector("p").textContent = message;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else window.alert(message);
  }
  // Soru oyları: sunucu olmadığı için oy bu tarayıcıda canlandırılır. Sitenin kendi betiği oyu fetch ile
  // gönderir; burada o istek yakalanır ve sunucunun vereceği yanıtın aynısı üretilir. Sayılar, sayfadaki
  // (önizlemenin hazırlandığı andaki) sayılara bu tarayıcıdaki oy eklenerek bulunur.
  const VOTE_KEY = "kb-onizleme-oylar";
  const VOTE_NOTE_KEY = "kb-onizleme-oy-notu";
  const VOTE_RE = /^\\/sorular\\/(\\d{1,12})\\/oy$/;
  function simulatedVotes() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(VOTE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  function pageCount(id, value) {
    const span = document.querySelector('form[data-votes="' + id + '"] button[name="oy"][value="' + value + '"] [data-vote-count]');
    return Number(((span && span.textContent) || "").replace(/\\D/g, "")) || 0;
  }
  function jsonResponse(body, status) {
    const type = status === 200 ? "application/json" : "application/problem+json";
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": type } }));
  }
  // Canlı yayın: sayaç saati ve yayının durumunu sunucudan okur (api/canli-yayin/durum). Burada sunucu olmadığı
  // için yanıt bu tarayıcıda, cihazın saatiyle üretilir; yayının saati ve durumu sayfadaki bilgiden alınır.
  // Önizleme hazırlandıktan sonra yayın saati geçtiyse (yayının üzerinden 12 saat geçince yayın bitmiş sayılır)
  // yayın her hafta aynı saatte yapılıyormuş gibi bir sonraki haftaya alınır; sayfadaki tarih de güncellenir.
  // Bu betik sitenin betiğinden önce çalışır; sayaç sayfadaki bilgiyi bu düzeltmeden sonra okur.
  const LIVE_API = "/api/canli-yayin/durum";
  const LIVE_WEEK = 7 * 24 * 60 * 60 * 1000;
  const LIVE_MAX = 12 * 60 * 60 * 1000;
  const liveDate = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const liveTime = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
  for (const element of document.querySelectorAll("[data-live][data-live-starts]")) {
    if (element.getAttribute("data-live-status") !== "planned") continue;
    const original = element.getAttribute("data-live-starts");
    let start = Date.parse(original);
    if (!Number.isFinite(start) || Date.now() < start + LIVE_MAX) continue;
    while (Date.now() >= start + LIVE_MAX) start += LIVE_WEEK;
    const iso = new Date(start).toISOString();
    const text = liveDate.format(start) + ", " + liveTime.format(start);
    element.setAttribute("data-live-starts", iso);
    for (const time of element.querySelectorAll("time[datetime]")) {
      if (time.getAttribute("datetime") !== original) continue;
      time.setAttribute("datetime", iso);
      time.textContent = text;
    }
    for (const when of element.querySelectorAll(".live-clock__when")) when.textContent = text;
  }
  function liveStatus(url) {
    const id = url.searchParams.get("yayin") || "";
    const element = /^[1-9][0-9]{0,11}$/.test(id) ? document.querySelector('[data-live="' + id + '"]') : null;
    const stream = element
      ? { id: Number(id), status: element.getAttribute("data-live-status"), startsAt: element.getAttribute("data-live-starts") }
      : null;
    return jsonResponse({ now: Date.now(), stream }, 200);
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.href);
    const path = url.pathname.startsWith(ROOT) ? url.pathname.slice(ROOT.length) : url.pathname;
    if (method === "GET" && url.origin === window.location.origin && path === LIVE_API) return liveStatus(url);
    const match = VOTE_RE.exec(path);
    if (method !== "POST" || url.origin !== window.location.origin || !match) return realFetch(input, init);
    const id = match[1];
    const wanted = Number(new URLSearchParams(String((init && init.body) || "")).get("oy"));
    if (wanted !== 1 && wanted !== -1 && wanted !== 0) {
      return jsonResponse({ title: "Unprocessable Content", status: 422, detail: "Oy anlaşılamadı. Lütfen sayfayı yenileyip tekrar dene." }, 422);
    }
    const votes = simulatedVotes();
    let entry = votes[id];
    if (!entry || !Number.isSafeInteger(entry.l) || !Number.isSafeInteger(entry.d)) {
      entry = { l: pageCount(id, "1"), d: pageCount(id, "-1"), v: 0, at: 0 };
    }
    let pageAt = 0;
    for (const form of document.querySelectorAll("form[data-votes]")) {
      pageAt = Math.max(pageAt, Number(form.getAttribute("data-votes-at")) || 0);
    }
    entry.v = wanted;
    entry.at = Math.max(Date.now(), pageAt + 1, (Number(entry.at) || 0) + 1);
    votes[id] = entry;
    let noted = true;
    try {
      window.localStorage.setItem(VOTE_KEY, JSON.stringify(votes));
      noted = window.localStorage.getItem(VOTE_NOTE_KEY) === "1";
      window.localStorage.setItem(VOTE_NOTE_KEY, "1");
    } catch {}
    if (!noted) {
      window.setTimeout(() => show("Bu önizleme kopyasında oylar yalnız sizin tarayıcınızda tutulur. Gerçek sitede oy sunucuya kaydedilir; herkes güncel sayıları ve beğenme oranını görür."), 0);
    }
    return jsonResponse({ mine: wanted, likes: entry.l + (wanted === 1 ? 1 : 0), dislikes: entry.d + (wanted === -1 ? 1 : 0), at: entry.at }, 200);
  };

  window.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      const form = event.target;
      const action = new URL(form.getAttribute("action") || window.location.pathname, window.location.href).pathname;
      const path = action.startsWith(ROOT) ? action.slice(ROOT.length) : action;
      if (/^\\/yonetim\\/ayarlar\\/gorunum\\/?$/.test(path)) {
        // Görünüm "kaydedilir": seçim bu tarayıcıda saklanır. Panelin kendi gönderim dinleyicisi de çalışır
        // ki "kaydedilmemiş değişiklik" uyarısı çıkmasın.
        const choice = form.querySelector('input[name="theme"]:checked');
        const theme = THEMES.find((item) => item.id === (choice && choice.value));
        if (theme) {
          storeTheme(theme.id);
          show("“" + theme.name + "” teması seçildi. Siteye geçince bu renkleri görürsünüz. Bu önizleme kopyasında seçim yalnız sizin tarayıcınızda geçerlidir; gerçek sitede kaydedince bütün ziyaretçiler siteyi bu renklerle görür.");
          return;
        }
      }
      event.stopImmediatePropagation();
      const note = NOTES.find(([pattern]) => pattern.test(path));
      show(note ? note[1] : "Bu bir önizleme kopyası; formlar burada gönderilmez.");
    },
    true,
  );
})();
`,
);

// ---------------------------------------------------------------------------------------------------
// Özet

const failures = [...records.values()].filter((r) => !r.redirect && r.status !== 200);
console.log(`Sayfa ${counts.html}, stil ${counts.css}, betik ${counts.js}, görsel/yazı tipi ${counts.binary}`);
console.log(`Toplam ${(bytes / 1024 / 1024).toFixed(2)} MB -> ${OUT}`);
console.log(`Yönlendirme ${[...records.values()].filter((r) => r.redirect).length}`);
if (failures.length) console.log(`Başarısız: ${failures.map((r) => `${r.status} ${r.key}`).join(", ")}`);
if (unresolved.size) console.log(`Taranmamış iç adresler: ${[...unresolved.keys()].join(", ")}`);
if (failures.length || unresolved.size) process.exitCode = 1;
