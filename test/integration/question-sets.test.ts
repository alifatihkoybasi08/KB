// Soru setleri: panelde set ve soruları (canlı sorunun kuralları, sette en çok 50 soru, setin soruları bölümü), Canlı
// sohbet ekranından sırayla verme (başlat, sıradaki soru, duraklat, devam et, bitir), set sürerken başka soru
// yayınlanamaması, setin son sorusu kapanınca setin bitmesi, süreli setin zamanlayıcısı (sohbet odasının alarmı),
// izleyiciye giden kalan süre ve yöneticiye giden setin durumu. Bağlantılar gerçek WebSocket'tir; ağ kullanılmaz.
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChatRoom } from "../../src/chat/room.ts";
import { chatRoom, refreshChatRooms } from "../../src/services/chat.ts";
import { tickRun } from "../../src/services/question-runs.ts";
import type { RunView } from "../../src/shared/question-sets.ts";
import { adminSocket, connect, csrfOf, insertStream, type TestSocket } from "./chat-support.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

interface ItemFields {
  kind?: "choice" | "open";
  body: string;
  options?: string[];
  correct?: string | null;
}

const ITEMS: ItemFields[] = [
  { body: "Birinci soru: hangi cümlede öznel yargı var?", options: ["Kitap 300 sayfa.", "Kitap çok güzel."] },
  { body: "İkinci soru: ekrandaki sorunun cevabı?", options: ["A", "B", "C", "D"], correct: "C" },
  { kind: "open", body: "Üçüncü soru: deyimi bir cümlede kullan." },
];

