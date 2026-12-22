import { describe, expect, it } from "vitest";
import faviconSource from "../../public/favicon.svg?raw";
import { DEFAULT_SETTINGS, SETTINGS_SCHEMAS, settingsFromRows } from "../../src/lib/settings.ts";
import {
  DEFAULT_THEME_ID,
  faviconMarkSymbol,
  hexToRgbTriplet,
  isThemeId,
  previewThemeFromUrl,
  scopedThemesCss,
  squareFavicon,
  THEME_IDS,
  THEMES,
  type ThemeColors,
  themedFavicon,
  themeOrDefault,
  themesCss,
} from "../../src/shared/themes.ts";

// WCAG 2.x göreli parlaklık ve kontrast oranı.
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = hexToRgbTriplet(hex)
    .split(" ")
    .map((part) => {
      const c = Number(part) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** fg rengini alpha saydamlığıyla bg üstüne koyunca görünen renk. */
function blend(fg: string, alpha: number, bg: string): string {
  const f = hexToRgbTriplet(fg).split(" ").map(Number);
  const b = hexToRgbTriplet(bg).split(" ").map(Number);
  return `#${f
    .map((v, i) =>
      Math.round(v * alpha + (b[i] ?? 0) * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

// Sitedeki sabit renkler (src/styles/site.css): kartlar beyaz, hata renkleri temadan bağımsız.
const WHITE = "#ffffff";
const DANGER = "#a4161a";
const DANGER_SOFT = "#fbe4e2";
const SUCCESS = "#2f6b2f";

/** Sitede yan yana gelen renk çiftleri: [ad, ön plan, arka plan, en düşük oran]. */
function pairs(c: ThemeColors): [string, string, string, number][] {
  return [
    // Yazılar (WCAG AA: 4.5)
    ["yazı / zemin", c.ink, c.bg, 4.5],
    ["yazı / kart", c.ink, WHITE, 4.5],
    ["yazı / pastel bant", c.ink, c.highlight, 4.5],
    ["yazı / açık pastel", c.ink, c.highlightSoft, 4.5],
    ["yazı / açık mürekkep", c.ink, c.inkSoft, 4.5],
    ["yazı / açık vurgu", c.ink, c.accentSoft, 4.5],
    ["yazı / hata zemini", c.ink, DANGER_SOFT, 4.5],
    ["zemin rengi yazı / koyu bant", c.bg, c.ink, 4.5],
    ["zemin rengi yazı / koyu düğme üzeri", c.bg, c.ink600, 4.5],
    ["soluk yazı (%78) / koyu bant", blend(c.bg, 0.78, c.ink), c.ink, 4.5],
    ["beyaz / düğme", WHITE, c.accent, 4.5],
    ["beyaz / düğme üzeri", WHITE, c.accentDark, 4.5],
    ["beyaz / koyu bant", WHITE, c.ink, 4.5],
    ["beyaz / video oynatıcı", WHITE, c.inkDeep, 4.5],
    ["beyaz / süre rozeti (%86)", WHITE, blend(c.inkDeep, 0.86, WHITE), 4.5],
    ["vurgu yazı / zemin", c.accent, c.bg, 4.5],
    ["vurgu yazı / kart", c.accent, WHITE, 4.5],
    ["koyu vurgu / açık vurgu", c.accentDark, c.accentSoft, 4.5],
    ["pastel yazı / koyu bant", c.highlight, c.ink, 4.5],
    ["pastel yazı / koyu düğme üzeri", c.highlight, c.ink600, 4.5],
    ["soluk yazı / zemin", c.muted, c.bg, 4.5],
    ["soluk yazı / kart", c.muted, WHITE, 4.5],
    ["soluk yazı / açık mürekkep", c.muted, c.inkSoft, 4.5],
    ["soluk yazı / açık pastel", c.muted, c.highlightSoft, 4.5],
    ["hata yazısı / zemin", DANGER, c.bg, 4.5],
    // Kendini Dene deneme sınavı: az kalan süre şeridi ve sonucun sayı kutuları (kartta %5 mürekkep).
    ["beyaz / az kalan süre", WHITE, DANGER, 4.5],
    ["yazı / sonuç kutusu", c.ink, blend(c.ink, 0.05, WHITE), 4.5],
    ["soluk yazı / sonuç kutusu", c.muted, blend(c.ink, 0.05, WHITE), 4.5],
    ["doğru sayısı / sonuç kutusu", SUCCESS, blend(c.ink, 0.05, WHITE), 4.5],
    ["yanlış sayısı / sonuç kutusu", DANGER, blend(c.ink, 0.05, WHITE), 4.5],
    // Takvim: hafta sonu sütunlarının zemini (kartta %3 mürekkep).
    ["yazı / hafta sonu", c.ink, blend(c.ink, 0.03, WHITE), 4.5],
    ["soluk yazı / hafta sonu", c.muted, blend(c.ink, 0.03, WHITE), 4.5],
    // İmza logosu ince çizgilidir: yazı kadar okunaklı olmalı.
    ["imza logosu / zemin", c.ink, c.bg, 4.5],
    ["imza logosu üzeri / zemin", c.ink600, c.bg, 4.5],
    // Yazı olmayan öğeler (WCAG 1.4.11: 3)
    ["düğme / pastel bant", c.accent, c.highlight, 3],
    // Site simgesi ve alt bilgideki işaret: mürekkep dairede pastel kalem ucu (üzerine gelince zemin rengi).
    ["kalem ucu / simge dairesi", c.highlight, c.ink, 3],
    ["kalem ucu üzeri / simge dairesi", c.bg, c.ink, 3],
    ["simge dairesi / pastel bant", c.ink, c.highlight, 3],
    ["odak çizgisi (yazı rengi) / zemin", c.ink, c.bg, 3],
    ["odak çizgisi (pastel) / koyu bant", c.highlight, c.ink, 3],
  ];
}

describe("renk temaları", () => {
  it("kimlikler benzersiz, adreste ve CSS'te güvenle kullanılabilir", () => {
    expect(new Set(THEME_IDS).size).toBe(THEMES.length);
    for (const id of THEME_IDS) expect(id).toMatch(/^[a-z]+$/);
    expect(new Set(THEMES.map((theme) => theme.name)).size).toBe(THEMES.length);
  });

  it("varsayılan tema listenin ilkidir ve sitenin ilk renklerini birebir korur", () => {
    expect(DEFAULT_THEME_ID).toBe("lacivert");
    expect(THEMES[0].id).toBe(DEFAULT_THEME_ID);
    expect(THEMES[0].colors).toEqual({
      bg: "#f7f5ef",
      ink: "#003f72",
      ink600: "#0f5591",
      inkSoft: "#e2e9f0",
      inkDeep: "#001a30",
      accent: "#ba4a33",
      accentDark: "#9c3c28",
      accentSoft: "#f6e1da",
      highlight: "#c5dd37",
      highlightSoft: "#eef4c8",
      muted: "#4a6a8a",
    });
  });

  it("bütün renkler #rrggbb biçiminde ve her temada farklı", () => {
    for (const theme of THEMES) {
      for (const value of Object.values(theme.colors)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
    }
    const signatures = THEMES.map((theme) => `${theme.colors.ink}/${theme.colors.highlight}/${theme.colors.accent}`);
    expect(new Set(signatures).size).toBe(THEMES.length);
  });

  for (const theme of THEMES) {
    it(`“${theme.name}” teması okunabilirlik kurallarını sağlar`, () => {
      const failures = pairs(theme.colors)
        .map(([name, fg, bg, min]) => ({ name, ratio: contrast(fg, bg), min }))
        .filter((pair) => pair.ratio < pair.min)
        .map((pair) => `${pair.name}: ${pair.ratio.toFixed(2)} < ${pair.min}`);
      expect(failures).toEqual([]);
    });
  }

  it("CSS'te varsayılan tema :root'a, diğerleri data-theme seçicisine yazılır", () => {
    const css = themesCss();
    const blocks = [...css.matchAll(/(:root(?:\[data-theme="([a-z]+)"\])?) \{([^}]*)\}/g)];
    expect(blocks.map((block) => block[2] ?? DEFAULT_THEME_ID)).toEqual(THEME_IDS);
    for (const [index, block] of blocks.entries()) {
      const colors = THEMES[index]?.colors as ThemeColors;
      const body = block[3] ?? "";
      for (const name of [
        "--bg",
        "--bg-rgb",
        "--ink",
        "--ink-rgb",
        "--ink-600",
        "--ink-soft",
        "--ink-deep",
        "--ink-deep-rgb",
        "--accent",
        "--accent-dark",
        "--accent-soft",
        "--highlight",
        "--highlight-rgb",
        "--highlight-soft",
        "--muted",
      ]) {
        expect(body).toContain(`${name}: `);
      }
      expect(body).toContain(`--ink: ${colors.ink};`);
      expect(body).toContain(`--ink-rgb: ${hexToRgbTriplet(colors.ink)};`);
    }
    expect(hexToRgbTriplet("#003f72")).toBe("0 63 114");
    expect(() => hexToRgbTriplet("#03f")).toThrow();
  });

  it("panelde takvim sitenin temasıyla görünür: aynı değişkenler yalnız .site-colors öğesine yazılır", () => {
    const css = scopedThemesCss();
    const blocks = [...css.matchAll(/^((?::root\[data-theme="([a-z]+)"\] )?\.site-colors) \{([^}]*)\}/gm)];
    expect(blocks.map((block) => block[2] ?? DEFAULT_THEME_ID)).toEqual(THEME_IDS);
    const siteBlocks = [...themesCss().matchAll(/:root[^{]* \{([^}]*)\}/g)];
    expect(blocks.map((block) => block[3])).toEqual(siteBlocks.map((block) => block[1]));
    // Panelin kendi renkleri değişmez: kök öğeye yazılan kural yok.
    expect(css).not.toMatch(/:root(\[[^\]]*\])? \{/);
  });

  it("önizleme parametresi yalnız tanınan temayı kabul eder", () => {
    expect(previewThemeFromUrl("https://ornek.com/?tema=lavanta")).toBe("lavanta");
    expect(previewThemeFromUrl("https://ornek.com/sorular?sinav=ales&tema=gul")).toBe("gul");
    expect(previewThemeFromUrl("https://ornek.com/?tema=LAVANTA")).toBeNull();
    expect(previewThemeFromUrl("https://ornek.com/?tema=%3Cscript%3E")).toBeNull();
    expect(previewThemeFromUrl("https://ornek.com/?tema=")).toBeNull();
    expect(previewThemeFromUrl("https://ornek.com/")).toBeNull();
    expect(isThemeId("nane")).toBe(true);
    expect(isThemeId("toString")).toBe(false);
    expect(themeOrDefault("yok").id).toBe(DEFAULT_THEME_ID);
    expect(themeOrDefault(undefined).id).toBe(DEFAULT_THEME_ID);
  });
});

describe("görünüm ayarı", () => {
  it("varsayılanı ilk temadır; kayıtlı tema okunur", () => {
    expect(DEFAULT_SETTINGS.appearance.theme).toBe(DEFAULT_THEME_ID);
    const settings = settingsFromRows([{ key: "appearance", value: JSON.stringify({ theme: "seftali" }) }]);
    expect(settings.appearance.theme).toBe("seftali");
  });

  it("tanınmayan ya da bozuk kayıtta site varsayılan temayla açılır", () => {
    for (const value of [JSON.stringify({ theme: "kaldirilmis-tema" }), JSON.stringify({ theme: 3 }), "{bozuk"]) {
      const settings = settingsFromRows([{ key: "appearance", value }]);
      expect(settings.appearance.theme).toBe(DEFAULT_THEME_ID);
    }
    const valid = { ...DEFAULT_SETTINGS.appearance, theme: "gokyuzu" };
    expect(SETTINGS_SCHEMAS.appearance.safeParse(valid).success).toBe(true);
    expect(SETTINGS_SCHEMAS.appearance.safeParse({ ...valid, theme: "mor" }).success).toBe(false);
  });

  it("logo varsayılan olarak imzadır; logo seçimi olmayan eski kayıt imzayla ve kendi temasıyla açılır", () => {
    expect(DEFAULT_SETTINGS.appearance.signatureLogo).toBe(true);
    const old = settingsFromRows([{ key: "appearance", value: JSON.stringify({ theme: "gokyuzu" }) }]);
    expect(old.appearance).toEqual({ ...DEFAULT_SETTINGS.appearance, theme: "gokyuzu", signatureLogo: true });
    const text = settingsFromRows([
      { key: "appearance", value: JSON.stringify({ theme: "gokyuzu", signatureLogo: false }) },
    ]);
    expect(text.appearance).toEqual({ ...DEFAULT_SETTINGS.appearance, theme: "gokyuzu", signatureLogo: false });
    expect(
      SETTINGS_SCHEMAS.appearance.safeParse({ ...DEFAULT_SETTINGS.appearance, signatureLogo: "evet" }).success,
    ).toBe(false);
  });

  it("logonun solundaki animasyon varsayılan olarak açıktır; animasyon alanları olmayan eski kayıtta da görünür", () => {
    expect(DEFAULT_SETTINGS.appearance).toMatchObject({
      mascot: true,
      mascotKey: "",
      mascotStillKey: "",
      mascotPlayMs: 0,
    });
    // Canlıdaki kayıt animasyondan önce yazıldı: {"theme":...,"signatureLogo":false}.
    const live = settingsFromRows([
      { key: "appearance", value: JSON.stringify({ theme: "adacayi", signatureLogo: false }) },
    ]);
    expect(live.appearance).toEqual({
      theme: "adacayi",
      signatureLogo: false,
      mascot: true,
      mascotKey: "",
      mascotStillKey: "",
      mascotPlayMs: 0,
      // Paylaşım görseli yüklenmemiş: ana sayfadaki fotoğraf kullanılır (src/views/public/layout.tsx).
      shareImageKey: "",
    });
    const off = settingsFromRows([
      { key: "appearance", value: JSON.stringify({ theme: "adacayi", signatureLogo: false, mascot: false }) },
    ]);
    expect(off.appearance.mascot).toBe(false);
    // Oynama süresi en çok 5 saniyedir (src/lib/animation.ts); geçersiz kayıt bütünüyle varsayılana döner.
    for (const mascotPlayMs of [5001, -1, 1.5]) {
      expect(SETTINGS_SCHEMAS.appearance.safeParse({ ...DEFAULT_SETTINGS.appearance, mascotPlayMs }).success).toBe(
        false,
      );
    }
    expect(SETTINGS_SCHEMAS.appearance.safeParse({ ...DEFAULT_SETTINGS.appearance, mascotPlayMs: 5000 }).success).toBe(
      true,
    );
  });
});

/** Yoldaki noktalar (M, L ve yayın bitişi) ve yayların yarıçapı: public/favicon.svg yalnız bunları kullanır. */
function pathGeometry(d: string): { points: [number, number][]; arcRadii: number[] } {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const points: [number, number][] = [];
  const arcRadii: number[] = [];
  let command = "";
  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i] ?? "";
    if (/^[A-Za-z]$/.test(token)) {
      command = token;
      i += 1;
      if (command === "Z") continue;
    }
    if (command === "M" || command === "L") {
      points.push([Number(tokens[i]), Number(tokens[i + 1])]);
      i += 2;
    } else if (command === "A") {
      arcRadii.push(Number(tokens[i]), Number(tokens[i + 1]));
      points.push([Number(tokens[i + 5]), Number(tokens[i + 6])]);
      i += 7;
    } else {
      throw new Error(`Beklenmeyen komut: ${command}`);
    }
  }
  return { points, arcRadii };
}

describe("site simgesi (kalem ucu)", () => {
  const base = THEMES[0].colors;
  const markPath = /<path fill="#[0-9a-f]{6}" d="([^"]+)"\/>/.exec(faviconSource)?.[1] ?? "";

  it("kaynak dosya: mürekkep renginde tek daire, pastel renkte tek kalem ucu ve başlık", () => {
    expect(faviconSource).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">/);
    expect(faviconSource).toContain("<title>Kadir Başar</title>");
    expect(faviconSource.match(/<circle /g)?.length).toBe(1);
    expect(faviconSource).toContain(`<circle cx="50" cy="50" r="50" fill="${base.ink}"/>`);
    expect(faviconSource.match(/<path /g)?.length).toBe(1);
    expect(faviconSource).toContain(`<path fill="${base.highlight}" d="`);
    // Simgede yazı yoktur (yazı tipi her cihazda bulunmaz).
    expect(faviconSource).not.toContain("<text");
  });

  it("uç dairenin içinde boşlukla durur; Android'in maskelenen simgesinde güvenli alanda kalır", () => {
    const { points, arcRadii } = pathGeometry(markPath);
    expect(points.length).toBeGreaterThan(8);
    const farthest = Math.max(...points.map(([x, y]) => Math.hypot(x - 50, y - 50)));
    // Daire yarıçapı 50: uç kenara en az 12 birim uzak.
    expect(farthest).toBeLessThanOrEqual(38);
    // Maskelenen simgede uç 0.8 ölçekle çizilir; güvenli alan çapın %80'i (yarıçap 40).
    expect(farthest * 0.8).toBeLessThan(40 * 0.8);
    // Tek yay mürekkep deliğidir: küçük bir daire.
    expect(arcRadii.length).toBe(2);
    for (const radius of arcRadii) expect(radius).toBeLessThan(8);
  });

  it("her tema için sekme simgesi o temanın renkleriyle üretilir", () => {
    for (const theme of THEMES) {
      const themed = themedFavicon(faviconSource, theme.colors);
      expect(themed, theme.id).toContain(`<circle cx="50" cy="50" r="50" fill="${theme.colors.ink}"/>`);
      expect(themed, theme.id).toContain(`<path fill="${theme.colors.highlight}" d="${markPath}"/>`);
      if (theme.id !== DEFAULT_THEME_ID) expect(themed, theme.id).not.toContain(base.ink);
    }
    expect(() => themedFavicon("<svg/>", THEMES[1].colors)).toThrow();
  });

  it("ana ekran için kare zeminli hâli: daire kareye döner, uç aynı kalır ya da merkezde küçülür", () => {
    const lavanta = themeOrDefault("lavanta");
    const themed = themedFavicon(faviconSource, lavanta.colors);
    const square = squareFavicon(themed);
    expect(square).not.toContain("<circle");
    expect(square).toContain(`<rect width="100" height="100" fill="${lavanta.colors.ink}"/>`);
    expect(square).toContain(`<path fill="${lavanta.colors.highlight}" d="${markPath}"/>`);
    expect(square).not.toContain("<g ");

    const maskable = squareFavicon(themed, 0.8);
    expect(maskable).toContain(`<rect width="100" height="100" fill="${lavanta.colors.ink}"/>`);
    expect(maskable).toContain(
      `<g transform="translate(50 50) scale(0.8) translate(-50 -50)"><path fill="${lavanta.colors.highlight}" d="${markPath}"/></g>`,
    );

    expect(() => squareFavicon('<svg><path fill="#000000" d="M0 0"/></svg>')).toThrow(/daire/);
    const twoMarks = faviconSource.replace("</svg>", `<path fill="${base.highlight}" d="M1 1"/></svg>`);
    expect(() => squareFavicon(twoMarks)).toThrow(/kalem ucu/);
  });

  it("alt bilgideki işaret: aynı çizim, rengi sayfadan gelir", () => {
    const symbol = faviconMarkSymbol(faviconSource, "kalem-ucu");
    expect(symbol).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><symbol id="kalem-ucu" viewBox="0 0 100 100"><path fill="currentColor" d="${markPath}"/></symbol></svg>\n`,
    );
    expect(symbol).not.toMatch(/#[0-9a-f]{6}/i);
    expect(() => faviconMarkSymbol("<svg/>", "kalem-ucu")).toThrow();
  });
});
