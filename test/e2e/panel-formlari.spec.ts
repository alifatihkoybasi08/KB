// Panel formlarının yerleşimi, gerçek tarayıcıda (masaüstü ve mobil): yan yana iki alanın kutuları, birinin açıklaması
// varken ötekinin yokken de aynı çizgide durur; set sorusunun şıkları tek kutuda harfleriyle alt alta dizilir; set
// sorusunun altındaki bağlantılar kaydet düğmelerine yapışmaz; onay kutularının açıklaması görünür.
import { expect, type Page, test } from "@playwright/test";
import { expectNoHorizontalOverflow, signInAdmin, watchErrors } from "./support.ts";

interface ControlBox {
  name: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Yan yana alan çiftlerinin (sırayla ikişer) kutuları. */
async function pairedControls(page: Page): Promise<ControlBox[][]> {
  const boxes = await page.locator(".form-grid > .field--paired").evaluateAll((fields) =>
    fields.map((field) => {
      const control = field.querySelector(":scope > .input, :scope > .select");
      const box = control?.getBoundingClientRect();
      return {
        name: control?.getAttribute("name") ?? "",
        top: box?.top ?? Number.NaN,
        bottom: box?.bottom ?? Number.NaN,
        left: box?.left ?? Number.NaN,
        right: box?.right ?? Number.NaN,
      };
    }),
  );
  expect(boxes.length % 2).toBe(0);
  const pairs: ControlBox[][] = [];
  for (let index = 0; index < boxes.length; index += 2) pairs.push(boxes.slice(index, index + 2));
  return pairs;
}

/**
 * Masaüstünde çiftin kutuları yan yana ve aynı yükseklikte başlar; mobilde (tek sütun) alt alta durur, üst üste
 * binmez. names: bu çiftlerin formda bulunduğu denetlenir (ör. açıklaması uzun olanla hiç olmayan).
 */
async function expectPairsAligned(page: Page, isMobile: boolean, names: string[][]): Promise<void> {
  const pairs = await pairedControls(page);
  expect(pairs.map((pair) => pair.map((box) => box.name))).toEqual(expect.arrayContaining(names));
  for (const [first, second] of pairs) {
    if (!first || !second) throw new Error("Eksik çift");
    if (isMobile) {
      expect(second.top, `${first.name} / ${second.name}`).toBeGreaterThanOrEqual(first.bottom);
    } else {
      expect(Math.abs(first.top - second.top), `${first.name} / ${second.name}`).toBeLessThanOrEqual(1);
      expect(second.left, `${first.name} / ${second.name}`).toBeGreaterThan(first.right);
    }
  }
}

test("yan yana alanların kutuları aynı çizgide; şıklar tek kutuda; set bağlantıları düğmelere yapışmaz", async ({
  page,
  isMobile,
}, testInfo) => {
  const errors = watchErrors(page);
  page.on("dialog", (dialog) => void dialog.accept());
  await signInAdmin(page, testInfo);
  const name = `Yerleşim denemesi ${testInfo.project.name}`;

  // Set: adı (kısa açıklama) ile soru süresi (uzun açıklama) yan yana.
  await page.goto("/yonetim/icerik/soru-setleri/yeni");
  await expectPairsAligned(page, isMobile, [["name", "question_seconds"]]);
  await page.locator('input[name="name"]').fill(name);
  await page.getByRole("button", { name: "Soru seti ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Soru seti eklendi.");
  const setPage = page.url();

  // Set sorusu: şıklar "Şıklar" kutusunda, her satırda harf ve kutu; kutuların hepsi aynı hizada ve genişlikte.
  await page.getByRole("link", { name: "Bu sete soru ekle" }).click();
  const choices = page.locator("#alan-siklar");
  await expect(choices.locator("legend")).toHaveText("Şıklar");
  await expect(choices.locator(".question-form__letter")).toHaveText([
    "A şıkkı",
    "B şıkkı",
    "C şıkkı",
    "D şıkkı",
    "E şıkkı",
  ]);
  await expect(page.getByLabel("A şıkkı", { exact: true })).toHaveAttribute("name", "option_a");
  await expect(page.getByLabel("A şıkkı", { exact: true })).toHaveAttribute("aria-describedby", "alan-siklar-ipucu");
  const options = await choices.locator("input").evaluateAll((inputs) =>
    inputs.map((input) => {
      const box = input.getBoundingClientRect();
      return { left: box.left, width: box.width, top: box.top, bottom: box.bottom };
    }),
  );
  expect(options).toHaveLength(5);
  for (const [index, option] of options.entries()) {
    expect(option.left).toBe(options[0]?.left);
    expect(option.width).toBe(options[0]?.width);
    if (index > 0) expect(option.top).toBeGreaterThan(options[index - 1]?.bottom ?? Number.POSITIVE_INFINITY);
  }
  await expectPairsAligned(page, isMobile, [
    ["set_id", "kind"],
    ["correct", "sort_order"],
  ]);
  await page.locator('textarea[name="body"]').fill("Paragrafın ana düşüncesi hangisidir?");
  await page.getByLabel("A şıkkı", { exact: true }).fill("Birinci");
  await page.getByLabel("B şıkkı", { exact: true }).fill("İkinci");
  await page.locator('select[name="correct"]').selectOption("B");
  await page.getByRole("button", { name: "Set sorusu ekle" }).click();
  await expect(page.locator(".flash")).toContainText("Set sorusu eklendi.");

  // Sorunun kaydı: setin bağlantıları ayrı bir bölümde, kaydet düğmelerinin altında boşlukla durur.
  const links = page.locator("section.set-links");
  await expect(links.locator("h2")).toHaveText(`Set: ${name}`);
  await expect(links.getByRole("link")).toHaveText(["Aynı sete yeni soru ekle", "Setin bütün soruları"]);
  const gap = await links.evaluate((section) => {
    const form = section.previousElementSibling;
    return form ? section.getBoundingClientRect().top - form.getBoundingClientRect().bottom : null;
  });
  expect(gap).toBeGreaterThanOrEqual(24);
  const saveButtons = await page
    .locator(".form-actions .button")
    .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().bottom));
  const firstLink = await links.getByRole("link").first().boundingBox();
  expect(firstLink?.y ?? 0).toBeGreaterThan(Math.max(...saveButtons) + 24);
  // Silme bölümünün başlığı düğmeye yapışmaz.
  const danger = page.locator(".danger-zone");
  const titleBottom = await danger.locator("h2").evaluate((title) => title.getBoundingClientRect().bottom);
  const deleteTop = await danger
    .getByRole("button", { name: "Kalıcı olarak sil" })
    .evaluate((button) => button.getBoundingClientRect().top);
  expect(deleteTop - titleBottom).toBeGreaterThanOrEqual(10);
  await expectNoHorizontalOverflow(page);

  // Hata iletisi şıkkın kendi satırında, kutunun altında görünür; yan yana alanlar yine hizalı kalır.
  await page.getByLabel("A şıkkı", { exact: true }).fill("");
  await page.getByRole("button", { name: "Değişiklikleri kaydet" }).click();
  await expect(page.locator("#alan-option_a-hata")).toContainText("A şıkkı boş kalamaz");
  await expect(page.getByLabel("A şıkkı", { exact: true })).toHaveAttribute(
    "aria-describedby",
    "alan-option_a-hata alan-siklar-ipucu",
  );
  await expectPairsAligned(page, isMobile, [["correct", "sort_order"]]);

  // Kitap: durum (açıklamasız) ile sıra (açıklamalı) yan yana.
  await page.goto("/yonetim/icerik/kitaplar/yeni");
  await expectPairsAligned(page, isMobile, [["status", "sort_order"]]);

  // Sayfa metinleri: onay kutularının açıklaması kutunun altında, etiketin hizasında; yan yana yazılar hizalı.
  await page.goto("/yonetim/sayfalar/canli-soru");
  const hint = page.locator("#alan-choicesInChat-ipucu");
  await expect(hint).toContainText("Kapalıyken (önerilen)");
  await expect(page.locator("#alan-choicesInChat")).toHaveAttribute("aria-describedby", "alan-choicesInChat-ipucu");
  // Uzun etiketli kutu da daralmaz (telefonda etiket iki satıra inerken kutu küçülüyordu): yazılar aynı hizada başlar.
  const textStarts = await page.locator(".check").evaluateAll((labels) =>
    labels.map((label) => {
      const box = label.querySelector("input")?.getBoundingClientRect();
      return { box: box?.width ?? 0, text: label.querySelector("span")?.getBoundingClientRect().left ?? 0 };
    }),
  );
  expect(textStarts.length).toBeGreaterThanOrEqual(2);
  for (const start of textStarts) {
    expect(start.box).toBe(20);
    expect(start.text).toBe(textStarts[0]?.text);
  }
  const hintStart = await hint.evaluate(
    (element) => element.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(element).paddingLeft),
  );
  expect(Math.abs((textStarts[0]?.text ?? 0) - hintStart)).toBeLessThanOrEqual(1);
  await expectPairsAligned(page, isMobile, [["timerLabel", "placeholder"]]);

