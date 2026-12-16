// Soru-Cevap'ta ses kaydıyla cevap: hoca soru ekranında "Ses ya da video ekle → Ses kaydı → Dosya seç" ile ses dosyası
// seçer. Küçük AAC kayıt (telefonun ses kaydedicisi gibi) olduğu gibi kalır; üst bilgileri atılır, oynatma bilgisi başa
// yazılır. Sitede tarayıcının oynatıcısıyla çalar; soru kartında "Sesli Cevaplandı" yazar. Bir soruya bir dosya.
import { expect, type Page, test } from "@playwright/test";
import {
  AUDIO_LONG,
  AUDIO_M4A,
  addButton,
  cardLines,
  chooseFile,
  DATE,
  inspectMedia,
  mediaField,
  openNewQuestion,
  textLines,
  VIDEO_1080P,
} from "./media-support.ts";
import { expectNoHorizontalOverflow, PHOTO, signInAdmin, watchErrors } from "./support.ts";

/** 1 saniyelik, 8 kHz, 16 bit tek kanallı WAV (sessiz): AAC'ye çevrilmesi gereken bir ses dosyası. */
function wav(): Buffer {
  const rate = 8000;
  const data = rate * 2;
  const file = Buffer.alloc(44 + data);
  file.write("RIFF", 0, "latin1");
  file.writeUInt32LE(36 + data, 4);
  file.write("WAVEfmt ", 8, "latin1");
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36, "latin1");
  file.writeUInt32LE(data, 40);
  return file;
}

/** Tarayıcı AAC ses üretebiliyor mu (Linux'taki Chromium üretemez; Windows ve Mac'teki Chrome, Edge üretir). */
function canMakeAac(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    if (typeof AudioEncoder === "undefined") return false;
    const config = { codec: "mp4a.40.2", sampleRate: 48_000, numberOfChannels: 1, bitrate: 96_000 };
    return (await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported === true;
  });
}

