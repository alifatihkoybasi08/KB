// Tarayıcıda kayıt: hoca "Ses ya da video ekle → Mikrofonla kaydet / Kamerayla kaydet" ile kaydeder, kaydı önizler,
// yeniden kaydeder ya da yükler. Testlerde Chromium'un sahte kamerası (iki tane) ve mikrofonu kullanılır.
//
// Bu Chromium AAC üretemez: kayıt sitenin biçimine çevrilemeyeceği için kayıt hiç başlamaz (ilk test). Kaydın akışı,
// kaydediciye AAC'yi destekliyormuş gibi davrandırılarak (kayıt tarayıcının kendi biçiminde yapılır) ya da kaydı hazır
// bir dosya olan bir kaydediciyle (sitenin biçiminde kaydeden Safari ya da Chrome gibi) sınanır.
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { AUDIO_M4A, addButton, chooseOption, mediaField, openNewQuestion, VIDEO_1080P } from "./media-support.ts";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream=device-count=2", "--use-fake-ui-for-media-stream"] },
  permissions: ["camera", "microphone"],
});

const MIC_READY = "Mikrofon hazır. En çok 10:00 dakika kaydedebilirsiniz.";
const CAMERA_READY = "Kamera hazır. En çok 10:00 dakika kaydedebilirsiniz.";
const RECORDED = /^Kayıt hazır \(0:0[1-9]\)\. Dinleyin; beğendiyseniz yükleyin\.$/;

interface Tracked {
  openedStreams: MediaStream[];
  mediaRequests: MediaStreamConstraints[];
}

/** Sayfanın kamera ve mikrofon isteklerini ve açtığı akışları tutar (kapandıkları denetlenir). */
async function trackStreams(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as unknown as Tracked;
    scope.openedStreams = [];
    scope.mediaRequests = [];
    const devices = navigator.mediaDevices;
    if (!devices) return;
    const original = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      scope.mediaRequests.push(constraints ?? {});
      const stream = await original(constraints);
      scope.openedStreams.push(stream);
      return stream;
    };
  });
}

/** Açılan bütün akışlar kapandı: kamera ve mikrofon ışığı sönük. */
function streamsClosed(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const { openedStreams } = window as unknown as Tracked;
    return (
      openedStreams.length > 0 &&
      openedStreams.every((stream) => stream.getTracks().every((track) => track.readyState === "ended"))
    );
  });
}

/** Tarayıcının kaydı sitenin biçiminde (AAC) yapıp yapamayacağı ya da AAC'ye çevirip çeviremeyeceği. */
function canRecordAac(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    if (MediaRecorder.isTypeSupported("audio/mp4;codecs=mp4a.40.2")) return true;
    if (typeof AudioEncoder === "undefined") return false;
    const config = { codec: "mp4a.40.2", sampleRate: 48_000, numberOfChannels: 1, bitrate: 96_000 };
    return (await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported === true;
  });
}

/**
 * Kaydedici AAC'yi destekliyormuş gibi görünür (kayıt başlar), kaydı tarayıcının kendi biçiminde (Opus) yapar: kaydın
 * akışı tarayıcının gerçek kaydedicisiyle sınanır.
 */
async function claimAac(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Original = window.MediaRecorder;
    class Recorder extends Original {
      static isTypeSupported(type: string): boolean {
        return type.includes("mp4a") || Original.isTypeSupported(type);
      }
      constructor(stream: MediaStream, options: MediaRecorderOptions = {}) {
        super(stream, options.mimeType?.includes("mp4a") ? { ...options, mimeType: "" } : options);
      }
    }
    Object.defineProperty(window, "MediaRecorder", { value: Recorder, configurable: true, writable: true });
  });
}

/** Kaydı hazır bir dosya olan kaydedici: sitenin biçiminde (AAC; videoda H.264 ve AAC) kaydeden tarayıcı gibi. */
async function recordFiles(page: Page): Promise<void> {
  const audio = (await readFile(AUDIO_M4A)).toString("base64");
  const video = (await readFile(VIDEO_1080P)).toString("base64");
  await page.addInitScript(
    (files) => {
      const types = ["audio/mp4;codecs=mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2"];
      class FileRecorder {
        static isTypeSupported(type: string): boolean {
          return types.includes(type);
        }
        state: "inactive" | "recording" = "inactive";
        mimeType: string;
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(_stream: MediaStream, options: MediaRecorderOptions = {}) {
          this.mimeType = options.mimeType ?? "";
        }
        start(): void {
          this.state = "recording";
        }
        stop(): void {
          if (this.state === "inactive") return;
          this.state = "inactive";
          const base64 = this.mimeType.startsWith("audio/") ? files.audio : files.video;
          const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
          const data = new Blob([bytes], { type: this.mimeType.split(";")[0] });
          setTimeout(() => {
            this.ondataavailable?.({ data });
            this.onstop?.();
          }, 20);
        }
      }
      Object.defineProperty(window, "MediaRecorder", { value: FileRecorder, configurable: true, writable: true });
    },
    { audio, video },
  );
}

