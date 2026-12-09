import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_SCHEMAS, settingsFromRows } from "../../src/lib/settings.ts";
import {
  DEFAULT_THEME_ID,
  hexToRgbTriplet,
  isThemeId,
  previewThemeFromUrl,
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
    // İmza logosu ince çizgilidir: yazı kadar okunaklı olmalı.
    ["imza logosu / zemin", c.ink, c.bg, 4.5],
    ["imza logosu üzeri / zemin", c.ink600, c.bg, 4.5],
    // Yazı olmayan öğeler (WCAG 1.4.11: 3)
    ["düğme / pastel bant", c.accent, c.highlight, 3],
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

  it("sekme simgesi temanın renkleriyle üretilir", () => {
    const base = THEMES[0].colors;
    const svg = `<svg><circle fill="${base.ink}"/><path fill="${base.highlight}" d="M0 0"/></svg>`;
    const lavanta = themeOrDefault("lavanta");
    const themed = themedFavicon(svg, lavanta.colors);
    expect(themed).toContain(`fill="${lavanta.colors.ink}"`);
    expect(themed).toContain(`fill="${lavanta.colors.highlight}"`);
    expect(themed).not.toContain(base.ink);
    expect(() => themedFavicon("<svg/>", lavanta.colors)).toThrow();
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
    expect(SETTINGS_SCHEMAS.appearance.safeParse({ theme: "gokyuzu", signatureLogo: true }).success).toBe(true);
    expect(SETTINGS_SCHEMAS.appearance.safeParse({ theme: "mor", signatureLogo: true }).success).toBe(false);
  });

  it("logo varsayılan olarak imzadır; logo seçimi olmayan eski kayıt imzayla ve kendi temasıyla açılır", () => {
    expect(DEFAULT_SETTINGS.appearance.signatureLogo).toBe(true);
    const old = settingsFromRows([{ key: "appearance", value: JSON.stringify({ theme: "gokyuzu" }) }]);
    expect(old.appearance).toEqual({ theme: "gokyuzu", signatureLogo: true });
    const text = settingsFromRows([
      { key: "appearance", value: JSON.stringify({ theme: "gokyuzu", signatureLogo: false }) },
    ]);
    expect(text.appearance).toEqual({ theme: "gokyuzu", signatureLogo: false });
    expect(SETTINGS_SCHEMAS.appearance.safeParse({ theme: "gokyuzu", signatureLogo: "evet" }).success).toBe(false);
  });
});
