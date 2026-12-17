// Soru ekranında cevap dosyası: video ya da ses kaydı (bir soruya en çok bir dosya). "Ses ya da video ekle" düğmesi
// seçenekleri açar: cihazdan dosya seçmek ya da tarayıcıda kamerayla, mikrofonla kaydetmek. Kayıt bitince önizlenir;
// "Yükle" ile seçilen dosyayla aynı yoldan geçer. Kaydı sitenin biçiminde yapamayan ve çeviremeyen tarayıcıda kayıt hiç
// başlamaz; hoca dosya seçmeye yönlendirilir. Sunucu tarafı src/routes/admin/videos.tsx; kurallar src/lib/videos.ts ve
// src/shared/video.ts.
//
// Video tarayıcıda en çok 720p H.264'e çevrilir (Mediabunny ile, tarayıcının kendi kodekleri: WebCodecs), bir karesinden
// kapak görseli çıkarılır; zaten bu biçimde olan küçük bir video olduğu gibi kalır. Ses kaydı AAC'ye (M4A) çevrilir;
// zaten küçük bir AAC kayıt olduğu gibi kalır. Dosya 8 MB'lık parçalar hâlinde yüklenir. Tarayıcı çeviremiyorsa ve dosya
// zaten sitenin biçimindeyse (H.264 ve AAC) küçültülmeden yeniden paketlenir. Her yolda telefonların eklediği konum gibi
// üst bilgiler atılır ve oynatma bilgisi dosyanın başına yazılır (dosya baştan oynamaya başlar).
import {
  ADTS,
  BlobSource,
  CanvasSink,
  Conversion,
  ConversionCanceledError,
  canEncodeAudio,
  canEncodeVideo,
  FLAC,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  MATROSKA,
  MP3,
  MP4,
  MPEG_TS,
  Mp4OutputFormat,
  OGG,
  Output,
  QTFF,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  WAVE,
  WEBM,
} from "mediabunny";
import {
  type AnswerMediaKind,
  AUDIO_MAX_BYTES,
  AUDIO_MAX_SECONDS,
  AUDIO_TARGET,
  formatBytes,
  formatVideoDuration,
  POSTER_MAX_BYTES,
  pickRecorderType,
  recordingFileName,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_SECONDS,
  VIDEO_PART_BYTES,
  VIDEO_TARGET,
  VideoParts,
  videoTargetSize,
} from "../shared/video.ts";

/** Uçlar: video için /yonetim/videolar, ses kaydı için /yonetim/sesler. */
const BASES: Record<AnswerMediaKind, string> = { video: "/yonetim/videolar", audio: "/yonetim/sesler" };
const SPACE_URL = "/yonetim/videolar/alan";
/** Aynı anda yüklenen parça sayısı. */
const PARALLEL_PARTS = 3;
/** Ağ hatasında bir parça bu kadar kez yeniden denenir (1, 2, 4 ve 8 saniye arayla). */
const PART_RETRIES = 4;
/** Videoda çevrilen sesin örnekleme hızı: AAC kodlayıcıların hepsi destekler. */
const AUDIO_SAMPLE_RATE = 48_000;
/**
 * Okunan video biçimleri: telefon ve kameraların (MP4, MOV, MTS), ekran kaydedicilerin ve tarayıcıda yapılan kaydın
 * (MP4, WebM, MKV) videoları.
 */
const VIDEO_FORMATS = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS];
/**
 * Okunan ses biçimleri: telefonun ses kaydedicisi (M4A), MP3, WAV, sesli mesaj (OGG), FLAC, AAC ve tarayıcıda yapılan
 * kayıt (MP4, WebM, OGG).
 */
const AUDIO_FORMATS = [MP4, QTFF, MP3, WAVE, OGG, WEBM, MATROSKA, ADTS, FLAC];
/** Bu bit hızına kadar olan AAC kayıt yeniden çevrilmez: zaten küçüktür, sesi bozulmaz. */
const AUDIO_COPY_MAX_BITRATE = 160_000;
/**
 * Bu bit hızına kadar olan (görüntü ve ses birlikte), zaten sitenin biçimindeki video yeniden çevrilmez (isSmallVideo):
 * çevirmek onu büyütür (hedef bit hızı kaynağınkinden yüksek) ve görüntüsünü bir kez daha bozar.
 */
const VIDEO_COPY_MAX_BITRATE = VIDEO_TARGET.videoBitrate + VIDEO_TARGET.audioBitrate;
/** Olduğu gibi bırakılan videonun H.264 profili: Baseline (66), Main (77) ya da High (100); her tarayıcı oynatır. */
const VIDEO_COPY_PROFILES = new Set([66, 77, 100]);
/** Kapak görselinin JPEG kalitesi. */
const POSTER_QUALITY = 0.82;
/** Tarayıcıda yapılan video kaydının bit hızı (çevrilmeden önce; 10 dakika yaklaşık 150 MB). */
const RECORD_VIDEO_BITRATE = 2_000_000;
const RECORD_AUDIO_BITRATE = 128_000;

const NOUNS: Record<AnswerMediaKind, string> = { video: "Video", audio: "Ses kaydı" };
/** Bir soruya bir dosya: soruda dosya varken yenisi eklenmez (sunucudaki uyarıyla aynı). */
const ONE_FILE_MESSAGES: Record<AnswerMediaKind, string> = {
  video: "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
  audio: "Bu sorunun zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
};
/** Hocanın bir yoruma cevabında da bir dosya (yorum ekranı). */
const COMMENT_ONE_FILE_MESSAGES: Record<AnswerMediaKind, string> = {
  video: "Bu yoruma cevabınızın zaten bir videosu var. Yenisini eklemek için önce şimdikini silin.",
  audio: "Bu yoruma cevabınızın zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
};
const MANY_FILES_MESSAGE = "Bir soruya yalnız bir dosya eklenebilir. Tek bir dosya seçin.";
const COMMENT_MANY_FILES_MESSAGE = "Bir yoruma yalnız bir dosya eklenebilir. Tek bir dosya seçin.";
const SESSION_MESSAGE = "Oturumunuz sona ermiş. Sayfayı yenileyip yeniden giriş yapın; sonra dosyayı yeniden seçin.";
const NETWORK_MESSAGE = "Sunucuya ulaşılamadı. Bağlantınızı denetleyip dosyayı yeniden seçin.";
const BUSY_MESSAGE = "Dosya yükleniyor. Yükleme bitince ya da Vazgeç'e basınca kaydedebilirsiniz.";
const RECORDING_MESSAGE = "Kayıt sürüyor. Kaydı bitirip yükleyin ya da Vazgeç'e basın; sonra kaydedebilirsiniz.";
const REVIEW_MESSAGE = "Kaydınız henüz yüklenmedi. Önce Yükle'ye ya da Vazgeç'e basın; sonra kaydedebilirsiniz.";
/** Tarayıcı kaydı sitenin biçiminde yapamıyor ve çeviremiyor (Firefox, Linux'ta Chrome gibi): kayıt hiç başlamaz. */
const UNUSABLE_MESSAGES: Record<AnswerMediaKind, string> = {
  video:
    "Bu tarayıcıda yapılan kayıt siteye yüklenemiyor. Videoyu cihazınızın kamerasıyla çekip dosya olarak seçin ya da kaydı bilgisayarda Chrome veya Edge ile yapın.",
  audio:
    "Bu tarayıcıda yapılan kayıt siteye yüklenemiyor. Kaydı cihazınızın ses kaydedicisiyle yapıp dosya olarak seçin ya da bilgisayarda Chrome veya Edge ile yapın.",
};
const CONFLICT_HINT = " Sayfayı yenileyince şimdiki dosyayı görürsünüz.";
const CHROME_HINT = "bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.";

