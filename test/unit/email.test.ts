import { describe, expect, it } from "vitest";
import { buildMime, encodeHeaderValue } from "../../src/lib/email.ts";

const decodeBase64Utf8 = (value: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0)));

describe("e-posta", () => {
  it("ASCII başlığı olduğu gibi, Türkçe başlığı RFC 2047 ile yazar", () => {
    expect(encodeHeaderValue("Hello")).toBe("Hello");
    const encoded = encodeHeaderValue("Sorunuz cevaplandı: Sözel mantık tablosu nasıl çizilir?");
    const words = encoded.split("\r\n ");
    for (const word of words) {
      expect(word).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
      expect(word.length).toBeLessThanOrEqual(75);
    }
    const decoded = words.map((word) => decodeBase64Utf8(word.slice(10, -2))).join("");
    expect(decoded).toBe("Sorunuz cevaplandı: Sözel mantık tablosu nasıl çizilir?");
  });

  it("başlığa satır sonu ile yeni başlık eklenemez", () => {
    expect(encodeHeaderValue("Konu\r\nBcc: kurban@ornek.com")).toBe("Konu Bcc: kurban@ornek.com");
  });

  it("geçersiz adresle ileti oluşturmaz", () => {
    const base = {
      from: "site@bildirim.kadirbasar.com",
      fromName: "Kadir Başar",
      subject: "x",
      text: "x",
      html: "<p>x</p>",
    };
    expect(() => buildMime({ ...base, to: "ogrenci@ornek.com" })).not.toThrow();
    expect(() => buildMime({ ...base, to: "ogrenci@ornek.com\r\nBcc: x@y.com" })).toThrow();
    expect(() => buildMime({ ...base, to: "ogrenci@ornek.com", replyTo: "<x>" })).toThrow();
  });

  it("çok parçalı ileti metin ve HTML bölümlerini taşır", () => {
    const mime = buildMime({
      from: "site@bildirim.kadirbasar.com",
      fromName: "Kadir Başar",
      to: "ogrenci@ornek.com",
      subject: "Sorunuz cevaplandı",
      text: "Merhaba",
      html: "<p>Merhaba</p>",
    });
    expect(mime).toContain("Content-Type: multipart/alternative;");
    expect(mime).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
    expect(mime).toContain("To: <ogrenci@ornek.com>");
    expect(mime).toContain("Auto-Submitted: auto-generated");
  });
});
