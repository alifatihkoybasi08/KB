// Yönetim paneline giriş: 1) kimlik (canlıda Cloudflare Access + Google, yerelde geliştirme ekranı),
// 2) iki adımlı doğrulama (TOTP veya tek kullanımlık kurtarma kodu), 3) sunucu tarafı oturum.
//
// Oturum çerezi yalnız rastgele bir anahtar taşır; veritabanında bu anahtarın SHA-256 özeti durur.
// Her istekte oturumun sahibi ile o anki kimliğin (Access JWT) aynı kişi olduğu yeniden denetlenir.
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppConfig } from "../config.ts";
import type { AppEnv } from "../types.ts";
import { verifyAccessJwt } from "./access.ts";
import {
  base64UrlDecode,
  base64UrlEncode,
  decryptJson,
  encryptJson,
  hmacBase64Url,
  hmacHex,
  randomBytes,
  randomToken,
  sha256Hex,
  timingSafeEqual,
} from "./crypto.ts";
import { nowIso } from "./db.ts";
import { base32Decode, base32Encode, currentStep, otpauthUri, verifyTotp } from "./totp.ts";

export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 3 * 60 * 60 * 1000;
const SESSION_TOUCH_MS = 5 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;
export const RECOVERY_CODE_COUNT = 10;

const SESSION_COOKIE = "kb_oturum";
const DEV_IDENTITY_COOKIE = "kb_dev_kimlik";

/**
 * Yerel deneme girişi (ADMIN_AUTH_MODE=dev) bu istek için açık mı. Canlı ortamda hiçbir zaman; ayrıca yalnız bu
 * bilgisayardan ya da yerel ağdan açılan adreslerde. Geliştirme yapılandırması yanlışlıkla internete açık bir
 * adrese yüklense bile panel Google girişi olmadan açılmaz.
 */
export function devLoginEnabled(c: Ctx): boolean {
  const config = c.get("config");
  return config.adminAuthMode === "dev" && !config.isProduction && isLocalHostname(new URL(c.req.url).hostname);
}

/** localhost, 127.0.0.0/8, ::1 ve özel ağ adresleri (10/8, 172.16/12, 192.168/16: telefondan deneme için). */
export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1") return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!ipv4) return false;
  const first = Number(ipv4[1]);
  const second = Number(ipv4[2]);
  return (
    first === 127 ||
    first === 10 ||
    (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31)
  );
}

export interface AdminContext {
  id: number;
  email: string;
  sessionId: string;
  csrf: string;
}

export interface AdminRow {
  id: number;
  email: string;
  totp_secret_enc: string | null;
  totp_pending_enc: string | null;
  totp_enabled_at: string | null;
  totp_last_step: number;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
}

type Ctx = Context<AppEnv>;

function cookieOptions(config: AppConfig, path: string) {
  return {
    path,
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "Strict" as const,
    ...(config.secureCookies ? { prefix: "secure" as const } : {}),
  };
}

function readCookie(c: Ctx, name: string): string | undefined {
  const config = c.get("config");
  return config.secureCookies ? getCookie(c, name, "secure") : getCookie(c, name);
}

// ---------------------------------------------------------------------------------------------------
// Kimlik

/** İsteğin doğrulanmış yönetici kimliği (küçük harf e-posta) ya da null. */
export async function resolveIdentity(c: Ctx): Promise<string | null> {
  const config = c.get("config");
  let email: string | null = null;
  if (config.adminAuthMode === "access" && config.access) {
    const identity = await verifyAccessJwt(c.req.header("Cf-Access-Jwt-Assertion"), config.access);
    email = identity?.email ?? null;
  } else if (devLoginEnabled(c)) {
    email = await readDevIdentity(c);
  }
  if (!email || !config.adminEmails.has(email)) return null;
  return email;
}

