// Cevap videoları (5. aşama): panelden parça parça yükleme, güvenlik denetimleri, depo sınırı, sitede ve takip
// sayfasında sunma (Range), silme, soru silinince temizlik ve yarıda kalan yüklemelerin bakım göreviyle silinmesi.
// Kurallar: src/lib/videos.ts, src/services/videos.ts, src/routes/admin/videos.tsx.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { HttpError } from "../../src/lib/http.ts";
import { purgeDue } from "../../src/lib/storage.ts";
import { cleanupStaleVideoUploads, STALE_UPLOAD_MS } from "../../src/lib/videos.ts";
import { applyQuestionAction, type QuestionEdits } from "../../src/services/answers.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { deleteAnswerVideo } from "../../src/services/videos.ts";
import { VIDEO_PART_BYTES } from "../../src/shared/video.ts";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, publicForm, signedInAdmin } from "./helpers.ts";

const QUESTION = "Hocam, paragrafta ana düşünce ile yardımcı düşünceyi nasıl ayırt edebilirim?";
const ANSWER = "Ana düşünce paragrafın bütününe yayılır; yardımcı düşünceler onu destekler.";

beforeEach(async () => {
  await freshDatabase();
  await insertExam();
});

interface VideoRow {
  id: number;
  question_id: number;
  status: string;
  video_key: string;
  poster_key: string | null;
  upload_id: string | null;
  byte_size: number;
}

/** İki parçalık (8 MiB + 4 KB) sahte MP4: sunucu yalnız başlığı ("ftyp") ve boyutu denetler. */
function mp4(size = VIDEO_PART_BYTES + 4096, seed = 7): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d].slice(0, size));
  for (let index = 12; index < size; index += 1024) bytes[index] = seed;
  return bytes;
}

async function ask(): Promise<{ id: number; token: string; student: Browser }> {
  const student = new Browser("203.0.113.50");
  await student.get("/soru-sor");
  const form = await publicForm("soru", { sinav: "ales", soru: QUESTION, onay: "1" });
  const created = await student.post("/soru-sor", form);
  const html = await created.text();
  expect(created.status, html.slice(0, 300)).toBe(201);
  const token = /\/soru-takip#([A-Za-z0-9_-]{43})/.exec(html)?.[1] ?? "";
  const row = await env.DB.prepare("SELECT id FROM questions ORDER BY id DESC").first<{ id: number }>();
  return { id: row?.id ?? 0, token, student };
}

async function editPage(admin: Browser, id: number): Promise<string> {
  const response = await admin.get(`/yonetim/sorular/${id}`);
  expect(response.status).toBe(200);
  return response.text();
}

async function answer(
  admin: Browser,
  id: number,
  action: "yayinla" | "ozel" | "kaydet" | "kaldir" | "sil" | "spam",
  text = ANSWER,
): Promise<Response> {
  const page = await editPage(admin, id);
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("islem", action);
  if (action !== "kaldir" && action !== "sil" && action !== "spam") {
    form.set("surum", hiddenValue(page, "surum"));
    form.set("public_body", QUESTION);
    form.set("answer_md", text);
  }
  return admin.post(`/yonetim/sorular/${id}`, form);
}

function put(admin: Browser, path: string, csrf: string | null, body: Uint8Array, type = "application/octet-stream") {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": type,
    "Content-Length": String(body.byteLength),
  };
  if (csrf !== null) headers["X-CSRF-Token"] = csrf;
  return admin.fetch(path, { method: "PUT", body, headers });
}

function postJson(admin: Browser, path: string, fields: Record<string, string>): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return admin.fetch(path, { method: "POST", body: form, headers: { Accept: "application/json" } });
}

function start(admin: Browser, csrf: string, questionId: number, size: number, fields: Record<string, string> = {}) {
  return postJson(admin, "/yonetim/videolar/yeni", {
    _csrf: csrf,
    soru: String(questionId),
    boyut: String(size),
    sure: "245000",
    genislik: "1280",
    yukseklik: "720",
    ad: "cevap.mp4",
    ...fields,
  });
}

