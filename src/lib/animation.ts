// Hareketli görseller: logonun solundaki animasyon (Ayarlar → Görünüm). WebP ve PNG (APNG) dosyalarının yalnız
// parçaları okunur ve yazılır; görüntü çözülmez (src/lib/images.ts gibi). Dosyanın yapısını images.ts'teki
// sanitizeImage önceden denetler; buradaki işlevler yine de bozuk dosyada hata verir, yanlış yere yazmaz.
//
// Kurallar: bir tur en çok 5 saniye sürer. Sayfa açılınca animasyon toplam en çok 5 saniye oynar ve son karede
// durur (WCAG 2.2.2: kendiliğinden başlayıp 5 saniyeden uzun süren hareket durdurulabilmelidir). Tur sayısı
// dosyanın içine yazılır, böylece tarayıcı betik olmadan da durur. "Hareketi azalt" ayarı açık ziyaretçiler
// animasyonun ilk karesini görür.
import { crc32, detectImageType, ImageError } from "./images.ts";

/** Bir turun en uzun süresi (ms); sayfa açılınca oynama süresinin de üst sınırı. */
export const MAX_CYCLE_MS = 5000;
/** Sayfa açılınca oynanan tur sayısı; bir tur 2,5 saniyeden uzunsa tek tur oynar. */
export const PLAY_LOOPS = 2;
/** Animasyon dosyasının en büyük boyutu: her sayfada yüklenir. */
export const MAX_ANIMATION_BYTES = 400 * 1024;

export interface AnimationInfo {
  /** Kare sayısı; hareketsiz görselde 1. */
  frames: number;
  /** Bir turun süresi (ms, tarayıcıların oynattığı gibi); hareketsiz görselde 0. */
  cycleMs: number;
  /** Dosyadaki tur sayısı; 0 sonsuz demektir. Hareketsiz görselde 1. */
  loops: number;
}

export interface PreparedAnimation {
  /** Tur sayısı yazılmış dosya (hareketsiz görselde dosyanın kendisi). */
  bytes: Uint8Array;
  /** Yalnız ilk kareden oluşan kopya ("hareketi azalt"); hareketsiz görselde null. */
  still: Uint8Array | null;
  /** Sayfa açılınca oynama süresi (ms): tur süresi × tur sayısı. Hareketsiz görselde 0. */
  playMs: number;
}

const STATIC: AnimationInfo = { frames: 1, cycleMs: 0, loops: 1 };

function corrupt(detail: string): ImageError {
  return new ImageError("corrupt", `Görsel dosyası bozuk ya da okunamıyor (${detail}).`);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

const u16le = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, o: number) => (u24le(b, o) + (b[o + 3] ?? 0) * 0x1000000) >>> 0;
const u16be = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32be = (b: Uint8Array, o: number) => ((b[o] ?? 0) * 0x1000000 + (u16be(b, o + 1) << 8) + (b[o + 3] ?? 0)) >>> 0;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Tarayıcıların kare süresi: 10 ms ve altı 100 ms oynatılır (Chromium ve Firefox; "olabildiğince hızlı" isteyen
 * eski reklam görsellerine karşı). Süre sınırı ve oynama süresi bu yüzden aynı kuralla hesaplanır.
 */
export function browserFrameMs(ms: number): number {
  return ms <= 10 ? 100 : ms;
}

// ---------------------------------------------------------------------------------------------------
// WebP: RIFF içinde parçalar. Hareketli dosyada VP8X (hareket bayrağı 0x02), ANIM (arka plan rengi, tur sayısı) ve
// her kare için bir ANMF (konum, boyut, süre, kare verisi) bulunur.

interface Chunk {
  type: string;
  /** Parçanın dosyadaki başlangıcı (başlık dahil). */
  start: number;
  /** Parçanın bittiği yer (dolgu ve PNG'de denetim toplamı dahil). */
  end: number;
  data: Uint8Array;
}

function webpChunks(bytes: Uint8Array): Chunk[] {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") throw corrupt("RIFF");
  const end = 8 + u32le(bytes, 4);
  if (end > bytes.length) throw corrupt("RIFF uzunluğu");
  const chunks: Chunk[] = [];
  let pos = 12;
  while (pos + 8 <= end) {
    const size = u32le(bytes, pos + 4);
    const dataEnd = pos + 8 + size;
    if (dataEnd > end) throw corrupt("parça uzunluğu");
    const next = Math.min(end, dataEnd + (size & 1));
    chunks.push({ type: ascii(bytes, pos, 4), start: pos, end: next, data: bytes.subarray(pos + 8, dataEnd) });
    pos = next;
  }
  return chunks;
}