async function readDevIdentity(c: Ctx): Promise<string | null> {
  const value = readCookie(c, DEV_IDENTITY_COOKIE);
  if (!value) return null;
  const [encoded, signature] = value.split(".");
  if (!encoded || !signature) return null;
  const bytes = base64UrlDecode(encoded);
  if (!bytes) return null;
  const email = new TextDecoder().decode(bytes);
  const expected = await hmacBase64Url(c.get("config").hashSecret, "dev-identity", email);
  return timingSafeEqual(expected, signature) ? email : null;
}

export async function setDevIdentity(c: Ctx, email: string): Promise<void> {
  if (!devLoginEnabled(c)) throw new Error("Geliştirme girişi kapalı.");
  const config = c.get("config");
  const encoded = base64UrlEncode(new TextEncoder().encode(email));
  const signature = await hmacBase64Url(config.hashSecret, "dev-identity", email);
  setCookie(c, DEV_IDENTITY_COOKIE, `${encoded}.${signature}`, {
    ...cookieOptions(config, "/yonetim"),
    maxAge: 12 * 60 * 60,
  });
}

export function clearDevIdentity(c: Ctx): void {
  const config = c.get("config");
  deleteCookie(c, DEV_IDENTITY_COOKIE, cookieOptions(config, "/yonetim"));
}

// ---------------------------------------------------------------------------------------------------
// Yönetici kaydı

export async function ensureAdminRow(db: D1Database, email: string): Promise<AdminRow> {
  await db.prepare("INSERT INTO admins (email) VALUES (?) ON CONFLICT (email) DO NOTHING").bind(email).run();
  const row = await db.prepare("SELECT * FROM admins WHERE email = ?").bind(email).first<AdminRow>();
  if (!row) throw new Error("Yönetici kaydı oluşturulamadı.");
  return row;
}

export function isLocked(admin: AdminRow, now = Date.now()): boolean {
  return admin.locked_until !== null && Date.parse(admin.locked_until) > now;
}

// ---------------------------------------------------------------------------------------------------
// İki adımlı doğrulama

interface TotpSecretPayload {
  secret: string;
}

function secretAad(adminId: number): string {
  return `totp:${adminId}`;
}

/** Kurulum için bekleyen anahtarı döner; yoksa yenisini üretip şifreli olarak saklar. */
export async function pendingEnrollment(
  db: D1Database,
  config: AppConfig,
  admin: AdminRow,
  issuer: string,
): Promise<{ secretBase32: string; uri: string }> {
  let secretBase32: string | null = null;
  if (admin.totp_pending_enc) {
    const payload = await decryptJson<TotpSecretPayload>(
      config.hashSecret,
      admin.totp_pending_enc,
      secretAad(admin.id),
    );
    secretBase32 = payload?.secret ?? null;
  }
  if (!secretBase32) {
    secretBase32 = base32Encode(randomBytes(20));
    const encrypted = await encryptJson(config.hashSecret, { secret: secretBase32 }, secretAad(admin.id));
    await db
      .prepare("UPDATE admins SET totp_pending_enc = ?, updated_at = ? WHERE id = ? AND totp_secret_enc IS NULL")
      .bind(encrypted, nowIso(), admin.id)
      .run();
  }
  return { secretBase32, uri: otpauthUri(issuer, admin.email, secretBase32) };
}

export type SecondFactorResult = "ok" | "invalid" | "locked";

/**
 * Bir deneme hakkı ayırır: sayaç, kod denetlenmeden önce tek bir koşullu sorguyla artar; beşinci deneme hesabı kilitler.
 * Hesap kilitliyse satır değişmez ve false döner (kod hiç denenmez). Aynı anda gelen istekler de sınırı aşamaz: her biri
 * sayacı sırayla artırır, kilitten sonra gelenler satırı değiştiremez. Doğru kod sayacı sıfırlar (registerSuccess).
 */
async function reserveAttempt(db: D1Database, adminId: number): Promise<boolean> {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const lockUntil = new Date(nowMs + LOCK_MS).toISOString();
  const row = await db
    .prepare(
      `UPDATE admins
          SET failed_attempts = failed_attempts + 1,
              locked_until = CASE WHEN failed_attempts + 1 >= ? THEN ? ELSE locked_until END,
              updated_at = ?
        WHERE id = ? AND (locked_until IS NULL OR locked_until <= ?)
       RETURNING failed_attempts`,
    )
    .bind(MAX_FAILED_ATTEMPTS, lockUntil, now, adminId, now)
    .first<{ failed_attempts: number }>();
  return row !== null;
}

