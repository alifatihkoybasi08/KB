// Yönetim paneli: giriş, iki adımlı doğrulama kurulumu, kılavuz, bir sorunun cevaplanıp yayınlanması ve
// sitenin renk temasının değiştirilmesi.
import { expect, test } from "@playwright/test";
import { base32Decode, currentStep, totpCode } from "../../src/lib/totp.ts";
import { adminEmail, askQuestion, rememberTotp, watchErrors } from "./support.ts";

test("öğretmen giriş yapar, doğrulamayı kurar ve gelen soruyu cevaplayıp yayınlar", async ({
  page,
  browser,
}, testInfo) => {
  // Her proje ayrı bir yönetici hesabıyla girer (iki adımlı doğrulama hesap başına bir kez kurulur).
  const email = adminEmail(testInfo);
  const question = `Hocam, "göz" sözcüğü bu cümlede hangi anlamda kullanılmış? (${testInfo.project.name} paneli)`;

  // Öğrenci soruyu ayrı bir tarayıcı oturumundan gönderir.
  const student = await browser.newContext({ locale: "tr-TR" });
  await askQuestion(await student.newPage(), question);
  await student.close();

  const errors = watchErrors(page);
  await page.goto("/yonetim");
  await expect(page).toHaveURL(/\/yonetim\/giris$/);
  await page.getByLabel("Hesap").selectOption(email);
  await page.getByRole("button", { name: "Devam et" }).click();

  // İlk giriş: doğrulama uygulaması kurulur (test, uygulamanın yerine kodu kendisi üretir).
  await expect(page).toHaveURL(/\/yonetim\/dogrulama/);
  const secret = (await page.locator("code.secret").textContent())?.replace(/\s+/g, "") ?? "";
  const key = base32Decode(secret);
  expect(key).not.toBeNull();
  const step = currentStep();
  await page.getByLabel("Uygulamadaki 6 haneli kod").fill(await totpCode(key ?? new Uint8Array(), step));
  await page.getByRole("button", { name: "Kurulumu tamamla" }).click();
  await expect(page.locator("ul.recovery li")).toHaveCount(10);
  // Sonraki testler (ör. canlı sohbet) aynı hesapla yeniden girer.
  await rememberTotp(testInfo, email, { secret, step });
  await page.getByRole("link", { name: "Kaydettim, devam et" }).click();
  await expect(page).toHaveURL(/\/yonetim$/);

  await page.goto("/yonetim/kilavuz");
  await expect(page.locator("h1")).toHaveText("Kullanım kılavuzu");

  // Gelen soru listede; açılıp cevaplanır ve yayınlanır.
  await page.goto("/yonetim/sorular");
  await page.locator("main a", { hasText: "sözcüğü bu cümlede" }).filter({ hasText: testInfo.project.name }).click();
  await expect(page).toHaveURL(/\/yonetim\/sorular\/\d+$/);
  await page.locator('textarea[name="answer_md"]').fill("Burada **mecaz anlamda**: dikkat ve ilgi anlamında.");
  await page.getByRole("button", { name: "Cevapla ve sitede yayınla" }).click();
  await expect(page.locator(".flash")).toContainText("Cevap kaydedildi ve soru sitede yayınlandı.");

  // Sitede herkes görür.
  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  await publicPage.goto("/sorular");
  await publicPage.locator('main a[href^="/sorular/"]', { hasText: testInfo.project.name }).first().click();
  await expect(publicPage.locator("main")).toContainText("mecaz anlamda");

  // Görünüm: tema önizlenir, seçilip kaydedilir ve site yeni renklerle açılır.
  await page.goto("/yonetim/ayarlar");
  const appearance = page.locator("#form-gorunum");
  await expect(appearance.locator('input[name="theme"]')).toHaveCount(8);
  await expect(appearance.locator('input[value="lacivert"]')).toBeChecked();
  const [preview] = await Promise.all([
    page.context().waitForEvent("page"),
    appearance.getByRole("link", { name: "Önizle: Gül teması" }).click(),
  ]);
  await expect(preview).toHaveURL(/\/\?tema=gul$/);
  await expect(preview.locator(".theme-preview-bar")).toContainText("“Gül” teması");
  await preview.close();
  await appearance.locator('label[for="tema-gul"]').click();
  await expect(appearance.locator('input[value="gul"]')).toBeChecked();
  await appearance.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await publicPage.goto("/");
  await expect(publicPage.locator("html")).toHaveAttribute("data-theme", "gul");
  await expect(publicPage.locator(".theme-preview-bar")).toHaveCount(0);

  // Logo: imza varsayılandır. Kutu kaldırılınca site adı yazıyla görünür, yeniden işaretlenince imza döner.
  const signatureBox = page.locator("#form-gorunum").getByLabel("Logo olarak imzamı göster", { exact: false });
  await expect(signatureBox).toBeChecked();
  await expect(publicPage.locator(".site-header .logo__signature")).toBeVisible();
  await signatureBox.uncheck();
  await page.locator("#form-gorunum").getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await publicPage.goto("/");
  await expect(publicPage.locator(".site-header .logo__name")).toHaveText("Kadir Başar");
  await expect(publicPage.locator(".site-header .logo__signature")).toHaveCount(0);
  await signatureBox.check();
  await page.locator("#form-gorunum").getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await publicPage.goto("/");
  await expect(publicPage.locator(".site-header .logo__signature")).toBeVisible();

  // Sonraki testler ilk renklerle çalışsın diye varsayılan temaya dönülür.
  await page.locator('#form-gorunum label[for="tema-lacivert"]').click();
  await page.locator("#form-gorunum").getByRole("button", { name: "Kaydet" }).click();
  await expect(page.locator(".flash")).toContainText("“Görünüm” kaydedildi.");
  await publicPage.goto("/");
  await expect(publicPage.locator("html")).toHaveAttribute("data-theme", "lacivert");
  await visitor.close();
  expect(errors).toEqual([]);
});
