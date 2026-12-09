// Canlı soru: panelden soru yazma, yayınlama, kapatma ve silme; sohbet odası üzerinden cevaplar (şıklı ve açık
// uçlu), güncel sonucun gönderimi, doğru şıkkın soru kapanana kadar izleyiciye gitmemesi, sohbetin moduna göre
// cevabın gittiği yer, bot doğrulaması ucu, kesin sonucun veritabanına yazılması ve cevapların 24 saat dolmadan
// silinmesi. Bağlantılar gerçek WebSocket'tir; ağ kullanılmaz.
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ChatRoom } from "../../src/chat/room.ts";
import { DEVICE_COOKIE } from "../../src/lib/forms.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { chatRoom, refreshChatRooms } from "../../src/services/chat.ts";
import { CHAT_CLOSE_ENDED, CHAT_RETENTION_MS } from "../../src/shared/chat.ts";
import { QUESTION_VERIFY_PATH } from "../../src/shared/live-question.ts";
import {
  adminSocket,
  connect,
  csrfOf,
  insertStream,
  joined,
  MINUTE,
  moderate,
  post,
  roomRows,
  settle,
  type TestSocket,
  waitFor,
} from "./chat-support.ts";
import { Browser, freshDatabase, hiddenValue, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const BODY = "Altı çizili sözün cümleye kattığı anlam nedir?";
const OPEN_BODY = "En çok hangi soru tipinde zorlanıyorsun?";
const OPTIONS = ["Değerini yitirmek", "Gözden düşmek", "Önem kazanmak"];

function questionsPath(streamId: number): string {
  return `/yonetim/icerik/canli-yayinlar/${streamId}/sorular`;
}

interface QuestionFields {
  tur?: string;
  soru?: string;
  siklar?: string[];
  dogru?: string;
  yayinla?: boolean;
}

function questionForm(csrf: string, fields: QuestionFields, version?: string): FormData {
  const form = new FormData();
  form.set("_csrf", csrf);
  if (version !== undefined) form.set("surum", version);
  form.set("tur", fields.tur ?? "choice");
  form.set("soru", fields.soru ?? BODY);
  (fields.siklar ?? OPTIONS).forEach((option, index) => {
    form.set(`sik_${index}`, option);
  });
  form.set("dogru", fields.dogru ?? "");
  form.set("yayinla", fields.yayinla ? "1" : "0");
  return form;
}

/** Panelden yeni soru (taslak ya da hemen yayında). */
function createQuestion(admin: Browser, streamId: number, csrf: string, fields: QuestionFields = {}) {
  return admin.post(`${questionsPath(streamId)}/yeni`, questionForm(csrf, fields));
}

interface QuestionRow {
  id: number;
  kind: string;
  body: string;
  options: string;
  correct: number | null;
  status: string;
  result: string | null;
  opened_at: string | null;
  closed_at: string | null;
  updated_at: string;
}

async function questionRows(streamId: number): Promise<QuestionRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, kind, body, options, correct, status, result, opened_at, closed_at, updated_at
       FROM live_questions WHERE stream_id = ? ORDER BY id`,
  )
    .bind(streamId)
    .all<QuestionRow>();
  return results;
}

async function lastQuestion(streamId: number): Promise<QuestionRow> {
  const row = (await questionRows(streamId)).at(-1);
  if (!row) throw new Error("Soru yok.");
  return row;
}

/** Panelden yeni soruyu hemen yayınlar; sorunun numarası döner. */
async function publishNew(admin: Browser, streamId: number, csrf: string, fields: QuestionFields = {}) {
  const response = await createQuestion(admin, streamId, csrf, { ...fields, yayinla: true });
  expect(response.status, await response.clone().text()).toBe(303);
  return (await lastQuestion(streamId)).id;
}

/** Sorunun panel işlemi; Canlı sohbet ekranındaki gibi JSON cevap ister. */
function questionAction(
  admin: Browser,
  streamId: number,
  questionId: number,
  action: "yayinla" | "kapat" | "sil",
  csrf: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  const form = new FormData();
  form.set("_csrf", csrf);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return admin.fetch(`${questionsPath(streamId)}/${questionId}/${action}`, {
    method: "POST",
    body: form,
    headers: { Accept: "application/json" },
  });
}

async function auditRows(): Promise<{ action: string; detail: string | null }[]> {
  const { results } = await env.DB.prepare(
    "SELECT action, detail FROM audit_log WHERE action LIKE 'live.question%' ORDER BY id",
  ).all<{ action: string; detail: string | null }>();
  return results;
}

async function setQuestionSettings(values: Partial<typeof DEFAULT_SETTINGS.liveQuestion>): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('liveQuestion', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  )
    .bind(JSON.stringify(values))
    .run();
}

let answerCounter = 0;
type AnswerValue = { ch: number } | { text: string };

function sendAnswer(socket: TestSocket, q: number, value: AnswerValue, ticket?: string): string {
  answerCounter += 1;
  const c = `cevap${answerCounter}`;
  socket.send({ t: "answer", q, c, ...value, ...(ticket ? { ticket } : {}) });
  return c;
}

/** Cevabı gönderir ve odanın "cevabın alındı" çerçevesini bekler. */
function answer(socket: TestSocket, q: number, value: AnswerValue, ticket?: string) {
  const c = sendAnswer(socket, q, value, ticket);
  return socket.next("answered", (frame) => frame.c === c);
}

/** Cevabı gönderir ve odanın hata kodunu döner. */
async function answerError(socket: TestSocket, q: number, value: AnswerValue, ticket?: string): Promise<string> {
  const c = sendAnswer(socket, q, value, ticket);
  return (await socket.next("error", (frame) => frame.c === c)).code;
}

function verifyForm(streamId: number | string): FormData {
  const form = new FormData();
  form.set("yayin", String(streamId));
  return form;
}

async function verifyTicket(browser: Browser, streamId: number): Promise<string> {
  const response = await browser.post(QUESTION_VERIFY_PATH, verifyForm(streamId));
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as { ticket: string }).ticket;
}

/** Sohbete katılmamış, doğrulama biletini almış izleyici (doğrulama ucu cihaz çerezini de yazar). */
async function verifiedViewer(browser: Browser, streamId: number) {
  const ticket = await verifyTicket(browser, streamId);
  const connection = await connect(browser, streamId);
  expect(connection.hello.device).toBe(true);
  return { ...connection, ticket };
}

describe("panelde canlı soru", () => {
  it("taslak yazılır ve yayınlanır; yeni soru yayınlanınca yayındaki kapanır; işlem kaydı soruyu kısaca yazar", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);

    const created = await createQuestion(admin, id, csrf, { dogru: "B" });
    expect(created.status).toBe(303);
    expect(created.headers.get("Location")).toBe(`/yonetim/icerik/canli-yayinlar/${id}#canli-sorular`);
    const draft = await lastQuestion(id);
    expect(draft).toMatchObject({ kind: "choice", body: BODY, status: "draft", correct: 1, opened_at: null });
    expect(JSON.parse(draft.options)).toEqual(OPTIONS);
    expect(await (await admin.get(`/yonetim/icerik/canli-yayinlar/${id}`)).text()).toContain(BODY);

    const published = await questionAction(admin, id, draft.id, "yayinla", csrf, { surum: draft.updated_at });
    expect(published.status).toBe(200);
    expect(published.headers.get("Cache-Control")).toBe("no-store");
    expect(await published.json()).toMatchObject({ ok: true, kind: "success" });
    expect(await lastQuestion(id)).toMatchObject({ status: "open", opened_at: expect.any(String) });

    // İkinci soru hemen yayınlanır: yayındaki soru aynı işlemde kapanır (yayında tek soru olur).
    const second = await publishNew(admin, id, csrf, { tur: "open", soru: OPEN_BODY, dogru: "A" });
    const rows = await questionRows(id);
    expect(rows.map((row) => [row.id, row.status])).toEqual([
      [draft.id, "closed"],
      [second, "open"],
    ]);
    expect(rows[0]?.closed_at).not.toBeNull();
    // Açık uçlu soruda şık ve doğru şık saklanmaz.
    expect(rows[1]).toMatchObject({ kind: "open", options: "[]", correct: null });

    const closed = await questionAction(admin, id, second, "kapat", csrf);
    expect(await closed.json()).toMatchObject({ ok: true, kind: "success" });
    expect((await lastQuestion(id)).status).toBe("closed");
    const again = await questionAction(admin, id, second, "kapat", csrf);
    expect(await again.json()).toMatchObject({ ok: true, kind: "warning", message: "Bu soru zaten kapanmış." });
    const republish = await questionAction(admin, id, draft.id, "yayinla", csrf, { surum: rows[0]?.updated_at ?? "" });
    expect(await republish.json()).toMatchObject({ kind: "warning", message: "Bu soru zaten yayınlanmış." });

    const audit = await auditRows();
    expect(audit.map((row) => row.action)).toEqual([
      "live.question_create",
      "live.question_publish",
      "live.question_publish",
      "live.question_close",
    ]);
    expect(JSON.parse(audit[0]?.detail ?? "")).toEqual({ label: BODY, stream: id });
    expect(JSON.parse(audit[3]?.detail ?? "")).toEqual({ label: OPEN_BODY, stream: id });
  });

  it("hatalı soru kaydedilmez, yazılanlar formda kalır; biten yayında soru yayınlanmaz ama taslak kaydedilir", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const invalid = await createQuestion(admin, id, csrf, { siklar: ["Birinci şık", "", "Üçüncü şık"], dogru: "B" });
    expect(invalid.status).toBe(422);
    const html = await invalid.text();
    expect(html).toContain("B şıkkı boş kalamaz");
    expect(html).toContain('value="Üçüncü şık"');
    expect(await questionRows(id)).toEqual([]);

    const ended = await insertStream({ status: "ended" });
    const late = await createQuestion(admin, ended, csrf, { yayinla: true });
    expect(late.status).toBe(422);
    expect(await late.text()).toContain("Yayın bittiği için soru yayınlanamaz.");
    expect(await questionRows(ended)).toEqual([]);
    expect((await createQuestion(admin, ended, csrf)).status).toBe(303);
    const draft = await lastQuestion(ended);
    const publish = await questionAction(admin, ended, draft.id, "yayinla", csrf, { surum: draft.updated_at });
    expect(publish.status).toBe(422);
    expect(await publish.json()).toMatchObject({ ok: false, kind: "error" });
    expect((await lastQuestion(ended)).status).toBe("draft");
  });

  it("taslak, açıldığı sürümle kaydedilir: arada değiştiyse kaydedilmez (409); yayınlanan soru değiştirilemez", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    await createQuestion(admin, id, csrf);
    const draft = await lastQuestion(id);
    const editPage = await (await admin.get(`${questionsPath(id)}/${draft.id}`)).text();
    const version = hiddenValue(editPage, "surum");
    expect(version).toBe(draft.updated_at);

    const saved = await admin.post(
      `${questionsPath(id)}/${draft.id}`,
      questionForm(csrf, { soru: "Birinci düzenleme", dogru: "C" }, version),
    );
    expect(saved.status).toBe(303);
    expect(await lastQuestion(id)).toMatchObject({ body: "Birinci düzenleme", correct: 2 });

    // Aynı (artık eski) sürümle ikinci kayıt: başka bir sekmede değiştirilmiş gibi.
    const stale = await admin.post(
      `${questionsPath(id)}/${draft.id}`,
      questionForm(csrf, { soru: "Eski sekmeden" }, version),
    );
    expect(stale.status).toBe(409);
    const staleHtml = await stale.text();
    expect(staleHtml).toContain("başka bir yerden değiştirildi");
    expect(staleHtml).toContain(">Eski sekmeden</textarea>");
    expect((await lastQuestion(id)).body).toBe("Birinci düzenleme");

    // Eski sürümle yayınlama ve silme de yapılmaz.
    const publishStale = await questionAction(admin, id, draft.id, "yayinla", csrf, { surum: version });
    expect(publishStale.status).toBe(409);
    expect((await questionAction(admin, id, draft.id, "sil", csrf, { surum: version })).status).toBe(409);

    const current = await lastQuestion(id);
    await questionAction(admin, id, draft.id, "yayinla", csrf, { surum: current.updated_at });
    const locked = await admin.get(`${questionsPath(id)}/${draft.id}`);
    expect(locked.status).toBe(303);
    const edit = await admin.post(
      `${questionsPath(id)}/${draft.id}`,
      questionForm(csrf, { soru: "Yayından sonra" }, current.updated_at),
    );
    expect(edit.status).toBe(303);
    expect((await lastQuestion(id)).body).toBe("Birinci düzenleme");
  });

  it("bir yayında en çok 50 soru olur; taslak sürüm koşuluyla silinir", async () => {
    const id = await insertStream();
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const at = new Date().toISOString();
    await env.DB.batch(
      Array.from({ length: 50 }, (_, index) =>
        env.DB.prepare(
          `INSERT INTO live_questions (stream_id, kind, body, options, status, created_at, updated_at)
           VALUES (?, 'open', ?, '[]', 'draft', ?, ?)`,
        ).bind(id, `Soru ${index + 1}`, at, at),
      ),
    );
    const full = await createQuestion(admin, id, csrf, { yayinla: true });
    expect(full.status).toBe(422);
    expect(await full.text()).toContain("Bir yayında en çok 50 soru olabilir.");
    expect(await questionRows(id)).toHaveLength(50);
    expect((await questionRows(id)).some((row) => row.status === "open")).toBe(false);

    const last = await lastQuestion(id);
    const removed = await questionAction(admin, id, last.id, "sil", csrf, { surum: last.updated_at });
    expect(await removed.json()).toMatchObject({ ok: true, kind: "success", message: "Soru silindi." });
    expect(await questionRows(id)).toHaveLength(49);
    expect((await createQuestion(admin, id, csrf)).status).toBe(303);
    const gone = await questionAction(admin, id, last.id, "sil", csrf, { surum: last.updated_at });
    expect(await gone.json()).toMatchObject({ kind: "warning", message: "Soru zaten silinmiş." });
    expect((await auditRows()).map((row) => row.action)).toEqual(["live.question_delete", "live.question_create"]);
  });
});

