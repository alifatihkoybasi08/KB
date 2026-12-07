import { describe, expect, it } from "vitest";
import {
  formatClock,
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

  it("video başlangıç zamanını ayrıştırır", () => {
    expect(parseClock("12:30")).toBe(750);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("90")).toBe(90);
    expect(parseClock("1:60")).toBeNull();
    expect(parseClock("abc")).toBeNull();
    expect(parseClock("")).toBeNull();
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
