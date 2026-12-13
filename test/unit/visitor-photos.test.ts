// Ziyaretçi fotoğraflarının payı ve günlük sınırı (src/lib/visitor-photos.ts).
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { PHOTO_DAY_FULL, PHOTO_SHARE_FULL, photoLimitError, photoShareBytes } from "../../src/lib/visitor-photos.ts";

const MB = 1000 * 1000;
const limits = { photoShareMb: 2000, photoDailyMb: 200 };

describe("ziyaretçi fotoğraflarının sınırları", () => {
  it("varsayılanlar: 2000 MB pay, günde 200 MB", () => {
    expect(DEFAULT_SETTINGS.questions.photoShareMb).toBe(2000);
    expect(DEFAULT_SETTINGS.questions.photoDailyMb).toBe(200);
    expect(photoShareBytes(limits)).toBe(2000 * MB);
  });

  it("pay ve günlük sınır sınıra kadar kabul eder, aşınca reddeder", () => {
    expect(photoLimitError({ total: 0, today: 0 }, 5 * MB, limits)).toBeNull();
    expect(photoLimitError({ total: 1995 * MB, today: 0 }, 5 * MB, limits)).toBeNull();
    expect(photoLimitError({ total: 1995 * MB, today: 0 }, 5 * MB + 1, limits)).toBe(PHOTO_SHARE_FULL);
    expect(photoLimitError({ total: 0, today: 195 * MB }, 5 * MB, limits)).toBeNull();
    expect(photoLimitError({ total: 0, today: 195 * MB }, 5 * MB + 1, limits)).toBe(PHOTO_DAY_FULL);
    // İkisi de doluysa önce pay söylenir: yarın da gönderilemez.
    expect(photoLimitError({ total: 2000 * MB, today: 200 * MB }, 1, limits)).toBe(PHOTO_SHARE_FULL);
  });

  it("fotoğrafsız gönderim hiçbir zaman reddedilmez; 0 MB fotoğrafı kapatır", () => {
    expect(photoLimitError({ total: 9000 * MB, today: 900 * MB }, 0, limits)).toBeNull();
    expect(photoLimitError({ total: 0, today: 0 }, 1, { photoShareMb: 0, photoDailyMb: 200 })).toBe(PHOTO_SHARE_FULL);
    expect(photoLimitError({ total: 0, today: 0 }, 1, { photoShareMb: 2000, photoDailyMb: 0 })).toBe(PHOTO_DAY_FULL);
  });
});
