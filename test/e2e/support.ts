// Uçtan uca testlerin ortak yardımcıları.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Browser, type BrowserContext, type Cookie, expect, type Page, type TestInfo } from "@playwright/test";
import { base32Decode, currentStep, totpCode } from "../../src/lib/totp.ts";
import { JPEG_24x16 } from "../fixtures/images.ts";

/** Sayfadaki JavaScript hatalarını ve konsol hatalarını toplar; test sonunda boş olmalıdır. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** Sayfa yatayda taşmıyor (mobilde sağa kaydırma çubuğu çıkmıyor). */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Parmakla yukarı doğru kaydırır (sayfa aşağı iner). Dokunma olayları tarayıcının giriş katmanına verilir; kaydırmayı
 * gerçek telefondaki gibi tarayıcı kendisi yapar. Dokunmatik (mobil) projede kullanılır.
 */
export async function swipeUp(page: Page, x: number, y: number, distance: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= 12; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y - (distance * step) / 12 }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Menüden bir bölüme gider (mobilde önce menü açılır). */
export async function openFromMenu(page: Page, isMobile: boolean, label: string): Promise<void> {
  if (isMobile) await page.locator("summary.mobile-nav__toggle").click();
  const nav = page.locator(isMobile ? ".mobile-nav__panel" : ".site-nav");
  await nav.getByRole("link", { name: label, exact: true }).click();
}

export const PHOTO = { name: "soru.jpg", mimeType: "image/jpeg", buffer: Buffer.from(JPEG_24x16, "base64") };

