// Cevaplara yorum ve yorumlara cevap: gönderme, takip, yazanın silmesi, panelde onay ve hocanın cevabı (yazı ve dosya),
// soru sayfasında gösterim, fotoğrafın sunulması, ayarlar, saklama süreleri ve soru silinince yorumlar.
// Kurallar: src/services/comments.ts, src/services/comment-moderation.ts, göç 0010.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { purgeDue } from "../../src/lib/storage.ts";
import { PHOTO_SHARE_FULL } from "../../src/lib/visitor-photos.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, publicForm, signedInAdmin } from "./helpers.ts";
import {
  AUDIO_BASE,
  answer,
  ask,
  editPage,
  listKeys,
  m4a,
  postJson,
  questionPath,
  startAudio,
  trashCount,
  uploadAudio,
  uploadParts,
} from "./media-support.ts";

beforeEach(async () => {
  await freshDatabase();
  await insertExam();
});

const COMMENT = "Hocam çok teşekkürler, ana düşünceyi şimdi daha iyi anladım.";
const REPLY = "Ben de aynı yerde takılmıştım, bu açıklama çok işime yaradı.";

interface CommentRecord {
  id: number;
  question_id: number;
  parent_id: number | null;
  status: string;
  nickname: string;
  body: string;
  public_body: string;
  reply_md: string;
  replied_at: string | null;
  replied_by: string;
  published_at: string | null;
  device_hash: string | null;
  ip_hash: string | null;
  updated_at: string;
}

async function comments(): Promise<CommentRecord[]> {
  const rows = await env.DB.prepare("SELECT * FROM question_comments ORDER BY id").all<CommentRecord>();
  return rows.results;
}

async function publishedQuestion(admin: Browser): Promise<number> {
  const { id } = await ask();
  expect((await answer(admin, id, "yayinla")).status).toBe(303);
  return id;
}

function trackingToken(html: string): string {
  const token = /\/yorum-takip#([A-Za-z0-9_-]{43})/.exec(html)?.[1];
  if (!token) throw new Error("Sayfada yorum takip bağlantısı bulunamadı.");
  return token;
}

async function commentForm(
  fields: Record<string, string> = {},
  options: { parentId?: number; photos?: File[] } = {},
): Promise<FormData> {
  const form = await publicForm("yorum", { yorum: COMMENT, onay: "1", ...fields });
  if (options.parentId !== undefined) form.set("cevap", String(options.parentId));
  for (const photo of options.photos ?? []) form.append("fotograf", photo);
  return form;
}

function jpeg(): File {
  return new File([fromBase64(JPEG_24x16)], "yorum.jpg", { type: "image/jpeg" });
}

/** Ziyaretçi: formu açar (cihaz çerezi), yorumu gönderir; takip anahtarı ve yeni yorumun kimliği döner. */
async function postComment(
  browser: Browser,
  questionId: number,
  fields: Record<string, string> = {},
  options: { parentId?: number; photos?: File[] } = {},
): Promise<{ id: number; token: string; html: string }> {
  const formPath =
    options.parentId === undefined
      ? `/sorular/${questionId}/yorum`
      : `/sorular/${questionId}/yorum?cevap=${options.parentId}`;
  expect((await browser.get(formPath)).status).toBe(200);
  const response = await browser.post(`/sorular/${questionId}/yorum`, await commentForm(fields, options));
  const html = await response.text();
  expect(response.status, html.slice(0, 400)).toBe(201);
  const row = await env.DB.prepare("SELECT id FROM question_comments ORDER BY id DESC").first<{ id: number }>();
  return { id: row?.id ?? 0, token: trackingToken(html), html };
}

async function track(browser: Browser, token: string): Promise<Response> {
  const form = new FormData();
  form.set("takip", token);
  return browser.post("/yorum-takip", form);
}

