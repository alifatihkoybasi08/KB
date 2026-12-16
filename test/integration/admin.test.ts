import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createFormStamp } from "../../src/lib/csrf.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { ADMIN_BODY_LIMIT } from "../../src/routes/admin/support.tsx";
import {
  Browser,
  chunkedBody,
  freshDatabase,
  hiddenValue,
  insertExam,
  publicForm,
  signedInAdmin,
  zeroBody,
} from "./helpers.ts";

beforeEach(freshDatabase);

describe("yönetim paneline giriş", () => {
  it("oturum açmadan hiçbir yönetim sayfası açılmaz", async () => {
    const browser = new Browser();
    for (const path of ["/yonetim", "/yonetim/sorular", "/yonetim/icerik/kitaplar", "/yonetim/ayarlar"]) {
      const response = await browser.get(path);
      expect(response.status, path).toBe(303);
      expect(response.headers.get("Location"), path).toBe("/yonetim/giris");
    }
  });

  it("yönetici listesinde olmayan adres giriş yapamaz", async () => {
    const browser = new Browser();
    const form = new FormData();
    form.set("eposta", "baskasi@ornek.com");
    form.set("_damga", await createFormStamp(env.HASH_SECRET, "dev-login"));
    const response = await browser.post("/yonetim/giris", form);
    expect(response.status).toBe(400);
    expect((await browser.get("/yonetim")).headers.get("Location")).toBe("/yonetim/giris");
  });

  it("deneme girişi yalnız yerel adreslerde açılır", async () => {
    // Geliştirme yapılandırması yanlışlıkla internete açık bir adrese yüklenmiş gibi.
    const remote = new Browser("203.0.113.10", "https://kadirbasar.example.workers.dev");
    expect((await remote.get("/yonetim/giris")).status).toBe(404);
    const form = new FormData();
    form.set("eposta", "hoca@demo.test");
    form.set("_damga", await createFormStamp(env.HASH_SECRET, "dev-login"));
    const login = await remote.post("/yonetim/giris", form);
    expect(login.status).toBe(404);
    expect(remote.cookies.size).toBe(0);
    expect((await remote.get("/yonetim")).status).toBe(403);

    // Yerelde alınmış geçerli bir deneme kimliği de dış adreste işe yaramaz.
    const local = await signedInAdmin();
    const copied = new Browser("203.0.113.10", "https://kadirbasar.example.workers.dev");
    for (const [name, value] of local.cookies) copied.cookies.set(name, value);
    expect((await copied.get("/yonetim")).status).toBe(403);

    // Yerel ağdaki bir adresten (ör. telefondan deneme) giriş ekranı açılır.
    expect((await new Browser("203.0.113.10", "http://192.168.1.20:8787").get("/yonetim/giris")).status).toBe(200);
  });

  it("ilk girişte iki adımlı doğrulama kurulur, kurtarma kodları bir kez gösterilir", async () => {
    const admin = await signedInAdmin();
    const dashboard = await admin.get("/yonetim");
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers.get("Cache-Control")).toBe("no-store");
    const row = await env.DB.prepare(
      "SELECT totp_enabled_at, totp_secret_enc, (SELECT COUNT(*) FROM admin_recovery_codes) AS codes FROM admins",
    ).first<{ totp_enabled_at: string | null; totp_secret_enc: string; codes: number }>();
    expect(row?.totp_enabled_at).toBeTruthy();
    expect(row?.totp_secret_enc).toMatch(/^v1\./);
    expect(row?.codes).toBe(10);
  });

  it("art arda yanlış kodda hesap geçici olarak kilitlenir", async () => {
    await signedInAdmin();
    const browser = new Browser("198.51.100.30");
    const loginPage = await (await browser.get("/yonetim/giris")).text();
    const login = new FormData();
    login.set("eposta", "hoca@demo.test");
    login.set("_damga", hiddenValue(loginPage, "_damga"));
    await browser.post("/yonetim/giris", login);
    const verifyPage = await (await browser.get("/yonetim/dogrulama")).text();
    let last: Response | null = null;
    for (let i = 0; i < 5; i++) {
      const form = new FormData();
      form.set("_csrf", hiddenValue(verifyPage, "_csrf"));
      form.set("sonra", "/yonetim");
      form.set("kod", "000000");
      last = await browser.post("/yonetim/dogrulama", form);
    }
    expect(last?.status).toBe(429);
    const admin = await env.DB.prepare("SELECT locked_until FROM admins").first<{ locked_until: string | null }>();
    expect(Date.parse(admin?.locked_until ?? "")).toBeGreaterThan(Date.now());
    expect((await browser.get("/yonetim")).status).toBe(303);
  });

  it("aynı anda gönderilen yanlış kodlar da beş deneme sınırını aşamaz (giriş ve ilk kurulum)", async () => {
    await signedInAdmin();
    const browser = new Browser("198.51.100.31");
    const loginPage = await (await browser.get("/yonetim/giris")).text();
    const login = new FormData();
    login.set("eposta", "hoca@demo.test");
    login.set("_damga", hiddenValue(loginPage, "_damga"));
    await browser.post("/yonetim/giris", login);
    const csrf = hiddenValue(await (await browser.get("/yonetim/dogrulama")).text(), "_csrf");
    const burst = async (client: Browser, path: string, csrfToken: string): Promise<number[]> => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => {
          const form = new FormData();
          form.set("_csrf", csrfToken);
          form.set("sonra", "/yonetim");
          form.set("kod", "000000");
          return client.post(path, form);
        }),
      );
      return responses.map((response) => response.status);
    };
    const attempts = async (email: string): Promise<number | undefined> =>
      (
        await env.DB.prepare("SELECT failed_attempts FROM admins WHERE email = ?")
          .bind(email)
          .first<{ failed_attempts: number }>()
      )?.failed_attempts;

    // Yirmi koddan yalnız beşi denenir (sayaç beşte durur); diğerleri kilide takılır.
    const statuses = await burst(browser, "/yonetim/dogrulama", csrf);
    expect(await attempts("hoca@demo.test")).toBe(5);
    expect(statuses.every((status) => status === 400 || status === 429)).toBe(true);
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(15);

    // İlk kurulumdaki kod denetimi de aynı sınıra bağlıdır.
    const second = new Browser("198.51.100.32");
    const secondLogin = new FormData();
    secondLogin.set("eposta", "yonetici@demo.test");
    secondLogin.set("_damga", hiddenValue(await (await second.get("/yonetim/giris")).text(), "_damga"));
    await second.post("/yonetim/giris", secondLogin);
    const enrollCsrf = hiddenValue(await (await second.get("/yonetim/dogrulama")).text(), "_csrf");
    const enrollStatuses = await burst(second, "/yonetim/dogrulama/kurulum", enrollCsrf);
    expect(await attempts("yonetici@demo.test")).toBe(5);
    expect(enrollStatuses.every((status) => status === 400 || status === 429)).toBe(true);
    expect(enrollStatuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(15);
  });

  it("panel formu Content-Length gelmese de okunur; sınırı aşan gövde reddedilir", async () => {
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim/ayarlar")).text();
    const formHtml = page.slice(page.indexOf('id="form-yorumlar"'));
    const fields = new URLSearchParams({
      _csrf: hiddenValue(page, "_csrf"),
      surum: /name="surum" value="([^"]*)"/.exec(formHtml)?.[1] ?? "",
      open: "1",
      closedMessage: "Parçalı gönderimle kaydedildi.",
      perDevicePerDay: "6",
      perIpPerDay: "25",
      notifyTeacher: "1",
    });
    // Güvenlik belirteci ara katmanda, alanlar rotada okunur: parçalı gövde ikisine de aynı formu verir.
    const saved = await admin.fetch("/yonetim/ayarlar/yorumlar", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: chunkedBody(fields.toString()),
    });
    expect(saved.status).toBe(303);
    const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'comments'").first<{ value: string }>();
    expect(JSON.parse(stored?.value ?? "{}")).toMatchObject({
      closedMessage: "Parçalı gönderimle kaydedildi.",
      perDevicePerDay: 6,
      perIpPerDay: 25,
    });

    const tooBig = await admin.fetch("/yonetim/ayarlar/yorumlar", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: zeroBody(ADMIN_BODY_LIMIT + 1),
    });
    expect(tooBig.status).toBe(413);
  });

  it("güvenlik belirteci olmadan ya da başka siteden işlem yapılamaz", async () => {
    const admin = await signedInAdmin();
    const form = new FormData();
    form.set("islem", "sil");
    expect((await admin.post("/yonetim/sorular/1", form)).status).toBe(403);
    const page = await (await admin.get("/yonetim/hesap")).text();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    expect((await admin.post("/yonetim/sorular/1", form, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("çıkış yapınca oturum kapanır", async () => {
    const admin = await signedInAdmin();
    const page = await (await admin.get("/yonetim")).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    const out = await admin.post("/yonetim/cikis", form);
    expect(out.status).toBe(303);
    expect((await admin.get("/yonetim")).status).toBe(303);
    const sessions = await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_sessions").first<{ n: number }>();
    expect(sessions?.n).toBe(0);
  });
});

describe("soruların cevaplanması", () => {
  it("cevaplanan soru yayınlanır, öğrenciye bildirim kuyruğa girer ve adresi silinir", async () => {
    const examId = await insertExam();
    const student = new Browser("203.0.113.40");
    await student.get("/soru-sor");
    const ask = await publicForm("soru", {
      sinav: "ales",
      soru: "Hocam, sözel mantık tablosunu hangi sırayla doldurmalıyım?",
      onay: "1",
      eposta: "ogrenci@ornek.com",
      takma_ad: "Mert",
    });
    const created = await student.post("/soru-sor", ask);
    expect(created.status).toBe(201);
    const token = /\/soru-takip#([A-Za-z0-9_-]{43})/.exec(await created.text())?.[1] ?? "";
    const question = await env.DB.prepare("SELECT id FROM questions").first<{ id: number }>();
    const id = question?.id ?? 0;

    const admin = await signedInAdmin();
    const editPage = await (await admin.get(`/yonetim/sorular/${id}`)).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(editPage, "_csrf"));
    form.set("surum", hiddenValue(editPage, "surum"));
    form.set("islem", "yayinla");
    form.set("public_body", "Hocam, sözel mantık tablosunu hangi sırayla doldurmalıyım?");
    form.set("nickname", "Mert");
    form.set("show_nickname", "1");
    form.set("exam_id", String(examId));
    form.set("answer_md", "Önce **kesin bilgileri**, sonra yasakları yerleştir.");
    const answered = await admin.post(`/yonetim/sorular/${id}`, form);
    expect(answered.status).toBe(303);

    const row = await env.DB.prepare(
      "SELECT status, slug, notify_enc, answered_by, published_at FROM questions WHERE id = ?",
    )
      .bind(id)
      .first<{ status: string; slug: string; notify_enc: string | null; answered_by: string; published_at: string }>();
    expect(row?.status).toBe("published");
    expect(row?.notify_enc).toBeNull();
    expect(row?.answered_by).toBe("hoca@demo.test");
    expect(row?.published_at).toBeTruthy();

    const outbox = await env.DB.prepare("SELECT kind, status, recipient_hint FROM email_outbox ORDER BY id").all();
    expect(outbox.results).toContainEqual({
      kind: "question_answered",
      status: "stored",
      recipient_hint: "o***@ornek.com",
    });

    const page = await new Browser().get(`/sorular/${id}-${row?.slug}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<strong>kesin bilgileri</strong>");
    expect(html).toContain("Mert");

    // Öğrenci takip bağlantısından cevabı görür.
    const track = new FormData();
    track.set("takip", token);
    expect(await (await student.post("/soru-takip", track)).text()).toContain("kesin bilgileri");

    // Aynı sürümle ikinci kez kaydetmek çakışma olarak reddedilir (başka sekmede eski sayfa).
    const stale = await admin.post(`/yonetim/sorular/${id}`, form);
    expect(stale.status).toBe(409);

    // İşlem kaydı cevaplanan soruya bağlantı verir; kayıt türleri Türkçe adlarıyla görünür.
    const log = await (await admin.get("/yonetim/kayitlar")).text();
    expect(log).toContain(`<a href="/yonetim/sorular/${id}">Soru #${id}</a>`);
    expect(log).toMatch(/Yönetici #\d+/);
    const entities = await env.DB.prepare("SELECT DISTINCT entity FROM audit_log ORDER BY entity").all();
    expect(entities.results).toEqual([{ entity: "admins" }, { entity: "questions" }]);
  });
});

describe("içerik düzenleme", () => {
  it("kitap eklenir; eski sayfadan yapılan ikinci kayıt çakışma olarak reddedilir", async () => {
    const examId = await insertExam();
    const admin = await signedInAdmin();
    const newPage = await (await admin.get("/yonetim/icerik/kitaplar/yeni")).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(newPage, "_csrf"));
    form.set("surum", "");
    form.set("title", "2028 ALES Türkçe Soru Bankası");
    form.set("slug", "2028-ales-turkce-soru-bankasi");
    form.set("publisher_id", "");
    form.set("edition_year", "2028");
    form.append("exams", String(examId));
    form.set("description_md", "Yeni baskı.");
    form.set("links_yazi_0", "Satın al");
    form.set("links_adres_0", "https://ornek.com/kitap");
    form.set("status", "published");
    form.set("sort_order", "0");
    const created = await admin.post("/yonetim/icerik/kitaplar/yeni", form);
    expect(created.status, await created.clone().text()).toBe(303);
    const location = created.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/yonetim\/icerik\/kitaplar\/\d+$/);

    const editPage = await (await admin.get(location)).text();
    const version = hiddenValue(editPage, "surum");
    const edit = new FormData();
    for (const [name, value] of form.entries()) edit.append(name, value);
    edit.set("surum", version);
    edit.set("title", "2028 ALES Türkçe Soru Bankası (2. baskı)");
    expect((await admin.post(location, edit)).status).toBe(303);

    edit.set("title", "Eski sekmeden yapılan değişiklik");
    const conflict = await admin.post(location, edit);
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).toContain("başka bir oturumda değiştirildi");

    const book = await env.DB.prepare("SELECT title FROM books").first<{ title: string }>();
    expect(book?.title).toBe("2028 ALES Türkçe Soru Bankası (2. baskı)");
    const links = await env.DB.prepare("SELECT COUNT(*) AS n FROM book_links").first<{ n: number }>();
    expect(links?.n).toBe(1);
    const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE entity = 'books' ORDER BY id").all();
    expect(audit.results.map((row) => row.action)).toEqual(["resource.create", "resource.update"]);

    const publicPage = await new Browser().get("/yayinlar/2028-ales-turkce-soru-bankasi");
    expect(publicPage.status).toBe(200);
    expect(await publicPage.text()).toContain("2. baskı");
  });

  it("aynı kısa adla ikinci kitap eklenemez", async () => {
    const admin = await signedInAdmin();
    const newPage = await (await admin.get("/yonetim/icerik/kitaplar/yeni")).text();
    const make = () => {
      const form = new FormData();
      form.set("_csrf", hiddenValue(newPage, "_csrf"));
      form.set("surum", "");
      form.set("title", "Aynı kitap");
      form.set("slug", "ayni-kitap");
      form.set("status", "draft");
      form.set("sort_order", "0");
      return form;
    };
    expect((await admin.post("/yonetim/icerik/kitaplar/yeni", make())).status).toBe(303);
    const duplicate = await admin.post("/yonetim/icerik/kitaplar/yeni", make());
    expect(duplicate.status).toBe(422);
    expect(await duplicate.text()).toContain("başka bir");
  });

  it("sınav ve konu açıklaması panelden yazılır, süzülen sayfada başlığın altında görünür; değişince önbellek yenilenir", async () => {
    const CACHED = { PUBLIC_CACHE_SECONDS: "120" };
    const admin = await signedInAdmin();
    admin.envOverride = CACHED;
    const visitor = new Browser();
    visitor.envOverride = CACHED;
    const asHtml = (text: string) =>
      text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
    const head = async (path: string) => {
      const response = await visitor.get(path);
      const html = await response.text();
      return {
        cache: response.headers.get("X-Cache"),
        title: /<h1>([^<]*)<\/h1>/.exec(html)?.[1],
        lead: /<p class="page-head__lead">([^<]*)<\/p>/.exec(html)?.[1],
        meta: /<meta name="description" content="([^"]*)"/.exec(html)?.[1],
      };
    };
    const save = async (path: string, fields: Record<string, string>) => {
      const page = await (await admin.get(path)).text();
      const form = new FormData();
      form.set("_csrf", hiddenValue(page, "_csrf"));
      form.set("surum", path.endsWith("/yeni") ? "" : hiddenValue(page, "surum"));
      for (const [name, value] of Object.entries({ sort_order: "0", is_active: "1", ...fields })) form.set(name, value);
      const response = await admin.post(path, form);
      expect(response.status, await response.clone().text()).toBe(303);
      return response.headers.get("Location") ?? "";
    };

    const exam = { name: "ALES", slug: "ales", description: "ALES'e hazırlananlar için soru bankası ve denemeler." };
    const examPath = await save("/yonetim/icerik/sinavlar/yeni", exam);
    expect(await head("/yayinlar?sinav=ales")).toEqual({
      cache: "MISS",
      title: "ALES kitapları",
      lead: asHtml(exam.description),
      meta: asHtml(exam.description),
    });
    expect((await head("/yayinlar?sinav=ales")).cache).toBe("HIT");
    // Sınav seçilmemişken genel kitap açıklaması görünür.
    expect((await head("/yayinlar")).lead).toBe(asHtml(DEFAULT_SETTINGS.home.booksIntro));
    // Açıklama silinince süzülen sayfanın önbellekteki kopyası silinir ve genel açıklama görünür.
    await save(examPath, { ...exam, description: "" });
    expect(await head("/yayinlar?sinav=ales")).toMatchObject({
      cache: "MISS",
      title: "ALES kitapları",
      lead: asHtml(DEFAULT_SETTINGS.home.booksIntro),
    });

    const topic = {
      name: "Paragraf",
      slug: "paragraf",
      description: "Ana düşünce, yardımcı düşünce ve paragraf oluşturma.",
    };
    const topicPath = await save("/yonetim/icerik/konular/yeni", topic);
    expect(await head("/videolar?konu=paragraf")).toEqual({
      cache: "MISS",
      title: "Paragraf videoları",
      lead: asHtml(topic.description),
      meta: asHtml(topic.description),
    });
    expect((await head("/videolar?konu=paragraf")).cache).toBe("HIT");
    expect(await head("/videolar")).toMatchObject({
      title: "Videolar",
      lead: asHtml(DEFAULT_SETTINGS.home.videosBandText),
    });
    await save(topicPath, { ...topic, description: "Paragrafın bütün soru tipleri." });
    expect(await head("/videolar?konu=paragraf")).toMatchObject({
      cache: "MISS",
      lead: "Paragrafın bütün soru tipleri.",
    });
  });
});

