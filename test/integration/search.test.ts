// Arama: D1'de bir LIKE deseni en çok 50 bayt olabilir. Uzun bir sözcükle arama hata (500) vermez; desen kısaltılır
// ve uzun sözcüğü içeren kayıt yine bulunur. Sitede ve paneldeki bütün aramalar aynı yoldan geçer (likePattern).
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { Browser, freshDatabase, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const LONG_A = "a".repeat(60);
/** Türkçe harf 2 bayttır: 25 harf, iki "%" ile 52 bayt. */
const LONG_SH = "ş".repeat(25);
/** Kaçırılan karakterler desende iki bayt tutar. */
const LONG_ESCAPED = `${"%".repeat(30)}${"_".repeat(30)}`;
const CYRILLIC = "ж".repeat(30);

const TEXT = `Uzun sözcük ${"a".repeat(70)} ${"ş".repeat(30)}`;

async function seed(): Promise<{ question: number; comment: number }> {
  const question = await env.DB.prepare(
    `INSERT INTO questions (status, body, public_body, slug, answer_md, search_text, tracking_hash, idempotency_key,
                            consent_version, answered_at, published_at)
     VALUES ('published', ?1, ?1, 'uzun-sozcuk', 'Cevap.', ?2, ?3, 'arama-sorusu', '2026-12-08', ?4, ?4)
     RETURNING id`,
  )
    .bind(TEXT, `uzun sozcuk ${"a".repeat(70)} ${"s".repeat(30)}`, "a".repeat(64), new Date().toISOString())
    .first<{ id: number }>();
  const comment = await env.DB.prepare(
    `INSERT INTO question_comments (question_id, status, body, tracking_hash, idempotency_key, consent_version)
     VALUES (?, 'pending', ?, ?, 'arama-yorumu', '2026-12-13') RETURNING id`,
  )
    .bind(question?.id ?? 0, TEXT, "b".repeat(64))
    .first<{ id: number }>();
  await env.DB.prepare("INSERT INTO books (slug, title, status) VALUES ('uzun-kitap', ?, 'published')")
    .bind(TEXT)
    .run();
  return { question: question?.id ?? 0, comment: comment?.id ?? 0 };
}

describe("uzun sözcükle arama", () => {
  it("sitede hata vermez, uzun sözcüğü içeren soruyu bulur", async () => {
    const { question } = await seed();
    const link = `/sorular/${question}-uzun-sozcuk`;
    const browser = new Browser();
    // Sitede arama Türkçe harfleri sadeleştirir ("ş" → "s"); Kiril harfleri kalır, sözcükte de geçmez.
    for (const [term, found] of [
      [LONG_A, true],
      [LONG_SH, true],
      [CYRILLIC, false],
    ] as const) {
      const response = await browser.get(`/sorular?ara=${encodeURIComponent(term)}`);
      expect(response.status, term).toBe(200);
      expect((await response.text()).includes(link), term).toBe(found);
    }
    // Yalnız işaretlerden oluşan arama sadeleşince boş kalır: hata vermez.
    expect((await browser.get(`/sorular?ara=${encodeURIComponent(LONG_ESCAPED)}`)).status).toBe(200);
  });

  it("panelin listelerinde hata vermez, kaydı bulur", async () => {
    const { question, comment } = await seed();
    const admin = await signedInAdmin();
    const lists = [
      ["/yonetim/sorular?durum=hepsi&ara=", `href="/yonetim/sorular/${question}"`],
      ["/yonetim/yorumlar?durum=hepsi&ara=", `href="/yonetim/yorumlar/${comment}"`],
      ["/yonetim/icerik/kitaplar?ara=", "Uzun sözcük"],
    ] as const;
    for (const [path, mark] of lists) {
      for (const [term, found] of [
        [LONG_A, true],
        [LONG_SH, true],
        [LONG_ESCAPED, false],
        [CYRILLIC, false],
      ] as const) {
        const response = await admin.get(`${path}${encodeURIComponent(term)}`);
        expect(response.status, `${path}${term}`).toBe(200);
        expect((await response.text()).includes(mark), `${path}${term}`).toBe(found);
      }
    }
    // Ders notları ve öteki içerik listeleri aynı aramayı kullanır.
    expect((await admin.get(`/yonetim/icerik/ders-notlari?ara=${LONG_A}`)).status).toBe(200);
  });
});

/** Panel listesinin sekmelerindeki sayılar: sekmenin adı → sayısı (sayısı olmayan sekme yazılmaz). */
function tabCounts(html: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const match of html.matchAll(/>([^<>]+)<span class="badge">(\d+)<\/span><\/a>/g)) {
    counts[(match[1] ?? "").trim()] = Number(match[2]);
  }
  return counts;
}

describe("panel listelerinde sekme sayıları", () => {
  it("arama yapılınca sekmelerin sayıları da aramaya uyan kayıtları sayar", async () => {
    await seed();
    await env.DB.prepare(
      `INSERT INTO questions (status, body, tracking_hash, idempotency_key, consent_version)
       VALUES ('pending', 'Fiilimsiler hangi durumlarda yüklem olur?', ?, 'sekme-sorusu', '2026-12-08')`,
    )
      .bind("c".repeat(64))
      .run();
    const admin = await signedInAdmin();

    const all = await (await admin.get("/yonetim/sorular?durum=hepsi")).text();
    expect(tabCounts(all)).toEqual({ Bekleyen: 1, Yayında: 1, Hepsi: 2 });
    const found = await (await admin.get("/yonetim/sorular?durum=hepsi&ara=fiilimsi")).text();
    expect(tabCounts(found)).toEqual({ Bekleyen: 1, Hepsi: 1 });
    const none = await (await admin.get("/yonetim/sorular?durum=hepsi&ara=zzz")).text();
    expect(tabCounts(none)).toEqual({ Hepsi: 0 });
    expect(none).toContain("Bu bölümde aramaya uyan soru yok.");
    // Sekme bağlantıları aramayı taşır.
    expect(found).toContain('href="/yonetim/sorular?durum=pending&amp;ara=fiilimsi"');

    // Yorumlar da aynı kuralla.
    expect(tabCounts(await (await admin.get("/yonetim/yorumlar?durum=hepsi&ara=zzz")).text())).toEqual({ Hepsi: 0 });
    expect(tabCounts(await (await admin.get("/yonetim/yorumlar?durum=hepsi&ara=uzun")).text())).toEqual({
      Bekleyen: 1,
      Hepsi: 1,
    });
    expect(await (await admin.get("/yonetim/yorumlar?durum=hepsi&ara=zzz")).text()).toContain(
      "Bu bölümde aramaya uyan yorum yok.",
    );
  });
});
