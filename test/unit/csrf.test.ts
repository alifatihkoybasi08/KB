import { describe, expect, it } from "vitest";
import { createFormStamp, isSameOriginRequest, verifyFormStamp } from "../../src/lib/csrf.ts";

const URL_ = "https://kadirbasar.com/soru-sor";
const post = (headers: Record<string, string>) => new Request(URL_, { method: "POST", headers });

describe("köken denetimi", () => {
  it("aynı kökenden gelen gönderimi kabul eder", () => {
    expect(isSameOriginRequest(post({ Origin: "https://kadirbasar.com" }))).toBe(true);
    expect(isSameOriginRequest(post({ Referer: "https://kadirbasar.com/soru-sor" }))).toBe(true);
    expect(isSameOriginRequest(post({ "Sec-Fetch-Site": "same-origin" }))).toBe(true);
    expect(isSameOriginRequest(new Request(URL_))).toBe(true);
    // Referrer-Policy: no-referrer olan bir sayfadan aynı siteye gönderim: köken gizlenir, Sec-Fetch-Site kalır.
    expect(isSameOriginRequest(post({ Origin: "null", "Sec-Fetch-Site": "same-origin" }))).toBe(true);
  });

  it("başka siteden ya da kökeni belirsiz gönderimi reddeder", () => {
    expect(isSameOriginRequest(post({ Origin: "https://evil.example" }))).toBe(false);
    expect(isSameOriginRequest(post({ Origin: "null" }))).toBe(false);
    expect(isSameOriginRequest(post({ Origin: "null", "Sec-Fetch-Site": "cross-site" }))).toBe(false);
    expect(isSameOriginRequest(post({ Origin: "null", Referer: "https://kadirbasar.com/soru-takip" }))).toBe(false);
    expect(isSameOriginRequest(post({ "Sec-Fetch-Site": "cross-site", Origin: "https://kadirbasar.com" }))).toBe(false);
    expect(isSameOriginRequest(post({ Referer: "https://kadirbasar.com.evil.example/" }))).toBe(false);
    expect(isSameOriginRequest(post({}))).toBe(false);
  });
});

describe("form zaman damgası", () => {
  const secret = "y".repeat(48);
  const limits = { minSeconds: 3, maxSeconds: 3600 };
  const now = 1_800_000_000_000;

  it("insan hızında gönderilen formu kabul eder", async () => {
    const stamp = await createFormStamp(secret, "soru", now - 10_000);
    expect(await verifyFormStamp(secret, "soru", stamp, limits, now)).toBe("ok");
  });

  it("çok hızlı, süresi geçmiş, başka forma ait ya da değiştirilmiş damgayı reddeder", async () => {
    expect(await verifyFormStamp(secret, "soru", await createFormStamp(secret, "soru", now - 1000), limits, now)).toBe(
      "too_fast",
    );
    expect(
      await verifyFormStamp(secret, "soru", await createFormStamp(secret, "soru", now - 3_601_000), limits, now),
    ).toBe("expired");
    const other = await createFormStamp(secret, "iletisim", now - 10_000);
    expect(await verifyFormStamp(secret, "soru", other, limits, now)).toBe("invalid");
    const stamp = await createFormStamp(secret, "soru", now - 10_000);
    const [seconds, signature] = stamp.split(".");
    expect(await verifyFormStamp(secret, "soru", `${Number(seconds) + 100}.${signature}`, limits, now)).toBe("invalid");
    expect(await verifyFormStamp(secret, "soru", undefined, limits, now)).toBe("invalid");
  });
});