async function registerSuccess(db: D1Database, adminId: number): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      "UPDATE admins SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(now, now, adminId)
    .run();
}

/** Kurulumu tamamlar: bekleyen anahtarla üretilen kod doğruysa anahtar etkinleşir. */
export async function completeEnrollment(
  db: D1Database,
  config: AppConfig,
  admin: AdminRow,
  code: string,
): Promise<{ result: SecondFactorResult; recoveryCodes?: string[] }> {
  if (isLocked(admin)) return { result: "locked" };
  if (!admin.totp_pending_enc || admin.totp_secret_enc) return { result: "invalid" };
  if (!(await reserveAttempt(db, admin.id))) return { result: "locked" };
  const payload = await decryptJson<TotpSecretPayload>(config.hashSecret, admin.totp_pending_enc, secretAad(admin.id));
  const secret = payload ? base32Decode(payload.secret) : null;
  const step = secret ? await verifyTotp(secret, code, 0) : null;
  if (step === null) return { result: "invalid" };
  const now = nowIso();
  const update = await db
    .prepare(
      `UPDATE admins
          SET totp_secret_enc = totp_pending_enc, totp_pending_enc = NULL, totp_enabled_at = ?,
              totp_last_step = ?, failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ?
        WHERE id = ? AND totp_secret_enc IS NULL AND totp_pending_enc = ?`,
    )
    .bind(now, step, now, now, admin.id, admin.totp_pending_enc)
    .run();
  if (update.meta.changes !== 1) return { result: "invalid" };
  const recoveryCodes = await replaceRecoveryCodes(db, config, admin.id);
  return { result: "ok", recoveryCodes };
}

export async function verifySecondFactor(
  db: D1Database,
  config: AppConfig,
  admin: AdminRow,
  input: string,
): Promise<SecondFactorResult> {
  if (isLocked(admin)) return "locked";
  if (!admin.totp_secret_enc) return "invalid";
  // Deneme hakkı kod denetlenmeden ayrılır: aynı anda gönderilen kodlar da beş deneme sınırını aşamaz.
  if (!(await reserveAttempt(db, admin.id))) return "locked";
  const value = input.trim();

  if (/^\d{3}\s?\d{3}$/.test(value)) {
    const payload = await decryptJson<TotpSecretPayload>(config.hashSecret, admin.totp_secret_enc, secretAad(admin.id));
    const secret = payload ? base32Decode(payload.secret) : null;
    const step = secret ? await verifyTotp(secret, value, admin.totp_last_step) : null;
    if (step !== null) {
      // Aynı kod ikinci kez kullanılamaz: adım yalnız ileri alınabiliyorsa giriş kabul edilir.
      const update = await db
        .prepare("UPDATE admins SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?")
        .bind(step, admin.id, step)
        .run();
      if (update.meta.changes === 1) {
        await registerSuccess(db, admin.id);
        return "ok";
      }
    }
  } else {
    const normalized = normalizeRecoveryCode(value);
    if (normalized) {
      const codeHash = await hmacHex(config.hashSecret, "recovery", normalized);
      const update = await db
        .prepare("UPDATE admin_recovery_codes SET used_at = ? WHERE admin_id = ? AND code_hash = ? AND used_at IS NULL")
        .bind(nowIso(), admin.id, codeHash)
        .run();
      if (update.meta.changes === 1) {
        await registerSuccess(db, admin.id);
        return "ok";
      }
    }
  }
  return "invalid";
}

const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function normalizeRecoveryCode(value: string): string | null {
  const clean = value.toLowerCase().replace(/[\s-]/g, "");
  return /^[a-z0-9]{10}$/.test(clean) ? clean : null;
}

