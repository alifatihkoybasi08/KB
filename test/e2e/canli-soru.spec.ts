// Canlı soru, gerçek tarayıcıda (masaüstü ve mobil): panelden soru yazılıp yayınlanır; izleyici şıklı soruyu tek
// tıkla cevaplar ve sonucu görür, cevaplamayan izleyici sonucu soru kapanınca doğru şıkla birlikte görür; açık uçlu
// cevap takma adla onay kuyruğuna, onaydan sonra sohbete "Soruya cevap" etiketiyle düşer; "Sadece yönetici"
// modunda cevap yalnız Canlı sohbet ekranına gelir. Soru gelirken, sonuç gelirken, soru kapanırken ve yenisiyle
// değişirken sayfa kaymaz (CLS); sohbet penceresinin yüksekliği değişmez, kart pencerenin dışına taşmaz.
//
// Testler örnek verideki yayını kullanır (seed/canli-yayin.json: "Yönetici Onaylı Paylaşım", 10 saniye yavaş
// mod). Her test yazdığı soruları siler, değiştirdiği modu geri alır ve sohbeti temizler: sonraki testler (ve mobil
// proje) aynı yayınla temiz başlar.
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  chatMessage,
  expectNoHorizontalOverflow,
  join,
  nick,
  openModeration,
  openViewer,
  setMode,
  signInAdmin,
  type Viewer,
  watchErrors,
} from "./support.ts";

interface QuestionInput {
  kind?: "choice" | "open";
  body: string;
  options?: string[];
  correct?: string;
  /** Yayında başka soru varsa yayınlarken onay sorulur. */
  replaces?: boolean;
}

/** Canlı sohbet ekranından yeni soru yazar ve yayınlar; ekrana geri döner. */
async function publishQuestion(page: Page, question: QuestionInput): Promise<void> {
  await page.getByRole("link", { name: "Yeni soru yaz" }).click();
  await expect(page).toHaveURL(/\/sorular\/yeni\?donus=sohbet$/);
  if (question.kind === "open") await page.getByLabel("Açık uçlu", { exact: true }).check();
  await page.getByLabel("Soru", { exact: true }).fill(question.body);
  for (const [index, option] of (question.options ?? []).entries()) {
    await page.locator(`#alan-sik_${index}`).fill(option);
  }
  if (question.correct) await page.getByLabel("Doğru şık").selectOption(question.correct);
  if (question.replaces) page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Kaydet ve yayınla" }).click();
  await expect(page).toHaveURL(/\/yonetim\/canli-sohbet\/\d+$/);
  await expect(page.locator(".flash:not([data-mod-notice])")).toContainText("Soru yayınlandı");
  await expect(page.locator("[data-mod-q-body]")).toHaveText(question.body);
}

/** Yayının kaydındaki bütün soruları siler (sonraki testler sorusuz başlar). */
async function removeQuestions(page: Page, streamId: string): Promise<void> {
  await page.goto(`/yonetim/icerik/canli-yayinlar/${streamId}`);
  const items = page.locator("#canli-sorular .q-item");
  for (let count = await items.count(); count > 0; count -= 1) {
    page.once("dialog", (dialog) => void dialog.accept());
    await items.first().getByRole("button", { name: "Sil" }).click();
    await expect(page.locator(".flash:not([data-mod-notice])")).toContainText("Soru silindi.");
    await expect(items).toHaveCount(count - 1);
  }
}

function questionCard(viewer: Viewer): Locator {
  return viewer.page.locator("[data-chat-q]");
}

/** Bu andan sonraki düzen kaymalarını toplamaya başlar (kullanıcı girdisinden sonraki 500 ms sayılmaz). */
async function watchShifts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as { kaymalar: { value: number; sources: string[] } };
    store.kaymalar = { value: 0, sources: [] };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources?: { node?: Node | null }[];
      })[]) {
        if (entry.hadRecentInput) continue;
        store.kaymalar.value += entry.value;
        for (const source of entry.sources ?? []) {
          const node = source.node;
          store.kaymalar.sources.push(node instanceof Element ? `${node.tagName}.${node.className}` : "?");
        }
      }
    }).observe({ type: "layout-shift" });
  });
}

/** watchShifts'ten bu yana toplanan kayma (biraz bekledikten sonra). */
async function shifts(page: Page): Promise<{ value: number; sources: string[] }> {
  await page.waitForTimeout(400);
  return page.evaluate(() => (window as unknown as { kaymalar: { value: number; sources: string[] } }).kaymalar);
}

