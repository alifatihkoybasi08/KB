// Canlı yayın: ana sayfadaki geri sayım penceresi ve yayın sayfası, masaüstü ve mobilde.
//
// Örnek veride 3 gün sonraya planlanmış bir yayın vardır (seed/canli-yayin.json). Saat ve durum yanıtı
// (/api/canli-yayin/durum) bazı testlerde taklit edilir: yayın saati, yayının bitmesi, sunucuya ulaşılamaması.
// Testler YouTube'a bağlanmaz.
import { expect, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, watchErrors } from "./support.ts";

const STATUS_API = /\/api\/canli-yayin\/durum\?/;
const COLLAPSED_KEY = "kb-canli-kucuk";

interface SeedStream {
  id: number;
  startsAt: string;
}

/** Ana sayfadaki yayının numarası ve saati (sayfanın kendisinden). */
async function seedStream(page: Page): Promise<SeedStream> {
  const popup = page.locator("[data-live-pop]");
  const id = Number(await popup.getAttribute("data-live"));
  const startsAt = (await popup.getAttribute("data-live-starts")) ?? "";
  expect(id).toBeGreaterThan(0);
  expect(Date.parse(startsAt)).toBeGreaterThan(Date.now());
  return { id, startsAt };
}

/**
 * Saat yanıtını taklit eder. offsetMs: sunucu saatinin gerçek saatten farkı (ilk yanıtta yayına kalan süre buna
 * göre ayarlanır); status: yayının durumu.
 */
async function fakeStatus(
  target: Page,
  stream: SeedStream,
  options: { untilStartMs?: number; status?: string; gone?: boolean; fail?: boolean } = {},
): Promise<{ calls: number }> {
  const state = { calls: 0 };
  let offset: number | null = null;
  await target.route(STATUS_API, (route) => {
    state.calls++;
    if (options.fail) return route.fulfill({ status: 503, body: "" });
    offset ??= options.untilStartMs === undefined ? 0 : Date.parse(stream.startsAt) - options.untilStartMs - Date.now();
    const body = {
      now: Date.now() + offset,
      stream: options.gone ? null : { id: stream.id, status: options.status ?? "planned", startsAt: stream.startsAt },
    };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return state;
}

/** Sayfa açıldığından beri birikmiş düzen kayması (CLS). */
async function layoutShift(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
            if (!entry.hadRecentInput) total += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(total), 300);
      }),
  );
}

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/(www\.)?youtube(-nocookie)?\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>video</title>" }),
  );
});

