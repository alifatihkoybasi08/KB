// Sitenin renk temaları. Yönetim panelinde Ayarlar > Görünüm bölümünden biri seçilir; seçim bütün
// herkese açık sayfalara uygulanır (yönetim paneli kendi sabit renklerini korur).
//
// Her tema aynı rolleri doldurur; renklerin nerede kullanıldığı src/styles/site.css'tedir:
//   bg             sayfa zemini; koyu bantların üstündeki yazı
//   ink            ana yazı rengi; imza logosu, koyu bantlar, alt bilgi ve ikincil düğmeler
//   ink600         koyu zemin üstündeki düğmelerin ve imza logosunun üzerine gelinmiş hâli
//   inkSoft        açık mürekkep tonu (etiketler, cevap kutusu çerçeveleri)
//   inkDeep        en koyu ton (video oynatıcı zemini, video süresi rozeti)
//   accent         ana düğmeler (üstünde beyaz yazı), duyuru şeridi, yazı logosu
//   accentDark     ana düğmelerin üzerine gelinmiş hâli; açık vurgu zeminindeki yazı
//   accentSoft     açık vurgu tonu
//   highlight      pastel bantlar ve rozetler; koyu zemindeki vurgulu yazı
//   highlightSoft  açık pastel ton
//   muted          ikincil yazılar (tarih, açıklama)
//
// Okunabilirlik kuralları test/unit/themes.test.ts'te denetlenir (WCAG AA: yazıda en az 4.5:1).
// Yeni tema eklemek için listeye bir kayıt eklemek yeter; testler kuralları sağlamayan temayı reddeder.

export interface ThemeColors {
  bg: string;
  ink: string;
  ink600: string;
  inkSoft: string;
  inkDeep: string;
  accent: string;
  accentDark: string;
  accentSoft: string;
  highlight: string;
  highlightSoft: string;
  muted: string;
}

export interface Theme {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
}

export const THEMES = [
  {
    id: "lacivert",
    name: "Lacivert",
    description: "Lacivert yazı, fıstık yeşili bantlar, kiremit düğmeler.",
    colors: {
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
    },
  },
  {
    id: "adacayi",
    name: "Adaçayı",
    description: "Orman yeşili yazı, adaçayı yeşili bantlar, kiremit düğmeler.",
    colors: {
      bg: "#f5f6ee",
      ink: "#15492c",
      ink600: "#26613e",
      inkSoft: "#e1ebe4",
      inkDeep: "#071e10",
      accent: "#b5512b",
      accentDark: "#984121",
      accentSoft: "#f5e1db",
      highlight: "#badaa9",
      highlightSoft: "#e8f3e3",
      muted: "#526f5c",
    },
  },
  {
    id: "nane",
    name: "Nane",
    description: "Petrol mavisi yazı, nane yeşili bantlar, mercan düğmeler.",
    colors: {
      bg: "#f0f7f4",
      ink: "#044652",
      ink600: "#025e6e",
      inkSoft: "#deebee",
      inkDeep: "#001d23",
      accent: "#bb4744",
      accentDark: "#9d3937",
      accentSoft: "#f7e0de",
      highlight: "#99e0c6",
      highlightSoft: "#dff5ec",
      muted: "#436f79",
    },
  },
  {
    id: "gokyuzu",
    name: "Gökyüzü",
    description: "Koyu gri-mavi yazı, gök mavisi bantlar, turuncu düğmeler.",
    colors: {
      bg: "#f1f6f9",
      ink: "#264157",
      ink600: "#385770",
      inkSoft: "#e3e9ef",
      inkDeep: "#0e1a24",
      accent: "#b94d23",
      accentDark: "#9b3e1a",
      accentSoft: "#f6e1da",
      highlight: "#a2d7f6",
      highlightSoft: "#e1f2fd",
      muted: "#596977",
    },
  },
  {
    id: "lavanta",
    name: "Lavanta",
    description: "Mor yazı, lavanta bantlar, ahududu düğmeler.",
    colors: {
      bg: "#f6f4fa",
      ink: "#412f72",
      ink600: "#564391",
      inkSoft: "#e8e6f4",
      inkDeep: "#1a1231",
      accent: "#b74278",
      accentDark: "#993463",
      accentSoft: "#f6dfe7",
      highlight: "#d5c5f6",
      highlightSoft: "#f1ecfd",
      muted: "#676088",
    },
  },
  {
    id: "gul",
    name: "Gül",
    description: "Bordo yazı, gül pembesi bantlar, gül kırmızısı düğmeler.",
    colors: {
      bg: "#faf3f3",
      ink: "#642340",
      ink600: "#813556",
      inkSoft: "#f2e4e9",
      inkDeep: "#2a0c1a",
      accent: "#b93c50",
      accentDark: "#9a2f41",
      accentSoft: "#f8dfe0",
      highlight: "#f7bcc8",
      highlightSoft: "#fee9ed",
      muted: "#835969",
    },
  },
  {
    id: "seftali",
    name: "Şeftali",
    description: "Kahverengi yazı, şeftali bantlar, petrol yeşili düğmeler.",
    colors: {
      bg: "#fbf4ed",
      ink: "#583322",
      ink600: "#724733",
      inkSoft: "#efe6e2",
      inkDeep: "#25140c",
      accent: "#027270",
      accentDark: "#065c5a",
      accentSoft: "#dbeae9",
      highlight: "#f9c197",
      highlightSoft: "#feebdd",
      muted: "#796156",
    },
  },
  {
    id: "limon",
    name: "Limon",
    description: "Antrasit yazı, limon sarısı bantlar, kobalt mavisi düğmeler.",
    colors: {
      bg: "#f7f5ec",
      ink: "#363e4b",
      ink600: "#4a5463",
      inkSoft: "#e5e8ed",
      inkDeep: "#15191f",
      accent: "#305eb7",
      accentDark: "#244b98",
      accentSoft: "#dde7f8",
      highlight: "#efda74",
      highlightSoft: "#f6f0d1",
      muted: "#626770",
    },
  },
] as const satisfies readonly Theme[];

