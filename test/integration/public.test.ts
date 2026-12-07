import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, insertExam, publicForm } from "./helpers.ts";

const QUESTION = "Hocam, paragrafta ana düşünce ile yardımcı düşünceyi nasıl ayırt edebilirim?";

async function askForm(fields: Record<string, string> = {}): Promise<FormData> {
  return publicForm("soru", { sinav: "ales", soru: QUESTION, onay: "1", ...fields });
}

function trackingToken(html: string): string {
  const token = /\/soru-takip#([A-Za-z0-9_-]{43})/.exec(html)?.[1];
  if (!token) throw new Error("Takip bağlantısı bulunamadı.");
  return token;
}

describe("herkese açık sayfalar", () => {
  it("bütün sayfalar açılır ve güvenlik başlıklarını taşır", async () => {
    const browser = new Browser();
    for (const path of [
      "/",
      "/hakkimda",
      "/yayinlar",
      "/videolar",
      "/sorular",
      "/soru-sor",
      "/soru-takip",
      "/sorularim",
      "/iletisim",
      "/kvkk",
    ]) {
      const response = await browser.get(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Content-Type"), path).toContain("text/html");
      const csp = response.headers.get("Content-Security-Policy") ?? "";
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(response.headers.get("X-Content-Type-Options"), path).toBe("nosniff");
      expect(response.headers.get("X-Frame-Options"), path).toBe("DENY");
      expect(response.headers.get("Referrer-Policy"), path).toBeTruthy();
      const html = await response.text();
      expect(html, path).toMatch(/^<!DOCTYPE html>/);
      expect(html, path).toContain('<html lang="tr"');
    }
  });

  it("olmayan sayfa ve kayıt için Türkçe 404 döner", async () => {
    const browser = new Browser();
    for (const path of ["/olmayan-sayfa", "/yayinlar/olmayan-kitap", "/videolar/olmayan-video", "/sorular/999"]) {
      const response = await browser.get(path);
      expect(response.status, path).toBe(404);
      expect(await response.text(), path).toContain("Sayfa bulunamadı");
    }
  });

  it("canlı olmayan kopya dizine eklenmez; site haritası yayınlanır", async () => {
    const browser = new Browser();
    const robots = await (await browser.get("/robots.txt")).text();
    expect(robots).toContain("User-agent: *\nDisallow: /\n");
    const sitemap = await browser.get("/sitemap.xml");
    expect(sitemap.status).toBe(200);
    expect(await sitemap.text()).toContain("<loc>http://localhost:8787/</loc>");
  });
});

describe("soru sorma", () => {
  beforeEach(async () => {
    await freshDatabase();
    await insertExam();
  });

  it("fotoğraflı soru kaydedilir, takip edilir ve tekrar gönderim ikinci kayıt oluşturmaz", async () => {
    const browser = new Browser();
    expect((await browser.get("/soru-sor")).status).toBe(200);
    expect(browser.cookies.has("kb_cihaz")).toBe(true);

    const form = await askForm({ takma_ad: "Elif", eposta: "Ogrenci@Ornek.com" });
    form.append("fotograf", new File([fromBase64(JPEG_24x16)], "soru.jpg", { type: "image/jpeg" }));
    form.append("fotograf", new File([fromBase64(PNG_24x16)], "soru.png", { type: "image/png" }));
    const created = await browser.post("/soru-sor", form);
    const html = await created.text();
    expect(created.status, html.slice(0, 500)).toBe(201);
    expect(created.headers.get("Cache-Control")).toBe("no-store");
    const token = trackingToken(html);

    const question = await env.DB.prepare(
      "SELECT id, status, body, nickname, notify_enc, device_hash, ip_hash FROM questions",
    ).first<Record<string, string | number | null>>();
    expect(question?.status).toBe("pending");
    expect(question?.body).toBe(QUESTION);
    expect(question?.nickname).toBe("Elif");
    expect(String(question?.notify_enc)).toMatch(/^v1\./);
    expect(String(question?.notify_enc)).not.toContain("ornek");
    expect(question?.device_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(question?.ip_hash).toMatch(/^[0-9a-f]{64}$/);

    const images = await env.DB.prepare(
      "SELECT upload_key, media_key, is_public, content_type FROM question_images ORDER BY sort_order",
    ).all<{ upload_key: string; media_key: string | null; is_public: number; content_type: string }>();
    expect(images.results.map((image) => image.content_type)).toEqual(["image/jpeg", "image/png"]);
    for (const image of images.results) {
      expect(image.is_public).toBe(0);
      expect(image.media_key).toBeNull();
      expect(await env.UPLOADS.head(image.upload_key)).not.toBeNull();
    }

    // Öğretmene "yeni soru" bildirimi kuyruğa girer (yerelde gönderilmez, panelde okunur).
    const outbox = await env.DB.prepare("SELECT kind, status FROM email_outbox").all<{
      kind: string;
      status: string;
    }>();
    expect(outbox.results).toEqual([{ kind: "new_question", status: "stored" }]);

    // Aynı form yeniden gönderilirse (yenileme, çift tıklama) aynı takip bağlantısı döner.
    const again = await browser.post("/soru-sor", form);
    expect(again.status).toBe(200);
    expect(trackingToken(await again.text())).toBe(token);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(1);

    // Takip sayfası
    const trackForm = new FormData();
    trackForm.set("takip", token);
    const tracked = await browser.post("/soru-takip", trackForm);
    expect(tracked.status).toBe(200);
    expect(tracked.headers.get("Referrer-Policy")).toBe("same-origin");
    const trackedHtml = await tracked.text();
    expect(trackedHtml).toContain("Cevap bekliyor");
    expect(trackedHtml).toContain("paragrafta ana düşünce");

    // Kökenini gizleyen tarayıcı (Origin: null) aynı siteden gönderdiğini Sec-Fetch-Site ile bildirir: kabul edilir.
    const hidden = await browser.fetch("/soru-takip", {
      method: "POST",
      body: trackForm,
      headers: { Origin: "null", "Sec-Fetch-Site": "same-origin" },
    });
    expect(hidden.status).toBe(200);
    expect(await hidden.text()).toContain("Cevap bekliyor");
    const framed = await browser.fetch("/soru-takip", {
      method: "POST",
      body: trackForm,
      headers: { Origin: "null", "Sec-Fetch-Site": "cross-site" },
    });
    expect(framed.status).toBe(403);

    // Yanlış anahtar bir şey göstermez.
    const wrong = new FormData();
    wrong.set("takip", `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`);
    const notFound = await browser.post("/soru-takip", wrong);
    expect(await notFound.text()).not.toContain("paragrafta ana düşünce");
  });

  it("aynı cihazdan günlük sınır aşılamaz", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    for (let i = 0; i < 3; i++) {
      const response = await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (${i + 1})` }));
      expect(response.status).toBe(201);
    }
    const limited = await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (4)` }));
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Günlük soru sınırına ulaştın");
  });

  it("eksik ya da hatalı alanlar Türkçe hata mesajıyla geri döner", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    const form = await askForm({ soru: "kısa", sinav: "olmayan-sinav", eposta: "gecersiz@" });
    form.delete("onay");
    const response = await browser.post("/soru-sor", form);
    expect(response.status).toBe(422);
    const html = await response.text();
    expect(html).toContain('aria-invalid="true"');
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("uygunsuz ifade içeren soru kaydedilmez (yönetim panelinden eklenen kelimeler dahil)", async () => {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('moderation', ?)")
      .bind(JSON.stringify({ extraWords: ["+zırzop"] }))
      .run();
    const browser = new Browser();
    await browser.get("/soru-sor");
    for (const body of [`${QUESTION} Sen bir zırzopsun!`, `${QUESTION} Z I R Z O P`]) {
      const response = await browser.post("/soru-sor", await askForm({ soru: body }));
      expect(response.status, body).toBe(422);
      expect(await response.text()).toContain("uygunsuz bir ifade");
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("bot denetimleri: tuzak alan, çok hızlı gönderim ve başka siteden gönderim reddedilir", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    const trap = await askForm({ web_sitesi: "http://spam.example" });
    expect((await browser.post("/soru-sor", trap)).status).toBe(400);

    const fast = await askForm();
    const { createFormStamp } = await import("../../src/lib/csrf.ts");
    fast.set("damga", await createFormStamp(env.HASH_SECRET, "soru"));
    const fastResponse = await browser.post("/soru-sor", fast);
    expect(fastResponse.status).toBe(400);
    expect(await fastResponse.text()).toContain("Form çok hızlı gönderildi");

    const crossSite = await browser.post("/soru-sor", await askForm(), { origin: "https://evil.example" });
    expect(crossSite.status).toBe(403);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("resim olmayan dosya fotoğraf olarak kabul edilmez", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    const form = await askForm();
    form.append("fotograf", new File(["<svg onload=alert(1)>"], "soru.jpg", { type: "image/jpeg" }));
    const response = await browser.post("/soru-sor", form);
    expect(response.status).toBe(422);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});

describe("iletişim formu", () => {
  beforeEach(freshDatabase);

  it("mesaj kaydedilir ve öğretmene bildirim kuyruğa girer", async () => {
    const browser = new Browser();
    await browser.get("/iletisim");
    const form = await publicForm("iletisim", {
      ad: "Deniz Yılmaz",
      eposta: "deniz@ornek.com",
      telefon: "",
      mesaj: "Merhaba hocam, okulumuzda bir söyleşi düzenlemek istiyoruz.",
      onay: "1",
    });
    const response = await browser.post("/iletisim", form);
    const html = await response.text();
    expect([200, 201, 303], html.slice(0, 300)).toContain(response.status);
    const message = await env.DB.prepare("SELECT name, email, status FROM contact_messages").first();
    expect(message).toEqual({ name: "Deniz Yılmaz", email: "deniz@ornek.com", status: "new" });
    const outbox = await env.DB.prepare("SELECT kind FROM email_outbox").all<{ kind: string }>();
    expect(outbox.results.map((row) => row.kind)).toContain("contact_message");
  });
});
