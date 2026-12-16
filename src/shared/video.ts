// Soru-Cevap'ta cevap videoları ve ses kayıtları: sınırlar ve saf yardımcılar. Sunucu (src/lib/videos.ts), panel
// sayfaları ve tarayıcıdaki yükleyici (src/client/video-upload.ts) birlikte kullanır.

/**
 * Cevap dosyasının türü: hocanın yüklediği video ya da ses kaydı. Bir sorunun en çok bir cevap dosyası olur
 * (depo sahibinin kararı, 12 Aralık 2026): yenisi için önce şimdiki silinir.
 */
export type AnswerMediaKind = "video" | "audio";

/** En uzun video: 10 dakika (depo sahibinin kararı, 12 Aralık 2026). */
export const VIDEO_MAX_SECONDS = 10 * 60;
/**
 * Bir videonun en büyük boyutu. 720p'ye çevrilmiş 10 dakikalık video yaklaşık 160 MB'tır; çeviremeyen tarayıcıda
 * zaten uygun olan video olduğu gibi yüklenir, onun için pay bırakılır. Göç 0008'deki CHECK ile aynı.
 */
export const VIDEO_MAX_BYTES = 300 * 1000 * 1000;
/**
 * Deponun (R2) ücretsiz alanı: 10 GB. Bütün kovalardaki dosyalar (videolar, fotoğraflar, kapaklar) bu alana sayılır.
 * Alan dolunca yeni video yüklenmez; site ücretsiz kalır (depo sahibinin kararı).
 */
export const STORAGE_LIMIT_BYTES = 10 * 1000 * 1000 * 1000;
/** Alanın bu kadarı dolunca panel uyarır. */
export const STORAGE_WARNING_RATIO = 0.8;
/**
 * Parça boyutu. R2 çok parçalı yüklemede her parça (sonuncusu hariç) en az 5 MiB ve hepsi aynı boyutta olmalı; bir
 * isteğin gövdesi ücretsiz planda en çok 100 MB. Parça Worker'ın belleğine alınmadan R2'ye akar.
 */
export const VIDEO_PART_BYTES = 8 * 1024 * 1024;
export const VIDEO_MAX_PARTS = Math.ceil(VIDEO_MAX_BYTES / VIDEO_PART_BYTES);
/** Kapak görseli (videonun bir karesi, JPEG). */
export const POSTER_MAX_BYTES = 1024 * 1024;

/** Tarayıcıdaki çevirmenin hedefi: en çok 1280×720 (dikey videoda 720×1280), H.264 ve AAC ses, en çok 30 kare/sn. */
export const VIDEO_TARGET = {
  longSide: 1280,
  shortSide: 720,
  videoBitrate: 2_000_000,
  audioBitrate: 128_000,
  frameRate: 30,
} as const;

export type VideoStatus = "uploading" | "ready";

export function videoPartCount(size: number): number {
  return Math.ceil(size / VIDEO_PART_BYTES);
}

/** n. parçanın (1'den başlar) bayt sayısı; parça yoksa 0. */
export function videoPartLength(size: number, partNumber: number): number {
  const count = videoPartCount(size);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > count) return 0;
  return partNumber < count ? VIDEO_PART_BYTES : size - VIDEO_PART_BYTES * (count - 1);
}

/**
 * Tarayıcıda hazırlanan video, doğrudan yükleme parçalarına (VIDEO_PART_BYTES) yazılır. Çevirici dosyayı sırasız da
 * yazabilir (MP4'ün başına ayrılan oynatma bilgisi en sonda yazılır); her yazma ilgili parçalara kopyalanır.
 */
export class VideoParts {
  private readonly parts: Uint8Array[] = [];
  /** Dosyanın boyutu: yazılan en uzak bayt. */
  size = 0;

  write(data: Uint8Array, position: number): void {
    let offset = 0;
    while (offset < data.byteLength) {
      const at = position + offset;
      const index = Math.floor(at / VIDEO_PART_BYTES);
      const within = at - index * VIDEO_PART_BYTES;
      const length = Math.min(data.byteLength - offset, VIDEO_PART_BYTES - within);
      let part = this.parts[index];
      if (!part) {
        part = new Uint8Array(VIDEO_PART_BYTES);
        this.parts[index] = part;
      }
      part.set(data.subarray(offset, offset + length), within);
      offset += length;
    }
    this.size = Math.max(this.size, position + data.byteLength);
  }

