// Cevap dosyası (video ya da ses kaydı) testlerinin ortak adımları: soruyu açmak, "Ses ya da video ekle" seçeneklerinden
// dosya seçmek, yüklenen dosyayı indirip incelemek, soru kartının alt satırlarını okumak.
import path from "node:path";
import { type Browser, expect, type Locator, type Page } from "@playwright/test";
import { askQuestion } from "./support.ts";

const VIDEO_FIXTURES = path.resolve("test/fixtures/videos");
const AUDIO_FIXTURES = path.resolve("test/fixtures/sesler");
/** 2 saniyelik 1920×1080 H.264 + AAC video; başlık ve konum üst bilgisi var (çevrilince atılmalı). */
export const VIDEO_1080P = path.join(VIDEO_FIXTURES, "cevap-1080p.mp4");
/** 10 dakika 2 saniyelik küçük video. */
export const VIDEO_LONG = path.join(VIDEO_FIXTURES, "uzun.mp4");
/**
 * 2 saniyelik, zaten sitenin biçiminde küçük video: 640×360, H.264 Main, 30 kare/sn, AAC, toplam ~345 kbit/sn; oynatma
 * bilgisi (moov) dosyanın sonunda, başlık ve konum üst bilgisi var. Çevrilmeden yüklenmeli (üst bilgileri atılarak).
 * Üretimi:
 * ffmpeg -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2"
 *   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2"
 *   -c:v libx264 -profile:v main -pix_fmt yuv420p -b:v 300k -c:a aac -b:a 64k -ac 1
 *   -metadata title="Deneme videosu" -metadata location="+41.0082+028.9784/" kucuk-360p.mp4
 */
export const VIDEO_SMALL = path.join(VIDEO_FIXTURES, "kucuk-360p.mp4");
/**
 * 2 saniyelik ses kaydı: AAC, tek kanal, 48 kHz, 64 kbit/sn; oynatma bilgisi (moov) dosyanın sonunda, başlık ve konum
 * üst bilgisi var (yüklenirken atılmalı). Üretimi:
 * ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" -c:a aac -b:a 64k -ac 1
 *   -metadata title="Deneme kaydı" -metadata location="+41.0082+028.9784/" cevap.m4a
 */
export const AUDIO_M4A = path.join(AUDIO_FIXTURES, "cevap.m4a");
/** 10 dakika 2 saniyelik sessiz AAC kayıt: ffmpeg -f lavfi -i "anullsrc=r=8000:cl=mono" -t 602 -c:a aac -b:a 8k uzun.m4a */
export const AUDIO_LONG = path.join(AUDIO_FIXTURES, "uzun.m4a");

/** Sitedeki tarih: "13 Aralık 2026". */
export const DATE = String.raw`\d{1,2} (?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık) \d{4}`;

/** Öğrenci soruyu gönderir, hoca panelde sorunun ekranını açar. */
export async function openNewQuestion(
  page: Page,
  browser: Browser,
  text: string,
  project: string,
  options: { photo?: boolean } = {},
): Promise<number> {
  const student = await browser.newContext({ locale: "tr-TR" });
  await askQuestion(await student.newPage(), text, options);
  await student.close();
  // Arama: bekleyen soru çoksa yeni soru ilk sayfada olmayabilir.
  await page.goto(`/yonetim/sorular?durum=hepsi&ara=${encodeURIComponent(text.slice(7, 40))}`);
  await page
    .locator("main a", { hasText: text.slice(7, 40) })
    .filter({ hasText: project })
    .click();
  await expect(page).toHaveURL(/\/yonetim\/sorular\/\d+$/);
  await mediaFieldReady(page);
  return Number(/\/yonetim\/sorular\/(\d+)$/.exec(page.url())?.[1]);
}

/** Soru ekranındaki "Cevap dosyası" alanı. */
export function mediaField(page: Page): Locator {
  return page.locator("[data-media-field]");
}

/**
 * "Cevap dosyası" alanının betiği hazır olana kadar bekler: betik, düğmeleri ve seçim dinleyicilerini bağladıktan sonra
 * "Depo: hesaplanıyor…" yazısının yerine depodaki boş alanı yazar. Sayfa bir bağlantıyla açıldıysa beklenmeli: yoksa betik
 * yüklenmeden basılan düğme ya da seçilen dosya kaçabilir.
 */
export async function mediaFieldReady(page: Page): Promise<void> {
  await expect(mediaField(page).locator("[data-media-space]")).toHaveText(/^Depo: (?!hesaplanıyor)/);
}

/** "Ses ya da video ekle" düğmesi. */
export function addButton(page: Page): Locator {
  return mediaField(page).getByRole("button", { name: "Ses ya da video ekle" });
}