export type SiteTheme = (typeof THEMES)[number];
export type ThemeId = SiteTheme["id"];

/** Listenin ilk teması varsayılandır (CSS'te :root'a yazılan da odur). */
export const DEFAULT_THEME_ID: ThemeId = THEMES[0].id;

export const THEME_IDS = THEMES.map((theme) => theme.id) as [ThemeId, ...ThemeId[]];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEMES.some((theme) => theme.id === value);
}

/** Temayı bulur; tanınmayan değerde varsayılan tema döner (site hiçbir zaman temasız çizilmez). */
export function themeOrDefault(id: string | null | undefined): SiteTheme {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

/**
 * Önizleme: herkese açık bir sayfa ?tema=<tema> ile açılınca o temayla çizilir (kaydedilmez). Böyle
 * sayfalar önbelleğe alınmaz ve arama motorlarına kapalıdır. Tanınmayan değer yok sayılır.
 */
export const THEME_PREVIEW_PARAM = "tema";

export function previewThemeFromUrl(url: string | URL): ThemeId | null {
  const value = new URL(url).searchParams.get(THEME_PREVIEW_PARAM);
  return isThemeId(value) ? value : null;
}

/** "#003f72" -> "0 63 114": rgb(var(--ink-rgb) / 0.16) gibi saydam tonlar için. */
export function hexToRgbTriplet(hex: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`Geçersiz renk: ${hex}`);
  return match
    .slice(1)
    .map((part) => Number.parseInt(part, 16))
    .join(" ");
}

function themeDeclarations(colors: ThemeColors): string {
  const declarations: [string, string][] = [
    ["--bg", colors.bg],
    ["--bg-rgb", hexToRgbTriplet(colors.bg)],
    ["--ink", colors.ink],
    ["--ink-rgb", hexToRgbTriplet(colors.ink)],
    ["--ink-600", colors.ink600],
    ["--ink-soft", colors.inkSoft],
    ["--ink-deep", colors.inkDeep],
    ["--ink-deep-rgb", hexToRgbTriplet(colors.inkDeep)],
    ["--accent", colors.accent],
    ["--accent-dark", colors.accentDark],
    ["--accent-soft", colors.accentSoft],
    ["--highlight", colors.highlight],
    ["--highlight-rgb", hexToRgbTriplet(colors.highlight)],
    ["--highlight-soft", colors.highlightSoft],
    ["--muted", colors.muted],
  ];
  return declarations.map(([name, value]) => `  ${name}: ${value};`).join("\n");
}

