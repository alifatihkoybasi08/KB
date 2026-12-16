// Canlı sohbetin ortak kuralları. Aynı kod Worker'da, sohbet odasında (Durable Object, src/chat/room.ts) ve
// tarayıcıda (src/client/chat.ts) çalışır: takma ad ve mesaj denetimi, bağlantı (URL) yasağı, WebSocket
// çerçevelerinin biçimi ve yeniden bağlanma aralıkları. Tarayıcıdaki denetim yalnız gönderimden önce uyarır;
// asıl karar sohbet odasında verilir. Bu dosya yalnız saf işlevler içerir.
import type { ContentFilter } from "./content-filter.ts";
import { LIMITS } from "./limits.ts";
import { type ChatMode, isChatMode, isLiveStatus, type LiveStatus } from "./live.ts";
import {
  isAnswerMark,
  isQuestionAnswer,
  isQuestionView,
  isTally,
  type QuestionAnswer,
  type QuestionAnswerMark,
  type QuestionTally,
  type QuestionView,
} from "./live-question.ts";
import { isRunView, type RunView } from "./question-sets.ts";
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
/**
 * Bağlantı sınırı dolu: aynı ağdan (IP) ya da aynı tarayıcıdan bu yayının sohbetine çok bağlantı var. Oda bağlantıyı
 * kabul edip hemen bu kodlarla kapatır (HTTP hatası tarayıcıya nedeni söylemez); tarayıcı nedenini gösterir ve seyrek
 * dener (crowdedReconnectDelay).
 */
export const CHAT_CLOSE_NETWORK_FULL = 4001;
export const CHAT_CLOSE_DEVICE_FULL = 4002;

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
/**
 * Sadeleştirilmiş takma adda (foldForSearch) yalnız düz Latin harfleri ve rakamlar kalmalı: Türkçe harfler ve
 * vurgulu Latin harfleri kabul edilir, başka alfabelerin benzer harfleri ("Кadir", "Ηoca") ve Latin'e benzeyen özel
 * işaretler kabul edilmez. Böylece ayrılmış adlar başka harflerle taklit edilemez.
 */
const PLAIN_FOLD_RE = /^[a-z0-9 ]*$/;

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
  if (!NICKNAME_RE.test(nickname) || !PLAIN_FOLD_RE.test(foldForSearch(nickname))) return "chars";
  if (containsLink(nickname)) return "link";
  if (isReservedNickname(nickname, reserved)) return "reserved";
  if (filter.contains(nickname)) return "filter";
  return null;
}

