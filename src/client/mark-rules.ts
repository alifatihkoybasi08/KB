// Biçim düğmelerinin (form-tools.ts) belgeye dokunmayan kuralları: seçili yazıya kalın (**), italik (*) ya da altı
// çizili (++) işareti koymak ve kaldırmak. İşaretlerin sayfadaki karşılığı src/lib/markdown.ts ve
// src/shared/markup.ts dosyalarındadır.
export type Mark = "**" | "*" | "++";

export interface MarkEdit {
  /** Metnin değişecek parçası ve yerine gelecek yazı. */
  start: number;
  end: number;
  text: string;
  /** İşlemden sonra seçili kalacak parça (yeni metindeki yerleriyle). */
  selectStart: number;
  selectEnd: number;
}

const WORD = /[\p{L}\p{M}\p{N}'’]/u;
/** Satır başındaki liste, başlık ve alıntı imi: işaret imden sonra başlar ("- **madde**"). */
const LINE_PREFIX = /^(\s*(?:[-+]|\*(?!\*)|\d+[.)])\s+|\s*#{1,6}\s+|\s*>\s?)/;

/** `at` konumundan geriye (ya da ileriye) kesintisiz kaç işaret karakteri var. */
function runLength(value: string, at: number, char: string, step: 1 | -1): number {
  let count = 0;
  for (let index = step === 1 ? at : at - 1; value[index] === char; index += step) count += 1;
  return count;
}

/** Art arda gelen işaret karakterleri bu işareti taşıyor mu: "*" italik, "**" kalın, "***" ikisi birden. */
function carries(run: number, mark: Mark): boolean {
  return mark === "*" ? run % 2 === 1 : run >= 2;
}

/** Yazı bu işaretle başlayıp bitiyor mu. */
function isMarked(text: string, mark: Mark): boolean {
  if (text.length <= mark.length * 2) return false;
  const char = mark.charAt(0);
  return carries(runLength(text, 0, char, 1), mark) && carries(runLength(text, text.length, char, -1), mark);
}

/** Yazının içindeki aynı işaretler atılır: iç içe geçen işaret sayfada yıldız ya da artı olarak görünürdü. */
function withoutMark(text: string, mark: Mark): string {
  if (mark === "++") return text.replaceAll("++", "");
  return text.replace(/\*+/g, (run) => (carries(run.length, mark) ? run.slice(mark.length) : run));
}

/** Satırın işaret konacak parçası: baştaki im ve iki uçtaki boşluk dışarıda kalır. */
function linePart(line: string): { before: string; text: string; after: string } {
  const prefix = LINE_PREFIX.exec(line)?.[0] ?? "";
  const rest = line.slice(prefix.length);
  const text = rest.trim();
  const lead = rest.length - rest.trimStart().length;
  return { before: prefix + rest.slice(0, lead), text, after: rest.slice(lead + text.length) };
}

/**
 * Seçili parçaya işareti koyar; işaret zaten varsa kaldırır. Seçim yoksa imlecin üstündeki sözcük seçilmiş sayılır;
 * orada sözcük de yoksa iki işaret konur ve imleç aralarına gelir. Birkaç satır seçiliyse her satır ayrı işaretlenir:
 * işaret satır sonunu aşmaz. Seçimde yalnız boşluk varsa değişiklik yoktur (null).
 */
export function toggleMark(value: string, from: number, to: number, mark: Mark): MarkEdit | null {
  const size = mark.length;
  const char = mark.charAt(0);
  let start = Math.min(from, to);
  let end = Math.max(from, to);
  if (start === end) {
    while (start > 0 && WORD.test(value.charAt(start - 1))) start -= 1;
    while (end < value.length && WORD.test(value.charAt(end))) end += 1;
    if (start === end) {
      const empty = carries(runLength(value, start, char, -1), mark) && carries(runLength(value, start, char, 1), mark);
      return empty
        ? { start: start - size, end: start + size, text: "", selectStart: start - size, selectEnd: start - size }
        : { start, end, text: mark + mark, selectStart: start + size, selectEnd: start + size };
    }
  }
  while (start < end && /\s/.test(value.charAt(start))) start += 1;
  while (end > start && /\s/.test(value.charAt(end - 1))) end -= 1;
  if (start === end) return null;

  const selected = value.slice(start, end);
  if (carries(runLength(value, start, char, -1), mark) && carries(runLength(value, end, char, 1), mark)) {
    return {
      start: start - size,
      end: end + size,
      text: selected,
      selectStart: start - size,
      selectEnd: start - size + selected.length,
    };
  }

  const lines = selected.split("\n").map(linePart);
  const filled = lines.filter((line) => line.text !== "");
  const remove = filled.length > 0 && filled.every((line) => isMarked(line.text, mark));
  const text = lines
    .map(({ before, text: part, after }) => {
      if (part === "") return before + after;
      const inner = remove ? part.slice(size, -size) : withoutMark(part, mark);
      return before + (remove || inner === "" ? inner : mark + inner + mark) + after;
    })
    .join("\n");
  // Tek satırda işaretler seçimin dışında kalır: düğmeye yeniden basınca işaret kalkar.
  const only = lines.length === 1 ? lines[0] : undefined;
  const inset = only && !remove ? only.before.length + size : 0;
  return {
    start,
    end,
    text,
    selectStart: start + inset,
    selectEnd: start + text.length - (only && !remove ? only.after.length + size : 0),
  };
}