describe("yayındaki soru", () => {
  it("yayınlanınca bağlı izleyicilere hemen gider; soru açıkken doğru şık ve sonuç izleyiciye gitmez", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const viewer = await connect(new Browser("203.0.113.120"), id);
    expect(viewer.hello).toMatchObject({ q: null, qa: null, verified: false });

    const qid = await publishNew(admin, id, csrf, { dogru: "B" });
    const view = { id: qid, k: "choice", b: BODY, o: OPTIONS, st: "open" };
    expect((await viewer.socket.next("q")).q).toEqual(view);
    // Yönetim ekranı doğru şıkkı ve sonucu her zaman görür.
    expect((await mod.socket.next("q")).q).toEqual({ ...view, r: { c: [0, 0, 0], n: 0 }, x: 1 });
    // Sonradan bağlanan izleyici soruyu ilk çerçevede alır.
    expect((await connect(new Browser("203.0.113.121"), id)).hello.q).toEqual(view);
    expect(viewer.socket.raw.join("\n")).not.toContain('"x":');

    // Soru sayfanın HTML'inde yoktur (sayfa önbelleğe girer): yalnız sohbet bağlantısından gelir.
    const html = await (await new Browser().get("/canli-yayin")).text();
    expect(html).toContain("data-chat-q");
    expect(html).not.toContain(BODY);
  });

  it("şıklı soru: katılmamış izleyici doğrulama biletiyle bir kez cevaplar; sonucu hemen görür", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf, { dogru: "B" });

    // Cihaz çerezi olmadan cevap alınmaz.
    const anonymous = await connect(new Browser("203.0.113.122"), id);
    expect(await answerError(anonymous.socket, qid, { ch: 0 })).toBe("device");

    const browser = new Browser("203.0.113.123");
    const viewer = await verifiedViewer(browser, id);
    expect(viewer.hello).toMatchObject({ me: null, verified: false, qa: null });
    expect(await answerError(viewer.socket, qid, { ch: 1 })).toBe("verify");
    expect(await answerError(viewer.socket, qid, { ch: 1 }, "bozuk-bilet")).toBe("verify");
    expect(await answerError(viewer.socket, qid, { ch: 3 }, viewer.ticket)).toBe("choice");
    expect(await answerError(viewer.socket, qid, { text: "B" }, viewer.ticket)).toBe("choice");
    expect(await answerError(viewer.socket, qid + 1, { ch: 0 }, viewer.ticket)).toBe("qclosed");

    const done = await answer(viewer.socket, qid, { ch: 1 }, viewer.ticket);
    expect(done).toMatchObject({ id: qid, ch: 1, r: { c: [0, 1, 0], n: 1 } });
    await viewer.socket.next("verified");
    expect(await answerError(viewer.socket, qid, { ch: 2 })).toBe("answered");

    // Aynı cihazın yeni sekmesi cevabı ve güncel sonucu ilk çerçevede alır; doğru şık yine gelmez.
    const tab = await connect(browser, id);
    expect(tab.hello).toMatchObject({ qa: { id: qid, ch: 1 }, verified: true });
    expect(tab.hello.q?.r).toEqual({ c: [0, 1, 0], n: 1 });
    expect(tab.hello.q).not.toHaveProperty("x");

    // Doğrulanmış cihaz sonraki soruyu biletsiz cevaplar.
    const next = await publishNew(admin, id, csrf, { siklar: ["Evet", "Hayır"] });
    await viewer.socket.next("q", (frame) => frame.q?.id === next);
    expect((await answer(viewer.socket, next, { ch: 0 })).r).toEqual({ c: [1, 0], n: 1 });
    // Sohbete katılan izleyici zaten doğrulanmıştır: bilet istenmez.
    const member = await joined(new Browser("203.0.113.124"), id, "Ayşe");
    expect(member.hello.verified).toBe(false);
    expect((await answer(member.socket, next, { ch: 1 })).r).toEqual({ c: [1, 1], n: 2 });

    const rows = await roomRows(id, "SELECT question_id, choice, body, nick FROM answers ORDER BY created_at");
    expect(rows).toEqual([
      { question_id: qid, choice: 1, body: null, nick: null },
      { question_id: next, choice: 0, body: null, nick: null },
      { question_id: next, choice: 1, body: null, nick: null },
    ]);
  });

  it("doğrulama bileti yalnız alındığı yayında ve cihazda geçer", async () => {
    const first = await insertStream({ chat_mode: "open" });
    const second = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, first);
    const qid = await publishNew(admin, second, csrf);

    const browser = new Browser("203.0.113.125");
    const foreign = await verifyTicket(browser, first);
    const viewer = await connect(browser, second);
    expect(await answerError(viewer.socket, qid, { ch: 0 }, foreign)).toBe("verify");

    const other = await verifiedViewer(new Browser("203.0.113.126"), second);
    const own = await verifyTicket(browser, second);
    expect(await answerError(other.socket, qid, { ch: 0 }, own)).toBe("verify");
    expect((await answer(other.socket, qid, { ch: 0 }, other.ticket)).r?.n).toBe(1);
  });

  it("güncel sonuç tek çerçeveyle ve saniyede en çok bir kez herkese gider", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf);
    const observer = await connect(new Browser("203.0.113.130"), id);
    const viewers = await Promise.all(
      [0, 1, 2, 3, 4].map((index) => verifiedViewer(new Browser(`203.0.113.${131 + index}`), id)),
    );
    const codes = viewers.map((viewer, index) => sendAnswer(viewer.socket, qid, { ch: index % 3 }, viewer.ticket));
    await Promise.all(viewers.map((viewer, index) => viewer.socket.next("answered", (f) => f.c === codes[index])));

    // Cevaplamayan izleyici de sonucu alır (tarayıcı, cevaplamadan göstermez); beş cevap en çok iki gönderimde.
    const last = await observer.socket.next("qres", (frame) => frame.r.n === 5, 2500);
    expect(last).toEqual({ t: "qres", id: qid, r: { c: [2, 2, 1], n: 5 } });
    await settle(100);
    expect(observer.socket.raw.filter((raw) => raw.includes('"t":"qres"')).length).toBeLessThanOrEqual(2);
  });

  it("gönderim parçaları gecikse de bir izleyiciye iki sonuç arasında en az bir aralık geçer", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf);
    const viewers = await Promise.all(
      [0, 1, 2, 3, 4].map((index) => verifiedViewer(new Browser(`203.0.113.${140 + index}`), id)),
    );
    // Her izleyicinin sonuç çerçevelerinin geliş anları.
    const arrivals = viewers.map((viewer) => {
      const times: number[] = [];
      viewer.socket.ws.addEventListener("message", (event) => {
        if (typeof event.data === "string" && event.data.startsWith('{"t":"qres"')) times.push(Date.now());
      });
      return times;
    });
    const stub = chatRoom(env, id);
    // Bir çağrıda en çok 2 bağlantı; ilk sonucun parçaları, sırada bekleyen cevapların arkasında kalmış gibi 300'er
    // ms gecikir, sonrakiler gecikmez. Sonuç aralığı 200 ms. Aralık ilk sonucun gönderilmeye başladığı andan
    // sayılsaydı ikinci sonuç ilk sonucun son parçasının hemen arkasından giderdi.
    const slow = await runInDurableObject(stub, (instance: ChatRoom) => {
      instance.fanoutPerCall = 2;
      instance.tallyIntervalMs = 200;
      const prototype = Object.getPrototypeOf(instance) as { drain: () => Promise<void> };
      const original = prototype.drain;
      let calls = 0;
      prototype.drain = async function (this: ChatRoom) {
        calls += 1;
        if (calls <= 2) await new Promise((resolve) => setTimeout(resolve, 300));
        return original.call(this);
      };
      return { restore: () => Object.assign(prototype, { drain: original }) };
    });
    try {
      const [first, ...others] = viewers;
      if (!first) throw new Error("izleyici yok");
      await answer(first.socket, qid, { ch: 0 }, first.ticket);
      await waitFor(() => arrivals.some((times) => times.length > 0));
      // İlk sonuç gönderilirken gelen cevaplar sıradaki gönderime katılır.
      const codes = others.map((viewer) => sendAnswer(viewer.socket, qid, { ch: 1 }, viewer.ticket));
      await Promise.all(others.map((viewer, index) => viewer.socket.next("answered", (f) => f.c === codes[index])));
      await Promise.all(viewers.map((viewer) => viewer.socket.next("qres", (frame) => frame.r.n === 5)));
      await settle(300);
      for (const times of arrivals) {
        expect(times).toHaveLength(2);
        expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(150);
      }
    } finally {
      await runInDurableObject(stub, () => slow.restore());
    }
  });

  it("kapanınca sonuç ve doğru şık herkese gider ve sonuç yazılır; ayar kapatılınca doğru şık izleyiciden kalkar", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const qid = await publishNew(admin, id, csrf, { dogru: "C" });
    const a = await verifiedViewer(new Browser("203.0.113.140"), id);
    const b = await verifiedViewer(new Browser("203.0.113.141"), id);
    const watcher = await connect(new Browser("203.0.113.142"), id);
    await answer(a.socket, qid, { ch: 2 }, a.ticket);
    await answer(b.socket, qid, { ch: 0 }, b.ticket);

    expect(await (await questionAction(admin, id, qid, "kapat", csrf)).json()).toMatchObject({ ok: true });
    const result = { c: [1, 0, 1], n: 2 };
    const closedView = { id: qid, k: "choice", b: BODY, o: OPTIONS, st: "closed", r: result, x: 2 };
    expect((await watcher.socket.next("q", (frame) => frame.q?.st === "closed")).q).toEqual(closedView);
    expect((await mod.socket.next("q", (frame) => frame.q?.st === "closed")).q).toEqual(closedView);
    expect(await lastQuestion(id)).toMatchObject({ status: "closed", result: JSON.stringify(result) });
    expect(await answerError(a.socket, qid, { ch: 1 })).toBe("qclosed");
    // Kapanmış soru, sonradan bağlanan izleyiciye de sonucuyla gider.
    expect((await connect(new Browser("203.0.113.143"), id)).hello.q).toEqual(closedView);

    // Panelde "Kapanınca doğru şıkkı göster" kapatılır: açık odalar hemen öğrenir.
    const page = await (await admin.get("/yonetim/sayfalar/canli-soru")).text();
    const form = new FormData();
    form.set("_csrf", hiddenValue(page, "_csrf"));
    form.set("surum", /name="surum" value="([^"]*)"/.exec(page)?.[1] ?? "");
    for (const [name, value] of Object.entries(DEFAULT_SETTINGS.liveQuestion)) {
      if (typeof value === "string") form.set(name, value);
    }
    expect((await admin.post("/yonetim/sayfalar/canli-soru", form)).status).toBe(303);
    const { x: _correct, ...withoutCorrect } = closedView;
    expect((await watcher.socket.next("q", (frame) => frame.q?.x === undefined)).q).toEqual(withoutCorrect);
    expect((await connect(new Browser("203.0.113.144"), id)).hello.q).toEqual(withoutCorrect);
    expect((await mod.socket.next("q", (frame) => frame.q?.st === "closed")).q?.x).toBe(2);
  });

  it("açık uçlu soru: herkese açık sohbette katılmadan cevaplanmaz; katılanın cevabı sohbette işaretle görünür", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const qid = await publishNew(admin, id, csrf, { tur: "open", soru: OPEN_BODY });
    expect((await mod.socket.next("q")).q).toEqual({
      id: qid,
      k: "open",
      b: OPEN_BODY,
      o: [],
      st: "open",
      r: { c: [], n: 0 },
    });

    const outsider = await verifiedViewer(new Browser("203.0.113.150"), id);
    expect(await answerError(outsider.socket, qid, { text: "Paragrafta anlam" }, outsider.ticket)).toBe("join");
    // Şık gönderilmesi açık uçlu soruda boş cevap sayılır.
    expect(await answerError(outsider.socket, qid, { ch: 0 }, outsider.ticket)).toBe("empty");

    const writer = await joined(new Browser("203.0.113.151"), id, "Ayşe");
    expect(await answerError(writer.socket, qid, { text: "   " })).toBe("empty");
    expect(await answerError(writer.socket, qid, { text: "bakın: ornek.com" })).toBe("link");
    const done = await answer(writer.socket, qid, { text: "  Paragrafta   anlam " });
    expect(done).toEqual({ t: "answered", id: qid, c: expect.any(String) });
    const shown = await outsider.socket.next("msg");
    expect(shown.m).toMatchObject({ n: "Ayşe", b: "Paragrafta anlam", r: 1 });
    expect(shown.m).not.toHaveProperty("a");
    expect(await answerError(writer.socket, qid, { text: "İkinci cevap" })).toBe("answered");
    // Sonuç (cevap sayısı) açık uçlu soruda yalnız yöneticiye gider.
    expect((await mod.socket.next("qres")).r).toEqual({ c: [], n: 1 });
    await outsider.socket.none("qres", 1200);
    // Sohbete düşen cevap odada metniyle yalnız mesaj olarak durur; cevap kaydında metin ve ad tutulmaz.
    expect(await roomRows(id, "SELECT choice, body, nick FROM answers")).toEqual([
      { choice: null, body: null, nick: null },
    ]);
  });

  it("onaylı sohbette cevap onay kuyruğuna düşer, onaylanınca herkes görür", async () => {
    const id = await insertStream({ chat_mode: "approval" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const mod = await adminSocket(admin, id);
    const qid = await publishNew(admin, id, csrf, { tur: "open", soru: OPEN_BODY });
    const reader = await connect(new Browser("203.0.113.160"), id);
    const writer = await joined(new Browser("203.0.113.161"), id, "Mehmet");
    await answer(writer.socket, qid, { text: "Sözcükte anlam" });
    const mine = await writer.socket.next("mine");
    expect(mine.m).toMatchObject({ n: "Mehmet", b: "Sözcükte anlam", r: 1 });
    expect(mine.m).not.toHaveProperty("q");
    const pending = await mod.socket.next("pending");
    expect(pending.m).toMatchObject({ id: mine.m.id, r: 1 });
    await reader.socket.none("msg");

    const approved = await moderate(admin, id, "onayla", { mesaj: String(mine.m.id) }, { csrf });
    expect(approved.status).toBe(200);
    expect((await reader.socket.next("msg")).m).toMatchObject({ n: "Mehmet", b: "Sözcükte anlam", r: 1 });
  });

  it("Sadece yönetici ve Yorum kapalı modlarında açık uçlu cevap yalnız yöneticiye gider", async () => {
    const admin = await signedInAdmin();
    for (const mode of ["admins", "closed"] as const) {
      const id = await insertStream({ chat_mode: mode });
      const csrf = await csrfOf(admin, id);
      const mod = await adminSocket(admin, id);
      const qid = await publishNew(admin, id, csrf, { tur: "open", soru: OPEN_BODY });
      await mod.socket.next("qanswers", (frame) => frame.id === qid);
      const reader = await connect(new Browser("203.0.113.170"), id);
      // Bu modlarda sohbete katılınamaz: cevap takma adsız, doğrulamayla alınır.
      const viewer = await verifiedViewer(new Browser("203.0.113.171"), id);
      expect(await answerError(viewer.socket, qid, { text: "Cümlede anlam" })).toBe("verify");
      await answer(viewer.socket, qid, { text: "Cümlede anlam" }, viewer.ticket);

      const received = await mod.socket.next("qanswer");
      expect(received).toMatchObject({ id: qid, a: { n: null, b: "Cümlede anlam", at: expect.any(Number) } });
      await reader.socket.none("msg");
      await reader.socket.none("qanswer");
      // Sonradan açılan yönetim ekranı da cevapları alır; cevap odada yalnız bu yüzden metniyle saklanır.
      const late = await adminSocket(admin, id);
      expect((await late.socket.next("qanswers")).answers).toEqual([received.a]);
      expect(await roomRows(id, "SELECT body, nick FROM answers")).toEqual([{ body: "Cümlede anlam", nick: null }]);
      expect(JSON.stringify(await auditRows())).not.toContain("Cümlede anlam");
    }
  });

  it("“Tek tek cevaplar sohbette görünsün” açıkken katılmış izleyicinin şıklı cevabı sohbete düşer", async () => {
    await setQuestionSettings({ choicesInChat: true });
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf);
    const reader = await connect(new Browser("203.0.113.180"), id);
    const member = await joined(new Browser("203.0.113.181"), id, "Zeynep");
    await answer(member.socket, qid, { ch: 1 });
    expect((await reader.socket.next("msg")).m).toMatchObject({ n: "Zeynep", b: "B) Gözden düşmek", r: 1 });
    // Katılmamış izleyicinin cevabı yalnız sayılır.
    const outsider = await verifiedViewer(new Browser("203.0.113.182"), id);
    expect((await answer(outsider.socket, qid, { ch: 0 }, outsider.ticket)).r).toEqual({ c: [1, 1, 0], n: 2 });
    await reader.socket.none("msg");

    // Şıklar yalnız harfse (soru yayında ekranda gösteriliyorsa) sohbete yalnız harf düşer.
    const letters = await publishNew(admin, id, csrf, { siklar: ["A", "B", "C", "D"] });
    await member.socket.next("q", (frame) => frame.q?.id === letters);
    await answer(member.socket, letters, { ch: 3 });
    expect((await reader.socket.next("msg")).m).toMatchObject({ n: "Zeynep", b: "D", r: 1 });
  });

  it("engellenen izleyici cevaplayamaz", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const spammer = await joined(new Browser("203.0.113.185"), id, "Reklamcı");
    const spam = await post(spammer.socket, "Reklam");
    await moderate(admin, id, "engelle", { mesaj: String(spam.id) }, { csrf });
    await spammer.socket.next("blocked");
    const qid = await publishNew(admin, id, csrf);
    await spammer.socket.next("q");
    expect(await answerError(spammer.socket, qid, { ch: 0 })).toBe("blocked");
  });

  it("yayın bitince yayındaki soru kapanır, sonucu yazılır ve izleyiciye gider", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf, { dogru: "A" });
    const viewer = await verifiedViewer(new Browser("203.0.113.190"), id);
    await answer(viewer.socket, qid, { ch: 0 }, viewer.ticket);

    await env.DB.prepare("UPDATE live_streams SET status = 'ended', updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), id)
      .run();
    await refreshChatRooms(env, [id]);
    const result = { c: [1, 0, 0], n: 1 };
    expect((await viewer.socket.next("q")).q).toMatchObject({ id: qid, st: "closed", r: result, x: 0 });
    await viewer.socket.next("end");
    expect((await viewer.socket.closed).code).toBe(CHAT_CLOSE_ENDED);
    expect(await lastQuestion(id)).toMatchObject({
      status: "closed",
      closed_at: expect.any(String),
      result: JSON.stringify(result),
    });
  });

  it("yayınlanmış soru silinince odadaki cevapları da silinir ve izleyicinin ekranından kalkar", async () => {
    const id = await insertStream({ chat_mode: "open" });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const earlier = await publishNew(admin, id, csrf, { soru: "Önceki soru" });
    const qid = await publishNew(admin, id, csrf);
    const viewer = await verifiedViewer(new Browser("203.0.113.195"), id);
    await answer(viewer.socket, qid, { ch: 0 }, viewer.ticket);
    expect(await roomRows(id, "SELECT question_id FROM answers")).toEqual([{ question_id: qid }]);

    const row = await lastQuestion(id);
    const removed = await questionAction(admin, id, qid, "sil", csrf, { surum: row.updated_at });
    expect(await removed.json()).toMatchObject({ ok: true });
    expect(await roomRows(id, "SELECT question_id FROM answers")).toEqual([]);
    // Ekranda, en son yayınlanıp kapanan soru görünür.
    expect((await viewer.socket.next("q", (frame) => frame.q?.id !== qid)).q).toMatchObject({
      id: earlier,
      st: "closed",
    });
    await env.DB.prepare("DELETE FROM live_questions WHERE id = ?").bind(earlier).run();
    await refreshChatRooms(env, [id]);
    expect((await viewer.socket.next("q", (frame) => frame.q === null)).q).toBeNull();
  });
});