/** Kullanıcıya olduğu gibi gösterilen hata. */
class UserError extends Error {}
/** Kullanıcı vazgeçti. */
class Canceled extends Error {}

interface Job {
  canceled: boolean;
  conversion: Conversion | null;
  /** Sunucudaki yüklemenin kimliği (başladıktan sonra); hata ya da vazgeçişte yükleme iptal edilir. */
  uploadId: number | null;
  requests: Set<XMLHttpRequest>;
}

interface Prepared {
  parts: VideoParts;
  durationMs: number;
  /** Yalnız videoda. */
  width: number;
  height: number;
  poster: Blob | null;
}

interface Space {
  freeBytes: number;
  level: string;
  summary: string;
}

type Json = Record<string, unknown>;

function isJson(contentType: string | null): boolean {
  return (contentType ?? "").includes("json");
}

function problemMessage(data: Json | null, status: number): string {
  let message = "";
  if (data) {
    if (typeof data.detail === "string" && data.detail) message = data.detail;
    else if (typeof data.message === "string" && data.message) message = data.message;
  }
  // Çakışma: soruya başka bir sekmede dosya eklenmiş; bu sayfa onu henüz göstermiyor.
  if (message) return status === 409 ? message + CONFLICT_HINT : message;
  if (status === 401) return SESSION_MESSAGE;
  return `İşlem tamamlanamadı (${status}). Sayfayı yenileyip yeniden deneyin.`;
}

