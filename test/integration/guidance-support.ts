// Rehberlik testlerinin ortak yardımcıları: deneme, ortak metin, soru, öneri kayıtları ve panel formu gönderimi.
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { type Browser, hiddenValue } from "./helpers.ts";

export type Row = Record<string, string | number | null>;

/** Kaydı verilen sütunlarla yazar, kimliğini döner. */
export async function insert(table: string, row: Row): Promise<number> {
  const names = Object.keys(row);
  const inserted = await env.DB.prepare(
    `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING id`,
  )
    .bind(...Object.values(row))
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

export const EXAM_SLUG = "turkce-denemesi";

export const insertExam = (fields: Row = {}): Promise<number> =>
  insert("quiz_categories", {
    slug: EXAM_SLUG,
    name: "Türkçe denemesi",
    default_prompt: "Doğru cevap hangisidir?",
    mode: "exam",
    ...fields,
  });

/** Şıklı soru: A yanlış, B doğru. */
export const insertQuestion = (categoryId: number, fields: Row = {}): Promise<number> =>
  insert("quiz_questions", {
    category_id: categoryId,
    kind: "choice",
    prompt: "Aşağıdakilerden hangisi doğrudur?",
    option_a: "Birinci şık",
    option_b: "İkinci şık",
    correct: "B",
    explanation_md: "Doğru cevap ikinci şıktır.",
    status: "published",
    ...fields,
  });

export const insertVideo = (slug: string, title: string, fields: Row = {}): Promise<number> =>
  insert("videos", {
    slug,
    title,
    youtube_id: `v${slug.replace(/[^a-z0-9]/g, "")}0000000000`.slice(0, 11),
    duration_seconds: 2100,
    status: "published",
    ...fields,
  });

/** Hazır gelen gizli kategorinin kimliği (göç 0015). */
export async function topicId(name: string): Promise<number> {
  const row = await env.DB.prepare("SELECT id FROM guidance_topics WHERE name = ?").bind(name).first<{ id: number }>();
  if (!row) throw new Error(`Gizli kategori yok: ${name}`);
  return row.id;
}

export async function groupId(name: string): Promise<number> {
  const row = await env.DB.prepare("SELECT id FROM guidance_groups WHERE name = ?").bind(name).first<{ id: number }>();
  if (!row) throw new Error(`Ana konu yok: ${name}`);
  return row.id;
}

/** Ayarın saklanan hâli; yalnız verilen alanlar değişir. */
export async function saveSetting(key: string, value: Record<string, unknown>): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3`,
  )
    .bind(key, JSON.stringify(value), new Date().toISOString())
    .run();
}

export const asHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/** HTML'in görünen yazısı: etiketler atılır, boşluklar tekleşir. */
export const visibleText = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();

/** Panel formunu gönderir: sayfadaki güvenlik anahtarı ve (varsa) kaydın sürümü eklenir. */
export async function submitPanel(
  admin: Browser,
  page: string,
  action: string,
  fields: Record<string, string | string[]>,
): Promise<Response> {
  const html = await (await admin.get(page)).text();
  const form = new FormData();
  form.set("_csrf", hiddenValue(html, "_csrf"));
  form.set("surum", /name="surum"[^>]*value="([^"]*)"/.exec(html)?.[1] ?? "");
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === "string") form.set(name, value);
    else for (const item of value) form.append(name, item);
  }
  return admin.post(action, form);
}

/** Gönderimden sonra dönülen sayfadaki bildirim (yönlendirme izlenir). */
export async function flashAfter(admin: Browser, response: Response): Promise<{ location: string; text: string }> {
  expect(response.status, await response.clone().text()).toBe(303);
  const location = response.headers.get("Location") ?? "";
  const url = new URL(location, "http://localhost:8787");
  const html = await (await admin.get(url.pathname + url.search)).text();
  const flashes = [...html.matchAll(/<div class="flash[^"]*"[^>]*>([\s\S]*?)<\/div>/g)].map((match) =>
    visibleText(match[1] ?? ""),
  );
  return { location, text: flashes.join(" | ") };
}
