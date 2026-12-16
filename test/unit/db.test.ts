import { describe, expect, it } from "vitest";
import { LIKE_PATTERN_MAX_BYTES, likePattern } from "../../src/lib/db.ts";

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("LIKE deseni", () => {
  it("özel karakterleri kaçırır", () => {
    expect(likePattern("fiil")).toBe("%fiil%");
    expect(likePattern("%50_a\\b")).toBe("%\\%50\\_a\\\\b%");
  });

  it("D1'in 50 baytlık sınırını aşmaz", () => {
    expect(likePattern("a".repeat(48))).toBe(`%${"a".repeat(48)}%`);
    expect(likePattern("a".repeat(60))).toBe(`%${"a".repeat(48)}%`);
    expect(likePattern("ş".repeat(25))).toBe(`%${"ş".repeat(24)}%`);
    for (const text of [
      "a".repeat(60),
      "ş".repeat(25),
      "ж".repeat(30),
      "%".repeat(30),
      `a${"_".repeat(30)}`,
      "😀".repeat(20),
      "aş".repeat(40),
      "\\".repeat(40),
    ]) {
      expect(bytes(likePattern(text)), text).toBeLessThanOrEqual(LIKE_PATTERN_MAX_BYTES);
    }
  });

  it("kaçış işaretini kaçırdığı karakterden ayırmaz, harfi bölmez", () => {
    // "%" kaçırılınca 2 bayt tutar: 47 harften sonra sığmaz, desen yalnız "\" ile bitmez.
    expect(likePattern(`${"a".repeat(47)}%`)).toBe(`%${"a".repeat(47)}%`);
    expect(likePattern(`${"a".repeat(46)}%`)).toBe(`%${"a".repeat(46)}\\%%`);
    // 47 bayttan sonra 2 baytlık "ş" sığmaz; yarım harf kalmaz.
    expect(likePattern(`${"a".repeat(47)}ş`)).toBe(`%${"a".repeat(47)}%`);
    expect(likePattern("😀".repeat(13))).toBe(`%${"😀".repeat(12)}%`);
  });
});
