// Canlı yayın sorguları (live_streams). Sitede yalnız bitmemiş ve başlangıcından 12 saat geçmemiş yayınlar görünür.
import { type ChatMode, LIVE_MAX_MS, type LiveStatus } from "../shared/live.ts";

export interface LiveStream {
  id: number;
  title: string;
  description_md: string;
  source_id: string;
  starts_at: string;
  show_on_home: number;
  chat_mode: ChatMode;
  slow_mode_seconds: number;
  status: LiveStatus;
  live_at: string | null;
  ended_at: string | null;
  updated_at: string;
}

const COLUMNS = `id, title, description_md, source_id, starts_at, show_on_home, chat_mode, slow_mode_seconds, status,
  live_at, ended_at, updated_at`;

/**
 * Sitede gösterilecek yayın: canlı olan, yoksa en yakın planlanmış yayın. Başlangıcından 12 saat geçen yayın
 * (durumu güncellenmemiş olsa da) gösterilmez. homeOnly: yalnız "ana sayfada göster" işaretli yayınlar.
 */
export function currentStreamQuery(
  db: D1Database,
  nowMs: number,
  options: { homeOnly?: boolean } = {},
): D1PreparedStatement {
  const cutoff = new Date(nowMs - LIVE_MAX_MS).toISOString();
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM live_streams
        WHERE status != 'ended' AND starts_at > ?${options.homeOnly ? " AND show_on_home = 1" : ""}
        ORDER BY status = 'live' DESC, starts_at, id LIMIT 1`,
    )
    .bind(cutoff);
}

export async function getCurrentStream(
  db: D1Database,
  nowMs: number,
  options: { homeOnly?: boolean } = {},
): Promise<LiveStream | null> {
  return currentStreamQuery(db, nowMs, options).first<LiveStream>();
}

export async function getStreamStatus(
  db: D1Database,
  id: number,
): Promise<{ id: number; status: LiveStatus; starts_at: string } | null> {
  return db.prepare("SELECT id, status, starts_at FROM live_streams WHERE id = ?").bind(id).first();
}

/** Sohbetin kuralları için yayının durumu ve sohbet modu. */
export async function getStreamChat(
  db: D1Database,
  id: number,
): Promise<{ id: number; status: LiveStatus; starts_at: string; chat_mode: ChatMode } | null> {
  return db.prepare("SELECT id, status, starts_at, chat_mode FROM live_streams WHERE id = ?").bind(id).first();
}

/** Geçmiş yayınların kayıtlarının bulunduğu seri (panelde seçilir); yoksa ya da gizliyse null. */
export function pastSeriesQuery(db: D1Database, seriesId: number): D1PreparedStatement {
  return db.prepare("SELECT slug FROM video_series WHERE id = ? AND is_active = 1").bind(seriesId);
}

/** Geçmiş kayıtlar bağlantısı: seçilen serinin Videolar sayfasındaki yeri, seri yoksa Videolar sayfası. */
export function pastRecordingsHref(seriesSlug: string | null | undefined): string {
  return seriesSlug ? `/videolar#${seriesSlug}` : "/videolar";
}
