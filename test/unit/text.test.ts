import { describe, expect, it } from "vitest";
import { cleanInput, excerpt, foldForSearch, lowerTr, slugify } from "../../src/shared/text.ts";

describe("Türkçe metin yardımcıları", () => {
  it("Türkçe kurallarıyla küçük harfe çevirir", () => {
    expect(lowerTr("IĞDIR İZMİR")).toBe("ığdır izmir");
  });

  it("arama için Türkçe karakterleri ve aksanları katlar", () => {
    expect(foldForSearch("Çağdaş ŞİİR, Ölçü ve Üslûp!")).toBe("cagdas siir olcu ve uslup");
    expect(foldForSearch("  Sözcükte   Anlam\n1 ")).toBe("sozcukte anlam 1");
  });

  it("kesme işaretiyle ayrılan ekleri sözcükle birleştirir", () => {
    expect(foldForSearch("Türkiye'nin en çok okunan romanı")).toBe("turkiyenin en cok okunan romani");
    expect(foldForSearch("ALES’te 6'lı deneme")).toBe("aleste 6li deneme");
    expect(foldForSearch("tek ' başına")).toBe("tek basina");
  });

  it("URL kısa adı üretir ve uzun metni sözcük sınırında keser", () => {
    expect(slugify("Cümlede Anlam 4: Soru Çözümü (Anlam Yorumu)")).toBe("cumlede-anlam-4-soru-cozumu-anlam-yorumu");
    expect(slugify("2026 DGS 6'lı Deneme")).toBe("2026-dgs-6li-deneme");
    const long = slugify("paragraf ".repeat(20), 30);
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long.endsWith("-")).toBe(false);
    expect(slugify("!!!")).toBe("");
  });

  it("özeti sözcük sınırında kısaltır", () => {
    expect(excerpt("kısa metin", 20)).toBe("kısa metin");
    expect(excerpt("Bu cümle oldukça uzun bir cümledir ve kesilmelidir.", 25)).toBe("Bu cümle oldukça uzun…");
  });

  it("görünmez karakterleri temizler", () => {
    expect(cleanInput("​merhaba‍\r\ndünya  ")).toBe("merhaba\ndünya");
  });
});
