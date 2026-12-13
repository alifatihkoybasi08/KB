// Depo (R2) ile veritabanının tutarlılığı: soru ve çözüm fotoğrafları hiçbir akışta sahipsiz kalmaz, veritabanı da
// hiçbir anda depoda olmayan bir dosyayı göstermez (src/lib/storage.ts).
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { purgeDue, reserve, WRITE_GRACE_MS } from "../../src/lib/storage.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, publicForm, signedInAdmin } from "./helpers.ts";

const QUESTION = "Hocam, paragrafta ana düşünce ile yardımcı düşünceyi nasıl ayırt edebilirim?";

beforeEach(async () => {
  await freshDatabase();
  await insertExam();
});

interface ImageRow {
  id: number;
  kind: "question" | "answer";
  upload_key: string;
  media_key: string | null;
}

function jpeg(name = "soru.jpg"): File {
  return new File([fromBase64(JPEG_24x16)], name, { type: "image/jpeg" });
}

async function ask(files: File[]): Promise<{ id: number; token: string; student: Browser }> {
  const student = new Browser("203.0.113.50");
  await student.get("/soru-sor");
  const form = await publicForm("soru", { sinav: "ales", soru: QUESTION, onay: "1" });
  for (const file of files) form.append("fotograf", file);
  const created = await student.post("/soru-sor", form);
  const html = await created.text();
  expect(created.status, html.slice(0, 300)).toBe(201);
  const token = /\/soru-takip#([A-Za-z0-9_-]{43})/.exec(html)?.[1] ?? "";
  const row = await env.DB.prepare("SELECT id FROM questions ORDER BY id DESC").first<{ id: number }>();
  return { id: row?.id ?? 0, token, student };
}

async function images(questionId: number): Promise<ImageRow[]> {
  const rows = await env.DB.prepare(
    "SELECT id, kind, upload_key, media_key FROM question_images WHERE question_id = ? ORDER BY kind DESC, sort_order, id",
  )
    .bind(questionId)
    .all<ImageRow>();
  return rows.results;
}

/** Sorunun düzenleme sayfasındaki formun (o anki sürümüyle) doldurulmuş hâli. */
async function answerForm(admin: Browser, id: number, action: string): Promise<FormData> {
  const page = await (await admin.get(`/yonetim/sorular/${id}`)).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", hiddenValue(page, "surum"));
  form.set("islem", action);
  form.set("public_body", QUESTION);
  form.set("nickname", "");
  form.set("exam_id", "");
  form.set("answer_md", "Ana düşünce paragrafın bütününe yayılır; yardımcı düşünceler onu destekler.");
  return form;
}

async function simpleAction(admin: Browser, id: number, action: "kaldir" | "sil" | "spam"): Promise<Response> {
  const page = await (await admin.get(`/yonetim/sorular/${id}`)).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("islem", action);
  return admin.post(`/yonetim/sorular/${id}`, form);
}

async function trashCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM storage_trash").first<{ n: number }>();
  return row?.n ?? 0;
}

async function listKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  return (await bucket.list({ prefix })).objects.map((object) => object.key);
}

async function exists(bucket: R2Bucket, key: string | null): Promise<boolean> {
  return key !== null && (await bucket.head(key)) !== null;
}

