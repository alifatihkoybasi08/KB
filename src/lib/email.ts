// E-posta gönderimi bir kuyruk (email_outbox) üzerinden yapılır:
//   * İş akışı e-postayı kuyruğa yazar (aynı toplu işlemde, veriyle birlikte) ve hemen göndermeyi dener.
//   * Gönderilemeyen e-posta her 15 dakikada bir çalışan zamanlanmış görevle, artan aralıklarla yeniden
//     denenir. Böylece e-posta servisindeki geçici bir aksaklık iş akışını bozmaz ve e-posta kaybolmaz.
//   * Alıcı adresi ve içerik şifreli tutulur; gönderim tamamlanınca içerik silinir.
//   * EMAIL_MODE=outbox (yerel geliştirme): hiçbir e-posta gönderilmez, panelde "Giden posta"da okunur.
import { EmailMessage } from "cloudflare:email";
import type { Bindings } from "../bindings.ts";
import { type AppConfig, isEmail } from "../config.ts";
import { base64UrlEncode, decryptJson, encryptJson, randomToken } from "./crypto.ts";
import { nowIso, type SqlGuard } from "./db.ts";
import { maskEmail } from "./format.ts";

export interface OutgoingEmail {
  kind: "question_answered" | "question_rejected" | "new_question" | "new_comment" | "contact_message";
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  questionId?: number;
  /**
   * Sorunun tekrar gönderim anahtarı (soru aynı toplu işlemde yazılır, kimliği henüz bilinmez). Kuyruk satırı soruya
   * bağlanır; soran kişi sorusunu silince gönderilmemiş e-postası da silinir.
   */
  questionKey?: string;
  /**
   * E-postanın ilgili olduğu yorumun tekrar gönderim anahtarı (yorum aynı toplu işlemde yazılır, kimliği henüz
   * bilinmez). Kuyruk satırı yoruma bağlanır; yorum silinince bekleyen e-postası da silinir.
   */
  commentKey?: string;
}

interface StoredPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}

const RETRY_MINUTES = [1, 5, 15, 60, 240, 720];
export const MAX_ATTEMPTS = RETRY_MINUTES.length;
const CLAIM_MINUTES = 10;

function aad(kind: string): string {
  return `outbox:${kind}`;
}

/** Kuyruğa yazan sorgu: çağıran, kendi değişikliğiyle aynı toplu işlemde (batch) çalıştırır. */
export async function enqueueEmailStatement(
  db: D1Database,
  config: AppConfig,
  email: OutgoingEmail,
  onlyIf?: SqlGuard,
): Promise<D1PreparedStatement> {
  if (!isEmail(email.to)) throw new Error("Geçersiz alıcı adresi.");
  if (email.replyTo !== undefined && !isEmail(email.replyTo)) throw new Error("Geçersiz yanıt adresi.");
  const payload: StoredPayload = {
    to: email.to,
    subject: email.subject.replace(/[\r\n]+/g, " ").slice(0, 200),
    text: email.text,
    html: email.html,
    ...(email.replyTo ? { replyTo: email.replyTo } : {}),
  };
  const encrypted = await encryptJson(config.hashSecret, payload, aad(email.kind));
  const values = [
    email.kind,
    maskEmail(email.to),
    payload.subject,
    encrypted,
    config.email.mode === "outbox" ? "stored" : "pending",
    email.questionId ?? null,
    email.questionKey ?? null,
    email.commentKey ?? null,
    nowIso(),
    nowIso(),
  ];
  const insert = `INSERT INTO email_outbox (kind, recipient_hint, subject, payload_enc, status, question_id, comment_id,
                                            created_at, next_attempt_at)`;
  // Soru ve yorum, e-postayla aynı toplu işlemde yazılıyorsa kimliği tekrar gönderim anahtarından bulunur: soru ya da
  // yorum silinince gönderilmemiş e-postası da silinir.
  const row =
    "?, ?, ?, ?, ?, COALESCE(?, (SELECT id FROM questions WHERE idempotency_key = ?)), " +
    "(SELECT id FROM question_comments WHERE idempotency_key = ?), ?, ?";
  // Koşullu biçim: e-posta yalnız çağıranın değişikliği gerçekten yazılıyorsa kuyruğa girer (ör. sürüm denetimi).
  if (onlyIf) {
    return db.prepare(`${insert} SELECT ${row} WHERE ${onlyIf.sql}`).bind(...values, ...onlyIf.params);
  }
  return db.prepare(`${insert} VALUES (${row})`).bind(...values);
}

