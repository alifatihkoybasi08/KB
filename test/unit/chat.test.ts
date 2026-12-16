// Canlı sohbetin saf kuralları: takma ad, mesaj ve bağlantı yasağı, WebSocket çerçeveleri, yeniden bağlanma
// aralıkları, sohbet bileti, tarayıcıya giden yasaklı kelime özetleri ve sohbetin panel metinleri.
// Testlerde gerçek bir uygunsuz kelime kullanılmaz: ek kelime listesine uydurma kelimeler eklenir.
import { describe, expect, it } from "vitest";
import { findPageForm } from "../../src/admin/settings-forms.ts";
import { createChatTicket, readChatTicket } from "../../src/lib/chat-ticket.ts";
import { socketOrigin } from "../../src/lib/security-headers.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import {
  CHAT_ERROR_MESSAGES,
  CHAT_PURGE_EARLY_MS,
  CHAT_RETENTION_MS,
  cleanMessage,
  cleanNickname,
  containsLink,
  crowdedReconnectDelay,
  isReservedNickname,
  messageProblem,
  NICKNAME_MESSAGES,
  nicknameKey,
  nicknameProblem,
  parseClientFrame,
  parseServerFrame,
  reconnectDelay,
} from "../../src/shared/chat.ts";
import { createContentFilter, extraFilterData, mergeFilterData } from "../../src/shared/content-filter.ts";
import { LIMITS } from "../../src/shared/limits.ts";
import { CHAT_MODE_LABELS, CHAT_MODES, LIVE_STATUS_LABELS, LIVE_STATUSES } from "../../src/shared/live.ts";

const EMPTY = { exact: [], prefix: [], allow: [] };
const WORDS = ["zırzop", "+gulbak", "!gulbakmaz"];
const filter = createContentFilter(EMPTY, WORDS);
const RESERVED = ["Kadir Hoca", "Kadir Başar"];
const SECRET = "test-gizli-deger-en-az-otuz-iki-bayt-uzunlugunda";
const DEVICE = "ab".repeat(32);

describe("takma ad", () => {
  it("görünmez karakterler atılır, boşluklar teke iner", () => {
    expect(cleanNickname("  Ayşe​   K  ")).toBe("Ayşe K");
    expect(cleanNickname("Ali\nVeli")).toBe("Ali Veli");
  });

  it("aynı adın farklı yazımları aynı anahtarı verir (adı başkası alamaz)", () => {
    const key = nicknameKey("Ali Veli");
    for (const variant of ["ali.veli", "ALİVELİ", "ali_veli", "Ali-Veli", "alı velı"]) {
      expect(nicknameKey(variant), variant).toBe(key);
    }
    expect(nicknameKey("Ali Vel")).not.toBe(key);
  });

  it("uzunluk ve karakter kurallarına uymayan ad reddedilir", () => {
    expect(nicknameProblem("A", filter)).toBe("short");
    expect(nicknameProblem("x".repeat(LIMITS.chat.nicknameMax + 1), filter)).toBe("long");
    expect(nicknameProblem("x".repeat(LIMITS.chat.nicknameMax), filter)).toBeNull();
    for (const name of ["Ali!", "-Ali", "Ali.", "<b>Ali</b>", "Ali 😀"]) {
      expect(nicknameProblem(name, filter), name).toBe("chars");
    }
    for (const name of ["Ayşe K", "Öğrenci_42", "ali.veli", "Şule-Nur", "Can 2"]) {
      expect(nicknameProblem(name, filter), name).toBeNull();
    }
  });

  it("bağlantı ya da adres içeren ad reddedilir", () => {
    for (const name of ["ali.com", "www.ali", "site.com.tr", "ali.veli.net"]) {
      expect(nicknameProblem(name, filter), name).toBe("link");
    }
  });

  it("takma ad Türkçe ve vurgulu Latin harfleriyle yazılır; başka alfabelerin benzer harfleri kabul edilmez", () => {
    for (const name of ["Şükrü Çağlar", "Ömer Işık", "İpek_Ğ", "José", "Zoë.99"]) {
      expect(nicknameProblem(name, filter, RESERVED), name).toBeNull();
    }
    // Kiril К ve а, Yunan Η, kra (ĸ), küçük büyük harf ʜ, Arap-Hint rakamı: hepsi Latin harfine benzer ama değildir.
    for (const name of [
      "\u041Aadir Hoca",
      "K\u0430dir",
      "Kadir \u0397oca",
      "\u0138adir",
      "Kadir \u029Coca",
      "Ali\u0661",
    ]) {
      expect(nicknameProblem(name, filter, RESERVED), name).toBe("chars");
    }
  });

  it("yöneticiye ayrılmış adlar ve benzerleri alınamaz", () => {
    for (const name of [
      "Kadir Hoca",
      "hoca",
      "H0ca",
      "Hoca Bey",
      "Admin",
      "admin42",
      "Yönetici",
      "y0n3tici",
      "Moderatör",
      "Yetkili",
      "KadirBasar",
      "Kadir.Başar",
    ]) {
      expect(nicknameProblem(name, filter, RESERVED), name).toBe("reserved");
    }
    expect(nicknameProblem("Kadir", filter, RESERVED)).toBeNull();
    expect(nicknameProblem("Şahin", filter, RESERVED)).toBeNull();
  });

  it("panelden verilen ad (yönetici adı, site adı) da ayrılır; çok kısa adlar listeye alınmaz", () => {
    expect(isReservedNickname("Ahmet Yılmaz", [])).toBe(false);
    expect(isReservedNickname("ahmetyilmaz", ["Ahmet Yılmaz"])).toBe(true);
    expect(isReservedNickname("Ahmet Yılmaz 2", ["Ahmet Yılmaz"])).toBe(true);
    expect(isReservedNickname("Ali", ["Ali"])).toBe(false);
  });

  it("uygunsuz ifade içeren ad reddedilir (panelden eklenen kelimeler dahil)", () => {
    expect(nicknameProblem("zırzop", filter)).toBe("filter");
    expect(nicknameProblem("gulbakçı", filter)).toBe("filter");
    expect(nicknameProblem("gulbakmaz", filter)).toBeNull();
  });

  it("her sorunun izleyiciye gösterilecek bir açıklaması var", () => {
    for (const message of Object.values(NICKNAME_MESSAGES)) expect(message.length).toBeGreaterThan(10);
  });
});