describe("öğrenci e-postaları kapalıyken (STUDENT_EMAIL=off)", () => {
  it("formda e-posta alanı olmaz, gönderilen adres saklanmaz, cevapta öğrenciye e-posta gitmez", async () => {
    const examId = await insertExam();
    // Ayar açıkken e-posta bırakmış bir öğrenci; ayar sonradan kapatılıyor.
    const earlier = new Browser("203.0.113.41");
    await earlier.get("/soru-sor");
    const first = await publicForm("soru", {
      sinav: "ales",
      soru: "Hocam, anlatım bozukluğu sorularında önce neye bakmalıyım?",
      onay: "1",
      eposta: "eski@ornek.com",
    });
    expect((await earlier.post("/soru-sor", first)).status).toBe(201);

    const student = new Browser("203.0.113.42");
    student.envOverride = { STUDENT_EMAIL: "off" };
    const askPage = await (await student.get("/soru-sor")).text();
    expect(askPage).not.toContain('name="eposta"');
    const second = await publicForm("soru", {
      sinav: "ales",
      soru: "Hocam, paragrafın yardımcı düşüncesini nasıl bulurum?",
      onay: "1",
      eposta: "yeni@ornek.com",
    });
    expect((await student.post("/soru-sor", second)).status).toBe(201);
    const rows = await env.DB.prepare("SELECT id, notify_enc IS NOT NULL AS wants FROM questions ORDER BY id").all<{
      id: number;
      wants: number;
    }>();
    expect(rows.results.map((row) => row.wants)).toEqual([1, 0]);

    // Haber bekleyen soru cevaplanınca adres, e-posta gönderilmeden silinir.
    const id = rows.results[0]?.id ?? 0;
    const admin = await signedInAdmin();
    admin.envOverride = { STUDENT_EMAIL: "off" };
    const editPage = await (await admin.get(`/yonetim/sorular/${id}`)).text();
    expect(editPage).toContain("öğrenci e-postaları kapalı olduğu için gönderilmeyecek");
    const form = new FormData();
    form.set("_csrf", hiddenValue(editPage, "_csrf"));
    form.set("surum", hiddenValue(editPage, "surum"));
    form.set("islem", "yayinla");
    form.set("public_body", "Hocam, anlatım bozukluğu sorularında önce neye bakmalıyım?");
    form.set("exam_id", String(examId));
    form.set("answer_md", "Önce cümlenin **öğelerini** bul.");
    expect((await admin.post(`/yonetim/sorular/${id}`, form)).status).toBe(303);

    const answered = await env.DB.prepare("SELECT status, notify_enc FROM questions WHERE id = ?")
      .bind(id)
      .first<{ status: string; notify_enc: string | null }>();
    expect(answered).toEqual({ status: "published", notify_enc: null });
    const studentMails = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'question_answered'",
    ).first<{ n: number }>();
    expect(studentMails?.n).toBe(0);
  });
});