/** Seti ve sorularını doğrudan veritabanına yazar (sırayla). */
async function insertSet(
  fields: { name?: string; questionSeconds?: number | null; resultSeconds?: number; items?: ItemFields[] } = {},
): Promise<{ id: number; items: number[]; name: string }> {
  const name = fields.name ?? "Cümlede anlam";
  const set = await env.DB.prepare(
    "INSERT INTO question_sets (name, question_seconds, result_seconds) VALUES (?, ?, ?) RETURNING id",
  )
    .bind(name, fields.questionSeconds ?? null, fields.resultSeconds ?? 10)
    .first<{ id: number }>();
  const id = set?.id ?? 0;
  const items: number[] = [];
  for (const [index, item] of (fields.items ?? ITEMS).entries()) {
    const options = item.options ?? [];
    const row = await env.DB.prepare(
      `INSERT INTO question_set_items (set_id, kind, body, option_a, option_b, option_c, option_d, option_e, correct,
                                       sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
      .bind(
        id,
        item.kind ?? "choice",
        item.body,
        options[0] ?? "",
        options[1] ?? "",
        options[2] ?? "",
        options[3] ?? "",
        options[4] ?? "",
        item.correct ?? null,
        index,
      )
      .first<{ id: number }>();
    items.push(row?.id ?? 0);
  }
  return { id, items, name };
}

function runPath(streamId: number, action: string): string {
  return `/yonetim/icerik/canli-yayinlar/${streamId}/soru-seti/${action}`;
}

interface RunReply {
  ok: boolean;
  kind: string;
  message: string;
  run: RunView | null;
}

/** Setin düğmesi; Canlı sohbet ekranındaki gibi JSON cevap ister. */
async function runAction(
  admin: Browser,
  streamId: number,
  action: "baslat" | "sonraki" | "duraklat" | "devam" | "bitir",
  csrf: string,
  fields: Record<string, string> = {},
): Promise<{ status: number; body: RunReply; headers: Headers }> {
  const form = new FormData();
  form.set("_csrf", csrf);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const response = await admin.fetch(runPath(streamId, action), {
    method: "POST",
    body: form,
    headers: { Accept: "application/json" },
  });
  return { status: response.status, body: (await response.json()) as RunReply, headers: response.headers };
}

/** Canlı sorunun panel işlemi (kapat ya da yayınla), JSON cevapla. */
async function questionAction(
  admin: Browser,
  streamId: number,
  questionId: number,
  action: "kapat" | "yayinla",
  csrf: string,
  fields: Record<string, string> = {},
): Promise<{ ok: boolean; kind: string; message: string }> {
  const form = new FormData();
  form.set("_csrf", csrf);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const response = await admin.fetch(`/yonetim/icerik/canli-yayinlar/${streamId}/sorular/${questionId}/${action}`, {
    method: "POST",
    body: form,
    headers: { Accept: "application/json" },
  });
  return (await response.json()) as { ok: boolean; kind: string; message: string };
}

interface QuestionRow {
  id: number;
  kind: string;
  body: string;
  options: string;
  correct: number | null;
  status: string;
  updated_at: string;
}

async function questionRows(streamId: number): Promise<QuestionRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT id, kind, body, options, correct, status, updated_at FROM live_questions WHERE stream_id = ? ORDER BY id",
  )
    .bind(streamId)
    .all<QuestionRow>();
  return results;
}

async function openQuestion(streamId: number): Promise<QuestionRow | undefined> {
  return (await questionRows(streamId)).find((row) => row.status === "open");
}

interface RunRow {
  set_id: number | null;
  items: string;
  position: number;
  question_id: number | null;
  phase: string;
  due_at: string | null;
  paused_ms: number | null;
  updated_at: string;
}

async function runRow(streamId: number): Promise<RunRow | null> {
  return env.DB.prepare(
    `SELECT set_id, items, position, question_id, phase, due_at, paused_ms, updated_at
       FROM live_question_runs WHERE stream_id = ?`,
  )
    .bind(streamId)
    .first<RunRow>();
}

async function auditRows(pattern: string): Promise<{ action: string; actor: string; detail: unknown }[]> {
  const { results } = await env.DB.prepare(
    "SELECT action, actor, detail FROM audit_log WHERE action LIKE ? ORDER BY id",
  )
    .bind(pattern)
    .all<{ action: string; actor: string; detail: string | null }>();
  return results.map((row) => ({ ...row, detail: row.detail ? JSON.parse(row.detail) : null }));
}

/** Süreli setin sıradaki adımını şimdiye çeker (zamanlayıcının zamanı gelmiş gibi). */
async function makeDue(streamId: number): Promise<void> {
  await env.DB.prepare("UPDATE live_question_runs SET due_at = ? WHERE stream_id = ?")
    .bind(new Date(Date.now() - 1000).toISOString(), streamId)
    .run();
}

/** Bir sonraki soru çerçevesi (izleyiciye ya da yöneticiye). */
function nextQuestionFrame(
  socket: TestSocket,
  test: (q: { id: number; b: string; st: string; e?: number }) => boolean,
) {
  return socket.next("q", (frame) => frame.q !== null && test(frame.q));
}

async function submitResource(admin: Browser, path: string, fields: Record<string, string>): Promise<Response> {
  const page = await (await admin.get(path)).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(page, "_csrf"));
  form.set("surum", path.endsWith("/yeni") || path.includes("/yeni?") ? "" : hiddenValue(page, "surum"));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return admin.post(path.split("?")[0] ?? path, form);
}

const ITEM_FIELDS = {
  kind: "choice",
  body: "Paragrafın ana düşüncesi nedir?",
  option_a: "Birinci",
  option_b: "İkinci",
  option_c: "",
  option_d: "",
  option_e: "",
  correct: "",
  sort_order: "0",
};

describe("panelde soru setleri", () => {
  it("set ve soruları eklenir; set sorusu canlı sorunun kurallarıyla denetlenir; sette en çok 50 soru olur", async () => {
    const admin = await signedInAdmin();
    const created = await submitResource(admin, "/yonetim/icerik/soru-setleri/yeni", {
      name: "Paragraf soruları",
      question_seconds: "",
      result_seconds: "10",
      sort_order: "0",
    });
    expect(created.status, await created.clone().text()).toBe(303);
    const setId = Number(created.headers.get("Location")?.split("/").pop());
    expect(
      await env.DB.prepare("SELECT name, question_seconds, result_seconds FROM question_sets WHERE id = ?")
        .bind(setId)
        .first(),
    ).toEqual({ name: "Paragraf soruları", question_seconds: null, result_seconds: 10 });
    // Soru süresi 10–600 saniye, sonuç süresi 0–120 saniye.
    for (const fields of [
      { question_seconds: "5", result_seconds: "10" },
      { question_seconds: "601", result_seconds: "10" },
      { question_seconds: "30", result_seconds: "121" },
    ]) {
      const bad = await submitResource(admin, "/yonetim/icerik/soru-setleri/yeni", {
        name: "Hatalı",
        sort_order: "0",
        ...fields,
      });
      expect(bad.status, JSON.stringify(fields)).toBe(422);
    }

    // "Bu sete soru ekle": set hazır seçili gelir.
    const newItem = await (await admin.get(`/yonetim/icerik/set-sorulari/yeni?set=${setId}`)).text();
    expect(newItem).toMatch(new RegExp(`<option value="${setId}" selected`));
    const saved = await submitResource(admin, `/yonetim/icerik/set-sorulari/yeni?set=${setId}`, {
      ...ITEM_FIELDS,
      set_id: String(setId),
      body: "  Paragrafın ana düşüncesi nedir?  ",
      correct: "B",
    });
    expect(saved.status, await saved.clone().text()).toBe(303);
    // Boşluklu şık, eksik doğru şık, aynı şık ve şıksız soru kaydedilmez; yazılanlar formda kalır.
    const gap = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
      option_b: "",
      option_c: "Üçüncü",
    });
    expect(gap.status).toBe(422);
    const gapHtml = await gap.text();
    expect(gapHtml).toContain("B şıkkı boş kalamaz");
    expect(gapHtml).toContain('value="Üçüncü"');
    const missing = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
      correct: "C",
    });
    expect(await missing.text()).toContain("C şıkkı yazılmadı");
    const same = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
      option_b: "birinci",
    });
    expect(await same.text()).toContain("Bu şık A şıkkıyla aynı.");
    const single = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
      option_b: "",
    });
    expect(await single.text()).toContain("Şıklı soruda en az 2 şık olmalı.");
    // Açık uçlu soruda şıklar ve doğru şık saklanmaz.
    const open = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
      kind: "open",
      body: "Ana düşünceyi kendi sözlerinle yaz.",
      correct: "A",
    });
    expect(open.status, await open.clone().text()).toBe(303);
    const { results: items } = await env.DB.prepare(
      "SELECT kind, body, option_a, option_b, correct FROM question_set_items WHERE set_id = ? ORDER BY id",
    )
      .bind(setId)
      .all();
    expect(items).toEqual([
      {
        kind: "choice",
        body: "Paragrafın ana düşüncesi nedir?",
        option_a: "Birinci",
        option_b: "İkinci",
        correct: "B",
      },
      { kind: "open", body: "Ana düşünceyi kendi sözlerinle yaz.", option_a: "", option_b: "", correct: null },
    ]);

    // Setin kaydında soruları sırayla görünür; panelde düzeltilmemiş bozuk soru "atlanır" diye işaretlenir.
    await env.DB.prepare("INSERT INTO question_set_items (set_id, kind, body, option_a) VALUES (?, 'choice', ?, 'Tek')")
      .bind(setId, "Tek şıklı bozuk soru")
      .run();
    const setPage = await (await admin.get(`/yonetim/icerik/soru-setleri/${setId}`)).text();
    expect(setPage).toContain("Setin soruları");
    const order = ["Paragrafın ana düşüncesi nedir?", "Ana düşünceyi kendi sözlerinle yaz.", "Tek şıklı bozuk soru"];
    const positions = order.map((text) => setPage.indexOf(text));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(setPage.match(/Eksik: yayında atlanır/g)).toHaveLength(1);
    expect(setPage).toContain(`href="/yonetim/icerik/set-sorulari/yeni?set=${setId}"`);

    // Sette en çok 50 soru: 50. sorudan sonrası kaydedilmez.
    for (let index = 4; index <= 50; index++) {
      await env.DB.prepare("INSERT INTO question_set_items (set_id, kind, body) VALUES (?, 'open', ?)")
        .bind(setId, `Soru ${index}`)
        .run();
    }
    const over = await submitResource(admin, "/yonetim/icerik/set-sorulari/yeni", {
      ...ITEM_FIELDS,
      set_id: String(setId),
    });
    expect(over.status).toBe(422);
    expect(await over.text()).toContain("Bir sette en çok 50 soru olabilir.");
    const list = await (await admin.get("/yonetim/icerik/soru-setleri")).text();
    expect(list).toContain("Paragraf soruları");
    expect(list).toContain("Düğmeyle");

    // Set silinince soruları da silinir.
    const deletePage = await (await admin.get(`/yonetim/icerik/soru-setleri/${setId}`)).text();
    const remove = new FormData();
    remove.set("_csrf", hiddenValue(deletePage, "_csrf"));
    const removed = await admin.post(`/yonetim/icerik/soru-setleri/${setId}/sil`, remove);
    expect(removed.status).toBe(303);
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM question_set_items WHERE set_id = ?").bind(setId).first(),
    ).toEqual({ n: 0 });
  });
});

/** Sayfanın start ile başlayıp end ile biten parçası. */
function part(html: string, start: string, end: string): string {
  const from = html.indexOf(start);
  const to = from < 0 ? -1 : html.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Sayfada "${start}" … "${end}" bulunamadı.`);
  return html.slice(from, to + end.length);
}

/** Alanın kutusunu saran div'in sınıfı (ör. "field field--paired"). */
function fieldClass(html: string, name: string): string | undefined {
  const label = html.indexOf(`<label class="field__label" for="alan-${name}">`);
  const open = html.lastIndexOf("<div class=", label);
  return /^<div class="([^"]+)">/.exec(html.slice(open))?.[1];
}

