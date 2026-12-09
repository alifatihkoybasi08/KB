// Canlı sohbet, gerçek tarayıcıda (masaüstü ve mobil): izleyicinin takma adla katılması, onaylı ve herkese açık
// modlar, panelden moderasyon (onay, yönetici mesajı, mod değişikliği, silme, engelleme, temizleme), bağlantı
// kopunca kaçırılan mesajların gelmesi, bağlıyken durum sorgusunun durması, yayının bitmesi ve betik kapalıyken
// görünen not.
//
// Testler örnek verideki yayının sohbetini kullanır (seed/canli-yayin.json: "Yönetici Onaylı Paylaşım", 10 saniye
// yavaş mod). Her test değiştirdiğini geri alır: mod ve yavaş mod eski hâline döner, sohbet temizlenir, bitirilen
// yayın yeniden planlanır. Böylece mobil proje (ve sonraki testler) aynı yayınla temiz başlar. Takma adlar proje
// başına ayrıdır: bir takma ad aynı sohbette 24 saat başkasına verilmez. Testler YouTube'a bağlanmaz.
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
  test,
  type WebSocketRoute,
} from "@playwright/test";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

const SOCKET = /\/api\/canli-yayin\/sohbet\?/;
const STATUS_API = /\/api\/canli-yayin\/durum\?/;

/** Proje başına ayrı ad (ör. "Ayşe Masa", "Ayşe Mobil"). */
function nick(name: string, testInfo: TestInfo): string {
  return `${name} ${testInfo.project.name === "mobil" ? "Mobil" : "Masa"}`;
}

