// Soru oyları: beğenme, değiştirme, geri alma, betiksiz gönderim, sınırlar, önbellek ve KVKK saklama süresi.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { hmacHex } from "../../src/lib/crypto.ts";
import { runRetention } from "../../src/services/maintenance.ts";
import { LIMITS } from "../../src/shared/limits.ts";
import { Browser, freshDatabase, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const SLUG = "paragrafta-ana-dusunce-nasil-bulunur";

function hex64(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function insertQuestion(status: "published" | "pending" = "published"): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO questions (status, body, public_body, slug, answer_md, tracking_hash, idempotency_key,
                            consent_version, answered_at, published_at)
     VALUES (?1, 'Paragrafta ana düşünce nasıl bulunur?', 'Paragrafta ana düşünce nasıl bulunur?', ?2,
             'Ana düşünce, paragrafın bütününe yayılan iletidir.', ?3, ?4, '2026-12-08', ?5, ?5)
     RETURNING id`,
  )
    .bind(status, SLUG, hex64(), hex64(), status === "published" ? new Date().toISOString() : null)
    .first<{ id: number }>();
  return row?.id ?? 0;
}

interface VoteJson {
  mine: number;
  likes: number;
  dislikes: number;
  at: number;
}

function vote(browser: Browser, id: number, value: string, init: { origin?: string | null } = {}): Promise<Response> {
  const form = new FormData();
  form.set("oy", value);
  return browser.fetch(`/sorular/${id}/oy`, {
    method: "POST",
    body: form,
    headers: { Accept: "application/json" },
    ...init,
  });
}

async function voteJson(browser: Browser, id: number, value: string): Promise<VoteJson> {
  const response = await vote(browser, id, value);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

async function voteCounts() {
  const rows = await env.DB.prepare("SELECT scope, hash, day, actions FROM vote_counts ORDER BY scope").all<{
    scope: string;
    hash: string;
    day: string;
    actions: number;
  }>();
  return rows.results;
}

async function counts(id: number) {
  return env.DB.prepare("SELECT like_count AS likes, dislike_count AS dislikes FROM questions WHERE id = ?")
    .bind(id)
    .first<{ likes: number; dislikes: number }>();
}

async function voteRows(id: number) {
  const rows = await env.DB.prepare(
    "SELECT voter_hash, value, ip_hash FROM question_votes WHERE question_id = ? ORDER BY value DESC",
  )
    .bind(id)
    .all<{ voter_hash: string; value: number; ip_hash: string | null }>();
  return rows.results;
}

describe("soru oyları", () => {
  it("beğenme, değiştirme ve geri alma sayıları doğru tutar; cihaz başına tek oy sayılır", async () => {
    const id = await insertQuestion();
    const first = new Browser("203.0.113.10");
    const before = Date.now();

    const liked = await voteJson(first, id, "1");
    expect(liked).toMatchObject({ mine: 1, likes: 1, dislikes: 0 });
    expect(liked.at).toBeGreaterThanOrEqual(before);
    // İlk oyda cihaz çerezi yazılır; oy kaydında çerezin kendisi değil özeti durur.
    const device = first.cookies.get("kb_cihaz") ?? "";
    expect(device).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = await voteRows(id);
    expect(row?.voter_hash).toBe(await hmacHex(env.HASH_SECRET, "device", device));
    expect(row?.ip_hash).toBe(await hmacHex(env.HASH_SECRET, "ip", "203.0.113.10"));

    // Aynı oy ikinci kez sayılmaz.
    expect(await voteJson(first, id, "1")).toMatchObject({ mine: 1, likes: 1, dislikes: 0 });
    // Oy değiştirilir.
    expect(await voteJson(first, id, "-1")).toMatchObject({ mine: -1, likes: 0, dislikes: 1 });
    // Başka bir cihaz aynı ağdan ayrı oy verir.
    const second = new Browser("203.0.113.10");
    expect(await voteJson(second, id, "-1")).toMatchObject({ mine: -1, likes: 0, dislikes: 2 });
    expect(await voteJson(second, id, "1")).toMatchObject({ mine: 1, likes: 1, dislikes: 1 });
    // Geri alma: oy kaydı silinir, sayı düşer; olmayan oyu geri almak bir şey değiştirmez.
    expect(await voteJson(first, id, "0")).toMatchObject({ mine: 0, likes: 1, dislikes: 0 });
    expect(await voteJson(first, id, "0")).toMatchObject({ mine: 0, likes: 1, dislikes: 0 });
    expect(await counts(id)).toEqual({ likes: 1, dislikes: 0 });
    expect((await voteRows(id)).map((vote) => vote.value)).toEqual([1]);
  });

  it("betik çalışmazsa form gönderilir ve soru sayfasının oy bölümüne dönülür; sayılar sayfalarda görünür", async () => {
    const id = await insertQuestion();
    const browser = new Browser();
    const page = `/sorular/${id}-${SLUG}`;

    const before = await (await browser.get(page)).text();
    expect(before).toContain(`<form class="votes" method="post" action="/sorular/${id}/oy" data-votes="${id}"`);
    expect(before).toContain('id="oylar"');
    expect(before).toContain('<p class="votes__prompt">Bu soru-cevap işine yaradı mı?</p>');
    expect(before).toContain('aria-label="Beğendim"');
    expect(before).toContain('aria-label="Beğenmedim"');
    expect(before).not.toContain("Beğenme oranı");

    const form = new FormData();
    form.set("oy", "1");
    const response = await browser.post(`/sorular/${id}/oy`, form);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${page}#oylar`);

    const after = await (await browser.get(page)).text();
    expect(after).toContain('aria-label="Beğendim (1 oy)"');
    expect(after).toContain('<span class="vote__count" data-vote-count="true">1</span>');
    expect(after).toContain("Beğenme oranı %100 · 1 oy");
    // Sayfadaki sayıların okunduğu an formda yazar (betik, tarayıcıdaki daha yeni oyla karşılaştırır).
    expect(after).toMatch(new RegExp(`data-votes="${id}" data-votes-at="\\d{13}"`));

    // Soru kartında küçük hâli: soru cümlesi ve oran yazısı yok.
    const list = await (await browser.get("/sorular")).text();
    const start = list.indexOf('<article class="qa-card">');
    const card = list.slice(start, list.indexOf("</article>", start));
    expect(start).toBeGreaterThan(0);
    expect(card).toContain(`<form class="votes votes--compact" method="post" action="/sorular/${id}/oy"`);
    expect(card).toContain('aria-label="Beğendim (1 oy)"');
    expect(card).not.toContain("votes__prompt");
    expect(card).not.toContain("Beğenme oranı");
    expect(card).not.toContain('id="oylar"');
  });

  it("oy değişince yalnız sorunun sayfası önbellekten silinir; listeler süre dolunca tazelenir", async () => {
    const id = await insertQuestion();
    const visitor = new Browser();
    visitor.envOverride = { PUBLIC_CACHE_SECONDS: "120" };
    const page = `/sorular/${id}-${SLUG}`;
    for (const path of [page, "/sorular"]) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("HIT");
    }
    expect((await vote(visitor, id, "1")).status).toBe(200);
    const fresh = await visitor.get(page);
    expect(fresh.headers.get("X-Cache")).toBe("MISS");
    expect(await fresh.text()).toContain('aria-label="Beğendim (1 oy)"');
    // Liste önbellekteki kopyadan gelir (sayılar tarayıcıdaki kayıtla düzeltilir; src/client/site.ts).
    const list = await visitor.get("/sorular");
    expect(list.headers.get("X-Cache")).toBe("HIT");
    const listHtml = await list.text();
    expect(listHtml).toContain('aria-label="Beğendim"');
    expect(listHtml).not.toContain("Beğendim (1 oy)");
    // Oyu değişmeyen istek sayfayı silmez.
    expect((await visitor.get(page)).headers.get("X-Cache")).toBe("HIT");
    expect((await vote(visitor, id, "1")).status).toBe(200);
    expect((await visitor.get(page)).headers.get("X-Cache")).toBe("HIT");
  });

  it("yayında olmayan ya da olmayan soruya oy verilmez; anlaşılmayan oy reddedilir", async () => {
    const pending = await insertQuestion("pending");
    const browser = new Browser();
    for (const id of [pending, 999]) {
      const response = await vote(browser, id, "1");
      expect(response.status, String(id)).toBe(404);
      expect(response.headers.get("Content-Type")).toContain("application/problem+json");
      expect(((await response.json()) as { detail: string }).detail).toBe("Bu soru yayından kaldırılmış olabilir.");
    }
    const id = await insertQuestion();
    for (const value of ["2", "", "beğen", "1.0"]) {
      const response = await vote(browser, id, value);
      expect(response.status, value).toBe(422);
      expect(((await response.json()) as { detail: string }).detail).toBe(
        "Oy anlaşılamadı. Lütfen sayfayı yenileyip tekrar dene.",
      );
    }
    expect(await voteRows(pending)).toEqual([]);
    expect(await voteRows(id)).toEqual([]);
    expect(await counts(pending)).toEqual({ likes: 0, dislikes: 0 });
  });

  it("başka bir siteden gönderilen oy reddedilir", async () => {
    const id = await insertQuestion();
    const response = await vote(new Browser(), id, "1", { origin: "https://baska-site.example" });
    expect(response.status).toBe(403);
    expect(await voteRows(id)).toEqual([]);
    expect(await counts(id)).toEqual({ likes: 0, dislikes: 0 });
  });

  it("aynı ağdan bir soruya kısa sürede sınırlı sayıda yeni oy verilir; oy değiştirmek ve başka ağ serbesttir", async () => {
    const id = await insertQuestion();
    const limit = LIMITS.votes.perIpPerQuestionPerDay;
    const voters: Browser[] = [];
    for (let i = 0; i < limit; i++) {
      const voter = new Browser("198.51.100.7");
      expect((await vote(voter, id, "1")).status, `oy ${i + 1}`).toBe(200);
      voters.push(voter);
    }
    const blocked = await vote(new Browser("198.51.100.7"), id, "1");
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { detail: string }).detail).toBe(
      "Bu ağdan kısa sürede çok fazla oy verildi. Lütfen daha sonra tekrar dene.",
    );
    // Oyunu değiştiren ya da geri alan engellenmez.
    expect((await vote(voters[0] as Browser, id, "-1")).status).toBe(200);
    expect((await vote(voters[1] as Browser, id, "0")).status).toBe(200);
    // Başka ağdan oy verilebilir.
    expect((await vote(new Browser("192.0.2.55"), id, "1")).status).toBe(200);
    expect(await counts(id)).toEqual({ likes: limit - 2 + 1, dislikes: 1 });
  });

  it("sorunun oyları panelde görünür; yayından kalkan soruya oy verilemez, sayılar korunur", async () => {
    const id = await insertQuestion();
    expect((await vote(new Browser("203.0.113.1"), id, "1")).status).toBe(200);
    expect((await vote(new Browser("203.0.113.2"), id, "1")).status).toBe(200);
    expect((await vote(new Browser("203.0.113.3"), id, "-1")).status).toBe(200);
    const admin = await signedInAdmin();
    const panel = await (await admin.get(`/yonetim/sorular/${id}`)).text();
    expect(panel).toContain("<dt>Ziyaretçi oyları</dt><dd>2 beğendi · 1 beğenmedi</dd>");

    await env.DB.prepare("UPDATE questions SET status = 'private' WHERE id = ?").bind(id).run();
    expect((await vote(new Browser("203.0.113.4"), id, "1")).status).toBe(404);
    expect(await counts(id)).toEqual({ likes: 2, dislikes: 1 });
    expect(await (await admin.get(`/yonetim/sorular/${id}`)).text()).toContain(
      "<dt>Ziyaretçi oyları</dt><dd>2 beğendi · 1 beğenmedi</dd>",
    );
  });

  it("her oy işlemi cihazın, ağın ve sitenin günlük sayacına sayılır; oyu değişmeyen istek sayılmaz", async () => {
    const id = await insertQuestion();
    const visitor = new Browser("203.0.113.40");
    expect(await voteJson(visitor, id, "1")).toMatchObject({ mine: 1 });
    expect(await voteJson(visitor, id, "1")).toMatchObject({ mine: 1 });
    expect(await voteJson(visitor, id, "-1")).toMatchObject({ mine: -1 });
    expect(await voteJson(visitor, id, "0")).toMatchObject({ mine: 0 });
    expect(await voteJson(visitor, id, "0")).toMatchObject({ mine: 0 });
    const device = await hmacHex(env.HASH_SECRET, "device", visitor.cookies.get("kb_cihaz") ?? "");
    const ip = await hmacHex(env.HASH_SECRET, "ip", "203.0.113.40");
    const day = new Date().toISOString().slice(0, 10);
    expect(await voteCounts()).toEqual([
      { scope: "device", hash: device, day, actions: 3 },
      { scope: "ip", hash: ip, day, actions: 3 },
      { scope: "site", hash: "", day, actions: 3 },
    ]);
  });

  it("cihazın günlük oy işlemi sınırı oy değiştirmeyi ve geri almayı da kapsar; sınırdaki istek bir şey yazmaz", async () => {
    const id = await insertQuestion();
    const visitor = new Browser("203.0.113.41");
    expect(await voteJson(visitor, id, "1")).toMatchObject({ mine: 1, likes: 1 });
    const device = await hmacHex(env.HASH_SECRET, "device", visitor.cookies.get("kb_cihaz") ?? "");
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("UPDATE vote_counts SET actions = ? WHERE scope = 'device' AND hash = ? AND day = ?")
      .bind(LIMITS.votes.actionsPerDevicePerDay, device, day)
      .run();
    for (const value of ["-1", "0"]) {
      const blocked = await vote(visitor, id, value);
      expect(blocked.status, value).toBe(429);
      expect(((await blocked.json()) as { detail: string }).detail).toBe(
        "Bugün çok fazla oy verdin ya da oyunu çok kez değiştirdin. Yarın tekrar dene.",
      );
    }
    // Oyu değişmeyen istek sınırda da yanıtlanır; hiçbir şey değişmez.
    expect(await voteJson(visitor, id, "1")).toMatchObject({ mine: 1, likes: 1 });
    expect(await counts(id)).toEqual({ likes: 1, dislikes: 0 });
    const site = await env.DB.prepare("SELECT actions FROM vote_counts WHERE scope = 'site'").first<{
      actions: number;
    }>();
    expect(site?.actions).toBe(1);
    // Başka cihaz oy verebilir.
    expect((await vote(new Browser("203.0.113.41"), id, "1")).status).toBe(200);
    // Ertesi gün sayaç yeniden başlar: eski günün satırları bakım göreviyle silinir.
    await env.DB.prepare("UPDATE vote_counts SET day = '2000-01-01' WHERE scope = 'device' AND hash = ?")
      .bind(device)
      .run();
    expect((await vote(visitor, id, "-1")).status).toBe(200);
    const summary = await runRetention(env);
    expect(summary.voteCounts).toBe(1);
  });

  it("ağın ve bütün sitenin günlük oy işlemi sınırı", async () => {
    const id = await insertQuestion();
    const day = new Date().toISOString().slice(0, 10);
    const ip = await hmacHex(env.HASH_SECRET, "ip", "198.51.100.90");
    await env.DB.prepare("INSERT INTO vote_counts (scope, hash, day, actions) VALUES ('ip', ?, ?, ?)")
      .bind(ip, day, LIMITS.votes.actionsPerIpPerDay)
      .run();
    const fromNetwork = await vote(new Browser("198.51.100.90"), id, "1");
    expect(fromNetwork.status).toBe(429);
    expect(((await fromNetwork.json()) as { detail: string }).detail).toBe(
      "Bu ağdan bugün çok fazla oy verildi. Lütfen daha sonra tekrar dene.",
    );
    expect((await vote(new Browser("198.51.100.91"), id, "1")).status).toBe(200);

    await env.DB.prepare("UPDATE vote_counts SET actions = ? WHERE scope = 'site' AND day = ?")
      .bind(LIMITS.votes.actionsPerDay, day)
      .run();
    const anyone = await vote(new Browser("192.0.2.91"), id, "1");
    expect(anyone.status).toBe(429);
    expect(((await anyone.json()) as { detail: string }).detail).toBe(
      "Bugün çok sayıda oy verildi. Oylar yarın yeniden açılacak.",
    );
    expect(await counts(id)).toEqual({ likes: 1, dislikes: 0 });
  });

  it("aynı anda gelen oy işlemleri cihazın günlük sınırını birlikte aşamaz; aynı oy iki kez gelse de sayılar bozulmaz", async () => {
    const ids = [await insertQuestion()];
    for (let i = 0; i < 5; i++) ids.push(await insertQuestion());
    const [firstId, ...others] = ids as [number, ...number[]];
    const visitor = new Browser("203.0.113.60");
    // İlk oy cihaz çerezini yazar. Sonra aynı oy aynı anda iki kez gelir: tek kayıt, tek beğeni.
    expect(await voteJson(visitor, firstId, "-1")).toMatchObject({ mine: -1, likes: 0, dislikes: 1 });
    const twice = await Promise.all([vote(visitor, firstId, "1"), vote(visitor, firstId, "1")]);
    expect(twice.map((response) => response.status)).toEqual([200, 200]);
    expect(await counts(firstId)).toEqual({ likes: 1, dislikes: 0 });
    expect((await voteRows(firstId)).map((row) => row.value)).toEqual([1]);

    const device = await hmacHex(env.HASH_SECRET, "device", visitor.cookies.get("kb_cihaz") ?? "");
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("UPDATE vote_counts SET actions = ? WHERE scope = 'device' AND hash = ? AND day = ?")
      .bind(LIMITS.votes.actionsPerDevicePerDay - 2, device, day)
      .run();
    const responses = await Promise.all(others.map((id) => vote(visitor, id, "1")));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 200, 429, 429, 429]);
    for (const response of responses.filter((item) => item.status === 429)) {
      expect(((await response.json()) as { detail: string }).detail).toBe(
        "Bugün çok fazla oy verdin ya da oyunu çok kez değiştirdin. Yarın tekrar dene.",
      );
    }
    const deviceRow = await env.DB.prepare("SELECT actions FROM vote_counts WHERE scope = 'device' AND hash = ?")
      .bind(device)
      .first<{ actions: number }>();
    expect(deviceRow?.actions).toBe(LIMITS.votes.actionsPerDevicePerDay);
    // Yazılmayan oyların hiçbir izi kalmaz: sayılar oy kayıtlarıyla aynı.
    let likes = 0;
    let rows = 0;
    for (const id of others) {
      likes += (await counts(id))?.likes ?? 0;
      rows += (await voteRows(id)).length;
    }
    expect({ likes, rows }).toEqual({ likes: 2, rows: 2 });
  });

  it("aynı ağdan aynı anda gelen yeni oylar ağın soru başına sınırını birlikte aşamaz", async () => {
    const id = await insertQuestion();
    const limit = LIMITS.votes.perIpPerQuestionPerDay;
    const responses = await Promise.all(
      Array.from({ length: limit + 5 }, () => vote(new Browser("198.51.100.70"), id, "1")),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(limit);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
    for (const response of responses.filter((item) => item.status === 429)) {
      expect(((await response.json()) as { detail: string }).detail).toBe(
        "Bu ağdan kısa sürede çok fazla oy verildi. Lütfen daha sonra tekrar dene.",
      );
    }
    expect(await counts(id)).toEqual({ likes: limit, dislikes: 0 });
    expect(await voteRows(id)).toHaveLength(limit);
    const ip = await hmacHex(env.HASH_SECRET, "ip", "198.51.100.70");
    const counters = (await voteCounts()).filter((row) => row.scope !== "device");
    expect(counters.map(({ scope, hash, actions }) => ({ scope, hash, actions }))).toEqual([
      { scope: "ip", hash: ip, actions: limit },
      { scope: "site", hash: "", actions: limit },
    ]);
  });

  it("oy kayıtları 30 gün sonra silinir, sayılar kalır; soru silinince oy kayıtları da silinir", async () => {
    const id = await insertQuestion();
    expect((await vote(new Browser("203.0.113.1"), id, "1")).status).toBe(200);
    expect((await vote(new Browser("203.0.113.2"), id, "-1")).status).toBe(200);
    expect((await vote(new Browser("203.0.113.3"), id, "1")).status).toBe(200);
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE question_votes SET created_at = ? WHERE value = -1").bind(old).run();

    const summary = await runRetention(env);
    expect(summary.voteRecords).toBe(1);
    expect((await voteRows(id)).map((row) => row.value)).toEqual([1, 1]);
    expect(await counts(id)).toEqual({ likes: 2, dislikes: 1 });

    await env.DB.prepare("DELETE FROM questions WHERE id = ?").bind(id).run();
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM question_votes").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});
