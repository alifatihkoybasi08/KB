// Canlı yayının durumu: YouTube'a dakikada bir sorulması, panelden bitirilmesi ve değişince sayfaların
// önbellekten silinmesi.
//
// Dakikalık denetim (LIVE_CRON) ücretsiz planın çağrı başına sınırlarının çok altında kalır: bir okuma sorgusu,
// en çok bir toplu yazma ve yayın penceresinde en çok bir dış istek. Pencere dışında (yayın saatinden 15 dakika
// öncesine kadar ve başlangıçtan 12 saat sonrasından itibaren) kaynağa hiç istek atılmaz.
import type { Bindings } from "../bindings.ts";
import type { AppConfig } from "../config.ts";
import { auditStatement, PREVIOUS_CHANGED } from "../lib/audit.ts";
import { nextVersion } from "../lib/db.ts";
import { LIVE_SOURCE, type LiveSource, type SourceStatus } from "../lib/live-source.ts";
import { purgePages } from "../lib/page-cache.ts";
import { CALENDAR_PATH } from "../shared/calendar.ts";
import { LIVE_CHECK_LEAD_MS, LIVE_MAX_MS, LIVE_PATH, type LiveStatus } from "../shared/live.ts";
import { refreshChatRooms } from "./chat.ts";

/** Bir turda en çok bu kadar yayına bakılır (tek dış istek: kaynağın bir istekte aldığı en çok kimlik). */
const POLL_LIMIT = 50;

/** Yayın durumu değişince önbellekten silinen sayfalar. */
export const LIVE_PAGES = ["/", LIVE_PATH, CALENDAR_PATH];

export interface LivePollSummary {
  /** Penceresi açık ya da süresi dolmuş, bitmemiş yayın sayısı. */
  open: number;
  /** Kaynağa yapılan istek sayısı (0 ya da 1). */
  requests: number;
  /** Durumu değişen yayın sayısı. */
  changed: number;
  /** Kaynağa ulaşılamadıysa hata metni. */
  error: string | null;
}

interface OpenRow {
  id: number;
  source_id: string;
  status: LiveStatus;
  starts_at: string;
  updated_at: string;
}

/**
 * Yayınların durumu değişince: ana sayfa ve yayın sayfası önbellekten silinir, değişen yayınların sohbet
 * odaları uyarılır (yayın bittiyse bağlı izleyicilere bildirilir ve sohbet kapanır).
 */
export async function announceLiveChange(
  env: Bindings,
  config: AppConfig,
  streamIds: readonly number[],
): Promise<void> {
  await Promise.all([purgePages(config.origin, LIVE_PAGES), refreshChatRooms(env, streamIds)]);
}