/** Panel: yorum ekranındaki formu gönderir. Verilmeyen alanlar kayıtlı değerleriyle gider. */
async function moderate(
  admin: Browser,
  id: number,
  action: "yayinla" | "kaydet" | "reddet" | "sil",
  fields: Partial<{ public_body: string; nickname: string; reply_md: string; imagePublic: boolean }> = {},
): Promise<Response> {
  const page = await admin.get(`/yonetim/yorumlar/${id}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(html, "_csrf"));
  form.set("islem", action);
  if (action !== "sil") {
    const row = await env.DB.prepare(
      `SELECT c.public_body, c.nickname, c.reply_md, ci.is_public
         FROM question_comments c LEFT JOIN comment_images ci ON ci.comment_id = c.id WHERE c.id = ?`,
    )
      .bind(id)
      .first<{ public_body: string; nickname: string; reply_md: string; is_public: number | null }>();
    form.set("surum", hiddenValue(html, "surum"));
    form.set("public_body", fields.public_body ?? row?.public_body ?? "");
    form.set("nickname", fields.nickname ?? row?.nickname ?? "");
    form.set("reply_md", fields.reply_md ?? row?.reply_md ?? "");
    if (fields.imagePublic ?? row?.is_public === 1) form.set("acik_fotograf", "1");
  }
  return admin.post(`/yonetim/yorumlar/${id}`, form);
}

async function statuses(browser: Browser, tokens: string[]): Promise<unknown> {
  const response = await browser.fetch("/api/yorumlar/durum", {
    method: "POST",
    body: JSON.stringify({ tokens }),
    headers: { "Content-Type": "application/json" },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return ((await response.json()) as { items: unknown }).items;
}

function imagePath(html: string): string {
  const match = /src="(\/yorum-gorseli\/\d+[^"]*)"/.exec(html);
  if (!match?.[1]) throw new Error("Sayfada yorum fotoğrafı bulunamadı.");
  return match[1].replace(/&amp;/g, "&");
}

describe("yorum gönderme ve takip", () => {
  it("fotoğraflı yorum onay bekler, takip edilir; tekrar gönderim ikinci kayıt oluşturmaz", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const visitor = new Browser("203.0.113.70");

    const formPage = await visitor.get(`/sorular/${questionId}/yorum`);
    expect(formPage.status).toBe(200);
    expect(formPage.headers.get("Cache-Control")).toBe("no-store");
    expect(visitor.cookies.has("kb_cihaz")).toBe(true);
    const formHtml = await formPage.text();
    expect(formHtml).toContain('<meta name="robots" content="noindex');
    expect(formHtml).toContain('data-max-images="1"');
    expect(formHtml).toContain('name="yorum"');
    expect(formHtml).toContain('maxlength="1000"');
    expect(formHtml).toContain("Yorum yazdığın soru");

    const form = await commentForm({ takma_ad: "Deniz" }, { photos: [jpeg()] });
    const created = await visitor.post(`/sorular/${questionId}/yorum`, form);
    const html = await created.text();
    expect(created.status, html.slice(0, 400)).toBe(201);
    expect(created.headers.get("Cache-Control")).toBe("no-store");
    expect(html).toContain("data-save-comment");
    const token = trackingToken(html);

    const [row] = await comments();
    expect(row).toMatchObject({
      question_id: questionId,
      parent_id: null,
      status: "pending",
      nickname: "Deniz",
      body: COMMENT,
      public_body: COMMENT,
      reply_md: "",
      published_at: null,
    });
    // Cihaz ve bağlantı özeti yorumda tutulmaz; yalnız günlük sınırın kaydında (iki gün) durur.
    expect(row?.device_hash).toBeNull();
    expect(row?.ip_hash).toBeNull();
    const log = await env.DB.prepare(
      "SELECT kind, device_hash, ip_hash FROM submission_log WHERE kind = 'comment'",
    ).all<{ kind: string; device_hash: string | null; ip_hash: string | null }>();
    expect(log.results).toHaveLength(1);
    expect(log.results[0]?.device_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(log.results[0]?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    const image = await env.DB.prepare("SELECT id, upload_key, is_public, content_type FROM comment_images").first<{
      id: number;
      upload_key: string;
      is_public: number;
      content_type: string;
    }>();
    expect(image).toMatchObject({ is_public: 1, content_type: "image/jpeg" });
    expect(image?.upload_key).toMatch(/^yorumlar\/\d{4}\/\d{2}\/[0-9a-f]{32}\.jpg$/);
    expect(await env.UPLOADS.head(image?.upload_key ?? "")).not.toBeNull();
    expect(await trashCount()).toBe(0);

    // Hocaya "yeni yorum" e-postası (yerelde gönderilmez, kuyrukta okunur); yoruma bağlıdır.
    const outbox = await env.DB.prepare(
      "SELECT kind, status, question_id, comment_id, subject FROM email_outbox WHERE kind = 'new_comment'",
    ).all();
    expect(outbox.results).toEqual([
      {
        kind: "new_comment",
        status: "stored",
        question_id: questionId,
        comment_id: row?.id,
        subject: "Yeni yorum (onay bekliyor)",
      },
    ]);

    // Aynı form yeniden gönderilirse aynı takip bağlantısı döner.
    const again = await visitor.post(`/sorular/${questionId}/yorum`, form);
    expect(again.status).toBe(200);
    const againHtml = await again.text();
    expect(trackingToken(againHtml)).toBe(token);
    expect(againHtml).toContain("Bu yorum zaten gönderilmiş");
    expect(await comments()).toHaveLength(1);

    // Onay bekleyen yorum soru sayfasında görünmez; fotoğrafı imzasız açılmaz.
    const page = await (await new Browser().get(await questionPath(questionId))).text();
    expect(page).toContain('<section class="comments" id="yorumlar"');
    expect(page).toContain("Henüz yorum yok.");
    expect(page).not.toContain(COMMENT);
    expect(page).toContain(`href="/sorular/${questionId}/yorum" rel="nofollow"`);
    expect((await new Browser().get(`/yorum-gorseli/${image?.id}`)).status).toBe(404);

    // Takip sayfası: durum, özgün metin ve fotoğraf (imzalı adresle).
    const tracked = await track(visitor, token);
    expect(tracked.status).toBe(200);
    expect(tracked.headers.get("Cache-Control")).toBe("no-store");
    expect(tracked.headers.get("Referrer-Policy")).toBe("same-origin");
    const trackedHtml = await tracked.text();
    expect(trackedHtml).toContain("Onay bekliyor");
    expect(trackedHtml).toContain(COMMENT);
    expect(trackedHtml).toContain("Deniz");
    expect(trackedHtml).toContain(`data-remember-comment="true" data-token="${token}" data-status="pending"`);
    const signed = imagePath(trackedHtml);
    expect(signed).toMatch(new RegExp(`^/yorum-gorseli/${image?.id}\\?e=\\d+&s=`));
    const signedImage = await new Browser().get(signed);
    expect(signedImage.status).toBe(200);
    expect(signedImage.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(signedImage.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    // Soru fotoğraflarının imzası yorum fotoğrafını açmaz (ayrı anahtar).
    expect((await new Browser().get(signed.replace("/yorum-gorseli/", "/gorsel/"))).status).not.toBe(200);
    expect((await new Browser().get(`${signed.slice(0, -2)}xx`)).status).toBe(403);

    // Sorularım: durum sorgusu
    expect(await statuses(new Browser(), [token, "x".repeat(43), "kısa"])).toEqual([
      { status: "pending", label: "Onay bekliyor", replied: false },
      null,
      null,
    ]);

    // Yanlış anahtar bir şey göstermez; soru takip bağlantısı yapıştırıldıysa yol gösterilir.
    const wrong = await track(visitor, `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`);
    expect(wrong.status).toBe(404);
    expect(await wrong.text()).not.toContain(COMMENT);
    const questionLink = await track(visitor, `http://localhost:8787/soru-takip#${"Q".repeat(43)}`);
    expect(await questionLink.text()).toContain("Bu bir soru takip bağlantısı");
    // Boş kutu "bulamadım" demez; bağlantının yapıştırılmasını ister.
    const empty = await track(visitor, " \t ");
    expect(empty.status).toBe(400);
    const emptyText = await empty.text();
    expect(emptyText).toContain("Takip bağlantını ya da kodunu yapıştır.");
    expect(emptyText).not.toContain("eşleşen");
  });

  it("panelde yayınlanan yorum soru sayfasında hocanın cevabı ve fotoğrafıyla görünür", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const visitor = new Browser("203.0.113.71");
    const { id, token } = await postComment(visitor, questionId, { takma_ad: "Deniz" }, { photos: [jpeg()] });

    // Panel: liste, menüdeki sayı ve yorum ekranı
    const list = await (await admin.get("/yonetim/yorumlar")).text();
    expect(list).toContain(`href="/yonetim/yorumlar/${id}"`);
    expect(list).toMatch(/href="\/yonetim\/yorumlar"[^>]*><span>Yorumlar<\/span><span class="count">1</);
    const dashboard = await (await admin.get("/yonetim")).text();
    expect(dashboard).toContain("Onay bekleyen yorum");
    const questionPage = await editPage(admin, questionId);
    expect(questionPage).toContain(`href="/yonetim/yorumlar?durum=hepsi&amp;soru=${questionId}"`);
    expect(questionPage).toContain("1 yorum, 1 onay bekliyor");
    const edit = await (await admin.get(`/yonetim/yorumlar/${id}`)).text();
    expect(edit).toContain('data-comment="');
    expect(edit).toContain(`data-question="${questionId}"`);
    expect(edit).toMatch(/src="\/yorum-gorseli\/\d+\?e=\d+&amp;s=/);
    expect(edit).toContain('name="acik_fotograf"');

    const published = await moderate(admin, id, "yayinla", {
      public_body: "Hocam teşekkürler, ana düşünceyi şimdi anladım.",
      reply_md: "Rica ederim, **başarılar**!",
    });
    expect(published.status).toBe(303);
    expect(published.headers.get("Location")).toBe(`/yonetim/yorumlar/${id}`);
    const [row] = await comments();
    expect(row).toMatchObject({
      status: "published",
      body: COMMENT,
      public_body: "Hocam teşekkürler, ana düşünceyi şimdi anladım.",
      reply_md: "Rica ederim, **başarılar**!",
      replied_by: "hoca@demo.test",
    });
    expect(row?.published_at).not.toBeNull();
    expect(row?.replied_at).not.toBeNull();
    const audit = await env.DB.prepare(
      "SELECT action, entity, entity_id FROM audit_log WHERE entity = 'question_comments'",
    ).all();
    expect(audit.results).toEqual([{ action: "comment.publish", entity: "question_comments", entity_id: String(id) }]);

    const page = await (await new Browser().get(await questionPath(questionId))).text();
    expect(page).toContain(`<li class="comment" id="yorum-${id}">`);
    expect(page).toContain("Hocam teşekkürler, ana düşünceyi şimdi anladım.");
    expect(page).not.toContain(COMMENT);
    expect(page).toContain("<strong>Deniz</strong>");
    expect(page).toContain('<span class="comments__count"> (1)</span>');
    expect(page).toContain('<div class="comment-reply">');
    expect(page).toContain("Rica ederim, <strong>başarılar</strong>!");
    expect(page).toContain(`href="/sorular/${questionId}/yorum?cevap=${id}" rel="nofollow"`);
    const publicImage = imagePath(page);
    expect(publicImage).toMatch(/^\/yorum-gorseli\/\d+$/);
    const served = await new Browser().get(publicImage);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/jpeg");
    expect(served.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(served.headers.get("X-Robots-Tag")).toMatch(/^noindex/);

    // Takip sayfası: yayında, hocanın cevabı, sitedeki yeri; yazan kendi özgün metnini görür.
    const trackedHtml = await (await track(visitor, token)).text();
    expect(trackedHtml).toContain("Yayında");
    expect(trackedHtml).toContain(COMMENT);
    expect(trackedHtml).toContain("Rica ederim, <strong>başarılar</strong>!");
    expect(trackedHtml).toContain(`#yorum-${id}">Sitedeki yerini aç</a>`);
    expect(await statuses(visitor, [token])).toEqual([{ status: "published", label: "Yayında", replied: true }]);

    // "Yayında göster" kaldırılırsa fotoğraf sitede görünmez; yazan takip sayfasında görmeye devam eder.
    expect((await moderate(admin, id, "kaydet", { imagePublic: false })).status).toBe(303);
    const hidden = await (await new Browser().get(await questionPath(questionId))).text();
    expect(hidden).not.toContain("/yorum-gorseli/");
    expect((await new Browser().get(publicImage)).status).toBe(404);
    expect(imagePath(await (await track(visitor, token)).text())).toContain("?e=");

    // Yayındaki yorum yeniden kaydedilince sitede görünen günü değişmez; hocanın cevabının günü de.
    const [saved] = await comments();
    expect(saved?.published_at).toBe(row?.published_at);
    expect(saved?.replied_at).toBe(row?.replied_at);

    // Yayından kaldırma: sayfadan kalkar, yazan "Yayınlanmadı" görür.
    expect((await moderate(admin, id, "reddet")).status).toBe(303);
    const [rejected] = await comments();
    expect(rejected).toMatchObject({ status: "rejected", published_at: null });
    const gone = await (await new Browser().get(await questionPath(questionId))).text();
    expect(gone).not.toContain(`id="yorum-${id}"`);
    expect(await (await track(visitor, token)).text()).toContain("Yayınlanmadı");
    const actions = await env.DB.prepare(
      "SELECT action FROM audit_log WHERE entity = 'question_comments' ORDER BY id",
    ).all<{ action: string }>();
    expect(actions.results.map((entry) => entry.action)).toEqual([
      "comment.publish",
      "comment.save",
      "comment.unpublish",
    ]);
  });

  it("yorumlara cevap yazılır; cevap yorumun altında görünür, yorum yayından kalkınca cevaplar da kalkar", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const first = new Browser("203.0.113.72");
    const root = await postComment(first, questionId);

    // Onay bekleyen yoruma cevap yazılamaz.
    const early = new Browser("203.0.113.73");
    expect((await early.get(`/sorular/${questionId}/yorum?cevap=${root.id}`)).status).toBe(404);
    const refused = await early.post(
      `/sorular/${questionId}/yorum`,
      await commentForm({ yorum: REPLY }, { parentId: root.id }),
    );
    expect(refused.status).toBe(404);
    expect(await refused.text()).toContain("Bu soruya yorum yazılamıyor");
    expect(await comments()).toHaveLength(1);

    expect((await moderate(admin, root.id, "yayinla")).status).toBe(303);
    const second = new Browser("203.0.113.74");
    const formHtml = await (await second.get(`/sorular/${questionId}/yorum?cevap=${root.id}`)).text();
    expect(formHtml).toContain("Cevap yazdığın yorum");
    expect(formHtml).toContain(`name="cevap" value="${root.id}"`);
    const reply = await postComment(second, questionId, { yorum: REPLY, takma_ad: "Ece" }, { parentId: root.id });
    expect(reply.html).toContain("Cevabın bana ulaştı");
    // Yorumla cevap aynı metinleri kullanır; cevaba cevap yazılmadığı için not hocanın cevabını anar.
    expect(reply.html).toContain("Onayladığımda soru sayfasında görünecek.");
    expect(reply.html).toContain("cevabının durumunu ve ona yazdığım cevabı bu");
    expect(reply.html).not.toContain("gelen cevapları");
    expect(formHtml).toContain("Onayladığımda soru sayfasında görünür.");
    const [, replyRow] = await comments();
    expect(replyRow).toMatchObject({ parent_id: root.id, status: "pending", body: REPLY });

    // Cevaba cevap yazılmaz; başka bir sorunun yorumuna da.
    expect((await second.get(`/sorular/${questionId}/yorum?cevap=${reply.id}`)).status).toBe(404);
    const otherQuestion = await publishedQuestion(admin);
    expect((await second.get(`/sorular/${otherQuestion}/yorum?cevap=${root.id}`)).status).toBe(404);
    expect((await second.get(`/sorular/${questionId}/yorum?cevap=abc`)).status).toBe(404);

    expect((await moderate(admin, reply.id, "yayinla")).status).toBe(303);
    const page = await (await new Browser().get(await questionPath(questionId))).text();
    expect(page).toContain('<span class="comments__count"> (2)</span>');
    expect(page).toMatch(
      new RegExp(
        `id="yorum-${root.id}">[\\s\\S]*<ol class="comment__replies"><li class="comment" id="yorum-${reply.id}">`,
      ),
    );
    // Cevaplarda "Cevap yaz" yok.
    expect(page).not.toContain(`?cevap=${reply.id}`);

    // Yorumu yazan, takip sayfasında gelen cevapları görür; cevabı yazan, cevap yazdığı yorumu.
    const rootTracked = await (await track(first, root.token)).text();
    expect(rootTracked).toContain(REPLY);
    expect(rootTracked).toContain("<strong>Ece</strong>");
    const replyTracked = await (await track(second, reply.token)).text();
    expect(replyTracked).toContain("Cevabının durumu");
    expect(replyTracked).toContain("Cevap yazdığın yorum");
    expect(replyTracked).toContain(COMMENT);

    // Yorum yayından kalkınca cevabı da sitede görünmez (durumu değişmez).
    expect((await moderate(admin, root.id, "reddet")).status).toBe(303);
    const after = await (await new Browser().get(await questionPath(questionId))).text();
    expect(after).not.toContain(REPLY);
    expect(after).toContain("Henüz yorum yok.");
    const hiddenReply = await (await track(second, reply.token)).text();
    expect(hiddenReply).toContain("Cevap yazdığın yorum şu an sitede yayında değil");
    expect(hiddenReply).not.toContain(COMMENT);
    expect((await comments())[1]?.status).toBe("published");
  });

  it("yazan yorumunu takip sayfasından siler; cevapları, fotoğrafları ve bekleyen e-postası da silinir", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const first = new Browser("203.0.113.75");
    const root = await postComment(first, questionId, {}, { photos: [jpeg()] });
    expect((await moderate(admin, root.id, "yayinla")).status).toBe(303);
    const second = new Browser("203.0.113.76");
    const reply = await postComment(
      second,
      questionId,
      { yorum: REPLY },
      { parentId: root.id, photos: [new File([fromBase64(PNG_24x16)], "cevap.png", { type: "image/png" })] },
    );
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toHaveLength(2);
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_comment'").first<{ n: number }>())
        ?.n,
    ).toBe(2);

    const unconfirmed = new FormData();
    unconfirmed.set("takip", root.token);
    expect((await first.post("/yorum-takip/sil", unconfirmed)).status).toBe(400);

    const form = new FormData();
    form.set("takip", root.token);
    form.set("silme_onayi", "1");
    const deleted = await first.post("/yorum-takip/sil", form);
    expect(deleted.status).toBe(200);
    const html = await deleted.text();
    expect(html).toContain("Yorumun silindi");
    expect(html).toContain(`data-forget-comment="true" data-token="${root.token}"`);
    expect(await comments()).toEqual([]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM comment_images").first<{ n: number }>())?.n).toBe(0);
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toEqual([]);
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_comment'").first<{ n: number }>())
        ?.n,
    ).toBe(0);
    const audit = await env.DB.prepare(
      "SELECT actor, action, entity_id, detail FROM audit_log WHERE action = 'comment.deleted_by_author'",
    ).first<{ actor: string; action: string; entity_id: string; detail: string }>();
    expect(audit).toMatchObject({ actor: "yorumu yazan kişi", entity_id: String(root.id) });
    expect(JSON.parse(audit?.detail ?? "{}")).toEqual({ status: "published", reply: false, replies: 1 });

    // Silinen yorumun bağlantısı artık bir şey açmaz; ikinci silme 404.
    expect((await track(first, root.token)).status).toBe(404);
    expect((await track(second, reply.token)).status).toBe(404);
    expect((await first.post("/yorum-takip/sil", form)).status).toBe(404);
  });

  it("yorum fotoğrafı ziyaretçi fotoğraflarının payına sayılır; pay doluysa fotoğraflı yorum kaydedilmez", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const total = async () =>
      (await env.DB.prepare("SELECT bytes FROM visitor_photo_bytes WHERE period = 'all'").first<{ bytes: number }>())
        ?.bytes;
    const visitor = new Browser("203.0.113.88");
    const { token } = await postComment(visitor, questionId, {}, { photos: [jpeg()] });
    const size = (await env.DB.prepare("SELECT byte_size FROM comment_images").first<{ byte_size: number }>())
      ?.byte_size;
    expect(size).toBeGreaterThan(0);
    expect(await total()).toBe(size);

    // Yorum silinince fotoğrafı paydan düşer.
    const remove = new FormData();
    remove.set("takip", token);
    remove.set("silme_onayi", "1");
    expect((await visitor.post("/yorum-takip/sil", remove)).status).toBe(200);
    expect(await total()).toBe(0);

    await env.DB.prepare("UPDATE visitor_photo_bytes SET bytes = ? WHERE period = 'all'")
      .bind(2000 * 1000 * 1000)
      .run();
    expect((await visitor.get(`/sorular/${questionId}/yorum`)).status).toBe(200);
    const refused = await visitor.post(
      `/sorular/${questionId}/yorum`,
      await commentForm({ yorum: `${COMMENT} (yeniden)` }, { photos: [jpeg()] }),
    );
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain(PHOTO_SHARE_FULL);
    expect((await comments()).length).toBe(0);
  });
});

