// Veritabanı yardımcıları. Bütün sorgular parametrelidir (bind); SQL metnine kullanıcı girdisi eklenmez.
// Dinamik sütun/tablo adları yalnız koddaki sabit tanımlardan gelir.

export function nowIso(ms: number = Date.now()): string {
  return new Date(ms).toISOString();
}

/**
 * Bir satırın yeni sürümü (updated_at). Şimdiki zamandır, ama her durumda eski sürümden en az 1 ms sonradır:
 * aynı milisaniyede yapılan iki kayıt aynı sürümü üretip sürüm denetimini atlatamaz.
 */
export function nextVersion(previous: string, ms: number = Date.now()): string {
  const before = Date.parse(previous);
  return nowIso(Number.isFinite(before) ? Math.max(ms, before + 1) : ms);
}

/** Toplu işlemdeki bir sorgunun yalnız bu koşul doğruysa bir şey yazması için (ör. sürüm denetimi). */
export interface SqlGuard {
  sql: string;
  params: (string | number | null)[];
}

export function addDays(ms: number, days: number): string {
  return new Date(ms + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function all<T>(statement: D1PreparedStatement): Promise<T[]> {
  const result = await statement.all<T>();
  return result.results;
}

/** Bir sayfalı liste için sınır ve öteleme; sayfa numarası her zaman 1 ile maxPage arasına çekilir. */
export function pagination(pageParam: string | undefined, perPage: number, maxPage = 1000) {
  const parsed = Number.parseInt(pageParam ?? "1", 10);
  const page = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), maxPage) : 1;
  return { page, limit: perPage, offset: (page - 1) * perPage };
}

/** D1'de bir LIKE deseni en çok bu kadar bayt olabilir (SQLITE_LIMIT_LIKE_PATTERN_LENGTH); uzunu sorguyu durdurur. */
export const LIKE_PATTERN_MAX_BYTES = 50;

/** Bir karakterin UTF-8'deki bayt sayısı (Türkçe harfler 2 bayttır). */
function utf8Bytes(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/**
 * Aranan metinden "ESCAPE '\\'" ile kullanılacak bir LIKE deseni kurar: özel karakterleri kaçırır, metni iki yanına
 * "%" konmuş deseni D1'in sınırını (50 bayt) aşmayacak kadar baştan alır. Kısalan desen, uzun metni içeren her kaydı
 * yine bulur; kaçış işareti ile kaçırdığı karakter birbirinden ayrılmaz.
 */
export function likePattern(value: string): string {
  const budget = LIKE_PATTERN_MAX_BYTES - 2;
  let body = "";
  let bytes = 0;
  for (const char of value) {
    const special = char === "\\" || char === "%" || char === "_";
    const size = special ? 2 : utf8Bytes(char);
    if (bytes + size > budget) break;
    body += special ? `\\${char}` : char;
    bytes += size;
  }
  return `%${body}%`;
}

/** D1 hatasının metni (asıl SQLite iletisi çoğu zaman "cause" içindedir); kısıt hatalarını ayırt etmek için. */
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  return `${error.message} ${cause instanceof Error ? cause.message : String(cause ?? "")}`;
}