  /** Parça sayısı (videoPartCount ile aynı). */
  get count(): number {
    return Math.ceil(this.size / VIDEO_PART_BYTES);
  }

  /** n. parça (1'den başlar); son parça dosyanın sonunda biter. Hiç yazılmamış bölge sıfırdır. */
  part(n: number): Uint8Array {
    const length = Math.max(0, Math.min(VIDEO_PART_BYTES, this.size - (n - 1) * VIDEO_PART_BYTES));
    return (this.parts[n - 1] ?? new Uint8Array(length)).subarray(0, length);
  }
}

export interface VideoFacts {
  size: number;
  durationMs: number;
  width: number;
  height: number;
}

/** Yüklemeye başlamadan önce videonun bilgileri denetlenir; hata yoksa null. */
export function videoFactsError(facts: VideoFacts): string | null {
  const { size, durationMs, width, height } = facts;
  if (![size, durationMs, width, height].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return "Videonun bilgileri okunamadı.";
  }
  if (durationMs > VIDEO_MAX_SECONDS * 1000) return "Video en çok 10 dakika olabilir.";
  if (size > VIDEO_MAX_BYTES) return `Video en çok ${formatBytes(VIDEO_MAX_BYTES)} olabilir.`;
  if (width < 2 || height < 2 || width > 4096 || height > 4096) return "Videonun boyutları desteklenmiyor.";
  return null;
}

/**
 * Çevrilen videonun boyutları: uzun kenar en çok 1280, kısa kenar en çok 720 piksel; oran korunur. H.264 çift sayı
 * ister: tek sayı bir küçüğüne iner. Video zaten küçükse büyütülmez.
 */
export function videoTargetSize(width: number, height: number): { width: number; height: number } {
  const landscape = width >= height;
  const long = landscape ? width : height;
  const short = landscape ? height : width;
  const scale = Math.min(1, VIDEO_TARGET.longSide / long, VIDEO_TARGET.shortSide / short);
  const even = (value: number) => Math.max(2, Math.min(Math.round((value * scale) / 2) * 2, value - (value % 2)));
  return { width: even(width), height: even(height) };
}

export interface ByteRange {
  offset: number;
  length: number;
}

/**
 * Range başlığı: "bytes=a-b", "bytes=a-" ya da "bytes=-n". Tek aralık desteklenir; başlık yoksa ya da başka biçimdeyse
 * null (dosyanın tamamı gönderilir). Aralık dosyanın dışındaysa "unsatisfiable" (416).
 */
export function parseByteRange(header: string | null | undefined, size: number): ByteRange | null | "unsatisfiable" {
  if (!header) return null;
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header.trim());
  if (!match) return null;
  const [, startText = "", endText = ""] = match;
  if (startText === "" && endText === "") return null;
  if (startText === "") {
    const suffix = Number(endText);
    if (suffix === 0 || size === 0) return "unsatisfiable";
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }
  const start = Number(startText);
  if (start >= size) return "unsatisfiable";
  const end = endText === "" ? size - 1 : Math.min(Number(endText), size - 1);
  if (end < start) return null;
  return { offset: start, length: end - start + 1 };
}

const NUMBER = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
const NUMBER_2 = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

/** Ondalık birimlerle (Cloudflare'in fiyat sayfasındaki gibi): "850 KB", "12,5 MB", "1,25 GB". */
export function formatBytes(bytes: number): string {
  const value = Math.max(0, bytes);
  if (value >= 1e9) return `${NUMBER_2.format(value / 1e9)} GB`;
  if (value >= 1e6) return `${NUMBER.format(value / 1e6)} MB`;
  if (value >= 1e3) return `${Math.round(value / 1e3)} KB`;
  return `${value} B`;
}

