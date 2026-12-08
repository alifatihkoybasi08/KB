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

  it("oy verilince soru sayfasının ve listenin önbellekteki kopyası silinir", async () => {
    const id = await insertQuestion();
    const visitor = new Browser();
    visitor.envOverride = { PUBLIC_CACHE_SECONDS: "120" };
    const page = `/sorular/${id}-${SLUG}`;
    for (const path of [page, "/sorular"]) {
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("MISS");
      expect((await visitor.get(path)).headers.get("X-Cache"), path).toBe("HIT");
    }
    expect((await vote(visitor, id, "1")).status).toBe(200);
    for (const path of [page, "/sorular"]) {
      const fresh = await visitor.get(path);
      expect(fresh.headers.get("X-Cache"), path).toBe("MISS");
      expect(await fresh.text(), path).toContain('aria-label="Beğendim (1 oy)"');
    }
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
