// Ders notlarının kitabı: sayfalar ile adresler arasındaki çevrim (src/shared/note-book.ts).
import { describe, expect, it } from "vitest";
import { addressAt, type BookTopic, isPageHash, placeAt, sectionAt, topicAt } from "../../src/shared/note-book.ts";

// Örnek kitap: İçindekiler 5 sayfa; "bir" ve "iki" aynı sayfada başlar, "uc" ve "dort" sonraki sayfaların ortasında.
const PAGES = 20;
const topics: BookTopic[] = [
  { slug: "", title: "Ders Notları", page: 0 },
  { slug: "bir", title: "Bir", page: 5 },
  { slug: "iki", title: "İki", page: 5 },
  { slug: "uc", title: "Üç", page: 9 },
  { slug: "dort", title: "Dört", page: 15 },
];
const slugAt = (page: number, perView: number) => topics[topicAt(topics, page, perView)]?.slug;

describe("sectionAt", () => {
  it("sayfanın bölümünü bulur", () => {
    const firstPages = [0, 5, 9];
    expect([0, 4, 5, 8, 9, 30].map((page) => sectionAt(firstPages, page))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(sectionAt([], 3)).toBe(0);
  });
});

describe("topicAt", () => {
  it("tek sayfada: sayfada başlayan ilk konu, başlamıyorsa süren konu", () => {
    expect([0, 4, 5, 6, 8, 9, 10, 14, 15, 19].map((page) => slugAt(page, 1))).toEqual([
      "",
      "",
      "bir",
      "iki",
      "iki",
      "uc",
      "uc",
      "uc",
      "dort",
      "dort",
    ]);
  });

  it("iki yana açık defterde sağ sayfada başlayan konu da sayılır; İçindekiler'in son sayfası İçindekiler'dir", () => {
    expect([0, 2, 4, 6, 8, 10, 14, 18].map((page) => slugAt(page, 2))).toEqual([
      "",
      "",
      "",
      "iki",
      "uc",
      "uc",
      "dort",
      "dort",
    ]);
  });

  it("kitapta tek konu varsa (metin alınamadı) hep o konudur", () => {
    expect(topicAt([{ slug: "bir", title: "Bir", page: 0 }], 7, 2)).toBe(0);
  });
});

describe("addressAt ve placeAt", () => {
  it("konunun ilk sayfasında yalnız notun adresi, sonrakilerde konunun kaçıncı sayfası", () => {
    expect(addressAt(topics, 0, 1)).toBe("/ders-notlari");
    expect(addressAt(topics, 2, 1)).toBe("/ders-notlari#sayfa-3");
    expect(addressAt(topics, 5, 1)).toBe("/ders-notlari/bir");
    expect(addressAt(topics, 9, 1)).toBe("/ders-notlari/uc");
    expect(addressAt(topics, 12, 1)).toBe("/ders-notlari/uc#sayfa-4");
    // Konu sağ sayfada başlıyor.
    expect(addressAt(topics, 8, 2)).toBe("/ders-notlari/uc");
    expect(addressAt([], 3, 1)).toBe("/ders-notlari");
  });

  it("her sayfanın adresi yine o sayfayı açar", () => {
    for (const perView of [1, 2]) {
      for (let page = 0; page < PAGES; page += perView) {
        const [path = "", hash = ""] = addressAt(topics, page, perView).split(/(?=#)/);
        const place = placeAt(topics, PAGES, path, hash);
        const opened = Math.floor((place?.page ?? -1) / perView) * perView;
        expect(opened, `${perView} sayfa, ${page}`).toBe(page);
      }
    }
  });

  it("sayfa konunun dışına taşmaz: başka bir cihazda açılan bağlantı o konuda kalır", () => {
    expect(placeAt(topics, PAGES, "/ders-notlari/uc", "#sayfa-99")).toEqual({ topic: 3, page: 14 });
    expect(placeAt(topics, PAGES, "/ders-notlari/dort", "#sayfa-9999")).toEqual({ topic: 4, page: 19 });
    expect(placeAt(topics, PAGES, "/ders-notlari", "#sayfa-9")).toEqual({ topic: 0, page: 4 });
    expect(placeAt(topics, PAGES, "/ders-notlari/bir", "#sayfa-2")).toEqual({ topic: 1, page: 5 });
    expect(placeAt(topics, PAGES, "/ders-notlari/uc", "#sayfa-0")).toEqual({ topic: 3, page: 9 });
    expect(placeAt(topics, PAGES, "/ders-notlari/uc", "#icerik")).toEqual({ topic: 3, page: 9 });
  });

  it("kitapta olmayan adres açılmaz", () => {
    expect(placeAt(topics, PAGES, "/ders-notlari/olmayan", "")).toBeNull();
    expect(placeAt(topics, PAGES, "/videolar", "#sayfa-2")).toBeNull();
  });
});

describe("isPageHash", () => {
  it("yalnız boş ve #sayfa-N adresleri kitabın yerini gösterir", () => {
    expect(["", "#sayfa-1", "#sayfa-480"].every(isPageHash)).toBe(true);
    expect(["#icerik", "#sayfa-", "#sayfa-12345", "#sayfa-1a", "sayfa-1"].some(isPageHash)).toBe(false);
  });
});
