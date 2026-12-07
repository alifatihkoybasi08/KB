// Yüklenen görsellerin doğrulanması ve üst verilerinin (EXIF, GPS, XMP, IPTC, yorumlar, gömülü küçük
// resimler) silinmesi. Görsel çözülmez, yalnız dosya yapısı okunur ve yalnız görüntüyü oluşturan
// bölümler yeni bir dosyaya kopyalanır; dosya sonuna eklenmiş her şey (ör. HTML veya ZIP) atılır.
//
// Desteklenen biçimler: JPEG, PNG, WebP. Biçim dosya adına veya tarayıcının bildirdiği türe göre değil,
// dosyanın ilk baytlarına göre belirlenir.

export type ImageContentType = "image/jpeg" | "image/png" | "image/webp";

export interface SanitizedImage {
  bytes: Uint8Array;
  contentType: ImageContentType;
  extension: "jpg" | "png" | "webp";
  /** Görüntülendiği haliyle (EXIF yönü uygulanmış) genişlik ve yükseklik. */
  width: number;
  height: number;
}

export type ImageErrorCode = "unsupported" | "corrupt" | "too_large" | "too_small" | "too_many_pixels";

export class ImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.name = "ImageError";
    this.code = code;
  }
}

export interface ImageLimits {
  maxBytes: number;
  minEdge: number;
  maxEdge: number;
  maxPixels: number;
}

export const DEFAULT_IMAGE_LIMITS: ImageLimits = {
  maxBytes: 10 * 1024 * 1024,
  minEdge: 16,
  maxEdge: 12_000,
  maxPixels: 50_000_000,
};

export function detectImageType(bytes: Uint8Array): ImageContentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  return null;
}

export function sanitizeImage(input: Uint8Array, limits: ImageLimits = DEFAULT_IMAGE_LIMITS): SanitizedImage {
  if (input.length > limits.maxBytes) throw new ImageError("too_large", "Görsel dosyası çok büyük.");
  const type = detectImageType(input);
  if (!type) throw new ImageError("unsupported", "Yalnız JPEG, PNG veya WebP görseller kabul edilir.");
  const result =
    type === "image/jpeg" ? sanitizeJpeg(input) : type === "image/png" ? sanitizePng(input) : sanitizeWebp(input);
  const { width, height } = result;
  if (width < limits.minEdge || height < limits.minEdge) throw new ImageError("too_small", "Görsel çok küçük.");
  if (width > limits.maxEdge || height > limits.maxEdge)
    throw new ImageError("too_large", "Görselin boyutları çok büyük.");
  if (width * height > limits.maxPixels) throw new ImageError("too_many_pixels", "Görselin çözünürlüğü çok yüksek.");
  return result;
}

// ---------------------------------------------------------------------------------------------------
// Ortak yardımcılar

