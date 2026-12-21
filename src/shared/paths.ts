// Sitedeki içeriklerin adresleri: birden çok yerde (sayfalar, rehberlik önerileri) kurulan yollar.

/** Kitabın sayfası: /yayinlar/<kısa ad>. */
export function bookPath(slug: string): string {
  return `/yayinlar/${slug}`;
}

/** Videonun sayfası: /videolar/<kısa ad>. */
export function videoPath(slug: string): string {
  return `/videolar/${slug}`;
}