describe("yorum formunun denetimleri ve ayarlar", () => {
  it("eksik, uzun, uygunsuz ya da çok fotoğraflı yorum kaydedilmez", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const visitor = new Browser("203.0.113.80");
    await visitor.get(`/sorular/${questionId}/yorum`);
    const cases: [Record<string, string>, File[], string][] = [
      [{ yorum: "a" }, [], "en az 2 karakter"],
      [{ yorum: "a".repeat(1001) }, [], "en çok 1000 karakter"],
      [{ yorum: `${COMMENT} Sen bir salaksın!` }, [], "uygunsuz bir ifade"],
      [{ onay: "" }, [], "aydınlatma metnini okuduğunu onaylamalısın"],
      [{}, [jpeg(), jpeg()], "En çok 1 fotoğraf"],
      [{}, [new File(["<svg onload=alert(1)>"], "yorum.jpg", { type: "image/jpeg" })], "Fotoğraf yüklenemedi"],
    ];
    for (const [fields, photos, message] of cases) {
      const form = await commentForm(fields, { photos });
      if (fields.onay === "") form.delete("onay");
      const response = await visitor.post(`/sorular/${questionId}/yorum`, form);
      const html = await response.text();
      expect(response.status, message).toBe(422);
      expect(html, message).toContain(message);
    }
    expect(await comments()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toEqual([]);
  });

  it("yayında olmayan soruya yorum yazılmaz", async () => {
    const { id } = await ask();
    const visitor = new Browser("203.0.113.81");
    const page = await visitor.get(`/sorular/${id}/yorum`);
    expect(page.status).toBe(404);
    expect(page.headers.get("Cache-Control")).toBe("no-store");
    const posted = await visitor.post(`/sorular/${id}/yorum`, await commentForm());
    expect(posted.status).toBe(404);
    expect((await visitor.get("/sorular/999999/yorum")).status).toBe(404);
    expect(await comments()).toEqual([]);
  });

  it("aynı cihazdan günlük sınır aşılamaz; yorum alımı kapatılabilir; bildirim kapatılabilir", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('comments', ?)")
      .bind(
        JSON.stringify({
          open: true,
          closedMessage: "Yorumlara kısa bir ara.",
          perDevicePerDay: 2,
          perIpPerDay: 30,
          notifyTeacher: false,
        }),
      )
      .run();
    const visitor = new Browser("203.0.113.82");
    const firstComment = await postComment(visitor, questionId, { yorum: `${COMMENT} (1)` });
    await postComment(visitor, questionId, { yorum: `${COMMENT} (2)` });
    const limited = await visitor.post(`/sorular/${questionId}/yorum`, await commentForm({ yorum: `${COMMENT} (3)` }));
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Bir günde en çok 2 yorum yazabilirsin");
    expect(await comments()).toHaveLength(2);
    // Yazan kişi yorumunu takip bağlantısıyla silse de o günün sınırı dolu kalır (sınır gönderim kaydından sayılır).
    const remove = new FormData();
    remove.set("takip", firstComment.token);
    remove.set("silme_onayi", "1");
    expect((await visitor.post("/yorum-takip/sil", remove)).status).toBe(200);
    expect(await comments()).toHaveLength(1);
    const again = await visitor.post(`/sorular/${questionId}/yorum`, await commentForm({ yorum: `${COMMENT} (4)` }));
    expect(again.status).toBe(429);
    expect(await comments()).toHaveLength(1);
    // Bildirim kapalı: kuyrukta yorum e-postası yok.
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_comment'").first<{ n: number }>())
        ?.n,
    ).toBe(0);

    await env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'comments'")
      .bind(
        JSON.stringify({
          open: false,
          closedMessage: "Yorumlara kısa bir ara.",
          perDevicePerDay: 2,
          perIpPerDay: 30,
          notifyTeacher: false,
        }),
      )
      .run();
    const other = new Browser("203.0.113.83");
    const closedForm = await (await other.get(`/sorular/${questionId}/yorum`)).text();
    expect(closedForm).toContain("Yorum alımı şu an kapalı");
    expect(closedForm).not.toContain('name="yorum"');
    const closed = await other.post(`/sorular/${questionId}/yorum`, await commentForm());
    expect(closed.status).toBe(503);
    expect(await closed.text()).toContain("Yorumlara kısa bir ara.");
    const page = await (await new Browser().get(await questionPath(questionId))).text();
    expect(page).toContain("Yorumlara kısa bir ara.");
    expect(page).not.toContain(`href="/sorular/${questionId}/yorum"`);
  });

  it("aynı anda gönderilen yorumlar günlük sınırı birlikte aşamaz; reddedilenlerin fotoğrafları silinir", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const visitor = new Browser("203.0.113.84");
    expect((await visitor.get(`/sorular/${questionId}/yorum`)).status).toBe(200);
    const forms = await Promise.all(
      Array.from({ length: 8 }, (_, i) => commentForm({ yorum: `${COMMENT} (${i + 1})` }, { photos: [jpeg()] })),
    );
    const responses = await Promise.all(forms.map((form) => visitor.post(`/sorular/${questionId}/yorum`, form)));
    // Varsayılan sınır günde 5 yorum.
    expect(responses.map((response) => response.status).sort()).toEqual([201, 201, 201, 201, 201, 429, 429, 429]);
    for (const response of responses.filter((item) => item.status === 429)) {
      expect(await response.text()).toContain("Bir günde en çok 5 yorum yazabilirsin");
    }
    const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;
    expect(await comments()).toHaveLength(5);
    expect(await count("SELECT COUNT(*) AS n FROM submission_log WHERE kind = 'comment'")).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM comment_images")).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'new_comment'")).toBe(5);
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toHaveLength(5);
    expect(await trashCount()).toBe(0);
  });

  it("çerezsiz yorumlar bağlantı başına tek cihaz sayılır; çerezsiz sorular yorum sınırını doldurmaz", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('comments', ?)")
      .bind(JSON.stringify({ perDevicePerDay: 2 }))
      .run();
    const cookieless = async (n: number, ip = "203.0.113.90") => {
      const browser = new Browser(ip);
      const form = await commentForm({ yorum: `${COMMENT} (${n})` }, { photos: [jpeg()] });
      return { browser, response: await browser.post(`/sorular/${questionId}/yorum`, form) };
    };
    expect((await cookieless(1)).response.status).toBe(201);
    const row = await env.DB.prepare("SELECT device_hash, ip_hash FROM submission_log WHERE kind = 'comment'").first<{
      device_hash: string | null;
      ip_hash: string;
    }>();
    expect(row?.device_hash).toBeNull();
    expect(row?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    // Aynı ağdan gelen çerezsiz sorular ayrı sayılır: yorumun sınırını doldurmaz.
    await env.DB.prepare(
      "INSERT INTO submission_log (kind, device_hash, ip_hash, created_at) VALUES ('question', NULL, ?1, ?2), ('question', NULL, ?1, ?2)",
    )
      .bind(row?.ip_hash ?? "", new Date().toISOString())
      .run();
    expect((await cookieless(2)).response.status).toBe(201);

    const refused = await cookieless(3);
    expect(refused.response.status).toBe(429);
    const html = await refused.response.text();
    expect(html).toContain("Günlük yorum sınırına ulaştın");
    expect(html).toContain("Tarayıcında çerezler kapalı görünüyor");
    expect(await comments()).toHaveLength(2);
    // Reddedilen yorumun fotoğrafı depoda kalmaz.
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toHaveLength(2);
    // Uyarıyla birlikte çerez de yazılır; aynı yorum yeniden gönderilebilir.
    expect(refused.browser.cookies.has("kb_cihaz")).toBe(true);
    const retried = await refused.browser.post(
      `/sorular/${questionId}/yorum`,
      await commentForm({ yorum: `${COMMENT} (3)` }),
    );
    expect(retried.status).toBe(201);
    expect((await cookieless(4, "203.0.113.91")).response.status).toBe(201);
  });

  it("Ayarlar → Yorumlar ve Sayfa metinleri → Soru-Cevap panelden kaydedilir", async () => {
    const admin = await signedInAdmin();
    const settingsPage = await (await admin.get("/yonetim/ayarlar")).text();
    expect(settingsPage).toContain('id="form-yorumlar"');
    const formHtml = settingsPage.slice(settingsPage.indexOf('id="form-yorumlar"'));
    const form = new FormData();
    form.set("_csrf", hiddenValue(settingsPage, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(formHtml)?.[1] ?? "");
    form.set("closedMessage", "Bir süre yorum almıyorum.");
    form.set("perDevicePerDay", "4");
    form.set("perIpPerDay", "20");
    form.set("notifyTeacher", "1");
    const saved = await admin.post("/yonetim/ayarlar/yorumlar", form);
    expect(saved.status).toBe(303);
    const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'comments'").first<{ value: string }>();
    expect(JSON.parse(stored?.value ?? "{}")).toEqual({
      open: false,
      closedMessage: "Bir süre yorum almıyorum.",
      perDevicePerDay: 4,
      perIpPerDay: 20,
      notifyTeacher: true,
    });

    const textsPage = await (await admin.get("/yonetim/sayfalar/soru-cevap")).text();
    for (const name of ["commentsTitle", "commentsIntro", "commentsEmpty", "commentButton", "replyButton"]) {
      expect(textsPage).toContain(`name="${name}"`);
    }
    expect(textsPage).toContain('name="commentFormMd"');
    expect(textsPage).toContain('name="commentAfterSubmitMd"');
  });

  it("Sorularım sayfasında yorumların listesi için yer var; arama motorları takip ve fotoğraf adreslerine girmez", async () => {
    const html = await (await new Browser().get("/sorularim")).text();
    expect(html).toContain('<div class="my-comments" data-my-comments-section="true" hidden="">');
    expect(html).toContain('<ul class="my-questions" data-my-comments="true" hidden="">');
    expect(html).toContain('href="/yorum-takip"');
    // Canlı ortamın robots.txt'si (yerelde her şey kapalıdır).
    const live = new Browser("203.0.113.84", "https://kadirbasar.com");
    live.envOverride = {
      ENVIRONMENT: "production",
      SITE_URL: "https://kadirbasar.com",
      ADMIN_AUTH_MODE: "access",
      ACCESS_TEAM_DOMAIN: "deneme.cloudflareaccess.com",
      ACCESS_AUD: "0".repeat(64),
      TURNSTILE_MODE: "on",
      TURNSTILE_SITE_KEY: "deneme-site-anahtari",
      TURNSTILE_SECRET_KEY: "deneme-gizli-anahtar",
    };
    const robotsResponse = await live.get("/robots.txt");
    expect(robotsResponse.status).toBe(200);
    const robots = await robotsResponse.text();
    expect(robots).toContain("Disallow: /soru-takip");
    expect(robots).toContain("Disallow: /yorum-takip");
    expect(robots).toContain("Disallow: /yorum-gorseli/");
    const trackPage = await new Browser().get("/yorum-takip");
    expect(trackPage.status).toBe(200);
    expect(await trackPage.text()).toContain("data-track-form");
  });
});

