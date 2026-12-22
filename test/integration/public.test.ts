import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { PHOTO_DAY_FULL, PHOTO_SHARE_FULL } from "../../src/lib/visitor-photos.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { TURNSTILE_UNLOADED_TEXT } from "../../src/shared/turnstile.ts";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, chunkedBody, freshDatabase, insertExam, publicForm, signedInAdmin } from "./helpers.ts";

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
    // Bozuk yüzde kodlamalı görsel adresi hata (500) değil, bulunamayan adrestir.
    for (const path of ["/medya/%FF", "/medya/a%C3", "/medya/kapaklar/%E0%A4%A"]) {
      expect((await browser.get(path)).status, path).toBe(404);
    }
  });

  it("sonu eğik çizgili adres aynı sitede kalır: başka siteye yönlendirmez", async () => {
    const browser = new Browser();
    const cases: [string, string][] = [
      ["/yayinlar/", "/yayinlar"],
      ["/sorular/?sayfa=2", "/sorular?sayfa=2"],
      ["//example.com/", "/example.com"],
      ["///example.com//", "/example.com"],
      ["//example.com/yol/?a=1", "/example.com/yol?a=1"],
    ];
    for (const [path, location] of cases) {
      const response = await browser.get(path);
      expect(response.status, path).toBe(301);
      expect(response.headers.get("Location"), path).toBe(location);
    }
    const head = await browser.fetch("//example.com/", { method: "HEAD" });
    expect(head.headers.get("Location")).toBe("/example.com");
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

describe("gövde boyutu", () => {
  it("Content-Length gelmese de (parçalı gönderim) sınır aşılamaz; sınırın altındaki gövde okunur", async () => {
    const browser = new Browser();
    const remove = (body: string) =>
      browser.fetch("/yorum-takip/sil", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: chunkedBody(body),
      });
    // Takip formlarının sınırı 8 KB: 9 KB'lık parçalı gövde okunmadan reddedilir.
    expect((await remove(`takip=${"a".repeat(9 * 1024)}&silme_onayi=1`)).status).toBe(413);
    const small = await remove("takip=gecersiz&silme_onayi=1");
    expect(small.status).toBe(400);
    expect(await small.text()).toContain("Takip bağlantısı geçersiz.");

    // Durum ucu (JSON) da aynı kurala bağlıdır.
    const status = (body: string) =>
      browser.fetch("/api/sorular/durum", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: chunkedBody(body),
      });
    expect((await status(JSON.stringify({ tokens: ["a".repeat(9 * 1024)] }))).status).toBe(413);
    const ok = await status(JSON.stringify({ tokens: [] }));
    expect(ok.status).toBe(200);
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
    // Cihaz ve bağlantı özeti soruda tutulmaz; yalnız günlük sınırın kaydında (iki gün) durur.
    expect(question?.device_hash).toBeNull();
    expect(question?.ip_hash).toBeNull();
    const log = await env.DB.prepare("SELECT kind, device_hash, ip_hash FROM submission_log").all<{
      kind: string;
      device_hash: string | null;
      ip_hash: string | null;
    }>();
    expect(log.results).toHaveLength(1);
    expect(log.results[0]?.kind).toBe("question");
    expect(log.results[0]?.device_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(log.results[0]?.ip_hash).toMatch(/^[0-9a-f]{64}$/);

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
    expect(notFound.status).toBe(404);
    const notFoundText = await notFound.text();
    expect(notFoundText).not.toContain("paragrafta ana düşünce");
    expect(notFoundText).toContain("Bu bağlantıyla eşleşen bir soru bulamadım.");

    // Boş (ya da yalnız boşluk) gönderilen kutu "bulamadım" demez; bağlantının yapıştırılmasını ister.
    const blank = new FormData();
    blank.set("takip", "   ");
    const empty = await browser.post("/soru-takip", blank);
    expect(empty.status).toBe(400);
    const emptyText = await empty.text();
    expect(emptyText).toContain("Takip bağlantını ya da kodunu yapıştır.");
    expect(emptyText).not.toContain("eşleşen");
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

  it("aynı anda gönderilen sorular günlük sınırı birlikte aşamaz; reddedilenlerin fotoğrafları silinir", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    const forms = await Promise.all(
      Array.from({ length: 6 }, async (_, i) => {
        const form = await askForm({ soru: `${QUESTION} (${i + 1})` });
        form.append("fotograf", new File([fromBase64(JPEG_24x16)], "soru.jpg", { type: "image/jpeg" }));
        return form;
      }),
    );
    const responses = await Promise.all(forms.map((form) => browser.post("/soru-sor", form)));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 201, 201, 429, 429, 429]);
    for (const response of responses.filter((item) => item.status === 429)) {
      expect(await response.text()).toContain("Bir günde en çok 3 soru gönderebilirsin");
    }
    const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;
    expect(await count("SELECT COUNT(*) AS n FROM questions")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM submission_log")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM question_images")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_question'")).toBe(3);
    // Yazılmayan soruların fotoğrafları depodan ve silinecekler listesinden hemen silinir.
    expect((await env.UPLOADS.list({ prefix: "sorular/" })).objects).toHaveLength(3);
    expect(await count("SELECT COUNT(*) AS n FROM storage_trash")).toBe(0);

    // Bağlantı (IP) sınırı da aynı anda gelen gönderimlerde aşılmaz: ayrı cihazlar, aynı ağ.
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('questions', ?)")
      .bind(JSON.stringify({ perIpPerDay: 5 }))
      .run();
    const network = await Promise.all(
      Array.from({ length: 4 }, async (_, i) => {
        const visitor = new Browser();
        await visitor.get("/soru-sor");
        return visitor.post("/soru-sor", await askForm({ soru: `${QUESTION} (ağ ${i + 1})` }));
      }),
    );
    expect(network.map((response) => response.status).sort()).toEqual([201, 201, 429, 429]);
    for (const response of network.filter((item) => item.status === 429)) {
      expect(await response.text()).toContain("Bu internet bağlantısından bugün çok sayıda soru gönderildi");
    }
    expect(await count("SELECT COUNT(*) AS n FROM questions")).toBe(5);
  });

  it("çerez göndermemek cihaz sınırını kaldırmaz: çerezsiz gönderimler bağlantı başına tek cihaz sayılır", async () => {
    const LIMIT_TEXT = "Tarayıcında çerezler kapalı görünüyor";
    // Her gönderim yeni bir tarayıcıdan, cihaz çerezi olmadan gelir (çerezleri kapalı tarayıcı ya da bir program).
    const cookieless = async (soru: string, ip = "203.0.113.10") => {
      const browser = new Browser(ip);
      return { browser, response: await browser.post("/soru-sor", await askForm({ soru })) };
    };
    for (let i = 0; i < 3; i++) {
      expect((await cookieless(`${QUESTION} (${i + 1})`)).response.status).toBe(201);
    }
    const refused = await cookieless(`${QUESTION} (4)`);
    expect(refused.response.status).toBe(429);
    const html = await refused.response.text();
    expect(html).toContain("Günlük soru sınırına ulaştın");
    expect(html).toContain(LIMIT_TEXT);
    // Yazdığı soru formda durur.
    expect(html).toContain(`${QUESTION} (4)`);
    const log = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COUNT(device_hash) AS devices, COUNT(DISTINCT ip_hash) AS networks FROM submission_log",
    ).first<{ n: number; devices: number; networks: number }>();
    expect(log).toEqual({ n: 3, devices: 0, networks: 1 });

    // Uyarıyla birlikte çerez de yazılır: çerezleri açık tarayıcı aynı soruyu hemen gönderebilir.
    expect(refused.browser.cookies.has("kb_cihaz")).toBe(true);
    const retried = await refused.browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (4)` }));
    expect(retried.status).toBe(201);

    // Aynı ağdaki çerezli ziyaretçi ve başka ağdaki çerezsiz ziyaretçi etkilenmez.
    const visitor = new Browser();
    await visitor.get("/soru-sor");
    expect((await visitor.post("/soru-sor", await askForm({ soru: `${QUESTION} (çerezli)` }))).status).toBe(201);
    expect((await cookieless(`${QUESTION} (başka ağ)`, "203.0.113.11")).response.status).toBe(201);

    // Çerezli gönderimler çerezsizlerin sayısını doldurmaz: yalnız çerezsizler sayılır.
    await env.DB.prepare("DELETE FROM submission_log WHERE device_hash IS NULL").run();
    expect((await cookieless(`${QUESTION} (yeniden)`)).response.status).toBe(201);
  });

  it("çerezsiz sorular aynı anda gönderilince de sınırı birlikte aşamaz", async () => {
    const forms = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        const form = await askForm({ soru: `${QUESTION} (${i + 1})` });
        form.append("fotograf", new File([fromBase64(JPEG_24x16)], "soru.jpg", { type: "image/jpeg" }));
        return form;
      }),
    );
    const responses = await Promise.all(forms.map((form) => new Browser().post("/soru-sor", form)));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 201, 201, 429, 429]);
    for (const response of responses.filter((item) => item.status === 429)) {
      expect(await response.text()).toContain("Tarayıcında çerezler kapalı görünüyor");
    }
    const questions = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(questions?.n).toBe(3);
    expect((await env.UPLOADS.list({ prefix: "sorular/" })).objects).toHaveLength(3);
  });

  it("aynı soru iki kez gönderilip ikincisi sınıra takılsa da tek kayıt ve tek e-posta olur", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    for (let i = 0; i < 2; i++) {
      expect((await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (${i + 1})` }))).status).toBe(201);
    }
    // Üçüncü (son hakkı) soru çift tıklamayla aynı anda iki kez gider: biri kaydedilir, diğeri aynı takip bağlantısını
    // görür; sınır mesajı, ikinci kayıt ya da ikinci e-posta olmaz.
    const form = await askForm({ soru: `${QUESTION} (3)` });
    const [first, second] = await Promise.all([browser.post("/soru-sor", form), browser.post("/soru-sor", form)]);
    expect([first?.status, second?.status].sort()).toEqual([200, 201]);
    const [firstHtml, secondHtml] = [await first?.text(), await second?.text()];
    expect(trackingToken(firstHtml ?? "")).toBe(trackingToken(secondHtml ?? ""));
    const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;
    expect(await count("SELECT COUNT(*) AS n FROM questions")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM submission_log")).toBe(3);
    expect(await count("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_question'")).toBe(3);
  });

  it("silinen soru da günlük sınıra sayılır; sınırın kaydı iki gün sonra silinir", async () => {
    const browser = new Browser();
    await browser.get("/soru-sor");
    const tokens: string[] = [];
    for (let i = 0; i < 3; i++) {
      const response = await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (${i + 1})` }));
      expect(response.status).toBe(201);
      tokens.push(trackingToken(await response.text()));
    }
    const newQuestionMails = async () =>
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_question' AND question_id IS NOT NULL",
        ).first<{ n: number }>()
      )?.n;
    // Hocaya giden "yeni soru" e-postaları sorulara bağlıdır.
    expect(await newQuestionMails()).toBe(3);
    // Soran kişi sorularını takip bağlantısıyla siler: sınır silinenleri de saydığı için yeniden gönderemez.
    for (const token of tokens) {
      const remove = new FormData();
      remove.set("takip", token);
      remove.set("silme_onayi", "1");
      expect((await browser.post("/soru-takip/sil", remove)).status).toBe(200);
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(count?.n).toBe(0);
    // Silinen soruların gönderilmemiş e-postaları da silinir; reddedilen gönderim yeni e-posta doğurmaz.
    const allMails = await env.DB.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_question'").first<{
      n: number;
    }>();
    expect(allMails?.n).toBe(0);
    const again = await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (yeniden)` }));
    expect(again.status).toBe(429);
    expect(await newQuestionMails()).toBe(0);

    // Kayıt yalnız son 24 saat için sayılır; iki günden eskisi bakım göreviyle silinir.
    const day = 24 * 60 * 60 * 1000;
    await env.DB.prepare("UPDATE submission_log SET created_at = ?")
      .bind(new Date(Date.now() - 3 * day).toISOString())
      .run();
    expect((await runRetention(env)).submissionLog).toBe(3);
    expect((await browser.post("/soru-sor", await askForm({ soru: `${QUESTION} (ertesi gün)` }))).status).toBe(201);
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

  it("aynı anda gönderilen mesajlar bağlantının günlük sınırını birlikte aşamaz", async () => {
    const browser = new Browser();
    await browser.get("/iletisim");
    const message = (i: number) =>
      publicForm("iletisim", {
        ad: "Deniz Yılmaz",
        eposta: "deniz@ornek.com",
        telefon: "",
        mesaj: `Merhaba hocam, okulumuzda bir söyleşi düzenlemek istiyoruz (${i}).`,
        onay: "1",
      });
    const forms = await Promise.all(Array.from({ length: 8 }, (_, i) => message(i + 1)));
    const responses = await Promise.all(forms.map((form) => browser.post("/iletisim", form)));
    // Varsayılan sınır günde 5 mesaj.
    expect(responses.map((response) => response.status).sort()).toEqual([303, 303, 303, 303, 303, 429, 429, 429]);
    const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;
    expect(await count("SELECT COUNT(*) AS n FROM contact_messages")).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'contact_message'")).toBe(5);

    // Sınır dolduktan sonra aynı form ikinci kez gelirse (çift tıklama) kaydedilmiş mesaj yine "gönderildi" görünür,
    // kaydedilmeyen yine sınıra takılır; ikinci kayıt ya da ikinci e-posta olmaz.
    const again: number[] = [];
    for (const form of forms) again.push((await browser.post("/iletisim", form)).status);
    expect(again.sort()).toEqual([303, 303, 303, 303, 303, 429, 429, 429]);
    expect(await count("SELECT COUNT(*) AS n FROM contact_messages")).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'contact_message'")).toBe(5);
  });

  it("doğrulama kutusu hiç yüklenmediyse bunu söyler; kutu yüklenip onaylanmadıysa beklemesini ister", async () => {
    const browser = new Browser();
    browser.envOverride = { TURNSTILE_MODE: "test" };
    const page = await (await browser.get("/iletisim")).text();
    expect(page).toContain('class="cf-turnstile"');
    const fields = {
      ad: "Deniz Yılmaz",
      eposta: "deniz@ornek.com",
      telefon: "",
      mesaj: "Merhaba hocam, okulumuzda bir söyleşi düzenlemek istiyoruz.",
      onay: "1",
    };
    // Kutu yüklenince formda cf-turnstile-response alanı oluşur; alan hiç yoksa kutu yüklenmemiştir.
    const absent = await browser.post("/iletisim", await publicForm("iletisim", fields));
    expect(absent.status).toBe(400);
    const absentHtml = await absent.text();
    expect(absentHtml).toContain(`<p class="field__error">${TURNSTILE_UNLOADED_TEXT}</p>`);
    expect(absentHtml).not.toContain("Kutucuğun onaylanmasını bekleyip");

    const unconfirmed = await publicForm("iletisim", fields);
    unconfirmed.set("cf-turnstile-response", "");
    const missing = await browser.post("/iletisim", unconfirmed);
    expect(missing.status).toBe(400);
    const missingHtml = await missing.text();
    expect(missingHtml).toContain("Doğrulama tamamlanamadı. Kutucuğun onaylanmasını bekleyip tekrar gönderin.");
    expect(missingHtml).not.toContain(TURNSTILE_UNLOADED_TEXT);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_messages").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});

describe("ziyaretçi fotoğraflarının payı ve günlük sınırı", () => {
  beforeEach(async () => {
    await freshDatabase();
    await insertExam();
  });

  const today = () => new Date().toISOString().slice(0, 10);

  async function photoBytes(): Promise<Record<string, number>> {
    const rows = await env.DB.prepare("SELECT period, bytes FROM visitor_photo_bytes").all<{
      period: string;
      bytes: number;
    }>();
    return Object.fromEntries(rows.results.map((row) => [row.period, row.bytes]));
  }

  async function askWithPhoto(browser: Browser, text = QUESTION): Promise<Response> {
    const form = await askForm({ soru: text });
    form.append("fotograf", new File([fromBase64(JPEG_24x16)], "soru.jpg", { type: "image/jpeg" }));
    form.append("fotograf", new File([fromBase64(PNG_24x16)], "soru.png", { type: "image/png" }));
    return browser.post("/soru-sor", form);
  }

  it("fotoğraflar paya ve günlük sayıya eklenir; soru silinince pay boşalır, günlük sayı kalır", async () => {
    const browser = new Browser();
    const created = await askWithPhoto(browser);
    const html = await created.text();
    expect(created.status, html.slice(0, 300)).toBe(201);
    const stored = await env.DB.prepare("SELECT SUM(byte_size) AS n FROM question_images").first<{ n: number }>();
    const size = stored?.n ?? 0;
    expect(size).toBeGreaterThan(0);
    expect(await photoBytes()).toEqual({ all: size, [today()]: size });

    // Panelde depo dökümünde ziyaretçi fotoğrafları ayrılan alanla birlikte görünür.
    const admin = await signedInAdmin();
    const media = await (await admin.get("/yonetim/videolar")).text();
    expect(media).toMatch(
      /<dt>Ziyaretçi fotoğrafları<\/dt>\s*<dd data-visitor-photos="true">[^<]*\(ayrılan alan: 2 GB\)<\/dd>/,
    );
    expect(media).not.toContain("data-photo-share-note");

    const remove = new FormData();
    remove.set("takip", trackingToken(html));
    remove.set("silme_onayi", "1");
    expect((await browser.post("/soru-takip/sil", remove)).status).toBe(200);
    expect(await photoBytes()).toEqual({ all: 0, [today()]: size });

    // Günlük satır ertesi gün bakım göreviyle silinir; toplam satırı kalır.
    await env.DB.prepare("UPDATE visitor_photo_bytes SET period = '2000-01-01' WHERE period <> 'all'").run();
    const summary = await runRetention(env);
    expect(summary.photoDayBytes).toBe(1);
    expect(await photoBytes()).toEqual({ all: 0 });
  });

  it("ayrılan alan doluysa fotoğraflı soru kaydedilmez; fotoğrafsız soru gönderilir", async () => {
    await env.DB.prepare("UPDATE visitor_photo_bytes SET bytes = ? WHERE period = 'all'")
      .bind(2000 * 1000 * 1000)
      .run();
    const browser = new Browser();
    const refused = await askWithPhoto(browser);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain(PHOTO_SHARE_FULL);
    const questions = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(questions?.n).toBe(0);
    expect((await env.UPLOADS.list({ prefix: "sorular/" })).objects).toHaveLength(0);

    const plain = await browser.post("/soru-sor", await askForm());
    expect(plain.status).toBe(201);

    // Panel uyarır: ziyaretçiler fotoğraf ekleyemiyor.
    const admin = await signedInAdmin();
    const media = await (await admin.get("/yonetim/videolar")).text();
    expect(media).toContain("Ziyaretçi fotoğraflarına ayrılan alan dolu");
  });

  it("alan ve günlük sınır panelden ayarlanır (Ayarlar → Soru alma); 0 MB fotoğraf almaz", async () => {
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/ayarlar")).text();
    const formHtml = page.slice(page.indexOf('id="form-sorular"'));
    expect(formHtml).toMatch(/name="photoShareMb"[^>]*value="2000"|value="2000"[^>]*name="photoShareMb"/);
    expect(formHtml).toMatch(/name="photoDailyMb"[^>]*value="200"|value="200"[^>]*name="photoDailyMb"/);
    expect(formHtml).toContain("Ziyaretçi fotoğraflarına ayrılan alan (MB)");
    const save = async (share: string, daily: string) => {
      const form = new FormData();
      form.set("_csrf", /name="_csrf" value="([^"]*)"/.exec(page)?.[1] ?? "");
      form.set("surum", /name="surum" value="([^"]*)"/.exec(formHtml)?.[1] ?? "");
      form.set("open", "1");
      form.set("closedMessage", "Kısa bir ara.");
      form.set("perDevicePerDay", "3");
      form.set("perIpPerDay", "10");
      form.set("photoShareMb", share);
      form.set("photoDailyMb", daily);
      form.set("notifyTeacher", "1");
      form.set("showAskedDate", "1");
      return admin.post("/yonetim/ayarlar/sorular", form);
    };
    // Sınırların dışındaki değer kaydedilmez.
    expect((await save("8001", "200")).status).toBe(422);
    expect((await save("0", "200")).status).toBe(303);
    const refused = await askWithPhoto(new Browser());
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain(PHOTO_SHARE_FULL);
  });

  it("aynı anda gönderilen fotoğraflı sorular ayrılan alanı birlikte aşamaz", async () => {
    // Bir sorunun fotoğraflarının boyutu ölçülür, sonra alanda bir buçuk soruluk yer bırakılır.
    const first = await askWithPhoto(new Browser());
    expect(first.status).toBe(201);
    const size = (await photoBytes()).all ?? 0;
    expect(size).toBeGreaterThan(0);
    await env.DB.prepare("UPDATE visitor_photo_bytes SET bytes = ? WHERE period = 'all'")
      .bind(2000 * 1000 * 1000 - Math.floor(size * 1.5))
      .run();
    const responses = await Promise.all(
      Array.from({ length: 3 }, (_, i) => askWithPhoto(new Browser(), `${QUESTION} (${i + 1})`)),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([201, 422, 422]);
    for (const response of responses.filter((item) => item.status === 422)) {
      expect(await response.text()).toContain(PHOTO_SHARE_FULL);
    }
    expect((await photoBytes()).all).toBe(2000 * 1000 * 1000 - Math.floor(size * 1.5) + size);
    // İlk soru ve alana sığan soru: iki sorunun fotoğrafları depoda kalır, reddedilenlerinki silinir.
    expect((await env.UPLOADS.list({ prefix: "sorular/" })).objects).toHaveLength(4);
    const trash = await env.DB.prepare("SELECT COUNT(*) AS n FROM storage_trash").first<{ n: number }>();
    expect(trash?.n).toBe(0);
  });

  it("bugün yüklenen fotoğraflar günlük sınırdaysa fotoğraflı soru kaydedilmez", async () => {
    await env.DB.prepare("INSERT INTO visitor_photo_bytes (period, bytes) VALUES (?, ?)")
      .bind(today(), 200 * 1000 * 1000 - 100)
      .run();
    const refused = await askWithPhoto(new Browser());
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain(PHOTO_DAY_FULL);
    expect((await photoBytes())[today()]).toBe(200 * 1000 * 1000 - 100);
  });
});
