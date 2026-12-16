// Cevap ses kayıtları ve bir soruya bir dosya kuralı: panelden yükleme, sitede ve takip sayfasında sunma (/ses/<id>),
// imzalı adresler, silme ve temizlik. Soru kartlarında cevabın türü ve sorulduğu gün (Ayarlar → Soru alma), kartların
// ve soru sayfasının yazıları (Sayfa metinleri → Soru-Cevap).
// Kurallar: src/lib/videos.ts, src/services/videos.ts, src/routes/admin/videos.tsx, src/views/public/components.tsx.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { purgeDue } from "../../src/lib/storage.ts";
import { cleanupStaleMediaUploads, STALE_UPLOAD_MS, signedMediaUrl } from "../../src/lib/videos.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, signedInAdmin } from "./helpers.ts";
import {
  AUDIO_BASE,
  answer,
  ask,
  audioRows,
  editPage,
  listKeys,
  m4a,
  mp4,
  postJson,
  put,
  questionPath,
  signedSrc,
  start,
  startAudio,
  trashCount,
  uploadAudio,
  uploadParts,
  uploadVideo,
  videoRows,
} from "./media-support.ts";

beforeEach(async () => {
  await freshDatabase();
  await insertExam();
});

const ONE_VIDEO = "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.";
const ONE_AUDIO = "Bu sorunun zaten bir ses kaydı var. Yenisini eklemek için önce şimdikini silin.";

async function detail(response: Response): Promise<string> {
  return ((await response.json()) as { detail: string }).detail;
}

function deleteForm(csrf: string, id: number, next: string): FormData {
  const form = new FormData();
  form.set("_csrf", csrf);
  form.set("ses", String(id));
  form.set("sonra", next);
  return form;
}