async function expectNoShift(page: Page): Promise<void> {
  const result = await shifts(page);
  expect(result.value, result.sources.join(", ")).toBeLessThan(0.01);
}

/** Sohbet penceresinin yüksekliği; kart pencerenin içinde kalmalı. */
async function windowHeight(viewer: Viewer): Promise<number> {
  const frame = await viewer.page.locator(".chat__window").boundingBox();
  const card = questionCard(viewer);
  if (frame && (await card.isVisible())) {
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + 0.5).toBeGreaterThanOrEqual(frame.y);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(frame.y + frame.height + 0.5);
  }
  return frame?.height ?? 0;
}

/**
 * Sonucun düzeni: toplam cevap kartın görünen alanında (sonuç kartın içinde kaysa da durum satırında, üstte); her
 * satırda harf, şıkkın ilk satırı ve yüzde aynı hizada. sameHeight verilirse o iki satır aynı boydadır: sığan etiket
 * şıkkın metninin yanında durur, satırı uzatmaz.
 */
async function expectResultLayout(viewer: Viewer, sameHeight?: readonly [number, number]): Promise<void> {
  const layout = await questionCard(viewer).evaluate((card) => {
    /** Öğedeki ilk karakterin dikey ortası (yazının satırı). */
    const middle = (element: Element | null): number | null => {
      const node = element ? document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode() : null;
      if (!node?.textContent) return null;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 1);
      const box = range.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const frame = card.getBoundingClientRect();
    const total = card.querySelector("[data-chat-q-total]")?.getBoundingClientRect();
    return {
      totalInside: total
        ? total.height > 0 && total.top >= frame.top - 0.5 && total.bottom <= frame.bottom + 0.5
        : false,
      rows: Array.from(card.querySelectorAll(".chat-q__result"), (row) => ({
        height: row.getBoundingClientRect().height,
        letter: middle(row.querySelector(".chat-q__letter")),
        option: middle(row.querySelector(".chat-q__option")),
        share: middle(row.querySelector(".chat-q__share")),
      })),
    };
  });
  expect(layout.totalInside).toBe(true);
  expect(layout.rows.length).toBeGreaterThan(0);
  for (const row of layout.rows) {
    expect(row.letter).not.toBeNull();
    expect(Math.abs((row.share ?? 0) - (row.letter ?? 0))).toBeLessThan(1.5);
    // Yalnız harfli şıklarda metin yoktur.
    if (row.option !== null) expect(Math.abs(row.option - (row.letter ?? 0))).toBeLessThan(1.5);
  }
  if (sameHeight) {
    const [first, second] = sameHeight.map((index) => layout.rows[index]?.height ?? -1);
    expect(Math.abs((first ?? 0) - (second ?? 0))).toBeLessThan(0.5);
  }
}