function webpInfo(bytes: Uint8Array): AnimationInfo {
  const chunks = webpChunks(bytes);
  const header = chunks[0];
  if (header?.type !== "VP8X" || ((header.data[0] ?? 0) & 0x02) === 0) return STATIC;
  const anim = chunks.find((chunk) => chunk.type === "ANIM");
  const frames = chunks.filter((chunk) => chunk.type === "ANMF");
  if (!anim || anim.data.length < 6 || frames.length === 0) throw corrupt("ANIM");
  let cycleMs = 0;
  for (const frame of frames) {
    if (frame.data.length < 16) throw corrupt("ANMF");
    cycleMs += browserFrameMs(u24le(frame.data, 12));
  }
  return { frames: frames.length, cycleMs, loops: u16le(anim.data, 4) };
}

function webpWithLoops(bytes: Uint8Array, loops: number): Uint8Array {
  const anim = webpChunks(bytes).find((chunk) => chunk.type === "ANIM");
  if (!anim || anim.data.length < 6) throw corrupt("ANIM");
  const out = Uint8Array.from(bytes);
  const at = anim.start + 8 + 4;
  out[at] = loops & 0xff;
  out[at + 1] = (loops >>> 8) & 0xff;
  return out;
}

/**
 * Yalnız ilk kareden oluşan tek kareli animasyon: tuval, konum ve saydamlık aynı kalır, kare verisi çözülmeden
 * kopyalanır. Tek kareli animasyonu bütün tarayıcılar hareketsiz bir görsel olarak gösterir.
 */