describe("ses kaydıyla cevap", () => {
  it("parçalar yüklenip tamamlanınca ses kaydı soruya bağlanır; yayındaki soruda herkes dinler", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const page = await editPage(admin, questionId);
    expect(page).toContain("data-media-field");
    expect(page).toContain('data-current=""');
    const csrf = hiddenValue(page, "_csrf");
    const bytes = m4a(6000);

    const { id, complete } = await uploadAudio(admin, csrf, questionId, bytes);
    expect(complete.status, await complete.clone().text()).toBe(200);
    const done = (await complete.json()) as { ok: boolean; kind: string; message: string; html: string };
    expect(done).toMatchObject({
      ok: true,
      kind: "audio",
      message: "Ses kaydı yüklendi; sitedeki cevapta da görünüyor.",
    });
    expect(done.html).toContain(`src="/ses/${id}?e=`);
    expect(done.html).toContain('formaction="/yonetim/sesler/sil"');
    expect(done.html).toContain('name="ses"');
    expect(done.html).toContain("Ses kaydını sil");

    const [row] = await audioRows();
    expect(row).toMatchObject({
      id,
      question_id: questionId,
      status: "ready",
      upload_id: null,
      byte_size: bytes.byteLength,
      duration_ms: 125_000,
      file_name: "cevap.m4a",
    });
    expect(row?.audio_key).toMatch(/^sesler\/\d{4}\/\d{2}\/[0-9a-f]{32}\.m4a$/);
    expect(await listKeys(env.UPLOADS, "")).toEqual([row?.audio_key]);

    // Panelde ekle düğmesi pasif: soruda dosya var.
    const after = await editPage(admin, questionId);
    expect(after).toContain('data-current="audio"');
    expect(after).toMatch(/aria-disabled="true"[^>]*data-media-toggle/);

    // Sitedeki soru sayfası ses kaydını tarayıcının oynatıcısıyla gösterir; oynatılana kadar yalnız başı iner.
    const html = await (await new Browser().get(await questionPath(questionId))).text();
    expect(html).toMatch(new RegExp(`<audio class="qa-audio__file" src="/ses/${id}" preload="metadata" controls`));
    expect(html).toContain('<p class="qa-video__label">Sesli anlatım</p>');

    const visitor = new Browser();
    const full = await visitor.get(`/ses/${id}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("Content-Type")).toBe("audio/mp4");
    expect(full.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(full.headers.get("Accept-Ranges")).toBe("bytes");
    expect(full.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(full.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(full.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(full.headers.get("ETag")).toBe(`"ses-${id}"`);
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes);

    const range = await visitor.fetch(`/ses/${id}`, { headers: { Range: "bytes=0-11" } });
    expect(range.status).toBe(206);
    expect(range.headers.get("Content-Range")).toBe(`bytes 0-11/${bytes.byteLength}`);
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(bytes.subarray(0, 12));
    expect((await visitor.fetch(`/ses/${id}`, { headers: { "If-None-Match": `"ses-${id}"` } })).status).toBe(304);
    // Ses kaydının kapağı yoktur; video adresi ses kaydını açmaz.
    expect((await visitor.get(`/ses/${id}/kapak`)).status).toBe(404);
    expect((await visitor.get(`/video/${id}`)).status).toBe(404);

    // Kartta cevabın türü
    const list = await (await new Browser().get("/sorular")).text();
    expect(list).toContain("Sesli Cevaplandı");

    const audit = await env.DB.prepare(
      "SELECT action, entity, entity_id FROM audit_log WHERE action LIKE 'audio.%'",
    ).all();
    expect(audit.results).toEqual([{ action: "audio.upload", entity: "answer_audios", entity_id: String(id) }]);

    // Cevap dosyaları sayfası ses kaydını da listeler; depo dökümünde ayrı satırdadır.
    const media = await (await admin.get("/yonetim/videolar")).text();
    expect(media).toContain('<td class="video-list__kind" data-label="Tür">Ses kaydı</td>');
    expect(media).toContain("2:05");
    expect(media).toContain("1 dosya (1 ses kaydı), toplam 6 KB.");
    expect(media).toMatch(/<dt>Cevap ses kayıtları<\/dt>\s*<dd>6 KB<\/dd>/);
    expect(media).toMatch(/<dt>Cevap videoları ve kapakları<\/dt>\s*<dd>0 B<\/dd>/);
    expect(media).toContain(`action="${AUDIO_BASE}/sil"`);
  });

  it("yayında olmayan sorunun ses kaydı yalnız imzalı adresle açılır; videonun imzası ses kaydını açmaz", async () => {
    const { id: questionId, token, student } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id, complete } = await uploadAudio(admin, csrf, questionId);
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as { message: string }).message).toBe("Ses kaydı yüklendi.");
    expect((await new Browser().get(`/ses/${id}`)).status).toBe(404);

    const page = await editPage(admin, questionId);
    const src = signedSrc(page, id, "ses");
    const signed = await new Browser().get(src);
    expect(signed.status).toBe(200);
    expect(signed.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(signed.headers.get("Referrer-Policy")).toBe("no-referrer");
    await signed.body?.cancel();
    expect((await new Browser().get(src.replace(/s=[^&]+$/, "s=bozuk-imza"))).status).toBe(403);

    // Aynı kimlikli bir videonun imzası ses kaydı için geçmez (imza dosyanın türünü de kapsar).
    const result = loadConfig(env);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const videoUrl = new URL(await signedMediaUrl(result.config, id, "video"), "http://localhost");
    expect(videoUrl.pathname).toBe(`/video/${id}`);
    expect((await new Browser().get(`/ses/${id}${videoUrl.search}`)).status).toBe(403);

    // Yalnız ses kaydıyla cevap verilebilir (metin ve fotoğraf olmadan).
    expect((await answer(admin, questionId, "ozel", "")).status).toBe(303);
    const status = await env.DB.prepare("SELECT status FROM questions WHERE id = ?")
      .bind(questionId)
      .first<{ status: string }>();
    expect(status?.status).toBe("private");

    // Soran kişi takip sayfasında ses kaydını dinler (imzalı adresle).
    const form = new FormData();
    form.set("takip", token);
    const tracked = await student.post("/soru-takip", form);
    expect(tracked.status).toBe(200);
    const tracking = await tracked.text();
    expect(tracking).toContain('<p class="qa-video__label">Sesli anlatım</p>');
    const fromTracking = await new Browser().get(signedSrc(tracking, id, "ses"));
    expect(fromTracking.status).toBe(200);
    await fromTracking.body?.cancel();
  });

  it("ses kaydının bilgileri ve dosyası denetlenir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");

    const long = await startAudio(admin, csrf, questionId, 5000, { sure: "600001" });
    expect(long.status).toBe(422);
    expect(await detail(long)).toBe("Ses kaydı en çok 10 dakika olabilir.");
    const big = await startAudio(admin, csrf, questionId, 40_000_001);
    expect(big.status).toBe(422);
    expect(await detail(big)).toBe("Ses kaydı en çok 40 MB olabilir.");
    const empty = await startAudio(admin, csrf, questionId, 0);
    expect(await detail(empty)).toBe("Ses kaydının bilgileri okunamadı.");
    expect((await startAudio(admin, csrf, 99999, 5000)).status).toBe(404);
    expect((await startAudio(admin, "yanlis", questionId, 5000)).status).toBe(403);

    const notMp4 = new Uint8Array(5000).fill(1);
    const { id } = (await (await startAudio(admin, csrf, questionId, notMp4.byteLength)).json()) as { id: number };
    // Parça, başlıktaki güvenlik belirteci olmadan yazılmaz; ses kaydının kapak ucu yoktur.
    expect((await put(admin, `${AUDIO_BASE}/${id}/parca/1`, null, notMp4)).status).toBe(403);
    expect((await put(admin, `${AUDIO_BASE}/${id}/kapak`, csrf, notMp4, "image/jpeg")).status).toBe(404);
    const parts = await uploadParts(admin, csrf, id, notMp4, AUDIO_BASE);
    const rejected = await postJson(admin, `${AUDIO_BASE}/${id}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify(parts),
    });
    expect(rejected.status).toBe(422);
    expect(await detail(rejected)).toBe("Yüklenen dosya geçerli bir M4A ses kaydı değil.");
    expect(await audioRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);

    // İptal edilen yüklemenin satırı silinir.
    const second = (await (await startAudio(admin, csrf, questionId, 5000)).json()) as { id: number };
    expect((await postJson(admin, `${AUDIO_BASE}/${second.id}/iptal`, { _csrf: csrf })).status).toBe(200);
    expect(await audioRows()).toEqual([]);
    expect((await put(admin, `${AUDIO_BASE}/${second.id}/parca/1`, csrf, m4a())).status).toBe(404);

    expect((await answer(admin, questionId, "spam")).status).toBe(303);
    const spam = await startAudio(admin, csrf, questionId, 5000);
    expect(spam.status).toBe(422);
    expect(await detail(spam)).toBe("İstenmeyen olarak işaretlenmiş soruya ses kaydı eklenemez.");
  });
});