function corrupt(detail: string): ImageError {
  return new ImageError("corrupt", `Görsel dosyası bozuk ya da okunamıyor (${detail}).`);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = offset; i < offset + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function u24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

class ByteWriter {
  private readonly parts: Uint8Array[] = [];
  private size = 0;

  push(part: Uint8Array | number[]): void {
    const bytes = part instanceof Uint8Array ? part : Uint8Array.from(part);
    this.parts.push(bytes);
    this.size += bytes.length;
  }

  get length(): number {
    return this.size;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------------
// JPEG

const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
// Görüntü verisi için gerekli bölümler: tablolar, tarama başlıkları, yeniden başlatma aralığı.
const JPEG_KEEP = new Set([0xc4, 0xcc, 0xdb, 0xdd, 0xdc, 0xde, 0xdf]);

type JpegPart = { kind: "segment"; marker: number; payload: Uint8Array } | { kind: "entropy"; data: Uint8Array };

function sanitizeJpeg(src: Uint8Array): SanitizedImage {
  const parts: JpegPart[] = [];
  let jfif: Uint8Array | null = null;
  let orientation = 1;
  let width = 0;
  let height = 0;
  let sawSos = false;
  let pos = 2;

  while (pos < src.length) {
    if (src[pos] !== 0xff) throw corrupt("işaretçi beklenirken veri bulundu");
    while (pos < src.length && src[pos] === 0xff) pos++;
    const marker = src[pos];
    if (marker === undefined) throw corrupt("dosya işaretçide bitiyor");
    pos++;
    if (marker === 0xd9) break; // EOI: sonrası atılır
    if (marker === 0xd8 || marker === 0x00) throw corrupt("geçersiz işaretçi");
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // tek başına işaretçiler (TEM, RSTn)
    if (pos + 2 > src.length) throw corrupt("bölüm uzunluğu eksik");
    const length = u16be(src, pos);
    if (length < 2 || pos + length > src.length) throw corrupt("bölüm uzunluğu dosyayı aşıyor");
    const payload = src.subarray(pos + 2, pos + length);
    pos += length;

    if (JPEG_SOF.has(marker)) {
      if (payload.length < 6) throw corrupt("çerçeve başlığı kısa");
      height = u16be(payload, 1);
      width = u16be(payload, 3);
      if (width === 0 || height === 0) throw corrupt("çerçeve boyutu sıfır");
      parts.push({ kind: "segment", marker, payload });
    } else if (marker === 0xda) {
      if (width === 0) throw corrupt("tarama, çerçeve başlığından önce geliyor");
      sawSos = true;
      parts.push({ kind: "segment", marker, payload });
      const start = pos;
      while (pos < src.length) {
        if (src[pos] === 0xff) {
          const next = src[pos + 1];
          if (next === undefined) break;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            pos += 2;
            continue;
          }
          if (next === 0xff) {
            pos++;
            continue;
          }
          break;
        }
        pos++;
      }
      parts.push({ kind: "entropy", data: src.subarray(start, pos) });
    } else if (JPEG_KEEP.has(marker)) {
      parts.push({ kind: "segment", marker, payload });
    } else if (marker === 0xe0) {
      if (!jfif && payload.length >= 14 && ascii(payload, 0, 5) === "JFIF\0") {
        // Gömülü küçük resim (thumbnail) olmadan yeniden yazılır.
        jfif = Uint8Array.from([...payload.subarray(0, 12), 0, 0]);
      }
    } else if (marker === 0xe1) {
      if (payload.length > 6 && ascii(payload, 0, 6) === "Exif\0\0") {
        orientation = readExifOrientation(payload.subarray(6)) ?? orientation;
      }
    } else if (marker === 0xe2) {
      if (ascii(payload, 0, 12) === "ICC_PROFILE\0") parts.push({ kind: "segment", marker, payload });
    } else if (marker === 0xee) {
      if (ascii(payload, 0, 5) === "Adobe") parts.push({ kind: "segment", marker, payload });
    } else if ((marker >= 0xe3 && marker <= 0xef) || marker === 0xfe) {
      // Diğer uygulama bölümleri ve yorumlar (IPTC, Photoshop, MPF, ...) atılır.
    } else if (marker === 0xc8 || (marker >= 0x02 && marker <= 0xbf) || (marker >= 0xf0 && marker <= 0xfd)) {
      throw new ImageError("unsupported", "Bu JPEG türü desteklenmiyor.");
    } else {
      throw corrupt("bilinmeyen işaretçi");
    }
  }

  if (width === 0 || !sawSos) throw corrupt("görüntü verisi bulunamadı");

  const out = new ByteWriter();
  out.push([0xff, 0xd8]);
  if (jfif) writeJpegSegment(out, 0xe0, jfif);
  if (orientation !== 1) writeJpegSegment(out, 0xe1, minimalExif(orientation));
  for (const part of parts) {
    if (part.kind === "segment") writeJpegSegment(out, part.marker, part.payload);
    else out.push(part.data);
  }
  out.push([0xff, 0xd9]);

  const rotated = orientation >= 5 && orientation <= 8;
  return {
    bytes: out.toBytes(),
    contentType: "image/jpeg",
    extension: "jpg",
    width: rotated ? height : width,
    height: rotated ? width : height,
  };
}

function writeJpegSegment(out: ByteWriter, marker: number, payload: Uint8Array): void {
  const length = payload.length + 2;
  out.push([0xff, marker, length >> 8, length & 0xff]);
  out.push(payload);
}

/** TIFF (EXIF) yapısındaki IFD0 içinden Orientation (0x0112) değerini okur. */
export function readExifOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const order = ascii(tiff, 0, 2);
  const little = order === "II";
  if (!little && order !== "MM") return null;
  const read16 = (offset: number) => (little ? u16le(tiff, offset) : u16be(tiff, offset));
  const read32 = (offset: number) => (little ? u32le(tiff, offset) : u32be(tiff, offset));
  if (read16(2) !== 42) return null;
  const ifd = read32(4);
  if (ifd < 8 || ifd + 2 > tiff.length) return null;
  const count = read16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (read16(entry) === 0x0112) {
      if (read16(entry + 2) !== 3 || read32(entry + 4) !== 1) return null;
      const value = read16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** Yalnız yön bilgisini taşıyan en küçük EXIF bölümü (büyük-endian TIFF, tek girişli IFD0). */
function minimalExif(orientation: number): Uint8Array {
  return Uint8Array.from([
    ...[0x45, 0x78, 0x69, 0x66, 0x00, 0x00], // "Exif\0\0"
    ...[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08], // "MM", 42, IFD0 ofseti 8
    ...[0x00, 0x01], // 1 giriş
    ...[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00], // Orientation SHORT
    ...[0x00, 0x00, 0x00, 0x00], // sonraki IFD yok
  ]);
}

// ---------------------------------------------------------------------------------------------------
// PNG

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_KEEP = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "sBIT",
  "bKGD",
  "pHYs",
  "acTL",
  "fcTL",
  "fdAT",
]);

let crcTable: Uint32Array | null = null;

export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizePng(src: Uint8Array): SanitizedImage {
  const out = new ByteWriter();
  out.push(PNG_SIGNATURE);
  let pos = 8;
  let width = 0;
  let height = 0;
  let sawIdat = false;
  let sawEnd = false;
  let first = true;

  while (pos + 12 <= src.length) {
    const length = u32be(src, pos);
    if (length > 0x7fffffff || pos + 12 + length > src.length) throw corrupt("parça uzunluğu dosyayı aşıyor");
    const type = ascii(src, pos + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) throw corrupt("geçersiz parça türü");
    const chunk = src.subarray(pos, pos + 12 + length);
    const expectedCrc = u32be(src, pos + 8 + length);
    if (crc32(src.subarray(pos + 4, pos + 8 + length)) !== expectedCrc) throw corrupt(`${type} denetim toplamı`);
    if (first && type !== "IHDR") throw corrupt("IHDR ilk parça değil");
    first = false;

    if (type === "IHDR") {
      if (length !== 13) throw corrupt("IHDR uzunluğu");
      width = u32be(src, pos + 8);
      height = u32be(src, pos + 12);
    }
    if (type === "IDAT") sawIdat = true;

    if (PNG_KEEP.has(type)) {
      out.push(chunk);
    } else if (type.charCodeAt(0) >= 65 && type.charCodeAt(0) <= 90) {
      throw new ImageError("unsupported", "Bu PNG türü desteklenmiyor.");
    }
    // Diğer yardımcı parçalar (tEXt, zTXt, iTXt, eXIf, tIME, ...) atılır.

    pos += 12 + length;
    if (type === "IEND") {
      sawEnd = true;
      break;
    }
  }

  if (!sawIdat || !sawEnd || width === 0 || height === 0) throw corrupt("görüntü verisi eksik");
  return { bytes: out.toBytes(), contentType: "image/png", extension: "png", width, height };
}

// ---------------------------------------------------------------------------------------------------
// WebP

const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function sanitizeWebp(src: Uint8Array): SanitizedImage {
  const riffSize = u32le(src, 4);
  const riffEnd = 8 + riffSize;
  if (riffSize < 4 || riffEnd > src.length) throw corrupt("RIFF uzunluğu");

  const chunks: Uint8Array[] = [];
  let pos = 12;
  let width = 0;
  let height = 0;
  let first = true;

  while (pos + 8 <= riffEnd) {
    const fourcc = ascii(src, pos, 4);
    const size = u32le(src, pos + 4);
    const padded = size + (size & 1);
    if (pos + 8 + size > riffEnd) throw corrupt("parça uzunluğu");
    const payload = src.subarray(pos + 8, pos + 8 + size);

    if (first) {
      if (fourcc !== "VP8 " && fourcc !== "VP8L" && fourcc !== "VP8X") throw corrupt("ilk parça görüntü değil");
      first = false;
    }

    if (fourcc === "VP8X") {
      if (size < 10) throw corrupt("VP8X uzunluğu");
      const copy = Uint8Array.from(payload);
      copy[0] = (copy[0] ?? 0) & ~(0x08 | 0x04); // EXIF ve XMP bayrakları kaldırılır
      width = 1 + u24le(copy, 4);
      height = 1 + u24le(copy, 7);
      chunks.push(webpChunk(fourcc, copy));
    } else if (WEBP_KEEP.has(fourcc)) {
      if (width === 0 && fourcc === "VP8 ") {
        if (size < 10 || payload[3] !== 0x9d || payload[4] !== 0x01 || payload[5] !== 0x2a)
          throw corrupt("VP8 başlığı");
        width = u16le(payload, 6) & 0x3fff;
        height = u16le(payload, 8) & 0x3fff;
      } else if (width === 0 && fourcc === "VP8L") {
        if (size < 5 || payload[0] !== 0x2f) throw corrupt("VP8L başlığı");
        const bits = u32le(payload, 1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      chunks.push(webpChunk(fourcc, payload));
    }
    // EXIF, "XMP " ve bilinmeyen parçalar atılır.
    pos += 8 + padded;
  }

  if (width === 0 || height === 0) throw corrupt("görüntü verisi bulunamadı");
  const body = new ByteWriter();
  for (const chunk of chunks) body.push(chunk);
  const out = new ByteWriter();
  out.push([0x52, 0x49, 0x46, 0x46]);
  out.push(le32(4 + body.length));
  out.push([0x57, 0x45, 0x42, 0x50]);
  out.push(body.toBytes());
  return { bytes: out.toBytes(), contentType: "image/webp", extension: "webp", width, height };
}

function le32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function webpChunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const padded = payload.length + (payload.length & 1);
  const out = new Uint8Array(8 + padded);
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  out.set(le32(payload.length), 4);
  out.set(payload, 8);
  return out;
}
