// Soru ekranında cevap videosu (5. aşama). Seçilen video tarayıcıda en çok 720p H.264'e çevrilir (Mediabunny ile,
// tarayıcının kendi kodekleri: WebCodecs), bir karesinden kapak görseli çıkarılır ve video 8 MB'lık parçalar hâlinde
// yüklenir. Sunucu tarafı src/routes/admin/videos.tsx; kurallar src/lib/videos.ts ve src/shared/video.ts.
//
// Tarayıcı videoyu çeviremiyorsa (WebCodecs yok ya da kodek desteklenmiyor) ve video zaten H.264 görüntülü, AAC sesli
// bir videoysa küçültülmeden yeniden paketlenir. Her iki yolda da telefonların eklediği konum gibi üst bilgiler atılır
// ve oynatma bilgisi dosyanın başına yazılır (video baştan oynamaya başlar).
import {
  BlobSource,
  CanvasSink,
  Conversion,
  ConversionCanceledError,
  canEncodeAudio,
  canEncodeVideo,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  MATROSKA,
  MP4,
  MPEG_TS,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  WEBM,
} from "mediabunny";
import {
  formatBytes,
  formatVideoDuration,
  POSTER_MAX_BYTES,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_SECONDS,
  VIDEO_PART_BYTES,
  VIDEO_TARGET,
  VideoParts,
  videoTargetSize,
} from "../shared/video.ts";

const BASE = "/yonetim/videolar";
/** Aynı anda yüklenen parça sayısı. */
const PARALLEL_PARTS = 3;
/** Ağ hatasında bir parça bu kadar kez yeniden denenir (1, 2, 4 ve 8 saniye arayla). */
const PART_RETRIES = 4;
/** Çevrilen sesin örnekleme hızı: AAC kodlayıcıların hepsi destekler. */
const AUDIO_SAMPLE_RATE = 48_000;
/**
 * Okunan biçimler: telefon ve kameraların (MP4, MOV, MTS), ekran kaydedicilerin (MP4, WebM, MKV) videoları. Yalnız
 * bunların okuyucusu pakete girer; ses dosyası ve yayın listesi biçimleri dışarıda kalır.
 */
const INPUT_FORMATS = [MP4, QTFF, WEBM, MATROSKA, MPEG_TS];
/** Kapak görselinin JPEG kalitesi. */
const POSTER_QUALITY = 0.82;

const SESSION_MESSAGE = "Oturumunuz sona ermiş. Sayfayı yenileyip yeniden giriş yapın; sonra videoyu yeniden seçin.";
const NETWORK_MESSAGE = "Sunucuya ulaşılamadı. Bağlantınızı denetleyip videoyu yeniden seçin.";
const BUSY_MESSAGE = "Video yükleniyor. Yükleme bitince ya da Vazgeç'e basınca kaydedebilirsiniz.";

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
  video: VideoParts;
  durationMs: number;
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
  if (data) {
    if (typeof data.detail === "string" && data.detail) return data.detail;
    if (typeof data.message === "string" && data.message) return data.message;
  }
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

