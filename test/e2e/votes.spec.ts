// Soru oyları: kartta ve soru sayfasında beğenme, beğenmemeye geçme, geri alma; betik kapalıyken form gönderimi.
// Masaüstü ve mobil projeleri aynı veritabanını paylaşır: sayılar başlangıca göre karşılaştırılır.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, watchErrors } from "./support.ts";

async function count(button: Locator): Promise<number> {
  const text = (await button.locator("[data-vote-count]").textContent())?.trim() ?? "";
  return text === "" ? 0 : Number(text.replace(/\./g, ""));
}

function summary(likes: number, dislikes: number): string {
  const total = likes + dislikes;
  return total === 0 ? "" : `Beğenme oranı %${Math.round((likes / total) * 100)} · ${total} oy`;
}

async function expectState(votes: Locator, mine: 1 | -1 | 0, likes: number, dislikes: number): Promise<void> {
  const like = votes.getByRole("button", { name: /^Beğendim/ });
  const dislike = votes.getByRole("button", { name: /^Beğenmedim/ });
  await expect(like).toHaveAttribute("aria-pressed", String(mine === 1));
  await expect(dislike).toHaveAttribute("aria-pressed", String(mine === -1));
  await expect(like).toHaveAccessibleName(likes > 0 ? `Beğendim (${likes} oy)` : "Beğendim");
  await expect(dislike).toHaveAccessibleName(dislikes > 0 ? `Beğenmedim (${dislikes} oy)` : "Beğenmedim");
  await expect(like.locator("[data-vote-count]")).toHaveText(likes > 0 ? String(likes) : "");
  await expect(dislike.locator("[data-vote-count]")).toHaveText(dislikes > 0 ? String(dislikes) : "");
}

async function firstCard(page: Page) {
  const card = page.locator(".qa-card").first();
  return { card, votes: card.locator("form[data-votes]") };
}

test("soru oylanır: kartta beğenilir, soru sayfasında beğenmemeye geçilir, yenilense de korunur, geri alınır", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto("/sorular");
  const { card, votes } = await firstCard(page);
  const likes = await count(votes.getByRole("button", { name: /^Beğendim/ }));
  const dislikes = await count(votes.getByRole("button", { name: /^Beğenmedim/ }));
  await expectState(votes, 0, likes, dislikes);

  await votes.getByRole("button", { name: /^Beğendim/ }).click();
  await expectState(votes, 1, likes + 1, dislikes);

  await card.locator(".qa-card__question a").click();
  await expect(page).toHaveURL(/\/sorular\/\d+-[a-z0-9-]+$/);
  const question = page.locator("#oylar");
  await expect(question.getByText("Bu soru-cevap işine yaradı mı?")).toBeVisible();
  await expectState(question, 1, likes + 1, dislikes);
  await expect(question.locator("[data-vote-summary]")).toHaveText(summary(likes + 1, dislikes));
  await expectNoHorizontalOverflow(page);

  await question.getByRole("button", { name: /^Beğenmedim/ }).click();
  await expectState(question, -1, likes, dislikes + 1);
  await expect(question.locator("[data-vote-summary]")).toHaveText(summary(likes, dislikes + 1));

  await page.reload();
  await expectState(page.locator("#oylar"), -1, likes, dislikes + 1);

  // Geri dönülen listede de son oy görünür.
  await page.goBack();
  await expect(page).toHaveURL(/\/sorular$/);
  await expectState((await firstCard(page)).votes, -1, likes, dislikes + 1);

  // Basılı düğmeye yeniden basmak oyu geri alır.
  const list = (await firstCard(page)).votes;
  await list.getByRole("button", { name: /^Beğenmedim/ }).click();
  await expectState(list, 0, likes, dislikes);
  const id = (await list.getAttribute("data-votes")) ?? "";
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("kb-oylarim") ?? "{}"));
  expect(saved[id]).toMatchObject({ v: 0, l: likes, d: dislikes });
  expect(errors).toEqual([]);
});

test.describe("betik kapalıyken", () => {
  test.use({ javaScriptEnabled: false });

  test("oy formu gönderilir ve soru sayfasının oy bölümüne dönülür", async ({ page }) => {
    await page.goto("/sorular");
    const { card, votes } = await firstCard(page);
    const href = (await card.locator(".qa-card__question a").getAttribute("href")) ?? "";
    const likes = await count(votes.getByRole("button", { name: /^Beğendim/ }));
    await votes.getByRole("button", { name: /^Beğendim/ }).click();
    await expect(page).toHaveURL(new RegExp(`${href}#oylar$`));
    const like = page.locator("#oylar").getByRole("button", { name: /^Beğendim/ });
    await expect(like).toHaveAccessibleName(`Beğendim (${likes + 1} oy)`);
  });
});
