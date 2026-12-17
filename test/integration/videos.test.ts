// Cevap videoları (5. aşama): panelden parça parça yükleme, güvenlik denetimleri, depo sınırı, sitede ve takip
// sayfasında sunma (Range), silme, soru silinince temizlik ve yarıda kalan yüklemelerin bakım göreviyle silinmesi.
// Ses kayıtları ve bir soruya bir dosya kuralı test/integration/audios.test.ts'te.
// Kurallar: src/lib/videos.ts, src/services/videos.ts, src/routes/admin/videos.tsx.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { HttpError } from "../../src/lib/http.ts";
import { purgeDue } from "../../src/lib/storage.ts";
import { cleanupStaleMediaUploads, STALE_UPLOAD_MS } from "../../src/lib/videos.ts";
import { applyQuestionAction, type QuestionEdits } from "../../src/services/answers.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { deleteAnswerMedia } from "../../src/services/videos.ts";
import { VIDEO_PART_BYTES } from "../../src/shared/video.ts";
import { fromBase64, JPEG_24x16, PNG_24x16 } from "../fixtures/images.ts";
import { Browser, freshDatabase, hiddenValue, insertExam, signedInAdmin } from "./helpers.ts";
import {
  ANSWER,
  answer,
  ask,
  editPage,
  listKeys,
  mp4,
  postJson,
  put,
  QUESTION,
  questionPath,
  racingEnv,
  signedSrc,
  start,
  startAudio,
  trashCount,
  uploadParts,
  uploadVideo,
  videoRows,
} from "./media-support.ts";

beforeEach(async () => {
  await freshDatabase();
  await insertExam();
});

