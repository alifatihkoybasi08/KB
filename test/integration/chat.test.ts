// Canlı sohbet: bağlantı ve katılım uçları, sohbet odası (Durable Object) üzerinden mesaj akışı, modlar, filtre ve
// sınırlar, panelden moderasyon, yayının bitmesi ve silinmesi, oda uykudan uyanınca süreklilik ve kişisel
// verilerin 24 saat dolmadan silinmesi. Bağlantılar gerçek WebSocket'tir; ağ kullanılmaz.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChatRoom } from "../../src/chat/room.ts";
import { type AppConfig, loadConfig } from "../../src/config.ts";
import { createChatTicket } from "../../src/lib/chat-ticket.ts";
import { hmacHex } from "../../src/lib/crypto.ts";
import { DEVICE_COOKIE } from "../../src/lib/forms.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { chatRoom, refreshChatRooms } from "../../src/services/chat.ts";
import { pollLiveStreams } from "../../src/services/live.ts";
import {
  CHAT_CLOSE_DEVICE_FULL,
  CHAT_CLOSE_ENDED,
  CHAT_CLOSE_NETWORK_FULL,
  CHAT_CLOSE_POLICY,
  CHAT_ERROR_MESSAGES,
  CHAT_JOIN_PATH,
  CHAT_PING,
  CHAT_PONG,
  CHAT_RETENTION_MS,
  type ServerFrame,
} from "../../src/shared/chat.ts";
import { LIMITS } from "../../src/shared/limits.ts";
import { LIVE_MAX_MS } from "../../src/shared/live.ts";
import {
  accept,
  adminSocket,
  connect,
  csrfOf,
  DAY,
  deviceOf,
  insertStream,
  joined,
  joinForm,
  MINUTE,
  moderate,
  post,
  refused,
  roomRows,
  roomTables,
  say,
  setExtraWords,
  settle,
  socketPath,
  type TestSocket,
  ticketFor,
  upgrade,
  waitFor,
} from "./chat-support.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

async function auditRows(): Promise<{ action: string; detail: string | null }[]> {
  const { results } = await env.DB.prepare(
    "SELECT action, detail FROM audit_log WHERE action LIKE 'live.chat%' ORDER BY id",
  ).all<{ action: string; detail: string | null }>();
  return results;
}

describe("sohbet bağlantısı", () => {
  it("yalnız WebSocket ile ve sitenin kendi sayfalarından açılır; yayın yoksa ya da bittiyse açılmaz", async () => {
    const id = await insertStream();
    const browser = new Browser();
    const plain = await browser.get(socketPath(id));
    expect(plain.status).toBe(426);
    expect(plain.headers.get("Upgrade")).toBe("websocket");
    expect((await upgrade(browser, socketPath(id), "https://baska-site.example")).status).toBe(403);
    expect((await upgrade(browser, socketPath(id), null)).status).toBe(403);
    expect((await upgrade(browser, socketPath("abc"))).status).toBe(422);
    expect((await upgrade(browser, socketPath(999))).status).toBe(404);
    const ended = await insertStream({ status: "ended" });
    expect((await upgrade(browser, socketPath(ended))).status).toBe(410);
    // Kimse bitirmese de başlangıcından 12 saat sonra yayın bitmiş sayılır.
    const stale = await insertStream({
      status: "planned",
      starts_at: new Date(Date.now() - LIVE_MAX_MS - MINUTE).toISOString(),
    });
    expect((await upgrade(browser, socketPath(stale))).status).toBe(410);
  });

  it("bağlanınca odanın durumu ve son mesajlar gelir; ping oda uyandırılmadan cevaplanır", async () => {
    const startsAt = new Date(Date.now() + DAY).toISOString();
    const id = await insertStream({
      status: "planned",
      starts_at: startsAt,
      chat_mode: "approval",
      slow_mode_seconds: 15,
    });
    const before = Date.now();
    const { socket, hello, history } = await connect(new Browser(), id);
    expect(hello).toMatchObject({
      role: "viewer",
      mode: "approval",
      slow: 15,
      status: "planned",
      startsAt,
      me: null,
      device: false,
      blocked: false,
      mine: [],
    });
    expect(hello.now).toBeGreaterThanOrEqual(before);
    // Yayın kaydının sürümü yalnız yönetim ekranına gider.
    expect(hello).not.toHaveProperty("version");
    expect(history.messages).toEqual([]);
    for (let i = 0; i < 30; i++) socket.send(CHAT_PING);
    await waitFor(() => socket.pongs === 30);
    expect(socket.closedWith).toBeNull();
  });

  it("bir tarayıcıdan bir yayına en çok 5 bağlantı açılır; fazlası nedenini bildiren kodla kapanır", async () => {
    const id = await insertStream();
    const viewer = new Browser();
    await ticketFor(viewer, id, "Ayşe");
    for (let i = 0; i < LIMITS.chat.connectionsPerDevice; i++) await connect(viewer, id);
    // HTTP hatası (429) tarayıcıya nedeni söylemez: bağlantı kabul edilip hemen bu kodla kapanır.
    const extra = accept(await upgrade(viewer, socketPath(id)));
    expect((await extra.closed).code).toBe(CHAT_CLOSE_DEVICE_FULL);
    expect(extra.raw).toEqual([]);
    // Başka bir tarayıcı etkilenmez.
    await connect(new Browser(), id);
  });

  it("bir ağdan bir yayına en çok 100 bağlantı açılır; fazlası nedenini bildiren kodla kapanır, yer açılınca bağlanır", async () => {
    const id = await insertStream();
    // Çerezsiz bağlantılar: yalnız ağ sınırı sayılır.
    const network = new Browser("203.0.113.30");
    const sockets: TestSocket[] = [];
    for (let i = 0; i < LIMITS.chat.connectionsPerIp; i++) sockets.push((await connect(network, id)).socket);
    const extra = accept(await upgrade(network, socketPath(id)));
    expect((await extra.closed).code).toBe(CHAT_CLOSE_NETWORK_FULL);
    expect(extra.raw).toEqual([]);
    // Reddedilen bağlantı sayılmaz; başka ağ etkilenmez.
    const other = await connect(new Browser("203.0.113.31"), id);
    expect(other.socket.closedWith).toBeNull();
    // Bir bağlantı kapanınca yer açılır.
    sockets[0]?.ws.close(1000, "Sekme kapandı");
    let reopened: TestSocket | null = null;
    for (let i = 0; i < 50 && !reopened; i++) {
      const socket = accept(await upgrade(network, socketPath(id)));
      const result = await Promise.race([socket.next("hello").then(() => "open"), socket.closed.then(() => "closed")]);
      if (result === "open") reopened = socket;
      else await settle(20);
    }
    expect(reopened).not.toBeNull();
  });

  it("ağ sınırı panelden değişir (Ayarlar → Canlı sohbet); açık odaya hemen yansır, bağlı izleyici koparılmaz", async () => {
    const id = await insertStream();
    const network = new Browser("203.0.113.40");
    const join = async (count: number) => {
      const sockets: TestSocket[] = [];
      for (let i = 0; i < count; i++) sockets.push((await connect(network, id)).socket);
      return sockets;
    };
    const refusedConnection = async () => (await accept(await upgrade(network, socketPath(id))).closed).code;
    const first = await join(LIMITS.chat.connectionsPerIpMin + 1);

    const admin = await signedInAdmin();
    const save = async (value: string) => {
      const page = await (await admin.get("/yonetim/ayarlar")).text();
      const section = page.slice(page.indexOf('id="form-sohbet"'));
      const form = new FormData();
      form.set("_csrf", hiddenValue(page, "_csrf"));
      form.set("surum", /name="surum" value="([^"]*)"/.exec(section)?.[1] ?? "");
      form.set("connectionsPerIp", value);
      return admin.post("/yonetim/ayarlar/sohbet", form);
    };
    // İlk değer kutuda durur; sınır dışındaki değer yazılmaz.
    const page = await (await admin.get("/yonetim/ayarlar")).text();
    expect(page).toMatch(/<input[^>]*name="connectionsPerIp"[^>]*value="100"/);
    for (const value of [LIMITS.chat.connectionsPerIpMin - 1, LIMITS.chat.connectionsPerIpMax + 1]) {
      const invalid = await save(String(value));
      expect(invalid.status, String(value)).toBe(422);
      expect(await invalid.text()).toContain("20 ile 500 arasında bir sayı yazın.");
    }
    expect(await env.DB.prepare("SELECT value FROM settings WHERE key = 'chatRoom'").first()).toBeNull();

    // 21 kişi bağlıyken sınır 20'ye inince: yeni bağlantı reddedilir, bağlı olanlar kalır.
    expect((await save("20")).status).toBe(303);
    expect(await refusedConnection()).toBe(CHAT_CLOSE_NETWORK_FULL);
    await settle(50);
    expect(first.filter((socket) => socket.closedWith !== null)).toEqual([]);
    // Başka ağ etkilenmez.
    expect((await connect(new Browser("203.0.113.41"), id)).socket.closedWith).toBeNull();

    // Sınır yükselince yeni bağlantılar hemen kabul edilir.
    expect((await save("23")).status).toBe(303);
    await join(2);
    expect(await refusedConnection()).toBe(CHAT_CLOSE_NETWORK_FULL);
    const saved = await env.DB.prepare("SELECT value FROM settings WHERE key = 'chatRoom'").first<{ value: string }>();
    expect(JSON.parse(saved?.value ?? "{}")).toEqual({ connectionsPerIp: 23 });
  });

  it("çok büyük ya da çok sık çerçeve gönderen bağlantı kapatılır", async () => {
    const id = await insertStream();
    const big = await connect(new Browser("203.0.113.21"), id);
    big.socket.send("x".repeat(LIMITS.chat.frameMax + 1));
    expect((await big.socket.closed).code).toBe(CHAT_CLOSE_POLICY);

    const flood = await connect(new Browser("203.0.113.22"), id);
    for (let i = 0; i <= LIMITS.chat.framesPer10s; i++) flood.socket.send('{"t":"bilinmeyen"}');
    expect((await flood.socket.closed).code).toBe(CHAT_CLOSE_POLICY);
  });
});

