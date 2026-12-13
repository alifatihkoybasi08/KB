// Cevap videolarının ve ses kayıtlarının saf kuralları (src/shared/video.ts): parça boyutları, hazırlanan videonun
// parçalara yazılması, video ve ses kaydı bilgilerinin denetimi, çevirme boyutu, tarayıcıda kaydın biçimi ve dosya adı,
// Range başlığı, boyut ve süre yazımı, depo özeti; yüklenen parçaların listesi (src/services/videos.ts); kamera ve
// mikrofon izni (src/lib/security-headers.ts).
import { describe, expect, it } from "vitest";
import { permissionsPolicy } from "../../src/lib/security-headers.ts";
import { parseUploadedParts } from "../../src/services/videos.ts";
import {
  AUDIO_MAX_BYTES,
  AUDIO_MAX_SECONDS,
  AUDIO_TARGET,
  audioFactsError,
  formatBytes,
  formatVideoDuration,
  parseByteRange,
  pickRecorderType,
  RECORDER_TYPES,
  recordingFileName,
  STORAGE_LIMIT_BYTES,
  type StorageUsage,
  storageFree,
  storageLevel,
  storageSummary,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_PARTS,
  VIDEO_PART_BYTES,
  VideoParts,
  videoFactsError,
  videoPartCount,
  videoPartLength,
  videoTargetSize,
} from "../../src/shared/video.ts";

const MB = 1000 * 1000;

/** Konumdan türeyen, sıfır olmayan baytlar: yanlış yere yazılan bayt fark edilir. */
function pattern(start: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = ((start + index) % 251) + 1;
  return bytes;
}

/** Büyük dizileri hızlı karşılaştırır (toEqual 16 MB'ta çok yavaş); ilk farklı baytın yerini döner, yoksa -1. */
function firstDifference(actual: Uint8Array, expected: Uint8Array): number {
  if (actual.byteLength !== expected.byteLength) return Math.min(actual.byteLength, expected.byteLength);
  for (let index = 0; index < actual.byteLength; index += 1) if (actual[index] !== expected[index]) return index;
  return -1;
}

function joined(parts: VideoParts): Uint8Array {
  const all = new Uint8Array(parts.size);
  let offset = 0;
  for (let n = 1; n <= parts.count; n += 1) {
    const part = parts.part(n);
    all.set(part, offset);
    offset += part.byteLength;
  }
  expect(offset).toBe(parts.size);
  return all;
}

describe("hazırlanan videonun parçaları", () => {
  it("sırayla gelen yazmalar parça sınırlarında bölünür; son parça dosyanın sonunda biter", () => {
    const parts = new VideoParts();
    const size = 2 * VIDEO_PART_BYTES + 5000;
    // Çeviricinin parçaları: parça sınırına denk gelmeyen boyutlarda; biri üç parçaya birden yayılır.
    const cuts = [0, 1000, VIDEO_PART_BYTES - 10, VIDEO_PART_BYTES + 20, size];
    for (let index = 0; index + 1 < cuts.length; index += 1) {
      const start = cuts[index] as number;
      parts.write(pattern(start, (cuts[index + 1] as number) - start), start);
    }
    expect(parts.size).toBe(size);
    expect(parts.count).toBe(3);
    expect(parts.count).toBe(videoPartCount(size));
    expect(parts.part(1).byteLength).toBe(VIDEO_PART_BYTES);
    expect(parts.part(2).byteLength).toBe(VIDEO_PART_BYTES);
    expect(parts.part(3).byteLength).toBe(videoPartLength(size, 3));
    expect(firstDifference(joined(parts), pattern(0, size))).toBe(-1);

    const wide = new VideoParts();
    wide.write(pattern(0, size), 0);
    expect(firstDifference(joined(wide), pattern(0, size))).toBe(-1);
  });

  it("sonradan yazılan baş (oynatma bilgisi) önceki baytların üzerine yazılır; yazılmayan bölge sıfırdır", () => {
    const parts = new VideoParts();
    const size = VIDEO_PART_BYTES + 300;
    parts.write(pattern(4096, size - 4096), 4096);
    parts.write(new Uint8Array(4096), 0);
    parts.write(pattern(10, 2000), 10);
    const expected = pattern(0, size);
    expected.fill(0, 0, 10);
    expected.fill(0, 2010, 4096);
    expect(firstDifference(joined(parts), expected)).toBe(-1);

    const gap = new VideoParts();
    gap.write(pattern(VIDEO_PART_BYTES + 5, 5), VIDEO_PART_BYTES + 5);
    expect(gap.count).toBe(2);
    expect(firstDifference(gap.part(1), new Uint8Array(VIDEO_PART_BYTES))).toBe(-1);
    expect(gap.part(2)).toEqual(Uint8Array.from([0, 0, 0, 0, 0, ...pattern(VIDEO_PART_BYTES + 5, 5)]));
    expect(gap.part(3).byteLength).toBe(0);
    expect(new VideoParts().count).toBe(0);
  });
});