/** Açılan seçeneklerden biri: "Video" ya da "Ses kaydı" başlığının altındaki düğme. */
export function mediaOption(
  page: Page,
  group: "Video" | "Ses kaydı",
  name: "Dosya seç" | "Kamerayla kaydet" | "Mikrofonla kaydet",
): Locator {
  return mediaField(page)
    .locator(".media-add__group")
    .filter({ has: page.locator(".media-add__title", { hasText: group }) })
    .getByRole("button", { name });
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Açık seçenek kutusunun düzeni: her grubun iki düğmesi aynı satırda ve kutunun içinde; başlık düğmelerin solunda
 * (geniş ekran) ya da üstünde (dar ekran, düğmeler ikisi birlikte alt satıra geçer); iki grubun düğmeleri aynı hizada
 * başlar.
 */
export async function expectOptionLayout(page: Page): Promise<void> {
  const groups = await mediaField(page)
    .locator("#cevap-dosyasi-secenekler")
    .evaluate((options) => {
      const box = (element: Element | null): Box | null => {
        const rect = element?.getBoundingClientRect();
        return rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
      };
      return [...options.querySelectorAll(".media-add__group")].map((group) => ({
        outer: box(options),
        title: box(group.querySelector(".media-add__title")),
        buttons: [...group.querySelectorAll("button")].map((button) => box(button)),
      }));
    });
  expect(groups).toHaveLength(2);
  const starts: number[] = [];
  for (const { outer, title, buttons } of groups) {
    expect(buttons).toHaveLength(2);
    const [first, second] = buttons;
    if (!outer || !title || !first || !second) throw new Error("Seçenek kutusunun öğeleri bulunamadı.");
    expect(Math.abs(first.top - second.top)).toBeLessThan(1);
    expect(second.left).toBeGreaterThan(first.right);
    expect(first.left).toBeGreaterThanOrEqual(outer.left);
    expect(second.right).toBeLessThanOrEqual(outer.right);
    const beside = title.right <= first.left && title.bottom > first.top && title.top < first.bottom;
    const above = title.bottom <= first.top + 1 && Math.abs(title.left - first.left) < 1;
    expect(beside || above).toBe(true);
    starts.push(first.left);
  }
  expect(Math.abs((starts[0] ?? 0) - (starts[1] ?? 0))).toBeLessThan(1);
}

/** Öğenin metni tek satırda mı (satır sayısı)? */
export function textLines(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  });
}

/** Seçenekleri açar ve bir seçeneğe basar; seçenekler kapanır. */
export async function chooseOption(
  page: Page,
  group: "Video" | "Ses kaydı",
  name: "Dosya seç" | "Kamerayla kaydet" | "Mikrofonla kaydet",
): Promise<void> {
  const toggle = addButton(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(mediaField(page).locator("#cevap-dosyasi-secenekler")).toBeVisible();
  await mediaOption(page, group, name).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
}

/** Seçeneklerden "Dosya seç"e basar ve dosya penceresinde dosyayı seçer (pencere tek dosya alır). */
export async function chooseFile(page: Page, group: "Video" | "Ses kaydı", file: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await chooseOption(page, group, "Dosya seç");
  const dialog = await chooser;
  expect(dialog.isMultiple()).toBe(false);
  await dialog.setFiles(file);
}

export interface FetchedFile {
  status: number;
  type: string | null;
  /** Oynatıcının okuduğu süre (saniye). */
  duration: number;
  /** Dosyadaki üst bilgiler: başlık ("Deneme ...") ve konum (MP4'te "loci" ya da "©xyz" kutusu). */
  hasTitle: boolean;
  hasLocation: boolean;
  /** Oynatma bilgisi (moov) verinin (mdat) önünde: dosya baştan oynamaya başlar. */
  moovFirst: boolean;
  width: number;
  height: number;
  /** Dosyanın bayt sayısı. */
  size: number;
  /** Görüntü, deneme videosunu üreten ffmpeg'in (libx264) kodladığı akış: tarayıcıda yeniden kodlanmamış. */
  x264: boolean;
}

/** Oynatıcıya dosyayı yükletir, süresini okur ve dosyanın kendisini indirip üst bilgilere bakar. */
export function inspectMedia(locator: Locator): Promise<FetchedFile> {
  return locator.evaluate(async (element) => {
    const media = element as HTMLMediaElement;
    media.preload = "auto";
    media.load();
    await new Promise((resolve, reject) => {
      media.addEventListener("loadedmetadata", resolve, { once: true });
      media.addEventListener("error", () => reject(new Error(`dosya açılamadı: ${media.error?.message ?? ""}`)), {
        once: true,
      });
    });
    const response = await fetch(media.currentSrc);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder("latin1").decode(bytes);
    const video = media instanceof HTMLVideoElement ? media : null;
    return {
      status: response.status,
      type: response.headers.get("Content-Type"),
      duration: media.duration,
      hasTitle: text.includes("Deneme"),
      hasLocation: text.includes("+41.0082") || text.includes("loci") || text.includes("\u00a9xyz"),
      moovFirst: text.indexOf("moov") >= 0 && text.indexOf("moov") < text.indexOf("mdat"),
      width: video?.videoWidth ?? 0,
      height: video?.videoHeight ?? 0,
      size: bytes.length,
      x264: text.includes("x264 - core"),
    };
  });
}

/** Soru kartının alt satırları: soru (soran, sorduğu gün, fotoğraf) ve cevap (cevaplayan, gün, cevabın türü). */
export function cardLines(page: Page, text: string, project: string): Locator {
  return page
    .locator(".qa-card", { hasText: text })
    .filter({ hasText: project })
    .first()
    .locator(".qa-card__meta > span");
}