  // Kendini Dene sorusu: büyük/küçük harf kutusunun açıklaması görünür.
  await page.goto("/yonetim/icerik/kendini-dene/yeni");
  await expect(page.locator("#alan-case_sensitive-ipucu")).toContainText("Özel adların yazımı");
  await expect(page.locator("#alan-siklar legend")).toHaveText("Şıklar");

  await page.goto(setPage);
  await page.getByRole("button", { name: "Kalıcı olarak sil" }).click();
  await expect(page.locator(".flash")).toContainText(`“${name}” silindi.`);
  // Bilerek eksik gönderilen kayıt 422 ile döner; tarayıcı bunu konsola yazar. Başka hata olmamalı.
  expect(errors).toEqual(["Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)"]);
});

/** Ağır bir PNG: fotoğraf gibi her pikseli farklı. clear: ortadaki daire dışında kalan yer saydamdır (kesilmiş portre). */
async function heavyPng(page: Page, edge: number, clear: boolean): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    ({ size, cut }) => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) return "";
      const pixels = context.createImageData(size, size);
      for (let index = 0; index < size * size; index += 1) {
        const x = (index % size) / size;
        const y = Math.floor(index / size) / size;
        const noise = (index * 7919) % 23;
        pixels.data[index * 4] = 90 + x * 120 + noise;
        pixels.data[index * 4 + 1] = 80 + y * 110 + noise;
        pixels.data[index * 4 + 2] = 70 + (x + y) * 50 + noise;
        pixels.data[index * 4 + 3] = !cut || Math.hypot(x - 0.5, y - 0.5) < 0.4 ? 255 : 0;
      }
      context.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/png");
    },
    { size: edge, cut: clear },
  );
  return Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
}

