// Sayfaların HTML olarak gönderilmesi ve herkese açık sayfaların ortak verisinin (ayarlar, duyuru,
// sosyal bağlantılar) tek veritabanı turunda okunması.
import type { Context } from "hono";
import { html } from "hono/html";
import type { Child } from "hono/jsx";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { notesReadyQuery } from "../data/notes.ts";
import {
  type Announcement,
  announcementQuery,
  type SocialLink,
  settingsQuery,
  socialLinksQuery,
} from "../data/public.ts";
import { quizReadyQuery } from "../data/quiz.ts";
import { nowIso } from "../lib/db.ts";
import { settingsFromRows } from "../lib/settings.ts";
import { previewThemeFromUrl } from "../shared/themes.ts";
import type { AppEnv } from "../types.ts";
import { type Chrome, type PageMeta, PublicLayout } from "./public/layout.tsx";

type Ctx = Context<AppEnv>;

export function sendHtml(
  c: Ctx,
  node: Child,
  status: ContentfulStatusCode = 200,
  headers: Record<string, string> = {},
) {
  for (const [name, value] of Object.entries(headers)) c.header(name, value);
  return c.html(html`<!DOCTYPE html>${node}`, status);
}

export async function loadChrome(c: Ctx): Promise<Chrome> {
  const db = c.env.DB;
  const [settingsRows, announcementRows, socialRows, quizRows, notesRows] = await db.batch<unknown>([
    settingsQuery(db),
    announcementQuery(db, nowIso()),
    socialLinksQuery(db),
    quizReadyQuery(db),
    notesReadyQuery(db),
  ]);
  return {
    config: c.var.config,
    settings: settingsFromRows((settingsRows?.results ?? []) as { key: string; value: string }[]),
    announcement: ((announcementRows?.results ?? [])[0] as Announcement | undefined) ?? null,
    social: (socialRows?.results ?? []) as SocialLink[],
    previewTheme: previewThemeFromUrl(c.req.url),
    quizReady: ((quizRows?.results ?? [])[0] as { ready?: number } | undefined)?.ready === 1,
    notesReady: ((notesRows?.results ?? [])[0] as { ready?: number } | undefined)?.ready === 1,
  };
}

export interface PublicPageOptions {
  status?: ContentfulStatusCode;
  /** Herkese aynı olan sayfalar kenar önbelleğine alınabilir. Form içeren sayfalar asla alınmaz. */
  cacheable?: boolean;
  headers?: Record<string, string>;
  /** Alt bilginin ardından gelen, sayfanın akışı dışındaki öğe (PublicLayout). */
  overlay?: Child;
}

export function renderPublic(c: Ctx, chrome: Chrome, meta: PageMeta, content: Child, options: PublicPageOptions = {}) {
  // Tema önizlemesi (?tema=...) hiçbir zaman saklanmaz ve arama motorlarına kapalıdır.
  const preview = Boolean(chrome.previewTheme);
  const pageMeta = preview ? { ...meta, noindex: true } : meta;
  if (pageMeta.turnstile) c.set("csp", { ...c.var.csp, turnstile: true });
  // Canlı sohbet: sitenin kendi WebSocket adresi ve katılırken yüklenen bot doğrulaması.
  if (pageMeta.chat) c.set("csp", { ...c.var.csp, chat: true, turnstile: true });
  if (pageMeta.noindex) c.set("noindex", true);
  if (options.cacheable && !preview) c.set("cacheable", true);
  return sendHtml(
    c,
    <PublicLayout chrome={chrome} meta={pageMeta} overlay={options.overlay}>
      {content}
    </PublicLayout>,
    options.status ?? 200,
    preview ? { ...options.headers, "Cache-Control": "no-store" } : options.headers,
  );
}