describe("tarayıcıda kayıt izni", () => {
  it("kamera, mikrofon ve kaydın önizlemesi yalnız sorunun cevap ekranında açılır", async () => {
    const { id } = await ask();
    const admin = await signedInAdmin();
    const page = await admin.get(`/yonetim/sorular/${id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("Permissions-Policy")).toContain("camera=(self), ");
    expect(page.headers.get("Permissions-Policy")).toContain("microphone=(self), ");
    expect(page.headers.get("Content-Security-Policy")).toContain("media-src 'self' blob:;");
    const html = await page.text();
    for (const option of ["Ses ya da video ekle", "Kamerayla kaydet", "Mikrofonla kaydet"])
      expect(html).toContain(option);

    for (const [browser, path] of [
      [admin, "/yonetim/sorular"],
      [admin, "/yonetim/videolar"],
      [new Browser(), "/"],
    ] as const) {
      const response = await browser.get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("Permissions-Policy")).toContain("camera=(), ");
      expect(response.headers.get("Permissions-Policy")).toContain("microphone=(), ");
      expect(response.headers.get("Content-Security-Policy")).toContain("media-src 'self';");
      await response.body?.cancel();
    }
  });
});

describe("bir soruya bir dosya", () => {
  it("video varken ses kaydı, ses kaydı varken video eklenmez", async () => {
    const admin = await signedInAdmin();
    const first = await ask();
    const csrf = hiddenValue(await editPage(admin, first.id), "_csrf");
    expect((await uploadVideo(admin, csrf, first.id)).complete.status).toBe(200);
    const audio = await startAudio(admin, csrf, first.id, 5000);
    expect(audio.status).toBe(409);
    expect(await detail(audio)).toBe(ONE_VIDEO);
    expect(await audioRows()).toEqual([]);

    const second = await ask();
    expect((await uploadAudio(admin, csrf, second.id)).complete.status).toBe(200);
    const video = await start(admin, csrf, second.id, 5000);
    expect(video.status).toBe(409);
    expect(await detail(video)).toBe(ONE_AUDIO);
    const again = await startAudio(admin, csrf, second.id, 5000);
    expect(again.status).toBe(409);
    expect(await detail(again)).toBe(ONE_AUDIO);
    expect((await videoRows()).map((row) => row.question_id)).toEqual([first.id]);
    expect((await audioRows()).map((row) => row.question_id)).toEqual([second.id]);
  });

  it("aynı anda ses kaydı ve video yüklenirse önce biten kalır; ötekinin dosyaları silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const bytes = m4a(7000);
    const late = (await (await startAudio(admin, csrf, questionId, bytes.byteLength)).json()) as { id: number };
    const parts = await uploadParts(admin, csrf, late.id, bytes, AUDIO_BASE);
    const video = await uploadVideo(admin, csrf, questionId, mp4(5000, 4), { poster: false });
    expect(video.complete.status).toBe(200);

    const lost = await postJson(admin, `${AUDIO_BASE}/${late.id}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify(parts),
    });
    expect(lost.status).toBe(409);
    expect(await detail(lost)).toBe(ONE_VIDEO);
    expect(await audioRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "sesler/")).toEqual([]);
    expect((await videoRows()).map((row) => row.status)).toEqual(["ready"]);
    expect(await trashCount()).toBe(0);
    const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'audio.%'").all();
    expect(audit.results).toEqual([]);
  });
});

