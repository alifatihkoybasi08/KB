// Canlı sohbetin ortak kuralları. Aynı kod Worker'da, sohbet odasında (Durable Object, src/chat/room.ts) ve
// tarayıcıda (src/client/chat.ts) çalışır: takma ad ve mesaj denetimi, bağlantı (URL) yasağı, WebSocket
// çerçevelerinin biçimi ve yeniden bağlanma aralıkları. Tarayıcıdaki denetim yalnız gönderimden önce uyarır;
// asıl karar sohbet odasında verilir. Bu dosya yalnız saf işlevler içerir.
import type { ContentFilter } from "./content-filter.ts";
import { LIMITS } from "./limits.ts";
import { type ChatMode, isChatMode, isLiveStatus, type LiveStatus } from "./live.ts";
import { cleanInput, foldForSearch } from "./text.ts";

/** İzleyicinin sohbet bağlantısı (WebSocket) ve katılım isteği. */
export const CHAT_SOCKET_PATH = "/api/canli-yayin/sohbet";
export const CHAT_JOIN_PATH = "/api/canli-yayin/sohbet/katil";
/** Katılımdaki bot doğrulamasının (Turnstile) eylem adı. */
export const CHAT_JOIN_ACTION = "sohbet";

/** Tarayıcının bağlantıyı açık tutmak için gönderdiği metin; oda uyandırılmadan "pong" ile cevaplanır. */
export const CHAT_PING = "ping";
export const CHAT_PONG = "pong";

/** Yayın bitince ya da kaldırılınca bağlantılar bu kodla kapanır; tarayıcı yeniden bağlanmaz. */
export const CHAT_CLOSE_ENDED = 4000;
/** Kurallara uymayan bağlantı (çok sık ya da çok büyük çerçeve) bu kodla kapanır. */
export const CHAT_CLOSE_POLICY = 1008;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Sohbetle ilgili kişisel veriler (takma ad, mesaj, onay kuyruğu, cihaz özeti, engel) bu süreden uzun tutulmaz. */
export const CHAT_RETENTION_MS = 24 * HOUR;
/** Silme, süre dolmadan bu kadar önce yapılır: zamanlayıcı birkaç dakika gecikse de 24 saat aşılmaz. */
export const CHAT_PURGE_EARLY_MS = 15 * MINUTE;

// ---------------------------------------------------------------------------------------------------
// Takma ad

/** İzleyicilerin alamayacağı adların parçaları (Türkçe harfler ve rakamla yazımlar katlanarak aranır). */
export const RESERVED_NICKNAME_PARTS = ["hoca", "admin", "yonetici", "moderator", "yetkili", "kadirbasar"];

const LEET: Record<string, string> = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };
const NICKNAME_RE = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} ._-]*[\p{L}\p{M}\p{N}])?$/u;

export type NicknameProblem = "short" | "long" | "chars" | "link" | "reserved" | "filter";

/** Takma adın sitede görünecek hâli: görünmez karakterler atılır, boşluklar teke indirilir. */
export function cleanNickname(raw: string): string {
  return cleanInput(raw).replace(/\s+/g, " ");
}

/** Aynı takma adın başka yazımları ("Ali Veli", "ali.veli", "ALİVELİ") aynı anahtarı verir. */
export function nicknameKey(nickname: string): string {
  return foldForSearch(nickname).replace(/[^a-z0-9]/g, "");
}

function reservedKey(value: string): string {
  return foldForSearch(value.replace(/[013457@$]/g, (ch) => LEET[ch] ?? ch)).replace(/[^a-z0-9]/g, "");
}

/** extra: koddaki listeye eklenen adlar (sitenin adı, yönetici mesajlarında görünen ad). */
export function isReservedNickname(nickname: string, extra: readonly string[] = []): boolean {
  const key = reservedKey(nickname);
  const parts = [...RESERVED_NICKNAME_PARTS, ...extra.map(reservedKey).filter((part) => part.length >= 4)];
  return parts.some((part) => key.includes(part));
}

