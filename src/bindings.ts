// Worker'a Cloudflare tarafından verilen bağlamalar (bindings), değişkenler ve gizli değerler.
// Değişkenler bilerek "string | undefined" tiplidir: hepsi src/config.ts içinde doğrulanır ve eksik ya da
// hatalı bir değer canlı ortamda sitenin ilgili bölümünü kapatır (fail-closed).
import type { ChatRoom } from "./chat/room.ts";

export interface Bindings {
  DB: D1Database;
  UPLOADS: R2Bucket;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  MAILER?: SendEmail;
  /** Canlı sohbet odaları: her yayın için bir Durable Object (src/chat/room.ts). */
  CHAT_ROOMS: DurableObjectNamespace<ChatRoom>;

  ENVIRONMENT?: string;
  SITE_URL?: string;
  ADMIN_AUTH_MODE?: string;
  ADMIN_EMAILS?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  TURNSTILE_MODE?: string;
  TURNSTILE_SITE_KEY?: string;
  EMAIL_MODE?: string;
  EMAIL_FROM?: string;
  NOTIFY_EMAIL?: string;
  STUDENT_EMAIL?: string;
  MEDIA_BASE_URL?: string;
  WEB_ANALYTICS_TOKEN?: string;
  PUBLIC_CACHE_SECONDS?: string;
  /** Yalnız yük testinde ("1"): sohbet odası her çağrının süresini günlüğe yazar (scripts/sohbet-yuk-testi.mjs). */
  CHAT_TIMING?: string;

  // Gizli değerler
  HASH_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  YOUTUBE_API_KEY?: string;
}
