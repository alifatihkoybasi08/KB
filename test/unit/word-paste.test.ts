// Word'den yapıştırmanın belgeye dokunmayan kuralları (src/client/paste-rules.ts): RTF'deki resimler, Word'ün stil
// sayfası, renkler ve liste imleri. Dönüştürücünün bütünü tarayıcıda denenir (test/e2e/ders-notlari-panel.spec.ts).
import { describe, expect, it } from "vitest";
import {
  hexToDataUrl,
  isColored,
  isHighlight,
  markerInfo,
  parseColor,
  parseDeclarations,
  parseStylesheet,
  romanValue,
  rtfImages,
  type Style,
} from "../../src/client/paste-rules.ts";
import { fromBase64, PNG_24x16 } from "../fixtures/images.ts";
import { WORD_RTF } from "../fixtures/word-paste.ts";

const PNG_HEX = Array.from(fromBase64(PNG_24x16), (byte) => byte.toString(16).padStart(2, "0")).join("");

describe("rtfImages: Word'ün panoya yazdığı resimler", () => {
  it("asıl resmi alır, eski programlar için yazılan yedeği (\\nonshppict) atlar", () => {
    expect(rtfImages(WORD_RTF)).toEqual([{ type: "image/png", hex: PNG_HEX }]);
  });

  it("resim verisi iç gruptan hemen sonra gelse de baş rakamları denetim sözcüğüne karışmaz", () => {
    // Word: \bliptag-<sayı>{\*\blipuid ...}<veri>. Grup atılınca araya boşluk girmezse \bliptag-12 verinin baştaki
    // rakamlarını da alırdı (89504 → \bliptag-1289504) ve resim bozulurdu.
    const rtf = "{\\*\\shppict{\\pict\\pngblip\\bliptag-12{\\*\\blipuid 0011aa}89504e470d0a1a0a0000}}";
    expect(rtfImages(rtf)).toEqual([{ type: "image/png", hex: "89504e470d0a1a0a0000" }]);
  });

  it("resimleri belgedeki sırayla döner; tarayıcının gösteremediği biçim (EMF, WMF) null", () => {
    const rtf = [
      "{\\rtf1",
      "{\\*\\shppict{\\pict\\pngblip\\picw10 89504e470d0a1a0a00000000}}",
      "{\\nonshppict{\\pict\\wmetafile8 0100090000030000000000000000}}",
      "{\\*\\shppict{\\pict\\jpegblip ffd8ffe0\r\n00104a464946000101}}",
      "{\\*\\shppict{\\pict\\emfblip 0100000088000000000000000000}}",
      "}",
    ].join("\r\n");
    expect(rtfImages(rtf)).toEqual([
      { type: "image/png", hex: "89504e470d0a1a0a00000000" },
      { type: "image/jpeg", hex: "ffd8ffe000104a464946000101" },
      null,
    ]);
  });

  it("kaçışlı ayraçlar (\\{ \\}) grup sayımını şaşırtmaz", () => {
    const rtf = [
      '{\\rtf1{\\field{\\*\\fldinst HYPERLINK "https://ornek.test" \\\\o "\\}\\{"}{\\fldrslt bağlantı}}',
      "{\\nonshppict{\\pict\\wmetafile8 \\{0100090000030000000000000000}}",
      "{\\*\\shppict{\\pict\\pngblip 89504e470d0a1a0a00000000}}}",
    ].join("");
    expect(rtfImages(rtf)).toEqual([{ type: "image/png", hex: "89504e470d0a1a0a00000000" }]);
  });

  it("çok kısa ya da tek sayıda onaltılık rakamlı veri resim sayılmaz", () => {
    expect(rtfImages("{\\pict\\pngblip 89504e47}")).toEqual([null]);
    expect(rtfImages("{\\pict\\pngblip 89504e470d0a1a0a0}")).toEqual([null]);
    expect(rtfImages("{\\rtf1 resimsiz metin\\par}")).toEqual([]);
  });

  it("veriden data: adresi üretir", () => {
    const url = hexToDataUrl({ type: "image/png", hex: PNG_HEX });
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    expect(fromBase64(url.slice("data:image/png;base64,".length))).toEqual(fromBase64(PNG_24x16));
  });
});

