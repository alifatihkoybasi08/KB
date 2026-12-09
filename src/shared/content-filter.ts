// Uygunsuz ifade (küfür, hakaret, argo) denetimi. Hem tarayıcıda (gönderimden önce uyarı) hem de
// sunucuda (asıl karar) aynı kod çalışır. alifatihkoybasi.com deposundaki assets/js/content-filter.js
// dosyasının TypeScript karşılığıdır; özet algoritması ve sonuçları birebir aynıdır.
//
// Kelime listesi herkese açık depoda düz metin olarak durmasın diye yalnız özetleri (cyrb53) tutulur.
// Yönetim panelinden eklenen kelimeler düz metin olarak veritabanında durur (depoya girmez) ve
// sunucuda aynı yöntemle özetlenerek listeye katılır.
import { CONTENT_FILTER_DATA } from "./content-filter-data.ts";

export const MIN_PREFIX = 4;
const MAX_STRETCHED_RUNS = 6;
const LEET: Record<string, string> = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };

export interface ContentFilterData {
  exact: readonly string[];
  prefix: readonly string[];
  allow: readonly string[];
}

// cyrb53 (bryc, kamu malı): hızlı, 53 bit; şifreleme amaçlı değil. Ara durum her karakterde
// sonlandırıldığı için bir sözcüğün bütün öneklerinin özeti tek geçişte çıkar.
function finish(h1: number, h2: number): string {
  const a = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  const b = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

function prefixHashes(value: string): string[] {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const hashes: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    hashes.push(finish(h1, h2));
  }
  return hashes;
}

function last<T>(items: readonly T[]): T | undefined {
  return items[items.length - 1];
}

export function hash(value: string): string {
  return last(prefixHashes(value)) ?? "";
}

export function canonical(word: string): string {
  return word.normalize("NFKC").toLocaleLowerCase("tr");
}

// Görünmez karakterler atılır; tek karakterlik en az üç parça birleştirilerek de denenir
// ("m e r h a b a"), iki baş harf ("M. K.") birleştirilmez.
function tokensOf(text: string): string[] {
  const words = text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .split(/[^\p{L}\p{N}@$]+/u)
    .filter(Boolean);
  const tokens = [...words];
  let run: string[] = [];
  for (const word of [...words, ""]) {
    if (word.length === 1) {
      run.push(word);
      continue;
    }
    if (run.length >= 3) tokens.push(run.join(""));
    run = [];
  }
  return tokens;
}

// Türkçe (I -> ı) ve İngilizce (I -> i) küçük harf birlikte denenir.
function lowerVariants(token: string): string[] {
  return [...new Set([token.toLocaleLowerCase("tr"), token.toLowerCase().replace(/̇/g, "")])];
}

// Harf tekrarındaki ("meeerhaba") her tekrar dizisi tek ve çift harfle denenir: sözcüğün kendi çift
// harfi ("dikkat") korunur, çift harfi olmayan masum sözcük de çift harfli bir köke benzemez.
function stretchVariants(word: string): string[] {
  const runs = (word.match(/(.)\1*/gu) ?? []).map((run) => {
    const ch = String.fromCodePoint(run.codePointAt(0) ?? 0);
    return run.length > ch.length ? [ch, ch + ch] : [ch];
  });
  if (runs.filter((options) => options.length > 1).length > MAX_STRETCHED_RUNS) {
    return [runs.map((options) => options[0] ?? "").join(""), runs.map((options) => last(options) ?? "").join("")];
  }
  return runs.reduce<string[]>(
    (variants, options) => variants.flatMap((variant) => options.map((ch) => variant + ch)),
    [""],
  );
}

// Rakamla gizlenmiş yazım ("m3rh4b4") harfe çevrilerek de denenir.
function candidatesOf(word: string): string[] {
  return [...new Set([word, word.replace(/[013457@$]/g, (ch) => LEET[ch] ?? ch)])].flatMap(stretchVariants);
}

export interface ContentFilter {
  contains(text: string): boolean;
}

/**
 * Yönetim panelinden eklenen düz kelimelerin özetleri. "+kök" biçimindeki giriş ekli halleri de yakalar
 * (en az MIN_PREFIX harf), "!kelime" yanlış alarmı düzeltir, düz kelime yalnız kendisini yakalar. Tarayıcıya
 * kelimelerin kendisi değil bu özetler gönderilir (canlı sohbetteki ön uyarı için).
 */
export function extraFilterData(extraWords: readonly string[]): ContentFilterData {
  const exact = new Set<string>();
  const prefix = new Set<string>();
  const allow = new Set<string>();
  for (const raw of extraWords) {
    const entry = raw.trim();
    if (!entry) continue;
    const mode = entry[0] === "+" || entry[0] === "!" ? entry[0] : "=";
    const word = canonical(mode === "=" ? entry : entry.slice(1).trim());
    if (!/^[\p{L}\p{N}]+$/u.test(word)) continue;
    if (mode === "+" && word.length >= MIN_PREFIX) prefix.add(hash(word));
    else if (mode === "!") allow.add(hash(word));
    else exact.add(hash(word));
  }
  return { exact: [...exact], prefix: [...prefix], allow: [...allow] };
}

export function mergeFilterData(base: ContentFilterData, extra: ContentFilterData): ContentFilterData {
  return {
    exact: [...base.exact, ...extra.exact],
    prefix: [...base.prefix, ...extra.prefix],
    allow: [...base.allow, ...extra.allow],
  };
}

/** extraWords: yönetim panelinden eklenen düz kelimeler (extraFilterData). */
export function createContentFilter(data: ContentFilterData, extraWords: readonly string[] = []): ContentFilter {
  const extra = extraFilterData(extraWords);
  const exact = new Set([...data.exact, ...extra.exact]);
  const prefix = new Set([...data.prefix, ...extra.prefix]);
  const allow = new Set([...data.allow, ...extra.allow]);

  const isBlocked = (candidate: string): boolean => {
    const hashes = prefixHashes(candidate);
    const full = last(hashes);
    return (full !== undefined && exact.has(full)) || hashes.slice(MIN_PREFIX - 1).some((value) => prefix.has(value));
  };

  return {
    contains(text: string): boolean {
      return tokensOf(text).some((token) => {
        const words = lowerVariants(token);
        if (words.some((word) => allow.has(hash(word)))) return false;
        return words.some((word) => candidatesOf(word).some(isBlocked));
      });
    },
  };
}

export const defaultContentFilter: ContentFilter = createContentFilter(CONTENT_FILTER_DATA);