describe("set sorusunun formu", () => {
  it("şıklar tek kutuda harfleriyle; yan yana alanlar eşleşir; kaydın altında setin bölümü ayrı durur", async () => {
    const admin = await signedInAdmin();
    const set = await insertSet({ name: "Paragraf soruları" });
    const html = await (await admin.get(`/yonetim/icerik/set-sorulari/${set.items[1]}`)).text();

    // Şıklar: tek kutu, tek açıklama; her satırda harf (ekran okuyucuya "A şıkkı") ve kutu.
    const choices = part(html, '<fieldset class="field field--full field-group" id="alan-siklar">', "</fieldset>");
    expect(choices).toContain("<legend>Şıklar</legend>");
    expect(choices.match(/class="field__hint"/g)).toHaveLength(1);
    expect(choices).toContain("Şıklı soruda en az iki şık");
    for (const [index, letter] of ["A", "B", "C", "D", "E"].entries()) {
      const name = `option_${letter.toLowerCase()}`;
      expect(choices).toContain(
        `<label class="question-form__letter" for="alan-${name}">${letter}<span class="visually-hidden"> şıkkı</span></label>`,
      );
      expect(choices).toMatch(
        new RegExp(
          `<input class="input" id="alan-${name}" name="${name}" value="${ITEMS[1]?.options?.[index] ?? ""}" maxlength="120" aria-describedby="alan-siklar-ipucu"/>`,
        ),
      );
    }
    // Yan yana alanlar (biri açıklamalı, öteki başka uzunlukta açıklamalı) eşleşir; şıklar eşleşmez.
    for (const name of ["set_id", "kind", "correct", "sort_order"])
      expect(fieldClass(html, name), name).toBe("field field--paired");
    expect(fieldClass(html, "body")).toBe("field field--full");

    // Kaydın altında: setin adıyla ayrı bir bölüm, aynı sete yeni soru ve setin bütün soruları.
    const links = part(html, '<section class="form-section set-links"', "</section>");
    expect(links).toContain("Set: Paragraf soruları");
    expect(links).toContain(`href="/yonetim/icerik/set-sorulari/yeni?set=${set.id}"`);
    expect(links).toContain(`href="/yonetim/icerik/soru-setleri/${set.id}#set-sorulari"`);
    expect(html.indexOf("</form>")).toBeLessThan(html.indexOf('<section class="form-section set-links"'));

    // Hatalı şık kendi satırında gösterilir; formun başındaki hata listesi şıkkın kutusuna götürür.
    const gap = await submitResource(admin, `/yonetim/icerik/set-sorulari/${set.items[1]}`, {
      ...ITEM_FIELDS,
      set_id: String(set.id),
      option_b: "",
      option_c: "Üçüncü",
    });
    expect(gap.status).toBe(422);
    const gapHtml = await gap.text();
    expect(gapHtml).toContain('<a href="#alan-option_b">B şıkkı: B şıkkı boş kalamaz');
    expect(part(gapHtml, 'id="alan-option_b"', "</div>")).toContain(
      '<p class="field__error question-form__error" id="alan-option_b-hata">B şıkkı boş kalamaz',
    );
    expect(gapHtml).toContain('aria-describedby="alan-option_b-hata alan-siklar-ipucu"');
  });

  it("onay kutularının açıklaması görünür ve kutuya bağlıdır", async () => {
    const admin = await signedInAdmin();
    const quiz = await (await admin.get("/yonetim/icerik/kendini-dene/yeni")).text();
    expect(quiz).toContain('aria-describedby="alan-case_sensitive-ipucu"');
    expect(quiz).toContain('<p class="field__hint field__hint--check" id="alan-case_sensitive-ipucu">Yalnız yazarak');
    const settings = await (await admin.get("/yonetim/sayfalar/canli-soru")).text();
    for (const name of ["choicesInChat", "revealCorrect"]) {
      expect(settings).toContain(`id="alan-${name}" name="${name}" value="1"`);
      expect(settings).toContain(`<p class="field__hint field__hint--check" id="alan-${name}-ipucu">`);
    }
    expect(fieldClass(settings, "timerLabel")).toBe("field field--paired");
    expect(fieldClass(settings, "placeholder")).toBe("field field--paired");
  });
});