export async function replaceRecoveryCodes(db: D1Database, config: AppConfig, adminId: number): Promise<string[]> {
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const bytes = randomBytes(10);
    let code = "";
    for (const byte of bytes) code += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
    codes.push(code);
  }
  const statements = [db.prepare("DELETE FROM admin_recovery_codes WHERE admin_id = ?").bind(adminId)];
  for (const code of codes) {
    statements.push(
      db
        .prepare("INSERT INTO admin_recovery_codes (admin_id, code_hash) VALUES (?, ?)")
        .bind(adminId, await hmacHex(config.hashSecret, "recovery", code)),
    );
  }
  await db.batch(statements);
  return codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);
}

/** Bir yöneticinin iki adımlı doğrulamasını sıfırlar (diğer yönetici yapar); bütün oturumları kapanır. */
export function resetSecondFactorStatements(db: D1Database, adminId: number): D1PreparedStatement[] {
  const now = nowIso();
  return [
    db
      .prepare(
        `UPDATE admins SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled_at = NULL,
                totp_last_step = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(now, adminId),
    db.prepare("DELETE FROM admin_recovery_codes WHERE admin_id = ?").bind(adminId),
    db.prepare("DELETE FROM admin_sessions WHERE admin_id = ?").bind(adminId),
  ];
}

export { currentStep };

// ---------------------------------------------------------------------------------------------------
// Oturum

export async function createSession(c: Ctx, adminId: number): Promise<void> {
  const config = c.get("config");
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const now = Date.now();
  const userAgent = (c.req.header("User-Agent") ?? "").slice(0, 200);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM admin_sessions WHERE admin_id = ? AND expires_at <= ?").bind(adminId, nowIso()),
    c.env.DB.prepare(
      "INSERT INTO admin_sessions (id, admin_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(
      id,
      adminId,
      new Date(now).toISOString(),
      new Date(now + SESSION_ABSOLUTE_MS).toISOString(),
      new Date(now).toISOString(),
      userAgent,
    ),
  ]);
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions(config, "/yonetim"), maxAge: SESSION_ABSOLUTE_MS / 1000 });
}

interface SessionRow {
  id: string;
  expires_at: string;
  last_seen_at: string;
  admin_id: number;
  email: string;
  totp_enabled_at: string | null;
}

/** Geçerli oturumu yükler. Oturum, isteğin kimliğine (identityEmail) ait değilse geçersiz sayılır. */
export async function loadSession(c: Ctx, identityEmail: string): Promise<AdminContext | null> {
  const token = readCookie(c, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const id = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT s.id, s.expires_at, s.last_seen_at, a.id AS admin_id, a.email, a.totp_enabled_at
       FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.id = ?`,
  )
    .bind(id)
    .first<SessionRow>();
  if (!row?.totp_enabled_at) return null;
  const now = Date.now();
  if (Date.parse(row.expires_at) <= now || Date.parse(row.last_seen_at) + SESSION_IDLE_MS <= now) return null;
  if (row.email !== identityEmail) return null;
  if (Date.parse(row.last_seen_at) + SESSION_TOUCH_MS <= now) {
    c.executionCtx.waitUntil(
      c.env.DB.prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?")
        .bind(new Date(now).toISOString(), id)
        .run(),
    );
  }
  const config = c.get("config");
  return {
    id: row.admin_id,
    email: row.email,
    sessionId: id,
    csrf: await hmacBase64Url(config.hashSecret, "csrf", id),
  };
}

export async function destroySession(c: Ctx): Promise<void> {
  const config = c.get("config");
  const token = readCookie(c, SESSION_COOKIE);
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    await c.env.DB.prepare("DELETE FROM admin_sessions WHERE id = ?")
      .bind(await sha256Hex(token))
      .run();
  }
  deleteCookie(c, SESSION_COOKIE, cookieOptions(config, "/yonetim"));
}

/** Oturum açılmadan önceki ekranlar (kurulum, doğrulama) için kimliğe bağlı CSRF belirteci. */
export function preSessionCsrf(config: AppConfig, email: string): Promise<string> {
  return hmacBase64Url(config.hashSecret, "csrf", `pre:${email}`);
}
