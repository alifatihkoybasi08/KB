import { describe, expect, it } from "vitest";
import {
  CLOCK_MAX_SECONDS,
  formatClock,
  formatClockFrom,
  formatDuration,
  fromIstanbulDate,
  fromIstanbulInput,
  isoDuration,
  maskEmail,
  parseClock,
  toIstanbulInput,
} from "../../src/lib/format.ts";

describe("biçimlendirme", () => {
  it("süreleri okunur biçimde yazar", () => {
    expect(formatDuration(2051)).toBe("34 dk");
    expect(formatDuration(4454)).toBe("1 sa 14 dk");
    expect(formatDuration(3600)).toBe("1 sa");
    expect(formatDuration(20)).toBe("1 dk");
    expect(formatDuration(0)).toBe("");
    expect(formatClock(2051)).toBe("34:11");
    expect(formatClock(4454)).toBe("1:14:14");
    expect(formatClock(65)).toBe("1:05");
    expect(isoDuration(2051)).toBe("PT34M11S");
    expect(isoDuration(3600)).toBe("PT1H");
  });

  it("videodaki anı ayrılma hâliyle yazar; ek okunuştaki son sözcüğe uyar", () => {
    expect(formatClockFrom(90)).toBe("1:30'dan"); // bir otuzdan
    expect(formatClockFrom(750)).toBe("12:30'dan");
    expect(formatClockFrom(63)).toBe("1:03'ten"); // üçten
    expect(formatClockFrom(64)).toBe("1:04'ten"); // dörtten
    expect(formatClockFrom(65)).toBe("1:05'ten"); // beşten
    expect(formatClockFrom(66)).toBe("1:06'dan"); // altıdan
    expect(formatClockFrom(61)).toBe("1:01'den"); // birden
    expect(formatClockFrom(62)).toBe("1:02'den"); // ikiden
    expect(formatClockFrom(67)).toBe("1:07'den"); // yediden
    expect(formatClockFrom(68)).toBe("1:08'den"); // sekizden
    expect(formatClockFrom(69)).toBe("1:09'dan"); // dokuzdan
    expect(formatClockFrom(70)).toBe("1:10'dan"); // ondan
    expect(formatClockFrom(80)).toBe("1:20'den"); // yirmiden
    expect(formatClockFrom(100)).toBe("1:40'tan"); // kırktan
    expect(formatClockFrom(110)).toBe("1:50'den"); // elliden
    expect(formatClockFrom(3723)).toBe("1:02:03'ten");
    // Sondaki ":00" okunmaz (saat yazımındaki gibi): on dakika → ondan, bir saat → birden, iki dakika → ikiden.
    expect(formatClockFrom(600)).toBe("10:00'dan");
    expect(formatClockFrom(3600)).toBe("1:00:00'den");
    expect(formatClockFrom(120)).toBe("2:00'den");
    expect(formatClockFrom(2400)).toBe("40:00'tan");
    expect(formatClockFrom(0)).toBe("");
    expect(formatClockFrom(null)).toBe("");
  });

  it("video başlangıç zamanını ayrıştırır", () => {
    expect(parseClock("12:30")).toBe(750);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("90")).toBe(90);
    expect(parseClock("1:60")).toBeNull();
    expect(parseClock("abc")).toBeNull();
    expect(parseClock("")).toBeNull();
  });

  it("başlangıç zamanı en çok 99:59:59 olur; yazılan her değer yeniden okunur", () => {
    expect(CLOCK_MAX_SECONDS).toBe(359_999);
    expect(parseClock("99:59:59")).toBe(CLOCK_MAX_SECONDS);
    expect(parseClock(String(CLOCK_MAX_SECONDS))).toBe(CLOCK_MAX_SECONDS);
    expect(parseClock(String(CLOCK_MAX_SECONDS + 1))).toBeNull();
    expect(parseClock("99999999")).toBeNull();
    expect(parseClock("99999999999999999999")).toBeNull();
    expect(parseClock("100:00:00")).toBeNull();
    for (const seconds of [1, 59, 60, 750, 3599, 3600, 3723, 86_399, 86_400, CLOCK_MAX_SECONDS]) {
      expect(parseClock(formatClock(seconds)), String(seconds)).toBe(seconds);
    }
  });

  it("e-posta adresini maskeler", () => {
    expect(maskEmail("ahmet@gmail.com")).toBe("a***@gmail.com");
  });

  it("İstanbul saatiyle tarih alanlarını dönüştürür ve olmayan günleri reddeder", () => {
    expect(fromIstanbulInput("2026-12-07T09:30")).toBe("2026-12-07T06:30:00.000Z");
    expect(toIstanbulInput("2026-12-07T06:30:00.000Z")).toBe("2026-12-07T09:30");
    expect(fromIstanbulInput("2026-02-31T10:00")).toBeNull();
    expect(fromIstanbulInput("2026-13-01T10:00")).toBeNull();
    expect(fromIstanbulInput("2026-12-07 09:30")).toBeNull();
    expect(fromIstanbulDate("2027-01-15")).toBe("2027-01-15T09:00:00.000Z");
    expect(fromIstanbulDate("2027-02-29")).toBeNull();
  });
});
