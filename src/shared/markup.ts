// Altı çizili yazı: "++metin++". Türkçe sorularında altı çizili söz sık geçer ("altı çizili sözle anlatılmak
// istenen…"). İşaret bütün Markdown alanlarında (src/lib/markdown.ts) ve şıklar gibi tek satırlık düz metinlerde aynı
// biçimde yazılır. Hem Worker'da hem tarayıcıda çalışır; dış bağımlılığı yoktur.

/** "++" ile başlayıp "++" ile biten, boşlukla başlamayan ve bitmeyen, satır sonu içermeyen en kısa parça. */
const UNDERLINE = "\\+\\+(\\S(?:[^\\n]*?\\S)??)\\+\\+";

export interface TextPiece {
  text: string;
  underline: boolean;
}

/** Düz metni altı çizili ve düz parçalarına ayırır; işaret yoksa tek parça döner (boş metinde hiç). */
export function underlinePieces(value: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let last = 0;
  for (const match of value.matchAll(new RegExp(UNDERLINE, "g"))) {
    if (match.index > last) pieces.push({ text: value.slice(last, match.index), underline: false });
    pieces.push({ text: match[1] ?? "", underline: true });
    last = match.index + match[0].length;
  }
  if (last < value.length) pieces.push({ text: value.slice(last), underline: false });
  return pieces;
}

/** İşaretleri atar, metni bırakır (panel listeleri, istatistik ve başlıklar için). */
export function stripUnderline(value: string): string {
  return value.replace(new RegExp(UNDERLINE, "g"), "$1");
}

/** Metnin verilen yerinde başlayan altı çizili parça (Markdown işleyicisi için); yoksa null. */
export function underlineAt(source: string, position: number): { start: number; end: number; after: number } | null {
  const pattern = new RegExp(UNDERLINE, "y");
  pattern.lastIndex = position;
  const match = pattern.exec(source);
  if (!match) return null;
  const after = position + match[0].length;
  return { start: position + 2, end: after - 2, after };
}
