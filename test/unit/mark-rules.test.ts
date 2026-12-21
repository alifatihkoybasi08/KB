// Paneldeki biçim düğmelerinin kuralları (kalın, italik, altı çizili): işaret koyma, kaldırma, sözcük seçme, birkaç
// satır; ve düz metindeki altı çizili işaretin ("++metin++") parçalanması.
import { describe, expect, it } from "vitest";
import { type Mark, toggleMark } from "../../src/client/mark-rules.ts";
import { renderMarkdown } from "../../src/lib/markdown.ts";
import { stripUnderline, underlineAt, underlinePieces } from "../../src/shared/markup.ts";

/** Metinde seçimi köşeli ayraçla gösterir: "bir [iki] üç". Sonuç da aynı biçimde döner. */
function run(source: string, mark: Mark): string | null {
  const from = source.indexOf("[");
  const to = source.indexOf("]") - 1;
  const value = source.replace("[", "").replace("]", "");
  const edit = toggleMark(value, from, to, mark);
  if (!edit) return null;
  const next = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  return `${next.slice(0, edit.selectStart)}[${next.slice(edit.selectStart, edit.selectEnd)}]${next.slice(edit.selectEnd)}`;
}

describe("biçim düğmeleri", () => {
  it("seçili yazıya işaret konur, yeniden basınca kalkar; seçim yerinde kalır", () => {
    expect(run("bir [iki üç] dört", "++")).toBe("bir ++[iki üç]++ dört");
    expect(run("bir ++[iki üç]++ dört", "++")).toBe("bir [iki üç] dört");
    expect(run("bir [++iki üç++] dört", "++")).toBe("bir [iki üç] dört");
    expect(run("[tamamı]", "**")).toBe("**[tamamı]**");
    expect(run("**[tamamı]**", "**")).toBe("[tamamı]");
  });

  it("ters yönde yapılan seçim de çalışır", () => {
    expect(toggleMark("bir iki", 7, 4, "*")).toEqual({ start: 4, end: 7, text: "*iki*", selectStart: 5, selectEnd: 8 });
  });

  it("seçimin iki ucundaki boşluk işaretin dışında kalır", () => {
    expect(run("bir[ iki ]üç", "**")).toBe("bir **[iki]** üç");
    expect(run("bir[   ]iki", "**")).toBeNull();
  });

  it("seçim yokken imlecin üstündeki sözcük işaretlenir; Türkçe harf ve kesme işareti sözcüğe dahildir", () => {
    expect(run("Bugün çalışk[]andı.", "++")).toBe("Bugün ++[çalışkandı]++.");
    expect(run("Kitabı Ali'ni[]n aldı", "**")).toBe("Kitabı **[Ali'nin]** aldı");
    expect(run("Bugün ++çalışk[]andı++.", "++")).toBe("Bugün [çalışkandı].");
  });

  it("sözcük yoksa iki işaret konur ve imleç aralarına gelir; boş işaret yeniden basınca silinir", () => {
    expect(run("bir  []  iki", "**")).toBe("bir  **[]**  iki");
    expect(run("bir  **[]**  iki", "**")).toBe("bir  []  iki");
    expect(run("[]", "++")).toBe("++[]++");
  });

  it("kalın ve italik birlikte durur; biri kalkınca öteki kalır", () => {
    expect(run("**[sözcük]**", "*")).toBe("***[sözcük]***");
    expect(run("***[sözcük]***", "**")).toBe("*[sözcük]*");
    expect(run("***[sözcük]***", "*")).toBe("**[sözcük]**");
    // Kalının içinde italik aranırken "**" italik sayılmaz.
    expect(run("**[sözcük]**", "++")).toBe("**++[sözcük]++**");
  });

  it("seçimin içindeki aynı işaret atılır: iç içe işaret sayfada yıldız olarak görünmez", () => {
    expect(run("[bir **iki** üç]", "**")).toBe("**[bir iki üç]**");
    expect(run("[bir ++iki++ üç]", "++")).toBe("++[bir iki üç]++");
    expect(run("[bir *iki* üç]", "**")).toBe("**[bir *iki* üç]**");
  });

  it("birkaç satırda her satır ayrı işaretlenir; liste imi, başlık ve boş satır dışarıda kalır", () => {
    expect(run("[- bir\n- iki\n\n1. üç\n## dört]", "**")).toBe("[- **bir**\n- **iki**\n\n1. **üç**\n## **dört**]");
    expect(run("[- **bir**\n- **iki**]", "**")).toBe("[- bir\n- iki]");
    // Biri işaretsizse hepsi işaretlenir.
    expect(run("[**bir**\niki]", "**")).toBe("[**bir**\n**iki**]");
  });

  it("işaretli yazı sitede doğru biçimle görünür", () => {
    const apply = (source: string, mark: Mark) => renderMarkdown((run(source, mark) ?? "").replace(/[[\]]/g, ""), 3);
    expect(apply("Bu [söz] önemli", "++")).toBe("<p>Bu <u>söz</u> önemli</p>\n");
    expect(apply("Bu **[söz]** önemli", "*")).toBe("<p>Bu <em><strong>söz</strong></em> önemli</p>\n");
    expect(apply("[- bir\n- iki]", "**")).toBe(
      "<ul>\n<li><strong>bir</strong></li>\n<li><strong>iki</strong></li>\n</ul>\n",
    );
  });
});