describe("bağlantı (URL) yasağı", () => {
  it("adres, alan adı, IP ve e-posta yakalanır", () => {
    for (const text of [
      "https://ornek.com/x",
      "http://x",
      "şuraya bak www.ornek",
      "ornek.com",
      "ORNEK.COM",
      "ornek.com.tr",
      "bit.ly/abc",
      "kanal.tv",
      "örnek.net",
      "a.b.c.org",
      "ali@ornek.com",
      "192.168.1.10",
      "yaz bana: site.co",
    ]) {
      expect(containsLink(text), text).toBe(true);
    }
  });

  it("noktalı sıradan yazılar yakalanmaz", () => {
    for (const text of [
      "Saat 20.00'de başlıyoruz",
      "3.5 saat çalıştım",
      "1. soru çok zordu",
      "A.Ş. ve Ltd.",
      "Türkçe. Matematik.",
      "ALES ve DGS",
      "v1.2 sürümü",
      "Sayfa 12.3",
      "e.g",
      "sn. hocam",
      "Mehmet@",
    ]) {
      expect(containsLink(text), text).toBe(false);
    }
  });
});

describe("mesaj", () => {
  it("satır sonları ve art arda boşluklar teke iner", () => {
    expect(cleanMessage("  Merhaba\n\n  dünya  ")).toBe("Merhaba dünya");
  });

  it("boş, uzun, bağlantılı ve uygunsuz mesaj reddedilir; uzunluk karakterle sayılır", () => {
    expect(messageProblem("", filter)).toBe("empty");
    expect(messageProblem("a".repeat(LIMITS.chat.messageMax), filter)).toBeNull();
    expect(messageProblem("a".repeat(LIMITS.chat.messageMax + 1), filter)).toBe("long");
    expect(messageProblem("🙂".repeat(LIMITS.chat.messageMax), filter)).toBeNull();
    expect(messageProblem("🙂".repeat(LIMITS.chat.messageMax + 1), filter)).toBe("long");
    expect(messageProblem("bit.ly/abc", filter)).toBe("link");
    expect(messageProblem("sen bir zırzopsun", createContentFilter(EMPTY, ["+zırzop"]))).toBe("filter");
    expect(messageProblem("Teşekkürler hocam", filter)).toBeNull();
  });

  it("her hata kodunun izleyiciye gösterilecek bir açıklaması var", () => {
    for (const message of Object.values(CHAT_ERROR_MESSAGES)) expect(message.length).toBeGreaterThan(10);
  });
});

