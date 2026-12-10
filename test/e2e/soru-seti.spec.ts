// Soru setleri, gerçek tarayıcıda (masaüstü ve mobil): hoca seti ve sorularını panelde hazırlar; Canlı sohbet
// ekranında seti seçip "Sırayla ver"e basar. Düğmeyle ilerleyen sette sıradaki soru "Sıradaki soru" ile gelir, son
// soru kapanınca set biter. Süreli sette izleyici kalan süreyi görür; soru süre dolunca kendiliğinden kapanır, sonuç
// gösterilir, sonra sıradaki soru gelir; set duraklatılıp sürdürülebilir ve bitirilebilir. Geri sayım sayfayı
// kaydırmaz ve dar ekranda kartın başlık satırına sığar.
//
// Testler örnek verideki yayını kullanır (seed/canli-yayin.json). Her test kendi setini kurar, sonunda setini ve yayına
// verilen soruları siler: sonraki testler (ve mobil proje) temiz başlar.
import { type Dialog, expect, type Locator, type Page, test } from "@playwright/test";
import {
  expectNoHorizontalOverflow,
  expectNoShift,
  openModeration,
  openViewer,
  removeQuestions,
  signInAdmin,
  type Viewer,
  watchErrors,
  watchShifts,
} from "./support.ts";

interface ItemInput {
  kind?: "choice" | "open";
  body: string;
  options?: string[];
  correct?: string;
}

interface SetInput {
  name: string;
  questionSeconds?: number;
  resultSeconds?: number;
  items: ItemInput[];
}

const LETTERS = ["a", "b", "c", "d", "e"];

