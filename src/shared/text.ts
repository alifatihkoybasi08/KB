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

/** Ardında harf olan çizgi ("-lar", "gel-di", "/-makta"). */
const DASH_BEFORE_LETTER = /[-–](?=\p{L})/gu;
const ENDS_WITH_LETTER_OR_DIGIT = /[\p{L}\p{N}]$/u;

/**
 * Baştaki kısa çizgi satır sonunda ekinden ayrılmaz: ardına görünmez birleştirici (U+2060) konur, yoksa tarayıcı "-lar"
 * ekini "-" ve "lar" diye iki satıra bölebilir. Sözcük içindeki çizgi ("gel-di") bölünebilir kalır.
 *
 * Önce çizgiler bulunur, sonra yalnız onların önüne bakılır: kitabın tamamı (/api/ders-notlari) tek istekte hazırlanır,
 * her harfe ayrı ayrı bakan bir ifade ücretsiz planın işlemci sınırını (istek başına 10 ms) tek başına doldururdu.
 */
export function keepSuffixesWhole(html: string): string {
  const parts: string[] = [];
  let done = 0;
  for (const { index } of html.matchAll(DASH_BEFORE_LETTER)) {
    // Etiketin içindeki çizgi (data-gorsel) ve sözcüğün içindeki çizgi olduğu gibi kalır.
    if (ENDS_WITH_LETTER_OR_DIGIT.test(html.slice(Math.max(0, index - 2), index))) continue;
    if (html.lastIndexOf("<", index) > html.lastIndexOf(">", index)) continue;
    parts.push(html.slice(done, index + 1), "\u2060");
    done = index + 1;
  }
  if (done === 0) return html;
  parts.push(html.slice(done));
  return parts.join("");
}
