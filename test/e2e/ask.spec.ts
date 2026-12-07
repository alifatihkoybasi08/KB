// Öğrencinin soru sorma ve takip akışı (üyeliksiz, fotoğraflı).
import { expect, test } from "@playwright/test";
import { askQuestion, expectNoHorizontalOverflow, watchErrors } from "./support.ts";

test("öğrenci fotoğraflı soru gönderir, takip sayfasında ve Sorularım'da görür", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  const text = `Hocam, paragrafta yardımcı düşünceyi nasıl bulurum? (${testInfo.project.name} denemesi)`;
  const url = await askQuestion(page, text, { photo: true });
  await expectNoHorizontalOverflow(page);

  // Takip bağlantısı: kod adres çubuğundan silinir, soru ve durumu görünür.
  await page.getByRole("link", { name: "Takip sayfasını aç" }).click();
  await expect(page.locator("main")).toContainText("Cevap bekliyor");
  await expect(page.locator("main")).toContainText(text);
  await expect(page).toHaveURL(/\/soru-takip$/);
  expect(page.url()).not.toContain(url.split("#")[1] ?? "-");

  // Bu cihazda sorulan sorular listesi.
  await page.goto("/sorularim");
  await expect(page.locator("main")).toContainText("Cevap bekliyor");
  expect(errors).toEqual([]);
});

test("eksik bilgiyle gönderilen form, yazılanları kaybetmeden hatayı gösterir", async ({ page }) => {
  await page.goto("/soru-sor");
  await page.getByLabel("Sorun").fill("Kısa");
  // Tarayıcı doğrulaması: zorunlu onay kutusu işaretlenmeden form gönderilmez.
  await page.getByRole("button", { name: "Soruyu gönder" }).click();
  await expect(page).toHaveURL(/\/soru-sor$/);
  await expect(page.getByLabel("Sorun")).toHaveValue("Kısa");
});

test("öğrenci takip sayfasından sorusunu kalıcı olarak siler", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  const text = `Hocam, bu soruyu silmek için soruyorum; lütfen dikkate almayın. (${testInfo.project.name})`;
  await askQuestion(page, text);
  await page.getByRole("link", { name: "Takip sayfasını aç" }).click();
  await expect(page.locator("main")).toContainText(text);

  await page.getByText("Sorumu silmek istiyorum").click();
  await page.getByLabel("Evet, sorumun kalıcı olarak silinmesini istiyorum.").check();
  await page.getByRole("button", { name: "Sorumu sil" }).click();
  await expect(page).toHaveTitle(/Sorun silindi/);
  expect(errors).toEqual([]);
});