async function uploadParts(
  admin: Browser,
  csrf: string,
  id: number,
  bytes: Uint8Array,
): Promise<{ n: number; etag: string }[]> {
  const parts: { n: number; etag: string }[] = [];
  for (let n = 1; (n - 1) * VIDEO_PART_BYTES < bytes.byteLength; n += 1) {
    const chunk = bytes.subarray((n - 1) * VIDEO_PART_BYTES, n * VIDEO_PART_BYTES);
    const response = await put(admin, `/yonetim/videolar/${id}/parca/${n}`, csrf, chunk);
    expect(response.status, await response.clone().text()).toBe(200);
    parts.push({ n, etag: ((await response.json()) as { etag: string }).etag });
  }
  return parts;
}

/** Bütün akış: başlat, kapak, parçalar (ters sırayla da olabilir), tamamla. */
async function uploadVideo(
  admin: Browser,
  csrf: string,
  questionId: number,
  bytes = mp4(),
  options: { poster?: boolean } = {},
): Promise<{ id: number; complete: Response }> {
  const started = await start(admin, csrf, questionId, bytes.byteLength);
  expect(started.status, await started.clone().text()).toBe(200);
  const { id, parts, partBytes } = (await started.json()) as { id: number; parts: number; partBytes: number };
  expect(partBytes).toBe(VIDEO_PART_BYTES);
  expect(parts).toBe(Math.ceil(bytes.byteLength / VIDEO_PART_BYTES));
  if (options.poster !== false) {
    const poster = await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg");
    expect(poster.status, await poster.clone().text()).toBe(200);
  }
  const uploaded = await uploadParts(admin, csrf, id, bytes);
  const complete = await postJson(admin, `/yonetim/videolar/${id}/tamamla`, {
    _csrf: csrf,
    parcalar: JSON.stringify(uploaded.reverse()),
  });
  return { id, complete };
}

async function videoRows(): Promise<VideoRow[]> {
  const rows = await env.DB.prepare(
    "SELECT id, question_id, status, video_key, poster_key, upload_id, byte_size FROM answer_videos ORDER BY id",
  ).all<VideoRow>();
  return rows.results;
}

async function listKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  return (await bucket.list({ prefix })).objects.map((object) => object.key);
}

async function trashCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM storage_trash").first<{ n: number }>();
  return row?.n ?? 0;
}

async function questionPath(id: number): Promise<string> {
  const row = await env.DB.prepare("SELECT slug FROM questions WHERE id = ?").bind(id).first<{ slug: string }>();
  return `/sorular/${id}-${row?.slug ?? ""}`;
}

/**
 * Yarış: başka bir sekmenin kaydı (`other`), bu isteğin okumasından sonra ama toplu yazmasından hemen önce
 * veritabanına yazılır.
 */
