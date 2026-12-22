// Uygulamanın kurulumu: her isteğin geçtiği ara katmanlar, rotalar ve hata yönetimi.
//
// İstek akışı:
//   1. İstek kimliği atanır, yapılandırma doğrulanır (geçersizse site bakım yanıtı verir: fail-closed).
//   2. Durum değiştiren isteklerde köken denetimi yapılır (CSRF'e karşı ilk katman).
//   3. Herkese açık sayfalar kenar önbelleğinden sunulabilir (src/lib/page-cache.ts).
//   4. Rota çalışır; hata olursa kullanıcıya düzgün bir sayfa (ya da RFC 9457 JSON) döner, ayrıntı loglanır.
//   5. Her yanıta güvenlik başlıkları eklenir.

import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { loadConfig } from "./config.ts";
import { isSameOriginRequest } from "./lib/csrf.ts";
import { canonicalPath, HttpError, problemResponse, statusTitle } from "./lib/http.ts";
import { pageCache } from "./lib/page-cache.ts";
import { applySecurityHeaders } from "./lib/security-headers.ts";
import { DEFAULT_SETTINGS } from "./lib/settings.ts";
import { renderAdmin } from "./routes/admin/support.tsx";
import { adminRoutes } from "./routes/admin.tsx";
import { calendarRoutes } from "./routes/calendar.tsx";
import { chatRoutes } from "./routes/chat.ts";
import { liveRoutes } from "./routes/live.tsx";
import { notesRoutes } from "./routes/notes.tsx";
import { publicRoutes } from "./routes/public.tsx";
import { quizRoutes } from "./routes/quiz.tsx";
import { siteRoutes } from "./routes/site.ts";
import type { AppEnv } from "./types.ts";
import { AdminErrorView } from "./views/admin/layout.tsx";
import { ErrorPage } from "./views/public/pages.tsx";
import { loadChrome, renderPublic } from "./views/render.tsx";

type Ctx = Context<AppEnv>;

const ERROR_MESSAGES: Record<number, string> = {
  400: "Gönderilen bilgiler işlenemedi. Lütfen sayfayı yenileyip tekrar deneyin.",
  403: "Bu işlem için izniniz yok.",
  404: "Aradığınız sayfa taşınmış ya da hiç var olmamış olabilir.",
  405: "Bu adres bu yöntemle kullanılamaz.",
  413: "Gönderilen dosyalar çok büyük.",
  415: "Gönderilen içerik türü desteklenmiyor.",
  429: "Kısa sürede çok fazla istek geldi. Lütfen biraz bekleyip tekrar deneyin.",
  500: "Beklenmeyen bir hata oluştu. Sorunu kaydettim; lütfen biraz sonra tekrar deneyin.",
  503: "Site kısa bir bakımda. Lütfen birkaç dakika sonra tekrar deneyin.",
};

/** Panelde, oturum açmış yöneticiye gösterilen iletiler (ötekiler ERROR_MESSAGES'tan gelir). */
const ADMIN_ERROR_MESSAGES: Record<number, string> = {
  404: "Bu adres panelde yok ya da açmak istediğiniz kayıt silinmiş.",
};

function wantsJson(c: Ctx): boolean {
  const path = new URL(c.req.url).pathname;
  return path.startsWith("/api/") || (c.req.header("Accept") ?? "").includes("application/json");
}