/** Takma ad kurallara uyuyorsa null, uymuyorsa sorunun türü. nickname cleanNickname'den geçmiş olmalıdır. */
export function nicknameProblem(
  nickname: string,
  filter: ContentFilter,
  reserved: readonly string[] = [],
): NicknameProblem | null {
  const length = [...nickname].length;
  if (length < LIMITS.chat.nicknameMin) return "short";
  if (length > LIMITS.chat.nicknameMax) return "long";
  if (!NICKNAME_RE.test(nickname)) return "chars";
  if (containsLink(nickname)) return "link";
  if (isReservedNickname(nickname, reserved)) return "reserved";
  if (filter.contains(nickname)) return "filter";
  return null;
}

export const NICKNAME_MESSAGES: Record<NicknameProblem, string> = {
  short: `Takma ad en az ${LIMITS.chat.nicknameMin} karakter olmalı.`,
  long: `Takma ad en çok ${LIMITS.chat.nicknameMax} karakter olabilir.`,
  chars: "Takma adda yalnız harf, rakam, boşluk, nokta, kısa çizgi ve alt çizgi kullanılabilir.",
  link: "Takma ad bir bağlantı ya da adres içeremez.",
  reserved: "Bu takma ad kullanılamaz; yöneticiye ayrılmış adlara benziyor. Başka bir ad seç.",
  filter: "Takma adda uygun olmayan bir ifade var. Başka bir ad seç.",
};

// ---------------------------------------------------------------------------------------------------
// Mesaj

const TLDS =
  "com|net|org|edu|gov|tr|info|io|co|me|ly|app|xyz|online|site|store|shop|link|gg|tv|live|club|vip|pro|ai|ru|uk|us|to|cc|ws";
const LINK_RE = new RegExp(
  `(?:https?:\\/\\/|www\\.)|(?:^|[^\\p{L}\\p{N}@])(?:[\\p{L}\\p{N}-]+\\.)+(?:${TLDS})(?![\\p{L}\\p{N}])|\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b|[\\p{L}\\p{N}._%+-]+@[\\p{L}\\p{N}-]+\\.`,
  "iu",
);

/** Bağlantı, alan adı, IP ya da e-posta adresi içeriyor mu ("site.com", "www.", "bit.ly/x", "a@b.com"). */
export function containsLink(text: string): boolean {
  return LINK_RE.test(text.normalize("NFKC"));
}

/** Mesajın gönderilecek hâli: görünmez karakterler atılır, satır sonları ve art arda boşluklar teke iner. */
export function cleanMessage(raw: string): string {
  return cleanInput(raw).replace(/\s+/g, " ");
}

export type MessageProblem = "empty" | "long" | "link" | "filter";

/** Mesaj kurallara uyuyorsa null. text cleanMessage'dan geçmiş olmalıdır. */
export function messageProblem(text: string, filter: ContentFilter): MessageProblem | null {
  if (text === "") return "empty";
  if ([...text].length > LIMITS.chat.messageMax) return "long";
  if (containsLink(text)) return "link";
  if (filter.contains(text)) return "filter";
  return null;
}

// ---------------------------------------------------------------------------------------------------
// WebSocket çerçeveleri (JSON). Kısa alan adları bilinçlidir: bir mesaj bin bağlantıya aynı metinle gider.

/** Sohbetteki bir mesaj. q: görünür olduğu sıra (onay bekleyen mesajda yok), a: yönetici mesajı. */
export interface ChatMessage {
  id: number;
  q?: number;
  n: string;
  b: string;
  at: number;
  a?: 1;
}

/** Engellenen bir izleyici (yalnız yönetici görür). */
export interface ChatBlock {
  id: number;
  n: string;
  at: number;
}