describe("doğrulama ucu", () => {
  it("yalnız sürmekte olan yayın için bilet verir; cihaz çerezini yazar ve önbelleğe alınmaz", async () => {
    const browser = new Browser("203.0.113.200");
    expect((await browser.post(QUESTION_VERIFY_PATH, verifyForm("abc"))).status).toBe(422);
    expect((await browser.post(QUESTION_VERIFY_PATH, verifyForm(999))).status).toBe(404);
    const ended = await insertStream({ status: "ended" });
    expect((await browser.post(QUESTION_VERIFY_PATH, verifyForm(ended))).status).toBe(410);
    // Başka siteden gönderilen istek kabul edilmez.
    const id = await insertStream({ chat_mode: "closed" });
    expect(
      (await browser.post(QUESTION_VERIFY_PATH, verifyForm(id), { origin: "https://baska-site.example" })).status,
    ).toBe(403);
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(false);

    const response = await browser.post(QUESTION_VERIFY_PATH, verifyForm(id));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(Object.keys((await response.json()) as object)).toEqual(["ticket"]);
    expect(browser.cookies.has(DEVICE_COOKIE)).toBe(true);
  });
});

describe("kişisel verilerin saklanması (en çok 24 saat)", () => {
  it("cevaplar ve doğrulama kayıtları 24 saat dolmadan silinir; silinmeden önce sonuç yazılır", async () => {
    const id = await insertStream({ chat_mode: "open", starts_at: new Date(Date.now() - 5 * MINUTE).toISOString() });
    const admin = await signedInAdmin();
    const csrf = await csrfOf(admin, id);
    const qid = await publishNew(admin, id, csrf);
    const first = await verifiedViewer(new Browser("203.0.113.210"), id);
    const second = await verifiedViewer(new Browser("203.0.113.211"), id);
    await answer(first.socket, qid, { ch: 0 }, first.ticket);
    await answer(second.socket, qid, { ch: 2 }, second.ticket);

    const stub = chatRoom(env, id);
    const created = Number((await roomRows(id, "SELECT MIN(created_at) AS at FROM verified"))[0]?.at);
    const alarm = await runInDurableObject(stub, (_instance: ChatRoom, state) => state.storage.getAlarm());
    expect(alarm).not.toBeNull();
    expect(alarm ?? 0).toBeLessThan(created + CHAT_RETENTION_MS);
    // Zamanlayıcı erken çalışırsa hiçbir şey silinmez.
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await roomRows(id, "SELECT COUNT(*) AS n FROM answers")).toEqual([{ n: 2 }]);

    const purged = await runInDurableObject(stub, (instance: ChatRoom) =>
      instance.purge(Date.now() + CHAT_RETENTION_MS),
    );
    expect(purged).toMatchObject({ answers: 2, verified: 2 });
    expect(await roomRows(id, "SELECT COUNT(*) AS n FROM answers")).toEqual([{ n: 0 }]);
    expect(await roomRows(id, "SELECT COUNT(*) AS n FROM verified")).toEqual([{ n: 0 }]);
    // Soru hâlâ yayındaydı: cevaplar silinmeden önce sayıldı ve soru kapandı.
    expect(await lastQuestion(id)).toMatchObject({ status: "closed", result: JSON.stringify({ c: [1, 0, 1], n: 2 }) });
  });
});
