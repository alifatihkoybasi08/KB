// Ana ekrana ekleme bilgisi (Web App Manifest). Telefonda "Ana ekrana ekle" ya da "Uygulamayı yükle"
// denince simgenin, adın ve renklerin nereden alınacağını söyler. Sitenin adı ve teması panelden
// değişebildiği için sabit bir dosya değildir: ayarlardan üretilir (src/routes/site.ts). Simgeler seçili
// temanın renklerindedir (scripts/build.mjs).
//
// Site, ana ekrandan açılınca tarayıcının sade penceresinde (geri ve yenile düğmeleriyle) açılır
// ("minimal-ui"); iPhone bunu desteklemez, Safari'de açar. Chrome'un kendiliğinden gösterdiği
// "Uygulamayı yükle" çubuğu tarayıcı betiğinde kapatılır (src/client/site.ts); isteyen menüden ekler.
import { ASSETS } from "../generated/assets.ts";
import { themeOrDefault } from "../shared/themes.ts";
import type { Settings } from "./settings.ts";

export const WEB_MANIFEST_PATH = "/site.webmanifest";
export const WEB_MANIFEST_TYPE = "application/manifest+json; charset=utf-8";

export function webManifest(settings: Pick<Settings, "site" | "appearance">) {
  const theme = themeOrDefault(settings.appearance.theme);
  const icons = ASSETS.appIcons[theme.id];
  return {
    id: "/",
    name: settings.site.name,
    short_name: settings.site.name,
    ...(settings.site.description ? { description: settings.site.description } : {}),
    lang: "tr",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "minimal-ui",
    background_color: theme.colors.bg,
    theme_color: theme.colors.bg,
    icons: [
      { src: icons.png192, sizes: "192x192", type: "image/png" },
      { src: icons.png512, sizes: "512x512", type: "image/png" },
      { src: icons.maskable, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
