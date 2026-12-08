// Canlı yayının saf kuralları: durum, YouTube'a sorma penceresi, geri sayım, saat yanıtının biçimi ve yayın
// kaynağının (YouTube) bağlantıları.
import { describe, expect, it } from "vitest";
import { pastRecordingsHref } from "../../src/data/live.ts";
import { formatLongDateTime } from "../../src/lib/format.ts";
import { LIVE_SOURCE, youtubeLiveStatus } from "../../src/lib/live-source.ts";
import {
  countdownParts,
  effectiveStatus,
  inCheckWindow,
  isChatMode,
  isLiveStatus,
  isLiveStatusResponse,
  LIVE_CHECK_LEAD_MS,
  LIVE_MAX_MS,
  pad2,
} from "../../src/shared/live.ts";

const START = Date.parse("2026-12-12T17:00:00.000Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("yayının ziyaretçiye görünen durumu", () => {
  it("planlı yayın, saati gelene kadar planlı; saati gelince canlı; 12 saat sonra bitmiş sayılır", () => {
    expect(effectiveStatus("planned", START, START - 1)).toBe("planned");
    expect(effectiveStatus("planned", START, START)).toBe("live");
    expect(effectiveStatus("planned", START, START + LIVE_MAX_MS - 1)).toBe("live");
    expect(effectiveStatus("planned", START, START + LIVE_MAX_MS)).toBe("ended");
  });

  it("YouTube'un canlı dediği yayın saatinden önce de canlıdır; bitmiş yayın hep bitmiştir", () => {
    expect(effectiveStatus("live", START, START - HOUR)).toBe("live");
    expect(effectiveStatus("live", START, START + LIVE_MAX_MS)).toBe("ended");
    expect(effectiveStatus("ended", START, START - DAY)).toBe("ended");
  });

  it("tarihi okunamayan yayın bitmiş sayılır", () => {
    expect(effectiveStatus("planned", Number.NaN, START)).toBe("ended");
  });

  it("YouTube'a yalnız yayından 15 dakika önce başlayıp 12 saat süren pencerede sorulur", () => {
    expect(LIVE_CHECK_LEAD_MS).toBe(15 * MINUTE);
    expect(inCheckWindow(START, START - 15 * MINUTE - 1)).toBe(false);
    expect(inCheckWindow(START, START - 15 * MINUTE)).toBe(true);
    expect(inCheckWindow(START, START + LIVE_MAX_MS - 1)).toBe(true);
    expect(inCheckWindow(START, START + LIVE_MAX_MS)).toBe(false);
  });

  it("durum ve sohbet kipi adlarını tanır", () => {
    expect(["planned", "live", "ended"].every(isLiveStatus)).toBe(true);
    expect(isLiveStatus("bitti")).toBe(false);
    expect(["closed", "admins", "approval", "open"].every(isChatMode)).toBe(true);
    expect(isChatMode("public")).toBe(false);
  });
});

