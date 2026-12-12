// Soru-Cevap'ta video ile cevap (5. aşama): hoca soru ekranında video seçer; video tarayıcıda 720p'ye çevrilir,
// kapağı çıkarılır, parça parça yüklenir ve cevaba bağlanır. Sitede tarayıcının oynatıcısıyla oynar. Video olmayan
// ve 10 dakikadan uzun dosyalar yüklenmez; videoyu çeviremeyen tarayıcı uygun videoyu küçültmeden yükler.
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { askQuestion, expectNoHorizontalOverflow, PHOTO, signInAdmin, watchErrors } from "./support.ts";

const FIXTURES = path.resolve("test/fixtures/videos");
/** 2 saniyelik 1920×1080 H.264 + AAC video; başlık ve konum üst bilgisi var (çevrilince atılmalı). */
const VIDEO_1080P = path.join(FIXTURES, "cevap-1080p.mp4");
/** 10 dakika 2 saniyelik küçük video. */
const VIDEO_LONG = path.join(FIXTURES, "uzun.mp4");

interface PlayedFile {
  width: number;
  height: number;
  duration: number;
  hasTitle: boolean;
  moovFirst: boolean;
}

/** Videoyu yükletir, boyutlarını okur ve dosyanın kendisini indirip üst bilgilere bakar. */
function inspectVideo(page: Page, selector: string): Promise<PlayedFile> {
  return page.locator(selector).evaluate(async (element) => {
    const video = element as HTMLVideoElement;
    video.preload = "auto";
    video.load();
    await new Promise((resolve, reject) => {
      video.addEventListener("loadedmetadata", resolve, { once: true });
      video.addEventListener("error", () => reject(new Error(`video açılamadı: ${video.error?.message ?? ""}`)), {
        once: true,
      });
    });
    const bytes = new Uint8Array(await (await fetch(video.currentSrc)).arrayBuffer());
    const text = new TextDecoder("latin1").decode(bytes);
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      hasTitle: text.includes("Deneme videosu"),
      moovFirst: text.indexOf("moov") >= 0 && text.indexOf("moov") < text.indexOf("mdat"),
    };
  });
}

/** Öğrenci soruyu gönderir, hoca panelde sorunun ekranını açar. */
async function openNewQuestion(page: Page, browser: import("@playwright/test").Browser, text: string, project: string) {
  const student = await browser.newContext({ locale: "tr-TR" });
  await askQuestion(await student.newPage(), text);
  await student.close();
  // Arama: bekleyen soru çoksa yeni soru ilk sayfada olmayabilir.
  await page.goto(`/yonetim/sorular?durum=hepsi&ara=${encodeURIComponent(text.slice(7, 40))}`);
  await page
    .locator("main a", { hasText: text.slice(7, 40) })
    .filter({ hasText: project })
    .click();
  await expect(page).toHaveURL(/\/yonetim\/sorular\/\d+$/);
}