interface Viewer {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

/** Ayrı bir tarayıcı oturumu (ayrı bir cihaz gibi). */
async function newViewer(browser: Browser): Promise<Viewer> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

/** Yayın sayfasını açar ve sohbetin bağlanmasını bekler. */
async function openChat(viewer: Viewer): Promise<void> {
  await viewer.page.goto("/canli-yayin");
  await expect(viewer.page.locator("[data-chat]")).toHaveAttribute("data-chat-open", "");
  await expect(viewer.page.locator("[data-chat-status]")).toBeHidden();
}

async function openViewer(browser: Browser): Promise<Viewer> {
  const viewer = await newViewer(browser);
  await openChat(viewer);
  return viewer;
}

async function join(viewer: Viewer, nickname: string): Promise<void> {
  await viewer.page.getByLabel("Takma ad", { exact: true }).fill(nickname);
  await viewer.page.getByRole("button", { name: "Sohbete katıl" }).click();
  await expect(viewer.page.locator("[data-chat-compose]")).toBeVisible();
  await expect(viewer.page.locator("[data-chat-me]")).toHaveText(nickname);
}

async function write(viewer: Viewer, text: string): Promise<void> {
  await viewer.page.locator("#sohbet-mesaj").fill(text);
  await viewer.page.locator("[data-chat-compose]").getByRole("button", { name: "Gönder" }).click();
  await expect(viewer.page.locator("#sohbet-mesaj")).toHaveValue("");
}

function chatMessage(page: Page, text: string) {
  return page.locator("[data-chat-list] .chat-msg", { hasText: text });
}

/** Paneldeki canlı sohbet ekranı (planlanmış yayının ekranına yönlenir). */
async function openModeration(page: Page): Promise<void> {
  await page.goto("/yonetim/canli-sohbet");
  await expect(page).toHaveURL(/\/yonetim\/canli-sohbet\/\d+$/);
  await expect(page.locator("[data-mod-status]")).toHaveText(/^Bağlı izleyici: \d+$/);
}

async function setMode(page: Page, mode: string, slow: number, label: string): Promise<void> {
  const form = page.locator("[data-mod-settings]");
  await form.locator(`input[name="mod"][value="${mode}"]`).check();
  await form.getByLabel("Yavaş mod (saniye)").fill(String(slow));
  await form.getByRole("button", { name: "Kaydet" }).click();
  const slowText = slow > 0 ? `, yavaş mod ${slow} saniye` : "";
  await expect(page.locator("[data-mod-notice]")).toHaveText(`Sohbet modu: ${label}${slowText}.`);
}

/** Sohbet bağlantısının arasına girer: bağlantı koparılabilir, yeniden bağlanma bir süre engellenebilir. */
async function controlSocket(page: Page) {
  const state = { blocked: false, opened: 0, current: null as WebSocketRoute | null };
  await page.routeWebSocket(SOCKET, (ws) => {
    state.opened += 1;
    if (state.blocked) {
      void ws.close({ code: 1012, reason: "Sunucu yeniden başlıyor" });
      return;
    }
    ws.connectToServer();
    state.current = ws;
  });
  return {
    state,
    async drop(): Promise<void> {
      state.blocked = true;
      await state.current?.close({ code: 1012, reason: "Sunucu yeniden başlıyor" });
    },
    allow(): void {
      state.blocked = false;
    },
  };
}

test("onaylı sohbet: mesaj onaydan sonra herkese görünür; panelden mod değişir, mesaj silinir, yazan engellenir", async ({
  page,
  browser,
}, testInfo) => {
  const adminErrors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openModeration(page);
  const queue = page.locator("[data-mod-queue]");
  const feed = page.locator("[data-mod-feed]");

  const writer = await openViewer(browser);
  const reader = await openViewer(browser);
  const ayse = nick("Ayşe", testInfo);
  // Onaylı modda izleyici durumu görür, kurallar açılır kutudadır.
  await expect(writer.page.locator('[data-chat-note="approval"]')).toBeVisible();
  await expect(writer.page.locator(".chat__rules summary")).toHaveText("Sohbet kuralları");
  await expect(writer.page.locator("[data-chat-empty]")).toBeVisible();
  await join(writer, ayse);

  // Mesaj önce yalnız yazana ve yöneticiye görünür ("onay bekliyor").
  const first = `Hocam, paragrafta ana düşünce nasıl bulunur? (${testInfo.project.name})`;
  await write(writer, first);
  const pending = chatMessage(writer.page, first);
  await expect(pending).toHaveClass(/chat-msg--pending/);
  await expect(pending.locator(".chat-msg__state")).toHaveText("Onay bekliyor");
  // Etiket alt satıra geçince metinle aynı hizada başlar: mesaj daraltılarak etiket alt satıra düşürülür.
  const indent = await pending.evaluate((item: HTMLElement) => {
    const nick = item.querySelector(".chat-msg__nick");
    const text = item.querySelector(".chat-msg__text");
    const label = item.querySelector(".chat-msg__state");
    if (!nick || !text || !label) return null;
    try {
      for (let width = item.clientWidth; width >= 100; width -= 4) {
        item.style.maxWidth = `${width}px`;
        const lines = text.getClientRects();
        const last = lines[lines.length - 1];
        const box = label.getBoundingClientRect();
        if (last && box.top >= last.bottom - 1) return box.left - nick.getBoundingClientRect().left;
      }
      return null;
    } finally {
      item.style.maxWidth = "";
    }
  });
  expect(indent).not.toBeNull();
  expect(Math.abs(indent ?? Number.POSITIVE_INFINITY)).toBeLessThan(0.5);
  const queued = queue.locator("li", { hasText: first });
  await expect(queued).toBeVisible();
  await expect(queued.locator("[data-mod-nick]")).toHaveText(ayse);
  await expect(page.locator("[data-mod-queue-count]")).toHaveText("1");
  await expect(chatMessage(reader.page, first)).toHaveCount(0);

  await queued.getByRole("button", { name: "Onayla" }).click();
  await expect(queued).toHaveCount(0);
  await expect(feed.locator("li", { hasText: first })).toBeVisible();
  await expect(chatMessage(reader.page, first)).toBeVisible();
  await expect(chatMessage(reader.page, first).locator(".chat-msg__nick")).toHaveText(ayse);
  await expect(pending).not.toHaveClass(/chat-msg--pending/);

  // Yönetici kendi adıyla ve rozetiyle yazar; mesaj onaysız görünür.
  const welcome = `Hoş geldiniz, birazdan başlıyoruz. (${testInfo.project.name})`;
  await page.locator("#mod-yaz").fill(welcome);
  await page.locator("[data-mod-write]").getByRole("button", { name: "Gönder" }).click();
  await expect(page.locator("#mod-yaz")).toHaveValue("");
  const fromAdmin = chatMessage(reader.page, welcome);
  await expect(fromAdmin).toHaveClass(/chat-msg--admin/);
  await expect(fromAdmin.locator(".chat-msg__nick")).toHaveText("Kadir Hoca");
  await expect(fromAdmin.locator(".chat-msg__badge")).toHaveText("Yönetici");

  // Mod canlı değişir: herkese açık sohbette mesaj hemen görünür (yavaş mod da kapatıldı).
  await setMode(page, "open", 0, "Herkese Açık");
  await expect(writer.page.locator('[data-chat-note="approval"]')).toBeHidden();
  const second = `Bu konunun tekrarı olacak mı? (${testInfo.project.name})`;
  await write(writer, second);
  await expect(chatMessage(reader.page, second)).toBeVisible();
  await expect(chatMessage(writer.page, second)).not.toHaveClass(/chat-msg--pending/);

  // Silinen mesaj herkesin ekranından kalkar.
  await feed.locator("li", { hasText: second }).getByRole("button", { name: "Sil" }).click();
  await expect(chatMessage(reader.page, second)).toHaveCount(0);
  await expect(chatMessage(writer.page, second)).toHaveCount(0);
  await expect(feed.locator("li", { hasText: second })).toHaveCount(0);

  // Engellenen izleyici yazamaz; bütün mesajları silinir. Engel kaldırılınca yeniden yazabilir.
  page.once("dialog", (dialog) => void dialog.accept());
  await feed.locator("li", { hasText: first }).getByRole("button", { name: "Engelle" }).click();
  await expect(writer.page.locator('[data-chat-note="blocked"]')).toBeVisible();
  await expect(writer.page.locator("[data-chat-compose]")).toBeHidden();
  await expect(chatMessage(reader.page, first)).toHaveCount(0);
  const blocked = page.locator("[data-mod-blocks] li", { hasText: ayse });
  await expect(blocked).toBeVisible();
  await blocked.getByRole("button", { name: "Engeli kaldır" }).click();
  await expect(blocked).toHaveCount(0);
  await expect(writer.page.locator('[data-chat-note="blocked"]')).toBeHidden();
  await expect(writer.page.locator("[data-chat-compose]")).toBeVisible();

  await expectNoHorizontalOverflow(writer.page);
  await expectNoHorizontalOverflow(page);

  // Eski hâline döner: onaylı mod, 10 saniye yavaş mod, boş sohbet.
  await setMode(page, "approval", 10, "Yönetici Onaylı Paylaşım");
  await expect(writer.page.locator('[data-chat-note="approval"]')).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Sohbeti temizle" }).click();
  await expect(feed.locator("li")).toHaveCount(0);
  await expect(reader.page.locator("[data-chat-empty]")).toBeVisible();
  await expect(chatMessage(reader.page, welcome)).toHaveCount(0);

  expect(adminErrors).toEqual([]);
  expect(writer.errors).toEqual([]);
  expect(reader.errors).toEqual([]);
  await writer.context.close();
  await reader.context.close();
});

test("bağlantı koparsa yeniden bağlanır ve kaçırdığı mesajları alır; bağlıyken durum sorgusu yapılmaz", async ({
  page,
  browser,
}, testInfo) => {
  await signInAdmin(page, testInfo);
  await openModeration(page);

  const viewer = await newViewer(browser);
  let polls = 0;
  viewer.page.on("request", (request) => {
    if (STATUS_API.test(request.url())) polls += 1;
  });
  const control = await controlSocket(viewer.page);
  // Sayfanın saati testten ilerletilir (sorgu aralıkları dakikalarca).
  const clock = viewer.page.clock;
  await clock.install();
  await openChat(viewer);

  // Sohbet bağlıyken sayaç saati ve durumu bağlantıdan alır: ilk sorgudan sonra sorgu yapılmaz.
  await expect.poll(() => polls).toBe(1);
  await clock.fastForward("20:00");
  await viewer.page.waitForTimeout(300);
  expect(polls).toBe(1);

  // Bağlantı kopar: izleyici durumu görür, sayaç kendi sorgusuna döner.
  await control.drop();
  await expect(viewer.page.locator("[data-chat-status]")).toHaveText("Bağlantı koptu. Yeniden bağlanılıyor…");
  await expect.poll(() => polls).toBe(2);

  // Bu sırada yazılan mesaj izleyiciye ulaşmaz.
  const missed = `Kopukken yazılan mesaj (${testInfo.project.name})`;
  await page.locator("#mod-yaz").fill(missed);
  await page.locator("[data-mod-write]").getByRole("button", { name: "Gönder" }).click();
  await expect(page.locator("[data-mod-feed] li", { hasText: missed })).toBeVisible();
  await clock.fastForward("16:00");
  await expect.poll(() => polls).toBeGreaterThanOrEqual(3);
  await expect(chatMessage(viewer.page, missed)).toHaveCount(0);

  // Bağlantı gelince yeniden bağlanır, kaçırdığı mesaj gelir; sorgu yine durur.
  control.allow();
  await clock.fastForward("00:31");
  await expect(viewer.page.locator("[data-chat-status]")).toBeHidden();
  await expect(chatMessage(viewer.page, missed)).toBeVisible();
  expect(control.state.opened).toBeGreaterThan(2);
  const settled = polls;
  await clock.fastForward("20:00");
  await viewer.page.waitForTimeout(300);
  expect(polls).toBe(settled);

  // Sohbet temizlenir (sonraki testler boş sohbetle başlar).
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Sohbeti temizle" }).click();
  await expect(page.locator("[data-mod-feed] li")).toHaveCount(0);
  await expect(chatMessage(viewer.page, missed)).toHaveCount(0);
  expect(viewer.errors).toEqual([]);
  await viewer.context.close();
});

test("yayın bitirilince izleyiciye hemen bildirilir: sayaç ve sohbet kapanır, yeniden bağlanılmaz", async ({
  page,
  browser,
}, testInfo) => {
  await signInAdmin(page, testInfo);
  const viewer = await newViewer(browser);
  let sockets = 0;
  viewer.page.on("websocket", () => {
    sockets += 1;
  });
  await openChat(viewer);
  const id = await viewer.page.locator("[data-live-page]").getAttribute("data-live");
  expect(Number(id)).toBeGreaterThan(0);
  const record = `/yonetim/icerik/canli-yayinlar/${id}`;

  await page.goto(record);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Yayını bitir" }).click();
  await expect(page.locator(".flash")).toContainText("Yayın bitirildi.");
  try {
    await expect(viewer.page.locator('[data-chat-note="ended"]')).toHaveText("Yayın sona erdi; sohbet kapandı.");
    await expect(viewer.page.locator(".live-status")).toContainText("Yayın sona erdi.");
    await expect(viewer.page.locator(".live-status .countdown")).toBeHidden();
    await expect(viewer.page.locator("[data-chat-join]")).toBeHidden();
    await expect(viewer.page.locator("[data-chat-status]")).toBeHidden();
    await expectNoHorizontalOverflow(viewer.page);
    // Bitmiş yayının sohbetine yeniden bağlanılmaz.
    await viewer.page.waitForTimeout(2500);
    expect(sockets).toBe(1);
  } finally {
    // Sonraki testler için yayın yeniden planlanır.
    await page.goto(record);
    await page.locator('select[name="status"]').selectOption("planned");
    await page.getByRole("button", { name: "Değişiklikleri kaydet" }).click();
    await expect(page.locator(".flash")).toContainText("Değişiklikler kaydedildi.");
  }

  await viewer.page.reload();
  await expect(viewer.page.locator("[data-chat-join]")).toBeVisible();
  await expect(viewer.page.locator(".live-status [data-live-state]")).toHaveAttribute("data-live-state", "planned");
  expect(viewer.errors).toEqual([]);
  await viewer.context.close();
});

test.describe("betik kapalıyken", () => {
  test.use({ javaScriptEnabled: false });

  test("sohbetin yerinde JavaScript'in açılması gerektiğini söyleyen not görünür", async ({ page }) => {
    await page.goto("/canli-yayin");
    const chat = page.locator("[data-chat]");
    await expect(chat.locator("h2")).toHaveText("Sohbet");
    // Not <noscript> içindedir: Playwright üst öğenin metninde <noscript>'i saymaz, not ayrıca denetlenir.
    const note = chat.locator("noscript .chat__note");
    await expect(note).toBeVisible();
    await expect(note).toHaveText("Sohbeti görmek ve sohbete yazmak için tarayıcında JavaScript açık olmalı.");
    await expect(chat.locator("[data-chat-join]")).toBeHidden();
    await expect(chat.locator("[data-chat-compose]")).toBeHidden();
    await expect(chat.locator(".chat__rules summary")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