export const NICKNAME_MESSAGES: Record<NicknameProblem, string> = {
  short: `Takma ad en az ${LIMITS.chat.nicknameMin} karakter olmalı.`,
  long: `Takma ad en çok ${LIMITS.chat.nicknameMax} karakter olabilir.`,
  chars:
    "Takma adda yalnız Latin harfleri (Türkçe harfler dahil), rakam, boşluk, nokta, kısa çizgi ve alt çizgi kullanılabilir.",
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

/**
 * Sohbetteki bir mesaj. q: görünür olduğu sıra (onay bekleyen mesajda yok), a: yönetici mesajı, r: canlı soruya
 * verilen cevap (sohbette "Soruya cevap" etiketiyle görünür).
 */
export interface ChatMessage {
  id: number;
  q?: number;
  n: string;
  b: string;
  at: number;
  a?: 1;
  r?: 1;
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
  | "waiting"
  | "slow"
  | "rate"
  | "busy"
  | "qclosed"
  | "answered"
  | "choice"
  | "verify"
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
  /** Yayındaki ya da en son kapanan canlı soru (yoksa null). */
  q?: QuestionView | null;
  /** Bu cihazın o soruya cevabı (cevapladıysa). */
  qa?: QuestionAnswerMark | null;
  /** Cihaz bot doğrulamasından geçti mi (sohbete katıldı ya da daha önce cevapladı): soruyu doğrulamasız cevaplar. */
  verified?: boolean;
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
  | { t: "viewers"; n: number }
  // Canlı soru: yayınlanan, kapanan ya da kaldırılan soru; saniyede en çok bir kez güncel sonuç; cevabın alındığı
  // (cihazın bütün sekmelerine; c yalnız gönderen sekmeyi ilgilendirir); cihazın doğrulandığı.
  | { t: "q"; q: QuestionView | null }
  | { t: "qres"; id: number; r: QuestionTally }
  | { t: "answered"; id: number; c?: string; ch?: number; r?: QuestionTally }
  | { t: "verified" }
  // Yalnız yöneticiye: sohbete düşmeyen açık uçlu cevaplar ("Sadece yönetici" ve "Yorum kapalı" modlarında).
  | { t: "qanswers"; id: number; answers: QuestionAnswer[] }
  | { t: "qanswer"; id: number; a: QuestionAnswer }
  // Yalnız yöneticiye: süren soru seti (yoksa null; src/shared/question-sets.ts).
  | { t: "run"; run: RunView | null };

/** Canlı soruya cevap: ch şıkkın sırası (şıklı soru), text yazılı cevap (açık uçlu); ticket doğrulama bileti. */
export interface AnswerFrame {
  t: "answer";
  q: number;
  c: string;
  ch?: number;
  text?: string;
  ticket?: string;
}

export type ClientFrame = { t: "join"; ticket: string } | { t: "send"; text: string; c: string } | AnswerFrame;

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
  if (frame.t === "answer" && Number.isSafeInteger(frame.q) && (frame.q as number) > 0) {
    if (typeof frame.c !== "string" || !CLIENT_ID_RE.test(frame.c)) return null;
    const choice = frame.ch;
    const text = frame.text;
    const hasChoice = choice !== undefined;
    const hasText = text !== undefined;
    if (hasChoice === hasText) return null;
    if (hasChoice && !(Number.isSafeInteger(choice) && (choice as number) >= 0 && (choice as number) < 5)) return null;
    if (hasText && typeof text !== "string") return null;
    if (frame.ticket !== undefined && (typeof frame.ticket !== "string" || frame.ticket.length > 1024)) return null;
    const answer: AnswerFrame = { t: "answer", q: frame.q as number, c: frame.c };
    if (hasChoice) answer.ch = choice as number;
    else answer.text = text as string;
    if (typeof frame.ticket === "string") answer.ticket = frame.ticket;
    return answer;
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
    (m.a === undefined || m.a === 1) &&
    (m.r === undefined || m.r === 1)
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
        isMessageList(f.mine) &&
        (f.q === undefined || f.q === null || isQuestionView(f.q)) &&
        (f.qa === undefined || f.qa === null || isAnswerMark(f.qa)) &&
        (f.verified === undefined || typeof f.verified === "boolean")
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
    case "q":
      return f.q === null || isQuestionView(f.q) ? (f as unknown as ServerFrame) : null;
    case "run":
      return f.run === null || isRunView(f.run) ? (f as unknown as ServerFrame) : null;
    case "qres":
      return Number.isSafeInteger(f.id) && isTally(f.r) ? (f as unknown as ServerFrame) : null;
    case "answered":
      return Number.isSafeInteger(f.id) &&
        (f.c === undefined || typeof f.c === "string") &&
        (f.ch === undefined || Number.isSafeInteger(f.ch)) &&
        (f.r === undefined || isTally(f.r))
        ? (f as unknown as ServerFrame)
        : null;
    case "qanswers":
      return Number.isSafeInteger(f.id) && Array.isArray(f.answers) && f.answers.every(isQuestionAnswer)
        ? (f as unknown as ServerFrame)
        : null;
    case "qanswer":
      return Number.isSafeInteger(f.id) && isQuestionAnswer(f.a) ? (f as unknown as ServerFrame) : null;
    case "clear":
    case "end":
    case "blocked":
    case "unblocked":
    case "verified":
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
  waiting: `Onay bekleyen ${LIMITS.chat.pendingPerDevice} mesajın var. Yönetici onaylayınca yenisini yazabilirsin.`,
  slow: "Yavaş mod açık. Biraz bekleyip tekrar yaz.",
  rate: "Çok sık mesaj gönderiyorsun. Lütfen biraz bekle.",
  busy: "Sohbet şu an mesaj alamıyor. Lütfen biraz sonra tekrar dene.",
  qclosed: "Bu soru kapandı; cevap alınmıyor.",
  answered: "Bu soruyu zaten cevapladın.",
  choice: "Listeden bir şık seç.",
  verify: "Doğrulama tamamlanamadı. Lütfen tekrar dene.",
  empty: "Boş mesaj gönderilemez.",
  long: `Mesaj en çok ${LIMITS.chat.messageMax} karakter olabilir.`,
  link: "Sohbette bağlantı, alan adı ya da e-posta adresi paylaşılamaz.",
  filter: "Mesajında uygun olmayan bir ifade var. Lütfen düzeltip tekrar gönder.",
};

/** Canlı soruya verilen cevabın hata açıklamaları (sohbetteki mesajınkinden farklı olanlar). */
export const ANSWER_ERROR_MESSAGES: Partial<Record<ChatErrorCode, string>> = {
  join: "Cevabın sohbette takma adınla görüneceği için önce sohbete katıl.",
  device: "Soruyu cevaplamak için tarayıcının bu siteye çerez kaydetmesine izin vermesi gerekir.",
  ticket: "Doğrulamanın süresi doldu. Lütfen tekrar dene.",
  closed: "Cevap şu an alınamıyor. Lütfen biraz sonra tekrar dene.",
  busy: "Cevap şu an alınamıyor. Lütfen biraz sonra tekrar dene.",
  queue: "Onay bekleyen mesaj çok fazla. Cevabını biraz sonra tekrar gönder.",
  ended: "Yayın sona erdi; cevap alınmıyor.",
  blocked: "Bu sohbette engellendiğin için soruyu cevaplayamazsın.",
  empty: "Boş cevap gönderilemez.",
  long: `Cevap en çok ${LIMITS.chat.messageMax} karakter olabilir.`,
  link: "Cevapta bağlantı, alan adı ya da e-posta adresi paylaşılamaz.",
  filter: "Cevabında uygun olmayan bir ifade var. Lütfen düzeltip tekrar gönder.",
};

/** Canlı soruya verilen cevabın hatasının izleyiciye gösterilen açıklaması. */
export function answerErrorText(code: string): string {
  return (
    (ANSWER_ERROR_MESSAGES as Record<string, string>)[code] ??
    (CHAT_ERROR_MESSAGES as Record<string, string>)[code] ??
    "Cevap gönderilemedi. Lütfen tekrar dene."
  );
}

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

/**
 * Bağlantı sınırı doluyken (CHAT_CLOSE_NETWORK_FULL, CHAT_CLOSE_DEVICE_FULL) kaçıncı denemede ne kadar beklenir: 1, 2,
 * 4 ve en çok 5 dakika; her bekleme yarısıyla tamamı arasında rastgele. Sınır dolu bir ağdaki her deneme bir Worker ve
 * bir sohbet odası isteği harcar; yer açılınca da hepsi aynı anda bağlanmaz.
 */
export function crowdedReconnectDelay(attempt: number, random: number = Math.random()): number {
  const base = Math.min(5 * MINUTE, MINUTE * 2 ** Math.max(0, Math.min(attempt, 3)));
  return Math.round(base / 2 + (Math.min(Math.max(random, 0), 1) * base) / 2);
}
