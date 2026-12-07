// Yönetim paneli: giriş, iki adımlı doğrulama kurulumu, kılavuz ve bir sorunun cevaplanıp yayınlanması.
import { expect, test } from "@playwright/test";
import { base32Decode, currentStep, totpCode } from "../../src/lib/totp.ts";
import { askQuestion, watchErrors } from "./support.ts";

test("öğretmen giriş yapar, doğrulamayı kurar ve gelen soruyu cevaplayıp yayınlar", async ({
  page,
  browser,
}, testInfo) => {
  // Her proje ayrı bir yönetici hesabıyla girer (iki adımlı doğrulama hesap başına bir kez kurulur).
  const email = testInfo.project.name === "mobil" ? "yonetici@demo.test" : "hoca@demo.test";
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
  await page.getByLabel("Uygulamadaki 6 haneli kod").fill(await totpCode(key ?? new Uint8Array(), currentStep()));
  await page.getByRole("button", { name: "Kurulumu tamamla" }).click();
  await expect(page.locator("ul.recovery li")).toHaveCount(10);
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
  await visitor.close();
  expect(errors).toEqual([]);
});
