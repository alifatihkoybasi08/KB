// RFC 6238 Ek B test vektörleri (SHA-1, gizli değer "12345678901234567890"), 6 haneye indirgenmiş.
import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, currentStep, otpauthUri, totpCode, verifyTotp } from "../../src/lib/totp.ts";

const SECRET = new TextEncoder().encode("12345678901234567890");

describe("TOTP (iki adımlı doğrulama kodu)", () => {
  it("RFC 6238 vektörlerini üretir", async () => {
    const vectors: [number, string][] = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ];
    for (const [seconds, code] of vectors) {
      expect(await totpCode(SECRET, currentStep(seconds * 1000)), String(seconds)).toBe(code);
    }
  });

  it("base32 gidiş-dönüş yapar, boşluk ve küçük harfi tolere eder, geçersiz karakteri reddeder", () => {
    const encoded = base32Encode(SECRET);
    expect(encoded).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(encoded)).toEqual(SECRET);
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq")).toEqual(SECRET);
    expect(base32Decode("GEZDGNBVGY3TQOJ1")).toBeNull();
  });

  it("bir önceki ve sonraki adımın kodunu kabul eder, daha uzağı reddeder", async () => {
    const now = 1_800_000_000_000;
    const step = currentStep(now);
    expect(await verifyTotp(SECRET, await totpCode(SECRET, step), 0, now)).toBe(step);
    expect(await verifyTotp(SECRET, await totpCode(SECRET, step - 1), 0, now)).toBe(step - 1);
    expect(await verifyTotp(SECRET, await totpCode(SECRET, step + 1), 0, now)).toBe(step + 1);
    expect(await verifyTotp(SECRET, await totpCode(SECRET, step - 2), 0, now)).toBeNull();
    expect(await verifyTotp(SECRET, "12345", 0, now)).toBeNull();
    expect(await verifyTotp(SECRET, "abcdef", 0, now)).toBeNull();
  });

  it("aynı kod ikinci kez kullanılamaz", async () => {
    const now = 1_800_000_000_000;
    const step = currentStep(now);
    const code = await totpCode(SECRET, step);
    expect(await verifyTotp(SECRET, code, step, now)).toBeNull();
    expect(await verifyTotp(SECRET, ` ${code.slice(0, 3)} ${code.slice(3)} `, step - 1, now)).toBe(step);
  });

  it("doğrulama uygulaması bağlantısı doğru parametreleri taşır", () => {
    const uri = otpauthUri("Kadir Başar", "hoca@ornek.com", "ABCDEF");
    expect(uri.startsWith("otpauth://totp/Kadir%20Ba%C5%9Far%3Ahoca%40ornek.com?")).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get("secret")).toBe("ABCDEF");
    expect(params.get("digits")).toBe("6");
    expect(params.get("period")).toBe("30");
  });
});