describe("panelde yorumlar", () => {
  it("sekmeler ve soru süzgeci; sürüm çakışması kaydı durdurur; silme yorumu cevaplarıyla kaldırır", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const otherId = await publishedQuestion(admin);
    const root = await postComment(new Browser("203.0.113.90"), questionId);
    const other = await postComment(new Browser("203.0.113.91"), otherId, { yorum: "Başka bir sorunun yorumu." });
    expect((await moderate(admin, root.id, "yayinla")).status).toBe(303);
    const reply = await postComment(new Browser("203.0.113.92"), questionId, { yorum: REPLY }, { parentId: root.id });

    const pending = await (await admin.get("/yonetim/yorumlar")).text();
    expect(pending).toContain(`href="/yonetim/yorumlar/${reply.id}"`);
    expect(pending).toContain(`href="/yonetim/yorumlar/${other.id}"`);
    expect(pending).not.toContain(`href="/yonetim/yorumlar/${root.id}"`);
    expect(pending).toContain(`Yorum #${root.id} için cevap`);
    const filtered = await (await admin.get(`/yonetim/yorumlar?durum=hepsi&soru=${questionId}`)).text();
    expect(filtered).toContain(`href="/yonetim/yorumlar/${root.id}"`);
    expect(filtered).toContain(`href="/yonetim/yorumlar/${reply.id}"`);
    expect(filtered).not.toContain(`href="/yonetim/yorumlar/${other.id}"`);
    expect(filtered).toContain(`soru #${questionId}`);
    const searched = await (await admin.get("/yonetim/yorumlar?durum=hepsi&ara=başka")).text();
    expect(searched).toContain(`href="/yonetim/yorumlar/${other.id}"`);
    expect(searched).not.toContain(`href="/yonetim/yorumlar/${root.id}"`);

    // Yorum ekranında cevaplar listelenir.
    const rootPage = await (await admin.get(`/yonetim/yorumlar/${root.id}`)).text();
    expect(rootPage).toContain("Bu yoruma yazılan cevaplar");
    expect(rootPage).toContain("ve bu yoruma yazılan 1 cevap kalıcı olarak silinsin mi?");
    const replyPage = await (await admin.get(`/yonetim/yorumlar/${reply.id}`)).text();
    expect(replyPage).toContain("Cevap yazılan yorum");

    // Sürüm çakışması: form açıldıktan sonra yorum başka bir oturumda değişti.
    const page = await (await admin.get(`/yonetim/yorumlar/${other.id}`)).text();
    await env.DB.prepare("UPDATE question_comments SET updated_at = ? WHERE id = ?")
      .bind("2099-01-01T00:00:00.000Z", other.id)
      .run();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("islem", "yayinla");
    form.set("surum", hiddenValue(page, "surum"));
    form.set("public_body", "Değiştirilmiş metin");
    form.set("nickname", "");
    form.set("reply_md", "");
    const conflict = await admin.post(`/yonetim/yorumlar/${other.id}`, form);
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).toContain("başka bir oturumda değiştirildi");
    expect((await comments()).find((row) => row.id === other.id)?.status).toBe("pending");

    // Boş metinle yayınlanmaz.
    const empty = await moderate(admin, other.id, "yayinla", { public_body: "" });
    expect(empty.status).toBe(422);
    expect(await empty.text()).toContain("Yayınlanacak yorum metni boş olamaz.");

    // Silme: yorum ve cevabı birlikte.
    const deleted = await moderate(admin, root.id, "sil");
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get("Location")).toBe("/yonetim/yorumlar");
    expect((await comments()).map((row) => row.id)).toEqual([other.id]);
    const audit = await env.DB.prepare("SELECT detail FROM audit_log WHERE action = 'comment.delete'").first<{
      detail: string;
    }>();
    expect(JSON.parse(audit?.detail ?? "{}")).toEqual({ status: "published", reply: false, replies: 1 });
    expect((await admin.get(`/yonetim/yorumlar/${root.id}`)).status).toBe(404);
  });

  it("hoca yoruma ses kaydıyla cevap verir; dosya yorumla birlikte görünür, yorumla birlikte silinir", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const visitor = new Browser("203.0.113.93");
    const { id, token } = await postComment(visitor, questionId);
    const page = await (await admin.get(`/yonetim/yorumlar/${id}`)).text();
    const csrf = hiddenValue(page, "_csrf");

    // Başka bir sorunun kimliğiyle yorum hedeflenemez.
    const mismatch = await startAudio(admin, csrf, questionId + 100, 5000, { yorum: String(id) });
    expect(mismatch.status).toBe(404);

    const bytes = m4a(6000);
    const started = await startAudio(admin, csrf, questionId, bytes.byteLength, { yorum: String(id) });
    expect(started.status, await started.clone().text()).toBe(200);
    const audioId = ((await started.json()) as { id: number }).id;
    const parts = await uploadParts(admin, csrf, audioId, bytes, AUDIO_BASE);
    const complete = await postJson(admin, `${AUDIO_BASE}/${audioId}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify(parts),
    });
    expect(complete.status, await complete.clone().text()).toBe(200);
    // Yorum henüz yayında değil: dosya sitede görünmez.
    expect(((await complete.json()) as { message: string }).message).toBe("Ses kaydı yüklendi.");
    const row = await env.DB.prepare("SELECT question_id, comment_id, status FROM answer_audios WHERE id = ?")
      .bind(audioId)
      .first();
    expect(row).toEqual({ question_id: questionId, comment_id: id, status: "ready" });
    expect((await new Browser().get(`/ses/${audioId}`)).status).toBe(404);

    // Yoruma ikinci dosya eklenmez; sorunun kendi cevabına dosya eklenebilir (ayrı hedef).
    const second = await startAudio(admin, csrf, questionId, 5000, { yorum: String(id) });
    expect(second.status).toBe(409);
    expect(((await second.json()) as { detail: string }).detail).toBe(
      "Bu yoruma cevabınızın zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.",
    );
    const own = await uploadAudio(admin, csrf, questionId);
    expect(own.complete.status, await own.complete.clone().text()).toBe(200);

    // Takip sayfasında yazan, hocanın sesli cevabını yorum yayınlanmadan da dinler.
    const tracked = await (await track(visitor, token)).text();
    expect(tracked).toMatch(new RegExp(`src="/ses/${audioId}\\?e=\\d+&amp;s=`));
    expect(await statuses(visitor, [token])).toEqual([{ status: "pending", label: "Onay bekliyor", replied: true }]);

    // Yayınlanınca soru sayfasında yorumun altında; herkes dinler.
    expect((await moderate(admin, id, "yayinla")).status).toBe(303);
    const html = await (await new Browser().get(await questionPath(questionId))).text();
    expect(html).toMatch(
      new RegExp(`id="yorum-${id}">[\\s\\S]*<div class="comment-reply">[\\s\\S]*src="/ses/${audioId}"`),
    );
    expect((await new Browser().get(`/ses/${audioId}`)).status).toBe(200);
    // Cevap dosyaları sayfası yorumun cevabını gösterir.
    const mediaList = await (await admin.get("/yonetim/videolar")).text();
    expect(mediaList).toContain(`href="/yonetim/yorumlar/${id}">Yorum #${id} cevabı</a>`);
    // Soru kartında cevabın türü sorunun kendi dosyasından gelir (yorumun dosyası sayılmaz).
    const list = await (await new Browser().get("/sorular")).text();
    expect(list).toContain("Sesli Cevaplandı");

    // Yorum silinince dosyası da silinir; sorunun kendi dosyası kalır.
    expect((await moderate(admin, id, "sil")).status).toBe(303);
    const left = await env.DB.prepare("SELECT id FROM answer_audios ORDER BY id").all<{ id: number }>();
    expect(left.results.map((item) => item.id)).toEqual([own.id]);
    await purgeDue(env, Date.now() + 60 * 60 * 1000);
    expect((await listKeys(env.UPLOADS, "sesler/")).length).toBe(1);
  });

  it("soru silinince ya da istenmeyen olarak işaretlenince yorumları ve fotoğrafları silinir", async () => {
    const admin = await signedInAdmin();
    const spamId = await publishedQuestion(admin);
    const deleteId = await publishedQuestion(admin);
    await postComment(new Browser("203.0.113.94"), spamId, {}, { photos: [jpeg()] });
    await postComment(new Browser("203.0.113.95"), deleteId, {}, { photos: [jpeg()] });
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toHaveLength(2);

    expect((await answer(admin, spamId, "spam")).status).toBe(303);
    expect((await comments()).map((row) => row.question_id)).toEqual([deleteId]);
    expect(await env.DB.prepare("SELECT status FROM questions WHERE id = ?").bind(spamId).first()).toEqual({
      status: "spam",
    });
    expect((await answer(admin, deleteId, "sil")).status).toBe(303);
    expect(await comments()).toEqual([]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM comment_images").first<{ n: number }>())?.n).toBe(0);
    await purgeDue(env, Date.now() + 60 * 60 * 1000);
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toEqual([]);
  });

  it("soru sahibi sorusunu silince yorumları da silinir", async () => {
    const admin = await signedInAdmin();
    const { id, token, student } = await ask();
    expect((await answer(admin, id, "yayinla")).status).toBe(303);
    await postComment(new Browser("203.0.113.96"), id, {}, { photos: [jpeg()] });
    const form = new FormData();
    form.set("takip", token);
    form.set("silme_onayi", "1");
    expect((await student.post("/soru-takip/sil", form)).status).toBe(200);
    expect(await comments()).toEqual([]);
    await purgeDue(env, Date.now() + 60 * 60 * 1000);
    expect(await listKeys(env.UPLOADS, "yorumlar/")).toEqual([]);
  });
});