describe("ses kaydını silme ve temizlik", () => {
  it("ses kaydı silinir; cevabın tek içeriğiyse silinmez", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id } = await uploadAudio(admin, csrf, questionId);
    expect((await answer(admin, questionId, "yayinla", "")).status).toBe(303);
    const next = `/yonetim/sorular/${questionId}`;

    expect((await admin.post(`${AUDIO_BASE}/sil`, deleteForm(csrf, id, next))).status).toBe(303);
    expect(await editPage(admin, questionId)).toContain("Bu ses kaydı cevabın tek içeriği; silinirse cevap boş kalır.");
    expect(await audioRows()).toHaveLength(1);

    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const deleted = await admin.post(`${AUDIO_BASE}/sil`, deleteForm(csrf, id, next));
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get("Location")).toBe(next);
    expect(await editPage(admin, questionId)).toContain("Ses kaydı silindi.");
    expect(await audioRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
    expect((await new Browser().get(`/ses/${id}`)).status).toBe(404);
    const html = await (await new Browser().get(await questionPath(questionId))).text();
    expect(html).not.toContain("/ses/");
    expect(await (await new Browser().get("/sorular")).text()).toContain("Kadir Başar · ");

    expect((await admin.post(`${AUDIO_BASE}/sil`, deleteForm(csrf, id, next))).status).toBe(303);
    expect(await editPage(admin, questionId)).toContain("Ses kaydı bulunamadı; daha önce silinmiş olabilir.");
    const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'audio.%' ORDER BY id").all();
    expect(audit.results).toEqual([{ action: "audio.upload" }, { action: "audio.delete" }]);
  });

  it("soru silinince ya da istenmeyen işaretlenince ses kaydı ve süren yüklemesi de silinir", async () => {
    const admin = await signedInAdmin();
    for (const action of ["sil", "spam"] as const) {
      const { id: questionId } = await ask();
      const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
      expect((await startAudio(admin, csrf, questionId, 5000)).status).toBe(200);
      expect((await uploadAudio(admin, csrf, questionId)).complete.status).toBe(200);
      expect(await audioRows()).toHaveLength(2);

      expect((await answer(admin, questionId, action)).status).toBe(303);
      expect(await audioRows()).toEqual([]);
      expect(await listKeys(env.UPLOADS, "")).toEqual([]);
      expect(await trashCount()).toBe(0);
    }
  });

  it("saklama süresi dolan cevapsız sorunun ve sorusunu silen öğrencinin ses kaydı da silinir", async () => {
    const admin = await signedInAdmin();
    const old = await ask();
    let csrf = hiddenValue(await editPage(admin, old.id), "_csrf");
    expect((await uploadAudio(admin, csrf, old.id)).complete.status).toBe(200);
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE questions SET created_at = ?").bind(longAgo).run();
    expect((await runRetention(env)).unansweredQuestions).toBe(1);
    expect(await audioRows()).toEqual([]);
    expect(await trashCount()).toBe(1);
    expect(await purgeDue(env)).toBe(1);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);

    const { id: questionId, token, student } = await ask();
    csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    expect((await uploadAudio(admin, csrf, questionId)).complete.status).toBe(200);
    const form = new FormData();
    form.set("takip", token);
    form.set("silme_onayi", "1");
    expect((await student.post("/soru-takip/sil", form)).status).toBe(200);
    expect(await audioRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
  });

  it("yarıda kalan ses yüklemesi altı saat sonra bakım göreviyle silinir; hazır kayda dokunulmaz", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id } = (await (await startAudio(admin, csrf, questionId, 5000)).json()) as { id: number };
    expect((await put(admin, `${AUDIO_BASE}/${id}/parca/1`, csrf, m4a())).status).toBe(200);
    expect((await uploadAudio(admin, csrf, questionId)).complete.status).toBe(200);

    expect(await cleanupStaleMediaUploads(env, Date.now())).toBe(0);
    expect(await audioRows()).toHaveLength(2);
    expect(await cleanupStaleMediaUploads(env, Date.now() + STALE_UPLOAD_MS + 60_000)).toBe(1);
    const rows = await audioRows();
    expect(rows.map((row) => row.status)).toEqual(["ready"]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([rows[0]?.audio_key]);
    expect(await trashCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------
// Soru kartları

const ASKED = "2026-12-09T08:00:00.000Z";
const PUBLISHED = "2026-12-11T08:00:00.000Z";

/** Soruyu yayınlar ve günlerini sabitler: 9 Aralık'ta soruldu, 11 Aralık'ta yayınlandı. */
async function publishedQuestion(admin: Browser): Promise<{ id: number; csrf: string }> {
  const { id } = await ask();
  expect((await answer(admin, id, "yayinla")).status).toBe(303);
  await env.DB.prepare("UPDATE questions SET created_at = ?, answered_at = ?, published_at = ? WHERE id = ?")
    .bind(ASKED, PUBLISHED, PUBLISHED, id)
    .run();
  return { id, csrf: hiddenValue(await editPage(admin, id), "_csrf") };
}

/** Kartın alt satırları: ilk satır soru, ikinci satır cevap. */
function cardLines(html: string, id: number): string[] {
  const start = html.indexOf(`href="/sorular/${id}-`);
  const meta = /<p class="qa-card__meta"><span>([^<]*)<\/span><span>([^<]*)<\/span><\/p>/.exec(html.slice(start));
  if (start < 0 || !meta) throw new Error(`Soru #${id} kartı bulunamadı.`);
  return [meta[1] ?? "", meta[2] ?? ""];
}

async function saveQuestionSettings(admin: Browser, showAskedDate: boolean): Promise<Response> {
  const page = await (await admin.get("/yonetim/ayarlar")).text();
  const formHtml = page.slice(page.indexOf('id="form-sorular"'));
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", /name="surum" value="([^"]*)"/.exec(formHtml)?.[1] ?? "");
  form.set("open", "1");
  form.set("closedMessage", "Kısa bir ara.");
  form.set("perDevicePerDay", "3");
  form.set("perIpPerDay", "10");
  form.set("photoShareMb", "2000");
  form.set("photoDailyMb", "200");
  form.set("notifyTeacher", "1");
  if (showAskedDate) form.set("showAskedDate", "1");
  return admin.post("/yonetim/ayarlar/sorular", form);
}

describe("soru kartları", () => {
  it("ilk satır soranı ve sorduğu günü, ikinci satır cevaplayanı, yayın gününü ve cevabın türünü gösterir", async () => {
    const admin = await signedInAdmin();
    const text = await publishedQuestion(admin);
    const audio = await publishedQuestion(admin);
    expect((await uploadAudio(admin, audio.csrf, audio.id)).complete.status).toBe(200);
    const video = await publishedQuestion(admin);
    expect((await uploadVideo(admin, video.csrf, video.id)).complete.status).toBe(200);
    // Fotoğraflı soru: soruyla gelen fotoğraf sitede de görünüyorsa.
    await env.DB.prepare(
      `INSERT INTO question_images (question_id, kind, upload_key, media_key, content_type, width, height, byte_size, is_public)
       VALUES (?, 'question', 'sorular/deneme-yukleme.jpg', 'sorular/deneme.jpg', 'image/jpeg', 24, 16, 100, 1)`,
    )
      .bind(text.id)
      .run();

    for (const path of ["/sorular", "/"]) {
      const html = await (await new Browser().get(path)).text();
      expect(cardLines(html, text.id)).toEqual([
        "Bir öğrenci · 9 Aralık 2026 · Fotoğraflı",
        "Kadir Başar · 11 Aralık 2026 · Cevaplandı",
      ]);
      expect(cardLines(html, audio.id)).toEqual([
        "Bir öğrenci · 9 Aralık 2026",
        "Kadir Başar · 11 Aralık 2026 · Sesli Cevaplandı",
      ]);
      expect(cardLines(html, video.id)).toEqual([
        "Bir öğrenci · 9 Aralık 2026",
        "Kadir Başar · 11 Aralık 2026 · Videolu Cevaplandı",
      ]);
      expect(html).not.toContain(" · fotoğraflı");
    }

    // Soru sayfasında sorunun balonunda da sorulduğu gün yazar.
    const page = await (await new Browser().get(await questionPath(text.id))).text();
    expect(page).toMatch(/<strong>Bir öğrenci<\/strong><span>9 Aralık 2026<\/span>/);
  });

  it("sorulduğu gün panelden gizlenir; cevabın günü yerinde kalır", async () => {
    const admin = await signedInAdmin();
    const { id } = await publishedQuestion(admin);
    const settings = await admin.get("/yonetim/ayarlar");
    const settingsHtml = await settings.text();
    expect(settingsHtml).toContain("Soruların sorulduğu günü sitede göster");
    expect(settingsHtml).toMatch(/name="showAskedDate"[^>]*checked/);

    const saved = await saveQuestionSettings(admin, false);
    expect(saved.status).toBe(303);
    const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'questions'").first<{
      value: string;
    }>();
    expect(JSON.parse(stored?.value ?? "{}")).toMatchObject({ showAskedDate: false, open: true });

    const list = await (await new Browser().get("/sorular")).text();
    expect(cardLines(list, id)).toEqual(["Bir öğrenci", "Kadir Başar · 11 Aralık 2026 · Cevaplandı"]);
    const page = await (await new Browser().get(await questionPath(id))).text();
    expect(page).not.toContain("9 Aralık 2026");
    expect(page).toMatch(/<strong>Bir öğrenci<\/strong><\/div>/);
    expect(page).toMatch(/<strong>Kadir Başar<\/strong><span>11 Aralık 2026<\/span>/);

    expect((await saveQuestionSettings(admin, true)).status).toBe(303);
    const back = await (await new Browser().get("/sorular")).text();
    expect(cardLines(back, id)[0]).toBe("Bir öğrenci · 9 Aralık 2026");
  });

  it("kartın ve soru sayfasının yazıları Sayfa metinleri → Soru-Cevap'tan değişir", async () => {
    const admin = await signedInAdmin();
    const { id, csrf } = await publishedQuestion(admin);
    expect((await uploadAudio(admin, csrf, id)).complete.status).toBe(200);

    const formPage = await admin.get("/yonetim/sayfalar/soru-cevap");
    expect(formPage.status).toBe(200);
    const html = await formPage.text();
    expect(html).toContain("Sesli cevabın etiketi");
    const form = new FormData();
    form.set("_csrf", hiddenValue(html, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(html)?.[1] ?? "");
    form.set("answeredLabel", "Cevaplandı");
    form.set("audioAnsweredLabel", "Sesle cevaplandı");
    form.set("videoAnsweredLabel", "Videoyla cevaplandı");
    form.set("photoLabel", "Fotoğraflı");
    form.set("audioLabel", "Hocanın sesinden");
    form.set("videoLabel", "Videolu anlatım");
    form.set("commentsTitle", "Yorumlar");
    form.set("commentsEmpty", "Henüz yorum yok.");
    form.set("commentButton", "Yorum yaz");
    form.set("replyButton", "Cevap yaz");
    const saved = await admin.post("/yonetim/sayfalar/soru-cevap", form);
    expect(saved.status).toBe(303);

    const list = await (await new Browser().get("/sorular")).text();
    expect(cardLines(list, id)[1]).toBe("Kadir Başar · 11 Aralık 2026 · Sesle cevaplandı");
    const page = await (await new Browser().get(await questionPath(id))).text();
    expect(page).toContain('<p class="qa-video__label">Hocanın sesinden</p>');
    expect(page).toContain('aria-label="Hocanın sesinden"');
  });
});