test("hoca cevaba ses kaydı yükler; kayıt olduğu gibi kalır, sitede çalar, kartta Sesli Cevaplandı yazar", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const question = `Hocam, ek fiil hangi durumlarda düşer? (${project} ses)`;
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project, { photo: true });
  const field = mediaField(page);
  const toggle = addButton(page);
  const notice = field.locator("[data-media-notice]");

  // Dosya penceresi tek dosya alır; yine de birden çok dosya gelirse (sürükleyip bırakma gibi) hiçbiri yüklenmez.
  await field.locator("#cevap-sesi").evaluate((element) => {
    const input = element as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File(["a"], "bir.m4a", { type: "audio/mp4" }));
    transfer.items.add(new File(["b"], "iki.m4a", { type: "audio/mp4" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(notice).toHaveText("Bir soruya yalnız bir dosya eklenebilir. Tek bir dosya seçin.");
  await expect(field.locator("[data-media-progress]")).toBeHidden();

  await chooseFile(page, "Ses kaydı", AUDIO_M4A);
  await expect(notice).toBeHidden();
  await expect(field.locator("[data-media-done]")).toHaveText("Ses kaydı yüklendi.", { timeout: 60_000 });
  await expect(field.locator("[data-media-error]")).toBeHidden();
  await expect(field.locator("[data-media-progress]")).toBeHidden();
  const preview = field.locator("audio.audio-preview__file");
  await expect(preview).toHaveAttribute("src", /^\/ses\/\d+\?e=\d+&s=/);
  await expect(preview).toHaveAttribute("preload", "metadata");
  await expect(field.locator(".video-preview")).toContainText("Ses kaydı · 0:02 ·");
  await expect(field.getByRole("button", { name: "Ses kaydını sil" })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Kayıt olduğu gibi kaldı (64 kbit/sn AAC): 2 saniye; başlık ve konum atıldı, oynatma bilgisi başta.
  const stored = await inspectMedia(preview);
  expect(stored).toMatchObject({
    status: 200,
    type: "audio/mp4",
    hasTitle: false,
    hasLocation: false,
    moovFirst: true,
  });
  expect(stored.duration).toBeGreaterThan(1.9);
  expect(stored.duration).toBeLessThan(2.2);

  // Bir soruya bir dosya: ses kaydı varken video da eklenmez.
  await expect(toggle).toHaveAttribute("aria-disabled", "true");
  // Pasif düğme tarayıcıda basılabilir; Playwright aria-disabled düğmeyi kapalı saydığı için tıklama zorlanır.
  await toggle.click({ force: true });
  const oneFile = "Bu sorunun zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.";
  await expect(notice).toHaveText(oneFile);
  await expect(field.locator("#cevap-dosyasi-secenekler")).toBeHidden();
  await page.locator("h1").click();
  await field.locator("#cevap-videosu").setInputFiles(VIDEO_1080P);
  await expect(notice).toHaveText(oneFile);
  await expect(field.locator("[data-media-progress]")).toBeHidden();
  await expect(field.locator("[data-media-current] video")).toHaveCount(0);

  // Cevap yalnız ses kaydıyla da yayınlanabilir. Öğrencinin fotoğrafı yayına açılır: kartta "Fotoğraflı" yazar.
  await page.getByLabel("Yayında göster").check();
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("Cevap kaydedildi ve soru sitede yayınlandı.");
  const questionUrl = page.url();

  // Sitede: ilk satırda takma ad (öğrenci göstermeyi seçti), gün ve "Fotoğraflı"; ikinci satırda cevaplayan, gün ve
  // "Sesli Cevaplandı"; soru sayfasında oynatıcı.
  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  const visitorErrors = watchErrors(publicPage);
  await publicPage.goto("/");
  await expect(cardLines(publicPage, question, project)).toHaveText([
    new RegExp(`^Deneme · ${DATE} · Fotoğraflı$`),
    new RegExp(`^Kadir Başar · ${DATE} · Sesli Cevaplandı$`),
  ]);
  await publicPage.goto("/sorular");
  await expect(cardLines(publicPage, question, project)).toHaveText([
    new RegExp(`^Deneme · ${DATE} · Fotoğraflı$`),
    new RegExp(`^Kadir Başar · ${DATE} · Sesli Cevaplandı$`),
  ]);
  await expectNoHorizontalOverflow(publicPage);
  await publicPage
    .locator('main a[href^="/sorular/"]', { hasText: "ek fiil" })
    .filter({ hasText: project })
    .first()
    .click();
  const audio = publicPage.locator("audio.qa-audio__file");
  await expect(audio).toBeVisible();
  await expect(audio).toHaveAttribute("src", /^\/ses\/\d+$/);
  await expect(audio).toHaveAttribute("preload", "metadata");
  await expect(publicPage.locator(".qa-audio .qa-video__label")).toHaveText("Sesli anlatım");
  // Oynatıcı cevabın genişliğinde.
  const box = await audio.boundingBox();
  const bubble = await publicPage.locator(".qa-bubble--answer").boundingBox();
  const label = await publicPage.locator(".qa-audio .qa-video__label").boundingBox();
  expect(box && bubble && label && box.x >= bubble.x && box.x + box.width <= bubble.x + bubble.width).toBe(true);
  expect(Math.abs((box?.width ?? 0) - (label?.width ?? 0))).toBeLessThan(1);
  await expectNoHorizontalOverflow(publicPage);
  const played = await audio.evaluate(async (element) => {
    const player = element as HTMLAudioElement;
    player.muted = true;
    await player.play();
    await new Promise((resolve) => setTimeout(resolve, 400));
    player.pause();
    return player.currentTime;
  });
  expect(played).toBeGreaterThan(0);
  expect(visitorErrors).toEqual([]);

  // Cevap dosyaları sayfası ses kaydını gösterir.
  await page.goto("/yonetim/videolar");
  const row = page.locator("tbody tr", { hasText: "ek fiil" }).filter({ hasText: project });
  await expect(row.locator('td[data-label="Tür"]')).toHaveText("Ses kaydı");
  expect(await textLines(row.locator('td[data-label="Tür"]'))).toBe(1);
  await expect(row).toContainText("0:02");
  await expect(row).toContainText("Yayında");
  await expectNoHorizontalOverflow(page);

  // Ses kaydı cevabın tek içeriğiyken silinmez (cevap boş kalırdı). Metin eklenince silinir; kartta "Cevaplandı" kalır.
  await page.goto(questionUrl);
  const confirms: string[] = [];
  page.on("dialog", (dialog) => {
    confirms.push(dialog.message());
    void dialog.accept();
  });
  await mediaField(page).getByRole("button", { name: "Ses kaydını sil" }).click();
  await expect(page.locator(".flash")).toHaveText(
    "Bu ses kaydı cevabın tek içeriği; silinirse cevap boş kalır. Önce cevaba metin ya da çözüm fotoğrafı ekleyip kaydedin.",
  );
  expect(confirms[0]).toContain("Ses kaydı kalıcı olarak silinsin mi?");
  await page.getByLabel("Cevap metni").fill("Ek fiil, ünlüyle biten isimlerden sonra y kaynaştırmasıyla gelir.");
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("Cevap kaydedildi ve soru sitede yayınlandı.");
  await mediaField(page).getByRole("button", { name: "Ses kaydını sil" }).click();
  await expect(page.locator(".flash")).toHaveText("Ses kaydı silindi.");
  await expect(mediaField(page).locator("[data-media-current] audio")).toHaveCount(0);
  await expect(addButton(page)).not.toHaveAttribute("aria-disabled", /.*/);

  await publicPage.goto("/sorular");
  await expect(cardLines(publicPage, question, project).nth(1)).toHaveText(
    new RegExp(`^Kadir Başar · ${DATE} · Cevaplandı$`),
  );
  expect(visitorErrors).toEqual([]);
  await visitor.close();
  expect(errors).toEqual([]);
});

test("ses dosyası olmayan dosya ve 10 dakikadan uzun kayıt yüklenmez; çevrilmesi gereken dosya çeviren tarayıcıda yüklenir", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const question = `Hocam, ses olayları nasıl ayırt edilir? (${project} hatalı ses)`;
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openNewQuestion(page, browser, question, project);
  const field = mediaField(page);
  const input = field.locator("#cevap-sesi");
  const error = field.locator("[data-media-error]");

  await input.setInputFiles({ ...PHOTO, name: "kayit.m4a", mimeType: "audio/mp4" });
  await expect(error).toHaveText("Bu dosya okunamadı. M4A, MP3, WAV ya da OGG biçiminde bir ses dosyası seçin.");
  await expect(addButton(page)).toBeEnabled();

  await input.setInputFiles(AUDIO_LONG);
  await expect(error).toHaveText("Ses kaydı en çok 10 dakika olabilir; seçilen kayıt 10:02 dakika.");
  await expect(field.locator("[data-media-current] audio")).toHaveCount(0);
  await expect(field.locator("[data-media-progress]")).toBeHidden();

  // WAV, sitenin biçimine (AAC) çevrilerek yüklenir; bunu yapamayan tarayıcı nedenini söyler.
  await input.setInputFiles({ name: "kayit.wav", mimeType: "audio/wav", buffer: wav() });
  if (await canMakeAac(page)) {
    await expect(field.locator("[data-media-done]")).toHaveText("Ses kaydı yüklendi.", { timeout: 60_000 });
    await expect(field.locator(".video-preview")).toContainText("Ses kaydı · 0:01 ·");
  } else {
    await expect(error).toHaveText(
      "Bu tarayıcı ses kaydını çeviremiyor. Kaydı bilgisayarda Chrome ya da Edge ile yüklemeyi deneyin.",
    );
    await expect(field.locator("[data-media-current] audio")).toHaveCount(0);
  }
  await expect(field.locator("[data-media-progress]")).toBeHidden();

  await page.goto("/yonetim/videolar");
  const rows = page.locator("tbody tr", { hasText: "ses olayları" }).filter({ hasText: project });
  await expect(rows).toHaveCount((await canMakeAac(page)) ? 1 : 0);
  expect(errors).toEqual([]);
});