describe("parçalar", () => {
  it("dosyayı 8 MiB'lık parçalara böler, sonuncusu kalan kadardır", () => {
    expect(videoPartCount(1)).toBe(1);
    expect(videoPartCount(VIDEO_PART_BYTES)).toBe(1);
    expect(videoPartCount(VIDEO_PART_BYTES + 1)).toBe(2);
    const size = VIDEO_PART_BYTES * 2 + 123;
    expect(videoPartLength(size, 1)).toBe(VIDEO_PART_BYTES);
    expect(videoPartLength(size, 2)).toBe(VIDEO_PART_BYTES);
    expect(videoPartLength(size, 3)).toBe(123);
    expect(videoPartLength(VIDEO_PART_BYTES, 1)).toBe(VIDEO_PART_BYTES);
  });

  it("olmayan parça için 0 döner", () => {
    const size = VIDEO_PART_BYTES + 5;
    expect(videoPartLength(size, 0)).toBe(0);
    expect(videoPartLength(size, 3)).toBe(0);
    expect(videoPartLength(size, 1.5)).toBe(0);
    expect(videoPartLength(size, Number.NaN)).toBe(0);
  });

  it("R2'nin kurallarına uyar: parça en az 5 MiB, istek 100 MB'tan küçük, en çok 10.000 parça", () => {
    expect(VIDEO_PART_BYTES).toBeGreaterThanOrEqual(5 * 1024 * 1024);
    expect(VIDEO_PART_BYTES).toBeLessThan(100 * MB);
    expect(VIDEO_MAX_PARTS).toBe(videoPartCount(VIDEO_MAX_BYTES));
    expect(VIDEO_MAX_PARTS).toBeLessThanOrEqual(10_000);
  });
});

describe("videoFactsError", () => {
  const ok = { size: 50 * MB, durationMs: 4 * 60 * 1000, width: 1280, height: 720 };

  it("uygun videoyu kabul eder", () => {
    expect(videoFactsError(ok)).toBeNull();
    expect(videoFactsError({ ...ok, durationMs: 600_000, size: VIDEO_MAX_BYTES })).toBeNull();
  });

  it("10 dakikadan uzun, 300 MB'tan büyük ya da bilgisi eksik videoyu reddeder", () => {
    expect(videoFactsError({ ...ok, durationMs: 600_001 })).toBe("Video en çok 10 dakika olabilir.");
    expect(videoFactsError({ ...ok, size: VIDEO_MAX_BYTES + 1 })).toBe("Video en çok 300 MB olabilir.");
    expect(videoFactsError({ ...ok, size: 0 })).toBe("Videonun bilgileri okunamadı.");
    expect(videoFactsError({ ...ok, width: Number.NaN })).toBe("Videonun bilgileri okunamadı.");
    expect(videoFactsError({ ...ok, durationMs: 1.5 })).toBe("Videonun bilgileri okunamadı.");
    expect(videoFactsError({ ...ok, width: 1 })).toBe("Videonun boyutları desteklenmiyor.");
    expect(videoFactsError({ ...ok, height: 5000 })).toBe("Videonun boyutları desteklenmiyor.");
  });
});