/** Herkese açık formlar, sayfa açıldıktan en az 3 sn sonra gönderilebilir (otomatik gönderimlere karşı). */
export async function waitForFormDelay(openedAt: number): Promise<void> {
  const remaining = 3_300 - (Date.now() - openedAt);
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

/**
 * Öğrenci gibi soru gönderir; takip bağlantısını döner.
 *
 * Bütün testler 127.0.0.1'den gelir. Varsayılan "aynı bağlantıdan günde 10 soru" sınırı testlerin toplamına yetmediği
 * için test sunucusu bu sınırı 500'e çıkarır (scripts/e2e-server.mjs). Cihaz sınırı (günde 3) çereze bağlıdır; her
 * test kendi tarayıcı bağlamıyla geldiği için ona takılmaz, ama bir bağlamdan 3'ten çok soru sorulamaz.
 */
export async function askQuestion(page: Page, text: string, options: { photo?: boolean } = {}): Promise<string> {
  await page.goto("/soru-sor");
  const openedAt = Date.now();
  await page.getByLabel("Hangi sınava hazırlanıyorsun?").selectOption("ales");
  await page.getByLabel("Sorun").fill(text);
  if (options.photo) {
    await page.locator("#alan-fotograf").setInputFiles(PHOTO);
    await expect(page.locator("[data-previews] img")).toHaveCount(1);
  }
  await page.getByLabel("Takma ad").fill("Deneme");
  await page.locator('input[name="onay"]').check();
  await waitForFormDelay(openedAt);
  await page.getByRole("button", { name: "Soruyu gönder" }).click();
  await expect(page.getByText("Takip bağlantın")).toBeVisible();
  const url = (await page.locator("#takip-baglantisi").textContent())?.trim() ?? "";
  expect(url).toMatch(/\/soru-takip#[A-Za-z0-9_-]{43}$/);
  return url;
}

// ---------------------------------------------------------------------------------------------------
// Yönetim paneline giriş

/** Her proje ayrı bir yönetici hesabıyla girer (iki adımlı doğrulama hesap başına bir kez kurulur). */
export function adminEmail(testInfo: TestInfo): string {
  return testInfo.project.name === "mobil" ? "yonetici@demo.test" : "hoca@demo.test";
}

interface TotpState {
  secret: string;
  /** Son kullanılan adım: aynı kod ikinci kez kabul edilmez. */
  step: number;
  /** Son girişin oturum çerezleri: sonraki testler yeniden kod girmeden aynı oturumla girer. */
  cookies?: Cookie[];
}

// Doğrulama anahtarı, kurulumdan sonraki girişler için testlerin çıktı klasöründe tutulur. Klasör her
// çalıştırmanın başında silinir; sunucu da her çalıştırmada temiz veriyle açılır.
function totpFile(testInfo: TestInfo, email: string): string {
  return path.join(testInfo.project.outputDir, ".dogrulama", `${email}.json`);
}

/** Kurulan doğrulamanın anahtarını ve kullanılan adımı saklar (sonraki girişler için). */
export async function rememberTotp(testInfo: TestInfo, email: string, state: TotpState): Promise<void> {
  const file = totpFile(testInfo, email);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(state));
}

/** <input type="datetime-local"> değeri, Türkiye saatiyle (UTC+3): şimdiden offsetMs sonra (eksiyse önce). */
export function istanbulInput(offsetMs: number): string {
  return new Date(Date.now() + offsetMs + 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

/**
 * Projenin yönetici hesabıyla panele girer. Doğrulama kurulmamışsa kurar (uygulamanın yerine kodu test
 * üretir); kurulmuşsa saklanan anahtarla kodu girer.
 */
export async function signInAdmin(page: Page, testInfo: TestInfo): Promise<void> {
  const email = adminEmail(testInfo);
  const saved = await readTotp(testInfo, email);
  if (saved?.cookies) {
    // Önceki testin oturumu hâlâ geçerliyse kod girilmez (kodlar 30 saniyede bir değişir, tekrar kullanılamaz).
    await page.context().addCookies(saved.cookies);
    await page.goto("/yonetim");
    if (new URL(page.url()).pathname === "/yonetim") return;
    await page.context().clearCookies();
  }
  await page.goto("/yonetim/giris");
  await page.getByLabel("Hesap").selectOption(email);
  await page.getByRole("button", { name: "Devam et" }).click();
  await expect(page).toHaveURL(/\/yonetim\/dogrulama/);
  const setup = page.locator("code.secret");
  if ((await setup.count()) > 0) {
    const secret = (await setup.textContent())?.replace(/\s+/g, "") ?? "";
    const key = base32Decode(secret);
    if (!key) throw new Error("Doğrulama anahtarı okunamadı.");
    const step = currentStep();
    await page.getByLabel("Uygulamadaki 6 haneli kod").fill(await totpCode(key, step));
    await page.getByRole("button", { name: "Kurulumu tamamla" }).click();
    await expect(page.locator("ul.recovery li")).toHaveCount(10);
    await rememberTotp(testInfo, email, { secret, step });
    await page.getByRole("link", { name: "Kaydettim, devam et" }).click();
    await expect(page).toHaveURL(/\/yonetim$/);
    await rememberTotp(testInfo, email, { secret, step, cookies: await page.context().cookies() });
    return;
  }
  if (!saved) throw new Error(`${email} için doğrulama anahtarı saklanmamış.`);
  const key = base32Decode(saved.secret);
  if (!key) throw new Error("Saklanan doğrulama anahtarı okunamadı.");
  // Sunucu bir sonraki adımın kodunu da kabul eder; o da kullanıldıysa yeni adım beklenir.
  const step = Math.max(currentStep(), saved.step + 1);
  while (step > currentStep() + 1) await new Promise((resolve) => setTimeout(resolve, 500));
  await page.locator("#dogrulama-kodu").fill(await totpCode(key, step));
  await page.getByRole("button", { name: "Giriş yap" }).click();
  await expect(page).toHaveURL(/\/yonetim$/);
  await rememberTotp(testInfo, email, { secret: saved.secret, step, cookies: await page.context().cookies() });
}

async function readTotp(testInfo: TestInfo, email: string): Promise<TotpState | null> {
  try {
    return JSON.parse(await readFile(totpFile(testInfo, email), "utf8")) as TotpState;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------
// Canlı yayın sayfasındaki sohbet ve paneldeki Canlı sohbet ekranı (sohbet ve canlı soru testleri)

/** Proje başına ayrı ad (ör. "Ayşe Masa", "Ayşe Mobil"). */
export function nick(name: string, testInfo: TestInfo): string {
  return `${name} ${testInfo.project.name === "mobil" ? "Mobil" : "Masa"}`;
}

export interface Viewer {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

/** Ayrı bir tarayıcı oturumu (ayrı bir cihaz gibi). */
export async function newViewer(browser: Browser): Promise<Viewer> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

/** Yayın sayfasını açar ve sohbetin bağlanmasını bekler. */
export async function openChat(viewer: Viewer): Promise<void> {
  await viewer.page.goto("/canli-yayin");
  await expect(viewer.page.locator("[data-chat]")).toHaveAttribute("data-chat-open", "");
  await expect(viewer.page.locator("[data-chat-status]")).toBeHidden();
}

export async function openViewer(browser: Browser): Promise<Viewer> {
  const viewer = await newViewer(browser);
  await openChat(viewer);
  return viewer;
}

export async function join(viewer: Viewer, nickname: string): Promise<void> {
  await viewer.page.getByLabel("Takma ad", { exact: true }).fill(nickname);
  await viewer.page.getByRole("button", { name: "Sohbete katıl" }).click();
  await expect(viewer.page.locator("[data-chat-compose]")).toBeVisible();
  await expect(viewer.page.locator("[data-chat-me]")).toHaveText(nickname);
}

export function chatMessage(page: Page, text: string) {
  return page.locator("[data-chat-list] .chat-msg", { hasText: text });
}

/** Paneldeki canlı sohbet ekranı (planlanmış yayının ekranına yönlenir). */
export async function openModeration(page: Page): Promise<void> {
  await page.goto("/yonetim/canli-sohbet");
  await expect(page).toHaveURL(/\/yonetim\/canli-sohbet\/\d+$/);
  await expect(page.locator("[data-mod-status]")).toHaveText(/^Bağlı izleyici: \d+$/);
}

export async function setMode(page: Page, mode: string, slow: number, label: string): Promise<void> {
  const form = page.locator("[data-mod-settings]");
  await form.locator(`input[name="mod"][value="${mode}"]`).check();
  await form.getByLabel("Yavaş mod (saniye)").fill(String(slow));
  await form.getByRole("button", { name: "Kaydet" }).click();
  const slowText = slow > 0 ? `, yavaş mod ${slow} saniye` : "";
  await expect(page.locator("[data-mod-notice]")).toHaveText(`Sohbet modu: ${label}${slowText}.`);
}

/** Yayının kaydındaki bütün soruları siler (sonraki testler sorusuz başlar). */
export async function removeQuestions(page: Page, streamId: string): Promise<void> {
  await page.goto(`/yonetim/icerik/canli-yayinlar/${streamId}`);
  const items = page.locator("#canli-sorular .q-item");
  for (let count = await items.count(); count > 0; count -= 1) {
    page.once("dialog", (dialog) => void dialog.accept());
    await items.first().getByRole("button", { name: "Sil" }).click();
    await expect(page.locator(".flash:not([data-mod-notice])")).toContainText("Soru silindi.");
    await expect(items).toHaveCount(count - 1);
  }
}

/** Bu andan sonraki düzen kaymalarını toplamaya başlar (kullanıcı girdisinden sonraki 500 ms sayılmaz). */
export async function watchShifts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as { kaymalar: { value: number; sources: string[] } };
    store.kaymalar = { value: 0, sources: [] };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources?: { node?: Node | null }[];
      })[]) {
        if (entry.hadRecentInput) continue;
        store.kaymalar.value += entry.value;
        for (const source of entry.sources ?? []) {
          const node = source.node;
          store.kaymalar.sources.push(node instanceof Element ? `${node.tagName}.${node.className}` : "?");
        }
      }
    }).observe({ type: "layout-shift" });
  });
}

/** watchShifts'ten bu yana toplanan kayma (biraz bekledikten sonra). */
export async function shifts(page: Page): Promise<{ value: number; sources: string[] }> {
  await page.waitForTimeout(400);
  return page.evaluate(() => (window as unknown as { kaymalar: { value: number; sources: string[] } }).kaymalar);
}

export async function expectNoShift(page: Page): Promise<void> {
  const result = await shifts(page);
  expect(result.value, result.sources.join(", ")).toBeLessThan(0.01);
}
