// Cevap dosyası testlerinin (videos.test.ts, audios.test.ts) ortak yardımcıları: soru sorma, panelde cevaplama,
// parça parça yükleme ve depodaki dosyalar.
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { VIDEO_PART_BYTES } from "../../src/shared/video.ts";
import { fromBase64, JPEG_24x16 } from "../fixtures/images.ts";
import { Browser, hiddenValue, publicForm } from "./helpers.ts";

export const QUESTION = "Hocam, paragrafta ana düşünce ile yardımcı düşünceyi nasıl ayırt edebilirim?";
export const ANSWER = "Ana düşünce paragrafın bütününe yayılır; yardımcı düşünceler onu destekler.";

export interface VideoRow {
  id: number;
  question_id: number;
  status: string;
  video_key: string;
  poster_key: string | null;
  upload_id: string | null;
  byte_size: number;
}

/** İki parçalık (8 MiB + 4 KB) sahte MP4: sunucu yalnız başlığı ("ftyp") ve boyutu denetler. */
export function mp4(size = VIDEO_PART_BYTES + 4096, seed = 7): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d].slice(0, size));
  for (let index = 12; index < size; index += 1024) bytes[index] = seed;
  return bytes;
}

export async function ask(): Promise<{ id: number; token: string; student: Browser }> {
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

export async function editPage(admin: Browser, id: number): Promise<string> {
  const response = await admin.get(`/yonetim/sorular/${id}`);
  expect(response.status).toBe(200);
  return response.text();
}

export async function answer(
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

export function put(
  admin: Browser,
  path: string,
  csrf: string | null,
  body: Uint8Array,
  type = "application/octet-stream",
) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": type,
    "Content-Length": String(body.byteLength),
  };
  if (csrf !== null) headers["X-CSRF-Token"] = csrf;
  return admin.fetch(path, { method: "PUT", body, headers });
}

export function postJson(admin: Browser, path: string, fields: Record<string, string>): Promise<Response> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return admin.fetch(path, { method: "POST", body: form, headers: { Accept: "application/json" } });
}

export function start(
  admin: Browser,
  csrf: string,
  questionId: number,
  size: number,
  fields: Record<string, string> = {},
) {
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

/** Yükleme uçları: videolar /yonetim/videolar, ses kayıtları /yonetim/sesler altında. */
export const VIDEO_BASE = "/yonetim/videolar";
export const AUDIO_BASE = "/yonetim/sesler";

export async function uploadParts(
  admin: Browser,
  csrf: string,
  id: number,
  bytes: Uint8Array,
  base = VIDEO_BASE,
): Promise<{ n: number; etag: string }[]> {
  const parts: { n: number; etag: string }[] = [];
  for (let n = 1; (n - 1) * VIDEO_PART_BYTES < bytes.byteLength; n += 1) {
    const chunk = bytes.subarray((n - 1) * VIDEO_PART_BYTES, n * VIDEO_PART_BYTES);
    const response = await put(admin, `${base}/${id}/parca/${n}`, csrf, chunk);
    expect(response.status, await response.clone().text()).toBe(200);
    parts.push({ n, etag: ((await response.json()) as { etag: string }).etag });
  }
  return parts;
}

/** Bütün akış: başlat, kapak, parçalar (ters sırayla da olabilir), tamamla. */
export async function uploadVideo(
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

export async function videoRows(): Promise<VideoRow[]> {
  const rows = await env.DB.prepare(
    "SELECT id, question_id, status, video_key, poster_key, upload_id, byte_size FROM answer_videos ORDER BY id",
  ).all<VideoRow>();
  return rows.results;
}

export async function listKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  return (await bucket.list({ prefix })).objects.map((object) => object.key);
}

export async function trashCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM storage_trash").first<{ n: number }>();
  return row?.n ?? 0;
}

export async function questionPath(id: number): Promise<string> {
  const row = await env.DB.prepare("SELECT slug FROM questions WHERE id = ?").bind(id).first<{ slug: string }>();
  return `/sorular/${id}-${row?.slug ?? ""}`;
}

/**
 * Yarış: başka bir sekmenin kaydı (`other`), bu isteğin okumasından sonra ama toplu yazmasından hemen önce
 * veritabanına yazılır.
 */
export function racingEnv(other: () => Promise<unknown>): typeof env {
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

/** Sayfadaki imzalı adres: videoda /video/<id>?e=…&s=…, ses kaydında /ses/<id>?e=…&s=…. */
export function signedSrc(html: string, id: number, prefix: "video" | "ses" = "video"): string {
  const match = new RegExp(`src="(/${prefix}/${id}\\?e=\\d+&amp;s=[^"]+)"`).exec(html);
  if (!match?.[1]) throw new Error(`İmzalı /${prefix} adresi bulunamadı.`);
  return match[1].replace(/&amp;/g, "&");
}

// ---------------------------------------------------------------------------------------------------
// Ses kayıtları

export interface AudioRow {
  id: number;
  question_id: number;
  status: string;
  audio_key: string;
  upload_id: string | null;
  byte_size: number;
  duration_ms: number;
  file_name: string;
}

/** Sahte M4A: sunucu yalnız başlığı ("ftyp") ve boyutu denetler. */
export function m4a(size = 5000, seed = 5): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20].slice(0, size));
  for (let index = 12; index < size; index += 512) bytes[index] = seed;
  return bytes;
}

export function startAudio(
  admin: Browser,
  csrf: string,
  questionId: number,
  size: number,
  fields: Record<string, string> = {},
) {
  return postJson(admin, `${AUDIO_BASE}/yeni`, {
    _csrf: csrf,
    soru: String(questionId),
    boyut: String(size),
    sure: "125000",
    ad: "cevap.m4a",
    ...fields,
  });
}

/** Bütün akış: başlat, parçalar, tamamla. */
export async function uploadAudio(
  admin: Browser,
  csrf: string,
  questionId: number,
  bytes = m4a(),
): Promise<{ id: number; complete: Response }> {
  const started = await startAudio(admin, csrf, questionId, bytes.byteLength);
  expect(started.status, await started.clone().text()).toBe(200);
  const { id, parts, partBytes } = (await started.json()) as { id: number; parts: number; partBytes: number };
  expect(partBytes).toBe(VIDEO_PART_BYTES);
  expect(parts).toBe(Math.ceil(bytes.byteLength / VIDEO_PART_BYTES));
  const uploaded = await uploadParts(admin, csrf, id, bytes, AUDIO_BASE);
  const complete = await postJson(admin, `${AUDIO_BASE}/${id}/tamamla`, {
    _csrf: csrf,
    parcalar: JSON.stringify(uploaded),
  });
  return { id, complete };
}

export async function audioRows(): Promise<AudioRow[]> {
  const rows = await env.DB.prepare(
    "SELECT id, question_id, status, audio_key, upload_id, byte_size, duration_ms, file_name FROM answer_audios ORDER BY id",
  ).all<AudioRow>();
  return rows.results;
}