function racingEnv(other: () => Promise<unknown>): typeof env {
  let raced = false;
  const db = new Proxy(env.DB, {
    get(target, property) {
      if (property === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          if (!raced) {
            raced = true;
            await other();
          }
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ...env, DB: db };
}

function signedSrc(html: string, id: number): string {
  const match = new RegExp(`src="(/video/${id}\\?e=\\d+&amp;s=[^"]+)"`).exec(html);
  if (!match?.[1]) throw new Error("İmzalı video adresi bulunamadı.");
  return match[1].replace(/&amp;/g, "&");
}

describe("video yükleme", () => {
  it("parçalar yüklenip tamamlanınca video soruya bağlanır; yayındaki soruda herkes izler", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const page = await editPage(admin, questionId);
    expect(page).toContain(`data-question="${questionId}"`);
    expect(page).toContain('id="video-sil-formu"');
    const csrf = hiddenValue(page, "_csrf");
    const bytes = mp4();

    const { id, complete } = await uploadVideo(admin, csrf, questionId, bytes);
    expect(complete.status, await complete.clone().text()).toBe(200);
    const done = (await complete.json()) as { ok: boolean; message: string; html: string; usage: { summary: string } };
    expect(done.ok).toBe(true);
    expect(done.message).toBe("Video kaydedildi; sitedeki cevapta da görünüyor.");
    expect(done.html).toContain(`src="/video/${id}?e=`);
    expect(done.html).toContain('form="video-sil-formu"');
    expect(done.usage.summary).toMatch(/^10 GB'ın .+'ı kullanılıyor; .+ boş\.$/);

    const [row] = await videoRows();
    expect(row).toMatchObject({ id, question_id: questionId, status: "ready", upload_id: null });
    expect(row?.byte_size).toBe(bytes.byteLength);
    expect(row?.video_key).toMatch(/^videolar\/\d{4}\/\d{2}\/[0-9a-f]{32}\.mp4$/);
    expect(row?.poster_key).toMatch(/^videolar\/\d{4}\/\d{2}\/[0-9a-f]{32}\.jpg$/);
    expect((await listKeys(env.UPLOADS, "videolar/")).sort()).toEqual([row?.video_key, row?.poster_key].sort());
    expect(await listKeys(env.MEDIA, "")).toEqual([]);

    // Sitedeki soru sayfası videoyu kapağıyla gösterir; video oynatılana kadar indirilmez.
    const html = await (await new Browser().get(await questionPath(questionId))).text();
    expect(html).toContain(`src="/video/${id}"`);
    expect(html).toContain(`poster="/video/${id}/kapak"`);
    expect(html).toContain('preload="none"');

    const visitor = new Browser();
    const full = await visitor.get(`/video/${id}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("Content-Type")).toBe("video/mp4");
    expect(full.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(full.headers.get("Accept-Ranges")).toBe("bytes");
    expect(full.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(full.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(full.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes);

    const head = await visitor.fetch(`/video/${id}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("Content-Length")).toBe(String(bytes.byteLength));

    const poster = await visitor.get(`/video/${id}/kapak`);
    expect(poster.status).toBe(200);
    expect(poster.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await poster.arrayBuffer())).toEqual(fromBase64(JPEG_24x16));

    // Audit kaydı
    const audit = await env.DB.prepare(
      "SELECT action, entity, entity_id FROM audit_log WHERE action LIKE 'video.%'",
    ).all();
    expect(audit.results).toEqual([{ action: "video.upload", entity: "answer_videos", entity_id: String(id) }]);
  });

  it("video parça parça (Range) sunulur; önbellekteki kopya yeniden indirilmez", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const bytes = mp4();
    const { id, complete } = await uploadVideo(admin, csrf, questionId, bytes);
    expect(complete.status).toBe(200);
    const visitor = new Browser();
    const size = bytes.byteLength;

    const first = await visitor.fetch(`/video/${id}`, { headers: { Range: "bytes=0-11" } });
    expect(first.status).toBe(206);
    expect(first.headers.get("Content-Range")).toBe(`bytes 0-11/${size}`);
    expect(first.headers.get("Content-Length")).toBe("12");
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(bytes.subarray(0, 12));

    const tail = await visitor.fetch(`/video/${id}`, { headers: { Range: "bytes=-100" } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get("Content-Range")).toBe(`bytes ${size - 100}-${size - 1}/${size}`);
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.subarray(size - 100));

    // Parça sınırını aşan aralık
    const middle = await visitor.fetch(`/video/${id}`, {
      headers: { Range: `bytes=${VIDEO_PART_BYTES - 10}-${VIDEO_PART_BYTES + 9}` },
    });
    expect(middle.status).toBe(206);
    expect(new Uint8Array(await middle.arrayBuffer())).toEqual(
      bytes.subarray(VIDEO_PART_BYTES - 10, VIDEO_PART_BYTES + 10),
    );

    const outside = await visitor.fetch(`/video/${id}`, { headers: { Range: `bytes=${size}-` } });
    expect(outside.status).toBe(416);
    expect(outside.headers.get("Content-Range")).toBe(`bytes */${size}`);

    const whole = await visitor.get(`/video/${id}`);
    expect(whole.status).toBe(200);
    const etag = whole.headers.get("ETag") ?? "";
    expect(etag).toBe(`"video-${id}"`);
    await whole.body?.cancel();
    const cached = await visitor.fetch(`/video/${id}`, { headers: { "If-None-Match": etag } });
    expect(cached.status).toBe(304);
    // ETag tutmuyorsa If-Range'li istek dosyanın tamamını alır.
    const stale = await visitor.fetch(`/video/${id}`, { headers: { Range: "bytes=0-11", "If-Range": '"eski"' } });
    expect(stale.status).toBe(200);
    expect(stale.headers.get("Content-Length")).toBe(String(size));
    await stale.body?.cancel();
  });

  it("yayında olmayan sorunun videosu yalnız panelin ve takip sayfasının imzalı adresiyle açılır", async () => {
    const { id: questionId, token, student } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id, complete } = await uploadVideo(admin, csrf, questionId);
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as { message: string }).message).toBe("Video kaydedildi.");

    expect((await new Browser().get(`/video/${id}`)).status).toBe(404);
    expect((await new Browser().get(`/video/${id}/kapak`)).status).toBe(404);

    // Panelde: imzalı adres, paylaşılan önbelleğe girmez.
    const page = await editPage(admin, questionId);
    expect(page).toContain("Videoyu sil");
    const src = signedSrc(page, id);
    const signed = await new Browser().get(src);
    expect(signed.status).toBe(200);
    expect(signed.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(signed.headers.get("Referrer-Policy")).toBe("no-referrer");
    await signed.body?.cancel();
    expect((await new Browser().get(src.replace(/s=[^&]+$/, "s=bozuk-imza"))).status).toBe(403);
    expect((await new Browser().get(`/video/${id}?e=1000000000&s=x`)).status).toBe(403);

    // Yalnız video ile cevap verilebilir (metin ve fotoğraf olmadan).
    expect((await answer(admin, questionId, "ozel", "")).status).toBe(303);
    const status = await env.DB.prepare("SELECT status FROM questions WHERE id = ?")
      .bind(questionId)
      .first<{ status: string }>();
    expect(status?.status).toBe("private");

    // Soran kişi takip sayfasında videoyu görür (imzalı adresle).
    const form = new FormData();
    form.set("takip", token);
    const tracked = await student.post("/soru-takip", form);
    expect(tracked.status).toBe(200);
    const tracking = await tracked.text();
    expect(tracking).toContain("Videolu anlatım");
    const trackingSrc = signedSrc(tracking, id);
    const fromTracking = await new Browser().get(trackingSrc);
    expect(fromTracking.status).toBe(200);
    await fromTracking.body?.cancel();
    expect((await new Browser().get(`/video/${id}`)).status).toBe(404);
  });

  it("yeni video eskisinin yerine geçer; eskisinin dosyaları silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const first = await uploadVideo(admin, csrf, questionId, mp4(VIDEO_PART_BYTES + 100, 1));
    expect(first.complete.status).toBe(200);
    const [old] = await videoRows();
    const second = await uploadVideo(admin, csrf, questionId, mp4(5000, 2), { poster: false });
    expect(second.complete.status).toBe(200);

    const rows = await videoRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: second.id, status: "ready", poster_key: null, byte_size: 5000 });
    const keys = await listKeys(env.UPLOADS, "videolar/");
    expect(keys).toEqual([rows[0]?.video_key]);
    expect(keys).not.toContain(old?.video_key);
    expect(await trashCount()).toBe(0);
    // Kapaksız video ilk karesi için yalnız başını indirir.
    const page = await editPage(admin, questionId);
    expect(page).toContain('preload="metadata"');
  });
});

