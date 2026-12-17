// Soru-Cevap'ta video ile cevap: hoca soru ekranında "Ses ya da video ekle" ile video seçer; video tarayıcıda 720p'ye
// çevrilir, kapağı çıkarılır, parça parça yüklenir ve cevaba bağlanır. Sitede tarayıcının oynatıcısıyla oynar. Video
// olmayan ve 10 dakikadan uzun dosyalar yüklenmez; videoyu çeviremeyen tarayıcı uygun videoyu küçültmeden yükler. Bir
// soruya bir dosya: dosya varken ekle düğmesi pasiftir.
import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  addButton,
  cardLines,
  chooseFile,
  DATE,
  expectOptionLayout,
  inspectMedia,
  mediaField,
  openNewQuestion,
  textLines,
  VIDEO_1080P,
  VIDEO_LONG,
  VIDEO_SMALL,
} from "./media-support.ts";
import { expectNoHorizontalOverflow, PHOTO, signInAdmin, watchErrors } from "./support.ts";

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

  const field = mediaField(page);
  const toggle = addButton(page);
  await expect(field.getByText("Cevap dosyası (video ya da ses kaydı)")).toBeVisible();
  // Depodaki boş alan sayfa açılınca yazılır.
  await expect(field.locator("[data-media-space]")).toContainText("Depo: 10 GB'ın");
  await expect(toggle).not.toHaveAttribute("aria-disabled", /.*/);
  await expectNoHorizontalOverflow(page);

  // Seçenekler: her grubun iki düğmesi yan yana (dar ekranda başlığın altında). Esc ile ve dışına basınca kapanır.
  await toggle.click();
  await expect(field.locator("#cevap-dosyasi-secenekler")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectOptionLayout(page);
  await page.keyboard.press("Escape");
  await expect(field.locator("#cevap-dosyasi-secenekler")).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.locator("h1").click();
  await expect(field.locator("#cevap-dosyasi-secenekler")).toBeHidden();

  await chooseFile(page, "Video", VIDEO_1080P);
  await expect(field.locator("[data-media-done]")).toHaveText("Video yüklendi.", { timeout: 60_000 });
  await expect(field.locator("[data-media-error]")).toBeHidden();
  await expect(field.locator("[data-media-progress]")).toBeHidden();
  const preview = field.locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "1280");
  await expect(preview).toHaveAttribute("height", "720");
  await expect(preview).toHaveAttribute("poster", /^\/video\/\d+\/kapak\?e=\d+&s=/);
  await expect(preview).toHaveAttribute("preload", "none");
  await expect(field.locator(".video-preview")).toContainText("0:02");
  await expect(field.getByRole("button", { name: "Videoyu sil" })).toBeVisible();

  // Bir soruya bir dosya: düğme pasif; basılınca neden eklenemediği yazılır, seçenekler açılmaz. (Pasif düğme
  // tarayıcıda basılabilir; Playwright aria-disabled düğmeyi kapalı saydığı için tıklama zorlanır.)
  await expect(toggle).toHaveAttribute("aria-disabled", "true");
  await toggle.click({ force: true });
  await expect(field.locator("[data-media-notice]")).toHaveText(
    "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
  );
  await expect(field.locator("#cevap-dosyasi-secenekler")).toBeHidden();

  // Kapak bir JPEG görsel; video 1280×720, 2 saniye, üst bilgileri atılmış ve oynatma bilgisi başta.
  const posterType = await preview.evaluate(async (element) => {
    const response = await fetch((element as HTMLVideoElement).poster);
    return `${response.status} ${response.headers.get("Content-Type")}`;
  });
  expect(posterType).toBe("200 image/jpeg");
  const converted = await inspectMedia(preview);
  expect(converted).toMatchObject({ width: 1280, height: 720, hasTitle: false, hasLocation: false, moovFirst: true });
  expect(converted.duration).toBeGreaterThan(1.9);
  expect(converted.duration).toBeLessThan(2.2);

  // Cevap yalnız videoyla da yayınlanabilir.
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("Cevap kaydedildi ve soru sitede yayınlandı.");
  await expect(page.locator("video.video-preview__file")).toBeVisible();

  // Sitede herkes izler: kapak görünür, video oynatılana kadar indirilmez. Kartta "Videolu Cevaplandı" yazar.
  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  const visitorErrors = watchErrors(publicPage);
  await publicPage.goto("/sorular");
  await expect(cardLines(publicPage, question, project)).toHaveText([
    new RegExp(`^Deneme · ${DATE}$`),
    new RegExp(`^Kadir Başar · ${DATE} · Videolu Cevaplandı$`),
  ]);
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

  // Cevap dosyaları sayfası depoyu ve videoyu gösterir.
  await page.goto("/yonetim/videolar");
  await expect(page.locator("h1")).toHaveText("Cevap dosyaları");
  await expect(page.locator(".storage__summary")).toContainText("10 GB'ın");
  // Dökümdeki her değer tek satır (telefonda başlığın altında; yan yana dururken değere yer kalmıyordu).
  await expect(page.locator("[data-visitor-photos]")).toContainText("ayrılan alan: 2 GB");
  for (const value of await page.locator(".storage dd").all()) expect(await textLines(value)).toBe(1);
  const row = page.locator("tbody tr", { hasText: "fiilimsiler" }).filter({ hasText: project });
  await expect(row.locator('td[data-label="Tür"]')).toHaveText("Video");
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
  const questionId = await openNewQuestion(page, browser, question, project);
  const csrf = await page.locator('input[name="_csrf"]').first().inputValue();
  const field = mediaField(page);
  const input = field.locator("#cevap-videosu");
  const error = field.locator("[data-media-error]");

  await input.setInputFiles({ ...PHOTO, name: "video.mp4", mimeType: "video/mp4" });
  await expect(error).toHaveText("Bu dosya okunamadı. MP4, MOV ya da WebM biçiminde bir video seçin.");
  await expect(addButton(page)).toBeEnabled();

  await input.setInputFiles(VIDEO_LONG);
  await expect(error).toHaveText("Video en çok 10 dakika olabilir; seçilen video 10:02 dakika.");
  await expect(field.locator("[data-media-current] video")).toHaveCount(0);
  await expect(field.locator("[data-media-progress]")).toBeHidden();
  await expect(addButton(page)).not.toHaveAttribute("aria-disabled", /.*/);

  await page.goto("/yonetim/videolar");
  const row = page.locator("tbody tr", { hasText: "ünlü düşmesi" }).filter({ hasText: project });
  await expect(row).toHaveCount(0);

  // Yarıda kalan yükleme (sekme kapanmış ya da bağlantı kopmuş gibi): panelin betiği gibi başlatılır, parçası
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