/** Seti ve sorularını panelde kurar; setin kaydının adresini döner. */
async function createSet(page: Page, set: SetInput): Promise<string> {
  await page.goto("/yonetim/icerik/soru-setleri/yeni");
  await page.locator('input[name="name"]').fill(set.name);
  if (set.questionSeconds !== undefined) {
    await page.locator('input[name="question_seconds"]').fill(String(set.questionSeconds));
  }
  if (set.resultSeconds !== undefined) {
    await page.locator('input[name="result_seconds"]').fill(String(set.resultSeconds));
  }
  await page.getByRole("button", { name: "Soru seti ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Soru seti eklendi.");
  const setPage = page.url();
  await expect(page.locator("#set-sorulari")).toContainText("Henüz soru yok.");
  for (const [index, item] of set.items.entries()) {
    // İlk soru setin kaydından, sonrakiler bir önceki sorunun kaydından eklenir; set hazır seçili gelir.
    await page.getByRole("link", { name: index === 0 ? "Bu sete soru ekle" : "Aynı sete yeni soru ekle" }).click();
    await expect(page.locator('select[name="set_id"] option:checked')).toHaveText(set.name);
    if (item.kind === "open") await page.locator('select[name="kind"]').selectOption("open");
    await page.locator('textarea[name="body"]').fill(item.body);
    for (const [position, option] of (item.options ?? []).entries()) {
      await page.locator(`input[name="option_${LETTERS[position]}"]`).fill(option);
    }
    if (item.correct) await page.locator('select[name="correct"]').selectOption(item.correct);
    await page.getByRole("button", { name: "Set sorusu ekle" }).click();
    await expect(page.locator(".flash")).toContainText("Set sorusu eklendi.");
  }
  await page.goto(setPage);
  await expect(page.locator("#set-sorulari .q-item__body")).toHaveText(set.items.map((item) => item.body));
  return setPage;
}

/** Seti siler (soruları da silinir). */
async function deleteSet(page: Page, setPage: string, name: string): Promise<void> {
  await page.goto(setPage);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText(`“${name}” silindi.`);
}

function runBlock(page: Page): Locator {
  return page.locator("[data-mod-run]");
}

function questionCard(viewer: Viewer): Locator {
  return viewer.page.locator("[data-chat-q]");
}

/** "Sırayla ver" listesinden seti seçip başlatır. */
async function startSet(page: Page, label: string): Promise<void> {
  const block = runBlock(page);
  await expect(block.locator("[data-mod-run-live]")).toBeHidden();
  await block.getByLabel("Hazır set").selectOption({ label });
  await block.getByRole("button", { name: "Sırayla ver" }).click();
  await expect(page.locator("[data-mod-notice]")).toHaveText("Set başladı: ilk soru izleyicilerin ekranında.");
}

/** Geri sayımın saniyesi ("0:08" → 8). */
async function clockSeconds(card: Locator): Promise<number> {
  const text = (await card.locator("[data-chat-q-clock]").textContent()) ?? "";
  const match = /^(\d+):(\d\d)$/.exec(text.trim());
  if (!match) throw new Error(`Geri sayım okunamadı: ${text}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

test("düğmeyle ilerleyen set: hoca soruları sırayla verir, izleyici sırayla görür; son soru kapanınca set biter", async ({
  page,
  browser,
}, testInfo) => {
  const adminErrors = watchErrors(page);
  // Onay soruları (seti bitir, soruyu kapat) kabul edilir; temizlikte silme onayları ayrıca kabul edilir.
  const accept = (dialog: Dialog) => void dialog.accept();
  page.on("dialog", accept);
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const name = `Düğmeli set ${project}`;
  const first = `Setin ilk sorusu: hangi cümlede öznel yargı vardır? (${project})`;
  const second = `Setin ikinci sorusu: cümlenin anlamını kendi sözlerinle yaz. (${project})`;
  const setPage = await createSet(page, {
    name,
    items: [
      { body: first, options: ["Kitap 300 sayfa.", "Kitap çok sürükleyici.", "Kitap dün geldi."], correct: "B" },
      { kind: "open", body: second },
    ],
  });
  // Panelin set listesinde soru sayısı ve verilişi görünür.
  await page.goto("/yonetim/icerik/soru-setleri");
  await expect(page.locator("tr", { hasText: name })).toContainText("Düğmeyle");

  await openModeration(page);
  const streamId = /\/canli-sohbet\/(\d+)$/.exec(page.url())?.[1] ?? "";
  const viewer = await openViewer(browser);
  try {
    const block = runBlock(page);
    await startSet(page, `${name} (2 soru, düğmeyle)`);
    await expect(block.locator("[data-mod-run-name]")).toHaveText(name);
    await expect(block.locator("[data-mod-run-pos]")).toHaveText("Soru 1/2");
    await expect(block.locator("[data-mod-run-state]")).toHaveText(
      "Sıradaki soruyu “Sıradaki soru” düğmesiyle verirsiniz.",
    );
    await expect(block.getByRole("button", { name: "Duraklat" })).toBeHidden();
    await expect(block.locator("[data-mod-run-note]")).toBeVisible();
    await expect(block.locator("[data-mod-run-start]")).toBeHidden();
    await expect(page.locator("[data-mod-q-body]")).toHaveText(first);

    // İzleyici sorunun ilkini görür; düğmeyle ilerleyen sette geri sayım yoktur.
    const card = questionCard(viewer);
    await expect(card.locator("[data-chat-q-text]")).toHaveText(first);
    await expect(card.locator("[data-chat-q-timer]")).toBeHidden();
    await card.locator('[data-choice="1"]').click();
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Cevabın alındı.");

    // Sıradaki soru: önceki soru kapanır, ikincisi gelir. Son soruda "Sıradaki soru" düğmesi yoktur.
    await block.getByRole("button", { name: "Sıradaki soru" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Sıradaki soru izleyicilerin ekranında.");
    await expect(block.locator("[data-mod-run-pos]")).toHaveText("Soru 2/2");
    await expect(block.locator("[data-mod-run-state]")).toHaveText("Son soru: soruyu kapatınca set biter.");
    await expect(block.getByRole("button", { name: "Sıradaki soru" })).toBeHidden();
    await expect(page.locator("[data-mod-q-body]")).toHaveText(second);
    await expect(card.locator("[data-chat-q-text]")).toHaveText(second);

    // Son soru kapanınca set biter: ekran set seçimine döner, izleyici sorunun kapandığını görür.
    await page.locator("[data-mod-q-close]").getByRole("button", { name: "Soruyu kapat" }).click();
    await expect(block.locator("[data-mod-run-live]")).toBeHidden();
    await expect(block.locator("[data-mod-run-start]")).toBeVisible();
    await expect(block.locator("[data-mod-run-note]")).toBeHidden();
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Soru kapandı.");

    // Sayfa yenilenince de set bitmiş görünür.
    await page.reload();
    await expect(block.locator("[data-mod-run-live]")).toBeHidden();
    await expect(block.locator("[data-mod-run-start]")).toBeVisible();
    expect(viewer.errors).toEqual([]);
  } finally {
    await viewer.context.close();
    page.off("dialog", accept);
  }

  // Yayının kaydında iki soru da durur (setten verildikleri için).
  await page.goto(`/yonetim/icerik/canli-yayinlar/${streamId}`);
  await expect(page.locator("#canli-sorular .q-item__body")).toHaveText([second, first]);
  await removeQuestions(page, streamId);
  await deleteSet(page, setPage, name);
  expect(adminErrors).toEqual([]);
});

test("süreli set: izleyici kalan süreyi görür; süre dolunca soru kapanır, sonuçtan sonra sıradaki gelir; set duraklatılır ve bitirilir", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const adminErrors = watchErrors(page);
  // Onay soruları (seti bitir, soruyu kapat) kabul edilir; temizlikte silme onayları ayrıca kabul edilir.
  const accept = (dialog: Dialog) => void dialog.accept();
  page.on("dialog", accept);
  await signInAdmin(page, testInfo);
  const project = testInfo.project.name;
  const name = `Süreli set ${project}`;
  const first = `Süreli setin ilk sorusu (${project})`;
  const second = `Süreli setin ikinci sorusu (${project})`;
  const third = `Süreli setin üçüncü sorusu (${project})`;
  const setPage = await createSet(page, {
    name,
    questionSeconds: 10,
    resultSeconds: 3,
    items: [
      { body: first, options: ["A", "B", "C", "D"], correct: "C" },
      { body: second, options: ["Doğru", "Yanlış"] },
      { body: third, options: ["Evet", "Hayır"] },
    ],
  });

  await openModeration(page);
  const streamId = /\/canli-sohbet\/(\d+)$/.exec(page.url())?.[1] ?? "";
  const viewer = await openViewer(browser);
  try {
    const block = runBlock(page);
    const card = questionCard(viewer);
    const timer = card.locator("[data-chat-q-timer]");
    await startSet(page, `${name} (3 soru, süreli: soru 10 sn, sonuç 3 sn)`);
    await expect(block.locator("[data-mod-run-pos]")).toHaveText("Soru 1/3");
    await expect(block.locator("[data-mod-run-state]")).toHaveText(/^Soru 0:(10|0\d) sonra kapanacak\.$/);

    // İzleyici soruyu kalan süreyle görür; süre saniye saniye azalır, sayfa kaymaz.
    await expect(card.locator("[data-chat-q-text]")).toHaveText(first);
    await expect(timer).toBeVisible();
    await expect(timer.locator(".chat-q__timer-label")).toHaveText("Kalan süre");
    await watchShifts(viewer.page);
    const start = await clockSeconds(card);
    expect(start).toBeGreaterThan(5);
    expect(start).toBeLessThanOrEqual(10);
    await expect.poll(() => clockSeconds(card), { timeout: 4_000 }).toBeLessThan(start);
    // Geri sayım kartın başlık satırındadır: başlık ve "Gizle" düğmesiyle aynı satırda, hiçbiri sığmazlık yüzünden
    // kaymaz (telefonda da).
    const head = await card.locator(".chat-q__head").evaluate((element) => {
      const box = (selector: string) => element.querySelector(selector)?.getBoundingClientRect() ?? null;
      const title = box(".chat-q__title");
      const clock = box("[data-chat-q-clock]");
      const toggle = box("[data-chat-q-toggle]");
      const middle = (rect: DOMRect | null) => (rect ? rect.top + rect.height / 2 : Number.NaN);
      return {
        height: element.getBoundingClientRect().height,
        clockBeforeToggle: clock !== null && toggle !== null && clock.right <= toggle.left,
        sameRow: Math.abs(middle(title) - middle(clock)) < 4 && Math.abs(middle(clock) - middle(toggle)) < 4,
      };
    });
    expect(head.clockBeforeToggle).toBe(true);
    expect(head.sameRow).toBe(true);
    expect(head.height).toBeLessThan(40);
    await expectNoHorizontalOverflow(viewer.page);

    // Duraklat: süre işlemez, izleyici sayımı görmez; Devam et: sayım kaldığı yerden sürer.
    await block.getByRole("button", { name: "Duraklat" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Set duraklatıldı; süre işlemiyor.");
    await expect(block.locator("[data-mod-run-state]")).toHaveText(/^Duraklatıldı \(kalan 0:0\d\)\.$/);
    await expect(block.getByRole("button", { name: "Devam et" })).toBeVisible();
    await expect(timer).toBeHidden();
    const paused = await block.locator("[data-mod-run-state]").textContent();
    await viewer.page.waitForTimeout(1_500);
    await expect(block.locator("[data-mod-run-state]")).toHaveText(paused ?? "");
    await block.getByRole("button", { name: "Devam et" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Set sürüyor; süre kaldığı yerden işliyor.");
    await expect(timer).toBeVisible();
    await expect(block.getByRole("button", { name: "Duraklat" })).toBeVisible();

    // Süre dolunca soru kendiliğinden kapanır; cevaplamayan izleyici de sonucu doğru şıkla görür.
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Soru kapandı.", { timeout: 15_000 });
    await expect(timer).toBeHidden();
    await expect(card.locator(".chat-q__result--correct .chat-q__letter")).toHaveText("C");
    // Sonuçtan sonra sıradaki soru kendiliğinden gelir (sonuç 3 saniye görünür).
    await expect(card.locator("[data-chat-q-text]")).toHaveText(second, { timeout: 10_000 });
    await expect(timer).toBeVisible();
    await expect(block.locator("[data-mod-run-pos]")).toHaveText("Soru 2/3");
    await expectNoShift(viewer.page);

    // "Sıradaki soru" beklemeden geçer.
    await block.getByRole("button", { name: "Sıradaki soru" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Sıradaki soru izleyicilerin ekranında.");
    await expect(card.locator("[data-chat-q-text]")).toHaveText(third);
    await expect(block.locator("[data-mod-run-pos]")).toHaveText("Soru 3/3");
    await expect(block.locator("[data-mod-run-state]")).toHaveText(
      /^Son soru 0:(10|0\d) sonra kapanacak; ardından set biter\.$/,
    );

    // Seti bitir: sıradaki sorular verilmez, yayındaki soru açık kalır ama süresi işlemez.
    await block.getByRole("button", { name: "Seti bitir" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Set bitti.");
    await expect(block.locator("[data-mod-run-live]")).toBeHidden();
    await expect(block.locator("[data-mod-run-start]")).toBeVisible();
    await expect(timer).toBeHidden();
    await expect(card.locator("[data-chat-q-status]")).toBeHidden();
    await expect(page.locator("[data-mod-q-close]")).toBeVisible();
    await page.locator("[data-mod-q-close]").getByRole("button", { name: "Soruyu kapat" }).click();
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Soru kapandı.");
    expect(viewer.errors).toEqual([]);
  } finally {
    await viewer.context.close();
    page.off("dialog", accept);
  }

  await removeQuestions(page, streamId);
  await deleteSet(page, setPage, name);
  expect(adminErrors).toEqual([]);
});