describe("yükleme denetimleri", () => {
  it("PUT istekleri başlıktaki güvenlik belirteci ve aynı köken olmadan reddedilir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const started = await start(admin, csrf, questionId, 5000);
    const { id } = (await started.json()) as { id: number };
    const chunk = mp4(5000);

    const noToken = await put(admin, `/yonetim/videolar/${id}/parca/1`, null, chunk);
    expect(noToken.status).toBe(403);
    expect(((await noToken.json()) as { detail: string }).detail).toContain("Güvenlik belirteci geçersiz");
    expect((await put(admin, `/yonetim/videolar/${id}/parca/1`, "yanlis", chunk)).status).toBe(403);
    const crossSite = await admin.fetch(`/yonetim/videolar/${id}/parca/1`, {
      method: "PUT",
      body: chunk,
      origin: "https://kotu.example",
      headers: { "X-CSRF-Token": csrf, "Content-Length": String(chunk.byteLength) },
    });
    expect(crossSite.status).toBe(403);
    // Oturumu olmayan istek panelin girişine yönlendirilir.
    const stranger = new Browser();
    const anonymous = await put(stranger, `/yonetim/videolar/${id}/parca/1`, csrf, chunk);
    expect(anonymous.status).toBe(303);
    // Başlatma ve tamamlama da formdaki belirteci ister.
    expect((await start(admin, "yanlis", questionId, 5000)).status).toBe(403);
    expect((await put(admin, `/yonetim/videolar/${id}/parca/1`, csrf, chunk)).status).toBe(200);
  });

  it("parçanın boyutu ve numarası, kapak ve video bilgileri denetlenir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const size = VIDEO_PART_BYTES + 10;
    const { id } = (await (await start(admin, csrf, questionId, size)).json()) as { id: number };

    const short = await put(admin, `/yonetim/videolar/${id}/parca/1`, csrf, mp4(1000));
    expect(short.status).toBe(422);
    expect(((await short.json()) as { detail: string }).detail).toBe("Parçanın boyutu beklenenden farklı.");
    expect((await put(admin, `/yonetim/videolar/${id}/parca/3`, csrf, mp4(10))).status).toBe(422);
    expect((await put(admin, `/yonetim/videolar/${id}/parca/0`, csrf, mp4(10))).status).toBe(422);
    expect((await put(admin, `/yonetim/videolar/99999/parca/1`, csrf, mp4(10))).status).toBe(404);

    const png = await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(PNG_24x16), "image/jpeg");
    expect(png.status).toBe(422);
    expect((await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, new Uint8Array(2 * 1024 * 1024))).status).toBe(422);

    const long = await start(admin, csrf, questionId, 5000, { sure: "600001" });
    expect(long.status).toBe(422);
    expect(((await long.json()) as { detail: string }).detail).toBe("Video en çok 10 dakika olabilir.");
    const big = await start(admin, csrf, questionId, 300_000_001);
    expect(((await big.json()) as { detail: string }).detail).toBe("Video en çok 300 MB olabilir.");
    expect((await start(admin, csrf, questionId, 5000, { genislik: "0" })).status).toBe(422);
    expect((await start(admin, csrf, 99999, 5000)).status).toBe(404);

    expect((await answer(admin, questionId, "spam")).status).toBe(303);
    const spam = await start(admin, csrf, questionId, 5000);
    expect(spam.status).toBe(422);
    expect(((await spam.json()) as { detail: string }).detail).toBe(
      "İstenmeyen olarak işaretlenmiş soruya video eklenemez.",
    );
    // Soru istenmeyen olarak işaretlenince süren yüklemesi de silindi.
    expect(await videoRows()).toEqual([]);
  });

  it("MP4 olmayan ya da eksik yükleme tamamlanmaz; dosyaları silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");

    const notMp4 = new Uint8Array(5000).fill(1);
    const { id } = (await (await start(admin, csrf, questionId, notMp4.byteLength)).json()) as { id: number };
    expect((await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg")).status).toBe(
      200,
    );
    const parts = await uploadParts(admin, csrf, id, notMp4);
    const rejected = await postJson(admin, `/yonetim/videolar/${id}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify(parts),
    });
    expect(rejected.status).toBe(422);
    expect(((await rejected.json()) as { detail: string }).detail).toBe(
      "Yüklenen dosya geçerli bir MP4 videosu değil.",
    );
    expect(await videoRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);

    const size = VIDEO_PART_BYTES + 10;
    const second = (await (await start(admin, csrf, questionId, size)).json()) as { id: number };
    const one = await put(admin, `/yonetim/videolar/${second.id}/parca/1`, csrf, mp4(VIDEO_PART_BYTES));
    const missing = await postJson(admin, `/yonetim/videolar/${second.id}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify([{ n: 1, etag: ((await one.json()) as { etag: string }).etag }]),
    });
    expect(missing.status).toBe(422);
    expect(((await missing.json()) as { detail: string }).detail).toBe("Video parçaları eksik; yeniden yükleyin.");
    expect(await videoRows()).toEqual([]);
    const again = await postJson(admin, `/yonetim/videolar/${second.id}/tamamla`, { _csrf: csrf, parcalar: "[]" });
    expect(again.status).toBe(404);
  });

  it("iptal edilen yüklemenin satırı ve kapağı silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id } = (await (await start(admin, csrf, questionId, VIDEO_PART_BYTES + 10)).json()) as { id: number };
    expect((await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg")).status).toBe(
      200,
    );
    expect((await put(admin, `/yonetim/videolar/${id}/parca/1`, csrf, mp4(VIDEO_PART_BYTES))).status).toBe(200);
    const canceled = await postJson(admin, `/yonetim/videolar/${id}/iptal`, { _csrf: csrf });
    expect(canceled.status).toBe(200);
    expect(await videoRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
    // İptal edilen yüklemeye parça eklenemez.
    expect((await put(admin, `/yonetim/videolar/${id}/parca/2`, csrf, mp4(10))).status).toBe(404);
  });

  it("depo dolunca yükleme başlamaz; panel uyarır", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    // Süren yüklemelerin ayırdığı alan da sayılır: 34 × 300 MB > 10 GB.
    await env.DB.batch(
      Array.from({ length: 34 }, (_, index) =>
        env.DB.prepare(
          `INSERT INTO answer_videos (question_id, video_key, upload_id, byte_size, duration_ms, width, height)
           VALUES (?, ?, 'u', 300000000, 1000, 2, 2)`,
        ).bind(questionId, `videolar/deneme/${index}.mp4`),
      ),
    );
    const space = await admin.fetch("/yonetim/videolar/alan", { headers: { Accept: "application/json" } });
    expect(space.status).toBe(200);
    expect(await space.json()).toMatchObject({ level: "full", freeBytes: 0, free: "0 B" });

    const refused = await start(admin, csrf, questionId, 1_000_000);
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { detail: string }).detail).toBe(
      "Depoda yer yok: video 1 MB, boş alan 0 B. Cevap videoları sayfasından eski videoları silerek yer açabilirsiniz.",
    );
    const list = await (await admin.get("/yonetim/videolar")).text();
    expect(list).toContain("Depo dolu: yeni video yüklenemez.");
    expect(list).toContain("10 GB&#39;ın 10,2 GB&#39;ı kullanılıyor; 0 B boş.");
    expect(list).toContain("Süren yüklemeler");
    expect(list).toContain("Yükleniyor");
  });
});