function initVideoUpload(): void {
  const field = document.querySelector<HTMLElement>("[data-video-field]");
  if (!field) return;
  const $ = <T extends Element>(selector: string): T => {
    const element = field.querySelector<T>(selector);
    if (!element) throw new Error(`video alanı eksik: ${selector}`);
    return element;
  };
  const input = $<HTMLInputElement>("[data-video-input]");
  const currentBox = $<HTMLElement>("[data-video-current]");
  const progressBox = $<HTMLElement>("[data-video-progress]");
  const step = $<HTMLElement>("[data-video-step]");
  const bar = $<HTMLProgressElement>("[data-video-bar]");
  const detail = $<HTMLElement>("[data-video-detail]");
  const cancelButton = $<HTMLButtonElement>("[data-video-cancel]");
  const errorBox = $<HTMLElement>("[data-video-error]");
  const doneBox = $<HTMLElement>("[data-video-done]");
  const spaceText = $<HTMLElement>("[data-video-space]");
  const questionId = field.dataset.question ?? "";
  const csrf = field.dataset.csrf ?? "";

  let job: Job | null = null;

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

  function showStep(text: string, percent: number | null, info = ""): void {
    if (step.textContent !== text) step.textContent = text;
    if (percent === null) bar.removeAttribute("value");
    else bar.value = Math.max(0, Math.min(100, percent));
    detail.textContent = info;
  }

  function setBusy(busy: boolean): void {
    input.disabled = busy;
    progressBox.hidden = !busy;
    cancelButton.disabled = false;
    if (busy) {
      errorBox.hidden = true;
      doneBox.hidden = true;
    }
  }

  function showSpace(space: Space | null): void {
    spaceText.textContent = space ? `Depo: ${space.summary} ` : "";
  }

  // ------------------------------------------------------------------------------------------------
  // Sunucu istekleri

  async function getSpace(): Promise<Space | null> {
    try {
      const response = await fetch(`${BASE}/alan`, {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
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
    id: number,
    n: number,
    bytes: Uint8Array,
    onProgress: (loaded: number) => void,
  ): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
      if (task.canceled) throw new Canceled();
      let result: Awaited<ReturnType<typeof put>> | null = null;
      try {
        result = await put(task, `${BASE}/${id}/parca/${n}`, bytes, "application/octet-stream", onProgress);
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
            : "Yükleme sırasında bağlantı koptu. Bağlantınızı denetleyip videoyu yeniden seçin.",
        );
      }
      onProgress(0);
      await sleep(1000 * 2 ** attempt);
    }
  }

  async function uploadParts(task: Job, id: number, video: VideoParts): Promise<{ n: number; etag: string }[]> {
    const sent = new Map<number, number>();
    const total = video.size;
    const parts = video.count;
    const report = (n: number, loaded: number) => {
      sent.set(n, loaded);
      let sum = 0;
      for (const value of sent.values()) sum += value;
      showStep("Video yükleniyor…", (sum / total) * 100, `${formatBytes(sum)} / ${formatBytes(total)}`);
    };
    const results: { n: number; etag: string }[] = [];
    let next = 1;
    const worker = async () => {
      while (next <= parts && !task.canceled) {
        const n = next;
        next += 1;
        const bytes = video.part(n);
        const etag = await uploadPart(task, id, n, bytes, (loaded) => report(n, loaded));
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
      const result = await put(task, `${BASE}/${id}/kapak`, poster, "image/jpeg", () => undefined);
      if (result.status >= 300) console.warn("Kapak yüklenemedi", result.status);
    } catch (error) {
      if (error instanceof Canceled) throw error;
      console.warn("Kapak yüklenemedi", error);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Çevirme

  async function canTranscode(
    video: InputVideoTrack,
    audio: InputAudioTrack | null,
    size: { width: number; height: number },
  ): Promise<boolean> {
    if (typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined") return false;
    try {
      if (!(await video.canDecode())) return false;
      if (!(await canEncodeVideo("avc", { ...size, bitrate: VIDEO_TARGET.videoBitrate }))) return false;
      if (!audio || audio.codec === "aac") return true;
      return (
        (await audio.canDecode()) &&
        (await canEncodeAudio("aac", {
          numberOfChannels: Math.min(2, audio.numberOfChannels),
          sampleRate: AUDIO_SAMPLE_RATE,
          bitrate: VIDEO_TARGET.audioBitrate,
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

  async function prepare(file: File, task: Job): Promise<Prepared> {
    const source = new Input({ source: new BlobSource(file), formats: INPUT_FORMATS });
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
      const transcode = await canTranscode(video, audio, size);
      if (!transcode) {
        const copyable = video.codec === "avc" && (!audio || audio.codec === "aac");
        if (!copyable) {
          throw new UserError(
            "Bu tarayıcı videoyu çeviremiyor. Videoyu bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.",
          );
        }
        if (file.size * (seconds / duration) > VIDEO_MAX_BYTES * 1.05) {
          throw new UserError(
            `Bu tarayıcı videoyu küçültemiyor ve video ${formatBytes(file.size)}; en çok ${formatBytes(VIDEO_MAX_BYTES)} olabilir. Videoyu bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.`,
          );
        }
      }
      if (task.canceled) throw new Canceled();

      const poster = await makePoster(video, size, seconds);
      if (task.canceled) throw new Canceled();

      const encoded = new VideoParts();
      const writable = new WritableStream<StreamTargetChunk>({
        write: (chunk) => encoded.write(chunk.data, chunk.position),
      });
      const output = new Output({
        // Oynatma bilgisi (moov) dosyanın başına yazılır: video, tamamı inmeden oynamaya başlar. Bunun için başta yer
        // ayrılır ("reserve"); video bellekte toplanmadan parçalara yazılır. ("in-memory" bütün videoyu sonuna kadar
        // bellekte tutar: 10 dakikalık videoda tarayıcının belleği ~170 MB daha çok dolar.)
        format: new Mp4OutputFormat({ fastStart: "reserve" }),
        target: new StreamTarget(writable, { chunked: true, chunkSize: VIDEO_PART_BYTES }),
      });
      // Kaynağın kare hızı (ilk 120 kare). 60 kare/sn'lik telefon videosu çevrilirken 30'a indirilir; daha düşük olan
      // olduğu gibi kalır.
      const frameRate = (await video.computePacketStats(120)).averagePacketRate;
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
              ...(transcode && Number.isFinite(frameRate) && frameRate > VIDEO_TARGET.frameRate + 1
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
        throw new UserError(
          "Bu tarayıcı videoyu çeviremiyor. Videoyu bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.",
        );
      }
      task.conversion = conversion;
      const label = transcode ? "Video küçültülüyor…" : "Video hazırlanıyor…";
      showStep(label, 0, "%0");
      conversion.onProgress = (progress) => {
        showStep(label, progress * 100, `%${Math.floor(progress * 100)}`);
      };
      await conversion.execute();
      task.conversion = null;
      if (encoded.size === 0) throw new Error("çıktı boş");
      if (encoded.size > VIDEO_MAX_BYTES) {
        throw new UserError(
          `Video hazırlandıktan sonra ${formatBytes(encoded.size)}; en çok ${formatBytes(VIDEO_MAX_BYTES)} olabilir. Daha kısa bir video seçin.`,
        );
      }
      return {
        video: encoded,
        durationMs: Math.max(1, Math.round(seconds * 1000)),
        width: transcode ? size.width : display.width,
        height: transcode ? size.height : display.height,
        poster,
      };
    } finally {
      source.dispose();
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Akış

  async function cleanup(task: Job): Promise<void> {
    task.canceled = true;
    for (const request of task.requests) request.abort();
    if (task.conversion) await task.conversion.cancel().catch(() => undefined);
    if (task.uploadId !== null) {
      const id = task.uploadId;
      task.uploadId = null;
      await post(`${BASE}/${id}/iptal`, {}).catch(() => undefined);
    }
  }

  async function run(file: File): Promise<void> {
    const task: Job = { canceled: false, conversion: null, uploadId: null, requests: new Set() };
    job = task;
    setBusy(true);
    showStep("Video okunuyor…", null);
    try {
      const space = await getSpace();
      showSpace(space);
      if (space && space.level === "full") {
        throw new UserError(
          "Depo dolu: yeni video yüklenemez. Cevap videoları sayfasından eski videoları silerek yer açın.",
        );
      }
      const prepared = await prepare(file, task);
      if (task.canceled) throw new Canceled();

      showStep("Video yükleniyor…", 0);
      const started = await post(`${BASE}/yeni`, {
        soru: questionId,
        boyut: String(prepared.video.size),
        sure: String(prepared.durationMs),
        genislik: String(prepared.width),
        yukseklik: String(prepared.height),
        ad: file.name.slice(0, 200),
      });
      const id = Number(started.id);
      const partBytes = Number(started.partBytes);
      const parts = Number(started.parts);
      if (!Number.isSafeInteger(id) || id <= 0 || partBytes !== VIDEO_PART_BYTES || parts !== prepared.video.count) {
        throw new Error("beklenmeyen yanıt");
      }
      task.uploadId = id;
      if (task.canceled) throw new Canceled();
      if (prepared.poster) await uploadPoster(task, id, prepared.poster);
      const uploaded = await uploadParts(task, id, prepared.video);

      showStep("Video kaydediliyor…", null);
      cancelButton.disabled = true;
      const done = await post(`${BASE}/${id}/tamamla`, { parcalar: JSON.stringify(uploaded) });
      task.uploadId = null;
      if (typeof done.html === "string") {
        const template = document.createElement("template");
        template.innerHTML = done.html;
        currentBox.replaceChildren(template.content);
      }
      showSpace(asSpace(done.usage));
      showDone(typeof done.message === "string" ? done.message : "Video kaydedildi.");
    } catch (error) {
      const canceled = error instanceof Canceled || error instanceof ConversionCanceledError || task.canceled;
      await cleanup(task);
      if (error instanceof UserError) showError(error.message);
      else if (canceled) showDone("Video yüklenmedi: vazgeçtiniz.");
      else {
        console.error(error);
        showError("Video hazırlanamadı. Başka bir video seçin ya da sayfayı yenileyip yeniden deneyin.");
      }
    } finally {
      if (job === task) job = null;
      input.value = "";
      setBusy(false);
    }
  }

  function start(): void {
    const file = input.files?.[0];
    if (!file || job) return;
    if (
      currentBox.querySelector("video") &&
      !window.confirm("Yeni video, şimdiki videonun yerine geçecek. Devam edilsin mi?")
    ) {
      input.value = "";
      return;
    }
    void run(file);
  }

  input.addEventListener("change", start);

  cancelButton.addEventListener("click", () => {
    if (!job) return;
    cancelButton.disabled = true;
    job.canceled = true;
    for (const request of job.requests) request.abort();
    void job.conversion?.cancel().catch(() => undefined);
  });

  // Yükleme sürerken sayfadaki formlar gönderilmez (sayfa değişirse yükleme yarıda kalır). Yakalama aşamasında
  // durdurulur: panelin onay sorusu (admin.ts) da çıkmaz.
  document.addEventListener(
    "submit",
    (event) => {
      if (!job) return;
      event.preventDefault();
      event.stopPropagation();
      showError(BUSY_MESSAGE);
      errorBox.scrollIntoView({ block: "center" });
    },
    true,
  );

  window.addEventListener("beforeunload", (event) => {
    if (job) event.preventDefault();
  });

  void getSpace().then(showSpace);
  // Yavaş bağlantıda video, bu betik yüklenmeden seçilmiş olabilir: seçim kaybolmaz, şimdi yüklenir.
  start();
}

initVideoUpload();