/** Kayıt panelindeki düğmeler ve yazılar. */
function recorder(page: Page) {
  const panel = mediaField(page).locator("[data-recorder]");
  return {
    panel,
    title: panel.locator("[data-recorder-title]"),
    status: panel.locator("[data-recorder-status]"),
    live: panel.locator("[data-recorder-live]"),
    reviewVideo: panel.locator("[data-recorder-video]"),
    reviewAudio: panel.locator("[data-recorder-audio]"),
    button: (name: string) => panel.getByRole("button", { name, exact: true }),
  };
}

test("kaydı siteye yüklenemeyecek tarayıcıda kayıt hiç başlamaz; kayıt yapamayan tarayıcı dosya seçmeye yönlendirir", async ({
  page,
  browser,
}, testInfo) => {
  const project = testInfo.project.name;
  const question = `Hocam, cümlenin öğeleri nasıl bulunur? (${project} kayıt yok)`;
  await trackStreams(page);
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);
  const error = field.locator("[data-media-error]");
  const { panel } = recorder(page);
  // Linux'taki Chromium AAC üretemez; Windows ve Mac'teki Chrome, Edge üretir, Safari AAC kaydeder.
  test.skip(await canRecordAac(page), "Bu tarayıcı kaydı sitenin biçiminde yapabiliyor.");

  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(error).toHaveText(
    "Bu tarayıcıda yapılan kayıt siteye yüklenemiyor. Kaydı cihazınızın ses kaydedicisiyle yapıp dosya olarak seçin ya da bilgisayarda Chrome veya Edge ile yapın.",
  );
  await expect(panel).toBeHidden();
  await expect(addButton(page)).toBeEnabled();
  await chooseOption(page, "Video", "Kamerayla kaydet");
  await expect(error).toHaveText(
    "Bu tarayıcıda yapılan kayıt siteye yüklenemiyor. Videoyu cihazınızın kamerasıyla çekip dosya olarak seçin ya da kaydı bilgisayarda Chrome veya Edge ile yapın.",
  );
  await expect(panel).toBeHidden();
  // Kamera ve mikrofon hiç açılmadı, izin de istenmedi.
  expect(await page.evaluate(() => (window as unknown as Tracked).mediaRequests.length)).toBe(0);

  // Kayıt yapamayan tarayıcı (kaydedicisi yok).
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).MediaRecorder;
  });
  await page.reload();
  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(error).toHaveText(
    "Bu tarayıcı kayıt yapamıyor. Kaydı cihazınızın kendi uygulamasıyla yapıp dosya olarak seçebilirsiniz.",
  );
  await expect(panel).toBeHidden();
  expect(errors).toEqual([]);
});