describe("silme ve temizlik", () => {
  it("Cevap videoları sayfası videoları listeler; silinen video sitede de kalkar", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const bytes = mp4();
    const { id } = await uploadVideo(admin, csrf, questionId, bytes);

    const list = await admin.get("/yonetim/videolar?sira=buyuk");
    expect(list.status).toBe(200);
    const html = await list.text();
    expect(html).toContain(`href="/yonetim/sorular/${questionId}"`);
    expect(html).toContain("8,4 MB");
    expect(html).toContain("4:05");
    expect(html).toContain('aria-current="page">En büyük');
    expect(html).toContain("1 video, toplam 8,4 MB.");
    // Depo dökümünde videolar kapaklarıyla birlikte sayılır.
    expect(html).toMatch(/<dt>Cevap videoları ve kapakları<\/dt>\s*<dd>8,4 MB<\/dd>/);
    expect(html).toContain('href="/yonetim/videolar"');

    const form = new FormData();
    form.set("_csrf", csrf);
    form.set("video", String(id));
    form.set("sonra", "/yonetim/videolar?sira=buyuk");
    const deleted = await admin.post("/yonetim/videolar/sil", form);
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get("Location")).toBe("/yonetim/videolar?sira=buyuk");
    expect(await (await admin.get("/yonetim/videolar?sira=buyuk")).text()).toContain("Video silindi.");
    expect(await videoRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
    expect((await new Browser().get(`/video/${id}`)).status).toBe(404);
    expect(await (await new Browser().get(await questionPath(questionId))).text()).not.toContain("/video/");

    const again = await admin.post("/yonetim/videolar/sil", form);
    expect(again.status).toBe(303);
    expect(await (await admin.get("/yonetim/videolar?sira=buyuk")).text()).toContain(
      "Video bulunamadı; daha önce silinmiş olabilir.",
    );
    // Panelin dışına yönlendirme yapılmaz.
    form.set("sonra", "https://kotu.example/");
    expect((await admin.post("/yonetim/videolar/sil", form)).headers.get("Location")).toBe("/yonetim");
    const audit = await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'video.%' ORDER BY id").all();
    expect(audit.results).toEqual([{ action: "video.upload" }, { action: "video.delete" }]);
  });

  it("cevabın tek içeriği olan video silinmez; cevaba metin eklenince silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id } = await uploadVideo(admin, csrf, questionId);
    expect((await answer(admin, questionId, "yayinla", "")).status).toBe(303);

    const form = new FormData();
    form.set("_csrf", csrf);
    form.set("video", String(id));
    form.set("sonra", `/yonetim/sorular/${questionId}`);
    const refused = await admin.post("/yonetim/videolar/sil", form);
    expect(refused.status).toBe(303);
    expect(await editPage(admin, questionId)).toContain("Bu video cevabın tek içeriği; silinirse cevap boş kalır.");
    expect(await videoRows()).toHaveLength(1);

    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    expect((await admin.post("/yonetim/videolar/sil", form)).status).toBe(303);
    expect(await editPage(admin, questionId)).toContain("Video silindi.");
    expect(await videoRows()).toEqual([]);
  });

  it("başka sekmede cevabın metni silinirken video silinmez; video silinirken metinsiz cevap kaydedilmez", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { id } = await uploadVideo(admin, csrf, questionId);
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const uploadsBefore = await listKeys(env.UPLOADS, "");

    // Silme okurken cevapta metin vardı; silme yazılmadan hemen önce başka sekmede metin silindi.
    const emptied = racingEnv(() =>
      env.DB.prepare("UPDATE questions SET answer_md = '' WHERE id = ?").bind(questionId).run(),
    );
    const refused = await deleteAnswerVideo(emptied, "test", id).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).status).toBe(422);
    expect((refused as HttpError).detail).toContain("Bu video cevabın tek içeriği");
    expect((await videoRows()).map((row) => row.id)).toEqual([id]);
    expect(await listKeys(env.UPLOADS, "")).toEqual(uploadsBefore);
    expect(await trashCount()).toBe(0);

    // Metinsiz cevap okunurken video vardı; kayıt yazılmadan hemen önce başka sekmede video silindi.
    const result = loadConfig(env);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const edits: QuestionEdits = {
      publicBody: QUESTION,
      nickname: "",
      showNickname: false,
      examId: null,
      topicId: null,
      bookId: null,
      bookPage: "",
      answerMd: "",
      videoId: null,
      videoStart: null,
      rejectionReason: "",
      publicImageIds: [],
      removeAnswerImageIds: [],
      newAnswerImages: [],
    };
    await env.DB.prepare("UPDATE questions SET answer_md = ? WHERE id = ?").bind(ANSWER, questionId).run();
    const before = await env.DB.prepare("SELECT status, answer_md, updated_at FROM questions WHERE id = ?")
      .bind(questionId)
      .first();
    const deleted = racingEnv(() => env.DB.prepare("DELETE FROM answer_videos WHERE id = ?").bind(id).run());
    const saved = await applyQuestionAction(deleted, result.config, "test", questionId, "yayinla", edits);
    expect(saved).toMatchObject({ ok: false, conflict: true });
    expect(
      await env.DB.prepare("SELECT status, answer_md, updated_at FROM questions WHERE id = ?").bind(questionId).first(),
    ).toEqual(before);
  });

  it("soru silinince ya da istenmeyen işaretlenince videosu ve süren yüklemesi de silinir", async () => {
    const admin = await signedInAdmin();
    for (const action of ["sil", "spam"] as const) {
      const { id: questionId } = await ask();
      const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
      const { complete } = await uploadVideo(admin, csrf, questionId);
      expect(complete.status).toBe(200);
      // Bir de yarıda kalmış yükleme
      expect((await start(admin, csrf, questionId, 5000)).status).toBe(200);
      expect(await videoRows()).toHaveLength(2);

      expect((await answer(admin, questionId, action)).status).toBe(303);
      expect(await videoRows()).toEqual([]);
      expect(await listKeys(env.UPLOADS, "")).toEqual([]);
      expect(await trashCount()).toBe(0);
    }
  });

  it("saklama süresi dolup silinen cevapsız sorunun videosu da depodan silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    // Hoca videoyu yükledi ama soruyu cevaplamadı.
    expect((await uploadVideo(admin, csrf, questionId)).complete.status).toBe(200);
    expect(await listKeys(env.UPLOADS, "")).toHaveLength(2);
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE questions SET created_at = ?").bind(longAgo).run();

    expect((await runRetention(env)).unansweredQuestions).toBe(1);
    expect(await videoRows()).toEqual([]);
    expect(await trashCount()).toBe(2);
    expect(await purgeDue(env)).toBe(2);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
  });

  it("soran kişi sorusunu silince videosu da silinir", async () => {
    const { id: questionId, token, student } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    expect((await uploadVideo(admin, csrf, questionId)).complete.status).toBe(200);
    const form = new FormData();
    form.set("takip", token);
    form.set("silme_onayi", "1");
    expect((await student.post("/soru-takip/sil", form)).status).toBe(200);
    expect(await videoRows()).toEqual([]);
    expect(await listKeys(env.UPLOADS, "")).toEqual([]);
    expect(await trashCount()).toBe(0);
  });

  it("yarıda kalan yükleme altı saat sonra bakım göreviyle silinir; hazır videoya dokunulmaz", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    expect((await uploadVideo(admin, csrf, questionId)).complete.status).toBe(200);
    const { id } = (await (await start(admin, csrf, questionId, VIDEO_PART_BYTES + 10)).json()) as { id: number };
    expect((await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg")).status).toBe(
      200,
    );
    expect((await put(admin, `/yonetim/videolar/${id}/parca/1`, csrf, mp4(VIDEO_PART_BYTES))).status).toBe(200);

    expect(await cleanupStaleVideoUploads(env, Date.now())).toBe(0);
    expect(await videoRows()).toHaveLength(2);
    expect(await cleanupStaleVideoUploads(env, Date.now() + STALE_UPLOAD_MS + 60_000)).toBe(1);
    const rows = await videoRows();
    expect(rows.map((row) => row.status)).toEqual(["ready"]);
    expect((await listKeys(env.UPLOADS, "videolar/")).sort()).toEqual([rows[0]?.video_key, rows[0]?.poster_key].sort());
    expect(await trashCount()).toBe(0);
  });
});
