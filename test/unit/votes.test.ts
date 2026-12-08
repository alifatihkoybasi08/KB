import { describe, expect, it } from "vitest";
import { parseVote } from "../../src/services/votes.ts";
import { voteCount, voteLabel, voteSummary } from "../../src/views/public/components.tsx";

describe("soru oyları", () => {
  it("yalnız beğendim, beğenmedim ve geri al değerlerini kabul eder", () => {
    expect(parseVote("1")).toBe(1);
    expect(parseVote("-1")).toBe(-1);
    expect(parseVote("0")).toBe(0);
    for (const value of [null, undefined, "", " 1", "1 ", "+1", "01", "1.0", "2", "-0", "evet", 1, -1]) {
      expect(parseVote(value), String(value)).toBeNull();
    }
  });

  it("sayıları, düğme adlarını ve beğenme oranını Türkçe biçimde yazar", () => {
    expect(voteCount(0)).toBe("");
    expect(voteCount(7)).toBe("7");
    expect(voteCount(1234)).toBe("1.234");
    expect(voteLabel("Beğendim", 0)).toBe("Beğendim");
    expect(voteLabel("Beğendim", 17)).toBe("Beğendim (17 oy)");
    expect(voteLabel("Beğenmedim", 1500)).toBe("Beğenmedim (1.500 oy)");
    expect(voteSummary(0, 0)).toBe("");
    expect(voteSummary(17, 0)).toBe("Beğenme oranı %100 · 17 oy");
    expect(voteSummary(17, 1)).toBe("Beğenme oranı %94 · 18 oy");
    expect(voteSummary(0, 3)).toBe("Beğenme oranı %0 · 3 oy");
    expect(voteSummary(1, 2)).toBe("Beğenme oranı %33 · 3 oy");
    expect(voteSummary(999, 1001)).toBe("Beğenme oranı %50 · 2.000 oy");
  });
});
