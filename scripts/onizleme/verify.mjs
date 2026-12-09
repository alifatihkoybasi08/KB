// Önizleme kopyasını GitHub Pages gibi davranan küçük bir sunucuyla açar ve denetler:
//   1) dosyalar: kırık, öneksiz ya da yerel adrese giden bağlantı, noindex, gizli kod, tema betiğinin yeri;
//   2) tarayıcı: her sayfa açılır; konsol hatası/uyarısı, sayfa hatası ve 4xx/5xx yanıtı sorun sayılır;
//   3) etkileşimler: formların durdurulması, video oynatıcı, renk teması, soru oyları ve canlı yayın sayacı
//      (masaüstü ve telefon).
// Sorun yoksa çıkış kodu 0, varsa 1. scripts/onizleme/generate.mjs üretimden sonra bunu kendisi çalıştırır.
//
// Kullanım: node scripts/onizleme/verify.mjs <çıktı klasörü> <önek> [ekran görüntüsü klasörü]
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, relative } from "node:path";
import { chromium, devices } from "@playwright/test";
import { THEMES } from "../../src/shared/themes.ts";

const [outRoot, prefix, shotDir] = process.argv.slice(2);
if (!outRoot || !/^[a-z0-9-]+$/.test(prefix ?? "")) {
  throw new Error("Kullanım: node scripts/onizleme/verify.mjs <çıktı klasörü> <önek> [ekran görüntüsü klasörü]");
}
const ROOT = `/${prefix}`;
const PORT = 8899;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

// GitHub Pages davranışı: klasör + eğik çizgi -> index.html; eğik çizgisiz klasör -> 301; POST -> 405.
const server = createServer(async (request, response) => {
  const url = new URL(request.url, ORIGIN);
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405).end("Not Allowed");
    return;
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  if (path.split("/").includes("..")) {
    response.writeHead(400).end();
    return;
  }
  let file = join(outRoot, path);
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      if (!path.endsWith("/")) {
        response.writeHead(301, { Location: `${url.pathname}/${url.search}` }).end();
        return;
      }
      file = join(file, "index.html");
      info = await stat(file);
    }
    response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }).end("<h1>404</h1>");
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

// ---------------------------------------------------------------------------------------------------
// 1) Dosya düzeyinde bağlantı denetimi

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

const base = join(outRoot, prefix);
const allFiles = await walk(base);
const htmlFiles = allFiles.filter((file) => file.endsWith("index.html"));
const pagePaths = htmlFiles.map((file) => `${ROOT}/${relative(base, file).replace(/index\.html$/, "")}`);

