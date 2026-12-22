// /yonetim: giriş, iki adımlı doğrulama, oturum koruması ve panel bölümleri.
//
// Erişim katmanları (hepsi geçilmeden hiçbir panel sayfası açılmaz):
//   1. Kimlik: canlıda Cloudflare Access (Google hesabı) JWT'si doğrulanır; yerelde deneme girişi.
//      E-posta ADMIN_EMAILS listesinde değilse erişim reddedilir.
//   2. İki adımlı doğrulama: TOTP (doğrulama uygulaması) ya da tek kullanımlık kurtarma kodu.
//   3. Sunucu tarafı oturum: 12 saat (3 saat hareketsizlikte biter), kimlik her istekte yeniden denetlenir.
//   4. Durum değiştiren her istekte köken denetimi ve oturuma bağlı CSRF belirteci.
import { Hono } from "hono";
import { renderSVG } from "uqr";
import {
  clearDevIdentity,
  completeEnrollment,
  createSession,
  destroySession,
  devLoginEnabled,
  ensureAdminRow,
  isLocked,
  loadSession,
  pendingEnrollment,
  preSessionCsrf,
  resolveIdentity,
  setDevIdentity,
  verifySecondFactor,
} from "../lib/admin-auth.ts";
import { auditStatement } from "../lib/audit.ts";
import { timingSafeEqual } from "../lib/crypto.ts";
import { createFormStamp, verifyCsrfToken, verifyFormStamp } from "../lib/csrf.ts";
import { HttpError } from "../lib/http.ts";
import { loadSettings } from "../lib/settings.ts";
import type { AppEnv } from "../types.ts";
import { AccessDeniedPage, DevLoginPage, EnrollPage, RecoveryCodesPage, VerifyPage } from "../views/admin/auth.tsx";
import { sendHtml } from "../views/render.tsx";
import { calendarAdminRoutes } from "./admin/calendar.tsx";
import { chatAdminRoutes } from "./admin/chat.tsx";
import { commentRoutes } from "./admin/comments.tsx";
import { contentRoutes } from "./admin/content.tsx";
import { guidanceOverviewRoutes, guidanceRoutes } from "./admin/guidance.tsx";
import { liveQuestionRoutes } from "./admin/live-questions.tsx";
import { questionRunRoutes } from "./admin/question-runs.tsx";
import { questionRoutes } from "./admin/questions.tsx";
import { ADMIN_BODY_LIMIT, type AdminCtx, adminForm, safeNext, text } from "./admin/support.tsx";
import { systemRoutes } from "./admin/system.tsx";
import { audioRoutes, videoRoutes } from "./admin/videos.tsx";

export const adminRoutes = new Hono<AppEnv>();

const OPEN_PATHS = new Set(["/yonetim/giris", "/yonetim/dogrulama", "/yonetim/dogrulama/kurulum"]);

async function siteName(c: AdminCtx): Promise<string> {
  return (await loadSettings(c.env.DB)).site.name;
}

function deny(c: AdminCtx, email: string | null, name: string) {
  return sendHtml(c, <AccessDeniedPage config={c.var.config} siteName={name} email={email} />, 403);
}

adminRoutes.use("*", async (c, next) => {
  c.set("noindex", true);
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "same-origin");
  if (c.req.method === "POST") {
    const length = Number(c.req.header("Content-Length") ?? "0");
    if (length > ADMIN_BODY_LIMIT) throw new HttpError(413, "Yüklenen dosyalar çok büyük.");
  }
  const path = new URL(c.req.url).pathname;
  if (OPEN_PATHS.has(path)) return next();

  const identity = await resolveIdentity(c);
  if (!identity) {
    if (devLoginEnabled(c)) return c.redirect("/yonetim/giris", 303);
    return deny(c, null, await siteName(c));
  }
  const session = await loadSession(c, identity);
  if (!session) {
    const target = c.req.method === "GET" ? `${path}${new URL(c.req.url).search}` : "/yonetim";
    return c.redirect(`/yonetim/dogrulama?sonra=${encodeURIComponent(target)}`, 303);
  }
  c.set("admin", session);
  if (c.req.method === "PUT") {
    // Video ve ses parçası gibi ham gövdeli yüklemeler (src/routes/admin/videos.tsx): gövde form değildir, okunmaz;
    // belirteç başlıkta gelir.
    if (!(await verifyCsrfToken(c.var.config.hashSecret, session.sessionId, c.req.header("X-CSRF-Token")))) {
      throw new HttpError(403, "Güvenlik belirteci geçersiz. Sayfayı yenileyip tekrar deneyin.");
    }
  } else if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const form = await adminForm(c);
    if (!(await verifyCsrfToken(c.var.config.hashSecret, session.sessionId, form.get("_csrf")))) {
      throw new HttpError(403, "Güvenlik belirteci geçersiz. Sayfayı yenileyip tekrar deneyin.");
    }
  }
  return next();
});