export async function pollLiveStreams(
  env: Bindings,
  config: AppConfig,
  nowMs: number = Date.now(),
  fetcher: typeof fetch = fetch,
  source: LiveSource = LIVE_SOURCE,
): Promise<LivePollSummary> {
  const db = env.DB;
  const summary: LivePollSummary = { open: 0, requests: 0, changed: 0, error: null };
  const windowOpensBefore = new Date(nowMs + LIVE_CHECK_LEAD_MS).toISOString();
  const { results: rows } = await db
    .prepare(
      `SELECT id, source_id, status, starts_at, updated_at FROM live_streams
        WHERE status != 'ended' AND starts_at <= ? ORDER BY starts_at, id LIMIT ?`,
    )
    .bind(windowOpensBefore, POLL_LIMIT)
    .all<OpenRow>();
  summary.open = rows.length;
  if (rows.length === 0) return summary;

  const now = new Date(nowMs).toISOString();
  const expired: OpenRow[] = [];
  const active: OpenRow[] = [];
  for (const row of rows) {
    const startsMs = Date.parse(row.starts_at);
    (!Number.isFinite(startsMs) || nowMs >= startsMs + LIVE_MAX_MS ? expired : active).push(row);
  }

  let statuses = new Map<string, SourceStatus>();
  if (active.length > 0 && source.canCheck(config)) {
    summary.requests = 1;
    try {
      statuses = await source.fetchStatuses([...new Set(active.map((row) => row.source_id))], config, fetcher);
    } catch (error) {
      summary.error = String(error);
    }
  }

  // Her güncelleme sürüm koşuluna bağlıdır: satır okunduktan sonra panelden değiştirildiyse dokunulmaz (bir
  // sonraki turda güncel hâliyle yeniden bakılır). İşlem kaydı yalnız güncelleme bir satırı değiştirdiyse eklenir.
  // Durum değişikliği yeni bir sürümdür: o sırada panelde açık olan form kaydedilirken çakışma uyarısı alır.
  const statements: D1PreparedStatement[] = [];
  const updates: { index: number; id: number }[] = [];
  const update = (row: OpenRow, sql: string, params: (string | null)[], action: string, actor: string) => {
    statements.push(
      db
        .prepare(`UPDATE live_streams SET ${sql}, updated_at = ? WHERE id = ? AND updated_at = ?`)
        .bind(...params, nextVersion(row.updated_at, nowMs), row.id, row.updated_at),
      auditStatement(db, actor, action, "live_streams", row.id, {}, PREVIOUS_CHANGED),
    );
    updates.push({ index: statements.length - 2, id: row.id });
  };

  for (const row of expired) {
    const endedAt = new Date(Date.parse(row.starts_at) + LIVE_MAX_MS).toISOString();
    update(row, "status = 'ended', ended_at = COALESCE(ended_at, ?)", [endedAt], "live.auto_end", "zamanlanmış görev");
  }
  for (const row of active) {
    const status = statuses.get(row.source_id);
    if (status?.state === "ended") {
      update(
        row,
        "status = 'ended', live_at = COALESCE(live_at, ?), ended_at = ?",
        [status.startedAt, status.endedAt ?? now],
        "live.ended",
        source.name,
      );
    } else if (status?.state === "live" && row.status === "planned") {
      update(row, "status = 'live', live_at = ?", [status.startedAt ?? now], "live.started", source.name);
    }
  }
  if (summary.requests > 0 && !summary.error && active.length > 0) {
    statements.push(
      db
        .prepare(`UPDATE live_streams SET checked_at = ? WHERE id IN (${active.map(() => "?").join(", ")})`)
        .bind(now, ...active.map((row) => row.id)),
    );
  }
  if (statements.length === 0) return summary;

  const results = await db.batch(statements);
  const changed = updates.filter(({ index }) => (results[index]?.meta.changes ?? 0) > 0).map(({ id }) => id);
  summary.changed = changed.length;
  if (changed.length > 0) await announceLiveChange(env, config, changed);
  return summary;
}

export type EndResult = "ended" | "already" | "missing" | "conflict";

/**
 * Panelden "Yayını bitir": yayın bitmiş sayılır, pencere ve sayaç sitede kaybolur. Bitirme, yayının o anki
 * hâline bağlı değildir (bu arada YouTube'dan "canlı" bilgisi gelmiş olsa da yayın biter); satır okunduktan
 * sonra değiştiyse bir kez daha denenir. İki denemede de araya başka bir yazma girerse "conflict" döner.
 */
export async function endLiveStream(db: D1Database, id: number, actor: string, nowMs = Date.now()): Promise<EndResult> {
  const now = new Date(nowMs).toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await db
      .prepare("SELECT status, updated_at FROM live_streams WHERE id = ?")
      .bind(id)
      .first<{ status: LiveStatus; updated_at: string }>();
    if (!row) return "missing";
    if (row.status === "ended") return "already";
    const [result] = await db.batch([
      db
        .prepare(
          "UPDATE live_streams SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ? AND updated_at = ?",
        )
        .bind(now, nextVersion(row.updated_at, nowMs), id, row.updated_at),
      auditStatement(db, actor, "live.end", "live_streams", id, {}, PREVIOUS_CHANGED),
    ]);
    if ((result?.meta.changes ?? 0) > 0) return "ended";
  }
  return "conflict";
}
