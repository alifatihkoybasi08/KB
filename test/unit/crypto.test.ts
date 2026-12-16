import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  decryptJson,
  encryptJson,
  hmacBase64Url,
  hmacHex,
  randomToken,
  sha256Hex,
  timingSafeEqual,
} from "../../src/lib/crypto.ts";

const SECRET = "birim-testi-icin-gizli-deger-0123456789abcdef";

describe("kriptografik yardımcılar", () => {
  it("SHA-256 bilinen değeri üretir", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("HMAC amaç başına farklı ve kararlıdır", async () => {
    const a = await hmacHex(SECRET, "ip", "203.0.113.5");
    expect(a).toBe(await hmacHex(SECRET, "ip", "203.0.113.5"));
    expect(a).not.toBe(await hmacHex(SECRET, "cihaz", "203.0.113.5"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await hmacBase64Url(SECRET, "takip", "x")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("base64url gidiş-dönüş yapar ve bozuk girdiyi reddeder", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
    expect(base64UrlDecode("***")).toBeNull();
  });

  it("rastgele anahtar istenen uzunlukta ve URL güvenlidir", () => {
    const token = randomToken(18);
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(randomToken(18)).not.toBe(token);
  });

  it("sabit zamanlı karşılaştırma doğru sonuç verir", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });

  it("şifreleme gidiş-dönüş yapar; yanlış anahtar, yanlış kayıt ya da bozulmuş veri çözülmez", async () => {
    const payload = await encryptJson(SECRET, { email: "ogrenci@ornek.com" }, "notify:1");
    expect(payload.startsWith("v1.")).toBe(true);
    expect(payload).not.toContain("ogrenci");
    expect(await decryptJson(SECRET, payload, "notify:1")).toEqual({ email: "ogrenci@ornek.com" });
    expect(await decryptJson(SECRET, payload, "notify:2")).toBeNull();
    expect(await decryptJson(`${SECRET}-baska`, payload, "notify:1")).toBeNull();
    // Sondan ikinci karakter değiştirilir (her zaman veri taşır); yerine ondan farklı bir harf yazılır.
    const at = payload.length - 2;
    const tampered = payload.slice(0, at) + (payload[at] === "A" ? "B" : "A") + payload.slice(at + 1);
    expect(await decryptJson(SECRET, tampered, "notify:1")).toBeNull();
    expect(await decryptJson(SECRET, "v0.abc", "notify:1")).toBeNull();
  });

  it("aynı değer her şifrelemede farklı görünür (rastgele IV)", async () => {
    const a = await encryptJson(SECRET, "x");
    const b = await encryptJson(SECRET, "x");
    expect(a).not.toBe(b);
  });
});