describe("geri sayım", () => {
  it("kalan süreyi gün, saat, dakika ve saniyeye böler; saniye yukarı yuvarlanır", () => {
    expect(countdownParts(2 * DAY + 3 * HOUR + 4 * MINUTE + 5 * SECOND)).toEqual({
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
    });
    // 4,2 saniye kala ekranda 5 görünür; sıfır tam yayın anında görünür.
    expect(countdownParts(4200)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 5 });
    expect(countdownParts(1)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
    expect(countdownParts(0)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });

  it("geçmiş ya da bozuk süre sıfırdır", () => {
    const zero = { days: 0, hours: 0, minutes: 0, seconds: 0 };
    expect(countdownParts(-5000)).toEqual(zero);
    expect(countdownParts(Number.NaN)).toEqual(zero);
    expect(countdownParts(Number.POSITIVE_INFINITY)).toEqual(zero);
  });

  it("gün sayısı sınırsızdır, diğer birimler iki haneyle yazılır", () => {
    expect(countdownParts(120 * DAY).days).toBe(120);
    expect(pad2(7)).toBe("07");
    expect(pad2(42)).toBe("42");
  });
});

describe("saat yanıtı", () => {
  it("geçerli yanıtları tanır", () => {
    expect(isLiveStatusResponse({ now: START, stream: null })).toBe(true);
    expect(
      isLiveStatusResponse({ now: START, stream: { id: 3, status: "planned", startsAt: "2026-12-12T17:00:00.000Z" } }),
    ).toBe(true);
  });

  it("eksik ya da bozuk yanıtı reddeder", () => {
    for (const value of [
      null,
      "yanıt",
      {},
      { now: "şimdi", stream: null },
      { now: Number.NaN, stream: null },
      { now: START },
      { now: START, stream: { id: 3, status: "planned" } },
      { now: START, stream: { id: 3, status: "başladı", startsAt: "2026-12-12T17:00:00.000Z" } },
      { now: START, stream: { id: "3", status: "planned", startsAt: "2026-12-12T17:00:00.000Z" } },
      { now: START, stream: { id: 3, status: "planned", startsAt: "yarın" } },
    ]) {
      expect(isLiveStatusResponse(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("yayın kaynağı (YouTube)", () => {
  it("canlı yayın bağlantısından kimliği çıkarır; panelde /live/ bağlantısı gösterir", () => {
    const id = "jfKfPfyJRdk";
    for (const input of [
      `https://www.youtube.com/live/${id}`,
      `https://www.youtube.com/live/${id}?si=abc`,
      `https://youtu.be/${id}`,
      `https://www.youtube.com/watch?v=${id}`,
      `https://m.youtube.com/live/${id}?feature=share`,
    ]) {
      expect(LIVE_SOURCE.parse(input), input).toBe(id);
    }
    expect(LIVE_SOURCE.parse("https://www.youtube.com/@KadirBasar/live")).toBeNull();
    expect(LIVE_SOURCE.parse("https://example.com/live/jfKfPfyJRdk")).toBeNull();
    expect(LIVE_SOURCE.inputValue(id)).toBe(`https://www.youtube.com/live/${id}`);
  });

  it("oynatıcı gizlilik kipindeki (nocookie) adresten, oynat düğmesiyle açılır", () => {
    expect(LIVE_SOURCE.embedUrl("jfKfPfyJRdk")).toBe(
      "https://www.youtube-nocookie.com/embed/jfKfPfyJRdk?autoplay=1&rel=0&modestbranding=1&playsinline=1",
    );
    expect(LIVE_SOURCE.watchUrl("jfKfPfyJRdk")).toBe("https://www.youtube.com/watch?v=jfKfPfyJRdk");
    expect(LIVE_SOURCE.csp).toEqual({ youtube: true });
    expect(LIVE_SOURCE.batchSize).toBe(50);
  });

  it("anahtar yoksa YouTube'a hiç sorulmaz", () => {
    expect(LIVE_SOURCE.canCheck({ youtubeApiKey: "" } as never)).toBe(false);
    expect(LIVE_SOURCE.canCheck({ youtubeApiKey: "anahtar" } as never)).toBe(true);
  });

  it("YouTube yanıtından yayının durumunu çıkarır", () => {
    expect(youtubeLiveStatus({ snippet: { liveBroadcastContent: "upcoming" } })).toEqual({
      state: "upcoming",
      startedAt: null,
      endedAt: null,
    });
    expect(
      youtubeLiveStatus({
        snippet: { liveBroadcastContent: "live" },
        liveStreamingDetails: { actualStartTime: "2026-12-12T17:01:30Z" },
      }),
    ).toEqual({ state: "live", startedAt: "2026-12-12T17:01:30.000Z", endedAt: null });
    expect(
      youtubeLiveStatus({
        snippet: { liveBroadcastContent: "none" },
        liveStreamingDetails: { actualStartTime: "2026-12-12T17:01:30Z", actualEndTime: "2026-12-12T18:30:00Z" },
      }),
    ).toEqual({ state: "ended", startedAt: "2026-12-12T17:01:30.000Z", endedAt: "2026-12-12T18:30:00.000Z" });
    // Canlı yayın olmayan sıradan video ve bozuk tarih
    expect(youtubeLiveStatus({ snippet: { liveBroadcastContent: "none" } }).state).toBe("unknown");
    expect(youtubeLiveStatus({ liveStreamingDetails: { actualEndTime: "dün" } }).state).toBe("unknown");
  });
});

describe("yayın tarihleri ve bağlantıları", () => {
  it("yayın saati haftanın günüyle, Türkiye saatine göre yazılır", () => {
    expect(formatLongDateTime("2026-12-12T17:00:00.000Z")).toBe("12 Aralık 2026 Cumartesi, 20:00");
    expect(formatLongDateTime("2026-12-31T21:30:00.000Z")).toBe("1 Ocak 2027 Cuma, 00:30");
    expect(formatLongDateTime("")).toBe("");
    expect(formatLongDateTime("tarih")).toBe("");
  });

  it("geçmiş yayınlar bağlantısı seçilen seriyi açar, seri yoksa Videolar sayfasını", () => {
    expect(pastRecordingsHref("2026-ales-dgs-turkce")).toBe("/videolar#2026-ales-dgs-turkce");
    expect(pastRecordingsHref(null)).toBe("/videolar");
    expect(pastRecordingsHref("")).toBe("/videolar");
  });
});
