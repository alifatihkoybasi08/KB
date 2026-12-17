// Canlı sohbet, gerçek tarayıcıda (masaüstü ve mobil): izleyicinin takma adla katılması, onaylı ve herkese açık
// modlar, panelden moderasyon (onay, yönetici mesajı, mod değişikliği, silme, engelleme, temizleme), bağlantı
// kopunca kaçırılan mesajların gelmesi, bağlıyken durum sorgusunun durması, panelin bağlanamayınca nedenini yazması,
// yayının bitmesi ve betik kapalıyken görünen not.
//
// Testler örnek verideki yayının sohbetini kullanır (seed/canli-yayin.json: "Yönetici Onaylı Paylaşım", 10 saniye
// yavaş mod). Her test değiştirdiğini geri alır: mod ve yavaş mod eski hâline döner, sohbet temizlenir. Biten yayın
// yeniden açılamadığı için yayının bitmesi testi kendi yayınını ekler, bitirir ve siler. Böylece mobil proje (ve
// sonraki testler) aynı yayınla temiz başlar. Takma adlar proje başına ayrıdır: bir takma ad aynı sohbette 24 saat
// başkasına verilmez. Testler YouTube'a bağlanmaz.
import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import {
  chatMessage,
  expectNoHorizontalOverflow,
  istanbulInput,
  join,
  newViewer,
  nick,
  openChat,
  openModeration,
  openViewer,
  setMode,
  signInAdmin,
  type Viewer,
  watchErrors,
} from "./support.ts";

const SOCKET = /\/api\/canli-yayin\/sohbet\?/;
const ADMIN_SOCKET = /\/yonetim\/canli-sohbet\/\d+\/baglan$/;
const STATUS_API = /\/api\/canli-yayin\/durum\?/;