test("sayfa fotoğrafı ve kapaklar yüklenmeden küçültülür; saydam arka plan saydam kalır", async ({
  page,
}, testInfo) => {
  const errors = watchErrors(page);
  await signInAdmin(page, testInfo);
  const photo = await heavyPng(page, 1800, false);
  const cutout = await heavyPng(page, 1800, true);
  expect(photo.length).toBeGreaterThan(500 * 1024);
  for (const [path, name] of [
    ["/yonetim/sayfalar/ana-sayfa", "heroImageKey"],
    ["/yonetim/ayarlar", "shareImageKey"],
    ["/yonetim/icerik/kitaplar/yeni", "cover_key"],
  ] as const) {
    await page.goto(path);
    const input = page.locator(`input[name="${name}"]`);
    await expect(input).toHaveAttribute("data-max-edge", "1400");
    const chosen = () =>
      input.evaluate(async (field: HTMLInputElement) => {
        const file = field.files?.[0];
        if (!file) return null;
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        context?.drawImage(bitmap, 0, 0);
        const corner = context?.getImageData(2, 2, 1, 1).data[3] ?? -1;
        return {
          type: file.type,
          name: file.name,
          edge: Math.max(bitmap.width, bitmap.height),
          size: file.size,
          corner,
        };
      });

    await input.setInputFiles({ name: "portre.png", mimeType: "image/png", buffer: photo });
    await expect.poll(async () => (await chosen())?.type, { message: path }).toBe("image/jpeg");
    const small = await chosen();
    expect(small).toMatchObject({ name: "portre.jpg", edge: 1400, corner: 255 });
    expect(small?.size).toBeLessThan(photo.length / 3);

    await input.setInputFiles({ name: "kesik.png", mimeType: "image/png", buffer: cutout });
    await expect.poll(async () => (await chosen())?.type, { message: path }).toBe("image/webp");
    expect(await chosen()).toMatchObject({ name: "kesik.webp", edge: 1400, corner: 0 });
  }
  expect(errors).toEqual([]);
});