export type ChatErrorCode =
  | "join"
  | "device"
  | "ticket"
  | "taken"
  | "blocked"
  | "closed"
  | "admins"
  | "ended"
  | "queue"
  | "slow"
  | "rate"
  | "busy"
  | MessageProblem;

export interface ChatHello {
  t: "hello";
  /** Sunucunun saati (ms): sayfadaki geri sayım bununla da düzeltilir. */
  now: number;
  role: "viewer" | "admin";
  mode: ChatMode;
  slow: number;
  status: LiveStatus;
  startsAt: string;
  /** Bu cihazın takma adı (katıldıysa). */
  me: string | null;
  /** Bağlantı bir cihaz çereziyle mi açıldı (katılmak için gerekir). */
  device: boolean;
  blocked: boolean;
  /** Bu cihazın onay bekleyen mesajları. */
  mine: ChatMessage[];
  /** Yalnız yöneticiye: yayın kaydının sürümü (panelde mod değiştirirken sürüm koşulu için). */
  version?: string;
}

export type ServerFrame =
  | ChatHello
  | { t: "history"; messages: ChatMessage[] }
  | { t: "msg"; m: ChatMessage }
  | { t: "del"; ids: number[] }
  | { t: "clear" }
  | { t: "mode"; mode: ChatMode; slow: number; version?: string }
  | { t: "status"; status: LiveStatus; startsAt: string; now: number; version?: string }
  | { t: "end" }
  | { t: "joined"; nick: string }
  | { t: "mine"; m: ChatMessage }
  | { t: "rejected"; id: number }
  | { t: "blocked" }
  | { t: "unblocked" }
  | { t: "ack"; c: string; id: number; pending: boolean }
  | { t: "error"; code: ChatErrorCode; c?: string; retry?: number }
  | { t: "queue"; messages: ChatMessage[] }
  | { t: "pending"; m: ChatMessage }
  | { t: "resolved"; ids: number[] }
  | { t: "blocks"; blocks: ChatBlock[] }
  | { t: "viewers"; n: number };

export type ClientFrame = { t: "join"; ticket: string } | { t: "send"; text: string; c: string };

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

/** Tarayıcıdan gelen çerçeve; biçimi bozuksa null. */
export function parseClientFrame(raw: string): ClientFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const frame = data as Record<string, unknown>;
  if (frame.t === "join" && typeof frame.ticket === "string" && frame.ticket.length <= 1024) {
    return { t: "join", ticket: frame.ticket };
  }
  if (
    frame.t === "send" &&
    typeof frame.text === "string" &&
    typeof frame.c === "string" &&
    CLIENT_ID_RE.test(frame.c)
  ) {
    return { t: "send", text: frame.text, c: frame.c };
  }
  return null;
}

function isMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(m.id) &&
    (m.q === undefined || Number.isSafeInteger(m.q)) &&
    typeof m.n === "string" &&
    typeof m.b === "string" &&
    typeof m.at === "number" &&
    (m.a === undefined || m.a === 1)
  );
}

function isBlock(value: unknown): value is ChatBlock {
  if (typeof value !== "object" || value === null) return false;
  const b = value as Record<string, unknown>;
  return Number.isSafeInteger(b.id) && typeof b.n === "string" && typeof b.at === "number";
}

function isMessageList(value: unknown): value is ChatMessage[] {
  return Array.isArray(value) && value.every(isMessage);
}

function isIdList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((id) => Number.isSafeInteger(id));
}