describe("soru fotoğrafları ve depo", () => {
  it("aynı fotoğraf iki kez yüklense de soru yayınlanır; her satırın ayrı açık kopyası olur", async () => {
    const { id } = await ask([jpeg("bir.jpg"), jpeg("iki.jpg")]);
    const admin = await signedInAdmin();
    const form = await answerForm(admin, id, "yayinla");
    for (const image of await images(id)) form.append("acik_fotograf", String(image.id));
    form.append("cevap_fotograf", new File([fromBase64(PNG_24x16)], "cozum.png", { type: "image/png" }));
    const response = await admin.post(`/yonetim/sorular/${id}`, form);
    expect(response.status, await response.clone().text()).toBe(303);

    const rows = await images(id);
    expect(rows.map((row) => row.kind)).toEqual(["question", "question", "answer"]);
    const mediaKeys = rows.map((row) => row.media_key);
    expect(new Set(mediaKeys).size).toBe(3);
    for (const row of rows) {
      expect(row.media_key).toMatch(/^sorular\/\d{4}\/\d{2}\/[0-9a-f]{32}\.(jpg|png)$/);
      expect(await exists(env.MEDIA, row.media_key)).toBe(true);
      expect(await exists(env.UPLOADS, row.upload_key)).toBe(true);
    }
    expect(await trashCount()).toBe(0);

    // Yayındaki sayfa yalnız açık kopyaları gösterir.
    const slug = (await env.DB.prepare("SELECT slug FROM questions WHERE id = ?").bind(id).first<{ slug: string }>())
      ?.slug;
    const html = await (await new Browser().get(`/sorular/${id}-${slug}`)).text();
    for (const key of mediaKeys) expect(html).toContain(String(key));
  });

  it("yayından kaldırınca açık kopyalar silinir, tekrar yayınlayınca yenileri oluşturulur", async () => {
    const { id } = await ask([jpeg()]);
    const admin = await signedInAdmin();
    const publish = await answerForm(admin, id, "yayinla");
    publish.append("acik_fotograf", String((await images(id))[0]?.id));
    expect((await admin.post(`/yonetim/sorular/${id}`, publish)).status).toBe(303);
    const [published] = await images(id);
    expect(await exists(env.MEDIA, published?.media_key ?? null)).toBe(true);
    // Soru fotoğrafı kenar önbelleğine yazılmaz, tarayıcıda bir saat tutulur.
    const visitor = new Browser("203.0.113.51");
    const shown = await visitor.get(`/medya/${published?.media_key}`);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect((await visitor.get(`/medya/${published?.media_key}`)).status).toBe(200);

    expect((await simpleAction(admin, id, "kaldir")).status).toBe(303);
    const [unpublished] = await images(id);
    expect(unpublished?.media_key).toBeNull();
    expect(await exists(env.MEDIA, published?.media_key ?? null)).toBe(false);
    // Yayından kalkan fotoğrafın adresi, daha önce açılmış olsa da artık hiçbir şey göstermez.
    expect((await visitor.get(`/medya/${published?.media_key}`)).status).toBe(404);
    expect(await exists(env.UPLOADS, unpublished?.upload_key ?? null)).toBe(true);
    expect(await trashCount()).toBe(0);
    const status = await env.DB.prepare("SELECT status FROM questions WHERE id = ?")
      .bind(id)
      .first<{ status: string }>();
    expect(status?.status).toBe("private");

    // İkinci kaldırma isteği bir şey değiştirmez.
    expect((await simpleAction(admin, id, "kaldir")).status).toBe(303);
    const audit = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'question.unpublish'",
    ).first<{
      n: number;
    }>();
    expect(audit?.n).toBe(1);

    const again = await answerForm(admin, id, "yayinla");
    again.append("acik_fotograf", String(unpublished?.id));
    expect((await admin.post(`/yonetim/sorular/${id}`, again)).status).toBe(303);
    const [republished] = await images(id);
    expect(republished?.media_key).toBeTruthy();
    expect(republished?.media_key).not.toBe(published?.media_key);
    expect(await exists(env.MEDIA, republished?.media_key ?? null)).toBe(true);
  });

  it("çıkarılan çözüm fotoğrafının iki kopyası da silinir", async () => {
    const { id } = await ask([]);
    const admin = await signedInAdmin();
    const publish = await answerForm(admin, id, "yayinla");
    publish.append("cevap_fotograf", jpeg("cozum.jpg"));
    expect((await admin.post(`/yonetim/sorular/${id}`, publish)).status).toBe(303);
    const [answer] = await images(id);
    expect(answer?.kind).toBe("answer");
    expect(await exists(env.UPLOADS, answer?.upload_key ?? null)).toBe(true);
    expect(await exists(env.MEDIA, answer?.media_key ?? null)).toBe(true);

    const remove = await answerForm(admin, id, "yayinla");
    remove.append("cevap_fotograf_sil", String(answer?.id));
    expect((await admin.post(`/yonetim/sorular/${id}`, remove)).status).toBe(303);
    expect(await images(id)).toEqual([]);
    expect(await exists(env.UPLOADS, answer?.upload_key ?? null)).toBe(false);
    expect(await exists(env.MEDIA, answer?.media_key ?? null)).toBe(false);
    expect(await trashCount()).toBe(0);
  });

  it("eski sayfadan gelen kayıt hiçbir şey yazmaz; o istekte yüklenen dosya da silinir", async () => {
    const { id } = await ask([jpeg()]);
    const admin = await signedInAdmin();
    const stale = await answerForm(admin, id, "yayinla");
    const first = await answerForm(admin, id, "ozel");
    expect((await admin.post(`/yonetim/sorular/${id}`, first)).status).toBe(303);
    const before = await env.DB.prepare("SELECT status, updated_at FROM questions WHERE id = ?")
      .bind(id)
      .first<{ status: string; updated_at: string }>();

    stale.append("acik_fotograf", String((await images(id))[0]?.id));
    stale.append("cevap_fotograf", new File([fromBase64(PNG_24x16)], "cozum.png", { type: "image/png" }));
    const conflict = await admin.post(`/yonetim/sorular/${id}`, stale);
    expect(conflict.status).toBe(409);
    const html = await conflict.text();
    expect(html).toContain("başka bir oturumda değiştirildi");
    // Yeniden çizilen form eski sürümü taşır: ikinci kez gönderilse de çakışır.
    expect(hiddenValue(html, "surum")).toBe(stale.get("surum"));

    const after = await env.DB.prepare("SELECT status, updated_at FROM questions WHERE id = ?")
      .bind(id)
      .first<{ status: string; updated_at: string }>();
    expect(after).toEqual(before);
    expect((await images(id)).map((row) => row.kind)).toEqual(["question"]);
    expect((await images(id))[0]?.media_key).toBeNull();
    expect(await listKeys(env.UPLOADS, "cevaplar/")).toEqual([]);
    expect(await listKeys(env.MEDIA, "sorular/")).toEqual([]);
    expect(await trashCount()).toBe(0);
  });

  it("yeni sürüm her zaman eskisinden büyüktür (aynı milisaniyede iki kayıt aynı sürümü üretmez)", async () => {
    const { id } = await ask([]);
    const future = new Date(Date.now() + 60_000).toISOString();
    await env.DB.prepare("UPDATE questions SET updated_at = ? WHERE id = ?").bind(future, id).run();
    const admin = await signedInAdmin();
    expect((await admin.post(`/yonetim/sorular/${id}`, await answerForm(admin, id, "kaydet"))).status).toBe(303);
    const row = await env.DB.prepare("SELECT updated_at FROM questions WHERE id = ?")
      .bind(id)
      .first<{ updated_at: string }>();
    expect(Date.parse(row?.updated_at ?? "")).toBe(Date.parse(future) + 1);
  });

  it("silinen ya da istenmeyen işaretlenen sorunun bütün dosyaları depodan silinir", async () => {
    const admin = await signedInAdmin();
    for (const action of ["sil", "spam"] as const) {
      const { id } = await ask([jpeg(), new File([fromBase64(PNG_24x16)], "iki.png", { type: "image/png" })]);
      const publish = await answerForm(admin, id, "yayinla");
      for (const image of await images(id)) publish.append("acik_fotograf", String(image.id));
      publish.append("cevap_fotograf", jpeg("cozum.jpg"));
      expect((await admin.post(`/yonetim/sorular/${id}`, publish)).status).toBe(303);
      expect(await images(id)).toHaveLength(3);

      expect((await simpleAction(admin, id, action)).status).toBe(303);
      expect(await images(id)).toEqual([]);
      expect(await listKeys(env.UPLOADS, "")).toEqual([]);
      expect(await listKeys(env.MEDIA, "sorular/")).toEqual([]);
      expect(await trashCount()).toBe(0);
    }
    const audit = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE action IN ('question.delete', 'question.spam') ORDER BY id",
    ).all<{ action: string }>();
    expect(audit.results.map((row) => row.action)).toEqual(["question.delete", "question.spam"]);
  });

  it("soran kişi sorusunu silince fotoğrafları da depodan silinir", async () => {
    const { token, student } = await ask([jpeg(), jpeg("iki.jpg")]);
    expect(await listKeys(env.UPLOADS, "sorular/")).toHaveLength(2);
    const form = new FormData();
    form.set("takip", token);
    form.set("silme_onayi", "1");
    expect((await student.post("/soru-takip/sil", form)).status).toBe(200);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
    const questions = await env.DB.prepare("SELECT COUNT(*) AS n FROM questions").first<{ n: number }>();
    expect(questions?.n).toBe(0);
  });

  it("kullanılmayan dosyalar bekleme payı dolunca silinir, kullanılanlara dokunulmaz", async () => {
    const { id } = await ask([jpeg()]);
    const [used] = await images(id);
    const now = Date.now();
    // Yarıda kalmış bir istek: dosya işaretlendi ve yazıldı ama onu kullanan kayıt hiç yazılmadı.
    await reserve(env.DB, [{ bucket: "uploads", key: "sorular/2026/12/yarida-kalan.jpg" }], now - WRITE_GRACE_MS - 1);
    await env.UPLOADS.put("sorular/2026/12/yarida-kalan.jpg", fromBase64(JPEG_24x16));
    // Yazımı hâlâ süren bir istek: bekleme payı dolmadı.
    await reserve(env.DB, [{ bucket: "uploads", key: "sorular/2026/12/suren.jpg" }], now);
    await env.UPLOADS.put("sorular/2026/12/suren.jpg", fromBase64(JPEG_24x16));

    expect(await purgeDue(env, now)).toBe(1);
    expect(await exists(env.UPLOADS, "sorular/2026/12/yarida-kalan.jpg")).toBe(false);
    expect(await exists(env.UPLOADS, "sorular/2026/12/suren.jpg")).toBe(true);
    expect(await exists(env.UPLOADS, used?.upload_key ?? null)).toBe(true);
    expect(await trashCount()).toBe(1);
    expect(await purgeDue(env, now + WRITE_GRACE_MS + 1)).toBe(1);
    expect(await exists(env.UPLOADS, "sorular/2026/12/suren.jpg")).toBe(false);
    expect(await trashCount()).toBe(0);
  });

  it("saklama süresi dolan cevapsız soru fotoğraflarıyla birlikte silinir; cevaplanmış soruya dokunulmaz", async () => {
    const old = await ask([jpeg()]);
    const answered = await ask([jpeg("iki.jpg")]);
    const admin = await signedInAdmin();
    expect(
      (await admin.post(`/yonetim/sorular/${answered.id}`, await answerForm(admin, answered.id, "ozel"))).status,
    ).toBe(303);
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE questions SET created_at = ?").bind(longAgo).run();

    const summary = await runRetention(env);
    expect(summary.unansweredQuestions).toBe(1);
    const remaining = await env.DB.prepare("SELECT id FROM questions").all<{ id: number }>();
    expect(remaining.results.map((row) => row.id)).toEqual([answered.id]);
    const [kept] = await images(answered.id);
    expect(await trashCount()).toBe(1);

    expect(await purgeDue(env)).toBe(1);
    expect(await listKeys(env.UPLOADS, "")).toEqual([kept?.upload_key]);
    expect(await trashCount()).toBe(0);
    expect(old.id).not.toBe(answered.id);
  });
});