describe("yorumların saklama süreleri", () => {
  it("90 günü geçen bekleyen ve yayınlanmayan yorumlar silinir; eski satırlardaki özetler 30 günde boşalır", async () => {
    const admin = await signedInAdmin();
    const questionId = await publishedQuestion(admin);
    const old = await postComment(new Browser("203.0.113.97"), questionId, { yorum: "Eski bekleyen yorum." });
    const rejected = await postComment(new Browser("203.0.113.98"), questionId, { yorum: "Eski reddedilen yorum." });
    const kept = await postComment(new Browser("203.0.113.99"), questionId, { yorum: "Yayındaki eski yorum." });
    const fresh = await postComment(new Browser("203.0.113.100"), questionId, { yorum: "Yeni bekleyen yorum." });
    expect((await moderate(admin, rejected.id, "reddet")).status).toBe(303);
    expect((await moderate(admin, kept.id, "yayinla")).status).toBe(303);
    const longAgo = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    const monthAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE question_comments SET created_at = ?, updated_at = ? WHERE id IN (?, ?, ?)")
      .bind(longAgo, longAgo, old.id, rejected.id, kept.id)
      .run();
    await env.DB.prepare("UPDATE question_comments SET created_at = ? WHERE id = ?").bind(monthAgo, fresh.id).run();
    // Eski koddan kalan satırlar özetleri taşır: bakım görevi 30 günü geçenlerinkini boşaltır.
    await env.DB.prepare("UPDATE question_comments SET device_hash = 'eski-cihaz', ip_hash = 'eski-ag'").run();

    const summary = await runRetention(env);
    expect(summary.pendingComments).toBe(1);
    expect(summary.rejectedComments).toBe(1);
    const rows = await comments();
    expect(rows.map((row) => row.id)).toEqual([kept.id, fresh.id]);
    for (const row of rows) {
      expect(row.device_hash).toBeNull();
      expect(row.ip_hash).toBeNull();
    }
    // Silinen yorumların kuyruktaki e-postaları da silinir.
    const outbox = await env.DB.prepare(
      "SELECT comment_id FROM email_outbox WHERE kind = 'new_comment' ORDER BY id",
    ).all<{ comment_id: number }>();
    expect(outbox.results.map((item) => item.comment_id)).toEqual([kept.id, fresh.id]);
  });
});