/** Videonun ya da ses kaydının süresi: "4:05" ya da "10:00". */
export function formatVideoDuration(durationMs: number): string {
  const total = Math.max(0, Math.round(durationMs / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------------------------------
// Ses kaydıyla cevap

/** En uzun ses kaydı: videoyla aynı, 10 dakika (depo sahibinin kararı, 12 Aralık 2026). */
export const AUDIO_MAX_SECONDS = VIDEO_MAX_SECONDS;
/**
 * Bir ses kaydının en büyük boyutu. Çevrilen 10 dakikalık kayıt yaklaşık 7 MB'tır; çeviremeyen tarayıcıda zaten AAC
 * olan kayıt olduğu gibi yüklenir, onun için pay bırakılır. Göç 0009'daki CHECK ile aynı.
 */
export const AUDIO_MAX_BYTES = 40 * 1000 * 1000;
/**
 * Tarayıcıdaki çevirmenin hedefi: AAC, tek kanal (konuşma kaydı), 48 kHz, 96 kbit/sn. Windows'un AAC kodlayıcısı
 * yalnız 96, 128, 160 ve 192 kbit/sn'yi kabul eder; en küçüğü seçildi.
 */
export const AUDIO_TARGET = { bitrate: 96_000, numberOfChannels: 1, sampleRate: 48_000 } as const;

export interface AudioFacts {
  size: number;
  durationMs: number;
}

/** Yüklemeye başlamadan önce ses kaydının bilgileri denetlenir; hata yoksa null. */
export function audioFactsError(facts: AudioFacts): string | null {
  const { size, durationMs } = facts;
  if (![size, durationMs].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return "Ses kaydının bilgileri okunamadı.";
  }
  if (durationMs > AUDIO_MAX_SECONDS * 1000) return "Ses kaydı en çok 10 dakika olabilir.";
  if (size > AUDIO_MAX_BYTES) return `Ses kaydı en çok ${formatBytes(AUDIO_MAX_BYTES)} olabilir.`;
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Tarayıcıda kayıt (kamera ya da mikrofon)

/**
 * Kaydedicinin (MediaRecorder) denenen biçimleri, en uygun olandan başlayarak. Sitede saklanan biçim H.264 görüntü ve
 * AAC ses (MP4): tarayıcı doğrudan bunu kaydedebiliyorsa (Safari, bazı Chrome'lar) kayıt yeniden çevrilmeden yüklenir;
 * kaydedemiyorsa (WebM) yükleyici çevirir.
 */
export const RECORDER_TYPES: Record<AnswerMediaKind, readonly string[]> = {
  video: [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ],
  audio: ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"],
};

/** Tarayıcının kaydedebildiği ilk biçim; hiçbiri yoksa "" (tarayıcı kendi varsayılanını seçer). */
export function pickRecorderType(kind: AnswerMediaKind, isSupported: (type: string) => boolean): string {
  return RECORDER_TYPES[kind].find((type) => isSupported(type)) ?? "";
}

/** Kaydın dosya adı (panelde ve işlem kaydında görünür): "ses-kaydi-20261212-2340.webm". */
export function recordingFileName(kind: AnswerMediaKind, mimeType: string, date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const stamp = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}`;
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = base.endsWith("/mp4") ? (kind === "audio" ? "m4a" : "mp4") : base.endsWith("/ogg") ? "ogg" : "webm";
  return `${kind === "audio" ? "ses" : "video"}-kaydi-${stamp}.${extension}`;
}

export interface StorageUsage {
  /** Depodaki bütün dosyalar ve süren yüklemelerin ayırdığı alan. */
  usedBytes: number;
  /** Cevap videoları ve kapakları (hazır olanlar). */
  videoBytes: number;
  /** Cevap ses kayıtları (hazır olanlar). */
  audioBytes: number;
  /** Süren yüklemelerin ayırdığı alan. */
  uploadingBytes: number;
  /** Ziyaretçi fotoğrafları (soru ve yorum fotoğrafları, onaylanmamışlar dahil; src/lib/visitor-photos.ts). */
  visitorPhotoBytes: number;
  limitBytes: number;
}

export function storageFree(usage: StorageUsage): number {
  return Math.max(0, usage.limitBytes - usage.usedBytes);
}

export type StorageLevel = "ok" | "warning" | "full";

export function storageLevel(usage: StorageUsage): StorageLevel {
  if (usage.usedBytes >= usage.limitBytes) return "full";
  return usage.usedBytes >= usage.limitBytes * STORAGE_WARNING_RATIO ? "warning" : "ok";
}

/** "10 GB'ın 1,25 GB'ı kullanılıyor; 8,75 GB boş." */
export function storageSummary(usage: StorageUsage): string {
  return `${formatBytes(usage.limitBytes)}'ın ${formatBytes(usage.usedBytes)}'ı kullanılıyor; ${formatBytes(storageFree(usage))} boş.`;
}