test("ana sayfada geri sayım penceresi açılır, saniye saniye sayar; sayfa kaymaz", async ({ page, isMobile }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const popup = page.locator("[data-live-pop]");
  await expect(popup).toBeVisible();
  await expect(popup.locator(".live-pop__title")).toHaveText("Cümlede Anlam");
  await expect(popup.locator(".live-clock__label")).toContainText("Yayına Kalan Süre");
  const state = popup.locator("[data-live-state]");
  await expect(state).toHaveAttribute("data-live-state", "planned");
  const days = popup.locator('[data-unit="days"]');
  await expect(days).toBeVisible();
  await expect(days.locator(".countdown__value")).toHaveText(/^[23]$/);
  await expect(popup.locator(".live-clock__when")).toBeHidden();
  const seconds = popup.locator('[data-unit="seconds"] .countdown__value');
  const first = await seconds.textContent();
  await expect(seconds).not.toHaveText(first ?? "", { timeout: 2500 });
  // Rakamlar ekran okuyucuya kapalıdır; okunan, başlık ve yayının tarihidir.
  await expect(popup.locator(".live-clock__face")).toHaveAttribute("aria-hidden", "true");
  await expect(popup.locator("[aria-live] [data-countdown]")).toHaveCount(0);
  await expect(popup.locator(".live-clock__label time")).toHaveAttribute("datetime", /Z$/);

  expect(await layoutShift(page)).toBeLessThan(0.01);
  // Pencere sayfanın sonundaki içeriği kapatmaz: sayfa sonuna kadar kaydırılınca alt bilgi görünür kalır.
  await page.locator(".site-footer__legal").scrollIntoViewIfNeeded();
  const legal = await page.locator(".site-footer__legal").boundingBox();
  const card = await popup.locator("[data-live-card]").boundingBox();
  if (isMobile && legal && card) expect(legal.y + legal.height).toBeLessThanOrEqual(card.y);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("geri sayım cihazın saatine değil sunucunun saatine göre işler", async ({ page }) => {
  const errors = watchErrors(page);
  // Cihazın saati 5 gün ileride: cihaz saatine güvenilse yayın çoktan başlamış görünürdü.
  await page.clock.install({ time: Date.now() + 5 * 24 * 60 * 60 * 1000 });
  await page.goto("/");
  const popup = page.locator("[data-live-pop]");
  await expect(popup).toBeVisible();
  const { startsAt } = await seedStream(page);
  await expect(popup.locator("[data-live-state]")).toHaveAttribute("data-live-state", "planned");
  const remaining = Date.parse(startsAt) - Date.now();
  const expectedDays = Math.floor(remaining / 86_400_000);
  const expectedHours = Math.floor((remaining % 86_400_000) / 3_600_000);
  await expect(popup.locator('[data-unit="days"] .countdown__value')).toHaveText(String(expectedDays));
  const hours = Number(await popup.locator('[data-unit="hours"] .countdown__value').textContent());
  expect(Math.abs(hours - expectedHours)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("pencere küçültülür (düğme ve Esc), simgeyle açılır; küçük kalışı aynı yayın için hatırlanır", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const popup = page.locator("[data-live-pop]");
  const card = popup.locator("[data-live-card]");
  const icon = popup.getByRole("button", { name: /^Canlı yayın: Cümlede Anlam$/ });
  await expect(card).toBeVisible();
  const { id } = await seedStream(page);

  await popup.getByRole("button", { name: "Pencereyi küçült" }).click();
  await expect(card).toBeHidden();
  await expect(icon).toBeVisible();
  await expect(icon).toBeFocused();
  await expect(icon).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate((key) => localStorage.getItem(key), COLLAPSED_KEY)).toBe(String(id));

  await page.reload();
  await expect(icon).toBeVisible();
  await expect(card).toBeHidden();
  expect(await layoutShift(page)).toBeLessThan(0.01);

  await icon.click();
  await expect(card).toBeVisible();
  await expect(popup.getByRole("button", { name: "Pencereyi küçült" })).toBeFocused();
  await expect(icon).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(icon).toBeVisible();

  // Başka bir yayında küçültülmüşse bu yayının penceresi açık gelir.
  await page.evaluate((key) => localStorage.setItem(key, "999999"), COLLAPSED_KEY);
  await page.reload();
  await expect(card).toBeVisible();
  expect(errors).toEqual([]);
});

test("tarayıcı kaydına erişilemezse pencere açık gelir ve yine küçültülebilir", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Erişim engellendi", "SecurityError");
      },
    });
  });
  await page.goto("/");
  const popup = page.locator("[data-live-pop]");
  await expect(popup.locator("[data-live-card]")).toBeVisible();
  await popup.getByRole("button", { name: "Pencereyi küçült" }).click();
  await expect(popup.locator("[data-live-expand]")).toBeVisible();
  await page.reload();
  await expect(popup.locator("[data-live-card]")).toBeVisible();
  expect(errors).toEqual([]);
});

test("sayaç sıfıra inince yerine “Canlı Yayına Gir” düğmesi çıkar ve yayın sayfasına götürür", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const stream = await seedStream(page);
  await page.unroute(STATUS_API);
  await fakeStatus(page, stream, { untilStartMs: 2500 });
  await page.reload();
  const popup = page.locator("[data-live-pop]");
  await expect(popup).toBeVisible();
  const join = popup.getByRole("link", { name: "Canlı Yayına Gir" });
  await expect(join).toBeHidden();
  await expect(popup.locator('[data-unit="days"]')).toBeHidden();
  await expect(popup.locator('[data-unit="seconds"] .countdown__value')).toHaveText(/^0[1-3]$/);
  await expect(join).toBeVisible({ timeout: 5000 });
  await expect(popup.locator(".countdown")).toBeHidden();
  expect(await layoutShift(page)).toBeLessThan(0.01);
  await join.click();
  await expect(page).toHaveURL(/\/canli-yayin$/);
  expect(errors).toEqual([]);
});