// ---------------------------------------------------------------------------------------------------
// Yerel deneme girişi (yalnız ADMIN_AUTH_MODE=dev, canlı olmayan ortam ve yerel adres: devLoginEnabled)

function devOnly(c: AdminCtx) {
  if (!devLoginEnabled(c)) throw new HttpError(404);
}

adminRoutes.get("/giris", async (c) => {
  devOnly(c);
  const stamp = await createFormStamp(c.var.config.hashSecret, "dev-login");
  return sendHtml(
    c,
    <DevLoginPage
      config={c.var.config}
      siteName={await siteName(c)}
      emails={[...c.var.config.adminEmails]}
      stamp={stamp}
    />,
  );
});

adminRoutes.post("/giris", async (c) => {
  devOnly(c);
  const form = await adminForm(c);
  const email = text(form, "eposta").toLowerCase();
  const stamp = await verifyFormStamp(c.var.config.hashSecret, "dev-login", form.get("_damga"), {
    minSeconds: 0,
    maxSeconds: 3600,
  });
  if (stamp !== "ok" || !c.var.config.adminEmails.has(email)) {
    const fresh = await createFormStamp(c.var.config.hashSecret, "dev-login");
    return sendHtml(
      c,
      <DevLoginPage
        config={c.var.config}
        siteName={await siteName(c)}
        emails={[...c.var.config.adminEmails]}
        stamp={fresh}
        error="Giriş yapılamadı. Lütfen tekrar deneyin."
      />,
      400,
    );
  }
  await setDevIdentity(c, email);
  return c.redirect("/yonetim/dogrulama", 303);
});

// ---------------------------------------------------------------------------------------------------
// İki adımlı doğrulama

async function identityOrExit(c: AdminCtx): Promise<string | Response> {
  const identity = await resolveIdentity(c);
  if (identity) return identity;
  if (devLoginEnabled(c)) return c.redirect("/yonetim/giris", 303);
  return deny(c, null, await siteName(c));
}

async function renderSecondFactor(
  c: AdminCtx,
  email: string,
  next: string,
  error?: string,
  status: 200 | 400 | 429 = 200,
) {
  const db = c.env.DB;
  const admin = await ensureAdminRow(db, email);
  const name = await siteName(c);
  const csrf = await preSessionCsrf(c.var.config, email);
  if (!admin.totp_secret_enc) {
    const enrollment = await pendingEnrollment(db, c.var.config, admin, name);
    const qrSvg = renderSVG(enrollment.uri, { border: 1, ecc: "M" });
    return sendHtml(
      c,
      <EnrollPage
        config={c.var.config}
        siteName={name}
        email={email}
        qrSvg={qrSvg}
        secret={enrollment.secretBase32}
        csrf={csrf}
        next={next}
        error={error}
      />,
      status,
    );
  }
  return sendHtml(
    c,
    <VerifyPage
      config={c.var.config}
      siteName={name}
      email={email}
      csrf={csrf}
      next={next}
      error={error}
      lockedUntil={isLocked(admin) ? admin.locked_until : null}
    />,
    status,
  );
}

adminRoutes.get("/dogrulama", async (c) => {
  const identity = await identityOrExit(c);
  if (typeof identity !== "string") return identity;
  const next = safeNext(c.req.query("sonra"));
  if (await loadSession(c, identity)) return c.redirect(next, 303);
  return renderSecondFactor(c, identity, next);
});

