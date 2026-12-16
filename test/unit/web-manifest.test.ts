import { describe, expect, it } from "vitest";
import { ASSETS } from "../../src/generated/assets.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { WEB_MANIFEST_PATH, webManifest } from "../../src/lib/web-manifest.ts";
import { themeOrDefault } from "../../src/shared/themes.ts";

describe("ana ekran bilgisi (web app manifest)", () => {
  it("site adı, açıklama, temanın renkleri ve simgeleriyle üretilir", () => {
    const lacivert = themeOrDefault("lacivert");
    const manifest = webManifest(DEFAULT_SETTINGS);
    expect(WEB_MANIFEST_PATH).toBe("/site.webmanifest");
    expect(manifest).toEqual({
      id: "/",
      name: DEFAULT_SETTINGS.site.name,
      short_name: DEFAULT_SETTINGS.site.name,
      description: DEFAULT_SETTINGS.site.description,
      lang: "tr",
      dir: "ltr",
      start_url: "/",
      scope: "/",
      display: "minimal-ui",
      background_color: lacivert.colors.bg,
      theme_color: lacivert.colors.bg,
      icons: [
        { src: ASSETS.appIcons.lacivert.png192, sizes: "192x192", type: "image/png" },
        { src: ASSETS.appIcons.lacivert.png512, sizes: "512x512", type: "image/png" },
        { src: ASSETS.appIcons.lacivert.maskable, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    });
  });

  it("panelde seçilen temayı ve adı izler; açıklama boşsa alan hiç yazılmaz", () => {
    const gul = themeOrDefault("gul");
    const manifest = webManifest({
      site: { ...DEFAULT_SETTINGS.site, name: "Hocanın Sitesi", description: "" },
      appearance: { ...DEFAULT_SETTINGS.appearance, theme: "gul" },
    });
    expect(manifest.name).toBe("Hocanın Sitesi");
    expect(manifest.short_name).toBe("Hocanın Sitesi");
    expect(manifest).not.toHaveProperty("description");
    expect(manifest.theme_color).toBe(gul.colors.bg);
    expect(manifest.background_color).toBe(gul.colors.bg);
    expect(manifest.icons.map((icon) => icon.src)).toEqual([
      ASSETS.appIcons.gul.png192,
      ASSETS.appIcons.gul.png512,
      ASSETS.appIcons.gul.maskable,
    ]);
  });

  it("her tema için beş PNG simge üretilmiştir; adlar temayı ve boyutu söyler", () => {
    for (const [id, icons] of Object.entries(ASSETS.appIcons)) {
      expect(icons.png32, id).toMatch(new RegExp(`^/assets/img/favicon-${id}-32-[0-9a-f]{10}\\.png$`));
      expect(icons.apple, id).toMatch(new RegExp(`^/assets/img/apple-touch-icon-${id}-[0-9a-f]{10}\\.png$`));
      expect(icons.png192, id).toMatch(new RegExp(`^/assets/img/icon-${id}-192-[0-9a-f]{10}\\.png$`));
      expect(icons.png512, id).toMatch(new RegExp(`^/assets/img/icon-${id}-512-[0-9a-f]{10}\\.png$`));
      expect(icons.maskable, id).toMatch(new RegExp(`^/assets/img/icon-${id}-maskable-[0-9a-f]{10}\\.png$`));
    }
    expect(Object.keys(ASSETS.appIcons).sort()).toEqual(Object.keys(ASSETS.favicons).sort());
    expect(ASSETS.mark).toMatch(/^\/assets\/img\/kalem-ucu-[0-9a-f]{10}\.svg$/);
  });
});
