// Ders notlarının kitabı: bütün notlar tek bir defterde peş peşe akar (src/client/notebook.ts). Buradaki işlevler
// kitabın sayfaları ile sayfa adresleri arasındaki çevrimdir; tarayıcıya bağlı değildir.
//
// Kitabın adresi okunan konunun adresidir: konunun başladığı sayfada /ders-notlari/<not>, sonraki sayfalarında ayrıca
// #sayfa-N (konunun kaçıncı sayfası). Sayfa sayısı ekrana ve yazı tipine göre değişir; konunun içindeki sayfa,
// bağlantı başka bir cihazda açılınca da yakın bir yeri gösterir.
import { NOTES_PATH, notePath } from "./notes.ts";

/** Kitabın metnini veren adresin başı; ardından kitabın sürümü gelir. robots.txt /api/ adreslerini kapatır. */
export const NOTES_BOOK_API = "/api/ders-notlari";

const PAGE_HASH_RE = /^#sayfa-(\d{1,4})$/;

/** Kitabın bir konusu: İçindekiler (kısa adı boş) ya da bir not. */
export interface BookTopic {
  slug: string;
  title: string;
  /** Başlığının bulunduğu sayfa (kitap boyunca, 0'dan). */
  page: number;
}

/** Sayfanın hangi bölümde olduğu: bölümlerin ilk sayfaları sırayla verilir. */
export function sectionAt(firstPages: readonly number[], page: number): number {
  let found = 0;
  for (let index = 1; index < firstPages.length; index += 1) {
    if ((firstPages[index] ?? 0) > page) break;
    found = index;
  }
  return found;
}

/**
 * Açık sayfalarda okunan konunun sırası. Konular sayfa sırasıyla verilir, ilki İçindekiler'dir. Açık sayfalarda bir
 * konu başlıyorsa o konu (birden çoksa ilki), başlamıyorsa önceki sayfadan süren konu okunuyordur. İçindekiler'in son
 * sayfasının yanında ilk konu başlasa da okunan İçindekiler'dir.
 */
export function topicAt(topics: readonly BookTopic[], page: number, perView: number): number {
  const first = topics[1];
  if (!first || page < first.page) return 0;
  let current = 1;
  for (let index = 1; index < topics.length; index += 1) {
    const start = topics[index]?.page ?? 0;
    if (start >= page + perView) break;
    if (start >= page) return index;
    current = index;
  }
  return current;
}

export function topicPath(topic: BookTopic): string {
  return topic.slug === "" ? NOTES_PATH : notePath(topic.slug);
}

/** Adresin sonu kitabın bir sayfasını mı gösteriyor (sayfadaki başka bir bağlantı, ör. "İçeriğe geç", olabilir). */
export function isPageHash(hash: string): boolean {
  return hash === "" || PAGE_HASH_RE.test(hash);
}

/** Açık sayfaların adresi. */
export function addressAt(topics: readonly BookTopic[], page: number, perView: number): string {
  const topic = topics[topicAt(topics, page, perView)];
  if (!topic) return NOTES_PATH;
  const offset = page - topic.page;
  return offset > 0 ? `${topicPath(topic)}#sayfa-${offset + 1}` : topicPath(topic);
}

/** Adresin gösterdiği konu ve sayfa; adres kitapta yoksa null. #sayfa-N konunun son sayfasını aşmaz. */
export function placeAt(
  topics: readonly BookTopic[],
  pages: number,
  path: string,
  hash: string,
): { topic: number; page: number } | null {
  const index = topics.findIndex((topic) => topicPath(topic) === path);
  const topic = topics[index];
  if (!topic) return null;
  const next = topics[index + 1];
  const last = Math.max(topic.page, (next ? next.page : pages) - 1);
  const wanted = Number(PAGE_HASH_RE.exec(hash)?.[1] ?? 1);
  return { topic: index, page: Math.min(last, topic.page + Math.max(1, wanted) - 1) };
}