describe("takma adla katılım", () => {
  it("uygun adla katılan cihaz kısa ömürlü bilet ve cihaz çerezi alır; bütün sekmeleri aynı adla yazar", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const viewer = new Browser("203.0.113.31");
    const response = await viewer.post(CHAT_JOIN_PATH, joinForm(id, "  Ayşe   K "));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as { ticket: string; nick: string };
    expect(body.nick).toBe("Ayşe K");
    expect(body.ticket).toMatch(/^[\w-]+\.[\w-]+$/);
    const cookie = response.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(`${DEVICE_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");

    const tab1 = await connect(viewer, id);
    const tab2 = await connect(viewer, id);
    expect(tab1.hello).toMatchObject({ device: true, me: null });
    tab1.socket.send({ t: "join", ticket: body.ticket });
    expect((await tab1.socket.next("joined")).nick).toBe("Ayşe K");
    expect((await tab2.socket.next("joined")).nick).toBe("Ayşe K");
    // Yeniden bağlanan sekme adı hatırlar.
    expect((await connect(viewer, id)).hello.me).toBe("Ayşe K");
  });

  it("ayrılmış, bağlantılı, kurala uymayan ya da uygunsuz ad reddedilir; çerez yazılmaz", async () => {
    await setExtraWords(["+zırzop"]);
    const id = await insertStream({ chat_mode: "approval" });
    const viewer = new Browser();
    const cases: [string, string][] = [
      ["Kadir Hoca", "yöneticiye ayrılmış"],
      ["H0ca", "yöneticiye ayrılmış"],
      ["admin42", "yöneticiye ayrılmış"],
      ["Yönetici", "yöneticiye ayrılmış"],
      [DEFAULT_SETTINGS.site.name, "yöneticiye ayrılmış"],
      ["ali.com", "bağlantı"],
      ["A", "en az"],
      ["Ali!", "yalnız Latin harfleri"],
      // Başka alfabelerin benzer harfleriyle (Kiril К, Yunan Η) ayrılmış ad taklit edilemez.
      ["\u041Aadir Hoca", "yalnız Latin harfleri"],
      ["Kadir \u0397oca", "yalnız Latin harfleri"],
      ["zırzopçu", "uygun olmayan"],
    ];
    for (const [nickname, expected] of cases) {
      const response = await viewer.post(CHAT_JOIN_PATH, joinForm(id, nickname));
      expect(response.status, nickname).toBe(422);
      const body = (await response.json()) as { errors?: Record<string, string> };
      expect(body.errors?.takma_ad, nickname).toContain(expected);
    }
    expect(viewer.cookies.has(DEVICE_COOKIE)).toBe(false);
  });

  it("bot doğrulaması açıkken belirteçsiz katılım reddedilir; ad sorunu doğrulamadan önce söylenir", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const viewer = new Browser();
    viewer.envOverride = { TURNSTILE_MODE: "test" };
    const missing = await viewer.post(CHAT_JOIN_PATH, joinForm(id, "Ayşe"));
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { errors?: Record<string, string> }).errors?.dogrulama).toBeTruthy();
    const reserved = await viewer.post(CHAT_JOIN_PATH, joinForm(id, "Hoca"));
    expect(reserved.status).toBe(422);
    expect(viewer.cookies.has(DEVICE_COOKIE)).toBe(false);
  });

  it("yorum kapalı ve yalnız yönetici modunda, bitmiş ya da olmayan yayında katılınamaz", async () => {
    const viewer = new Browser();
    const closed = await viewer.post(CHAT_JOIN_PATH, joinForm(await insertStream({ chat_mode: "closed" }), "Ayşe"));
    expect(closed.status).toBe(409);
    expect(((await closed.json()) as { detail: string }).detail).toBe(DEFAULT_SETTINGS.chat.closedText);
    const admins = await viewer.post(CHAT_JOIN_PATH, joinForm(await insertStream({ chat_mode: "admins" }), "Ayşe"));
    expect(admins.status).toBe(409);
    expect(((await admins.json()) as { detail: string }).detail).toBe(DEFAULT_SETTINGS.chat.adminsText);
    expect((await viewer.post(CHAT_JOIN_PATH, joinForm(await insertStream({ status: "ended" }), "Ayşe"))).status).toBe(
      410,
    );
    expect((await viewer.post(CHAT_JOIN_PATH, joinForm(999, "Ayşe"))).status).toBe(404);
    const bad = new FormData();
    bad.set("yayin", "1; DROP");
    bad.set("takma_ad", "Ayşe");
    expect((await viewer.post(CHAT_JOIN_PATH, bad)).status).toBe(422);
  });

  it("bilet yalnız kendi yayını ve cihazı için, süresi içinde geçer; bir ad odada tek cihaza aittir", async () => {
    const id = await insertStream();
    const other = await insertStream();
    const a = new Browser("203.0.113.41");
    const b = new Browser("203.0.113.42");
    const ticketA = await ticketFor(a, id, "Ali Veli");
    await joined(a, id, "Ali Veli");
    const sb = await connect(b, id);
    expect(sb.hello.device).toBe(false);
    // Çerezsiz bağlantı katılamaz.
    sb.socket.send({ t: "join", ticket: ticketA });
    expect((await sb.socket.next("error")).code).toBe("device");

    const ticketB = await ticketFor(b, id, "ali.veli");
    const withCookie = await connect(b, id);
    // Aynı adın başka yazımı başka cihaza verilmez.
    withCookie.socket.send({ t: "join", ticket: ticketB });
    expect((await withCookie.socket.next("error")).code).toBe("taken");
    // Başka cihazın bileti, başka yayının bileti, süresi dolmuş ya da bozuk bilet geçmez.
    withCookie.socket.send({ t: "join", ticket: ticketA });
    expect((await withCookie.socket.next("error")).code).toBe("ticket");
    withCookie.socket.send({ t: "join", ticket: await ticketFor(b, other, "Mehmet") });
    expect((await withCookie.socket.next("error")).code).toBe("ticket");
    const device = await deviceOf(b);
    const expired = await createChatTicket(
      env.HASH_SECRET,
      { streamId: id, deviceHash: device, nickname: "Mehmet" },
      Date.now() - LIMITS.chat.ticketMs - 1,
    );
    withCookie.socket.send({ t: "join", ticket: expired });
    expect((await withCookie.socket.next("error")).code).toBe("ticket");
    withCookie.socket.send({ t: "join", ticket: `${ticketB}x` });
    expect((await withCookie.socket.next("error")).code).toBe("ticket");
    // Geçerli bir biletle katılır.
    const fresh = await createChatTicket(env.HASH_SECRET, { streamId: id, deviceHash: device, nickname: "Mehmet" });
    withCookie.socket.send({ t: "join", ticket: fresh });
    expect((await withCookie.socket.next("joined")).nick).toBe("Mehmet");
  });
});

describe("mesajlar ve modlar", () => {
  it("herkese açık modda kurallardan geçen mesaj hemen herkese gider; yeni bağlanan son mesajları alır", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const writer = await joined(new Browser("203.0.113.51"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.52"), id);
    const c = say(writer.socket, "  Merhaba \n  hocam  ");
    const ack = await writer.socket.next("ack", (frame) => frame.c === c);
    expect(ack.pending).toBe(false);
    const received = await reader.socket.next("msg");
    expect(received.m).toEqual({ id: ack.id, q: 1, n: "Ayşe", b: "Merhaba hocam", at: expect.any(Number) });
    expect((await writer.socket.next("msg")).m.id).toBe(ack.id);
    // Bir mesaj bir kez JSON'a çevrilir: herkese aynı metin gider.
    const text = reader.socket.raw.at(-1) ?? "";
    expect(writer.socket.raw).toContain(text);

    const late = await connect(new Browser("203.0.113.53"), id);
    expect(late.history.messages.map((message) => message.b)).toEqual(["Merhaba hocam"]);
  });

  it("bağlantı kopup geri gelince arada gelen mesajlar eklenir, arada silinenler gelmez", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writer = await joined(new Browser("203.0.113.54"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.55"), id);
    const first = await post(writer.socket, "Birinci");
    await reader.socket.next("msg");
    reader.socket.close();
    await post(writer.socket, "İkinci");
    const third = await post(writer.socket, "Üçüncü");
    expect(third.pending).toBe(false);
    const removed = await moderate(admin, id, "sil", { mesaj: String(first.id) }, { csrf });
    expect(removed.status).toBe(200);
    const back = await connect(new Browser("203.0.113.55"), id);
    expect(back.history.messages.map((message) => message.b)).toEqual(["İkinci", "Üçüncü"]);
  });

  it("onaylı modda mesaj kuyruğa düşer: yazan “onay bekliyor” görür, onaylanınca herkese görünür", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.61"), id, "Ayşe");
    const otherTab = await connect(writer.browser, id);
    const reader = await connect(new Browser("203.0.113.62"), id);

    const c = say(writer.socket, "Paragraf sorusu soracağım");
    const ack = await writer.socket.next("ack", (frame) => frame.c === c);
    expect(ack.pending).toBe(true);
    expect((await writer.socket.next("mine")).m).toMatchObject({
      id: ack.id,
      n: "Ayşe",
      b: "Paragraf sorusu soracağım",
    });
    expect((await otherTab.socket.next("mine")).m.id).toBe(ack.id);
    const pending = await mod.socket.next("pending");
    expect(pending.m).toMatchObject({ id: ack.id, n: "Ayşe" });
    expect(pending.m.q).toBeUndefined();
    await reader.socket.none("msg");
    // Yeniden bağlanan yazar, onay bekleyen mesajını görmeye devam eder.
    expect((await connect(writer.browser, id)).hello.mine.map((message) => message.id)).toEqual([ack.id]);

    const approved = await moderate(admin, id, "onayla", { mesaj: String(ack.id) }, { csrf });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({ ok: true, kind: "success" });
    expect((await reader.socket.next("msg")).m).toMatchObject({ id: ack.id, q: 1, b: "Paragraf sorusu soracağım" });
    expect((await writer.socket.next("msg")).m.id).toBe(ack.id);
    expect((await mod.socket.next("resolved")).ids).toEqual([ack.id]);
    expect((await mod.socket.next("msg")).m.id).toBe(ack.id);
    // İkinci onay bir şey yapmaz, uyarı döner.
    const twice = await moderate(admin, id, "onayla", { mesaj: String(ack.id) }, { csrf });
    expect(await twice.json()).toMatchObject({ ok: true, kind: "warning" });
  });

  it("onaylı modda bir cihazın en çok üç mesajı onay bekler; biri onaylanınca yenisi yazılır", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writer = await joined(new Browser("203.0.113.63"), id, "Elif");
    const other = await joined(new Browser("203.0.113.64"), id, "Deniz");
    const acks: number[] = [];
    for (const text of ["Birinci", "İkinci", "Üçüncü"]) {
      const c = say(writer.socket, text);
      const ack = await writer.socket.next("ack", (frame) => frame.c === c);
      expect(ack.pending).toBe(true);
      acks.push(ack.id);
    }
    const c = say(writer.socket, "Dördüncü");
    const refused = await writer.socket.next("error", (frame) => frame.c === c);
    expect(refused.code).toBe("waiting");
    expect(CHAT_ERROR_MESSAGES.waiting).toContain("3 mesajın var");
    // Başka bir cihaz bu sınırdan etkilenmez.
    const otherC = say(other.socket, "Benim sorum");
    expect((await other.socket.next("ack", (frame) => frame.c === otherC)).pending).toBe(true);

    expect((await moderate(admin, id, "onayla", { mesaj: String(acks[0]) }, { csrf })).status).toBe(200);
    const again = say(writer.socket, "Dördüncü");
    expect((await writer.socket.next("ack", (frame) => frame.c === again)).pending).toBe(true);
  });

  it("reddedilen mesaj silinir; yalnız yazanı “onaylanmadı” görür", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.63"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.64"), id);
    const ack = await post(writer.socket, "Bir soru");
    await mod.socket.next("pending");
    const rejected = await moderate(admin, id, "reddet", { mesaj: String(ack.id) }, { csrf });
    expect(await rejected.json()).toMatchObject({ ok: true, message: "Mesaj reddedildi." });
    expect((await writer.socket.next("rejected")).id).toBe(ack.id);
    expect((await mod.socket.next("resolved")).ids).toEqual([ack.id]);
    await reader.socket.none("rejected");
    await reader.socket.none("msg");
    expect(await roomRows(id, "SELECT id FROM messages")).toEqual([]);
  });

  it("yalnız yönetici modunda izleyici yazamaz; yönetici rozetle yazar", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writer = await joined(new Browser("203.0.113.65"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.66"), id);
    await env.DB.prepare("UPDATE live_streams SET chat_mode = 'admins', updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), id)
      .run();
    await refreshChatRooms(env, [id]);
    const mode = await reader.socket.next("mode");
    expect(mode).toEqual({ t: "mode", mode: "admins", slow: 0 });
    expect(await refused(writer.socket, "Merhaba")).toMatchObject({ code: "admins" });

    const written = await moderate(admin, id, "yaz", { mesaj: "Birazdan başlıyoruz" }, { csrf });
    expect(await written.json()).toMatchObject({ ok: true });
    expect((await reader.socket.next("msg")).m).toMatchObject({
      n: DEFAULT_SETTINGS.chat.adminName,
      b: "Birazdan başlıyoruz",
      a: 1,
    });
    // Yönetici mesajını yazan engellenemez.
    const adminMessage = (await roomRows(id, "SELECT id FROM messages WHERE admin = 1"))[0]?.id;
    const block = await moderate(admin, id, "engelle", { mesaj: String(adminMessage) }, { csrf });
    expect(block.status).toBe(422);
    expect(await block.json()).toMatchObject({ ok: false, message: "Yönetici mesajını yazan engellenemez." });
  });

  it("yorum kapalıyken izleyici de yönetici de yazamaz", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writer = await joined(new Browser("203.0.113.67"), id, "Ayşe");
    await env.DB.prepare("UPDATE live_streams SET chat_mode = 'closed' WHERE id = ?").bind(id).run();
    await refreshChatRooms(env, [id]);
    await writer.socket.next("mode", (frame) => frame.mode === "closed");
    expect(await refused(writer.socket, "Merhaba")).toMatchObject({ code: "closed" });
    const written = await moderate(admin, id, "yaz", { mesaj: "Deneme" }, { csrf });
    expect(written.status).toBe(422);
    expect(((await written.json()) as { message: string }).message).toContain("Yorum kapalı");
  });

  it("filtre, bağlantı yasağı ve uzunluk sınırı sunucuda uygulanır; panelde eklenen kelime hemen geçerli olur", async () => {
    await setExtraWords(["+zırzop"]);
    const id = await insertStream({ chat_mode: "open" });
    const writer = await joined(new Browser("203.0.113.71"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.72"), id);
    const cases: [string, string][] = [
      ["şuraya bak bit.ly/abc", "link"],
      ["bana yaz ali@ornek.com", "link"],
      ["www.ornek.com.tr", "link"],
      ["sen tam bir zırzopsun", "filter"],
      ["Z I R Z O P", "filter"],
      ["x".repeat(LIMITS.chat.messageMax + 1), "long"],
      ["  \n ", "empty"],
    ];
    for (const [text, code] of cases) {
      expect((await refused(writer.socket, text)).code, text).toBe(code);
    }
    await reader.socket.none("msg");

    // Panelden (Ayarlar → Yasaklı kelimeler) eklenen kelime açık sohbete hemen yansır.
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/ayarlar")).text();
    const section = page.slice(page.indexOf('id="form-moderasyon"'));
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(section)?.[1] ?? "");
    // "+kök" ekli halleri de yakalar; düz kelime yalnız kendisini yakalardı ("karaboğasın" geçerdi).
    form.set("extraWords", "+zırzop\n+karaboğa");
    const saved = await admin.post("/yonetim/ayarlar/moderasyon", form);
    expect(saved.status).toBe(303);
    expect((await refused(writer.socket, "sen bir karaboğasın")).code).toBe("filter");
  });

  it("yavaş mod ve cihaz başına dakikalık sınır", async () => {
    const slowId = await insertStream({ chat_mode: "open", slow_mode_seconds: 30 });
    const slow = await joined(new Browser("203.0.113.73"), slowId, "Ayşe");
    expect((await post(slow.socket, "Bir")).pending).toBe(false);
    const error = await refused(slow.socket, "İki");
    expect(error.code).toBe("slow");
    expect(error.retry).toBeGreaterThan(0);
    expect(error.retry).toBeLessThanOrEqual(30);

    const id = await insertStream({ chat_mode: "open" });
    const fast = await joined(new Browser("203.0.113.74"), id, "Mehmet");
    for (let i = 0; i < LIMITS.chat.perDevicePerMinute; i++) {
      const ack = await post(fast.socket, `Mesaj ${i}`);
      expect(ack.pending).toBe(false);
    }
    const over = say(fast.socket, "Bir tane daha");
    const rate = await fast.socket.next("error", (frame) => frame.c === over);
    expect(rate.code).toBe("rate");
    expect(rate.retry).toBeGreaterThan(0);
    expect(rate.retry).toBeLessThanOrEqual(60);
  });
});

describe("yazma hatası", () => {
  it("yazılamayan mesaj ve katılım (ör. günlük yazma sınırı dolunca) hemen bildirilir; yarım kayıt kalmaz", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const writer = await joined(new Browser("203.0.113.61"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.62"), id);
    const stub = chatRoom(env, id);
    // Cihazın sınır sayacı ve katılım yazılamaz: aynı işlemdeki mesaj da yazılmamalı.
    const restore = await runInDurableObject(stub, (_instance: ChatRoom, state) => {
      const sql = state.storage.sql;
      const original = sql.exec;
      const failing = function (this: SqlStorage, query: string, ...bindings: SqlStorageValue[]) {
        if (/^\s*(UPDATE|INSERT INTO) members/.test(query)) throw new Error("Günlük yazma sınırı doldu (deneme).");
        return original.call(this, query, ...bindings);
      };
      Object.assign(sql, { exec: failing });
      return () => Object.assign(sql, { exec: original });
    });
    try {
      expect((await refused(writer.socket, "Merhaba")).code).toBe("busy");
      expect(await roomRows(id, "SELECT id FROM messages")).toEqual([]);

      const other = new Browser("203.0.113.63");
      const ticket = await ticketFor(other, id, "Zeynep");
      const connection = await connect(other, id);
      connection.socket.send({ t: "join", ticket });
      expect((await connection.socket.next("error")).code).toBe("busy");
    } finally {
      await runInDurableObject(stub, () => restore());
    }
    await reader.socket.none("msg");
    expect(reader.socket.closedWith).toBeNull();
    expect(writer.socket.closedWith).toBeNull();
    // Yazma yeniden mümkün olunca sohbet kaldığı yerden sürer.
    const ack = await post(writer.socket, "Şimdi oldu");
    expect((await reader.socket.next("msg")).m.id).toBe(ack.id);
  });
});

describe("panelden moderasyon", () => {
  it("silinen mesaj herkesin ekranından kalkar; işlem kaydına mesaj ya da takma ad yazılmaz", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writer = await joined(new Browser("203.0.113.81"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.82"), id);
    const ack = await post(writer.socket, "Silinecek mesaj");
    await reader.socket.next("msg");
    const removed = await moderate(admin, id, "sil", { mesaj: String(ack.id) }, { csrf });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true, kind: "success", message: "Mesaj silindi." });
    expect((await reader.socket.next("del")).ids).toEqual([ack.id]);
    const audit = await auditRows();
    expect(audit.map((row) => row.action)).toEqual(["live.chat_delete"]);
    expect(JSON.stringify(audit)).not.toContain("Ayşe");
    expect(JSON.stringify(audit)).not.toContain("Silinecek");
    // Betiksiz form: yönlendirme ve bildirim.
    const again = await moderate(admin, id, "sil", { mesaj: String(ack.id) }, { csrf, json: false });
    expect(again.status).toBe(303);
    expect(again.headers.get("Location")).toBe(`/yonetim/canli-sohbet/${id}`);
    // Güvenlik belirteci olmadan işlem yapılmaz.
    expect((await moderate(admin, id, "sil", { mesaj: String(ack.id) }, { csrf: "sahte" })).status).toBe(403);
  });

  it("engellenen izleyicinin bütün mesajları silinir, yazamaz ve yeniden katılamaz; engel kaldırılabilir", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.83"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.84"), id);
    const first = await post(writer.socket, "Bir");
    const second = await post(writer.socket, "İki");

    const blocked = await moderate(admin, id, "engelle", { mesaj: String(first.id) }, { csrf });
    expect(await blocked.json()).toMatchObject({ ok: true, message: "İzleyici engellendi; mesajları silindi." });
    expect((await reader.socket.next("del")).ids.sort((x, y) => x - y)).toEqual([first.id, second.id]);
    await writer.socket.next("blocked");
    const list = await mod.socket.next("blocks", (frame) => frame.blocks.length === 1);
    expect(list.blocks[0]).toMatchObject({ n: "Ayşe" });
    expect((await refused(writer.socket, "Üç")).code).toBe("blocked");
    const back = await connect(writer.browser, id);
    expect(back.hello.blocked).toBe(true);
    back.socket.send({ t: "join", ticket: await ticketFor(writer.browser, id, "Ayşe 2") });
    expect((await back.socket.next("error")).code).toBe("blocked");

    const blockId = list.blocks[0]?.id ?? 0;
    const unblocked = await moderate(admin, id, "engel-kaldir", { engel: String(blockId) }, { csrf });
    expect(await unblocked.json()).toMatchObject({ ok: true, message: "Engel kaldırıldı." });
    await writer.socket.next("unblocked");
    await mod.socket.next("blocks", (frame) => frame.blocks.length === 0);
    expect((await post(writer.socket, "Dört")).pending).toBe(false);
    expect((await auditRows()).map((row) => row.action)).toEqual(["live.chat_block", "live.chat_unblock"]);
  });

  it("sohbeti temizleme görünen ve onay bekleyen bütün mesajları siler", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.85"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.86"), id);
    const shown = await post(writer.socket, "Bir");
    await moderate(admin, id, "onayla", { mesaj: String(shown.id) }, { csrf });
    await reader.socket.next("msg");
    await post(writer.socket, "İki");
    await mod.socket.next("pending", (frame) => frame.m.b === "İki");

    const cleared = await moderate(admin, id, "temizle", {}, { csrf });
    expect(await cleared.json()).toMatchObject({ ok: true, message: "Sohbet temizlendi (2 mesaj silindi)." });
    await reader.socket.next("clear");
    await mod.socket.next("clear");
    const fresh = await connect(new Browser("203.0.113.87"), id);
    expect(fresh.history.messages).toEqual([]);
    const snapshot = await chatRoom(env, id).snapshot(id);
    expect(snapshot.messages).toEqual([]);
    expect(snapshot.queue).toEqual([]);
    expect(await auditRows()).toEqual([{ action: "live.chat_clear", detail: expect.stringContaining('"removed":2') }]);
  });

  it("mod ve yavaş mod panelden anında değişir; araya başka değişiklik girdiyse kayıt yazılmaz", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const page = await (await admin.get(`/yonetim/canli-sohbet/${id}`)).text();
    const csrf = hiddenValue(page, "_csrf");
    // Sohbet ayarları formunun sürümü (ekranda soru setinin düğmelerinin de bir sürüm alanı var).
    const version = /name="surum" value="([^"]+)" data-mod-version/.exec(page)?.[1] ?? "";
    const mod = await adminSocket(admin, id);
    expect(mod.hello.version).toBe(version);
    const reader = await connect(new Browser("203.0.113.88"), id);

    const saved = await moderate(admin, id, "ayarlar", { mod: "open", yavas: "5", surum: version }, { csrf });
    expect(saved.status).toBe(200);
    const result = (await saved.json()) as { ok: boolean; version: string; mode: string; slow: number };
    expect(result).toMatchObject({ ok: true, mode: "open", slow: 5 });
    expect(result.version).not.toBe(version);
    expect(await reader.socket.next("mode")).toEqual({ t: "mode", mode: "open", slow: 5 });
    expect(await mod.socket.next("mode")).toEqual({ t: "mode", mode: "open", slow: 5, version: result.version });
    const row = await env.DB.prepare("SELECT chat_mode, slow_mode_seconds FROM live_streams WHERE id = ?")
      .bind(id)
      .first();
    expect(row).toEqual({ chat_mode: "open", slow_mode_seconds: 5 });

    // Eski sürümle: yazılmaz, güncel değerler döner (betikli ekran formu onlarla yeniler).
    const stale = await moderate(admin, id, "ayarlar", { mod: "closed", yavas: "0", surum: version }, { csrf });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ ok: false, version: result.version, mode: "open", slow: 5 });
    const staleForm = await moderate(
      admin,
      id,
      "ayarlar",
      { mod: "closed", yavas: "0", surum: version },
      {
        csrf,
        json: false,
      },
    );
    expect(staleForm.status).toBe(303);
    for (const fields of [
      { mod: "herkes", yavas: "0" },
      { mod: "open", yavas: "601" },
      { mod: "open", yavas: "-1" },
      { mod: "open", yavas: "abc" },
    ]) {
      const bad = await moderate(admin, id, "ayarlar", { ...fields, surum: result.version }, { csrf });
      expect(bad.status, JSON.stringify(fields)).toBe(422);
    }
    expect((await auditRows()).map((entry) => entry.action)).toEqual(["live.chat_settings"]);
  });

  it("yönetim ekranı odanın durumuyla çizilir; bağlantısı yalnız dinler ve izleyici sayısını alır", async () => {
    const admin = await signedInAdmin();
    const empty = await admin.get("/yonetim/canli-sohbet");
    expect(empty.status).toBe(200);
    expect(await empty.text()).toContain("Şu an planlanmış ya da süren bir canlı yayın yok.");

    const id = await insertStream({ chat_mode: "open" });
    const current = await admin.get("/yonetim/canli-sohbet");
    expect(current.status).toBe(302);
    expect(current.headers.get("Location")).toBe(`/yonetim/canli-sohbet/${id}`);
    const screen = await admin.get(`/yonetim/canli-sohbet/${id}`);
    expect(screen.status).toBe(200);
    expect(screen.headers.get("Content-Security-Policy")).toContain("connect-src 'self' ws://localhost:8787");
    const html = await screen.text();
    expect(html).toContain(`data-mod-socket="/yonetim/canli-sohbet/${id}/baglan"`);
    expect(html).toContain("Bağlı izleyici: 0");

    // Panel oturumu olmadan ya da başka siteden bağlanılamaz.
    expect((await upgrade(new Browser(), `/yonetim/canli-sohbet/${id}/baglan`)).status).not.toBe(101);
    expect((await upgrade(admin, `/yonetim/canli-sohbet/${id}/baglan`, "https://baska-site.example")).status).toBe(403);

    const mod = await adminSocket(admin, id);
    expect(mod.hello.role).toBe("admin");
    expect(mod.viewers.n).toBe(0);
    const reader = await connect(new Browser("203.0.113.89"), id);
    expect((await mod.socket.next("viewers")).n).toBe(1);
    // Yönetici bağlantısından mesaj gönderilemez (işlemler CSRF korumalı formlarla yapılır).
    mod.socket.send({ t: "send", text: "Bağlantıdan mesaj", c: "a1" });
    await reader.socket.none("msg");
    reader.socket.close();
    expect((await mod.socket.next("viewers")).n).toBe(0);
  });
});

describe("yayının bitmesi ve silinmesi", () => {
  it("yayın bitince izleyicilere bildirilir ve bağlantıları kapanır; yönetim ekranı açık kalır", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const mod = await adminSocket(admin, id);
    const reader = await connect(new Browser("203.0.113.91"), id);
    const page = await (await admin.get(`/yonetim/icerik/canli-yayinlar/${id}`)).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    expect((await admin.post(`/yonetim/icerik/canli-yayinlar/${id}/bitir`, form)).status).toBe(303);
    // Önce durum gelir (sayfadaki sayaç "yayın sona erdi"ye döner), ardından bitiş bildirimi.
    const status = await reader.socket.next("status");
    expect(status.status).toBe("ended");
    expect(status).not.toHaveProperty("version");
    await reader.socket.next("end");
    const order = reader.socket.raw.filter((raw) => raw !== CHAT_PONG).map((raw) => (JSON.parse(raw) as ServerFrame).t);
    expect(order.indexOf("status")).toBeLessThan(order.indexOf("end"));
    expect((await reader.socket.closed).code).toBe(CHAT_CLOSE_ENDED);
    expect((await mod.socket.next("status")).status).toBe("ended");
    await mod.socket.next("end");
    await settle(50);
    expect(mod.socket.closedWith).toBeNull();
    expect((await upgrade(new Browser(), socketPath(id))).status).toBe(410);
    expect((await new Browser().post(CHAT_JOIN_PATH, joinForm(id, "Ayşe"))).status).toBe(410);
  });

  it("yayın silinince bütün bağlantılar kapanır ve odanın bütün verisi silinir", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.92"), id, "Ayşe");
    await post(writer.socket, "Merhaba");
    expect(await roomTables(id)).toEqual(["answers", "blocks", "members", "messages", "verified"]);

    const page = await (await admin.get(`/yonetim/icerik/canli-yayinlar/${id}`)).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    expect((await admin.post(`/yonetim/icerik/canli-yayinlar/${id}/sil`, form)).status).toBe(303);
    expect((await writer.socket.closed).code).toBe(CHAT_CLOSE_ENDED);
    expect((await mod.socket.closed).code).toBe(CHAT_CLOSE_ENDED);
    expect(await roomTables(id)).toEqual([]);
    expect(
      await runInDurableObject(chatRoom(env, id), (_instance: ChatRoom, state) => state.storage.getAlarm()),
    ).toBeNull();
  });

  it("YouTube'dan öğrenilen durum bağlı izleyicilere hemen bildirilir (sayaç düzelir)", async () => {
    const startsAt = new Date(Date.now() + 5 * MINUTE).toISOString();
    const id = await insertStream({ status: "planned", starts_at: startsAt });
    const admin = await signedInAdmin();
    const mod = await adminSocket(admin, id);
    const reader = await connect(new Browser("203.0.113.93"), id);
    const config = loadConfig(env);
    if (!config.ok) throw new Error(config.errors.join("\n"));
    const youtube = (async () =>
      Response.json({
        items: [
          {
            id: "jfKfPfyJRdk",
            snippet: { liveBroadcastContent: "live" },
            liveStreamingDetails: { actualStartTime: new Date().toISOString() },
          },
        ],
      })) as unknown as typeof fetch;
    const summary = await pollLiveStreams(
      env,
      { ...config.config, youtubeApiKey: "test-anahtari" } satisfies AppConfig,
      Date.now(),
      youtube,
    );
    expect(summary).toMatchObject({ changed: 1 });
    const status = await reader.socket.next("status");
    expect(status).toMatchObject({ status: "live", startsAt });
    expect(status).not.toHaveProperty("version");
    expect(await mod.socket.next("status")).toMatchObject({ status: "live", version: expect.any(String) });
  });
});

describe("oda uykudan uyanınca", () => {
  it("bağlantılar sürer; mesajlar ve mod değişiklikleri yine herkese ulaşır", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const writer = await joined(new Browser("203.0.113.94"), id, "Ayşe");
    const reader = await connect(new Browser("203.0.113.95"), id);
    const stub = chatRoom(env, id);

    await evictDurableObject(stub);
    const ack = await post(writer.socket, "Uykudan sonra");
    expect((await reader.socket.next("msg")).m.id).toBe(ack.id);

    // Uyanan odanın bellekte önceki ayarı yoktur: değişiklik bildiriminde güncel durumun tamamı gönderilir.
    await evictDurableObject(stub);
    await env.DB.prepare("UPDATE live_streams SET chat_mode = 'closed', updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), id)
      .run();
    await refreshChatRooms(env, [id]);
    expect(await reader.socket.next("mode")).toEqual({ t: "mode", mode: "closed", slow: 0 });
    expect(await reader.socket.next("status")).toMatchObject({ status: "live" });
    expect((await refused(writer.socket, "Kapalıyken")).code).toBe("closed");
  });
});

describe("çok izleyicili oda", () => {
  /** Bağlantıya gelen çerçeveler, geliş sırasıyla (ping cevapları hariç). */
  function frames(socket: TestSocket): ServerFrame[] {
    return socket.raw.filter((raw) => raw !== CHAT_PONG).map((raw) => JSON.parse(raw) as ServerFrame);
  }

  it("bir çağrıda sınırlı sayıda bağlantıya gönderilir; herkes her çerçeveyi bir kez ve sırayla alır", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const mod = await adminSocket(admin, id);
    const writer = await joined(new Browser("203.0.113.96"), id, "Ayşe");
    const readers: TestSocket[] = [];
    for (let i = 0; i < 5; i++) readers.push((await connect(new Browser(`203.0.113.${110 + i}`), id)).socket);
    const everyone = [writer.socket, mod.socket, ...readers];
    const stub = chatRoom(env, id);
    // Bir çağrıda en çok 2 bağlantı: 7 bağlantıya giden her çerçeve, odanın kendine yaptığı çağrılarla tamamlanır.
    const drains = await runInDurableObject(stub, (instance: ChatRoom) => {
      instance.fanoutPerCall = 2;
      const prototype = Object.getPrototypeOf(instance) as { drain: () => Promise<void> };
      const original = prototype.drain;
      const counter = { calls: 0, restore: () => Object.assign(prototype, { drain: original }) };
      prototype.drain = function (this: ChatRoom) {
        counter.calls += 1;
        return original.call(this);
      };
      return counter;
    });
    try {
      // Mesajlar arka arkaya gelir: önceki gönderim sürerken gelen mesaj sırasını bekler.
      const texts = ["Bir", "İki", "Üç", "Dört"];
      const sent = texts.map((text) => say(writer.socket, text));
      for (const c of sent) await writer.socket.next("ack", (frame) => frame.c === c);
      const bodies = (socket: TestSocket) => frames(socket).flatMap((frame) => (frame.t === "msg" ? [frame.m.b] : []));
      await waitFor(() => everyone.every((socket) => bodies(socket).length >= texts.length));
      await settle(50);
      for (const socket of everyone) expect(bodies(socket)).toEqual(texts);
      expect(drains.calls).toBeGreaterThanOrEqual(texts.length);

      // Yayın bitince de sıra korunur: her izleyiciye önce durum, sonra bitiş gider, ardından bağlantı kapanır.
      const page = await (await admin.get(`/yonetim/icerik/canli-yayinlar/${id}`)).text();
      const form = new FormData();
      form.set("_csrf", hiddenValue(page, "_csrf"));
      expect((await admin.post(`/yonetim/icerik/canli-yayinlar/${id}/bitir`, form)).status).toBe(303);
      for (const socket of [writer.socket, ...readers]) {
        expect((await socket.closed).code).toBe(CHAT_CLOSE_ENDED);
        const tail = frames(socket).slice(-2);
        expect(tail.map((frame) => frame.t)).toEqual(["status", "end"]);
        expect(tail[0]).toMatchObject({ status: "ended" });
      }
      await mod.socket.next("end");
      await settle(50);
      expect(mod.socket.closedWith).toBeNull();
    } finally {
      await runInDurableObject(stub, () => drains.restore());
    }
  });
});

describe("kişisel verilerin saklanması (en çok 24 saat)", () => {
  it("mesajlar, takma adlar, kuyruk ve engeller yazıldıktan sonra 24 saat dolmadan silinir", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const writerBrowser = new Browser("203.0.113.101");
    const writer = await joined(writerBrowser, id, "Ayşe");
    const shown = await post(writer.socket, "Görünecek");
    await moderate(admin, id, "onayla", { mesaj: String(shown.id) }, { csrf });
    await post(writer.socket, "Bekleyecek");
    const spammer = await joined(new Browser("203.0.113.102"), id, "Mehmet");
    const spam = await post(spammer.socket, "Reklam");
    await moderate(admin, id, "engelle", { mesaj: String(spam.id) }, { csrf });

    const stub = chatRoom(env, id);
    const count = async (table: string) =>
      Number((await roomRows(id, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? -1);
    expect([await count("messages"), await count("members"), await count("blocks")]).toEqual([2, 2, 1]);

    // Silme zamanlayıcısı ilk kişisel verinin yazılmasından 24 saat dolmadan çalışacak biçimde kurulur.
    const created = Number((await roomRows(id, "SELECT MIN(created_at) AS at FROM members"))[0]?.at);
    const alarm = await runInDurableObject(stub, (_instance: ChatRoom, state) => state.storage.getAlarm());
    expect(alarm).not.toBeNull();
    expect(alarm ?? 0).toBeLessThan(created + CHAT_RETENTION_MS);

    // IP özeti hiçbir tabloya yazılmaz.
    const ipHash = await hmacHex(env.HASH_SECRET, "ip", writerBrowser.ip);
    for (const table of ["messages", "members", "blocks"]) {
      expect(JSON.stringify(await roomRows(id, `SELECT * FROM ${table}`))).not.toContain(ipHash);
    }

    // Zamanlayıcı erken çalışırsa hiçbir şey silinmez ve yeniden kurulur.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect([await count("messages"), await count("members"), await count("blocks")]).toEqual([2, 2, 1]);
    expect(await runInDurableObject(stub, (_instance: ChatRoom, state) => state.storage.getAlarm())).not.toBeNull();

    // 24 saat sonrası: odadaki bütün kişisel veriler silinir; eski bağlantılar kapanır (tarayıcı yeniden bağlanır).
    const purged = await runInDurableObject(stub, (instance: ChatRoom) =>
      instance.purge(Date.now() + CHAT_RETENTION_MS),
    );
    expect(purged).toEqual({ messages: 2, members: 2, blocks: 1, answers: 0, verified: 0 });
    expect([await count("messages"), await count("members"), await count("blocks")]).toEqual([0, 0, 0]);
    expect((await writer.socket.closed).code).toBe(1001);
    expect((await spammer.socket.closed).code).toBe(1001);
  });

  it("bağlantı kalmadığında ve süre dolduğunda odanın bütün depolaması silinir", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const writer = await joined(new Browser("203.0.113.103"), id, "Ayşe");
    await post(writer.socket, "Merhaba");
    writer.socket.close();
    await writer.socket.closed;
    const stub = chatRoom(env, id);
    // Kayıtlar 24 saat önce yazılmış gibi: zamanlayıcı çalışınca hepsi silinir, oda boşaldığı için depolama da.
    await runInDurableObject(stub, (_instance: ChatRoom, state) => {
      const old = Date.now() - CHAT_RETENTION_MS;
      for (const table of ["messages", "members", "blocks"]) {
        state.storage.sql.exec(`UPDATE ${table} SET created_at = ?`, old);
      }
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await roomTables(id)).toEqual([]);
    expect(await runInDurableObject(stub, (_instance: ChatRoom, state) => state.storage.getAlarm())).toBeNull();
    // Oda yeniden kullanılabilir: yeni bağlantı boş bir sohbet görür.
    expect((await connect(new Browser("203.0.113.104"), id)).history.messages).toEqual([]);
  });
});

describe("yayın sayfasındaki sohbet bölümü", () => {
  it("yasaklı kelimelerin yalnız özetini taşır; CSP sohbet bağlantısına izin verir", async () => {
    await setExtraWords(["+zırzop"]);
    const id = await insertStream({ chat_mode: "approval" });
    const response = await new Browser().get("/canli-yayin");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain("connect-src 'self' ws://localhost:8787");
    const html = await response.text();
    expect(html).toContain(`data-chat-stream="${id}"`);
    expect(html).toContain("/assets/js/chat-");
    expect(html).toContain(DEFAULT_SETTINGS.chat.rulesTitle);
    expect(html.toLocaleLowerCase("tr")).not.toContain("zırzop");
    expect(html).toContain(`data-chat-reserved="[&quot;${DEFAULT_SETTINGS.chat.adminName}&quot;`);
  });

  it("yayın yokken sohbet bölümü ve betiği yüklenmez", async () => {
    const response = await new Browser().get("/canli-yayin");
    expect(response.headers.get("Content-Security-Policy")).not.toContain("ws://");
    const html = await response.text();
    expect(html).not.toContain("data-chat-stream");
    expect(html).not.toContain("/assets/js/chat-");
  });
});