/**
 * Temaların CSS değişkenleri (scripts/build.mjs src/generated/themes.css olarak yazar). İlk tema
 * varsayılandır ve :root'a yazılır; diğerleri <html data-theme="..."> ile seçilir.
 */
export function themesCss(): string {
  const [first, ...rest] = THEMES;
  const blocks = [
    `:root {\n${themeDeclarations(first.colors)}\n}`,
    ...rest.map((theme) => `:root[data-theme="${theme.id}"] {\n${themeDeclarations(theme.colors)}\n}`),
  ];
  return `/* scripts/build.mjs tarafından src/shared/themes.ts'ten üretilir, elle düzenlenmez. */\n\n${blocks.join("\n\n")}\n`;
}

/**
 * Aynı değişkenler panelde yalnız .site-colors öğesinin içinde (scripts/build.mjs src/generated/site-colors.css olarak
 * yazar): takvim panelde sitenin renkleriyle görünür, panelin kendi renkleri değişmez. Tema <html data-theme> değeridir.
 */
export function scopedThemesCss(): string {
  const blocks = THEMES.map(
    (theme, index) =>
      `${index === 0 ? "" : `:root[data-theme="${theme.id}"] `}.site-colors {\n${themeDeclarations(theme.colors)}\n}`,
  );
  return `/* scripts/build.mjs tarafından src/shared/themes.ts'ten üretilir, elle düzenlenmez. */\n\n${blocks.join("\n\n")}\n`;
}

// Sitenin simgesi public/favicon.svg'dir: mürekkep renginde daire, içinde imzadaki dolma kalemin ucu.
// Dosya varsayılan temanın renkleriyle çizilir; scripts/build.mjs her tema için aşağıdaki işlevlerle sekme
// simgesini, PNG kopyalarını (iPhone ve Android ana ekranı) ve alt bilgideki işareti üretir.
const FAVICON_CIRCLE = /<circle cx="50" cy="50" r="50" (fill="#[0-9a-f]{6}")\/>/g;
const FAVICON_MARK = /<path fill="#[0-9a-f]{6}" d="([^"]+)"\/>/g;

function single(svg: string, pattern: RegExp, what: string): RegExpMatchArray {
  const matches = [...svg.matchAll(pattern)];
  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`favicon.svg'de tek bir ${what} bekleniyordu (${matches.length} bulundu).`);
  }
  return matches[0];
}

/** Sekme simgesi temanın renkleriyle: daire mürekkep, kalem ucu pastel renkte. */
export function themedFavicon(svg: string, colors: ThemeColors): string {
  const base = THEMES[0].colors;
  if (!svg.includes(`fill="${base.ink}"`) || !svg.includes(`fill="${base.highlight}"`)) {
    throw new Error("favicon.svg beklenen renkleri içermiyor; tema simgeleri üretilemedi.");
  }
  return svg
    .replaceAll(`fill="${base.ink}"`, `fill="${colors.ink}"`)
    .replaceAll(`fill="${base.highlight}"`, `fill="${colors.highlight}"`);
}

/**
 * Simgenin kare zeminli hâli: iPhone ve Android ana ekranı için. Zemin bütün kareyi kaplar, köşeleri
 * telefon kendisi yuvarlar. scale ucu merkezde küçültür: Android simgeyi daire ya da başka bir biçimde
 * kırpabilir, uç ortadaki güvenli alanda (çapın %80'i) kalmalıdır.
 */
export function squareFavicon(svg: string, scale = 1): string {
  const [circle, fill] = single(svg, FAVICON_CIRCLE, "daire");
  const [mark] = single(svg, FAVICON_MARK, "kalem ucu çizimi");
  const placed = scale === 1 ? mark : `<g transform="translate(50 50) scale(${scale}) translate(-50 -50)">${mark}</g>`;
  return svg.replace(circle, `<rect width="100" height="100" ${fill}/>`).replace(mark, placed);
}

/** Alt bilgideki işaret: simgedeki kalem ucunun çizimi; rengi sayfadan gelir (currentColor). */
export function faviconMarkSymbol(svg: string, id: string): string {
  const [, path] = single(svg, FAVICON_MARK, "kalem ucu çizimi");
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><symbol id="${id}" viewBox="0 0 100 100"><path fill="currentColor" d="${path}"/></symbol></svg>\n`;
}
