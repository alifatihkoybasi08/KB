import { describe, expect, it } from "vitest";
import { detectImageType, ImageError, readExifOrientation, sanitizeImage } from "../../src/lib/images.ts";
import { fromBase64, JPEG_24x16, PNG_24x16, WEBP_24x16 } from "../fixtures/images.ts";

const ascii = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Geçerli denetim toplamıyla bir PNG parçası üretir. */
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

/** SOI'den hemen sonra bir uygulama bölümü (APPn) ekler. */
function withSegment(jpeg: Uint8Array, marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  const segment = new Uint8Array([0xff, marker, length >> 8, length & 0xff, ...payload]);
  return new Uint8Array([...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)]);
}

/** Yalnız Orientation etiketini ve sahte bir GPS işaretçisini içeren küçük bir EXIF bölümü. */
function exifPayload(orientation: number): Uint8Array {
  // biome-ignore format: TIFF alanları satır satır okunabilsin diye elle hizalandı.
  const tiff = [
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // "II", 42, IFD0 ofseti 8
    0x02, 0x00, // 2 kayıt
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation, 0x00, 0x00, 0x00, // Orientation
    0x25, 0x88, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // GPSInfo
    0x00, 0x00, 0x00, 0x00,
  ];
  return new Uint8Array([...new TextEncoder().encode("Exif\0\0"), ...tiff, ...new TextEncoder().encode("GPSGIZLI")]);
}

describe("görsel temizleme", () => {
  const jpeg = fromBase64(JPEG_24x16);

  it("biçimi dosya adına değil içeriğe göre tanır", () => {
    expect(detectImageType(jpeg)).toBe("image/jpeg");
    expect(detectImageType(fromBase64(PNG_24x16))).toBe("image/png");
    expect(detectImageType(fromBase64(WEBP_24x16))).toBe("image/webp");
    expect(detectImageType(new TextEncoder().encode("GIF89a......"))).toBeNull();
  });

  it("JPEG'den EXIF/GPS, yorum ve dosya sonuna eklenmiş veriyi atar", () => {
    let dirty = withSegment(jpeg, 0xe1, exifPayload(1));
    dirty = withSegment(dirty, 0xfe, new TextEncoder().encode("yorum: gizli bilgi"));
    dirty = new Uint8Array([...dirty, ...new TextEncoder().encode("<html><script>alert(1)</script>")]);
    const clean = sanitizeImage(dirty);
    const text = ascii(clean.bytes);
    expect(clean.contentType).toBe("image/jpeg");
    expect([clean.width, clean.height]).toEqual([24, 16]);
    expect(text).not.toContain("Exif");
    expect(text).not.toContain("GPSGIZLI");
    expect(text).not.toContain("gizli bilgi");
    expect(text).not.toContain("<script>");
    expect(clean.bytes.at(-2)).toBe(0xff);
    expect(clean.bytes.at(-1)).toBe(0xd9);
  });

  it("EXIF yönünü korur (yalnız yön etiketiyle) ve döndürülmüş boyutları bildirir", () => {
    const clean = sanitizeImage(withSegment(jpeg, 0xe1, exifPayload(6)));
    expect([clean.width, clean.height]).toEqual([16, 24]);
    const text = ascii(clean.bytes);
    expect(text).toContain("Exif");
    expect(text).not.toContain("GPSGIZLI");
    const exifStart = text.indexOf("Exif\0\0") + 6;
    expect(readExifOrientation(clean.bytes.subarray(exifStart))).toBe(6);
  });

  it("PNG'deki metin bölümlerini atar", () => {
    const png = fromBase64(PNG_24x16);
    // IHDR'den hemen sonra bir tEXt parçası eklenir.
    const chunk = pngChunk("tEXt", new TextEncoder().encode("Comment\0gizli not"));
    const ihdrEnd = 8 + 25;
    const dirty = new Uint8Array([...png.subarray(0, ihdrEnd), ...chunk, ...png.subarray(ihdrEnd)]);
    const clean = sanitizeImage(dirty);
    expect(clean.contentType).toBe("image/png");
    expect([clean.width, clean.height]).toEqual([24, 16]);
    expect(ascii(clean.bytes)).not.toContain("gizli not");
  });

  it("PNG'de denetim toplamı bozuk parçayı reddeder", () => {
    const png = fromBase64(PNG_24x16);
    const broken = png.slice();
    broken[8 + 25 - 1] = (broken[8 + 25 - 1] ?? 0) ^ 0xff; // IHDR CRC'sinin son baytı
    expect(() => sanitizeImage(broken)).toThrow(ImageError);
  });

  it("WebP kabul edilir ve boyutları okunur", () => {
    const clean = sanitizeImage(fromBase64(WEBP_24x16));
    expect(clean.contentType).toBe("image/webp");
    expect([clean.width, clean.height]).toEqual([24, 16]);
  });

  it("desteklenmeyen, bozuk, çok küçük ve çok büyük dosyaları reddeder", () => {
    const code = (bytes: Uint8Array, limits?: Parameters<typeof sanitizeImage>[1]) => {
      try {
        sanitizeImage(bytes, limits);
        return "ok";
      } catch (error) {
        return error instanceof ImageError ? error.code : "beklenmeyen";
      }
    };
    expect(code(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe("unsupported");
    expect(code(jpeg.subarray(0, 40))).toBe("corrupt");
    expect(code(fromBase64(PNG_24x16).subarray(0, 30))).toBe("corrupt");
    expect(code(jpeg, { maxBytes: 100, minEdge: 1, maxEdge: 100, maxPixels: 10_000 })).toBe("too_large");
    expect(code(jpeg, { maxBytes: 1_000_000, minEdge: 20, maxEdge: 100, maxPixels: 10_000 })).toBe("too_small");
    expect(code(jpeg, { maxBytes: 1_000_000, minEdge: 1, maxEdge: 100, maxPixels: 100 })).toBe("too_many_pixels");
  });
});