async function write(viewer: Viewer, text: string): Promise<void> {
  await viewer.page.locator("#sohbet-mesaj").fill(text);
  await viewer.page.locator("[data-chat-compose]").getByRole("button", { name: "Gönder" }).click();
  await expect(viewer.page.locator("#sohbet-mesaj")).toHaveValue("");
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

test("ağdan ya da tarayıcıdan çok bağlantı varsa nedenini yazar, birkaç dakikada bir dener; yer açılınca bağlanır", async ({
  browser,
}) => {
  const viewer = await newViewer(browser);
  // Oda bağlantı sınırı doluyken bağlantıyı kabul edip nedenini bildiren kodla kapatır (src/chat/room.ts).
  const state = { crowded: 4001 as number | null, opened: 0, current: null as WebSocketRoute | null };
  await viewer.page.routeWebSocket(SOCKET, (ws) => {
    state.opened += 1;
    if (state.crowded !== null) {
      void ws.close({ code: state.crowded, reason: "Çok fazla bağlantı var" });
      return;
    }
    ws.connectToServer();
    state.current = ws;
  });
  const clock = viewer.page.clock;
  await clock.install();
  await viewer.page.goto("/canli-yayin");
  const status = viewer.page.locator("[data-chat-status]");
  await expect(status).toHaveText(
    "Bu internet bağlantısından (okul, yurt ya da operatör ağı) sohbete çok kişi bağlı. Yayın oynamaya devam eder; sohbete bağlanmak birkaç dakika içinde yeniden denenecek.",
  );
  expect(state.opened).toBe(1);
  // Kopan bağlantı bir saniye içinde yeniden denenirdi; sınır doluyken en az yarım dakika beklenir.
  await clock.fastForward("00:29");
  await viewer.page.waitForTimeout(300);
  expect(state.opened).toBe(1);
  // Yer açılınca bir sonraki denemede bağlanır, neden kalkar.
  state.crowded = null;
  await clock.fastForward("00:32");
  await expect(viewer.page.locator("[data-chat]")).toHaveAttribute("data-chat-open", "");
  await expect(status).toBeHidden();
  expect(state.opened).toBe(2);

  // Aynı tarayıcıda sohbet çok sekmede açıksa: neden sekmeler.
  state.crowded = 4002;
  await state.current?.close({ code: 4002, reason: "Çok fazla bağlantı var" });
  await expect(status).toHaveText(
    "Bu yayının sohbeti bu tarayıcının başka sekmelerinde de açık. Onlardan birini kapatıp bu sekmeye dönünce sohbet burada açılır.",
  );
  await clock.fastForward("00:29");
  await viewer.page.waitForTimeout(300);
  expect(state.opened).toBe(2);
  state.crowded = null;
  await clock.fastForward("00:32");
  await expect(status).toBeHidden();
  expect(state.opened).toBe(3);
  expect(viewer.errors).toEqual([]);
  await viewer.context.close();
});

test("panelin canlı bağlantısı kurulamazsa nedeni yazılır: internet yok, bağlantı engelli ya da oturum bitti", async ({
  page,
}, testInfo) => {
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await signInAdmin(page, testInfo);
  // Yönetim ekranının bağlantısının arasına girilir: engelliyken bağlantı açılır açılmaz kapanır (bir ağın ya da
  // eklentinin WebSocket'i engellemesi gibi). Nedeni soran sıradan istek engellenmez, sunucuya gider.
  const state = { blocked: true, opened: 0, current: null as WebSocketRoute | null };
  await page.routeWebSocket(ADMIN_SOCKET, (ws) => {
    state.opened += 1;
    if (state.blocked) {
      void ws.close({ code: 1006 });
      return;
    }
    ws.connectToServer();
    state.current = ws;
  });
  const clock = page.clock;
  await clock.install();
  await page.goto("/yonetim/canli-sohbet");
  await expect(page).toHaveURL(/\/yonetim\/canli-sohbet\/\d+$/);
  const status = page.locator("[data-mod-status]");
  /** Sayfanın saatini adım adım ilerletir (bağlantı yeniden denenir) ve durum satırı bu yazıya gelince durur. */
  async function advanceUntil(expected: string | RegExp): Promise<void> {
    const line = expect.poll(
      async () => {
        await clock.fastForward(1000);
        return (await status.textContent()) ?? "";
      },
      { intervals: [100], timeout: 30_000 },
    );
    if (typeof expected === "string") await line.toBe(expected);
    else await line.toMatch(expected);
  }

  // İlk denemeler sessizce yinelenir; dördüncüden sonra neden sorulur. İnternet yoksa istek de gitmez.
  await expect.poll(() => state.opened).toBe(1);
  await expect(status).toHaveText("Canlı bağlantı kuruluyor…");
  await page.context().setOffline(true);
  await advanceUntil(
    "Sunucuya ulaşılamıyor; ekran güncellenmiyor. İnternet bağlantınızı denetleyin; bağlantı gelince ekran kendiliğinden eşitlenir.",
  );
  expect(state.opened).toBeGreaterThanOrEqual(5);

  // İnternet gelir ama bağlantı hâlâ engelli: sunucu oturumun açık olduğunu söyler (426), neden ona göre değişir.
  await page.context().setOffline(false);
  await advanceUntil(
    "Canlı bağlantı kurulamıyor; ekran kendiliğinden güncellenmiyor. Oturumunuz açık: bağlantıyı bu ağ ya da tarayıcıdaki bir eklenti engelliyor olabilir. Başka bir ağdan deneyin; o zamana kadar güncel hâli görmek için sayfayı yenileyin.",
  );

  // Engel kalkınca bir sonraki denemede bağlanır.
  state.blocked = false;
  await advanceUntil(/^Bağlı izleyici: \d+$/);

  // Bağlıyken oturum biter, bağlantı kopar: yeniden bağlanılamaz, yeniden giriş yapılması söylenir.
  await page.context().clearCookies();
  state.blocked = true;
  await state.current?.close({ code: 1012, reason: "Sunucu yeniden başlıyor" });
  await expect(status).toHaveText("Bağlantı koptu; yeniden bağlanılıyor. Bu sırada ekran güncellenmez.");
  await advanceUntil("Oturumunuzun süresi dolmuş; ekran güncellenmiyor. Sayfayı yenileyip yeniden giriş yapın.");
  expect(crashes).toEqual([]);
});

test("yayın bitirilince izleyiciye hemen bildirilir: sayaç ve sohbet kapanır, yeniden bağlanılmaz", async ({
  page,
  browser,
}, testInfo) => {
  await signInAdmin(page, testInfo);
  // Biten yayın yeniden açılamaz; örnek verideki yayın sonraki testler için planlı kalmalı. Test kendi yayınını ekler
  // (örnek yayından önce başladığı için yayın sayfasında o görünür), onu bitirir ve sonunda siler.
  await page.goto("/yonetim/icerik/canli-yayinlar/yeni");
  await page.locator('input[name="title"]').fill(`Bitecek yayın ${testInfo.project.name}`);
  await page.locator('input[name="source_id"]').fill("https://www.youtube.com/live/jfKfPfyJRdk");
  await page.locator('input[name="starts_at"]').fill(istanbulInput(60 * 60 * 1000));
  await page.getByRole("button", { name: "Canlı yayın ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Canlı yayın eklendi.");
  const record = new URL(page.url()).pathname;
  expect(record).toMatch(/^\/yonetim\/icerik\/canli-yayinlar\/\d+$/);
  const id = record.slice(record.lastIndexOf("/") + 1);

  const viewer = await newViewer(browser);
  try {
    let sockets = 0;
    viewer.page.on("websocket", () => {
      sockets += 1;
    });
    await openChat(viewer);
    await expect(viewer.page.locator("[data-live-page]")).toHaveAttribute("data-live", id);

    await page.goto(record);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Yayını bitir" }).click();
    await expect(page.locator(".flash")).toContainText("Yayın bitirildi.");
    await expect(viewer.page.locator('[data-chat-note="ended"]')).toHaveText("Yayın sona erdi; sohbet kapandı.");
    await expect(viewer.page.locator(".live-status")).toContainText("Yayın sona erdi.");
    await expect(viewer.page.locator(".live-status .countdown")).toBeHidden();
    await expect(viewer.page.locator("[data-chat-join]")).toBeHidden();
    await expect(viewer.page.locator("[data-chat-status]")).toBeHidden();
    await expectNoHorizontalOverflow(viewer.page);
    // Bitmiş yayının sohbetine yeniden bağlanılmaz.
    await viewer.page.waitForTimeout(2500);
    expect(sockets).toBe(1);

    // Biten yayın sitede görünmez: sayfa yenilenince sıradaki planlı yayın (örnek verideki) ve onun sohbeti gelir.
    await viewer.page.reload();
    await expect(viewer.page.locator("[data-live-page]")).not.toHaveAttribute("data-live", id);
    await expect(viewer.page.locator("[data-chat-join]")).toBeVisible();
    await expect(viewer.page.locator(".live-status [data-live-state]")).toHaveAttribute("data-live-state", "planned");
    expect(viewer.errors).toEqual([]);

    // Panelde biten yayının durumu geri çevrilemez: formda yalnız "Bitti" seçilebilir.
    await page.goto(record);
    await expect(page.locator('select[name="status"] option')).toHaveText(["Bitti"]);
  } finally {
    await viewer.context.close();
    await page.goto(record);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
    await expect(page.locator(".flash")).toContainText("silindi.");
  }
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