describe("videoTargetSize", () => {
  it("yatay videoyu 1280×720'ye, dikeyi 720×1280'e sığdırır", () => {
    expect(videoTargetSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(videoTargetSize(3840, 2160)).toEqual({ width: 1280, height: 720 });
    expect(videoTargetSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
    expect(videoTargetSize(1080, 1080)).toEqual({ width: 720, height: 720 });
    expect(videoTargetSize(2560, 1080)).toEqual({ width: 1280, height: 540 });
  });

  it("küçük videoyu büyütmez, boyutları çift sayı yapar", () => {
    expect(videoTargetSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(videoTargetSize(641, 359)).toEqual({ width: 640, height: 358 });
    expect(videoTargetSize(1440, 1080)).toEqual({ width: 960, height: 720 });
    expect(videoTargetSize(1, 1)).toEqual({ width: 2, height: 2 });
  });
});

describe("parseByteRange", () => {
  const size = 1000;

  it("tek aralığı okur", () => {
    expect(parseByteRange("bytes=0-99", size)).toEqual({ offset: 0, length: 100 });
    expect(parseByteRange("bytes=500-", size)).toEqual({ offset: 500, length: 500 });
    expect(parseByteRange("bytes=-100", size)).toEqual({ offset: 900, length: 100 });
    expect(parseByteRange("bytes=990-5000", size)).toEqual({ offset: 990, length: 10 });
    expect(parseByteRange("bytes=-5000", size)).toEqual({ offset: 0, length: 1000 });
    expect(parseByteRange(" bytes=0-0 ", size)).toEqual({ offset: 0, length: 1 });
  });

  it("başlık yoksa ya da anlaşılmıyorsa dosyanın tamamı gönderilir (null)", () => {
    expect(parseByteRange(undefined, size)).toBeNull();
    expect(parseByteRange("", size)).toBeNull();
    expect(parseByteRange("bytes=0-1,5-6", size)).toBeNull();
    expect(parseByteRange("items=0-1", size)).toBeNull();
    expect(parseByteRange("bytes=-", size)).toBeNull();
    expect(parseByteRange("bytes=50-10", size)).toBeNull();
    expect(parseByteRange("bytes=1234567890123456-", size)).toBeNull();
  });

  it("dosyanın dışındaki aralık karşılanamaz (416)", () => {
    expect(parseByteRange("bytes=1000-", size)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=1500-1600", size)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-0", size)).toBe("unsatisfiable");
  });
});

describe("yazım", () => {
  it("boyutları ondalık birimlerle ve Türkçe sayı biçimiyle yazar", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(850_000)).toBe("850 KB");
    expect(formatBytes(12_500_000)).toBe("12,5 MB");
    expect(formatBytes(300 * MB)).toBe("300 MB");
    expect(formatBytes(1_250_000_000)).toBe("1,25 GB");
    expect(formatBytes(STORAGE_LIMIT_BYTES)).toBe("10 GB");
    expect(formatBytes(-5)).toBe("0 B");
  });

  it("süreyi dk:sn biçiminde yazar", () => {
    expect(formatVideoDuration(0)).toBe("0:00");
    expect(formatVideoDuration(4_600)).toBe("0:05");
    expect(formatVideoDuration(245_000)).toBe("4:05");
    expect(formatVideoDuration(600_000)).toBe("10:00");
  });
});

describe("depo", () => {
  const usage = (usedBytes: number): StorageUsage => ({
    usedBytes,
    videoBytes: 0,
    audioBytes: 0,
    uploadingBytes: 0,
    visitorPhotoBytes: 0,
    limitBytes: STORAGE_LIMIT_BYTES,
  });

  it("boş alanı ve doluluk düzeyini hesaplar", () => {
    expect(storageFree(usage(1_250_000_000))).toBe(8_750_000_000);
    expect(storageFree(usage(12_000_000_000))).toBe(0);
    expect(storageLevel(usage(0))).toBe("ok");
    expect(storageLevel(usage(7_999_999_999))).toBe("ok");
    expect(storageLevel(usage(8_000_000_000))).toBe("warning");
    expect(storageLevel(usage(STORAGE_LIMIT_BYTES))).toBe("full");
  });

  it("özeti Türkçe yazar", () => {
    expect(storageSummary(usage(1_250_000_000))).toBe("10 GB'ın 1,25 GB'ı kullanılıyor; 8,75 GB boş.");
    expect(storageSummary(usage(0))).toBe("10 GB'ın 0 B'ı kullanılıyor; 10 GB boş.");
  });
});

describe("parseUploadedParts", () => {
  it("parçaları sıraya dizer", () => {
    expect(
      parseUploadedParts(
        JSON.stringify([
          { n: 2, etag: "b" },
          { n: 1, etag: "a" },
        ]),
        2,
      ),
    ).toEqual([
      { partNumber: 1, etag: "a" },
      { partNumber: 2, etag: "b" },
    ]);
  });

  it("eksik, fazla, yinelenen ya da bozuk listeyi reddeder", () => {
    expect(parseUploadedParts(JSON.stringify([{ n: 1, etag: "a" }]), 2)).toBeNull();
    expect(
      parseUploadedParts(
        JSON.stringify([
          { n: 1, etag: "a" },
          { n: 1, etag: "b" },
        ]),
        2,
      ),
    ).toBeNull();
    expect(parseUploadedParts(JSON.stringify([{ n: 3, etag: "a" }]), 1)).toBeNull();
    expect(parseUploadedParts(JSON.stringify([{ n: 0, etag: "a" }]), 1)).toBeNull();
    expect(parseUploadedParts(JSON.stringify([{ n: 1, etag: "" }]), 1)).toBeNull();
    expect(parseUploadedParts(JSON.stringify([{ n: 1, etag: 5 }]), 1)).toBeNull();
    expect(parseUploadedParts(JSON.stringify([null]), 1)).toBeNull();
    expect(parseUploadedParts("{bozuk", 1)).toBeNull();
    expect(parseUploadedParts(JSON.stringify({ n: 1, etag: "a" }), 1)).toBeNull();
    expect(parseUploadedParts("x".repeat(20_001), 1)).toBeNull();
  });
});