describe("altı çizili yazı", () => {
  it("düz metin altı çizili ve düz parçalara ayrılır", () => {
    expect(underlinePieces("Bu ++altı çizili++ söz")).toEqual([
      { text: "Bu ", underline: false },
      { text: "altı çizili", underline: true },
      { text: " söz", underline: false },
    ]);
    expect(underlinePieces("++a++++b++").map((piece) => piece.text)).toEqual(["a", "b"]);
    expect(underlinePieces("işaret yok")).toEqual([{ text: "işaret yok", underline: false }]);
    expect(underlinePieces("")).toEqual([]);
  });

  it("işaret gibi görünen yazıya dokunulmaz: boşlukla başlayan, kapanmayan ya da satır sonunu aşan", () => {
    for (const plain of ["C++ ve Java", "5 ++ 6 ++ 7", "++açık kaldı", "++++", "++bir\niki++", "i++"]) {
      expect(underlinePieces(plain), plain).toEqual([{ text: plain, underline: false }]);
      expect(stripUnderline(plain), plain).toBe(plain);
    }
  });

  it("işaretler atılınca metin kalır", () => {
    expect(stripUnderline("Bu ++altı çizili++ ve ++bu++ da")).toBe("Bu altı çizili ve bu da");
  });

  it("Markdown işleyicisinin aradığı yerde başlayan parça", () => {
    expect(underlineAt("Bu ++söz++ bir", 3)).toEqual({ start: 5, end: 8, after: 10 });
    expect(underlineAt("Bu ++söz++ bir", 0)).toBeNull();
  });

  it("Markdown metninde de çalışır; öteki biçimlerle iç içe geçer, kod ve bağlantı bozulmaz", () => {
    expect(renderMarkdown("Bu ++altı çizili++ söz", 3)).toBe("<p>Bu <u>altı çizili</u> söz</p>\n");
    expect(renderMarkdown("++altı **kalın** söz++", 3)).toBe("<p><u>altı <strong>kalın</strong> söz</u></p>\n");
    expect(renderMarkdown("**++ikisi++**", 3)).toBe("<p><strong><u>ikisi</u></strong></p>\n");
    expect(renderMarkdown("C++ ve C++ aynı", 3)).toBe("<p>C++ ve C++ aynı</p>\n");
    expect(renderMarkdown("++<b>x</b>++", 3)).toBe("<p><u>&lt;b&gt;x&lt;/b&gt;</u></p>\n");
  });
});