describe("video yükleme", () => {
  it("parçalar yüklenip tamamlanınca video soruya bağlanır; yayındaki soruda herkes izler", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const page = await editPage(admin, questionId);
    expect(page).toContain(`data-question="${questionId}"`);
    expect(page).toContain('id="cevap-dosyasi-sil-formu"');
    const csrf = hiddenValue(page, "_csrf");
    const bytes = mp4();

    const { id, complete } = await uploadVideo(admin, csrf, questionId, bytes);
    expect(complete.status, await complete.clone().text()).toBe(200);
    const done = (await complete.json()) as { ok: boolean; message: string; html: string; usage: { summary: string } };
    expect(done.ok).toBe(true);
    expect(done.message).toBe("Video yüklendi; sitedeki cevapta da görünüyor.");
    expect(done.html).toContain(`src="/video/${id}?e=`);
    expect(done.html).toContain('form="cevap-dosyasi-sil-formu"');
    expect(done.html).toContain('formaction="/yonetim/videolar/sil"');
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

  it("cevapta YouTube videosu ve yüklenen video birlikteyse başlıkları ayrılır; başlangıç okunuşuna göre yazılır", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    expect((await answer(admin, questionId, "yayinla")).status).toBe(303);
    const youtube = await env.DB.prepare(
      "INSERT INTO videos (youtube_id, slug, title, duration_seconds) VALUES ('abcdefghijk', 'ana-dusunce', 'Ana düşünce', 2051) RETURNING id",
    ).first<{ id: number }>();
    await env.DB.prepare("UPDATE questions SET answer_video_id = ?, answer_video_start = 750 WHERE id = ?")
      .bind(youtube?.id ?? 0, questionId)
      .run();
    const labels = async () =>
      [
        ...(await (await new Browser().get(await questionPath(questionId))).text()).matchAll(
          /<p class="qa-video__label">([^<]*)<\/p>/g,
        ),
      ].map((match) => match[1]);

    // Yalnız YouTube videosu: ayarlardaki başlık ("Videolu anlatım") ve başlangıç ("12:30'dan itibaren").
    expect(await labels()).toEqual(["Videolu anlatım (12:30&#39;dan itibaren)"]);

    // Cevaba ayrıca video yüklenince iki aynı başlık olmaz: YouTube videosu kendi adıyla anılır.
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const { complete } = await uploadVideo(admin, csrf, questionId, mp4());
    expect(complete.status).toBe(200);
    expect(await labels()).toEqual(["Videolu anlatım", "Ana düşünce (12:30&#39;dan itibaren)"]);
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
    expect(((await complete.json()) as { message: string }).message).toBe("Video yüklendi.");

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

  it("soruda video varken yenisi yüklenmez; silinince yenisi eklenir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    const first = await uploadVideo(admin, csrf, questionId, mp4(VIDEO_PART_BYTES + 100, 1));
    expect(first.complete.status).toBe(200);
    // Panelde ekle düğmesi pasif: soruda dosya var.
    const page = await editPage(admin, questionId);
    expect(page).toContain('data-current="video"');
    expect(page).toMatch(/aria-disabled="true"[^>]*data-media-toggle/);

    const refused = await start(admin, csrf, questionId, 5000);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { detail: string }).detail).toBe(
      "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
    );
    expect((await videoRows()).map((row) => row.id)).toEqual([first.id]);

    const form = new FormData();
    form.set("_csrf", csrf);
    form.set("video", String(first.id));
    form.set("sonra", `/yonetim/sorular/${questionId}`);
    expect((await admin.post("/yonetim/videolar/sil", form)).status).toBe(303);
    const empty = await editPage(admin, questionId);
    expect(empty).toContain('data-current=""');
    expect(empty).not.toMatch(/aria-disabled="true"[^>]*data-media-toggle/);

    const second = await uploadVideo(admin, csrf, questionId, mp4(5000, 2), { poster: false });
    expect(second.complete.status).toBe(200);
    const rows = await videoRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: second.id, status: "ready", poster_key: null, byte_size: 5000 });
    expect(await listKeys(env.UPLOADS, "videolar/")).toEqual([rows[0]?.video_key]);
    expect(await trashCount()).toBe(0);
    // Kapaksız video ilk karesi için yalnız başını indirir.
    expect(await editPage(admin, questionId)).toContain('preload="metadata"');
  });

  it("aynı anda iki yükleme sürerse önce biten kalır; ötekinin dosyaları silinir", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    // İki sekmede iki yükleme: ikisi de başlar (soruda henüz dosya yok).
    const bytes = mp4(5000, 3);
    const late = (await (await start(admin, csrf, questionId, bytes.byteLength)).json()) as { id: number };
    expect(
      (await put(admin, `/yonetim/videolar/${late.id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg")).status,
    ).toBe(200);
    const lateParts = await uploadParts(admin, csrf, late.id, bytes);
    const first = await uploadVideo(admin, csrf, questionId);
    expect(first.complete.status).toBe(200);

    const lost = await postJson(admin, `/yonetim/videolar/${late.id}/tamamla`, {
      _csrf: csrf,
      parcalar: JSON.stringify(lateParts),
    });
    expect(lost.status).toBe(409);
    expect(((await lost.json()) as { detail: string }).detail).toBe(
      "Bu sorunun zaten bir cevap videosu var. Yenisini eklemek için önce şimdikini silin.",
    );
    const rows = await videoRows();
    expect(rows.map((row) => [row.id, row.status])).toEqual([[first.id, "ready"]]);
    expect((await listKeys(env.UPLOADS, "videolar/")).sort()).toEqual([rows[0]?.video_key, rows[0]?.poster_key].sort());
    expect(await trashCount()).toBe(0);
    const audit = await env.DB.prepare("SELECT action, entity_id FROM audit_log WHERE action LIKE 'video.%'").all();
    expect(audit.results).toEqual([{ action: "video.upload", entity_id: String(first.id) }]);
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
      "Depoda yer yok: video 1 MB, boş alan 0 B. Cevap dosyaları sayfasından eski videoları ve ses kayıtlarını silerek yer açabilirsiniz.",
    );
    const list = await (await admin.get("/yonetim/videolar")).text();
    expect(list).toContain("Depo dolu: yeni dosya yüklenemez.");
    expect(list).toContain("10 GB&#39;ın 10,2 GB&#39;ı kullanılıyor; 0 B boş.");
    expect(list).toContain("Süren yüklemeler");
    expect(list).toContain("Yükleniyor");
  });

  it("aynı anda başlayan yüklemeler depodaki boş yeri birlikte aşamaz", async () => {
    const { id: questionId } = await ask();
    const admin = await signedInAdmin();
    const csrf = hiddenValue(await editPage(admin, questionId), "_csrf");
    // Süren yüklemeler 9,7 GB ayırmış: 300 MB boş yer var.
    await env.DB.batch(
      Array.from({ length: 33 }, (_, index) =>
        env.DB.prepare(
          `INSERT INTO answer_videos (question_id, video_key, upload_id, byte_size, duration_ms, width, height)
           VALUES (?, ?, 'u', ?, 1000, 2, 2)`,
        ).bind(questionId, `videolar/deneme/${index}.mp4`, index === 0 ? 100_000_000 : 300_000_000),
      ),
    );
    // Üç sekmeden aynı anda 200 MB'lık video ve 40 MB'lık ses kaydı: videolardan yalnız biri sığar, ses kaydı da sığar.
    const [audio, ...videos] = await Promise.all([
      startAudio(admin, csrf, questionId, 40_000_000),
      ...Array.from({ length: 3 }, () => start(admin, csrf, questionId, 200_000_000)),
    ]);
    expect(audio?.status).toBe(200);
    expect(videos.map((response) => response.status).sort()).toEqual([200, 422, 422]);
    for (const response of videos.filter((item) => item.status === 422)) {
      expect(((await response.json()) as { detail: string }).detail).toMatch(/^Depoda yer yok: video 200 MB, boş alan/);
    }
    const reserved = await env.DB.prepare(
      `SELECT (SELECT COALESCE(SUM(byte_size), 0) FROM answer_videos WHERE status = 'uploading')
            + (SELECT COALESCE(SUM(byte_size), 0) FROM answer_audios WHERE status = 'uploading') AS bytes`,
    ).first<{ bytes: number }>();
    expect(reserved?.bytes).toBe(9_700_000_000 + 200_000_000 + 40_000_000);
  });
});

describe("silme ve temizlik", () => {
  it("Cevap dosyaları sayfası videoları listeler; silinen video sitede de kalkar", async () => {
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
    expect(html).toContain("<h1>Cevap dosyaları</h1>");
    expect(html).toContain('href="/yonetim/videolar" aria-current="page"><span>Cevap dosyaları</span>');
    expect(html).toContain('<td class="video-list__kind" data-label="Tür">Video</td>');
    expect(html).toContain("1 dosya (1 video), toplam 8,4 MB.");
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
    const refused = await deleteAnswerMedia(emptied, "video", "test", id).catch((error: unknown) => error);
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
      // Bir de yarıda kalmış yükleme (hazır video yüklenmeden önce başlamış)
      expect((await start(admin, csrf, questionId, 5000)).status).toBe(200);
      const { complete } = await uploadVideo(admin, csrf, questionId);
      expect(complete.status).toBe(200);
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
    // Yarıda kalan yükleme, hazır video yüklenmeden önce başlamıştı.
    const { id } = (await (await start(admin, csrf, questionId, VIDEO_PART_BYTES + 10)).json()) as { id: number };
    expect((await put(admin, `/yonetim/videolar/${id}/kapak`, csrf, fromBase64(JPEG_24x16), "image/jpeg")).status).toBe(
      200,
    );
    expect((await put(admin, `/yonetim/videolar/${id}/parca/1`, csrf, mp4(VIDEO_PART_BYTES))).status).toBe(200);
    expect((await uploadVideo(admin, csrf, questionId)).complete.status).toBe(200);

    expect(await cleanupStaleMediaUploads(env, Date.now())).toBe(0);
    expect(await videoRows()).toHaveLength(2);
    expect(await cleanupStaleMediaUploads(env, Date.now() + STALE_UPLOAD_MS + 60_000)).toBe(1);
    const rows = await videoRows();
    expect(rows.map((row) => row.status)).toEqual(["ready"]);
    expect((await listKeys(env.UPLOADS, "videolar/")).sort()).toEqual([rows[0]?.video_key, rows[0]?.poster_key].sort());
    expect(await trashCount()).toBe(0);
  });
});