describe("ses kaydı", () => {
  it("bilgileri denetlenir: en çok 10 dakika ve 40 MB", () => {
    expect(audioFactsError({ size: 7 * MB, durationMs: AUDIO_MAX_SECONDS * 1000 })).toBeNull();
    expect(audioFactsError({ size: 7 * MB, durationMs: AUDIO_MAX_SECONDS * 1000 + 1 })).toBe(
      "Ses kaydı en çok 10 dakika olabilir.",
    );
    expect(audioFactsError({ size: AUDIO_MAX_BYTES, durationMs: 1000 })).toBeNull();
    expect(audioFactsError({ size: AUDIO_MAX_BYTES + 1, durationMs: 1000 })).toBe("Ses kaydı en çok 40 MB olabilir.");
    for (const [size, durationMs] of [
      [0, 1000],
      [1.5, 1000],
      [1000, 0],
      [1000, Number.NaN],
      [-5, 1000],
    ] as const) {
      expect(audioFactsError({ size, durationMs })).toBe("Ses kaydının bilgileri okunamadı.");
    }
  });

  it("10 dakikalık kayıt, çevrilince sınırın çok altında kalır (yaklaşık 7 MB)", () => {
    const bytes = (AUDIO_TARGET.bitrate / 8) * AUDIO_MAX_SECONDS;
    expect(formatBytes(bytes)).toBe("7,2 MB");
    expect(bytes).toBeLessThan(AUDIO_MAX_BYTES / 4);
    // Windows'un AAC kodlayıcısı yalnız bu bit hızlarını kabul eder.
    expect([96_000, 128_000, 160_000, 192_000]).toContain(AUDIO_TARGET.bitrate);
  });
});

describe("tarayıcıda kayıt", () => {
  const only =
    (...types: string[]) =>
    (type: string) =>
      types.includes(type);

  it("kaydedicinin desteklediği ilk biçim seçilir; sitenin biçimi (MP4, AAC) önce denenir", () => {
    expect(RECORDER_TYPES.audio[0]).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(RECORDER_TYPES.video[0]).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
    expect(pickRecorderType("audio", only("audio/webm;codecs=opus", "audio/mp4"))).toBe("audio/mp4");
    expect(pickRecorderType("audio", only("audio/mp4", "audio/mp4;codecs=mp4a.40.2"))).toBe(
      "audio/mp4;codecs=mp4a.40.2",
    );
    expect(pickRecorderType("audio", only("audio/ogg;codecs=opus"))).toBe("audio/ogg;codecs=opus");
    expect(pickRecorderType("video", only("video/webm;codecs=vp8,opus", "video/mp4"))).toBe("video/mp4");
    expect(pickRecorderType("video", only("video/webm"))).toBe("video/webm");
    expect(pickRecorderType("video", () => false)).toBe("");
  });

  it("kaydın dosya adı türünü, gününü ve biçimini taşır", () => {
    const date = new Date(2026, 11, 12, 9, 5);
    expect(recordingFileName("audio", "audio/mp4;codecs=mp4a.40.2", date)).toBe("ses-kaydi-20261212-0905.m4a");
    expect(recordingFileName("audio", "audio/webm;codecs=opus", date)).toBe("ses-kaydi-20261212-0905.webm");
    expect(recordingFileName("audio", "audio/ogg;codecs=opus", date)).toBe("ses-kaydi-20261212-0905.ogg");
    expect(recordingFileName("video", "video/mp4;codecs=avc1,opus", date)).toBe("video-kaydi-20261212-0905.mp4");
    expect(recordingFileName("video", "video/webm;codecs=vp9,opus", date)).toBe("video-kaydi-20261212-0905.webm");
    expect(recordingFileName("video", "", date)).toBe("video-kaydi-20261212-0905.webm");
  });

  it("kamera ve mikrofon yalnız kayıt yapılan sayfada (sitenin kendisine) açılır", () => {
    expect(permissionsPolicy({})).toContain("camera=(), ");
    expect(permissionsPolicy({})).toContain("microphone=(), ");
    expect(permissionsPolicy({ youtube: true, chat: true })).toBe(permissionsPolicy({}));
    const recorder = permissionsPolicy({ recorder: true });
    expect(recorder).toContain("camera=(self), ");
    expect(recorder).toContain("microphone=(self), ");
    expect(recorder).toContain("geolocation=(), ");
  });
});
