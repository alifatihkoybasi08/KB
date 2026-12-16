import { describe, expect, it } from "vitest";
import {
  animationInfo,
  browserFrameMs,
  firstFrame,
  MAX_ANIMATION_BYTES,
  prepareAnimation,
  withLoops,
} from "../../src/lib/animation.ts";
import { crc32, ImageError, sanitizeImage } from "../../src/lib/images.ts";
import {
  APNG_24x16,
  APNG_DEFAULT_24x16,
  fromBase64,
  JPEG_24x16,
  PNG_24x16,
  WEBP_24x16,
  WEBP_ANIM_24x16,
} from "../fixtures/images.ts";

const ascii = (bytes: Uint8Array, offset: number, length: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

interface Part {
  type: string;
  start: number;
  size: number;
}

function webpParts(bytes: Uint8Array): Part[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(4, true) + 8).toBe(bytes.length);
  const parts: Part[] = [];
  for (let pos = 12; pos < bytes.length; ) {
    const size = view.getUint32(pos + 4, true);
    parts.push({ type: ascii(bytes, pos, 4), start: pos, size });
    pos += 8 + size + (size & 1);
  }
  return parts;
}

function pngParts(bytes: Uint8Array): Part[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Part[] = [];
  for (let pos = 8; pos < bytes.length; ) {
    const size = view.getUint32(pos);
    parts.push({ type: ascii(bytes, pos + 4, 4), start: pos, size });
    pos += 12 + size;
  }
  return parts;
}

/** WebP'deki her karenin süresini değiştirir (ms). */
function webpWithDurations(bytes: Uint8Array, durations: number[]): Uint8Array {
  const out = Uint8Array.from(bytes);
  const frames = webpParts(out).filter((part) => part.type === "ANMF");
  expect(frames).toHaveLength(durations.length);
  frames.forEach((frame, index) => {
    const ms = durations[index] ?? 0;
    out.set([ms & 0xff, (ms >>> 8) & 0xff, (ms >>> 16) & 0xff], frame.start + 8 + 12);
  });
  return out;
}

/** APNG'deki her karenin süresini değiştirir (pay / payda saniye) ve denetim toplamlarını yeniler. */
function apngWithDelays(bytes: Uint8Array, delays: [number, number][]): Uint8Array {
  const out = Uint8Array.from(bytes);
  const view = new DataView(out.buffer);
  const frames = pngParts(out).filter((part) => part.type === "fcTL");
  expect(frames).toHaveLength(delays.length);
  frames.forEach((frame, index) => {
    const [numerator, denominator] = delays[index] ?? [0, 0];
    view.setUint16(frame.start + 8 + 20, numerator);
    view.setUint16(frame.start + 8 + 22, denominator);
    view.setUint32(frame.start + 8 + frame.size, crc32(out.subarray(frame.start + 4, frame.start + 8 + frame.size)));
  });
  return out;
}

const webp = () => fromBase64(WEBP_ANIM_24x16);
const apng = () => fromBase64(APNG_24x16);

describe("browserFrameMs", () => {
  it("10 ms ve altını tarayıcılar gibi 100 ms sayar", () => {
    expect(browserFrameMs(0)).toBe(100);
    expect(browserFrameMs(10)).toBe(100);
    expect(browserFrameMs(11)).toBe(11);
    expect(browserFrameMs(250)).toBe(250);
  });
});

describe("animationInfo", () => {
  it("hareketli WebP ve APNG'nin kare sayısını, tur süresini ve tur sayısını okur", () => {
    expect(animationInfo(webp())).toEqual({ frames: 3, cycleMs: 600, loops: 0 });
    expect(animationInfo(apng())).toEqual({ frames: 3, cycleMs: 600, loops: 0 });
    // Varsayılan görüntüsü animasyona girmeyen APNG: yalnız fcTL'li kareler oynar.
    expect(animationInfo(fromBase64(APNG_DEFAULT_24x16))).toEqual({ frames: 2, cycleMs: 300, loops: 0 });
  });

  it("hareketsiz görseller tek karelidir", () => {
    for (const image of [PNG_24x16, WEBP_24x16, JPEG_24x16]) {
      expect(animationInfo(fromBase64(image))).toEqual({ frames: 1, cycleMs: 0, loops: 1 });
    }
  });

  it("çok kısa kare süreleri tarayıcıların oynattığı gibi hesaplanır", () => {
    expect(animationInfo(webpWithDurations(webp(), [0, 10, 40])).cycleMs).toBe(240);
    // APNG: payda 0 ise yüzde bir saniye; 1/30 saniye 33,3 ms.
    expect(
      animationInfo(
        apngWithDelays(apng(), [
          [1, 30],
          [5, 0],
          [0, 0],
        ]),
      ).cycleMs,
    ).toBe(183);
  });

  it("tanınmayan ya da bozuk dosyada hata verir", () => {
    expect(() => animationInfo(new TextEncoder().encode("GIF89a.........."))).toThrow(ImageError);
    const truncated = webp().subarray(0, 60);
    expect(() => animationInfo(truncated)).toThrow(ImageError);
    const noEnd = apng().subarray(0, apng().length - 12);
    expect(() => animationInfo(noEnd)).toThrow(/IEND/);
  });
});