test("mikrofonla kayıt: başlar, süresi işler, biter, dinlenir, yeniden kaydedilir; kayıt sürerken form gönderilmez", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const question = `Hocam, sıfat fiiller nasıl ayırt edilir? (${project} mikrofon)`;
  await trackStreams(page);
  await claimAac(page);
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);
  const error = field.locator("[data-media-error]");
  const { panel, title, status, live, reviewAudio, button } = recorder(page);

  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(panel).toBeVisible();
  await expect(title).toHaveText("Mikrofonla kayıt");
  await expect(status).toHaveText(MIC_READY);
  await expect(button("Kaydı başlat")).toBeFocused();
  await expect(live).toBeHidden();
  await expect(button("Kamerayı çevir")).toBeHidden();
  await expect(button("Yükle")).toBeHidden();
  // Kayıt paneli açıkken başka dosya eklenmez.
  await expect(addButton(page)).toBeDisabled();
  await expectNoHorizontalOverflow(page);

  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:00 / 10:00");
  await expect(panel).toHaveClass(/recorder--recording/);
  await expect(button("Kaydı bitir")).toBeFocused();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });

  // Kayıt sürerken sayfadaki formlar gönderilmez (sayfa değişirse kayıt kaybolur).
  await page.getByRole("button", { name: "Taslak olarak kaydet" }).click();
  await expect(error).toHaveText(
    "Kayıt sürüyor. Kaydı bitirip yükleyin ya da Vazgeç'e basın; sonra kaydedebilirsiniz.",
  );
  await expect(panel).toBeVisible();

  await button("Kaydı bitir").click();
  await expect(status).toHaveText(RECORDED);
  await expect(panel).not.toHaveClass(/recorder--recording/);
  await expect(reviewAudio).toBeVisible();
  await expect(reviewAudio).toHaveAttribute("src", /^blob:/);
  await expect(button("Yükle")).toBeFocused();
  await expect(button("Yeniden kaydet")).toBeVisible();
  await expect(button("Kaydı bitir")).toBeHidden();
  // Mikrofon, kayıt biter bitmez kapanır.
  expect(await streamsClosed(page)).toBe(true);
  // Kayıt dinlenebilir.
  const played = await reviewAudio.evaluate(async (element) => {
    const player = element as HTMLAudioElement;
    player.muted = true;
    await player.play();
    await new Promise((resolve) => setTimeout(resolve, 300));
    player.pause();
    return player.currentTime;
  });
  expect(played).toBeGreaterThan(0);
  await expectNoHorizontalOverflow(page);

  // Yüklenmemiş kayıt varken de form gönderilmez.
  await page.getByRole("button", { name: "Taslak olarak kaydet" }).click();
  await expect(error).toHaveText(
    "Kaydınız henüz yüklenmedi. Önce Yükle'ye ya da Vazgeç'e basın; sonra kaydedebilirsiniz.",
  );

  // Yeniden kaydet: önizleme atılır, mikrofon yeniden açılır.
  await button("Yeniden kaydet").click();
  await expect(status).toHaveText(MIC_READY);
  await expect(reviewAudio).toBeHidden();
  await expect(reviewAudio).not.toHaveAttribute("src", /.+/);
  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await button("Kaydı bitir").click();
  await expect(button("Yükle")).toBeVisible();

  // Vazgeç: kayıt atılır, mikrofon kapalı, ekle düğmesi yeniden etkin; form artık gönderilir.
  await button("Vazgeç").click();
  await expect(panel).toBeHidden();
  await expect(addButton(page)).toBeEnabled();
  await expect(addButton(page)).toBeFocused();
  expect(await streamsClosed(page)).toBe(true);
  await page.getByRole("button", { name: "Taslak olarak kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("Değişiklikler kaydedildi.");

  // Yüklenen kayıt (tarayıcının biçiminde: Opus) sitenin biçimine çevrilir; çeviremeyen tarayıcı nedenini söyler.
  const aac = await page.evaluate(async () => {
    if (typeof AudioEncoder === "undefined") return false;
    const config = { codec: "mp4a.40.2", sampleRate: 48_000, numberOfChannels: 1, bitrate: 96_000 };
    return (await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported === true;
  });
  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await button("Kaydı bitir").click();
  await button("Yükle").click();
  await expect(panel).toBeHidden();
  if (aac) {
    await expect(field.locator("[data-media-done]")).toHaveText("Ses kaydı yüklendi.", { timeout: 60_000 });
  } else {
    await expect(error).toHaveText(
      "Bu tarayıcı ses kaydını çeviremiyor. Kaydı bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.",
    );
    await expect(field.locator("audio.audio-preview__file")).toHaveCount(0);
  }
  await expect(field.locator("[data-media-progress]")).toBeHidden();
  expect(errors).toEqual([]);
});

test("kayıt 10 dakika dolunca kendiliğinden biter", async ({ page, browser }, testInfo) => {
  const project = testInfo.project.name;
  const question = `Hocam, zarf fiiller hangi ekleri alır? (${project} uzun kayıt)`;
  await page.clock.install();
  await claimAac(page);
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const { status, reviewAudio, button } = recorder(page);

  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(status).toHaveText(MIC_READY);
  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:00 / 10:00");
  // Kaydedici gerçek zamanla kaydeder: saat ileri alınmadan önce kayıtta bir saniyelik ses olsun.
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await page.clock.fastForward("09:58");
  await expect(status).toHaveText("Kaydediliyor · 9:59 / 10:00");
  await page.clock.fastForward("00:02");
  await expect(status).toHaveText("Kayıt hazır (10:00). Dinleyin; beğendiyseniz yükleyin.");
  await expect(reviewAudio).toHaveAttribute("src", /^blob:/);
  expect(errors).toEqual([]);
});

test("kamerayla kayıt: görüntü ayna gibi, iki kamerada çevirme düğmesi, kayıt önizlenir; izin verilmezse uyarı", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const question = `Hocam, isim tamlaması türleri nelerdir? (${project} kamera)`;
  await trackStreams(page);
  await claimAac(page);
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);
  const error = field.locator("[data-media-error]");
  const { panel, title, status, live, reviewVideo, button } = recorder(page);

  await chooseOption(page, "Video", "Kamerayla kaydet");
  await expect(title).toHaveText("Kamerayla kayıt");
  await expect(status).toHaveText(CAMERA_READY);
  await expect(live).toBeVisible();
  // Ön kamera ayna gibi gösterilir (kayıt çevrilmez).
  await expect(live).toHaveClass(/recorder__live--mirror/);
  await expect.poll(() => live.evaluate((element) => (element as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
  await expectNoHorizontalOverflow(page);

  // İki kamera var: çevirme düğmesi arka kamerayı ister; ilk kamera kapanır.
  await button("Kamerayı çevir").click();
  await expect(status).toHaveText(CAMERA_READY);
  const facing = await page.evaluate(() =>
    (window as unknown as Tracked).mediaRequests.map(
      (request) => ((request.video as MediaTrackConstraints).facingMode as ConstrainDOMStringParameters).ideal,
    ),
  );
  expect(facing).toEqual(["user", "environment"]);
  const firstClosed = await page.evaluate(() =>
    (window as unknown as Tracked).openedStreams[0]?.getTracks().every((track) => track.readyState === "ended"),
  );
  expect(firstClosed).toBe(true);

  await button("Kaydı başlat").click();
  await expect(button("Kamerayı çevir")).toBeHidden();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await button("Kaydı bitir").click();
  await expect(status).toHaveText(/^Kayıt hazır \(0:0[1-9]\)\. İzleyin; beğendiyseniz yükleyin\.$/);
  await expect(live).toBeHidden();
  await expect(reviewVideo).toBeVisible();
  await expect(reviewVideo).toHaveAttribute("src", /^blob:/);
  await expect
    .poll(() => reviewVideo.evaluate((element) => (element as HTMLVideoElement).readyState))
    .toBeGreaterThan(0);
  expect(await streamsClosed(page)).toBe(true);
  await expectNoHorizontalOverflow(page);
  await button("Vazgeç").click();
  await expect(panel).toBeHidden();

  // İzin verilmezse kayıt paneli kapanır, ne yapılacağı yazılır.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("İzin verilmedi", "NotAllowedError"));
  });
  await chooseOption(page, "Video", "Kamerayla kaydet");
  await expect(error).toHaveText(
    "Kameraya ve mikrofona izin verilmedi. Adres çubuğundaki izin simgesinden izin verip yeniden deneyin.",
  );
  await expect(panel).toBeHidden();
  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(error).toHaveText(
    "Mikrofona izin verilmedi. Adres çubuğundaki izin simgesinden izin verip yeniden deneyin.",
  );
  await expect(panel).toBeHidden();
  await expect(addButton(page)).toBeEnabled();
  expect(errors).toEqual([]);
});

