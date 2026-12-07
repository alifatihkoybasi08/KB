// Testlerde gerçek bir uygunsuz kelime kullanılmaz: ek kelime listesine uydurma kelimeler eklenir.
import { describe, expect, it } from "vitest";
import { createContentFilter, defaultContentFilter } from "../../src/shared/content-filter.ts";

const EMPTY = { exact: [], prefix: [], allow: [] };

describe("uygunsuz ifade denetimi", () => {
  const filter = createContentFilter(EMPTY, ["zırzop", "+gulbak", "!gulbakmaz"]);

  it("tam kelimeyi büyük/küçük harf ve Türkçe I ayrımına takılmadan yakalar", () => {
    expect(filter.contains("Sen tam bir zırzop gibisin")).toBe(true);
    expect(filter.contains("ZIRZOP")).toBe(true);
    expect(filter.contains("zırzoplar")).toBe(false);
  });

  it("kök girişi ekli halleri yakalar, istisna girişi yanlış alarmı önler", () => {
    expect(filter.contains("gulbakçı")).toBe(true);
    expect(filter.contains("gulbakmaz")).toBe(false);
  });

  it("harf uzatma, araya boşluk koyma ve rakamla gizleme denemelerini yakalar", () => {
    expect(filter.contains("zıııırzoooop")).toBe(true);
    expect(filter.contains("z ı r z o p")).toBe(true);
    expect(filter.contains("g u l b a k")).toBe(true);
    expect(filter.contains("gulb4k")).toBe(true);
  });

  it("görünmez karakterle bölünmüş kelimeyi yakalar", () => {
    expect(filter.contains("zır​zop")).toBe(true);
  });

  it("kısa kök girişi yalnız tam kelime olarak eklenir (çok geniş yakalamayı önler)", () => {
    const short = createContentFilter(EMPTY, ["+abc"]);
    expect(short.contains("abc")).toBe(true);
    expect(short.contains("abcdef")).toBe(false);
  });

  it("varsayılan liste sıradan öğrenci sorularını engellemez", () => {
    for (const text of [
      "Merhaba hocam, paragraf sorusunda ana düşünceyi bulamadım.",
      "Sözel mantık tablosunda koşulları nasıl yerleştirmeliyim?",
      "Çekmecenin gözü yan anlam mı, mecaz anlam mı?",
      "Kitabın 54. sayfasındaki 12. soruyu anlamadım, yardımcı olur musunuz?",
      "Sıkıntı, malum, amaç, ağrı, şımarık, Ankara, İstanbul, sınav, ALES, DGS",
    ]) {
      expect(defaultContentFilter.contains(text), text).toBe(false);
    }
  });
});