describe("Word'ün stil sayfası", () => {
  it("yalnız dönüştürücünün baktığı özellikleri okur; adı ve değeri küçük harfe çevirir, !important'ı atar", () => {
    const style: Style = new Map();
    parseDeclarations(
      "COLOR: Red; mso-highlight:yellow; font-size:12pt; :bos; text-decoration:underline !important",
      style,
    );
    expect([...style]).toEqual([
      ["color", "red"],
      ["mso-highlight", "yellow"],
      ["text-decoration", "underline"],
    ]);
  });

  it("@ kurallarını (iç içe olanlar dahil), yorumları ve işe yaramayan kuralları atlar", () => {
    const css = `<!--
 /* Font Definitions */
 @font-face {font-family:"Cambria Math"; panose-1:2 4 5 3 5 4 6 3 2 4;}
 p.MsoNormal, li.MsoNormal, div.MsoNormal {margin:0cm; font-size:11.0pt; font-family:"Calibri",sans-serif;}
 p.MsoQuote, li.MsoQuote {mso-style-priority:29; text-align:center; font-style:italic; color:#404040;}
 span.Vurgu {mso-style-name:Vurgu; color:#C00000 !important; FONT-WEIGHT:Bold;}
 @page WordSection1 {size:595.3pt 841.9pt; margin:70.85pt;}
 @media print {p.MsoNormal {color:red;}}
 @list l0:level1 {mso-level-number-format:bullet; mso-level-text:\\F0B7;}
 .MsoChpDefault {font-family:"Calibri",sans-serif;}
-->`;
    expect(parseStylesheet(css).map((rule) => ({ selectors: rule.selectors, style: [...rule.style] }))).toEqual([
      {
        selectors: ["p.MsoQuote", "li.MsoQuote"],
        style: [
          ["text-align", "center"],
          ["font-style", "italic"],
          ["color", "#404040"],
        ],
      },
      {
        selectors: ["span.Vurgu"],
        style: [
          ["color", "#c00000"],
          ["font-weight", "bold"],
        ],
      },
    ]);
  });
});

describe("renkler", () => {
  it("onaltılık, rgb() ve adı verilen renkleri okur; saydam ve bilinmeyen renk null", () => {
    expect(parseColor("#C00000")).toEqual([192, 0, 0]);
    expect(parseColor("#abc")).toEqual([170, 187, 204]);
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
    expect(parseColor("rgb(10 20 30 / 50%)")).toEqual([10, 20, 30]);
    expect(parseColor("rgba(1, 2, 3, 0)")).toBeNull();
    expect(parseColor("WindowText")).toEqual([0, 0, 0]);
    expect(parseColor("inherit")).toBeNull();
  });

  it("yazı rengi: siyah, gri ve beyaz renkli sayılmaz; koyu lacivert ve kırmızı sayılır", () => {
    for (const color of ["#C00000", "red", "#1F3864", "rgb(0, 112, 192)", "#7030A0"]) {
      expect(isColored(color), color).toBe(true);
    }
    for (const color of ["windowtext", "#404040", "#7F7F7F", "gray", "white", "#F2F2FF", "auto", ""]) {
      expect(isColored(color), color).toBe(false);
    }
  });

  it("arka plan: beyaz, saydam ve çok açık renk fosforlu kalem sayılmaz", () => {
    for (const value of ["yellow", "#FFFF00", "background: #00FF00 none", "silver", "rgb(255, 230, 0)"]) {
      expect(isHighlight(value), value).toBe(true);
    }
    for (const value of ["white", "transparent", "none", "auto", "", "#F2F2F2", "white none repeat", "rgba(0,0,0,0)"]) {
      expect(isHighlight(value), value).toBe(false);
    }
  });
});

describe("liste imleri", () => {
  it("numaralı listenin türünü ve başlangıcını okur", () => {
    expect(markerInfo("1.")).toEqual({ ordered: true, type: null, start: 1 });
    expect(markerInfo("12)")).toEqual({ ordered: true, type: null, start: 12 });
    expect(markerInfo("(3)")).toEqual({ ordered: true, type: null, start: 3 });
    expect(markerInfo(" 2 . ")).toEqual({ ordered: true, type: null, start: 2 });
    expect(markerInfo("a.")).toEqual({ ordered: true, type: "a", start: 1 });
    expect(markerInfo("C)")).toEqual({ ordered: true, type: "A", start: 3 });
    expect(markerInfo("i.")).toEqual({ ordered: true, type: "i", start: 1 });
    expect(markerInfo("iv.")).toEqual({ ordered: true, type: "i", start: 4 });
    expect(markerInfo("XII.")).toEqual({ ordered: true, type: "I", start: 12 });
  });

  it("tek harfli imlerden yalnız i. Roma rakamıdır: c. ve d. harfli listedir", () => {
    expect(markerInfo("c.")).toEqual({ ordered: true, type: "a", start: 3 });
    expect(markerInfo("d)")).toEqual({ ordered: true, type: "a", start: 4 });
  });

  it("madde imleri numarasız listedir", () => {
    for (const marker of ["•", "·", "o", "§", "-", "▪"]) {
      expect(markerInfo(marker), marker).toEqual({ ordered: false, type: null, start: 1 });
    }
  });

  it("Roma rakamının değeri", () => {
    expect(romanValue("xiv")).toBe(14);
    expect(romanValue("mcmxc")).toBe(1990);
    expect(romanValue("iiii")).toBe(4);
    expect(romanValue("")).toBe(0);
  });
});