const problems = [];
const ATTRIBUTE_RE = /\s(href|src|srcset)="([^"]*)"/g;
let checked = 0;
for (const file of allFiles.filter((f) => f.endsWith(".html"))) {
  const html = await readFile(file, "utf8");
  if (/localhost:8787|127\.0\.0\.1:8787/.test(html)) problems.push(`yerel adres kalmış: ${relative(base, file)}`);
  if (/class="secret"|ul class="recovery"/.test(html)) problems.push(`gizli kod içeriyor: ${relative(base, file)}`);
  if (!html.includes('<meta name="robots" content="noindex, nofollow"/>'))
    problems.push(`noindex yok: ${relative(base, file)}`);
  const panel = relative(base, file).startsWith("yonetim");
  const themeScript = html.indexOf(`${ROOT}/_onizleme/tema.js`);
  if (!panel && (themeScript === -1 || themeScript > html.indexOf("<body"))) {
    problems.push(`tema betiği başlıkta değil: ${relative(base, file)}`);
  }
  if (panel && themeScript !== -1) problems.push(`panelde tema betiği var: ${relative(base, file)}`);
  for (const match of html.matchAll(ATTRIBUTE_RE)) {
    const values = match[1] === "srcset" ? match[2].split(",").map((p) => p.trim().split(/\s+/)[0]) : [match[2]];
    for (const raw of values) {
      const value = raw.replace(/&amp;/g, "&");
      if (/^https?:\/\/alifatihkoybasi\.com\//.test(value)) {
        if (!value.startsWith(`https://alifatihkoybasi.com${ROOT}/`)) problems.push(`öneksiz tam adres: ${value}`);
        continue;
      }
      if (/^(https?:|#|mailto:|tel:)/.test(value)) continue;
      if (!value.startsWith("/") || value.startsWith("//")) {
        problems.push(`göreli bağlantı: ${value} (${relative(base, file)})`);
        continue;
      }
      if (!value.startsWith(`${ROOT}/`)) {
        problems.push(`öneksiz bağlantı: ${value} (${relative(base, file)})`);
        continue;
      }
      const path = decodeURIComponent(value.split("#")[0].split("?")[0]);
      // Yalnız tema önizleme bağlantılarında (?tema=<tema>) sorgu dizgesi olabilir: temayı betik uygular.
      if (value.includes("?") && !/\?tema=[a-z]+(#.*)?$/.test(value)) {
        problems.push(`sorgu dizgeli bağlantı: ${value} (${relative(base, file)})`);
      }
      const target = join(outRoot, path.endsWith("/") ? `${path}index.html` : path);
      checked++;
      try {
        await stat(target);
      } catch {
        problems.push(`kırık bağlantı: ${value} (${relative(base, file)})`);
      }
    }
  }
}
console.log(`Dosya denetimi: ${htmlFiles.length} sayfa, ${checked} bağlantı`);

// ---------------------------------------------------------------------------------------------------
// 2) Tarayıcıda her sayfa

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "tr-TR" });
const external = new Map();
await context.route("**/*", (route) => {
  const url = new URL(route.request().url());
  if (url.origin === ORIGIN) return route.continue();
  external.set(url.origin, (external.get(url.origin) ?? 0) + 1);
  return route.abort();
});
const page = await context.newPage();
let current = "";
// Bilinen, zararsız uyarı: video oynatıcının iframe'i YouTube'un standart izin listesini taşır (allow="...;
// web-share"); bu Chromium sürümü web-share'i tanımadığı için uyarı yazar. Sitenin çalışmasına etkisi yoktur.
const KNOWN_WARNINGS = [/^Unrecognized feature: 'web-share'\.$/];
page.on("console", (message) => {
  const type = message.type();
  if (type !== "error" && type !== "warning") return;
  if (type === "warning" && KNOWN_WARNINGS.some((re) => re.test(message.text()))) return;
  problems.push(`konsol ${type} (${current}): ${message.text()}`);
});
page.on("pageerror", (error) => problems.push(`sayfa hatası (${current}): ${error.message}`));
page.on("response", (response) => {
  if (response.url().startsWith(ORIGIN) && response.status() >= 400)
    problems.push(`HTTP ${response.status()} (${current}): ${response.url()}`);
});
for (const path of pagePaths) {
  current = path;
  const response = await page.goto(`${ORIGIN}${path}`, { waitUntil: "load" });
  if (response?.status() !== 200) problems.push(`sayfa açılmadı: ${path} (${response?.status()})`);
  const banner = await page.locator(".onizleme-serit, .onizleme-panel").count();
  if (banner !== 1) problems.push(`önizleme şeridi ${banner} adet: ${path}`);
}
console.log(`Tarayıcı denetimi: ${pagePaths.length} sayfa`);

// ---------------------------------------------------------------------------------------------------
// 3) Etkileşimler: form gönderimi durdurulur, video oynatıcı açılır

async function expectDialog(path, action, label) {
  current = `${path} (${label})`;
  await page.goto(`${ORIGIN}${path}`, { waitUntil: "load" });
  const before = page.url();
  await action();
  const dialog = page.locator("dialog.onizleme-uyari[open]");
  await dialog.waitFor({ timeout: 5000 }).catch(() => problems.push(`uyarı penceresi açılmadı: ${label}`));
  const text = (await dialog.textContent().catch(() => "")) ?? "";
  if (page.url() !== before) problems.push(`form gönderimi sayfadan çıktı: ${label} -> ${page.url()}`);
  console.log(`  ${label}: ${text.replace(/\s+/g, " ").slice(0, 110)}`);
  if (shotDir) await page.screenshot({ path: join(shotDir, `uyari-${label}.png`) });
  await page
    .locator("dialog.onizleme-uyari button")
    .click()
    .catch(() => {});
}

await expectDialog(
  `${ROOT}/soru-sor/`,
  async () => {
    await page.fill(
      "#alan-soru",
      "Hocam merhaba, paragraf sorularında ana düşünceyi bulurken iki seçenek arasında kalıyorum. Nasıl ayırt edebilirim?",
    );
    await page.check("#alan-onay");
    await page.locator("form[data-ask-form] button[type=submit]").last().click();
  },
  "soru-sor",
);
await expectDialog(
  `${ROOT}/iletisim/`,
  async () => {
    await page.fill("#alan-ad", "Deneme Öğrenci");
    await page.fill("#alan-eposta", "ogrenci@example.com");
    await page.fill(
      "#alan-mesaj",
      "Merhaba hocam, kitaplarınız hakkında bir sorum olacaktı. Uygun olduğunuzda dönebilir misiniz?",
    );
    await page.check("#alan-onay");
    await page.locator("form[data-contact-form] button[type=submit]").last().click();
  },
  "iletisim",
);
await expectDialog(
  `${ROOT}/sorular/`,
  async () => {
    await page.locator("form.search input").first().fill("paragraf");
    await page.locator("form.search button[type=submit], form.search input").first().press("Enter");
  },
  "arama",
);
await expectDialog(
  `${ROOT}/yonetim/`,
  async () => {
    await page.locator(".sidebar__account button[type=submit]").click();
  },
  "panel-cikis",
);

current = "video";
const videoPage = pagePaths.find((p) => /\/videolar\/(?!_q)[^/]+\/$/.test(p));
await page.goto(`${ORIGIN}${videoPage}`, { waitUntil: "load" });
await page.locator("[data-player-button]").first().click();
const iframe = await page.locator("[data-player] iframe").count();
console.log(`  video oynatıcı: ${iframe ? "açıldı" : "AÇILMADI"} (${videoPage})`);
if (!iframe) problems.push("video oynatıcı açılmadı");

// ---------------------------------------------------------------------------------------------------
// 3b) Renk teması: şeritteki seçici, ?tema= bağlantısı ve paneldeki Görünüm kaydı

{
  current = "tema";
  const rose = THEMES.find((theme) => theme.id === "gul");
  if (!rose) throw new Error("Gül teması bulunamadı (src/shared/themes.ts)");
  const hex = rose.colors.bg;
  const roseBackground = `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  const themeOf = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const bodyBackground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const expect = (condition, message) => {
    if (!condition) problems.push(`tema: ${message}`);
  };
  await page.goto(`${ORIGIN}${ROOT}/`, { waitUntil: "load" });
  await page.evaluate(() => window.localStorage.clear());
  await page.reload({ waitUntil: "load" });
  expect((await themeOf()) === "lacivert", "varsayılan tema lacivert değil");
  expect((await page.inputValue("select[data-onizleme-tema]")) === "lacivert", "seçici varsayılanı göstermiyor");
  const defaultBackground = await bodyBackground();

  await page.selectOption("select[data-onizleme-tema]", "gul");
  expect((await themeOf()) === "gul", "seçici temayı değiştirmedi");
  expect((await bodyBackground()) === roseBackground, `Gül zemini yanlış: ${await bodyBackground()}`);
  expect((await bodyBackground()) !== defaultBackground, "zemin rengi değişmedi");
  const icon = await page.getAttribute('link[rel="icon"][type="image/svg+xml"]', "href");
  expect(/\/favicon-gul-[0-9a-f]+\.svg$/.test(icon ?? ""), `simge değişmedi: ${icon}`);
  expect((await page.request.get(`${ORIGIN}${icon}`)).status() === 200, `simge dosyası yok: ${icon}`);
  expect((await page.getAttribute('meta[name="theme-color"]', "content")) === hex, "theme-color değişmedi");

  // Başka sayfada da seçilen tema (sayfa çizilmeden önce uygulanır).
  await page.goto(`${ORIGIN}${ROOT}/sorular/`, { waitUntil: "load" });
  expect((await themeOf()) === "gul", "tema sayfa değişince korunmadı");
  expect((await page.inputValue("select[data-onizleme-tema]")) === "gul", "seçici kayıtlı temayı göstermiyor");

  // Paneldeki "Önizle" bağlantısı (?tema=...)
  await page.goto(`${ORIGIN}${ROOT}/yonetim/ayarlar/`, { waitUntil: "load" });
  expect(await page.isChecked("#tema-gul"), "panelde kayıtlı tema işaretli değil");
  const previewHref = await page.getAttribute('a[aria-label^="Önizle: Nane"]', "href");
  expect(previewHref === `${ROOT}/?tema=nane`, `Önizle bağlantısı: ${previewHref}`);
  await page.goto(`${ORIGIN}${previewHref}`, { waitUntil: "load" });
  expect((await themeOf()) === "nane", "?tema= uygulanmadı");

  // Panelde Görünüm kaydı: uyarı penceresi, seçim saklanır, "kaydedilmemiş değişiklik" sorusu çıkmaz.
  await page.goto(`${ORIGIN}${ROOT}/yonetim/ayarlar/`, { waitUntil: "load" });
  expect(await page.isChecked("#tema-nane"), "panel Önizle sonrası temayı göstermiyor");
  await page.click('label[for="tema-lavanta"]');
  await page.locator("#form-gorunum button[type=submit]").click();
  const dialog = page.locator("dialog.onizleme-uyari[open]");
  await dialog.waitFor({ timeout: 5000 }).catch(() => problems.push("tema: Görünüm kaydında pencere açılmadı"));
  const note = ((await dialog.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ");
  expect(note.includes("“Lavanta” teması seçildi"), `Görünüm penceresi: ${note}`);
  console.log(`  görünüm: ${note.slice(0, 110)}`);
  if (shotDir) await page.screenshot({ path: join(shotDir, "uyari-gorunum.png") });
  await page.locator("dialog.onizleme-uyari button").click();
  const prompts = [];
  const onDialog = (d) => {
    prompts.push(d.type());
    d.accept().catch(() => {});
  };
  page.on("dialog", onDialog);
  await page.evaluate((url) => {
    window.location.href = url;
  }, `${ROOT}/hakkimda/`);
  await page.waitForURL(`${ORIGIN}${ROOT}/hakkimda/`);
  await page.waitForLoadState("load");
  page.off("dialog", onDialog);
  expect(prompts.length === 0, `sayfadan çıkarken soru soruldu: ${prompts.join(", ")}`);
  expect((await themeOf()) === "lavanta", "panelde kaydedilen tema sitede yok");

  // Başka formlar hâlâ durdurulur ve panel kendi renklerinde kalır.
  await page.goto(`${ORIGIN}${ROOT}/yonetim/`, { waitUntil: "load" });
  expect((await themeOf()) === null, "panelde data-theme olmamalı");
  await page.evaluate(() => window.localStorage.clear());
  console.log("  renk teması: seçici, ?tema= ve Görünüm kaydı denendi");
}

// ---------------------------------------------------------------------------------------------------
// 3c) Soru oyları: sunucu olmadığı için oy bu tarayıcıda canlandırılır (_onizleme/onizleme.js). İlk karttaki soru
// beğenilir, soru sayfasında beğenmemeye geçilir, sayfa yenilenince oy korunur, sonra geri alınır. Basılı düğme,
// sayılar ve beğenme oranı her adımda denetlenir.

/** Sitedeki voteSummary ile aynı biçim (src/views/public/components.tsx). */
function voteSummary(likes, dislikes) {
  const total = likes + dislikes;
  if (total <= 0) return "";
  return `Beğenme oranı %${Math.round((likes / total) * 100)} · ${total.toLocaleString("tr-TR")} oy`;
}

async function checkVotes(label, options) {
  const fail = (message) => problems.push(`oylar, ${label}: ${message}`);
  const votesContext = await browser.newContext({ ...options, locale: "tr-TR", reducedMotion: "reduce" });
  await votesContext.route("**/*", (route) =>
    new URL(route.request().url()).origin === ORIGIN ? route.continue() : route.abort(),
  );
  const votesPage = await votesContext.newPage();
  votesPage.on("pageerror", (error) => fail(`sayfa hatası: ${error.message}`));
  const read = (form) =>
    form.evaluate((element) => {
      const button = (value) => {
        const node = element.querySelector(`button[name="oy"][value="${value}"]`);
        const count = node?.querySelector("[data-vote-count]")?.textContent ?? "";
        return [node?.getAttribute("aria-pressed") === "true", Number(count.replace(/\D/g, "")) || 0];
      };
      const [like, likes] = button("1");
      const [dislike, dislikes] = button("-1");
      const summary = element.querySelector("[data-vote-summary]")?.textContent?.trim() ?? null;
      return { like, likes, dislike, dislikes, summary };
    });
  // Oy, sayfa yenilenmeden yazılır: beklenen duruma gelene kadar kısa aralıklarla yeniden okunur.
  const expectVotes = async (form, step, mine, likes, dislikes, withSummary) => {
    const expected = {
      like: mine === 1,
      likes,
      dislike: mine === -1,
      dislikes,
      summary: withSummary ? voteSummary(likes, dislikes) : null,
    };
    let state = {};
    for (let attempt = 0; attempt < 30; attempt++) {
      state = await read(form);
      if (Object.entries(expected).every(([key, value]) => state[key] === value)) return;
      await votesPage.waitForTimeout(100);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (state[key] !== value)
        fail(`${step}: ${key} = ${JSON.stringify(state[key])}, beklenen ${JSON.stringify(value)}`);
    }
  };

  await votesPage.goto(`${ORIGIN}${ROOT}/sorular/`, { waitUntil: "load" });
  const card = votesPage.locator(".qa-card").first();
  const cardForm = card.locator("form[data-votes]");
  const { like, dislike, likes, dislikes } = await read(cardForm);
  if (like || dislike) fail("başta basılı oy düğmesi var");

  // Kartta beğen: ilk oyda "oylar yalnız bu tarayıcıda" penceresi bir kez açılır.
  await cardForm.locator('button[value="1"]').click();
  const dialog = votesPage.locator("dialog.onizleme-uyari");
  await dialog.waitFor({ state: "visible", timeout: 5000 }).catch(() => fail("ilk oyda önizleme penceresi açılmadı"));
  if (shotDir) await votesPage.screenshot({ path: join(shotDir, `oy-${label}-pencere.png`) });
  await dialog
    .locator("button")
    .click()
    .catch(() => {});
  await expectVotes(cardForm, "kartta beğenince", 1, likes + 1, dislikes, false);

  // Soru sayfası aynı oyu gösterir; beğenmemeye geçilir (pencere ikinci kez açılmaz).
  await card.locator(".qa-card__question a").click();
  await votesPage.waitForLoadState("load");
  const questionForm = votesPage.locator("#oylar");
  await expectVotes(questionForm, "soru sayfasında", 1, likes + 1, dislikes, true);
  await questionForm.locator('button[value="-1"]').click();
  await expectVotes(questionForm, "beğenmemeye geçince", -1, likes, dislikes + 1, true);
  if (await dialog.isVisible()) fail("önizleme penceresi ikinci kez açıldı");

  // Sayfa yenilenince oy korunur; aynı düğmeye yeniden basınca geri alınır.
  await votesPage.reload({ waitUntil: "load" });
  await expectVotes(questionForm, "yenileyince", -1, likes, dislikes + 1, true);
  if (shotDir) {
    await questionForm.scrollIntoViewIfNeeded();
    await votesPage.screenshot({ path: join(shotDir, `oy-${label}-soru.png`) });
  }
  await questionForm.locator('button[value="-1"]').click();
  await expectVotes(questionForm, "geri alınca", 0, likes, dislikes, true);

  // Listeye dönünce kart da güncel.
  await votesPage.goto(`${ORIGIN}${ROOT}/sorular/`, { waitUntil: "load" });
  await expectVotes(cardForm, "listeye dönünce", 0, likes, dislikes, false);
  await votesContext.close();
  console.log(`  soru oyları (${label}): beğen, beğenmemeye geç, yenile, geri al denendi`);
}

current = "oylar";
await checkVotes("masaüstü", { viewport: { width: 1280, height: 900 } });
await checkVotes("telefon", devices["iPhone 13"]);

// ---------------------------------------------------------------------------------------------------
// 3d) Canlı yayın: sayacın saat yanıtını önizleme betiği üretir. Ana sayfadaki pencere görünür ve sayar,
// küçültülünce simgeye döner ve bu tarayıcıda öyle kalır; yayın sayfasındaki sayaç da işler. Cihaz saati yayın
// saatinin 10 gün sonrasına alınınca yayın iki hafta sonraya kayar (her hafta aynı saatte yapılıyormuş gibi).

const DAY = 86_400_000;
const liveFormat = (ms) =>
  `${new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(ms)}, ${new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" }).format(ms)}`;

async function checkLive(label, options, shiftDays) {
  const fail = (message) => problems.push(`canlı yayın, ${label}: ${message}`);
  const liveContext = await browser.newContext({ ...options, locale: "tr-TR", timezoneId: "Europe/Istanbul" });
  await liveContext.route("**/*", (route) =>
    new URL(route.request().url()).origin === ORIGIN ? route.continue() : route.abort(),
  );
  const livePage = await liveContext.newPage();
  livePage.on("pageerror", (error) => fail(`sayfa hatası: ${error.message}`));
  // Sohbet önizlemede çalışmaz: hiçbir sayfa sohbet bağlantısı açmaya çalışmamalı.
  livePage.on("websocket", (socket) => fail(`WebSocket açılmaya çalışıldı: ${socket.url()}`));
  livePage.on("response", (response) => {
    if (response.status() >= 400) fail(`HTTP ${response.status()}: ${response.url()}`);
  });
  const html = await readFile(join(base, "index.html"), "utf8");
  const original = Date.parse(/data-live-starts="([^"]+)"/.exec(html)?.[1] ?? "");
  if (!Number.isFinite(original)) {
    fail("ana sayfada canlı yayın penceresi yok (demo verisinde planlı yayın olmalı)");
    await liveContext.close();
    return;
  }
  const expectedStart = original + (shiftDays > 0 ? 14 * DAY : 0);
  if (shiftDays > 0) await livePage.clock.install({ time: original + shiftDays * DAY });

  await livePage.goto(`${ORIGIN}${ROOT}/`, { waitUntil: "load" });
  const popup = livePage.locator("[data-live-pop]");
  await popup.waitFor({ state: "visible", timeout: 5000 }).catch(() => fail("pencere görünmedi"));
  const state = await popup.locator("[data-live-state]").getAttribute("data-live-state");
  if (state !== "planned") fail(`pencerenin durumu ${state}, beklenen planned`);
  const starts = Date.parse((await popup.getAttribute("data-live-starts")) ?? "");
  if (starts !== expectedStart)
    fail(`yayın saati ${new Date(starts).toISOString()}, beklenen ${new Date(expectedStart).toISOString()}`);
  const shown = await popup.locator("time").first().textContent();
  if (shown !== liveFormat(expectedStart))
    fail(`penceredeki tarih "${shown}", beklenen "${liveFormat(expectedStart)}"`);
  if (!(await popup.locator(".countdown").isVisible())) fail("sayaç görünmüyor");
  const days = Number(await popup.locator('[data-unit="days"] .countdown__value').textContent());
  const expectedDays = Math.floor((expectedStart - (await livePage.evaluate(() => Date.now()))) / DAY);
  if (Math.abs(days - expectedDays) > 1) fail(`kalan gün ${days}, beklenen yaklaşık ${expectedDays}`);
  if (shotDir) await livePage.screenshot({ path: join(shotDir, `canli-${label}-pencere.png`) });

  // Küçült, yenile (küçük kalır), yeniden aç.
  await popup.locator("[data-live-collapse]").click();
  if (!(await popup.locator("[data-live-expand]").isVisible())) fail("küçültünce simge görünmedi");
  await livePage.reload({ waitUntil: "load" });
  await popup
    .locator("[data-live-expand]")
    .waitFor({ state: "visible", timeout: 5000 })
    .catch(() => fail("yenileyince pencere küçük kalmadı"));
  await popup.locator("[data-live-expand]").click();
  if (!(await popup.locator("[data-live-card]").isVisible())) fail("simgeye basınca pencere açılmadı");

  // Yayın sayfası
  await livePage.goto(`${ORIGIN}${ROOT}/canli-yayin/`, { waitUntil: "load" });
  const box = livePage.locator("[data-live-page] [data-live-state]");
  await livePage
    .waitForFunction(
      () => document.querySelector("[data-live-page] [data-live-state]")?.dataset.liveState === "planned",
      null,
      { timeout: 5000 },
    )
    .catch(async () => fail(`yayın sayfasının durumu ${await box.getAttribute("data-live-state")}`));
  const meta = await livePage.locator(".video-meta time").textContent();
  if (meta !== liveFormat(expectedStart)) fail(`yayın sayfasındaki tarih "${meta}"`);
  if (!(await livePage.locator("[data-live-page] [data-player-button]").count())) fail("yayın sayfasında oynatıcı yok");
  // Sohbet: başlık ve kurallar görünür, çalışan parçaların yerinde önizleme notu vardır.
  if (!(await livePage.locator("[data-onizleme-sohbet]").isVisible())) fail("sohbetin önizleme notu görünmüyor");
  if (!(await livePage.locator(".chat__head").isVisible())) fail("sohbet başlığı görünmüyor");
  if (
    await livePage
      .locator("[data-chat-stream], [data-chat-join], [data-chat-compose], [data-chat-list], [data-chat-q]")
      .count()
  )
    fail("sohbetin ya da canlı sorunun çalışan parçaları önizlemede kalmış");
  if (!/canlı soru/i.test((await livePage.locator("[data-onizleme-sohbet]").textContent()) ?? ""))
    fail("sohbetin önizleme notu canlı soruyu anlatmıyor");
  const chatOverflow = await livePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (chatOverflow) fail("yayın sayfası yatayda taşıyor");
  if (shotDir) await livePage.screenshot({ path: join(shotDir, `canli-${label}-sayfa.png`), fullPage: true });
  await liveContext.close();
  console.log(
    `  canlı yayın (${label}): pencere, küçültme, yayın sayfası denendi${shiftDays ? `; saat ${shiftDays} gün ileride` : ""}`,
  );
}

current = "canlı yayın";
await checkLive("masaüstü", { viewport: { width: 1280, height: 900 } }, 0);
await checkLive("telefon", devices["iPhone 13"], 0);
await checkLive("masaüstü-sonraki-hafta", { viewport: { width: 1280, height: 900 } }, 10);

// 3e) Paneldeki Canlı sohbet ekranı: bağlantı açmaz, durum satırında önizleme notu görünür.
{
  const modPath = pagePaths.find((p) => /\/yonetim\/canli-sohbet\/\d+\/$/.test(p));
  if (!modPath) {
    problems.push("panelde Canlı sohbet ekranı taranmamış");
  } else {
    current = modPath;
    const sockets = [];
    const onSocket = (socket) => sockets.push(socket.url());
    page.on("websocket", onSocket);
    await page.goto(`${ORIGIN}${modPath}`, { waitUntil: "load" });
    await page.waitForTimeout(300);
    page.off("websocket", onSocket);
    const status = (await page.locator("[data-mod-status]").textContent()) ?? "";
    if (!status.startsWith("Önizleme kopyası")) problems.push(`Canlı sohbet ekranının durum satırı: ${status}`);
    if (sockets.length) problems.push(`Canlı sohbet ekranı WebSocket açmaya çalıştı: ${sockets.join(", ")}`);
    if (!(await page.locator("[data-mod-question]").isVisible()))
      problems.push("Canlı sohbet ekranında Canlı soru kartı görünmüyor");
    console.log("  canlı sohbet ve soru: yayın sayfasında not, panel ekranında bağlantısız görünüm denendi");
  }
}

// ---------------------------------------------------------------------------------------------------
// 4) Görünüm (yalnız kontrol için)

if (shotDir) {
  for (const [name, path] of [
    ["ana-sayfa", `${ROOT}/`],
    ["soru-cevap", `${ROOT}/sorular/`],
    ["panel", `${ROOT}/yonetim/`],
    ["panel-soru", pagePaths.find((p) => /\/yonetim\/sorular\/\d+\/$/.test(p))],
  ]) {
    current = name;
    await page.goto(`${ORIGIN}${path}`, { waitUntil: "load" });
    await page.screenshot({ path: join(shotDir, `masaustu-${name}.png`) });
  }
  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "tr-TR" });
  await phone.route("**/*", (route) =>
    new URL(route.request().url()).origin === ORIGIN ? route.continue() : route.abort(),
  );
  const phonePage = await phone.newPage();
  for (const [name, path] of [
    ["ana-sayfa", `${ROOT}/`],
    ["panel", `${ROOT}/yonetim/`],
  ]) {
    await phonePage.goto(`${ORIGIN}${path}`, { waitUntil: "load" });
    await phonePage.screenshot({ path: join(shotDir, `telefon-${name}.png`) });
  }
  await phone.close();
}

await browser.close();
server.close();

console.log(
  `Dış adres istekleri (engellendi): ${external.size ? [...external].map(([o, n]) => `${o} ×${n}`).join(", ") : "yok"}`,
);
const unique = [...new Set(problems)];
console.log(unique.length ? `SORUNLAR (${unique.length}):\n${unique.slice(0, 80).join("\n")}` : "Sorun yok.");
process.exitCode = unique.length ? 1 : 0;