async function errorResponse(c: Ctx, status: number, detail?: string, headers: Record<string, string> = {}) {
  const title = statusTitle(status);
  if (wantsJson(c)) {
    return problemResponse(
      { type: "about:blank", title, status, ...(detail ? { detail } : {}), instance: c.var.requestId },
      headers,
    );
  }
  c.set("cacheable", false);
  const message = detail ?? ERROR_MESSAGES[status] ?? ERROR_MESSAGES[500] ?? "";
  // Oturum açmış yönetici panelde bir hata görürse (olmayan adres, silinmiş kayıt) panelin içinde kalır: menü ve panele
  // dönüş yolu görünür. Sunucu hatalarında (5xx) ve panel çizilemezse herkese açık hata sayfası kullanılır.
  if (status < 500 && c.var.admin && /^\/yonetim(\/|$)/.test(new URL(c.req.url).pathname)) {
    try {
      const response = await renderAdmin(
        c,
        { title, status: status as ContentfulStatusCode, flash: null },
        <AdminErrorView message={detail ?? ADMIN_ERROR_MESSAGES[status] ?? message} />,
      );
      for (const [name, value] of Object.entries({ ...headers, "Cache-Control": "no-store" })) {
        response.headers.set(name, value);
      }
      return response;
    } catch (error) {
      console.error(
        JSON.stringify({ msg: "admin_error_page_failed", error: String(error), requestId: c.var.requestId }),
      );
    }
  }
  // Hata sayfası veritabanına bağlı olmamalı: ortak veri okunamazsa varsayılan ayarlarla çizilir.
  const chrome =
    status >= 500
      ? { config: c.var.config, settings: DEFAULT_SETTINGS, announcement: null, social: [] }
      : await loadChrome(c).catch(() => ({
          config: c.var.config,
          settings: DEFAULT_SETTINGS,
          announcement: null,
          social: [],
        }));
  return renderPublic(
    c,
    chrome,
    { title, path: new URL(c.req.url).pathname, noindex: true },
    <ErrorPage
      status={status}
      title={title}
      message={message}
      requestId={status >= 500 ? c.var.requestId : undefined}
    />,
    { status: status as ContentfulStatusCode, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

/** Yapılandırma geçersizken dönen bağımsız bakım sayfası (veritabanına ve şablonlara dokunmaz). */
function maintenanceResponse(errors: string[], showDetails: boolean): Response {
  const list = showDetails
    ? `<p>Geliştirici notu (yalnız yerelde görünür):</p><ul>${errors
        .map((error) => `<li>${error.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`)}</li>`)
        .join("")}</ul>`
    : "";
  const body = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bakım</title></head><body><main><h1>Site kısa bir bakımda</h1><p>Lütfen birkaç dakika sonra tekrar deneyin.</p>${list}</main></body></html>`;
  return new Response(body, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "300",
      "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    const requestId = c.req.header("CF-Ray")?.split("-")[0] ?? crypto.randomUUID().slice(0, 13);
    c.set("requestId", requestId);
    c.set("csp", {});
    c.set("noindex", false);
    c.set("cacheable", false);
    c.set("admin", undefined);

    const result = loadConfig(c.env);
    if (!result.ok) {
      console.error(JSON.stringify({ msg: "config_invalid", errors: result.errors, requestId }));
      const environment = c.env.ENVIRONMENT;
      c.res = maintenanceResponse(result.errors, environment === "development" || environment === "test");
      return;
    }
    const config = result.config;
    c.set("config", config);

    if (!isSameOriginRequest(c.req.raw)) {
      console.warn(JSON.stringify({ msg: "cross_origin_blocked", path: new URL(c.req.url).pathname, requestId }));
      c.res = await errorResponse(c, 403, "Bu işlem başka bir siteden başlatılamaz.");
    } else {
      await next();
    }

    // Açılan sohbet bağlantısı (WebSocket, 101) olduğu gibi döner: yanıtın kopyalanması bağlantıyı koparır.
    if (c.res.status === 101) return;
    let response = c.res;
    try {
      response.headers.set("X-Request-Id", requestId);
    } catch {
      // Önbellekten gelen yanıtların başlıkları değiştirilemez: kopyası üzerinde çalışılır.
      response = new Response(response.body, response);
      response.headers.set("X-Request-Id", requestId);
    }
    applySecurityHeaders(response.headers, config, c.var.csp, { noindex: c.var.noindex });
    c.res = response;
  });

  // "/yayinlar/" gibi sonu eğik çizgili adresler tek bir kanonik adrese yönlendirilir.
  app.use("*", async (c, next) => {
    const url = new URL(c.req.url);
    if (url.pathname.length > 1 && url.pathname.endsWith("/") && (c.req.method === "GET" || c.req.method === "HEAD")) {
      return c.redirect(`${canonicalPath(url.pathname)}${url.search}`, 301);
    }
    return next();
  });

  app.use("*", pageCache());

  app.route("/", siteRoutes);
  app.route("/", liveRoutes);
  app.route("/", chatRoutes);
  app.route("/", quizRoutes);
  app.route("/", notesRoutes);
  app.route("/", calendarRoutes);
  app.route("/yonetim", adminRoutes);
  app.route("/", publicRoutes);

  app.notFound((c) => errorResponse(c, 404));

  app.onError((error, c) => {
    if (error instanceof HttpError) {
      if (error.status >= 500)
        console.error(
          JSON.stringify({ msg: "http_error", status: error.status, detail: error.detail, requestId: c.var.requestId }),
        );
      return errorResponse(c, error.status, error.detail, error.headers);
    }
    console.error(
      JSON.stringify({
        msg: "unhandled_error",
        requestId: c.var.requestId,
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        stack: error instanceof Error ? error.stack?.split("\n").slice(0, 8).join("\n") : undefined,
      }),
    );
    if (!c.var.config) return maintenanceResponse([], false);
    return errorResponse(c, 500);
  });

  return app;
}