test("hoca cevaba video yükler; video 720p'ye çevrilir, kapağı çıkar ve sitede oynar", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, fiilimsiler cümlede hangi görevlerde kullanılır? (${project} video)`;
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);

  const field = page.locator("[data-video-field]");
  const input = field.locator("#cevap-videosu");
  await expect(field.getByLabel("Cevap videosu")).toBeVisible();
  // Depodaki boş alan sayfa açılınca yazılır.
  await expect(field.locator("[data-video-space]")).toContainText("Depo: 10 GB'ın");
  await expectNoHorizontalOverflow(page);

  await input.setInputFiles(VIDEO_1080P);
  await expect(field.locator("[data-video-done]")).toHaveText("Video kaydedildi.", { timeout: 60_000 });
  await expect(field.locator("[data-video-error]")).toBeHidden();
  await expect(field.locator("[data-video-progress]")).toBeHidden();
  await expect(input).toBeEnabled();
  const preview = field.locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "1280");
  await expect(preview).toHaveAttribute("height", "720");
  await expect(preview).toHaveAttribute("poster", /^\/video\/\d+\/kapak\?e=\d+&s=/);
  await expect(preview).toHaveAttribute("preload", "none");
  await expect(field.locator(".video-preview")).toContainText("0:02");
  await expect(field.getByRole("button", { name: "Videoyu sil" })).toBeVisible();

  // Kapak bir JPEG görsel; video 1280×720, 2 saniye, üst bilgileri atılmış ve oynatma bilgisi başta.
  const posterType = await preview.evaluate(async (element) => {
    const response = await fetch((element as HTMLVideoElement).poster);
    return `${response.status} ${response.headers.get("Content-Type")}`;
  });
  expect(posterType).toBe("200 image/jpeg");
  const converted = await inspectVideo(page, "video.video-preview__file");
  expect(converted).toMatchObject({ width: 1280, height: 720, hasTitle: false, moovFirst: true });
  expect(converted.duration).toBeGreaterThan(1.9);
  expect(converted.duration).toBeLessThan(2.2);

  // Cevap yalnız videoyla da yayınlanabilir.
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("Cevap kaydedildi ve soru sitede yayınlandı.");
  await expect(page.locator("video.video-preview__file")).toBeVisible();

  // Sitede herkes izler: kapak görünür, video oynatılana kadar indirilmez.
  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  const visitorErrors = watchErrors(publicPage);
  await publicPage.goto("/sorular");
  await publicPage
    .locator('main a[href^="/sorular/"]', { hasText: "fiilimsiler" })
    .filter({ hasText: project })
    .first()
    .click();
  const video = publicPage.locator("video.qa-video__file");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("preload", "none");
  await expect(video).toHaveAttribute("src", /^\/video\/\d+$/);
  await expect(publicPage.locator(".qa-video__label").first()).toHaveText("Videolu anlatım");
  const box = await video.boundingBox();
  const bubble = await publicPage.locator(".qa-bubble--answer").boundingBox();
  expect(box && bubble && box.width > 0 && box.x >= bubble.x && box.x + box.width <= bubble.x + bubble.width).toBe(
    true,
  );
  await expectNoHorizontalOverflow(publicPage);
  const played = await video.evaluate(async (element) => {
    const player = element as HTMLVideoElement;
    player.muted = true;
    await player.play();
    await new Promise((resolve) => setTimeout(resolve, 400));
    player.pause();
    return { time: player.currentTime, width: player.videoWidth };
  });
  expect(played.width).toBe(1280);
  expect(played.time).toBeGreaterThan(0);
  expect(visitorErrors).toEqual([]);
  await visitor.close();

  // Cevap videoları sayfası depoyu ve videoyu gösterir.
  await page.goto("/yonetim/videolar");
  await expect(page.locator("h1")).toHaveText("Cevap videoları");
  await expect(page.locator(".storage__summary")).toContainText("10 GB'ın");
  const row = page.locator("tbody tr", { hasText: "fiilimsiler" }).filter({ hasText: project });
  await expect(row).toContainText("0:02");
  await expect(row).toContainText("Yayında");
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("video olmayan dosya ve 10 dakikadan uzun video yüklenmez; yarıda kalan yükleme listede etiketle görünür", async ({
  page,
  browser,
}, testInfo) => {
  const project = testInfo.project.name;
  const question = `Hocam, ünlü düşmesi hangi durumlarda olur? (${project} hatalı video)`;
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const questionId = Number(/\/yonetim\/sorular\/(\d+)$/.exec(page.url())?.[1]);
  const csrf = await page.locator('input[name="_csrf"]').first().inputValue();
  const field = page.locator("[data-video-field]");
  const input = field.locator("#cevap-videosu");
  const error = field.locator("[data-video-error]");

  await input.setInputFiles({ ...PHOTO, name: "video.mp4", mimeType: "video/mp4" });
  await expect(error).toHaveText("Bu dosya okunamadı. MP4, MOV ya da WebM biçiminde bir video seçin.");
  await expect(input).toBeEnabled();

  await input.setInputFiles(VIDEO_LONG);
  await expect(error).toHaveText("Video en çok 10 dakika olabilir; seçilen video 10:02 dakika.");
  await expect(field.locator("video")).toHaveCount(0);
  await expect(field.locator("[data-video-progress]")).toBeHidden();

  await page.goto("/yonetim/videolar");
  const row = page.locator("tbody tr", { hasText: "ünlü düşmesi" }).filter({ hasText: project });
  await expect(row).toHaveCount(0);

  // Yarıda kalan yükleme (sekme kapanmış ya da bağlantı kopmuş gibi): panelin video betiği gibi başlatılır, parçası
  // gönderilmez. Listede "Yükleniyor" etiketiyle görünür; etiket sorunun yanında durur ya da (dar ekranda) alt satıra
  // girintisiz geçer. Vazgeçilince satır kalkar.
  const post = (url: string, fields: Record<string, string>) =>
    page.evaluate(
      async ({ url, body }) => {
        const response = await fetch(url, {
          method: "POST",
          body: new URLSearchParams(body),
          headers: { Accept: "application/json" },
        });
        return { status: response.status, data: (await response.json()) as { id?: number } };
      },
      { url, body: { _csrf: csrf, ...fields } },
    );
  const started = await post("/yonetim/videolar/yeni", {
    soru: String(questionId),
    boyut: "1000000",
    sure: "2000",
    genislik: "1280",
    yukseklik: "720",
    ad: "cevap.mp4",
  });
  expect(started.status).toBe(200);
  await page.reload();
  await expect(row.locator(".badge", { hasText: "Yükleniyor" })).toBeVisible();
  const boxes = await row.locator(".video-list__question").evaluate((element) => {
    const rect = (node: Element | null) => node?.getBoundingClientRect() ?? new DOMRect();
    const box = rect(element);
    const link = rect(element.querySelector("a"));
    const label = rect(element.querySelector(".badge"));
    return { boxLeft: box.left, linkRight: link.right, linkBottom: link.bottom, left: label.left, top: label.top };
  });
  if (boxes.top >= boxes.linkBottom - 1) expect(Math.abs(boxes.left - boxes.boxLeft)).toBeLessThan(1);
  else expect(boxes.left).toBeGreaterThan(boxes.linkRight);
  if (project === "mobil") expect(boxes.top).toBeGreaterThanOrEqual(boxes.linkBottom - 1);
  await expectNoHorizontalOverflow(page);

  expect((await post(`/yonetim/videolar/${started.data.id}/iptal`, {})).status).toBe(200);
  await page.reload();
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("çeviremeyen tarayıcı uygun videoyu küçültmeden yükler; betik geç gelse de seçim kaybolmaz; video silinir", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, anlatım bozukluğu türleri nelerdir? (${project} çevirmesiz video)`;
  // WebCodecs'i olmayan tarayıcı (eski Safari, Firefox gibi)
  await page.addInitScript(() => {
    const scope = window as unknown as Record<string, unknown>;
    for (const name of ["VideoDecoder", "VideoEncoder", "AudioDecoder", "AudioEncoder"]) delete scope[name];
  });
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  // Yavaş bağlantı: video, sayfanın video betiği gelmeden seçilir; seçim kaybolmamalı.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/js\/video-[A-Z0-9]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await openNewQuestion(page, browser, question, project);
  const field = page.locator("[data-video-field]");

  await field.locator("#cevap-videosu").setInputFiles(VIDEO_1080P);
  await expect(field.locator("[data-video-space]")).toHaveText("");
  release();
  await expect(field.locator("[data-video-done]")).toHaveText("Video kaydedildi.", { timeout: 60_000 });
  const preview = field.locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "1920");
  await expect(preview).toHaveAttribute("height", "1080");
  // Kapak çıkarılamadı: video ilk karesi için yalnız başını indirir.
  await expect(preview).not.toHaveAttribute("poster", /.+/);
  await expect(preview).toHaveAttribute("preload", "metadata");
  const copied = await inspectVideo(page, "video.video-preview__file");
  expect(copied).toMatchObject({ width: 1920, height: 1080, hasTitle: false, moovFirst: true });

  // Silme: onay sorusundan sonra video kalkar.
  let confirmText = "";
  page.once("dialog", (dialog) => {
    confirmText = dialog.message();
    void dialog.accept();
  });
  await field.getByRole("button", { name: "Videoyu sil" }).click();
  await expect(page.locator(".flash")).toHaveText("Video silindi.");
  expect(confirmText).toContain("Video kalıcı olarak silinsin mi?");
  await expect(page.locator("[data-video-field] video")).toHaveCount(0);
  expect(errors).toEqual([]);
});