function asSpace(value: unknown): Space | null {
  const data = value as Partial<Space> | null;
  if (!data || typeof data.freeBytes !== "number" || typeof data.summary !== "string") return null;
  return { freeBytes: data.freeBytes, level: String(data.level), summary: data.summary };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isKind(value: string | undefined): value is AnswerMediaKind {
  return value === "video" || value === "audio";
}

/** Kaydın aşaması: izin isteniyor, hazır, kaydediliyor, önizleniyor. */
type RecordState = "starting" | "ready" | "recording" | "review";

interface Recording {
  kind: AnswerMediaKind;
  state: RecordState;
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  mimeType: string;
  startedAt: number;
  durationMs: number;
  timer: number | null;
  blob: Blob | null;
  url: string | null;
  facing: "user" | "environment";
  /** Her izin isteğinin sırası: kapatılan ya da yenilenen kaydın geç gelen akışı kullanılmaz. */
  request: number;
}

function initMediaField(): void {
  const found = document.querySelector<HTMLElement>("[data-media-field]");
  if (!found) return;
  const field: HTMLElement = found;
  const $ = <T extends Element>(selector: string): T => {
    const element = field.querySelector<T>(selector);
    if (!element) throw new Error(`cevap dosyası alanı eksik: ${selector}`);
    return element;
  };
  const toggle = $<HTMLButtonElement>("[data-media-toggle]");
  const options = $<HTMLElement>("[data-media-options]");
  const inputs: Record<AnswerMediaKind, HTMLInputElement> = {
    video: $<HTMLInputElement>('[data-media-input="video"]'),
    audio: $<HTMLInputElement>('[data-media-input="audio"]'),
  };
  const notice = $<HTMLElement>("[data-media-notice]");
  const currentBox = $<HTMLElement>("[data-media-current]");
  const progressBox = $<HTMLElement>("[data-media-progress]");
  const step = $<HTMLElement>("[data-media-step]");
  const bar = $<HTMLProgressElement>("[data-media-bar]");
  const detail = $<HTMLElement>("[data-media-detail]");
  const cancelButton = $<HTMLButtonElement>("[data-media-cancel]");
  const errorBox = $<HTMLElement>("[data-media-error]");
  const doneBox = $<HTMLElement>("[data-media-done]");
  const spaceText = $<HTMLElement>("[data-media-space]");
  const panel = $<HTMLElement>("[data-recorder]");
  const panelTitle = $<HTMLElement>("[data-recorder-title]");
  const live = $<HTMLVideoElement>("[data-recorder-live]");
  const reviewVideo = $<HTMLVideoElement>("[data-recorder-video]");
  const reviewAudio = $<HTMLAudioElement>("[data-recorder-audio]");
  const recordStatus = $<HTMLElement>("[data-recorder-status]");
  const startButton = $<HTMLButtonElement>("[data-recorder-start]");
  const stopButton = $<HTMLButtonElement>("[data-recorder-stop]");
  const useButton = $<HTMLButtonElement>("[data-recorder-use]");
  const againButton = $<HTMLButtonElement>("[data-recorder-again]");
  const flipButton = $<HTMLButtonElement>("[data-recorder-flip]");
  const closeButton = $<HTMLButtonElement>("[data-recorder-close]");
  const questionId = field.dataset.question ?? "";
  // Yorum ekranında dosya hocanın o yoruma cevabına eklenir; sunucu yorumun ekrandaki soruya ait olduğunu denetler.
  const commentId = field.dataset.comment ?? "";
  const oneFileMessages = commentId ? COMMENT_ONE_FILE_MESSAGES : ONE_FILE_MESSAGES;
  const manyFilesMessage = commentId ? COMMENT_MANY_FILES_MESSAGE : MANY_FILES_MESSAGE;
  const csrf = field.dataset.csrf ?? "";

  let current: AnswerMediaKind | null = isKind(field.dataset.current) ? field.dataset.current : null;
  let job: Job | null = null;
  let rec: Recording | null = null;
  let requests = 0;
  /** Kaydın yüklenebilirliği tarayıcı başına bir kez sınanır. */
  const usable: Partial<Record<AnswerMediaKind, Promise<boolean>>> = {};

  // ------------------------------------------------------------------------------------------------
  // Görünüm

  function showError(message: string): void {
    doneBox.hidden = true;
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function showDone(message: string): void {
    errorBox.hidden = true;
    doneBox.textContent = message;
    doneBox.hidden = false;
  }

  function showNotice(message: string): void {
    notice.textContent = message;
    notice.hidden = false;
  }

  function hideMessages(): void {
    notice.hidden = true;
    errorBox.hidden = true;
    doneBox.hidden = true;
  }

  function showStep(text: string, percent: number | null, info = ""): void {
    if (step.textContent !== text) step.textContent = text;
    if (percent === null) bar.removeAttribute("value");
    else bar.value = Math.max(0, Math.min(100, percent));
    detail.textContent = info;
  }

  function showSpace(space: Space | null): void {
    spaceText.textContent = space ? `Depo: ${space.summary} ` : "";
  }

  /** Ekle düğmesi: yükleme ya da kayıt sürerken kapalı; soruda dosya varken pasif (basılınca uyarı çıkar). */
  function refreshToggle(): void {
    toggle.disabled = job !== null || rec !== null;
    if (current) toggle.setAttribute("aria-disabled", "true");
    else toggle.removeAttribute("aria-disabled");
  }

  function setCurrent(kind: AnswerMediaKind | null): void {
    current = kind;
    field.dataset.current = kind ?? "";
    refreshToggle();
  }

  function setOptions(open: boolean): void {
    options.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  }

  function setBusy(busy: boolean): void {
    progressBox.hidden = !busy;
    cancelButton.disabled = false;
    if (busy) {
      setOptions(false);
      hideMessages();
    }
    refreshToggle();
  }

  // ------------------------------------------------------------------------------------------------
  // Sunucu istekleri

  async function getSpace(): Promise<Space | null> {
    try {
      const response = await fetch(SPACE_URL, { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok || !isJson(response.headers.get("Content-Type"))) return null;
      return asSpace(await response.json());
    } catch {
      return null;
    }
  }

  async function post(url: string, fields: Record<string, string>): Promise<Json> {
    const body = new URLSearchParams({ _csrf: csrf, ...fields });
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        body,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
    } catch {
      throw new UserError(NETWORK_MESSAGE);
    }
    const data = isJson(response.headers.get("Content-Type"))
      ? ((await response.json().catch(() => null)) as Json | null)
      : null;
    if (response.ok && data) return data;
    throw new UserError(response.redirected ? SESSION_MESSAGE : problemMessage(data, response.status));
  }

  /** Ham gövdeli PUT (parça, kapak). fetch yükleme ilerlemesini bildirmediği için XMLHttpRequest. */
  function put(
    task: Job,
    url: string,
    body: Blob | Uint8Array,
    type: string,
    onProgress: (loaded: number) => void,
  ): Promise<{ status: number; data: Json | null; redirected: boolean }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      task.requests.add(xhr);
      const finish = () => task.requests.delete(xhr);
      xhr.open("PUT", url);
      xhr.setRequestHeader("X-CSRF-Token", csrf);
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Content-Type", type);
      xhr.upload.addEventListener("progress", (event) => onProgress(event.loaded));
      xhr.addEventListener("load", () => {
        finish();
        let data: Json | null = null;
        if (isJson(xhr.getResponseHeader("Content-Type"))) {
          try {
            data = JSON.parse(xhr.responseText) as Json;
          } catch {
            data = null;
          }
        }
        // Oturum bittiyse panel giriş sayfasına yönlendirir; XMLHttpRequest yönlendirmeyi sessizce izler.
        const redirected = xhr.responseURL !== "" && new URL(xhr.responseURL).pathname !== url;
        resolve({ status: xhr.status, data, redirected });
      });
      xhr.addEventListener("error", () => {
        finish();
        reject(new Error("network"));
      });
      xhr.addEventListener("abort", () => {
        finish();
        reject(new Canceled());
      });
      xhr.send(body as XMLHttpRequestBodyInit);
    });
  }

  async function uploadPart(
    task: Job,
    url: string,
    bytes: Uint8Array,
    onProgress: (loaded: number) => void,
  ): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
      if (task.canceled) throw new Canceled();
      let result: Awaited<ReturnType<typeof put>> | null = null;
      try {
        result = await put(task, url, bytes, "application/octet-stream", onProgress);
      } catch (error) {
        if (error instanceof Canceled) throw error;
      }
      if (result?.redirected) throw new UserError(SESSION_MESSAGE);
      const etag = result?.data?.etag;
      if (result && result.status >= 200 && result.status < 300 && typeof etag === "string") return etag;
      const retry = !result || result.status >= 500 || result.status === 429 || result.status === 408;
      if (!retry || attempt >= PART_RETRIES) {
        throw new UserError(
          result
            ? problemMessage(result.data, result.status)
            : "Yükleme sırasında bağlantı koptu. Bağlantınızı denetleyip dosyayı yeniden seçin.",
        );
      }
      onProgress(0);
      await sleep(1000 * 2 ** attempt);
    }
  }

  async function uploadParts(
    task: Job,
    kind: AnswerMediaKind,
    id: number,
    file: VideoParts,
  ): Promise<{ n: number; etag: string }[]> {
    const sent = new Map<number, number>();
    const total = file.size;
    const parts = file.count;
    const label = `${NOUNS[kind]} yükleniyor…`;
    const report = (n: number, loaded: number) => {
      sent.set(n, loaded);
      let sum = 0;
      for (const value of sent.values()) sum += value;
      showStep(label, (sum / total) * 100, `${formatBytes(sum)} / ${formatBytes(total)}`);
    };
    const results: { n: number; etag: string }[] = [];
    let next = 1;
    const worker = async () => {
      while (next <= parts && !task.canceled) {
        const n = next;
        next += 1;
        const bytes = file.part(n);
        const etag = await uploadPart(task, `${BASES[kind]}/${id}/parca/${n}`, bytes, (loaded) => report(n, loaded));
        report(n, bytes.byteLength);
        results.push({ n, etag });
      }
    };
    report(1, 0);
    await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, parts) }, worker));
    if (task.canceled) throw new Canceled();
    return results;
  }

  /** Kapak yüklenemezse video kapaksız da oynar; hata yalnız günlüğe yazılır. */
  async function uploadPoster(task: Job, id: number, poster: Blob): Promise<void> {
    try {
      const result = await put(task, `${BASES.video}/${id}/kapak`, poster, "image/jpeg", () => undefined);
      if (result.status >= 300) console.warn("Kapak yüklenemedi", result.status);
    } catch (error) {
      if (error instanceof Canceled) throw error;
      console.warn("Kapak yüklenemedi", error);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Çevirme

  /** Çıktı: oynatma bilgisi başta, doğrudan yükleme parçalarına yazılan MP4. */
  function mp4Output(fastStart: "reserve" | "in-memory"): { output: Output; parts: VideoParts } {
    const parts = new VideoParts();
    const writable = new WritableStream<StreamTargetChunk>({
      write: (chunk) => parts.write(chunk.data, chunk.position),
    });
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart }),
      target: new StreamTarget(writable, { chunked: true, chunkSize: VIDEO_PART_BYTES }),
    });
    return { output, parts };
  }

  /**
   * Video zaten sitenin biçiminde ve küçük mü: H.264 (Baseline, Main ya da High), en çok 720p ve 30 kare/sn, döndürme
   * bilgisi yok, ses yoksa ya da en çok iki kanallı AAC ise ve bit hızı VIDEO_COPY_MAX_BITRATE'i aşmıyorsa. Öyleyse
   * çevrilmez, olduğu gibi paketlenir (üst bilgileri yine atılır).
   */
  async function isSmallVideo(
    file: File,
    video: InputVideoTrack,
    audio: InputAudioTrack | null,
    duration: number,
    size: { width: number; height: number },
    frameRate: number,
  ): Promise<boolean> {
    if (video.codec !== "avc" || (audio && (audio.codec !== "aac" || audio.numberOfChannels > 2))) return false;
    if (duration > VIDEO_MAX_SECONDS || (file.size * 8) / duration > VIDEO_COPY_MAX_BITRATE) return false;
    if (video.rotation !== 0 || video.codedWidth !== size.width || video.codedHeight !== size.height) return false;
    if (video.displayWidth !== size.width || video.displayHeight !== size.height) return false;
    if (!(Number.isFinite(frameRate) && frameRate <= VIDEO_TARGET.frameRate + 1)) return false;
    try {
      const codec = (await video.getCodecParameterString()) ?? "";
      const profile = /^avc[13]\.([0-9a-f]{2})/i.exec(codec)?.[1];
      return profile !== undefined && VIDEO_COPY_PROFILES.has(Number.parseInt(profile, 16));
    } catch {
      return false;
    }
  }

  async function canTranscodeVideo(
    video: InputVideoTrack,
    audio: InputAudioTrack | null,
    size: { width: number; height: number },
  ): Promise<boolean> {
    if (typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined") return false;
    try {
      if (!(await video.canDecode())) return false;
      if (!(await canEncodeVideo("avc", { ...size, quality: new Quality({ bitrate: VIDEO_TARGET.videoBitrate }) }))) {
        return false;
      }
      if (!audio || audio.codec === "aac") return true;
      return (
        (await audio.canDecode()) &&
        (await canEncodeAudio("aac", {
          numberOfChannels: Math.min(2, audio.numberOfChannels),
          sampleRate: AUDIO_SAMPLE_RATE,
          quality: new Quality({ bitrate: VIDEO_TARGET.audioBitrate }),
        }))
      );
    } catch {
      return false;
    }
  }

  /** Tarayıcı AAC ses üretebiliyor mu (sitenin ses biçimi). */
  async function canMakeAac(): Promise<boolean> {
    if (typeof AudioEncoder === "undefined") return false;
    try {
      return await canEncodeAudio("aac", {
        numberOfChannels: AUDIO_TARGET.numberOfChannels,
        sampleRate: AUDIO_TARGET.sampleRate,
        quality: new Quality({ bitrate: AUDIO_TARGET.bitrate }),
      });
    } catch {
      return false;
    }
  }

  /** Tarayıcı H.264 video üretebiliyor mu (sitenin video biçimi). */
  async function canMakeAvc(): Promise<boolean> {
    if (typeof VideoEncoder === "undefined") return false;
    try {
      return await canEncodeVideo("avc", {
        width: VIDEO_TARGET.longSide,
        height: VIDEO_TARGET.shortSide,
        quality: new Quality({ bitrate: VIDEO_TARGET.videoBitrate }),
      });
    } catch {
      return false;
    }
  }

  /**
   * Tarayıcıda yapılan kayıt siteye yüklenebilir mi: tarayıcı kaydı sitenin biçiminde (AAC; videoda H.264 ve AAC)
   * yapıyor ya da kaydı o biçime çevirebiliyor. Değilse kayıt hiç başlamaz (hoca boşuna kaydetmesin).
   */
  async function recordingUsable(kind: AnswerMediaKind): Promise<boolean> {
    const type = pickRecorderType(kind, (item) => MediaRecorder.isTypeSupported(item));
    const aac = type.includes("mp4a") || (await canMakeAac());
    if (kind === "audio") return aac;
    return aac && (type.includes("avc1") || (await canMakeAvc()));
  }

  async function canTranscodeAudio(audio: InputAudioTrack): Promise<boolean> {
    if (typeof AudioDecoder === "undefined" || typeof AudioEncoder === "undefined") return false;
    try {
      return (
        (await audio.canDecode()) &&
        (await canEncodeAudio("aac", {
          numberOfChannels: AUDIO_TARGET.numberOfChannels,
          sampleRate: AUDIO_TARGET.sampleRate,
          quality: new Quality({ bitrate: AUDIO_TARGET.bitrate }),
        }))
      );
    } catch {
      return false;
    }
  }

  async function makePoster(
    video: InputVideoTrack,
    size: { width: number; height: number },
    seconds: number,
  ): Promise<Blob | null> {
    try {
      if (!(await video.canDecode())) return null;
      const sink = new CanvasSink(video, { ...size, fit: "contain" });
      // İlk kare çoğu zaman karanlık ya da hazırlık anıdır: biraz ilerisi alınır.
      const start = await video.getFirstTimestamp();
      const frame = (await sink.getCanvas(start + Math.min(2, seconds / 3))) ?? (await sink.getCanvas(start));
      if (!frame) return null;
      const { canvas } = frame;
      const blob =
        canvas instanceof HTMLCanvasElement
          ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", POSTER_QUALITY))
          : await canvas.convertToBlob({ type: "image/jpeg", quality: POSTER_QUALITY });
      return blob && blob.size > 0 && blob.size <= POSTER_MAX_BYTES ? blob : null;
    } catch (error) {
      console.warn("Kapak görseli çıkarılamadı", error);
      return null;
    }
  }

  async function runConversion(task: Job, conversion: Conversion, label: string): Promise<void> {
    task.conversion = conversion;
    showStep(label, 0, "%0");
    conversion.onProgress = (progress) => {
      showStep(label, progress * 100, `%${Math.floor(progress * 100)}`);
    };
    await conversion.execute();
    task.conversion = null;
  }

  async function prepareVideo(file: File, task: Job): Promise<Prepared> {
    const source = new Input({ source: new BlobSource(file), formats: VIDEO_FORMATS });
    try {
      let video: InputVideoTrack | null;
      let audio: InputAudioTrack | null;
      let duration: number;
      try {
        video = await source.getPrimaryVideoTrack();
        audio = await source.getPrimaryAudioTrack();
        duration = await source.computeDuration();
      } catch {
        throw new UserError("Bu dosya okunamadı. MP4, MOV ya da WebM biçiminde bir video seçin.");
      }
      if (!video) throw new UserError("Seçilen dosyada görüntü yok. Bir video dosyası seçin.");
      if (!(duration > 0)) throw new UserError("Videonun süresi okunamadı. Başka bir video seçin.");
      // 10 dakikayı bir saniyeden az aşan video 10 dakikaya kısaltılır (kayıt düğmesine geç basılmış olabilir).
      if (duration > VIDEO_MAX_SECONDS + 1) {
        throw new UserError(
          `Video en çok 10 dakika olabilir; seçilen video ${formatVideoDuration(duration * 1000)} dakika.`,
        );
      }
      const seconds = Math.min(duration, VIDEO_MAX_SECONDS);
      const display = { width: video.displayWidth, height: video.displayHeight };
      const size = videoTargetSize(display.width, display.height);
      // Kaynağın kare hızı (ilk 120 kare). 60 kare/sn'lik telefon videosu çevrilirken 30'a indirilir; daha düşük olan
      // olduğu gibi kalır.
      const frameRate = (await video.computePacketStats(120)).averagePacketRate;
      // Zaten küçük olan video olduğu gibi kalır; büyükse ya da başka biçimdeyse çevrilir.
      const small = await isSmallVideo(file, video, audio, duration, size, frameRate);
      const transcode = !small && (await canTranscodeVideo(video, audio, size));
      if (!transcode) {
        const copyable = video.codec === "avc" && (!audio || audio.codec === "aac");
        if (!copyable) throw new UserError(`Bu tarayıcı videoyu çeviremiyor. Videoyu ${CHROME_HINT}`);
        if (file.size * (seconds / duration) > VIDEO_MAX_BYTES * 1.05) {
          throw new UserError(
            `Bu tarayıcı videoyu küçültemiyor ve video ${formatBytes(file.size)}; en çok ${formatBytes(VIDEO_MAX_BYTES)} olabilir. Videoyu ${CHROME_HINT}`,
          );
        }
      }
      if (task.canceled) throw new Canceled();

      const poster = await makePoster(video, size, seconds);
      if (task.canceled) throw new Canceled();

      // Oynatma bilgisi (moov) dosyanın başına yazılır: video, tamamı inmeden oynamaya başlar. Bunun için başta yer
      // ayrılır ("reserve"); video bellekte toplanmadan parçalara yazılır. ("in-memory" bütün videoyu sonuna kadar
      // bellekte tutar: 10 dakikalık videoda tarayıcının belleği ~170 MB daha çok dolar.)
      const { output, parts } = mp4Output("reserve");
      // Baştaki yer en çok bu kadar kareye yeter: kare hızı videonun ortasında artabilir (değişken kare hızı), bu
      // yüzden payı geniş tutulur. Kullanılmayan yer dosyada boş kalır (10 dakikalık videoda ~3 MB, dosyanın ~%2'si).
      const maximumPacketCount = Math.ceil(seconds * Math.max(60, Number.isFinite(frameRate) ? 2 * frameRate : 0)) + 64;
      const conversion = await Conversion.init({
        input: source,
        output,
        tracks: "primary",
        showWarnings: false,
        // Üst bilgiler (telefonun eklediği konum, cihaz) kopyalanmaz.
        tags: {},
        ...(duration > VIDEO_MAX_SECONDS ? { trim: { end: VIDEO_MAX_SECONDS } } : {}),
        video: transcode
          ? {
              ...size,
              fit: "contain",
              codec: "avc",
              quality: new Quality({ bitrate: VIDEO_TARGET.videoBitrate }),
              // Döndürme bilgisi karelere işlenir: her oynatıcı videoyu doğru yönde gösterir.
              allowTransformationMetadata: false,
              ...(Number.isFinite(frameRate) && frameRate > VIDEO_TARGET.frameRate + 1
                ? { frameRate: VIDEO_TARGET.frameRate }
                : {}),
              maximumPacketCount,
            }
          : { maximumPacketCount },
        audio:
          !audio || audio.codec === "aac"
            ? {}
            : {
                codec: "aac",
                numberOfChannels: Math.min(2, audio.numberOfChannels),
                sampleRate: AUDIO_SAMPLE_RATE,
                quality: new Quality({ bitrate: VIDEO_TARGET.audioBitrate }),
              },
        ...(transcode ? {} : { copy: { mode: "forced" as const } }),
      });
      const lost = conversion.discardedTracks.map((item) => item.track);
      if (!conversion.isValid || lost.includes(video) || (audio && lost.includes(audio))) {
        throw new UserError(`Bu tarayıcı videoyu çeviremiyor. Videoyu ${CHROME_HINT}`);
      }
      await runConversion(task, conversion, transcode ? "Video küçültülüyor…" : "Video hazırlanıyor…");
      if (parts.size === 0) throw new Error("çıktı boş");
      if (parts.size > VIDEO_MAX_BYTES) {
        throw new UserError(
          `Video hazırlandıktan sonra ${formatBytes(parts.size)}; en çok ${formatBytes(VIDEO_MAX_BYTES)} olabilir. Daha kısa bir video seçin.`,
        );
      }
      return {
        parts,
        durationMs: Math.max(1, Math.round(seconds * 1000)),
        width: transcode ? size.width : display.width,
        height: transcode ? size.height : display.height,
        poster,
      };
    } finally {
      source.dispose();
    }
  }

  async function prepareAudio(file: File, task: Job): Promise<Prepared> {
    const source = new Input({ source: new BlobSource(file), formats: AUDIO_FORMATS });
    try {
      let audio: InputAudioTrack | null;
      let duration: number;
      try {
        audio = await source.getPrimaryAudioTrack();
        duration = await source.computeDuration();
      } catch {
        throw new UserError("Bu dosya okunamadı. M4A, MP3, WAV ya da OGG biçiminde bir ses dosyası seçin.");
      }
      if (!audio) throw new UserError("Seçilen dosyada ses yok. Bir ses dosyası seçin.");
      if (!(duration > 0)) throw new UserError("Ses kaydının süresi okunamadı. Başka bir dosya seçin.");
      if (duration > AUDIO_MAX_SECONDS + 1) {
        throw new UserError(
          `Ses kaydı en çok 10 dakika olabilir; seçilen kayıt ${formatVideoDuration(duration * 1000)} dakika.`,
        );
      }
      const seconds = Math.min(duration, AUDIO_MAX_SECONDS);
      const aac = audio.codec === "aac";
      // Zaten küçük olan AAC kayıt olduğu gibi kalır; büyükse ya da başka biçimdeyse AAC'ye çevrilir.
      const small = aac && (file.size * 8) / duration <= AUDIO_COPY_MAX_BITRATE;
      const transcode = !small && (await canTranscodeAudio(audio));
      if (!transcode) {
        if (!aac) throw new UserError(`Bu tarayıcı ses kaydını çeviremiyor. Kaydı ${CHROME_HINT}`);
        if (file.size * (seconds / duration) > AUDIO_MAX_BYTES * 1.05) {
          throw new UserError(
            `Bu tarayıcı ses kaydını küçültemiyor ve kayıt ${formatBytes(file.size)}; en çok ${formatBytes(AUDIO_MAX_BYTES)} olabilir. Kaydı ${CHROME_HINT}`,
          );
        }
      }
      if (task.canceled) throw new Canceled();

      // Ses kaydı küçüktür (10 dakika yaklaşık 7 MB): oynatma bilgisi bellekte hazırlanıp dosyanın başına yazılır.
      const { output, parts } = mp4Output("in-memory");
      const conversion = await Conversion.init({
        input: source,
        output,
        tracks: "primary",
        showWarnings: false,
        tags: {},
        ...(duration > AUDIO_MAX_SECONDS ? { trim: { end: AUDIO_MAX_SECONDS } } : {}),
        // Ses dosyasındaki kapak görüntüsü (varsa) alınmaz.
        video: { discard: true },
        audio: transcode
          ? {
              codec: "aac",
              numberOfChannels: AUDIO_TARGET.numberOfChannels,
              sampleRate: AUDIO_TARGET.sampleRate,
              quality: new Quality({ bitrate: AUDIO_TARGET.bitrate }),
            }
          : {},
        ...(transcode ? {} : { copy: { mode: "forced" as const } }),
      });
      const lost = conversion.discardedTracks.map((item) => item.track);
      if (!conversion.isValid || lost.includes(audio)) {
        throw new UserError(`Bu tarayıcı ses kaydını çeviremiyor. Kaydı ${CHROME_HINT}`);
      }
      await runConversion(task, conversion, transcode ? "Ses kaydı küçültülüyor…" : "Ses kaydı hazırlanıyor…");
      if (parts.size === 0) throw new Error("çıktı boş");
      if (parts.size > AUDIO_MAX_BYTES) {
        throw new UserError(
          `Ses kaydı hazırlandıktan sonra ${formatBytes(parts.size)}; en çok ${formatBytes(AUDIO_MAX_BYTES)} olabilir. Daha kısa bir kayıt seçin.`,
        );
      }
      return { parts, durationMs: Math.max(1, Math.round(seconds * 1000)), width: 0, height: 0, poster: null };
    } finally {
      source.dispose();
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Yükleme akışı

  async function cleanup(task: Job, kind: AnswerMediaKind): Promise<void> {
    task.canceled = true;
    for (const request of task.requests) request.abort();
    if (task.conversion) await task.conversion.cancel().catch(() => undefined);
    if (task.uploadId !== null) {
      const id = task.uploadId;
      task.uploadId = null;
      await post(`${BASES[kind]}/${id}/iptal`, {}).catch(() => undefined);
    }
  }

  async function run(kind: AnswerMediaKind, file: File): Promise<void> {
    const task: Job = { canceled: false, conversion: null, uploadId: null, requests: new Set() };
    const noun = NOUNS[kind];
    job = task;
    setBusy(true);
    showStep(`${noun} okunuyor…`, null);
    try {
      const space = await getSpace();
      showSpace(space);
      if (space && space.level === "full") {
        throw new UserError(
          "Depo dolu: yeni dosya yüklenemez. Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açın.",
        );
      }
      const prepared = kind === "video" ? await prepareVideo(file, task) : await prepareAudio(file, task);
      if (task.canceled) throw new Canceled();

      showStep(`${noun} yükleniyor…`, 0);
      const fields: Record<string, string> = {
        soru: questionId,
        ...(commentId ? { yorum: commentId } : {}),
        boyut: String(prepared.parts.size),
        sure: String(prepared.durationMs),
        ad: file.name.slice(0, 200),
      };
      if (kind === "video") {
        fields.genislik = String(prepared.width);
        fields.yukseklik = String(prepared.height);
      }
      const started = await post(`${BASES[kind]}/yeni`, fields);
      const id = Number(started.id);
      const partBytes = Number(started.partBytes);
      const parts = Number(started.parts);
      if (!Number.isSafeInteger(id) || id <= 0 || partBytes !== VIDEO_PART_BYTES || parts !== prepared.parts.count) {
        throw new Error("beklenmeyen yanıt");
      }
      task.uploadId = id;
      if (task.canceled) throw new Canceled();
      if (prepared.poster) await uploadPoster(task, id, prepared.poster);
      const uploaded = await uploadParts(task, kind, id, prepared.parts);

      showStep("Yükleme tamamlanıyor…", null);
      cancelButton.disabled = true;
      const done = await post(`${BASES[kind]}/${id}/tamamla`, { parcalar: JSON.stringify(uploaded) });
      task.uploadId = null;
      if (typeof done.html === "string") {
        const template = document.createElement("template");
        template.innerHTML = done.html;
        currentBox.replaceChildren(template.content);
      }
      setCurrent(kind);
      showSpace(asSpace(done.usage));
      showDone(typeof done.message === "string" ? done.message : `${noun} yüklendi.`);
    } catch (error) {
      const canceled = error instanceof Canceled || error instanceof ConversionCanceledError || task.canceled;
      await cleanup(task, kind);
      if (error instanceof UserError) showError(error.message);
      else if (canceled) showDone(`${noun} yüklenmedi: vazgeçtiniz.`);
      else {
        console.error(error);
        showError(
          kind === "video"
            ? "Video hazırlanamadı. Başka bir video seçin ya da sayfayı yenileyip yeniden deneyin."
            : "Ses kaydı hazırlanamadı. Başka bir dosya seçin ya da sayfayı yenileyip yeniden deneyin.",
        );
      }
    } finally {
      if (job === task) job = null;
      inputs[kind].value = "";
      setBusy(false);
    }
  }

  /** Soruda dosya varsa ya da başka bir iş sürüyorsa yeni dosya eklenmez. */
  function blocked(): boolean {
    if (job || rec) return true;
    if (current) {
      showNotice(oneFileMessages[current]);
      return true;
    }
    return false;
  }

  function startFile(kind: AnswerMediaKind): void {
    const input = inputs[kind];
    const files = input.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    if (files.length > 1 || !file) {
      input.value = "";
      showNotice(manyFilesMessage);
      return;
    }
    if (blocked()) {
      input.value = "";
      return;
    }
    void run(kind, file);
  }

  // ------------------------------------------------------------------------------------------------
  // Tarayıcıda kayıt

  function recorderSupported(): boolean {
    return (
      typeof MediaRecorder !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function" &&
      window.isSecureContext
    );
  }

  function deviceError(kind: AnswerMediaKind, error: unknown): string {
    const name = error instanceof DOMException ? error.name : "";
    const device = kind === "video" ? "Kamera" : "Mikrofon";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return kind === "video"
        ? "Kameraya ve mikrofona izin verilmedi. Adres çubuğundaki izin simgesinden izin verip yeniden deneyin."
        : "Mikrofona izin verilmedi. Adres çubuğundaki izin simgesinden izin verip yeniden deneyin.";
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") return `${device} bulunamadı.`;
    if (name === "NotReadableError" || name === "AbortError") {
      return `${device} açılamadı; başka bir uygulama kullanıyor olabilir. O uygulamayı kapatıp yeniden deneyin.`;
    }
    return `${device} açılamadı. Kaydı cihazınızın kendi uygulamasıyla yapıp dosya olarak seçebilirsiniz.`;
  }

  function stopStream(state: Recording): void {
    for (const track of state.stream?.getTracks() ?? []) track.stop();
    state.stream = null;
    live.srcObject = null;
  }

  function clearReview(state: Recording): void {
    reviewVideo.removeAttribute("src");
    reviewAudio.removeAttribute("src");
    reviewVideo.load();
    reviewAudio.load();
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = null;
    state.blob = null;
  }

  function stopTimer(state: Recording): void {
    if (state.timer !== null) window.clearInterval(state.timer);
    state.timer = null;
  }

  /** Paneldeki düğmeler ve görüntüler kaydın aşamasına göre. */
  function render(state: Recording): void {
    const isVideo = state.kind === "video";
    panel.classList.toggle("recorder--recording", state.state === "recording");
    live.hidden = !isVideo || state.state === "review" || state.stream === null;
    reviewVideo.hidden = !(isVideo && state.state === "review");
    reviewAudio.hidden = !(!isVideo && state.state === "review");
    startButton.hidden = state.state !== "ready";
    stopButton.hidden = state.state !== "recording";
    useButton.hidden = state.state !== "review";
    againButton.hidden = state.state !== "review";
    flipButton.hidden = !(isVideo && state.state === "ready" && flipButton.dataset.available === "1");
  }

  function elapsedText(ms: number): string {
    return `${formatVideoDuration(ms)} / ${formatVideoDuration(AUDIO_MAX_SECONDS * 1000)}`;
  }

  async function openStream(state: Recording): Promise<void> {
    state.request = ++requests;
    const request = state.request;
    state.state = "starting";
    render(state);
    recordStatus.textContent = state.kind === "video" ? "Kamera açılıyor…" : "Mikrofon açılıyor…";
    // Kayıt siteye yüklenemeyecekse kamera ve mikrofon hiç açılmaz (izin de istenmez).
    usable[state.kind] ??= recordingUsable(state.kind);
    const fits = await usable[state.kind];
    if (rec !== state || state.request !== request) return;
    if (!fits) {
      closeRecorder();
      showError(UNUSABLE_MESSAGES[state.kind]);
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(
        state.kind === "video"
          ? {
              audio: true,
              video: {
                facingMode: { ideal: state.facing },
                width: { ideal: VIDEO_TARGET.longSide },
                height: { ideal: VIDEO_TARGET.shortSide },
                frameRate: { ideal: VIDEO_TARGET.frameRate },
              },
            }
          : { audio: true },
      );
    } catch (error) {
      if (rec !== state || state.request !== request) return;
      closeRecorder();
      showError(deviceError(state.kind, error));
      return;
    }
    // Bu arada panel kapatıldıysa ya da kamera yeniden istendiyse açılan akış hemen bırakılır.
    if (rec !== state || state.request !== request) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    state.stream = stream;
    if (state.kind === "video") {
      const facing = stream.getVideoTracks()[0]?.getSettings().facingMode;
      // Ön kamera ayna gibi gösterilir (kişi kendini alıştığı gibi görür); kayıt ve arka kamera çevrilmez.
      live.classList.toggle("recorder__live--mirror", facing !== "environment");
      live.srcObject = stream;
      void live.play().catch(() => undefined);
      try {
        const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((item) => item.kind === "videoinput");
        flipButton.dataset.available = cameras.length > 1 ? "1" : "";
      } catch {
        flipButton.dataset.available = "";
      }
      if (rec !== state || state.request !== request) return;
    }
    state.state = "ready";
    recordStatus.textContent =
      state.kind === "video"
        ? `Kamera hazır. En çok ${formatVideoDuration(AUDIO_MAX_SECONDS * 1000)} dakika kaydedebilirsiniz.`
        : `Mikrofon hazır. En çok ${formatVideoDuration(AUDIO_MAX_SECONDS * 1000)} dakika kaydedebilirsiniz.`;
    render(state);
    startButton.focus();
  }

  function openRecorder(kind: AnswerMediaKind): void {
    if (blocked()) return;
    setOptions(false);
    hideMessages();
    if (!recorderSupported()) {
      showError(
        "Bu tarayıcı kayıt yapamıyor. Kaydı cihazınızın kendi uygulamasıyla yapıp dosya olarak seçebilirsiniz.",
      );
      return;
    }
    const state: Recording = {
      kind,
      state: "starting",
      stream: null,
      recorder: null,
      chunks: [],
      mimeType: "",
      startedAt: 0,
      durationMs: 0,
      timer: null,
      blob: null,
      url: null,
      facing: "user",
      request: 0,
    };
    rec = state;
    refreshToggle();
    panelTitle.textContent = kind === "video" ? "Kamerayla kayıt" : "Mikrofonla kayıt";
    panel.hidden = false;
    void openStream(state);
  }

  function closeRecorder(): void {
    const state = rec;
    if (!state) return;
    rec = null;
    stopTimer(state);
    if (state.recorder && state.recorder.state !== "inactive") {
      state.recorder.ondataavailable = null;
      state.recorder.onstop = null;
      state.recorder.stop();
    }
    stopStream(state);
    clearReview(state);
    panel.hidden = true;
    panel.classList.remove("recorder--recording");
    recordStatus.textContent = "";
    refreshToggle();
  }

  function startRecording(): void {
    const state = rec;
    if (state?.state !== "ready" || !state.stream) return;
    const type = pickRecorderType(state.kind, (item) => MediaRecorder.isTypeSupported(item));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(state.stream, {
        ...(type ? { mimeType: type } : {}),
        audioBitsPerSecond: RECORD_AUDIO_BITRATE,
        ...(state.kind === "video" ? { videoBitsPerSecond: RECORD_VIDEO_BITRATE } : {}),
      });
    } catch (error) {
      console.error(error);
      closeRecorder();
      showError(
        "Bu tarayıcı kayıt yapamıyor. Kaydı cihazınızın kendi uygulamasıyla yapıp dosya olarak seçebilirsiniz.",
      );
      return;
    }
    state.recorder = recorder;
    state.chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) state.chunks.push(event.data);
    };
    recorder.onstop = () => finishRecording(state);
    recorder.onerror = () => {
      if (rec !== state) return;
      closeRecorder();
      showError("Kayıt yarıda kesildi. Yeniden deneyin.");
    };
    recorder.start(1000);
    state.mimeType = recorder.mimeType || type;
    state.startedAt = performance.now();
    state.state = "recording";
    recordStatus.textContent = `Kaydediliyor · ${elapsedText(0)}`;
    render(state);
    stopButton.focus();
    let shown = 0;
    state.timer = window.setInterval(() => {
      const elapsed = performance.now() - state.startedAt;
      const second = Math.floor(elapsed / 1000);
      if (second !== shown) {
        shown = second;
        recordStatus.textContent = `Kaydediliyor · ${elapsedText(elapsed)}`;
      }
      // 10 dakika dolunca kayıt kendiliğinden biter.
      if (elapsed >= AUDIO_MAX_SECONDS * 1000) stopRecording();
    }, 250);
  }

  function stopRecording(): void {
    const state = rec;
    if (state?.state !== "recording" || !state.recorder) return;
    stopTimer(state);
    state.durationMs = Math.min(AUDIO_MAX_SECONDS * 1000, performance.now() - state.startedAt);
    recordStatus.textContent = "Kayıt hazırlanıyor…";
    stopButton.disabled = true;
    state.recorder.stop();
  }

  function finishRecording(state: Recording): void {
    stopButton.disabled = false;
    if (rec !== state) return;
    // Kamera ve mikrofon kayıt biter bitmez kapanır (ışığı söner).
    stopStream(state);
    state.recorder = null;
    const type = state.mimeType.split(";")[0] || (state.kind === "video" ? "video/webm" : "audio/webm");
    const blob = new Blob(state.chunks, { type });
    state.chunks = [];
    if (blob.size === 0) {
      closeRecorder();
      showError("Kayıt boş kaldı. Yeniden deneyin.");
      return;
    }
    state.blob = blob;
    state.url = URL.createObjectURL(blob);
    (state.kind === "video" ? reviewVideo : reviewAudio).src = state.url;
    state.state = "review";
    recordStatus.textContent = `Kayıt hazır (${formatVideoDuration(state.durationMs)}). ${
      state.kind === "video" ? "İzleyin" : "Dinleyin"
    }; beğendiyseniz yükleyin.`;
    render(state);
    useButton.focus();
  }

  function useRecording(): void {
    const state = rec;
    if (state?.state !== "review" || !state.blob) return;
    const file = new File([state.blob], recordingFileName(state.kind, state.mimeType, new Date()), {
      type: state.blob.type,
    });
    const kind = state.kind;
    closeRecorder();
    if (current) {
      showNotice(oneFileMessages[current]);
      return;
    }
    void run(kind, file);
  }

  function recordAgain(): void {
    const state = rec;
    if (state?.state !== "review") return;
    clearReview(state);
    void openStream(state);
  }

  function flipCamera(): void {
    const state = rec;
    if (state?.kind !== "video" || state.state !== "ready") return;
    stopStream(state);
    state.facing = state.facing === "user" ? "environment" : "user";
    void openStream(state);
  }

  // ------------------------------------------------------------------------------------------------
  // Olaylar

  toggle.addEventListener("click", () => {
    if (job || rec) return;
    if (current) {
      setOptions(false);
      showNotice(oneFileMessages[current]);
      return;
    }
    notice.hidden = true;
    setOptions(options.hidden === true);
  });

  for (const button of options.querySelectorAll<HTMLButtonElement>("[data-media-pick]")) {
    button.addEventListener("click", () => {
      const kind = button.dataset.mediaPick;
      if (!isKind(kind) || blocked()) return;
      setOptions(false);
      inputs[kind].click();
    });
  }
  for (const button of options.querySelectorAll<HTMLButtonElement>("[data-media-record]")) {
    button.addEventListener("click", () => {
      const kind = button.dataset.mediaRecord;
      if (isKind(kind)) openRecorder(kind);
    });
  }
  inputs.video.addEventListener("change", () => startFile("video"));
  inputs.audio.addEventListener("change", () => startFile("audio"));

  startButton.addEventListener("click", startRecording);
  stopButton.addEventListener("click", stopRecording);
  useButton.addEventListener("click", useRecording);
  againButton.addEventListener("click", recordAgain);
  flipButton.addEventListener("click", flipCamera);
  closeButton.addEventListener("click", () => {
    closeRecorder();
    toggle.focus();
  });

  // Seçenekler, dışına tıklanınca ya da Esc ile kapanır.
  document.addEventListener("click", (event) => {
    if (options.hidden) return;
    const target = event.target as Node | null;
    if (target && (options.contains(target) || toggle.contains(target))) return;
    setOptions(false);
  });
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || options.hidden) return;
    setOptions(false);
    toggle.focus();
  });

  cancelButton.addEventListener("click", () => {
    if (!job) return;
    cancelButton.disabled = true;
    job.canceled = true;
    for (const request of job.requests) request.abort();
    void job.conversion?.cancel().catch(() => undefined);
  });

  /** Yüklenmemiş kayıt ya da süren yükleme varken sayfadan çıkılırsa emek kaybolur. */
  function unsaved(): string | null {
    if (job) return BUSY_MESSAGE;
    if (rec?.state === "recording") return RECORDING_MESSAGE;
    if (rec?.state === "review") return REVIEW_MESSAGE;
    return null;
  }

  // Yükleme ya da kayıt sürerken sayfadaki formlar gönderilmez (sayfa değişirse emek kaybolur). Yakalama aşamasında
  // durdurulur: panelin onay sorusu (admin.ts) da çıkmaz.
  document.addEventListener(
    "submit",
    (event) => {
      const message = unsaved();
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      showError(message);
      errorBox.scrollIntoView({ block: "center" });
    },
    true,
  );

  window.addEventListener("beforeunload", (event) => {
    if (unsaved()) event.preventDefault();
  });

  refreshToggle();
  void getSpace().then(showSpace);
}

initMediaField();