test("şıklı soru: izleyici tek tıkla cevaplar ve sonucu görür; soru kapanınca herkes doğru şıkkı görür; sayfa kaymaz", async ({
  page,
  browser,
}, testInfo) => {
  const adminErrors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openModeration(page);
  const streamId = /\/canli-sohbet\/(\d+)$/.exec(page.url())?.[1] ?? "";
  const voter = await openViewer(browser);
  const watcher = await openViewer(browser);
  try {
    const card = questionCard(watcher);
    await expect(card).toBeHidden();
    await expect(watcher.page.locator("[data-chat-list] .chat-msg")).toHaveCount(0);
    await expect(watcher.page.locator("[data-chat-empty]")).toBeVisible();
    const height = await windowHeight(watcher);
    await watchShifts(watcher.page);

    const body = `Altı çizili sözün cümleye kattığı anlam nedir? (${testInfo.project.name})`;
    const options = ["Değerini yitirmek", "Gözden düşmek", "Önem kazanmak"];
    await publishQuestion(page, { body, options, correct: "B" });

    // Soru bağlı izleyicilere hemen gelir: başlık, soru ve şık düğmeleri.
    await expect(card).toBeVisible();
    await expect(card.locator(".chat-q__title")).toHaveText("Canlı soru");
    await expect(card.locator("[data-chat-q-text]")).toHaveText(body);
    await expect(card.locator(".chat-q__choice")).toHaveText([
      "A Değerini yitirmek",
      "B Gözden düşmek",
      "C Önem kazanmak",
    ]);
    // Kart açıkken "henüz mesaj yok" yazısı görünmez (mesajlar kartın üstünde akar).
    await expect(watcher.page.locator("[data-chat-empty]")).toBeHidden();
    await expectNoShift(watcher.page);
    expect(await windowHeight(watcher)).toBe(height);

    // Cevaplayan izleyici sonucu hemen görür; kendi şıkkı işaretlidir.
    const voterCard = questionCard(voter);
    await voterCard.locator('[data-choice="1"]').click();
    await expect(voterCard.locator("[data-chat-q-status]")).toHaveText("Cevabın alındı.");
    const results = voterCard.locator(".chat-q__result");
    await expect(results).toHaveCount(3);
    await expect(results.locator(".chat-q__share")).toHaveText(["%0", "%100", "%0"]);
    await expect(results.nth(1).locator(".chat-q__tag")).toHaveText("Senin cevabın");
    await expect(voterCard.locator("[data-chat-q-total]")).toHaveText("Toplam cevap: 1");
    await expectResultLayout(voter, [0, 1]);
    await expect(page.locator("[data-mod-q-total]")).toHaveText("1");

    // Cevaplamayan izleyici sonucu soru açıkken görmez; sayfası da kaymaz.
    await expect(card.locator(".chat-q__choice")).toHaveCount(3);
    await expect(card.locator(".chat-q__result")).toHaveCount(0);
    await expectNoShift(watcher.page);

    // Soru kapanır: herkes sonucu ve doğru şıkkı görür.
    page.once("dialog", (dialog) => void dialog.accept());
    await page.locator("[data-mod-q-close]").getByRole("button", { name: "Soruyu kapat" }).click();
    await expect(page.locator("[data-mod-notice]")).toHaveText("Soru kapandı; izleyiciler sonucu görüyor.");
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Soru kapandı.");
    await expect(card.locator(".chat-q__result .chat-q__share")).toHaveText(["%0", "%100", "%0"]);
    await expect(card.locator(".chat-q__result--correct .chat-q__tag")).toHaveText("Doğru cevap");
    await expect(voterCard.locator(".chat-q__result").nth(1).locator(".chat-q__tag")).toHaveText([
      "Doğru cevap",
      "Senin cevabın",
    ]);
    await expect(card.locator("[data-chat-q-total]")).toHaveText("Toplam cevap: 1");
    await expectResultLayout(watcher, [0, 1]);
    await expectResultLayout(voter);
    await expectNoShift(watcher.page);
    expect(await windowHeight(watcher)).toBe(height);

    // Kart gizlenip yeniden açılabilir.
    await card.getByRole("button", { name: "Gizle" }).click();
    await expect(card.locator("[data-chat-q-body]")).toBeHidden();
    await expect(card.locator("[data-chat-q-toggle]")).toHaveAttribute("aria-expanded", "false");
    await expect(watcher.page.locator("[data-chat-empty]")).toBeVisible();
    await card.getByRole("button", { name: "Göster" }).click();
    await expect(card.locator("[data-chat-q-body]")).toBeVisible();

    // Yeni soru eskisinin yerine gelir: yalnız harfli şıklar (soru ekranda gösteriliyor).
    await watchShifts(watcher.page);
    const second = `Ekrandaki sorunun cevabı? (${testInfo.project.name})`;
    await publishQuestion(page, { body: second, options: ["A", "B", "C", "D"] });
    await expect(card.locator("[data-chat-q-text]")).toHaveText(second);
    await expect(card.locator(".chat-q__choice")).toHaveText(["A", "B", "C", "D"]);
    await expect(card.locator("[data-chat-q-status]")).toBeHidden();
    await expectNoShift(watcher.page);
    await expect(voterCard.locator(".chat-q__choice")).toHaveCount(4);
    await voterCard.locator('[data-choice="2"]').click();
    await expect(voterCard.locator(".chat-q__result .chat-q__share")).toHaveText(["%0", "%0", "%100", "%0"]);
    await expectResultLayout(voter);
    expect(await windowHeight(watcher)).toBe(height);

    await expectNoHorizontalOverflow(voter.page);
    await expectNoHorizontalOverflow(watcher.page);
    await expectNoHorizontalOverflow(page);
  } finally {
    await removeQuestions(page, streamId);
  }
  // Soru silinince kart kalkar.
  await expect(questionCard(watcher)).toBeHidden();
  await expect(watcher.page.locator("[data-chat-empty]")).toBeVisible();

  expect(adminErrors).toEqual([]);
  expect(voter.errors).toEqual([]);
  expect(watcher.errors).toEqual([]);
  await voter.context.close();
  await watcher.context.close();
});