describe("soru setini sırayla verme", () => {
  it("Sırayla ver: ilk soru yayınlanır, yayındaki soru kapanır; Sıradaki soru silinen soruyu atlar; son soru kapanınca set biter", async () => {
    const id = await insertStream();
    // Yayında önceden açılmış bir soru var (sohbet odası açılmadan önce yazılır).
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO live_questions (stream_id, kind, body, options, status, opened_at, created_at, updated_at)
       VALUES (?, 'open', 'Önceki soru', '[]', 'open', ?, ?, ?)`,
    )
      .bind(id, now, now, now)
      .run();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet();
    const mod = await adminSocket(admin, id);
    expect(await mod.socket.next("run")).toEqual({ t: "run", run: null });
    const viewer = await connect(new Browser("203.0.113.91"), id);
    expect(viewer.hello.q?.b).toBe("Önceki soru");

    const started = await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    expect(started.status).toBe(200);
    expect(started.headers.get("Cache-Control")).toBe("no-store");
    expect(started.body).toMatchObject({
      ok: true,
      kind: "success",
      message: "Set başladı: ilk soru izleyicilerin ekranında.",
      run: { n: "Cümlede anlam", p: 1, of: 3, ph: "asking", left: null, pz: false, qs: null, rs: 10 },
    });
    const rows = await questionRows(id);
    expect(rows.map((row) => [row.body, row.status])).toEqual([
      ["Önceki soru", "closed"],
      [ITEMS[0]?.body, "open"],
    ]);
    expect(JSON.parse(rows[1]?.options ?? "")).toEqual(ITEMS[0]?.options);
    expect(await runRow(id)).toMatchObject({ set_id: set.id, position: 0, question_id: rows[1]?.id, phase: "asking" });
    expect(JSON.parse((await runRow(id))?.items ?? "")).toEqual(set.items);
    // İzleyiciye soru hemen gider (düğmeli sette kalan süre yoktur); yöneticiye setin durumu gider.
    const first = await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[0]?.body);
    expect(first.q?.e).toBeUndefined();
    expect((await mod.socket.next("run", (frame) => frame.run !== null)).run).toMatchObject({ p: 1, of: 3 });

    // İkinci soru silinir: "Sıradaki soru" onu atlar. Doğru şık harften sıraya çevrilir.
    await env.DB.prepare("DELETE FROM question_set_items WHERE id = ?").bind(set.items[1]).run();
    const version = started.body.run?.v ?? "";
    const next = await runAction(admin, id, "sonraki", csrf, { surum: version });
    expect(next.body).toMatchObject({ ok: true, message: "Sıradaki soru izleyicilerin ekranında.", run: { p: 3 } });
    expect((await openQuestion(id))?.body).toBe(ITEMS[2]?.body);
    await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[2]?.body);
    // Eski sürümle basılan "Sıradaki soru" bir soru daha atlamaz: setin güncel hâli döner.
    const stale = await runAction(admin, id, "sonraki", csrf, { surum: version });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ ok: true, kind: "warning", run: { p: 3 } });

    // Setin son sorusu panelden kapatılınca set biter.
    const last = await openQuestion(id);
    const closed = await questionAction(admin, id, last?.id ?? 0, "kapat", csrf);
    expect(closed).toMatchObject({ ok: true, kind: "success" });
    expect(await runRow(id)).toBeNull();
    expect(await mod.socket.next("run", (frame) => frame.run === null)).toEqual({ t: "run", run: null });
    expect((await questionRows(id)).map((row) => row.status)).toEqual(["closed", "closed", "closed"]);

    const audit = await auditRows("live.%");
    expect(audit.map((row) => row.action)).toEqual([
      "live.question_publish",
      "live.set_start",
      "live.question_publish",
      "live.question_close",
      "live.set_end",
    ]);
    expect(audit[0]?.detail).toEqual({ label: ITEMS[0]?.body, stream: id, set: "Cümlede anlam" });
    expect(audit[1]?.detail).toEqual({ label: "Cümlede anlam", stream: id });
    expect(audit[4]?.detail).toEqual({ label: "Cümlede anlam", stream: id, reason: "last" });
    mod.socket.close();
    viewer.socket.close();
  });

  it("set sürerken başka soru yayınlanamaz (taslak yazılabilir); Seti bitir yayındaki soruyu açık bırakır", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet();
    expect((await runAction(admin, id, "baslat", csrf, { set: String(set.id) })).body.ok).toBe(true);

    const questions = `/yonetim/icerik/canli-yayinlar/${id}/sorular`;
    const form = (publish: boolean) => {
      const data = new FormData();
      data.set("_csrf", csrf);
      data.set("tur", "open");
      data.set("soru", "Set sürerken yazılan soru");
      data.set("dogru", "");
      data.set("yayinla", publish ? "1" : "0");
      return data;
    };
    const blocked = await admin.post(`${questions}/yeni`, form(true));
    expect(blocked.status).toBe(422);
    expect(await blocked.text()).toContain("Yayında soru seti sürerken başka soru yayınlanamaz.");
    expect(await admin.post(`${questions}/yeni`, form(false))).toHaveProperty("status", 303);
    const draft = (await questionRows(id)).find((row) => row.status === "draft");
    expect(draft?.body).toBe("Set sürerken yazılan soru");
    const publish = await questionAction(admin, id, draft?.id ?? 0, "yayinla", csrf, {
      surum: draft?.updated_at ?? "",
    });
    expect(publish).toMatchObject({ ok: false, message: expect.stringContaining("soru seti sürerken") });
    expect((await openQuestion(id))?.body).toBe(ITEMS[0]?.body);
    // Sohbet ekranında hazır soruların "Yayınla" düğmesi set sürerken gizlidir.
    const screen = await (await admin.get(`/yonetim/canli-sohbet/${id}`)).text();
    expect(screen).toContain("Set sürerken hazır sorular yayınlanamaz; önce seti bitirin.");

    const stopped = await runAction(admin, id, "bitir", csrf);
    expect(stopped.body).toMatchObject({ ok: true, kind: "success", message: "Set bitti.", run: null });
    expect(await runRow(id)).toBeNull();
    expect((await openQuestion(id))?.body).toBe(ITEMS[0]?.body);
    expect(
      (await auditRows("live.set_%")).map((row) => [row.action, (row.detail as { reason?: string }).reason]),
    ).toEqual([
      ["live.set_start", undefined],
      ["live.set_stop", "stopped"],
    ]);
    const again = await runAction(admin, id, "bitir", csrf);
    expect(again.body).toMatchObject({
      ok: true,
      kind: "warning",
      message: "Süren bir soru seti yok; set bitmiş olabilir.",
    });
    // Set bitince hazır soru yayınlanabilir.
    const current = (await questionRows(id)).find((row) => row.status === "draft");
    const published = await questionAction(admin, id, current?.id ?? 0, "yayinla", csrf, {
      surum: current?.updated_at ?? "",
    });
    expect(published).toMatchObject({ ok: true });
  });

  it("başlatılamayan set: biten yayın, bulunamayan set, sorusu olmayan set, süren set, soru sınırı", async () => {
    const admin = await signedInAdmin();
    const id = await insertStream();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet();
    const broken = await insertSet({ name: "Bozuk", items: [{ body: "Tek şıklı", options: ["Yalnız A"] }] });

    const unknown = await runAction(admin, id, "baslat", csrf, { set: "9999" });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ ok: false, kind: "error", run: null });
    expect(unknown.body.message).toContain("Set bulunamadı");
    const empty = await runAction(admin, id, "baslat", csrf, { set: String(broken.id) });
    expect(empty.body.message).toContain("Bu sette verilebilecek soru yok.");
    expect((await runAction(admin, id, "baslat", csrf, { set: "abc" })).status).toBe(422);
    // Düğmeli set duraklatılamaz; süren set yokken düğmeler uyarı verir.
    expect((await runAction(admin, id, "sonraki", csrf, { surum: "x" })).body).toMatchObject({
      kind: "warning",
      message: "Süren bir soru seti yok; set bitmiş olabilir.",
    });
    expect((await runAction(admin, id, "baslat", csrf, { set: String(set.id) })).body.ok).toBe(true);
    const twice = await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    expect(twice.body).toMatchObject({ ok: true, kind: "warning", message: "Bu yayında zaten bir soru seti sürüyor." });
    expect(twice.body.run).toMatchObject({ p: 1 });
    const pause = await runAction(admin, id, "duraklat", csrf);
    expect(pause.status).toBe(422);
    expect(pause.body.message).toBe("Yalnız süreli set duraklatılabilir.");

    // Yayında en çok 50 soru: setin bütün soruları sığmazsa set başlamaz.
    const full = await insertStream();
    const stamp = new Date().toISOString();
    for (let index = 0; index < 48; index++) {
      await env.DB.prepare(
        `INSERT INTO live_questions (stream_id, kind, body, options, status, created_at, updated_at)
         VALUES (?, 'open', ?, '[]', 'draft', ?, ?)`,
      )
        .bind(full, `Taslak ${index}`, stamp, stamp)
        .run();
    }
    const limit = await runAction(admin, full, "baslat", csrf, { set: String(set.id) });
    expect(limit.body.message).toContain("Bir yayında en çok 50 soru olabilir");
    expect(await runRow(full)).toBeNull();

    const ended = await insertStream({ status: "ended" });
    const late = await runAction(admin, ended, "baslat", csrf, { set: String(set.id) });
    expect(late.body).toMatchObject({ ok: false, message: "Yayın bittiği için soru seti verilemez." });
    expect(await questionRows(ended)).toEqual([]);
  });

  it("set sürerken soru sınırı dolarsa sıradaki soru verilmez; süreli sette zamanlayıcı seti bitirir", async () => {
    const admin = await signedInAdmin();
    const id = await insertStream();
    const csrf = await csrfOf(admin, id);
    const stamp = new Date().toISOString();
    for (let index = 0; index < 47; index++) {
      await env.DB.prepare(
        `INSERT INTO live_questions (stream_id, kind, body, options, status, created_at, updated_at)
         VALUES (?, 'open', ?, '[]', 'draft', ?, ?)`,
      )
        .bind(id, `Taslak ${index}`, stamp, stamp)
        .run();
    }
    const set = await insertSet({ questionSeconds: 30, resultSeconds: 0 });
    const started = await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    expect(started.body.ok).toBe(true);
    // Set sürerken iki taslak daha yazıldı: yayında 50 soru oldu.
    for (const body of ["Ek taslak 1", "Ek taslak 2"]) {
      await env.DB.prepare(
        `INSERT INTO live_questions (stream_id, kind, body, options, status, created_at, updated_at)
         VALUES (?, 'open', ?, '[]', 'draft', ?, ?)`,
      )
        .bind(id, body, stamp, stamp)
        .run();
    }
    const next = await runAction(admin, id, "sonraki", csrf, { surum: started.body.run?.v ?? "" });
    expect(next.status).toBe(422);
    expect(next.body.message).toContain("Bir yayında en çok 50 soru olabilir");
    expect((await runRow(id))?.position).toBe(0);
    // Zamanlayıcı da veremez: set biter, yayındaki soru kapanır.
    expect(await tickRun(env.DB, id, Date.now() + 31_000)).toBe("changed");
    expect(await runRow(id)).toBeNull();
    expect(await openQuestion(id)).toBeUndefined();
    const ends = await auditRows("live.set_end");
    expect(ends.map((row) => [row.actor, (row.detail as { reason: string }).reason])).toEqual([
      ["soru seti zamanlayıcısı", "limit"],
    ]);
  });
});

describe("süreli soru seti", () => {
  it("izleyiciye kalan süre gider; zamanlayıcı soruyu kapatır, sonuçtan sonra sıradakini verir, son soruda seti bitirir", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet({ questionSeconds: 30, resultSeconds: 5, items: ITEMS.slice(0, 2) });
    const viewer = await connect(new Browser("203.0.113.92"), id);
    const mod = await adminSocket(admin, id);
    await mod.socket.next("run");

    const started = await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    expect(started.body.run).toMatchObject({ p: 1, of: 2, ph: "asking", pz: false, qs: 30, rs: 5 });
    expect(started.body.run?.left).toBeGreaterThan(29_000);
    expect(started.body.run?.left).toBeLessThanOrEqual(30_000);
    const first = await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[0]?.body);
    expect(first.q?.e).toBeGreaterThan(28_000);
    expect(first.q?.e).toBeLessThanOrEqual(30_000);
    // Sonradan bağlanan izleyici de kalan süreyi alır.
    const late = await connect(new Browser("203.0.113.93"), id);
    expect(late.hello.q?.e).toBeGreaterThan(28_000);
    late.socket.close();

    // Sohbet odası zamanlayıcıyı sorunun kapanacağı ana kurar; set yayının numarasıyla odada saklanır (oda
    // bellekten düşse de zamanlayıcı seti bulur).
    const stub = chatRoom(env, id);
    const stored = await runInDurableObject(stub, async (_instance: ChatRoom, state) => ({
      alarm: await state.storage.getAlarm(),
      run: await state.storage.get("soru-seti"),
    }));
    const due = Date.parse((await runRow(id))?.due_at ?? "");
    expect(stored.run).toBe(id);
    expect(stored.alarm).toBe(due);
    // Erken çalışan zamanlayıcı bir şey yapmaz.
    expect(await tickRun(env.DB, id, due - 1)).toBe("idle");

    // Süre doldu: soru kapanır, sonuç 5 saniye görünür.
    await makeDue(id);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runRow(id)).toMatchObject({ phase: "showing", position: 0 });
    const closed = await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[0]?.body && q.st === "closed");
    expect(closed.q?.e).toBeUndefined();
    expect((await mod.socket.next("run", (frame) => frame.run?.ph === "showing")).run).toMatchObject({ p: 1 });
    const showingDue = Date.parse((await runRow(id))?.due_at ?? "");
    expect(showingDue - Date.now()).toBeGreaterThan(3_000);
    expect(showingDue - Date.now()).toBeLessThanOrEqual(5_000);

    // Sonuç süresi doldu: sıradaki soru gelir.
    await makeDue(id);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runRow(id)).toMatchObject({ phase: "asking", position: 1 });
    const second = await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[1]?.body && q.st === "open");
    expect(second.q?.e).toBeGreaterThan(28_000);

    // Son sorunun süresi doldu: soru kapanır, set biter; zamanlayıcının kaydı silinir.
    await makeDue(id);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await runRow(id)).toBeNull();
    await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[1]?.body && q.st === "closed");
    expect(await mod.socket.next("run", (frame) => frame.run === null)).toEqual({ t: "run", run: null });
    expect(
      await runInDurableObject(stub, (_instance: ChatRoom, state) => state.storage.get("soru-seti")),
    ).toBeUndefined();
    expect((await questionRows(id)).map((row) => row.status)).toEqual(["closed", "closed"]);
    expect((await auditRows("live.%")).map((row) => [row.action, row.actor === "soru seti zamanlayıcısı"])).toEqual([
      ["live.question_publish", false],
      ["live.set_start", false],
      ["live.question_close", true],
      ["live.question_publish", true],
      ["live.question_close", true],
      ["live.set_end", true],
    ]);
    viewer.socket.close();
    mod.socket.close();
  });

  it("duraklat ve devam et: kalan süre saklanır, izleyici sayımı görmez; duraklatılmışken kapanan sorunun sonucu da bekler", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet({ questionSeconds: 60, resultSeconds: 10 });
    const viewer = await connect(new Browser("203.0.113.94"), id);
    await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[0]?.body && q.e !== undefined);

    const paused = await runAction(admin, id, "duraklat", csrf);
    expect(paused.body).toMatchObject({ ok: true, message: "Set duraklatıldı; süre işlemiyor.", run: { pz: true } });
    expect(paused.body.run?.left).toBeGreaterThan(55_000);
    const row = await runRow(id);
    expect(row).toMatchObject({ due_at: null, phase: "asking" });
    expect(row?.paused_ms).toBeGreaterThan(55_000);
    // İzleyicinin kartında sayım durur (soru yeniden gelir, kalan süresiz).
    await nextQuestionFrame(viewer.socket, (q) => q.b === ITEMS[0]?.body && q.e === undefined);
    // Duraklatılmışken zamanlayıcı bir şey yapmaz; yeniden duraklatmak bir şey değiştirmez.
    expect(await tickRun(env.DB, id, Date.now() + 120_000)).toBe("idle");
    expect((await runAction(admin, id, "duraklat", csrf)).body.run?.v).toBe(paused.body.run?.v);

    // Duraklatılmışken soru kapatılırsa sonuç süresi de duraklatılmış olarak bekler.
    const open = await openQuestion(id);
    await questionAction(admin, id, open?.id ?? 0, "kapat", csrf);
    expect(await runRow(id)).toMatchObject({ phase: "showing", due_at: null, paused_ms: 10_000 });

    const resumed = await runAction(admin, id, "devam", csrf);
    expect(resumed.body).toMatchObject({
      ok: true,
      message: "Set sürüyor; süre kaldığı yerden işliyor.",
      run: { pz: false, ph: "showing" },
    });
    const due = Date.parse((await runRow(id))?.due_at ?? "");
    expect(due - Date.now()).toBeGreaterThan(8_000);
    expect(due - Date.now()).toBeLessThanOrEqual(10_000);
    expect(await tickRun(env.DB, id, due + 1)).toBe("changed");
    expect((await openQuestion(id))?.body).toBe(ITEMS[1]?.body);
    // "Sıradaki soru" süreli sette de beklemeden geçer; son soru panelden kapatılınca set biter.
    const next = await runAction(admin, id, "sonraki", csrf, { surum: (await runRow(id))?.updated_at ?? "" });
    expect(next.body.run).toMatchObject({ p: 3, ph: "asking" });
    await questionAction(admin, id, (await openQuestion(id))?.id ?? 0, "kapat", csrf);
    expect(await runRow(id)).toBeNull();
    viewer.socket.close();
  });

  it("yayın biterse süren set de biter", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const set = await insertSet({ questionSeconds: 30 });
    await runAction(admin, id, "baslat", csrf, { set: String(set.id) });
    await env.DB.prepare("UPDATE live_streams SET status = 'ended' WHERE id = ?").bind(id).run();
    await refreshChatRooms(env, [id]);
    expect(await runRow(id)).toBeNull();
    expect((await auditRows("live.set_end")).map((row) => (row.detail as { reason: string }).reason)).toEqual([
      "ended",
    ]);
    // Biten yayında düğmeler set bulamaz.
    expect((await runAction(admin, id, "devam", csrf)).body.kind).toBe("warning");
  });
});
