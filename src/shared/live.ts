// Canlı yayının sunucuda ve tarayıcıda ortak kuralları: durumlar, sohbet kipleri, yayın penceresi ve geri sayım.
// Bu dosya hem Worker'da hem tarayıcı betiğinde (src/client/live.ts) çalışır; yalnız saf işlevler içerir.

export const LIVE_STATUSES = ["planned", "live", "ended"] as const;
export type LiveStatus = (typeof LIVE_STATUSES)[number];

export const CHAT_MODES = ["closed", "admins", "approval", "open"] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/** Yayın durumlarının paneldeki kısa adları. */
export const LIVE_STATUS_LABELS: Record<LiveStatus, string> = { planned: "Planlandı", live: "Canlı", ended: "Bitti" };

/** Sohbet modlarının paneldeki adları. */
export const CHAT_MODE_LABELS: Record<ChatMode, string> = {
  closed: "Yorum kapalı",
  admins: "Sadece yönetici",
  approval: "Yönetici Onaylı Paylaşım",
  open: "Herkese Açık",
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Başlangıcından bu kadar sonra yayın, kimse bitirmese de bitmiş sayılır (YouTube anahtarı olmasa da). */
export const LIVE_MAX_MS = 12 * HOUR;
/** YouTube'a durum sorma penceresi yayın saatinden bu kadar önce açılır (en çok LIVE_MAX_MS sürer). */
export const LIVE_CHECK_LEAD_MS = 15 * MINUTE;

/** Yayın sayfasının adresi. */
export const LIVE_PATH = "/canli-yayin";
/** Saat ve yayın durumunun okunduğu, önbelleğe alınmayan küçük yanıt. */
export const LIVE_STATUS_API = "/api/canli-yayin/durum";

export function isLiveStatus(value: unknown): value is LiveStatus {
  return typeof value === "string" && (LIVE_STATUSES as readonly string[]).includes(value);
}

export function isChatMode(value: unknown): value is ChatMode {
  return typeof value === "string" && (CHAT_MODES as readonly string[]).includes(value);
}

/**
 * Ziyaretçiye gösterilen durum. Kayıttaki durum saatle birleştirilir: yayın saati gelince yayın canlı sayılır
 * (YouTube henüz "başladı" demese de "Canlı Yayına Gir" düğmesi çıkar), başlangıcından 12 saat sonra da bitmiş.
 */
export function effectiveStatus(status: LiveStatus, startsAtMs: number, nowMs: number): LiveStatus {
  if (status === "ended" || !Number.isFinite(startsAtMs) || nowMs >= startsAtMs + LIVE_MAX_MS) return "ended";
  if (status === "live" || nowMs >= startsAtMs) return "live";
  return "planned";
}

/** YouTube'a durum sorulacak pencerede mi: yayın saatinden 15 dakika önce başlar, 12 saat sonra kapanır. */
export function inCheckWindow(startsAtMs: number, nowMs: number): boolean {
  return nowMs >= startsAtMs - LIVE_CHECK_LEAD_MS && nowMs < startsAtMs + LIVE_MAX_MS;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Kalan süre (ms) -> gün, saat, dakika, saniye. Saniye yukarı yuvarlanır: sıfır tam yayın anında görünür. */
export function countdownParts(remainingMs: number): CountdownParts {
  const total = Number.isFinite(remainingMs) ? Math.max(0, Math.ceil(remainingMs / 1000)) : 0;
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Saat ve durum yanıtı (LIVE_STATUS_API). */
export interface LiveStatusResponse {
  /** Sunucunun saati (Unix ms). Geri sayım cihaz saatine değil buna göre yapılır. */
  now: number;
  /** İstenen yayın; silindiyse null. */
  stream: { id: number; status: LiveStatus; startsAt: string } | null;
}

export function isLiveStatusResponse(value: unknown): value is LiveStatusResponse {
  if (typeof value !== "object" || value === null) return false;
  const { now, stream } = value as Record<string, unknown>;
  if (typeof now !== "number" || !Number.isFinite(now)) return false;
  if (stream === null) return true;
  if (typeof stream !== "object" || stream === undefined) return false;
  const { id, status, startsAt } = stream as Record<string, unknown>;
  return (
    Number.isSafeInteger(id) &&
    isLiveStatus(status) &&
    typeof startsAt === "string" &&
    Number.isFinite(Date.parse(startsAt))
  );
}
