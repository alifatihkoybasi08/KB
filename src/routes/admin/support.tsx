// Yönetim panelinin ortak yardımcıları: tek seferlik bildirim (flash), sayfa çizimi, form okuma.
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Child } from "hono/jsx";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AdminContext } from "../../lib/admin-auth.ts";
import { base64UrlDecode, base64UrlEncode, hmacBase64Url, timingSafeEqual } from "../../lib/crypto.ts";
import { readFormBody } from "../../lib/forms.ts";
import { HttpError } from "../../lib/http.ts";
import { loadSettings } from "../../lib/settings.ts";
import { cleanInput } from "../../shared/text.ts";
import type { AppEnv } from "../../types.ts";
import { type AdminChrome, AdminLayout, type Flash } from "../../views/admin/layout.tsx";
import { sendHtml } from "../../views/render.tsx";

export type AdminCtx = Context<AppEnv>;

const FLASH_COOKIE = "kb_bildirim";
export const ADMIN_BODY_LIMIT = 32 * 1024 * 1024;

export function requireAdmin(c: AdminCtx): AdminContext {
  const admin = c.var.admin;
  if (!admin) throw new HttpError(401);
  return admin;
}

export async function setFlash(c: AdminCtx, flash: Flash): Promise<void> {
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(flash)));
  const signature = await hmacBase64Url(c.var.config.hashSecret, "flash", payload);
  setCookie(c, FLASH_COOKIE, `${payload}.${signature}`, {
    path: "/yonetim",
    httpOnly: true,
    sameSite: "Strict",
    secure: c.var.config.secureCookies,
    maxAge: 60,
  });
}

export async function takeFlash(c: AdminCtx): Promise<Flash | null> {
  const value = getCookie(c, FLASH_COOKIE);
  if (!value) return null;
  deleteCookie(c, FLASH_COOKIE, { path: "/yonetim", secure: c.var.config.secureCookies });
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = await hmacBase64Url(c.var.config.hashSecret, "flash", payload);
  if (!timingSafeEqual(expected, signature)) return null;
  const bytes = base64UrlDecode(payload);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Flash;
    if (typeof parsed.message !== "string" || !["success", "error", "warning"].includes(parsed.kind)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** İşlemden sonra yönlendirme (POST → 303 → GET) ve tek seferlik bildirim. */
export async function redirectWith(c: AdminCtx, location: string, flash?: Flash): Promise<Response> {
  if (flash) await setFlash(c, flash);
  return c.redirect(location, 303);
}

export async function adminChrome(c: AdminCtx): Promise<AdminChrome> {
  const admin = requireAdmin(c);
  const db = c.env.DB;
  const [counts, settings] = await Promise.all([
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM questions WHERE status = 'pending') AS pendingQuestions,
                (SELECT COUNT(*) FROM question_comments WHERE status = 'pending') AS pendingComments,
                (SELECT COUNT(*) FROM contact_messages WHERE status = 'new') AS newMessages,
                (SELECT COUNT(*) FROM email_outbox WHERE status = 'failed') AS failedEmails`,
      )
      .first<AdminChrome["counts"]>(),
    loadSettings(db),
  ]);
  return {
    config: c.var.config,
    email: admin.email,
    csrf: admin.csrf,
    path: new URL(c.req.url).pathname.replace(/\/+$/, "") || "/yonetim",
    counts: counts ?? { pendingQuestions: 0, pendingComments: 0, newMessages: 0, failedEmails: 0 },
    siteName: settings.site.name,
    theme: settings.appearance.theme,
  };
}

export async function renderAdmin(
  c: AdminCtx,
  page: { title: string; lead?: Child; actions?: Child; status?: ContentfulStatusCode; flash?: Flash | null },
  content: Child,
): Promise<Response> {
  const [chrome, flash] = await Promise.all([adminChrome(c), page.flash === undefined ? takeFlash(c) : page.flash]);
  return sendHtml(
    c,
    <AdminLayout chrome={chrome} title={page.title} lead={page.lead} actions={page.actions} flash={flash}>
      {content}
    </AdminLayout>,
    page.status ?? 200,
  );
}

/**
 * Panel formunun gövdesi: en çok ADMIN_BODY_LIMIT, Content-Length gelmese de. Ara katman güvenlik belirteci için, rota
 * alanlar için okur; aynı istekte ikinci çağrı ilk sonucu döner.
 */
export function adminForm(c: AdminCtx): Promise<FormData> {
  return readFormBody(c.req.raw, ADMIN_BODY_LIMIT, "Yüklenen dosyalar çok büyük.");
}

export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? cleanInput(value) : "";
}

export function checked(form: FormData, name: string): boolean {
  return form.get(name) === "1" || form.get(name) === "on";
}

export function file(form: FormData, name: string): File | null {
  const value = form.get(name);
  return value && typeof value !== "string" && value.size > 0 ? value : null;
}

export function files(form: FormData, name: string): File[] {
  return form.getAll(name).filter((value): value is File => typeof value !== "string" && value.size > 0);
}

export function idParam(c: AdminCtx, name = "id"): number {
  const value = Number(c.req.param(name));
  if (!Number.isSafeInteger(value) || value <= 0) throw new HttpError(404);
  return value;
}

/** "sonra" parametresi yalnız panel içindeki bir adrese yönlendirebilir (açık yönlendirme engeli). */
export function safeNext(value: string | undefined | null): string {
  if (!value?.startsWith("/yonetim") || value.startsWith("//") || /[\\\r\n]/.test(value)) return "/yonetim";
  return value;
}
