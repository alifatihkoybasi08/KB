import { describe, expect, it } from "vitest";
import { parseBuyLinks } from "../../src/data/public.ts";

describe("satın alma bağlantılarının çözülmesi", () => {
  it("veritabanından gelen sırayı korur", () => {
    const json = JSON.stringify([
      { label: "Benim Hocam", url: "https://benimhocam.com/kitap" },
      { label: 'D&R "Kitap"', url: "https://www.dr.com.tr/kitap?id=1&ref=kb" },
    ]);
    expect(parseBuyLinks(json)).toEqual([
      { label: "Benim Hocam", url: "https://benimhocam.com/kitap" },
      { label: 'D&R "Kitap"', url: "https://www.dr.com.tr/kitap?id=1&ref=kb" },
    ]);
  });

  it("bozuk ya da eksik değer sayfayı bozmaz: yalnız geçerli bağlantılar döner", () => {
    expect(parseBuyLinks(null)).toEqual([]);
    expect(parseBuyLinks("")).toEqual([]);
    expect(parseBuyLinks("[]")).toEqual([]);
    expect(parseBuyLinks("bozuk")).toEqual([]);
    expect(parseBuyLinks('{"label":"A","url":"https://a.test"}')).toEqual([]);
    expect(
      parseBuyLinks(
        JSON.stringify([
          null,
          3,
          { label: "Adressiz", url: "" },
          { url: "https://b.test" },
          { label: "B", url: "https://b.test" },
        ]),
      ),
    ).toEqual([{ label: "B", url: "https://b.test" }]);
  });
});