test("açık uçlu soru: önce sohbete katılınır, cevap onaydan sonra sohbette görünür; “Sadece yönetici” modunda yalnız panele gelir", async ({
  page,
  browser,
}, testInfo) => {
  const adminErrors = watchErrors(page);
  await signInAdmin(page, testInfo);
  await openModeration(page);
  const streamId = /\/canli-sohbet\/(\d+)$/.exec(page.url())?.[1] ?? "";
  const writer = await openViewer(browser);
  const reader = await openViewer(browser);
  try {
    const body = `En çok hangi soru tipinde zorlanıyorsun? (${testInfo.project.name})`;
    await publishQuestion(page, { kind: "open", body });
    const card = questionCard(writer);
    await expect(card.locator("[data-chat-q-text]")).toHaveText(body);
    // Cevap sohbette takma adla görüneceği için önce sohbete katılmak gerekir: katılma formu kartın altındadır.
    await expect(card.locator("[data-chat-q-join]")).toHaveText(
      "Cevabın sohbette takma adınla görünür. Cevap yazmak için önce aşağıdan sohbete katıl.",
    );
    await expect(card.locator("[data-chat-q-form]")).toBeHidden();
    await join(writer, nick("Elif", testInfo));
    await expect(card.locator("[data-chat-q-join]")).toBeHidden();

    const text = `Paragrafta yardımcı düşünce (${testInfo.project.name})`;
    await card.getByLabel("Cevabın").fill(text);
    await card.getByRole("button", { name: "Cevabı gönder" }).click();
    await expect(card.locator("[data-chat-q-status]")).toHaveText("Cevabın alındı.");
    await expect(card.locator("[data-chat-q-form]")).toBeHidden();
    // Onaylı sohbet: cevap önce yalnız yazana ve yöneticiye görünür.
    const mine = chatMessage(writer.page, text);
    await expect(mine).toHaveClass(/chat-msg--pending/);
    await expect(mine.locator(".chat-msg__answer")).toHaveText("Soruya cevap");
    await expect(chatMessage(reader.page, text)).toHaveCount(0);
    const queued = page.locator("[data-mod-queue] li", { hasText: text });
    await expect(queued).toBeVisible();
    await queued.getByRole("button", { name: "Onayla" }).click();
    const shown = chatMessage(reader.page, text);
    await expect(shown).toBeVisible();
    await expect(shown.locator(".chat-msg__answer")).toHaveText("Soruya cevap");
    await expect(shown.locator(".chat-msg__nick")).toHaveText(nick("Elif", testInfo));

    // "Sadece yönetici" modunda açık uçlu cevap sohbete düşmez; takma adsız da yazılır ve yalnız panele gelir.
    await setMode(page, "admins", 0, "Sadece yönetici");
    const second = `Bu yayında neyi tekrar etmemi istersin? (${testInfo.project.name})`;
    await publishQuestion(page, { kind: "open", body: second, replaces: true });
    const readerCard = questionCard(reader);
    await expect(readerCard.locator("[data-chat-q-text]")).toHaveText(second);
    await expect(readerCard.locator("[data-chat-q-private]")).toHaveText(
      "Bu soruya yazdığın cevabı yalnız yönetici görür.",
    );
    const privateText = `Fiilimsiler (${testInfo.project.name})`;
    await readerCard.getByLabel("Cevabın").fill(privateText);
    await readerCard.getByLabel("Cevabın").press("Enter");
    await expect(readerCard.locator("[data-chat-q-status]")).toHaveText("Cevabın alındı.");
    const received = page.locator("[data-mod-q-answer-list] li", { hasText: privateText });
    await expect(received).toBeVisible();
    await expect(received.locator("[data-mod-nick]")).toHaveText("Takma adsız izleyici");
    await expect(chatMessage(writer.page, privateText)).toHaveCount(0);
    await expect(page.locator("[data-mod-feed] li", { hasText: privateText })).toHaveCount(0);

    await expectNoHorizontalOverflow(writer.page);
    await expectNoHorizontalOverflow(reader.page);
  } finally {
    // Eski hâline döner: onaylı mod, 10 saniye yavaş mod, sorusuz ve boş sohbet.
    await openModeration(page);
    await setMode(page, "approval", 10, "Yönetici Onaylı Paylaşım");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sohbeti temizle" }).click();
    await expect(page.locator("[data-mod-feed] li")).toHaveCount(0);
    await removeQuestions(page, streamId);
  }
  await expect(questionCard(reader)).toBeHidden();

  expect(adminErrors).toEqual([]);
  expect(writer.errors).toEqual([]);
  expect(reader.errors).toEqual([]);
  await writer.context.close();
  await reader.context.close();
});