describe("WebSocket çerçeveleri", () => {
  it("tarayıcıdan gelen çerçeve yalnız bilinen biçimdeyse kabul edilir; fazla alanlar atılır", () => {
    expect(parseClientFrame('{"t":"join","ticket":"abc","x":1}')).toEqual({ t: "join", ticket: "abc" });
    expect(parseClientFrame('{"t":"send","text":"Merhaba","c":"a1_b-2"}')).toEqual({
      t: "send",
      text: "Merhaba",
      c: "a1_b-2",
    });
    for (const raw of [
      "ping",
      "[]",
      "null",
      '{"t":"join"}',
      `{"t":"join","ticket":"${"a".repeat(1025)}"}`,
      '{"t":"send","text":1,"c":"a"}',
      '{"t":"send","text":"a","c":"a b"}',
      `{"t":"send","text":"a","c":"${"a".repeat(33)}"}`,
      '{"t":"delete","id":1}',
    ]) {
      expect(parseClientFrame(raw), raw).toBeNull();
    }
  });

  it("sunucudan gelen çerçeve denetlenir; bozuk ya da bilinmeyen çerçeve atılır", () => {
    const hello = {
      t: "hello",
      now: 1,
      role: "viewer",
      mode: "open",
      slow: 0,
      status: "live",
      startsAt: "2026-12-12T17:00:00.000Z",
      me: null,
      device: true,
      blocked: false,
      mine: [],
    };
    expect(parseServerFrame(JSON.stringify(hello))).toEqual(hello);
    expect(parseServerFrame(JSON.stringify({ ...hello, mode: "herkes" }))).toBeNull();
    expect(parseServerFrame(JSON.stringify({ ...hello, device: undefined }))).toBeNull();
    const message = { id: 3, q: 2, n: "Ayşe", b: "Merhaba", at: 1, a: 1 };
    expect(parseServerFrame(JSON.stringify({ t: "msg", m: message }))).toEqual({ t: "msg", m: message });
    expect(parseServerFrame(JSON.stringify({ t: "msg", m: { ...message, id: "3" } }))).toBeNull();
    expect(parseServerFrame(JSON.stringify({ t: "msg", m: { ...message, a: true } }))).toBeNull();
    expect(parseServerFrame('{"t":"del","ids":[1,2]}')).toEqual({ t: "del", ids: [1, 2] });
    expect(parseServerFrame('{"t":"del","ids":[1,"2"]}')).toBeNull();
    expect(parseServerFrame('{"t":"viewers","n":12}')).toEqual({ t: "viewers", n: 12 });
    expect(parseServerFrame('{"t":"viewers","n":1.5}')).toBeNull();
    expect(parseServerFrame('{"t":"blocks","blocks":[{"id":1,"n":"Ali","at":2}]}')).not.toBeNull();
    expect(parseServerFrame('{"t":"blocks","blocks":[{"id":1,"n":2,"at":2}]}')).toBeNull();
    expect(parseServerFrame('{"t":"clear"}')).toEqual({ t: "clear" });
    expect(parseServerFrame("pong")).toBeNull();
    expect(parseServerFrame('{"t":"bilinmeyen"}')).toBeNull();
  });
});

describe("yeniden bağlanma aralığı", () => {
  it("1, 2, 4 … en çok 30 saniye; her bekleme yarısıyla tamamı arasında", () => {
    expect([reconnectDelay(0, 0), reconnectDelay(0, 1)]).toEqual([500, 1000]);
    expect([reconnectDelay(1, 0), reconnectDelay(1, 1)]).toEqual([1000, 2000]);
    expect([reconnectDelay(4, 0), reconnectDelay(4, 1)]).toEqual([8000, 16000]);
    expect([reconnectDelay(5, 0), reconnectDelay(5, 1)]).toEqual([15000, 30000]);
    expect(reconnectDelay(50, 1)).toBe(30000);
    expect(reconnectDelay(-3, 1)).toBe(1000);
    expect(reconnectDelay(0, -1)).toBe(500);
    expect(reconnectDelay(0, 5)).toBe(1000);
    let previous = 0;
    for (let attempt = 0; attempt < 10; attempt++) {
      const upper = reconnectDelay(attempt, 1);
      expect(upper).toBeGreaterThanOrEqual(previous);
      previous = upper;
    }
  });

  it("bağlantı sınırı doluyken 1, 2, 4 ve en çok 5 dakika; normal denemeden hep seyrek", () => {
    const minute = 60_000;
    expect([crowdedReconnectDelay(0, 0), crowdedReconnectDelay(0, 1)]).toEqual([minute / 2, minute]);
    expect([crowdedReconnectDelay(1, 0), crowdedReconnectDelay(1, 1)]).toEqual([minute, 2 * minute]);
    expect([crowdedReconnectDelay(2, 0), crowdedReconnectDelay(2, 1)]).toEqual([2 * minute, 4 * minute]);
    expect([crowdedReconnectDelay(3, 0), crowdedReconnectDelay(3, 1)]).toEqual([2.5 * minute, 5 * minute]);
    expect(crowdedReconnectDelay(50, 1)).toBe(5 * minute);
    expect(crowdedReconnectDelay(-3, 1)).toBe(minute);
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(crowdedReconnectDelay(attempt, 0)).toBeGreaterThanOrEqual(reconnectDelay(attempt, 1));
    }
  });
});