export async function readStoredEmail(
  config: AppConfig,
  kind: string,
  payloadEnc: string,
): Promise<StoredPayload | null> {
  return decryptJson<StoredPayload>(config.hashSecret, payloadEnc, aad(kind));
}

interface OutboxRow {
  id: number;
  kind: string;
  payload_enc: string | null;
  attempts: number;
}

/** Zamanı gelmiş e-postaları gönderir. Aynı e-postayı iki çalışmanın birden göndermesi engellenir. */
export async function deliverPendingEmails(
  env: Bindings,
  config: AppConfig,
  limit = 10,
): Promise<{ sent: number; retried: number; failed: number }> {
  const summary = { sent: 0, retried: 0, failed: 0 };
  if (config.email.mode !== "cloudflare" || !env.MAILER) return summary;
  const now = Date.now();
  const due = await env.DB.prepare(
    `SELECT id, kind, payload_enc, attempts FROM email_outbox
      WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT ?`,
  )
    .bind(nowIso(now), limit)
    .all<OutboxRow>();

  for (const row of due.results) {
    const claim = await env.DB.prepare(
      `UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = ?
        WHERE id = ? AND status = 'pending' AND attempts = ?`,
    )
      .bind(nowIso(now + CLAIM_MINUTES * 60_000), row.id, row.attempts)
      .run();
    if (claim.meta.changes !== 1) continue;
    const attempt = row.attempts + 1;
    const payload = row.payload_enc ? await readStoredEmail(config, row.kind, row.payload_enc) : null;
    if (!payload) {
      await env.DB.prepare("UPDATE email_outbox SET status = 'failed', payload_enc = NULL, last_error = ? WHERE id = ?")
        .bind("İçerik çözülemedi (anahtar değişmiş olabilir).", row.id)
        .run();
      summary.failed++;
      continue;
    }
    try {
      const raw = buildMime({ ...payload, from: config.email.from, fromName: "Kadir Başar" });
      await env.MAILER.send(new EmailMessage(config.email.from, payload.to, raw));
      await env.DB.prepare(
        "UPDATE email_outbox SET status = 'sent', payload_enc = NULL, sent_at = ?, last_error = '' WHERE id = ?",
      )
        .bind(nowIso(), row.id)
        .run();
      summary.sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : "Bilinmeyen hata";
      const finalAttempt = attempt >= MAX_ATTEMPTS;
      const retryAt = nowIso(Date.now() + (RETRY_MINUTES[attempt - 1] ?? 720) * 60_000);
      await env.DB.prepare("UPDATE email_outbox SET status = ?, next_attempt_at = ?, last_error = ? WHERE id = ?")
        .bind(finalAttempt ? "failed" : "pending", retryAt, message, row.id)
        .run();
      console.error(JSON.stringify({ msg: "email_send_failed", id: row.id, attempt, error: message }));
      if (finalAttempt) summary.failed++;
      else summary.retried++;
    }
  }
  return summary;
}

// ---------------------------------------------------------------------------------------------------
// MIME

const encoder = new TextEncoder();

function base64Utf8(value: string): string {
  let binary = "";
  for (const byte of encoder.encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function wrap76(value: string): string {
  return value.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

/** RFC 2047: ASCII dışı başlıklar UTF-8/base64 ile ve 75 karakteri aşmayan parçalara bölünerek yazılır. */
export function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = "";
  for (const char of clean) {
    if (encoder.encode(chunk + char).length > 45) {
      words.push(`=?UTF-8?B?${base64Utf8(chunk)}?=`);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(`=?UTF-8?B?${base64Utf8(chunk)}?=`);
  return words.join("\r\n ");
}

export function buildMime(input: {
  from: string;
  fromName: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}): string {
  for (const address of [input.from, input.to, input.replyTo]) {
    if (address !== undefined && !isEmail(address)) throw new Error("Geçersiz e-posta adresi.");
  }
  const domain = input.from.split("@")[1] ?? "localhost";
  const boundary = `kb-${randomToken(12)}`;
  const headers = [
    `From: ${encodeHeaderValue(input.fromName)} <${input.from}>`,
    `To: <${input.to}>`,
    ...(input.replyTo ? [`Reply-To: <${input.replyTo}>`] : []),
    `Subject: ${encodeHeaderValue(input.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)))}@${domain}>`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    [
      `--${boundary}`,
      `Content-Type: ${type}; charset=UTF-8`,
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(base64Utf8(body)),
    ].join("\r\n");
  return [
    headers.join("\r\n"),
    "",
    part("text/plain", input.text),
    part("text/html", input.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}