describe("withLoops", () => {
  it("WebP'de yalnız ANIM'deki tur sayısını değiştirir", () => {
    const original = webp();
    const changed = withLoops(original, 2);
    expect(animationInfo(changed)).toEqual({ frames: 3, cycleMs: 600, loops: 2 });
    const anim = webpParts(changed).find((part) => part.type === "ANIM");
    const at = (anim?.start ?? 0) + 8 + 4;
    const differing = changed.reduce<number[]>((list, byte, index) => {
      if (byte !== original[index]) list.push(index);
      return list;
    }, []);
    expect(differing).toEqual([at]);
    expect(animationInfo(withLoops(original, 300)).loops).toBe(300);
    expect(sanitizeImage(changed).bytes).toEqual(changed);
  });

  it("APNG'de acTL'deki tur sayısını değiştirir ve denetim toplamını yeniler", () => {
    const changed = withLoops(apng(), 7);
    expect(animationInfo(changed)).toEqual({ frames: 3, cycleMs: 600, loops: 7 });
    // Görsel denetimi her parçanın denetim toplamını doğrular.
    expect(sanitizeImage(changed).bytes).toEqual(changed);
    expect(changed.length).toBe(apng().length);
  });

  it("hareketsiz görseli olduğu gibi döner; geçersiz tur sayısını kabul etmez", () => {
    const still = fromBase64(PNG_24x16);
    expect(withLoops(still, 2)).toBe(still);
    expect(() => withLoops(webp(), -1)).toThrow(RangeError);
    expect(() => withLoops(webp(), 1.5)).toThrow(RangeError);
    expect(() => withLoops(webp(), 70_000)).toThrow(RangeError);
  });
});

describe("firstFrame", () => {
  it("WebP: ilk kareyi tek kareli, bir kez oynayan bir dosya olarak kopyalar", () => {
    const original = webp();
    const still = firstFrame(original);
    expect(still).not.toBeNull();
    if (!still) return;
    const parts = webpParts(still);
    expect(parts.map((part) => part.type)).toEqual(["VP8X", "ANIM", "ANMF"]);
    expect(animationInfo(still)).toMatchObject({ frames: 1, loops: 1 });
    // Kare verisi değişmeden kopyalanır.
    const frame = (bytes: Uint8Array, part: Part | undefined) =>
      bytes.subarray(part?.start ?? 0, (part?.start ?? 0) + 8 + (part?.size ?? 0));
    const first = webpParts(original).find((part) => part.type === "ANMF");
    expect(frame(still, parts[2])).toEqual(frame(original, first));
    expect(sanitizeImage(still)).toMatchObject({ width: 24, height: 16, contentType: "image/webp" });
  });

  it("APNG: animasyon parçalarını atar, varsayılan görüntü kalır", () => {
    for (const image of [APNG_24x16, APNG_DEFAULT_24x16]) {
      const original = fromBase64(image);
      const still = firstFrame(original);
      expect(still).not.toBeNull();
      if (!still) return;
      const types = pngParts(still).map((part) => part.type);
      expect(types).toEqual(["IHDR", "IDAT", "IEND"]);
      expect(animationInfo(still)).toEqual({ frames: 1, cycleMs: 0, loops: 1 });
      expect(sanitizeImage(still)).toMatchObject({ width: 24, height: 16, contentType: "image/png" });
    }
  });

  it("hareketsiz görselde null döner", () => {
    expect(firstFrame(fromBase64(PNG_24x16))).toBeNull();
    expect(firstFrame(fromBase64(WEBP_24x16))).toBeNull();
  });
});

describe("prepareAnimation", () => {
  it("kısa animasyon iki tur oynar, son karede durur; ilk kare ayrıca hazırlanır", () => {
    for (const image of [webp(), apng()]) {
      const prepared = prepareAnimation(image);
      expect(animationInfo(prepared.bytes)).toEqual({ frames: 3, cycleMs: 600, loops: 2 });
      expect(prepared.playMs).toBe(1200);
      expect(prepared.still && animationInfo(prepared.still).frames).toBe(1);
    }
  });

  it("toplam süre 5 saniyeyi geçecekse tek tur oynar; bir tur 5 saniyeden uzunsa kabul edilmez", () => {
    const at2500 = prepareAnimation(webpWithDurations(webp(), [500, 1000, 1000]));
    expect([animationInfo(at2500.bytes).loops, at2500.playMs]).toEqual([2, 5000]);
    const at2501 = prepareAnimation(webpWithDurations(webp(), [501, 1000, 1000]));
    expect([animationInfo(at2501.bytes).loops, at2501.playMs]).toEqual([1, 2501]);
    const at5000 = prepareAnimation(
      apngWithDelays(apng(), [
        [1, 1],
        [2, 1],
        [2, 1],
      ]),
    );
    expect([animationInfo(at5000.bytes).loops, at5000.playMs]).toEqual([1, 5000]);
    expect(() => prepareAnimation(webpWithDurations(webp(), [2000, 2000, 2400]))).toThrow(
      "Animasyonun bir turu en çok 5 saniye sürebilir; bu dosyada 6,4 saniye.",
    );
  });

  it("hareketsiz WebP ve PNG olduğu gibi kabul edilir", () => {
    for (const image of [PNG_24x16, WEBP_24x16]) {
      const bytes = fromBase64(image);
      expect(prepareAnimation(bytes)).toEqual({ bytes, still: null, playMs: 0 });
    }
  });

  it("JPEG ve 400 KB'tan büyük dosya kabul edilmez", () => {
    expect(() => prepareAnimation(fromBase64(JPEG_24x16))).toThrow("Animasyon için WebP ya da PNG dosyası seçin.");
    const big = new Uint8Array(MAX_ANIMATION_BYTES + 1);
    big.set(apng().subarray(0, 8));
    try {
      prepareAnimation(big);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ImageError);
      expect((error as ImageError).code).toBe("too_large");
      expect((error as ImageError).message).toContain("en çok 400 KB");
    }
  });
});