describe("saklama süresi", () => {
  it("kişisel veriler 24 saati aşmadan silinir", () => {
    expect(CHAT_RETENTION_MS).toBe(24 * 60 * 60 * 1000);
    expect(CHAT_PURGE_EARLY_MS).toBeGreaterThan(0);
    expect(CHAT_RETENTION_MS - CHAT_PURGE_EARLY_MS).toBeLessThan(CHAT_RETENTION_MS);
  });
});

describe("sohbet bileti", () => {
  const input = { streamId: 7, deviceHash: DEVICE, nickname: "Ayşe K" };

  it("imzalı ve kısa ömürlüdür; yayını, cihazı ve takma adı taşır", async () => {
    const now = Date.UTC(2026, 11, 12, 17);
    const ticket = await createChatTicket(SECRET, input, now);
    expect(await readChatTicket(SECRET, ticket, now)).toEqual({
      s: 7,
      d: DEVICE,
      n: "Ayşe K",
      x: now + LIMITS.chat.ticketMs,
    });
    expect(await readChatTicket(SECRET, ticket, now + LIMITS.chat.ticketMs - 1)).not.toBeNull();
    expect(await readChatTicket(SECRET, ticket, now + LIMITS.chat.ticketMs)).toBeNull();
  });

  it("değiştirilmiş, başka anahtarla imzalanmış ya da bozuk bilet kabul edilmez", async () => {
    const ticket = await createChatTicket(SECRET, input);
    const [body = "", signature = ""] = ticket.split(".");
    const forged = btoa(JSON.stringify({ s: 7, d: DEVICE, n: "Kadir Hoca", x: Date.now() + 60_000 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await readChatTicket(SECRET, `${forged}.${signature}`)).toBeNull();
    expect(await readChatTicket(`${SECRET}-baska`, ticket)).toBeNull();
    expect(await readChatTicket(SECRET, `${body}.${signature}.x`)).toBeNull();
    expect(await readChatTicket(SECRET, body)).toBeNull();
    expect(await readChatTicket(SECRET, "")).toBeNull();
    expect(await readChatTicket(SECRET, "a".repeat(2000))).toBeNull();
  });
});

describe("tarayıcıya giden yasaklı kelime özetleri", () => {
  it("kelimelerin kendisini değil özetlerini taşır ve sunucudaki denetimle aynı sonucu verir", () => {
    const data = extraFilterData(WORDS);
    const json = JSON.stringify(data);
    for (const word of ["zırzop", "zirzop", "gulbak", "gulbakmaz"]) expect(json).not.toContain(word);
    const inBrowser = createContentFilter(mergeFilterData(EMPTY, data));
    for (const text of ["zırzop", "ZIRZOP gibi", "gulbakçı", "gulbakmaz", "Merhaba", "z ı r z o p"]) {
      expect(inBrowser.contains(text), text).toBe(filter.contains(text));
    }
  });
});

describe("sohbet bağlantısının CSP kökeni", () => {
  it("https sitede wss, yerelde ws adresi", () => {
    expect(socketOrigin(new URL("https://kadirbasar.com/canli-yayin"))).toBe("wss://kadirbasar.com");
    expect(socketOrigin(new URL("http://127.0.0.1:8787/"))).toBe("ws://127.0.0.1:8787");
  });
});

describe("panelde düzenlenen sohbet yazıları", () => {
  it("sohbetin her yazısı Sayfa metinleri → Canlı sohbet formunda bir kez yer alır", () => {
    const form = findPageForm("canli-sohbet");
    expect(form?.key).toBe("chat");
    const names = (form?.fields ?? []).map((field) => field.name);
    expect([...names].sort()).toEqual(Object.keys(DEFAULT_SETTINGS.chat).sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it("varsayılan yönetici adı ayrılmış adlar arasındadır", () => {
    expect(isReservedNickname(DEFAULT_SETTINGS.chat.adminName)).toBe(true);
  });

  it("modların ve durumların paneldeki adları eksiksiz", () => {
    expect(Object.keys(CHAT_MODE_LABELS).sort()).toEqual([...CHAT_MODES].sort());
    expect(CHAT_MODE_LABELS.approval).toBe("Yönetici Onaylı Paylaşım");
    expect(Object.keys(LIVE_STATUS_LABELS).sort()).toEqual([...LIVE_STATUSES].sort());
  });
});