test("yayın bitmişse ya da silinmişse pencere de simge de görünmez", async ({ page }) => {
  await page.goto("/");
  const stream = await seedStream(page);
  for (const options of [{ status: "ended" }, { gone: true }]) {
    await page.unroute(STATUS_API);
    const calls = await fakeStatus(page, stream, options);
    await page.reload();
    await expect.poll(() => calls.calls).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expect(page.locator("[data-live-pop]")).toBeHidden();
    await expect(page.locator("[data-live-expand]")).toBeHidden();
    expect(await page.evaluate(() => document.body.className)).not.toMatch(/has-live/);
  }
});

test("saat öğrenilemezse sayaç çalışmaz, yayının tarihi görünür", async ({ page }) => {
  await page.goto("/");
  const stream = await seedStream(page);
  await page.unroute(STATUS_API);
  await fakeStatus(page, stream, { fail: true });
  await page.reload();
  const popup = page.locator("[data-live-pop]");
  await expect(popup).toBeVisible();
  await expect(popup.locator("[data-live-state]")).toHaveAttribute("data-live-state", "pending");
  await expect(popup.locator(".live-clock__when")).toBeVisible();
  await expect(popup.locator(".live-clock__when")).toHaveText(/^\d{1,2} \S+ \d{4} \S+, \d{2}:\d{2}$/);
  await expect(popup.locator(".countdown")).toBeHidden();
});

test.describe("betik kapalıyken", () => {
  test.use({ javaScriptEnabled: false });

  test("pencere yerine yayının tarihi ve yayın sayfasının bağlantısı görünür", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("[data-live-pop]")).toBeHidden();
    const note = page.locator(".live-note");
    await expect(note).toBeVisible();
    await expect(note).toContainText("Cümlede Anlam");
    await expect(note.locator("time")).toHaveText(/^\d{1,2} \S+ \d{4} \S+, 20:00$/);
    await expectNoHorizontalOverflow(page);
    await note.getByRole("link", { name: "Yayın sayfasına git" }).click();
    await expect(page).toHaveURL(/\/canli-yayin$/);
    await expect(page.locator(".live-status .live-clock__when")).toBeVisible();
    await expect(page.locator(".live-status .countdown")).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });
});

test("yayın sayfasında oynatıcı ve sayaç; oynatıcı yalnız düğmeyle yüklenir", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/canli-yayin");
  await expect(page.locator("h1")).toHaveText("Cümlede Anlam");
  const status = page.locator(".live-status");
  await expect(status.locator("[data-live-state]")).toHaveAttribute("data-live-state", "planned");
  await expect(status.locator('[data-unit="seconds"]')).toBeVisible();
  await expect(page.locator(".live-layout__past a")).toHaveAttribute("href", /^\/videolar(#[a-z0-9-]+)?$/);
  expect(await layoutShift(page)).toBeLessThan(0.01);
  // Ana sayfadaki pencere bu sayfada yoktur.
  await expect(page.locator("[data-live-pop]")).toHaveCount(0);

  await expect(page.locator("[data-player] iframe")).toHaveCount(0);
  await page.locator("[data-player-button]").click();
  await expect(page.locator("[data-player] iframe")).toHaveAttribute(
    "src",
    /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}\?autoplay=1/,
  );
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("yayın sayfası: yayın bitince sayaç yerine bitti yazısı ve geçmiş kayıtlar bağlantısı çıkar", async ({ page }) => {
  await page.goto("/canli-yayin");
  const root = page.locator("[data-live-page]");
  const stream = {
    id: Number(await root.getAttribute("data-live")),
    startsAt: (await root.getAttribute("data-live-starts")) ?? "",
  };
  await page.unroute(STATUS_API);
  await fakeStatus(page, stream, { status: "ended" });
  await page.reload();
  await expect(page.getByText("Yayın sona erdi.")).toBeVisible();
  await expect(page.locator(".live-status .countdown")).toBeHidden();
  await expect(page.locator(".live-status [data-live-off] a")).toHaveText("Geçmiş yayınların kayıtları");
});
