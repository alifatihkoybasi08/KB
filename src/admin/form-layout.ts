// Panel formlarının iki sütunlu yerleşimi (admin.css → .form-grid). Yan yana düşen iki alanın kutuları, birinin
// açıklaması (ipucu) varken ötekinin yokken de aynı çizgiye oturur: bu alanlar "field--paired" sınıfını alır, CSS
// ikisinin etiketini, açıklamasını, kutusunu ve hatasını ortak satırlara yerleştirir.

/** Tek satırlık kutusu (input ya da select) olan alan türleri: yalnız bunlar eşleştirilir. */
const SIMPLE_KINDS: ReadonlySet<string> = new Set([
  "text",
  "email",
  "int",
  "select",
  "choice",
  "slug",
  "url",
  "link",
  "youtube",
  "stream",
  "date",
  "datetime",
  "clock",
  "day",
  "time",
  "content",
]);

/** Her zaman bütün satırı kaplayan alan türleri (onay kutusu, görsel, bağlantı listesi, tema ve renk seçimi). */
const FULL_KINDS: ReadonlySet<string> = new Set(["bool", "image", "links", "theme", "tone"]);

export interface LayoutField {
  name: string;
  kind: string;
  full?: boolean | undefined;
  /** Şık alanı (A–E): art arda gelen şıklar tek bir "Şıklar" kutusunda, bütün satırı kaplayarak çizilir. */
  choice?: string | undefined;
}

export function isFullWidth(field: LayoutField): boolean {
  return Boolean(field.full || field.choice || FULL_KINDS.has(field.kind));
}

/**
 * Aynı satırda yan yana duran iki basit alanın adları. Tarayıcının yerleşimini izler: bütün satırı kaplayan alan
 * yeni satır başlatır (önceki satırda tek kalan alanın yanı boş kalır), yarım alanlar sırayla sol ve sağ sütuna
 * oturur. Yanındaki alan basit değilse (ilişki listesi, çok satırlı metin) ikisi de eşleştirilmez.
 */
export function pairedFields(fields: readonly LayoutField[]): Set<string> {
  const paired = new Set<string>();
  let left: LayoutField | null = null;
  for (const field of fields) {
    if (isFullWidth(field)) {
      left = null;
      continue;
    }
    if (!left) {
      left = field;
      continue;
    }
    if (SIMPLE_KINDS.has(left.kind) && SIMPLE_KINDS.has(field.kind)) {
      paired.add(left.name);
      paired.add(field.name);
    }
    left = null;
  }
  return paired;
}