/** Sunucudan gelen çerçeve (tarayıcıda); tanınmıyorsa null. Bilinmeyen alanlar yok sayılır. */
export function parseServerFrame(raw: string): ServerFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const f = data as Record<string, unknown>;
  switch (f.t) {
    case "hello":
      return typeof f.now === "number" &&
        (f.role === "viewer" || f.role === "admin") &&
        isChatMode(f.mode) &&
        typeof f.slow === "number" &&
        isLiveStatus(f.status) &&
        typeof f.startsAt === "string" &&
        (f.me === null || typeof f.me === "string") &&
        typeof f.device === "boolean" &&
        typeof f.blocked === "boolean" &&
        isMessageList(f.mine)
        ? (f as unknown as ChatHello)
        : null;
    case "history":
    case "queue":
      return isMessageList(f.messages) ? (f as unknown as ServerFrame) : null;
    case "msg":
    case "mine":
    case "pending":
      return isMessage(f.m) ? (f as unknown as ServerFrame) : null;
    case "del":
    case "resolved":
      return isIdList(f.ids) ? (f as unknown as ServerFrame) : null;
    case "mode":
      return isChatMode(f.mode) && typeof f.slow === "number" ? (f as unknown as ServerFrame) : null;
    case "status":
      return isLiveStatus(f.status) && typeof f.startsAt === "string" && typeof f.now === "number"
        ? (f as unknown as ServerFrame)
        : null;
    case "joined":
      return typeof f.nick === "string" ? (f as unknown as ServerFrame) : null;
    case "rejected":
      return Number.isSafeInteger(f.id) ? (f as unknown as ServerFrame) : null;
    case "ack":
      return typeof f.c === "string" && Number.isSafeInteger(f.id) && typeof f.pending === "boolean"
        ? (f as unknown as ServerFrame)
        : null;
    case "error":
      return typeof f.code === "string" ? (f as unknown as ServerFrame) : null;
    case "blocks":
      return Array.isArray(f.blocks) && f.blocks.every(isBlock) ? (f as unknown as ServerFrame) : null;
    case "viewers":
      return Number.isSafeInteger(f.n) ? (f as unknown as ServerFrame) : null;
    case "clear":
    case "end":
    case "blocked":
    case "unblocked":
      return f as unknown as ServerFrame;
    default:
      return null;
  }
}

/** Hata kodlarının izleyiciye gösterilen açıklamaları. */
export const CHAT_ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  join: "Yazmak için önce sohbete katıl.",
  device: "Sohbete katılmak için tarayıcının bu siteye çerez kaydetmesine izin vermesi gerekir.",
  ticket: "Katılım isteğinin süresi doldu. Lütfen yeniden katıl.",
  taken: "Bu takma adı bu sohbette başka biri kullanıyor. Başka bir ad seç.",
  blocked: "Bu sohbette mesaj yazman engellendi.",
  closed: "Sohbet şu an kapalı.",
  admins: "Sohbete şu an yalnız yönetici yazabilir.",
  ended: "Yayın sona erdi; sohbet kapandı.",
  queue: "Onay bekleyen mesaj çok fazla. Lütfen biraz sonra tekrar dene.",
  slow: "Yavaş mod açık. Biraz bekleyip tekrar yaz.",
  rate: "Çok sık mesaj gönderiyorsun. Lütfen biraz bekle.",
  busy: "Sohbet şu an mesaj alamıyor. Lütfen biraz sonra tekrar dene.",
  empty: "Boş mesaj gönderilemez.",
  long: `Mesaj en çok ${LIMITS.chat.messageMax} karakter olabilir.`,
  link: "Sohbette bağlantı, alan adı ya da e-posta adresi paylaşılamaz.",
  filter: "Mesajında uygun olmayan bir ifade var. Lütfen düzeltip tekrar gönder.",
};

// ---------------------------------------------------------------------------------------------------
// Yeniden bağlanma

/**
 * Bağlantı kopunca kaçıncı denemede ne kadar beklenir: 1, 2, 4, 8, 16 ve en çok 30 saniye; her bekleme
 * yarısıyla tamamı arasında rastgele seçilir (sunucu yeniden açılınca bütün izleyiciler aynı anda bağlanmaz).
 */
export function reconnectDelay(attempt: number, random: number = Math.random()): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 5)));
  return Math.round(base / 2 + (Math.min(Math.max(random, 0), 1) * base) / 2);
}
