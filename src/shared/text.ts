// Türkçe metin yardımcıları. Hem Worker'da hem tarayıcıda çalışır; dış bağımlılığı yoktur.

const TR_ASCII: Record<string, string> = {
  ç: "c",
  ğ: "g",
  ı: "i",
  i̇: "i",
  ö: "o",
  ş: "s",
  ü: "u",
  â: "a",
  î: "i",
  û: "u",
};

/** Türkçe kurallarıyla küçük harfe çevirir (I → ı, İ → i). */
export function lowerTr(value: string): string {
  return value.toLocaleLowerCase("tr");
}

/**
 * Arama ve karşılaştırma için: Türkçe küçük harf, aksan ve Türkçe karakterler ASCII'ye katlanır.
 * Kesme işareti sözcüğü bölmez ("Türkiye'nin" → "turkiyenin", "6'lı" → "6li").
 */
export function foldForSearch(value: string): string {
  return lowerTr(value.normalize("NFKC"))
    .replace(/[çğıöşüâîû]|i̇/g, (ch) => TR_ASCII[ch] ?? ch)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/([\p{L}\p{N}])['‘’ʼ`´](?=[\p{L}\p{N}])/gu, "$1")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** URL'de kullanılacak kısa ad: "Sözcükte Anlam 1" → "sozcukte-anlam-1". */
export function slugify(value: string, maxLength = 80): string {
  const slug = foldForSearch(value).replace(/\s+/g, "-");
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength);
  const lastDash = cut.lastIndexOf("-");
  return lastDash > maxLength / 2 ? cut.slice(0, lastDash) : cut;
}

/** Metni sözcük sınırında kısaltır ve sonuna üç nokta ekler. */
export function excerpt(value: string, maxLength: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:!?-]+$/u, "")}…`;
}

/** Görünmez karakterleri ve satır sonu farklarını temizler, baştaki/sondaki boşlukları atar. */
export function cleanInput(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === "\n" || ch === "\t" ? ch : ""))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