async function checkPreSessionCsrf(c: AdminCtx, email: string, form: FormData): Promise<void> {
  const expected = await preSessionCsrf(c.var.config, email);
  const token = form.get("_csrf");
  if (typeof token !== "string" || !timingSafeEqual(expected, token)) {
    throw new HttpError(403, "Güvenlik belirteci geçersiz. Sayfayı yenileyip tekrar deneyin.");
  }
}

adminRoutes.post("/dogrulama/kurulum", async (c) => {
  const identity = await identityOrExit(c);
  if (typeof identity !== "string") return identity;
  const form = await adminForm(c);
  await checkPreSessionCsrf(c, identity, form);
  const next = safeNext(text(form, "sonra"));
  const db = c.env.DB;
  const admin = await ensureAdminRow(db, identity);
  const outcome = await completeEnrollment(db, c.var.config, admin, text(form, "kod").replace(/\s/g, ""));
  if (outcome.result === "locked") return renderSecondFactor(c, identity, next, undefined, 429);
  if (outcome.result !== "ok" || !outcome.recoveryCodes) {
    return renderSecondFactor(
      c,
      identity,
      next,
      "Kod doğrulanamadı. Telefonunuzun saatinin doğru olduğundan emin olup yeni kodu girin.",
      400,
    );
  }
  await createSession(c, admin.id);
  await auditStatement(db, identity, "auth.enroll", "admins", admin.id).run();
  return sendHtml(
    c,
    <RecoveryCodesPage config={c.var.config} siteName={await siteName(c)} codes={outcome.recoveryCodes} next={next} />,
  );
});

adminRoutes.post("/dogrulama", async (c) => {
  const identity = await identityOrExit(c);
  if (typeof identity !== "string") return identity;
  const form = await adminForm(c);
  await checkPreSessionCsrf(c, identity, form);
  const next = safeNext(text(form, "sonra"));
  const db = c.env.DB;
  const admin = await ensureAdminRow(db, identity);
  if (!admin.totp_secret_enc) return renderSecondFactor(c, identity, next);
  const result = await verifySecondFactor(db, c.var.config, admin, text(form, "kod"));
  if (result === "locked") return renderSecondFactor(c, identity, next, undefined, 429);
  if (result !== "ok") {
    const fresh = await ensureAdminRow(db, identity);
    const left = Math.max(0, 5 - fresh.failed_attempts);
    return renderSecondFactor(
      c,
      identity,
      next,
      left > 0 ? `Kod hatalı ya da süresi geçmiş. Kalan deneme hakkı: ${left}.` : undefined,
      isLocked(fresh) ? 429 : 400,
    );
  }
  await createSession(c, admin.id);
  await auditStatement(db, identity, "auth.login", "admins", admin.id).run();
  return c.redirect(next, 303);
});

adminRoutes.post("/cikis", async (c) => {
  const admin = c.var.admin;
  await destroySession(c);
  if (admin) await auditStatement(c.env.DB, admin.email, "auth.logout", "admins", admin.id).run();
  if (c.var.config.adminAuthMode === "dev") {
    clearDevIdentity(c);
    return c.redirect("/", 303);
  }
  // Cloudflare Access oturumu da kapatılır.
  return c.redirect("/cdn-cgi/access/logout", 303);
});

adminRoutes.route("/sorular", questionRoutes);
adminRoutes.route("/yorumlar", commentRoutes);
adminRoutes.route("/icerik", liveQuestionRoutes);
adminRoutes.route("/icerik", questionRunRoutes);
adminRoutes.route("/icerik", guidanceRoutes);
adminRoutes.route("/icerik", contentRoutes);
adminRoutes.route("/rehberlik", guidanceOverviewRoutes);
adminRoutes.route("/takvim", calendarAdminRoutes);
adminRoutes.route("/canli-sohbet", chatAdminRoutes);
adminRoutes.route("/videolar", videoRoutes);
adminRoutes.route("/sesler", audioRoutes);
adminRoutes.route("/", systemRoutes);