function webpFirstFrame(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let frameSeen = false;
  for (const chunk of webpChunks(bytes)) {
    if (chunk.type === "ANMF") {
      if (frameSeen) continue;
      frameSeen = true;
    } else if (chunk.type !== "VP8X" && chunk.type !== "ICCP" && chunk.type !== "ANIM") {
      continue;
    }
    parts.push(bytes.subarray(chunk.start, chunk.end));
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  const size = 4 + body.length;
  out.set([size & 0xff, (size >>> 8) & 0xff, (size >>> 16) & 0xff, (size >>> 24) & 0xff], 4);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  out.set(body, 12);
  return webpWithLoops(out, 1);
}

// ---------------------------------------------------------------------------------------------------
// PNG ve APNG: acTL (kare ve tur sayısı), her kare için fcTL (konum, boyut, süre) ve kare verisi (IDAT ya da fdAT).
// Animasyonu tanımayan programlar yalnız IDAT'taki varsayılan görüntüyü gösterir.

const PNG_HEADER = 8;
const ANIMATION_CHUNKS = new Set(["acTL", "fcTL", "fdAT"]);

function pngChunks(bytes: Uint8Array): Chunk[] {
  const chunks: Chunk[] = [];
  let pos = PNG_HEADER;
  while (pos + 12 <= bytes.length) {
    const length = u32be(bytes, pos);
    const end = pos + 12 + length;
    if (length > 0x7fffffff || end > bytes.length) throw corrupt("parça uzunluğu");
    const type = ascii(bytes, pos + 4, 4);
    chunks.push({ type, start: pos, end, data: bytes.subarray(pos + 8, pos + 8 + length) });
    pos = end;
    if (type === "IEND") break;
  }
  if (chunks.at(-1)?.type !== "IEND") throw corrupt("IEND");
  return chunks;
}

function pngInfo(bytes: Uint8Array): AnimationInfo {
  const chunks = pngChunks(bytes);
  const control = chunks.find((chunk) => chunk.type === "acTL");
  if (!control) return STATIC;
  if (control.data.length < 8) throw corrupt("acTL");
  const frames = chunks.filter((chunk) => chunk.type === "fcTL");
  if (frames.length === 0) throw corrupt("fcTL");
  let cycleMs = 0;
  for (const frame of frames) {
    if (frame.data.length < 26) throw corrupt("fcTL");
    const numerator = u16be(frame.data, 20);
    const denominator = u16be(frame.data, 22) || 100;
    cycleMs += browserFrameMs((numerator * 1000) / denominator);
  }
  return { frames: frames.length, cycleMs: Math.round(cycleMs), loops: u32be(control.data, 4) };
}

function pngWithLoops(bytes: Uint8Array, loops: number): Uint8Array {
  const control = pngChunks(bytes).find((chunk) => chunk.type === "acTL");
  if (!control || control.data.length < 8) throw corrupt("acTL");
  const out = Uint8Array.from(bytes);
  const view = new DataView(out.buffer);
  view.setUint32(control.start + 12, loops);
  view.setUint32(control.end - 4, crc32(out.subarray(control.start + 4, control.end - 4)));
  return out;
}

/** Animasyon parçaları atılır: kalan, IDAT'taki varsayılan görüntüdür (çoğu dosyada ilk kare). */
function pngFirstFrame(bytes: Uint8Array): Uint8Array {
  const parts = [bytes.subarray(0, PNG_HEADER)];
  for (const chunk of pngChunks(bytes)) {
    if (!ANIMATION_CHUNKS.has(chunk.type)) parts.push(bytes.subarray(chunk.start, chunk.end));
  }
  return concat(parts);
}

// ---------------------------------------------------------------------------------------------------

/** Görselin kare sayısı, tur süresi ve tur sayısı. JPEG ve hareketsiz görseller tek karelidir. */
export function animationInfo(bytes: Uint8Array): AnimationInfo {
  const type = detectImageType(bytes);
  if (type === "image/webp") return webpInfo(bytes);
  if (type === "image/png") return pngInfo(bytes);
  if (type === "image/jpeg") return STATIC;
  throw new ImageError("unsupported", "Yalnız JPEG, PNG veya WebP görseller kabul edilir.");
}

/** Dosyaya tur sayısını yazar (0 sonsuz); hareketsiz görseli değiştirmeden döner. */
export function withLoops(bytes: Uint8Array, loops: number): Uint8Array {
  if (!Number.isInteger(loops) || loops < 0 || loops > 0xffff) throw new RangeError("Geçersiz tur sayısı.");
  if (animationInfo(bytes).frames <= 1) return bytes;
  return detectImageType(bytes) === "image/webp" ? webpWithLoops(bytes, loops) : pngWithLoops(bytes, loops);
}

/** Animasyonun ilk karesi, hareketsiz bir görsel olarak; hareketsiz görselde null. */
export function firstFrame(bytes: Uint8Array): Uint8Array | null {
  if (animationInfo(bytes).frames <= 1) return null;
  return detectImageType(bytes) === "image/webp" ? webpFirstFrame(bytes) : pngFirstFrame(bytes);
}

const seconds = (ms: number) => (ms / 1000).toLocaleString("tr-TR", { maximumFractionDigits: 1 });

/**
 * Logonun solundaki animasyonu hazırlar: WebP ya da PNG olmalı, en çok 400 KB, bir turu en çok 5 saniye. Sayfa
 * açılınca iki tur (bir tur 2,5 saniyeden uzunsa bir tur) oynayıp son karede duracak biçimde tur sayısı yazılır.
 * Hareketsiz bir görsel de kabul edilir; olduğu gibi kalır.
 */
export function prepareAnimation(bytes: Uint8Array): PreparedAnimation {
  const type = detectImageType(bytes);
  if (type !== "image/webp" && type !== "image/png") {
    throw new ImageError("unsupported", "Animasyon için WebP ya da PNG dosyası seçin.");
  }
  if (bytes.length > MAX_ANIMATION_BYTES) {
    throw new ImageError(
      "too_large",
      `Animasyon dosyası en çok ${MAX_ANIMATION_BYTES / 1024} KB olabilir; her sayfada yüklenir. Daha küçük boyutta kaydedip yeniden deneyin.`,
    );
  }
  const info = animationInfo(bytes);
  if (info.frames <= 1) return { bytes, still: null, playMs: 0 };
  if (info.cycleMs > MAX_CYCLE_MS) {
    throw new ImageError(
      "unsupported",
      `Animasyonun bir turu en çok ${seconds(MAX_CYCLE_MS)} saniye sürebilir; bu dosyada ${seconds(info.cycleMs)} saniye.`,
    );
  }
  const loops = info.cycleMs * PLAY_LOOPS <= MAX_CYCLE_MS ? PLAY_LOOPS : 1;
  return { bytes: withLoops(bytes, loops), still: firstFrame(bytes), playMs: info.cycleMs * loops };
}