test("zaten küçük olan video çevrilmez: olduğu gibi yüklenir, üst bilgileri yine atılır", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, ek fiil hangi durumlarda yazılmaz? (${project} küçük video)`;
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);

  await chooseFile(page, "Video", VIDEO_SMALL);
  await expect(field.locator("[data-media-done]")).toHaveText("Video yüklendi.", { timeout: 60_000 });
  const preview = field.locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "640");
  await expect(preview).toHaveAttribute("height", "360");
  await expect(preview).toHaveAttribute("poster", /^\/video\/\d+\/kapak\?e=\d+&s=/);
  const kept = await inspectMedia(preview);
  expect(kept).toMatchObject({ width: 640, height: 360, hasTitle: false, hasLocation: false, moovFirst: true });
  // Yeniden kodlanmadı: görüntü kaynaktaki akışın kendisi. Boyutu kaynağınkine oynatma bilgisi için başta ayrılan yer
  // kadar eklenir (çevrilseydi hedef bit hızıyla birkaç kat büyürdü).
  expect(kept.x264).toBe(true);
  expect(kept.size).toBeLessThan(statSync(VIDEO_SMALL).size * 1.5);
  expect(kept.duration).toBeCloseTo(2, 0);
  expect(errors).toEqual([]);
});

test("çeviremeyen tarayıcı uygun videoyu küçültmeden yükler; video silinince yenisi eklenebilir", async ({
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
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);

  await chooseFile(page, "Video", VIDEO_1080P);
  await expect(field.locator("[data-media-done]")).toHaveText("Video yüklendi.", { timeout: 60_000 });
  const preview = field.locator("video.video-preview__file");
  await expect(preview).toHaveAttribute("width", "1920");
  await expect(preview).toHaveAttribute("height", "1080");
  // Kapak çıkarılamadı: video ilk karesi için yalnız başını indirir.
  await expect(preview).not.toHaveAttribute("poster", /.+/);
  await expect(preview).toHaveAttribute("preload", "metadata");
  const copied = await inspectMedia(preview);
  expect(copied).toMatchObject({ width: 1920, height: 1080, hasTitle: false, hasLocation: false, moovFirst: true });

  // Silme: onay sorusundan sonra video kalkar; düğme yeniden etkin olur.
  let confirmText = "";
  page.once("dialog", (dialog) => {
    confirmText = dialog.message();
    void dialog.accept();
  });
  await field.getByRole("button", { name: "Videoyu sil" }).click();
  await expect(page.locator(".flash")).toHaveText("Video silindi.");
  expect(confirmText).toContain("Video kalıcı olarak silinsin mi?");
  await expect(mediaField(page).locator("[data-media-current] video")).toHaveCount(0);
  await expect(addButton(page)).not.toHaveAttribute("aria-disabled", /.*/);
  await addButton(page).click();
  await expect(mediaField(page).locator("#cevap-dosyasi-secenekler")).toBeVisible();
  await expect(mediaField(page).locator("[data-media-notice]")).toBeHidden();
  expect(errors).toEqual([]);
});