test("kayıt önizlenip yüklenir: ses kaydı ve video sitenin biçiminde cevaba eklenir", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, yapım ekleri nasıl ayırt edilir? (${project} kayıt yükleme)`;
  await recordFiles(page);
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);
  const { panel, status, reviewAudio, reviewVideo, button } = recorder(page);

  await chooseOption(page, "Ses kaydı", "Mikrofonla kaydet");
  await expect(status).toHaveText(MIC_READY);
  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await button("Kaydı bitir").click();
  await expect(status).toHaveText(RECORDED);
  const length = await reviewAudio.evaluate(async (element) => {
    const player = element as HTMLAudioElement;
    if (player.readyState < 1) await new Promise((resolve) => player.addEventListener("loadedmetadata", resolve));
    return player.duration;
  });
  expect(length).toBeGreaterThan(1.9);
  await button("Yükle").click();
  await expect(panel).toBeHidden();
  await expect(field.locator("[data-media-done]")).toHaveText("Ses kaydı yüklendi.", { timeout: 60_000 });
  await expect(field.locator("audio.audio-preview__file")).toHaveAttribute("src", /^\/ses\/\d+\?e=\d+&s=/);
  await expect(field.locator(".video-preview")).toContainText("Ses kaydı · 0:02 ·");
  await expect(addButton(page)).toHaveAttribute("aria-disabled", "true");

  // Kaydın adı işlem kaydında görünür.
  const questionUrl = page.url();
  await page.goto("/yonetim/kayitlar");
  await expect(page.locator("main")).toContainText(/ses-kaydi-\d{8}-\d{4}\.m4a/);
  await page.goto(questionUrl);

  // Ses kaydı silinir; yerine kamerayla video kaydedilir.
  page.on("dialog", (dialog) => void dialog.accept());
  await mediaField(page).getByRole("button", { name: "Ses kaydını sil" }).click();
  await expect(page.locator(".flash")).toHaveText("Ses kaydı silindi.");
  await chooseOption(page, "Video", "Kamerayla kaydet");
  await expect(status).toHaveText(CAMERA_READY);
  await button("Kaydı başlat").click();
  await expect(status).toHaveText("Kaydediliyor · 0:01 / 10:00", { timeout: 5_000 });
  await button("Kaydı bitir").click();
  await expect(reviewVideo).toHaveAttribute("src", /^blob:/);
  await button("Yükle").click();
  await expect(mediaField(page).locator("[data-media-done]")).toHaveText("Video yüklendi.", { timeout: 60_000 });
  const preview = mediaField(page).locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "1280");
  await expect(preview).toHaveAttribute("height", "720");
  expect(errors).toEqual([]);
});
