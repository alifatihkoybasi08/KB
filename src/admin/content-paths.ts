// Panelde bir kayda bağlanan site içeriğinin (ders notu, video, Kendini Dene kategorisi, kitap) adresi ve seçim
// listesindeki yazısı. Rehberlik önerileri ve takvim kayıtları kullanır.
import type { ContentKind, ContentTarget } from "../data/content.ts";

const CONTENT_PATHS: Record<ContentKind, string> = {
  note: "/yonetim/icerik/ders-notlari",
  video: "/yonetim/icerik/videolar",
  quiz: "/yonetim/icerik/kendini-dene-kategoriler",
  book: "/yonetim/icerik/kitaplar",
};

/** İçeriğin paneldeki kaydı. */
export const contentPath = (kind: ContentKind, id: number) => `${CONTENT_PATHS[kind]}/${id}`;

/** İçeriğin seçim listesindeki değeri: "video:12". */
export const contentValue = (kind: ContentKind, id: number) => `${kind}:${id}`;

/** Açılır listedeki içerik: değeri, yazısı ve başlığı. Sitede görünmeyen içerik seçilebilir ama işaretlidir. */
export function contentOption(target: ContentTarget): { value: string; label: string; group: string } {
  return {
    value: contentValue(target.kind, target.id),
    label: target.visible === 1 ? target.title : `${target.title} (sitede görünmüyor)`,
    group: target.group,
  };
}
