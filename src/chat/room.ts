// Canlı sohbet odası: her yayın için bir Durable Object (SQLite tabanlı; Workers ücretsiz planı yalnız bunu
// destekler). Odanın adı "yayin-<numara>"dır; yayının bütün izleyicileri aynı odaya bağlanır.
//
// Bağlantılar
//   * WebSocket Hibernation API: oda boşta kalınca bellekten çıkar, bağlantılar açık kalır ve beklerken süre
//     ücreti işlemez. Bağlantıya özgü bilgi (yayın, rol, cihaz özeti) bağlantının ekinde (attachment) durur.
//   * Tarayıcı bağlantıyı açık tutmak için 30 saniyede bir "ping" gönderir; oda uyandırılmadan "pong" ile
//     cevaplanır (setWebSocketAutoResponse).
//   * Bağlantıyı Worker açar (src/routes/chat.ts): köken ve yayın denetlenir, cihaz ve IP özetleri başlıkla
//     gelir. Odaya Worker dışından ulaşılamaz; başlıklara bu yüzden güvenilir.
//   * Bir cihazdan ve bir ağdan (IP) açılabilecek bağlantı sayısı sınırlıdır; ağın sınırı panelden ayarlanır
//     (Ayarlar → Canlı sohbet). Dolan sınır yeni bağlantıya nedeniyle bildirilir (refuseConnection).
//
// Kurallar (yayının kaydındaki sohbet modu ve yavaş mod; değişince Worker odayı uyarır: refresh)
//   * closed: kimse yazamaz. admins: yalnız yönetici yazar (panelden). approval: izleyicinin mesajı onay
//     kuyruğuna düşer, onaylanınca herkese görünür. open: kurallardan geçen mesaj hemen görünür.
//   * İzleyici yazmadan önce takma adla katılır: Worker, Turnstile'dan sonra imzalı ve kısa ömürlü bir bilet
//     verir (src/lib/chat-ticket.ts); oda bileti, cihazı ve takma adın bu odada boş olduğunu denetler.
//   * Her mesaj içerik filtresinden (panelden eklenen kelimelerle), bağlantı yasağından, uzunluk sınırından,
//     yavaş moddan ve cihaz başına dakikalık sınırdan geçer. Bağlantı başına çerçeve sınırı aşılırsa bağlantı
//     kapatılır (src/shared/limits.ts: LIMITS.chat).
//
// Saklama (KVKK): sohbetle ilgili hiçbir kişisel veri 24 saatten uzun tutulmaz. Mesajlar, onay kuyruğu, takma
// adlar, cihaz özetleri, engeller, soruya verilen cevaplar ve doğrulanan cihazlar yazıldıkları andan 23 saat 45
// dakika sonra zamanlayıcıyla (alarm) silinir;
// oda boşalınca bütün depolama silinir. IP özeti hiç yazılmaz, yalnız bağlantı açıkken bağlantı etiketinde
// durur. Bağlantıların ekleri de aynı süreyi aşmasın diye eski bağlantılar kapatılır (tarayıcı yeniden bağlanır).
//
// Canlı soru (soru D1'de, live_questions; kişi başı cevaplar burada, answers tablosunda)
//   * Odanın ayarlarıyla birlikte yayının güncel sorusu da okunur: yayındaki soru, yoksa en son kapanan soru.
//     Panel soruyu yayınlayınca, kapatınca ya da silince Worker odayı uyarır (refresh); oda yeni durumu herkese
//     bildirir. Doğru şık soru kapanmadan izleyiciye hiçbir çerçevede gönderilmez.
//   * Her cihaz bir soruyu bir kez cevaplar (birincil anahtar). Şıklı soruda takma ad gerekmez; sohbete katılmamış
//     cihaz bot doğrulaması biletiyle bir kez doğrulanır (verified). Açık uçlu cevap sohbetin moduna göre işlenir:
//     herkese açıkta sohbete, onaylıda onay kuyruğuna düşer (ikisinde de takma ad gerekir); "Sadece yönetici" ve
//     "Yorum kapalı"da yalnız yöneticiye gider.
//   * Sayılar bellekte tutulur (oda uyanınca SQLite'tan bir kez sayılır). Sonuç en çok saniyede bir, tek bir
//     çerçeveyle gönderilir (zamanlayıcı ve odanın kendine yaptığı çağrı: results). Soru kapanınca kesin sonuç
//     SQLite'tan sayılır ve D1'e yazılır (result); kişi başı cevaplar silindikten sonra da panel sonucu gösterir.
//     Yayın biterken yayında kalan soru da böyle kapanır. Silmeden önce sonucu yazılmamış sorunun sonucu yazılır.
//
// Soru seti (D1, live_question_runs; src/services/question-runs.ts)
//   * Ayarlarla birlikte yayında süren set de okunur. Yönetim ekranına setin durumu (run), izleyicilere süreli setin
//     sorusunda kalan süre (soru çerçevesinde e) gider.
//   * Süreli setin sıradaki adımı (soru süresi ya da sonuç süresi dolunca) odanın zamanlayıcısıyla atılır. Odanın tek
//     alarmı vardır: kişisel verinin silinme zamanı ile setin sıradaki adımından hangisi önceyse ona kurulur. Oda
//     bellekten çıksa da alarm çalışır; yayının numarası bunun için depolamada saklanır (soru-seti). Adım D1'e
//     yazılamazsa birkaç saniye sonra yeniden denenir. Yayın bitince set de biter.
//
// Performans: bir mesaj bir kez JSON'a çevrilir ve aynı metin bütün bağlantılara gönderilir. Bir çağrıda en çok
// LIMITS.chat.fanoutPerCall bağlantıya gönderilir; izleyici daha çoksa kalanı odanın kendine yaptığı sonraki
// çağrılarla (drain) gider. Her çağrının kendi işlemci süresi vardır: çağrı başına süre izleyici sayısıyla
// büyümez. Bekleyen gönderim varken yenisi sıraya girer; her bağlantı çerçeveleri gönderildikleri sırayla alır.
// Sık okunanlar (son mesajlar, engeller, kuyruk uzunluğu, yayının ayarları) bellekte tutulur; yayının ayarları
// en çok bir dakikada bir D1'den yeniden okunur.
import { DurableObject } from "cloudflare:workers";
import type { Bindings } from "../bindings.ts";
import { loadConfig } from "../config.ts";
import { RUN_COLUMNS } from "../data/question-sets.ts";
import { readChatTicket } from "../lib/chat-ticket.ts";
import { CHAT_ROOM_SETTINGS, settingsFromRows } from "../lib/settings.ts";
import { tickRun } from "../services/question-runs.ts";
import {
  type AnswerFrame,
  CHAT_CLOSE_DEVICE_FULL,
  CHAT_CLOSE_ENDED,
  CHAT_CLOSE_NETWORK_FULL,
  CHAT_CLOSE_POLICY,
  CHAT_PING,
  CHAT_PONG,
  CHAT_PURGE_EARLY_MS,
  CHAT_RETENTION_MS,
  type ChatBlock,
  type ChatErrorCode,
  type ChatHello,
  type ChatMessage,
  type ClientFrame,
  cleanMessage,
  messageProblem,
  nicknameKey,
  parseClientFrame,
  type ServerFrame,
} from "../shared/chat.ts";
import { type ContentFilter, createContentFilter } from "../shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../shared/content-filter-data.ts";
import { LIMITS } from "../shared/limits.ts";
import { type ChatMode, effectiveStatus, isChatMode, isLiveStatus, type LiveStatus } from "../shared/live.ts";
import {
  choiceText,
  emptyTally,
  isQuestionKind,
  parseOptions,
  parseTally,
  type QuestionAnswer,
  type QuestionKind,
  type QuestionTally,
  type QuestionView,
} from "../shared/live-question.ts";
import { type QuestionRun, questionTimeLeft, type RunView, runView, toQuestionRun } from "../shared/question-sets.ts";

/** Worker'ın odaya bağlantı açarken gönderdiği başlıklar. */
export const ROOM_HEADERS = {
  stream: "X-Sohbet-Yayin",
  role: "X-Sohbet-Rol",
  device: "X-Sohbet-Cihaz",
  ip: "X-Sohbet-Ag",
} as const;

export type ChatRole = "viewer" | "admin";

const HASH_RE = /^[0-9a-f]{64}$/;
const MINUTE = 60 * 1000;
/** Yayının ayarları (mod, yavaş mod, durum, yasaklı kelimeler, ağ sınırı) en çok bu kadar eski kullanılır. */
const CONFIG_TTL_MS = MINUTE;
/** Silme zamanlayıcısı en sık bu aralıkla çalışır. */
const PURGE_GAP_MS = 5 * MINUTE;
/** Kişisel verinin yazıldıktan sonra silindiği yaş. */
const PURGE_AGE_MS = CHAT_RETENTION_MS - CHAT_PURGE_EARLY_MS;
/** Süreli soru setinin yayın numarasının depolamadaki anahtarı (alarm, oda bellekten çıktıktan sonra da çalışır). */
const RUN_KEY = "soru-seti";
/** Setin adımı D1'e yazılamazsa bu kadar sonra yeniden denenir. */
const RUN_RETRY_MS = 5000;
const FRAME_WINDOW_MS = 10_000;
/** Yönetim ekranında gösterilen son mesaj sayısı. */
const ADMIN_HISTORY = 200;

interface Attachment {
  /** Yayın numarası. */
  s: number;
  r: ChatRole;
  /** Cihaz özeti; çerezsiz bağlantıda boş. */
  d: string;
  /** Bağlantının açıldığı an. */
  t: number;
}

/** Dağıtım kuyruğundaki bir iş: aynı metin bu bağlantılara sırayla gider; close varsa ardından kapatılır. */
interface Delivery {
  text: string | null;
  sockets: WebSocket[];
  /** Sıradaki bağlantının yeri. */
  next: number;
  close?: { code: number; reason: string };
  /** Çerçeve bütün bağlantılara gidince çağrılır. */
  sent?: () => void;
}

/** Yayının güncel sorusu (yayındaki ya da en son kapanan). */
interface RoomQuestion {
  id: number;
  kind: QuestionKind;
  body: string;
  options: string[];
  /** Doğru şık; izleyiciye yalnız soru kapanınca (ve ayar açıksa) gider. */
  correct: number | null;
  status: "open" | "closed";
  /** D1'e yazılmış kesin sonuç (soru kapanınca). */
  result: QuestionTally | null;
}

/** Sonucu sayılıp D1'e yazılacak soru. */
interface SettleItem {
  id: number;
  kind: QuestionKind;
  optionCount: number;
}

/** Kapanmış ama sonucu D1'e henüz yazılmamış soru. */
interface UnsettledQuestion extends SettleItem {
  /** Yayınlandığı an (ms): bundan sonraki cevapların hiçbiri henüz silinmemiştir. */
  openedAt: number;
}

interface RoomConfig {
  streamId: number;
  mode: ChatMode;
  slow: number;
  status: LiveStatus;
  startsAt: string;
  /** Yayın kaydının sürümü (updated_at). */
  version: string;
  words: string;
  filter: ContentFilter;
  /** Aynı ağdan açılabilecek en çok bağlantı (Ayarlar → Canlı sohbet); yalnız yeni bağlantılara uygulanır. */
  connectionsPerIp: number;
  question: RoomQuestion | null;
  unsettled: UnsettledQuestion[];
  /** Canlı soru ayarları (Sayfa metinleri → Canlı soru). */
  choicesInChat: boolean;
  revealCorrect: boolean;
  /** Yayında süren soru seti. */
  run: QuestionRun | null;
}

interface MessageRow extends Record<string, SqlStorageValue> {
  id: number;
  seq: number | null;
  device: string | null;
  nick: string;
  body: string;
  admin: number;
  created_at: number;
  /** Mesaj bir canlı soruya cevapsa sorunun numarası. */
  question: number | null;
}

interface MemberRow extends Record<string, SqlStorageValue> {
  nick: string;
  last_sent_at: number;
  window_start: number;
  window_count: number;
}

/** Yönetim ekranının ilk çizimi için odanın durumu. */
export interface RoomSnapshot {
  exists: boolean;
  mode: ChatMode;
  slow: number;
  status: LiveStatus;
  startsAt: string;
  version: string;
  messages: ChatMessage[];
  queue: ChatMessage[];
  blocks: ChatBlock[];
  /** Şu an bağlı izleyici bağlantısı sayısı. */
  viewers: number;
  /** Güncel soru (yöneticinin gördüğü hâliyle: sonuç ve doğru şıkla). */
  question: QuestionView | null;
  /** Güncel açık uçlu soruya yalnız yöneticiye gelen cevaplar (en yenisi önde). */
  answers: QuestionAnswer[];
  /** Yayında süren soru seti. */
  run: RunView | null;
}

export type AdminPostResult = { ok: true; id: number } | { ok: false; code: ChatErrorCode | "missing" };
export type ModerationResult = "ok" | "missing" | "admin";

/**
 * Bağlantı sınırı dolu: bağlantı kabul edilip hemen nedenini bildiren kodla kapatılır. HTTP hatası (429) tarayıcıya
 * yalnız "bağlantı kurulamadı" (1006) olarak ulaşır; kodla kapanınca tarayıcı nedenini gösterir ve seyrek dener. Bu
 * bağlantı odaya kaydedilmez (uykudan uyanan bağlantılardan değildir) ve sınıra sayılmaz.
 */
function refuseConnection(streamId: number, code: number, reason: string): Response {
  console.warn(JSON.stringify({ msg: "chat_connection_refused", stream: streamId, code }));
  const pair = new WebSocketPair();
  const server = pair[1];
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

function toMessage(row: MessageRow): ChatMessage {
  const message: ChatMessage = { id: row.id, n: row.nick, b: row.body, at: row.created_at };
  if (row.seq !== null) message.q = row.seq;
  if (row.admin) message.a = 1;
  if (row.question !== null && row.question !== undefined) message.r = 1;
  return message;
}

/** D1'deki soru satırından odanın güncel sorusu (taslak ya da bozuk satırsa null). */
function toRoomQuestion(row: Record<string, unknown> | undefined): RoomQuestion | null {
  if (!row || !isQuestionKind(row.kind) || (row.status !== "open" && row.status !== "closed")) return null;
  const options = row.kind === "choice" ? parseOptions(row.options) : [];
  const correct = Number(row.correct);
  return {
    id: Number(row.id),
    kind: row.kind,
    body: String(row.body ?? ""),
    options,
    correct:
      row.correct !== null && Number.isInteger(correct) && correct >= 0 && correct < options.length ? correct : null,
    status: row.status,
    result: parseTally(row.result),
  };
}

/** İki güncel soru aynı mı (soru yayınlandıktan sonra yalnız durumu değişebilir). */
function sameQuestion(a: RoomQuestion | null | undefined, b: RoomQuestion | null | undefined): boolean {
  return (a?.id ?? null) === (b?.id ?? null) && (a?.status ?? null) === (b?.status ?? null);
}

const MESSAGE_COLUMNS = "id, seq, device, nick, body, admin, created_at, question";
/** Yönetim ekranında gösterilen, yalnız yöneticiye gelen açık uçlu cevap sayısı. */
const ADMIN_ANSWERS = 200;

export class ChatRoom extends DurableObject<Bindings> {
  private readonly sql: SqlStorage;
  private config: RoomConfig | null = null;
  private configAt = 0;
  private loading: Promise<RoomConfig | null> | null = null;
  /** Son görünür mesajlar (eskiden yeniye) ve bunların hazır JSON çerçevesi. */
  private history: ChatMessage[] | null = null;
  private historyFrame: string | null = null;
  private blocked: Set<string> | null = null;
  private pendingCount: number | null = null;
  private alarmAt: number | null | undefined = undefined;
  /** Süreli setin yayın numarası depolamada saklı mı (bilinmiyorsa undefined). */
  private runKey: boolean | undefined = undefined;
  /** Setin adımı yazılamadıysa yeniden deneme zamanı. */
  private runRetryAt: number | null = null;
  private readonly frames = new WeakMap<WebSocket, { start: number; count: number }>();
  private schemaReady = false;
  /** Yük testinde açılır (CHAT_TIMING=1): her çağrının süresi günlüğe yazılır. Canlıda kapalıdır. */
  private readonly timing: boolean;
  /** Bir çağrıda en çok bu kadar bağlantıya gönderilir (testlerde küçültülür). */
  fanoutPerCall: number = LIMITS.chat.fanoutPerCall;
  /** Bir çağrıya sığmayan gönderimler; sırayla gönderilir. */
  private readonly outbox: Delivery[] = [];
  /** Odanın kendine yaptığı sonraki çağrı (drain) yolda mı. */
  private draining = false;
  /** Güncel sorunun sayıları (bellekte; oda uyanınca SQLite'tan bir kez sayılır). */
  private tally: { id: number; value: QuestionTally } | null = null;
  /** Son gönderimden sonra yeni cevap geldi mi. */
  private tallyDirty = false;
  private tallyTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Sonuç gönderimi sürüyor mu: odanın kendine yaptığı çağrı (results) yolda ya da sonuç çerçevesi henüz bütün
   * bağlantılara gitmedi.
   */
  private tallyBusy = false;
  /** Son sonucun bütün bağlantılara gittiği an. */
  private tallyAt = 0;
  /** Sonuç en sık bu aralıkla gönderilir (ms; testlerde küçültülür). */
  tallyIntervalMs = 1000;

  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.timing = env.CHAT_TIMING === "1";
    // Tarayıcının bağlantıyı açık tutan "ping"i, oda uyandırılmadan ve ücret işlemeden cevaplanır.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(CHAT_PING, CHAT_PONG));
  }

  // -------------------------------------------------------------------------------------------------
  // Bağlantı

  override async fetch(request: Request): Promise<Response> {
    const started = this.timing ? performance.now() : 0;
    try {
      return await this.accept(request);
    } finally {
      if (this.timing) this.logTiming("connect", started);
    }
  }

  /**
   * Yük testi için çağrının sohbet odasında geçen süresi (ms). Yerel çalışma ortamında saat çalışırken de
   * ilerler; canlıda (saat yalnız G/Ç'de ilerler) bu ölçüm anlamlı değildir ve kapalıdır.
   */
  private logTiming(op: string, started: number): void {
    console.log(
      JSON.stringify({ msg: "chat_timing", op, ms: Math.round((performance.now() - started) * 1000) / 1000 }),
    );
  }

  private async accept(request: Request): Promise<Response> {
    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") {
      return new Response("WebSocket bekleniyordu.", { status: 426 });
    }
    const streamId = Number(request.headers.get(ROOM_HEADERS.stream));
    if (!Number.isSafeInteger(streamId) || streamId <= 0) return new Response("Yayın belirtilmedi.", { status: 400 });
    this.ensureSchema();
    const role: ChatRole = request.headers.get(ROOM_HEADERS.role) === "admin" ? "admin" : "viewer";
    const deviceHeader = request.headers.get(ROOM_HEADERS.device) ?? "";
    const ipHeader = request.headers.get(ROOM_HEADERS.ip) ?? "";
    const device = role === "viewer" && HASH_RE.test(deviceHeader) ? deviceHeader : "";
    const ip = role === "viewer" && HASH_RE.test(ipHeader) ? ipHeader : "";

    let config: RoomConfig | null;
    try {
      config = await this.currentConfig(streamId);
    } catch {
      return new Response("Sohbet şu an açılamıyor.", { status: 503 });
    }
    if (!config) return new Response("Yayın bulunamadı.", { status: 404 });
    const now = Date.now();
    if (role === "viewer") {
      if (this.isEnded(config, now)) return new Response("Yayın sona erdi.", { status: 410 });
      if (ip && this.ctx.getWebSockets(`i:${ip}`).length >= config.connectionsPerIp) {
        return refuseConnection(streamId, CHAT_CLOSE_NETWORK_FULL, "Bu ağdan çok fazla bağlantı var");
      }
      if (device && this.ctx.getWebSockets(`d:${device}`).length >= LIMITS.chat.connectionsPerDevice) {
        return refuseConnection(streamId, CHAT_CLOSE_DEVICE_FULL, "Bu tarayıcıdan çok fazla bağlantı var");
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const tags: string[] = [role];
    if (device) tags.push(`d:${device}`);
    if (ip) tags.push(`i:${ip}`);
    this.ctx.acceptWebSocket(server, tags);
    const attachment: Attachment = { s: streamId, r: role, d: device, t: now };
    server.serializeAttachment(attachment);
    this.greet(server, attachment, config, now);
    if (role === "viewer") this.sendViewers();
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Bağlanan tarayıcıya: odanın durumu, kendi bilgileri, güncel soru ve son mesajlar (yöneticiye kuyruk, engeller
   * ve yalnız yöneticiye gelen cevaplar). Soruyu cevaplamış izleyici, soru açıkken de güncel sonucu alır.
   */
  private greet(ws: WebSocket, attachment: Attachment, config: RoomConfig, now: number): void {
    const { d: device, r: role } = attachment;
    const member = device ? this.member(device) : null;
    const question = config.question;
    const hello: ChatHello = {
      t: "hello",
      now,
      role,
      mode: config.mode,
      slow: config.slow,
      status: config.status,
      startsAt: config.startsAt,
      me: member?.nick ?? null,
      device: device !== "",
      blocked: device ? this.isBlocked(device) : false,
      mine: device ? this.pendingOf(device) : [],
      q: question ? this.questionView(question, config, role) : null,
      qa: null,
      verified: device ? member !== null || this.isVerified(device) : false,
    };
    if (role === "admin") hello.version = config.version;
    if (question && device) {
      const answer = this.answerOf(question.id, device);
      if (answer) {
        hello.qa = answer.choice === null ? { id: question.id } : { id: question.id, ch: answer.choice };
        if (hello.q && question.kind === "choice" && question.status === "open") hello.q.r = this.tallyOf(question);
      }
    }
    ws.send(JSON.stringify(hello));
    ws.send(this.historyText());
    if (role === "admin") {
      ws.send(JSON.stringify({ t: "queue", messages: this.queue() } satisfies ServerFrame));
      ws.send(JSON.stringify({ t: "blocks", blocks: this.blockList() } satisfies ServerFrame));
      ws.send(JSON.stringify({ t: "viewers", n: this.viewerCount() } satisfies ServerFrame));
      ws.send(JSON.stringify({ t: "run", run: config.run ? runView(config.run, now) : null } satisfies ServerFrame));
      if (question?.kind === "open") {
        ws.send(
          JSON.stringify({
            t: "qanswers",
            id: question.id,
            answers: this.adminAnswers(question.id),
          } satisfies ServerFrame),
        );
      }
    }
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const started = this.timing ? performance.now() : 0;
    try {
      await this.onMessage(ws, data);
    } finally {
      if (this.timing) this.logTiming("message", started);
    }
  }

  private async onMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (data === CHAT_PING) {
      ws.send(CHAT_PONG);
      return;
    }
    if (typeof data !== "string" || data.length > LIMITS.chat.frameMax) {
      ws.close(CHAT_CLOSE_POLICY, "Geçersiz çerçeve");
      return;
    }
    const attachment = this.attachment(ws);
    if (!attachment) {
      ws.close(CHAT_CLOSE_POLICY, "Geçersiz bağlantı");
      return;
    }
    if (!this.allowFrame(ws, Date.now())) {
      ws.close(CHAT_CLOSE_POLICY, "Çok sık");
      return;
    }
    this.ensureSchema();
    // Yönetici bağlantısı yalnız dinler; yönetici işlemleri panelden (CSRF korumalı formlarla) gelir.
    if (attachment.r !== "viewer") return;
    const frame = parseClientFrame(data);
    if (!frame) return;
    let config: RoomConfig | null;
    let code: ChatErrorCode = "ended";
    try {
      config = await this.currentConfig(attachment.s);
    } catch {
      // Ayarlar okunamadı (D1'e ulaşılamadı): önceki ayarlarla sürer; hiç yoksa mesaj alınmaz.
      config = this.config;
      code = "closed";
    }
    if (!config) {
      this.reply(ws, { t: "error", code, ...(frame.t === "join" ? {} : { c: frame.c }) });
      return;
    }
    if (frame.t === "join") await this.join(ws, attachment, frame.ticket, config);
    else if (frame.t === "answer") await this.answer(ws, attachment, frame, config);
    else await this.post(ws, attachment, frame, config);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // Bağlantı zaten kapanmış.
    }
    if (this.attachment(ws)?.r === "viewer") this.sendViewers();
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, "Bağlantı hatası");
    } catch {
      // Bağlantı zaten kapanmış.
    }
  }

  /** İzleyici takma adıyla sohbete katılır (bilet Worker'dan, Turnstile doğrulamasından sonra gelir). */
  private async join(ws: WebSocket, attachment: Attachment, value: string, config: RoomConfig): Promise<void> {
    const device = attachment.d;
    if (!device) return this.reply(ws, { t: "error", code: "device" });
    const app = loadConfig(this.env);
    const ticket = app.ok ? await readChatTicket(app.config.hashSecret, value) : null;
    // Takma adsız bilet yalnız soruyu cevaplamadan önceki doğrulama içindir; sohbete katılmak için ad gerekir.
    if (!ticket || ticket.n === "" || ticket.s !== attachment.s || ticket.d !== device)
      return this.reply(ws, { t: "error", code: "ticket" });
    if (this.isEnded(config, Date.now())) return this.reply(ws, { t: "error", code: "ended" });
    if (this.isBlocked(device)) return this.reply(ws, { t: "error", code: "blocked" });
    const key = nicknameKey(ticket.n);
    const holder = this.sql.exec<{ device: string }>("SELECT device FROM members WHERE nick_key = ?", key).toArray()[0];
    if (holder && holder.device !== device) return this.reply(ws, { t: "error", code: "taken" });
    const now = Date.now();
    try {
      this.sql.exec(
        `INSERT INTO members (device, nick, nick_key, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (device) DO UPDATE SET nick = excluded.nick, nick_key = excluded.nick_key, created_at = excluded.created_at`,
        device,
        ticket.n,
        key,
        now,
      );
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_write_failed", op: "join", error: String(error) }));
      return this.reply(ws, { t: "error", code: "busy" });
    }
    // Aynı tarayıcının bütün sekmeleri bu takma adla yazabilir.
    this.sendTo(`d:${device}`, { t: "joined", nick: ticket.n });
    await this.ensureAlarm(now);
  }

  /** İzleyicinin mesajı: kurallardan geçerse ya hemen herkese görünür ya da onay kuyruğuna düşer. */
  private async post(
    ws: WebSocket,
    attachment: Attachment,
    frame: Extract<ClientFrame, { t: "send" }>,
    config: RoomConfig,
  ): Promise<void> {
    const fail = (code: ChatErrorCode, retry?: number) =>
      this.reply(ws, { t: "error", code, c: frame.c, ...(retry === undefined ? {} : { retry }) });
    const now = Date.now();
    if (this.isEnded(config, now)) return fail("ended");
    if (config.mode === "closed") return fail("closed");
    if (config.mode === "admins") return fail("admins");
    const device = attachment.d;
    const member = device ? this.member(device) : null;
    if (!device || !member) return fail(device ? "join" : "device");
    if (this.isBlocked(device)) return fail("blocked");
    const text = cleanMessage(frame.text);
    const problem = messageProblem(text, config.filter);
    if (problem) return fail(problem);
    if (config.slow > 0 && member.last_sent_at + config.slow * 1000 > now) {
      return fail("slow", Math.ceil((member.last_sent_at + config.slow * 1000 - now) / 1000));
    }
    const fresh = now - member.window_start >= MINUTE;
    const windowStart = fresh ? now : member.window_start;
    const windowCount = fresh ? 0 : member.window_count;
    if (windowCount >= LIMITS.chat.perDevicePerMinute) {
      return fail("rate", Math.ceil((windowStart + MINUTE - now) / 1000));
    }
    const pending = config.mode === "approval";
    const queued = pending ? this.queueSize() : 0;
    if (queued >= LIMITS.chat.queueMax) return fail("queue");
    if (pending && this.pendingCountOf(device) >= LIMITS.chat.pendingPerDevice) return fail("waiting");

    let message: ChatMessage;
    try {
      // Mesaj ve sınır sayacı birlikte yazılır; biri yazılamazsa (ör. günlük yazma sınırı doldu) hiçbiri yazılmaz.
      message = this.ctx.storage.transactionSync(() => {
        const row = this.sql
          .exec<MessageRow>(
            `INSERT INTO messages (seq, device, nick, body, admin, created_at)
             VALUES (${pending ? "NULL" : "(SELECT COALESCE(MAX(seq), 0) + 1 FROM messages)"}, ?, ?, ?, 0, ?)
             RETURNING ${MESSAGE_COLUMNS}`,
            device,
            member.nick,
            text,
            now,
          )
          .one();
        this.sql.exec(
          "UPDATE members SET last_sent_at = ?, window_start = ?, window_count = ? WHERE device = ?",
          now,
          windowStart,
          windowCount + 1,
          device,
        );
        return toMessage(row);
      });
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_write_failed", op: "send", error: String(error) }));
      return fail("busy");
    }
    this.reply(ws, { t: "ack", c: frame.c, id: message.id, pending });
    if (pending) {
      this.pendingCount = queued + 1;
      this.sendTo(`d:${device}`, { t: "mine", m: message });
      this.sendTo("admin", { t: "pending", m: message });
    } else {
      this.publish(message);
    }
    await this.ensureAlarm(now);
  }

  /**
   * Canlı soruya cevap. Cihaz başına bir kez; cevap, gerekiyorsa sohbete (herkese açık) ya da onay kuyruğuna
   * (onaylı) mesaj olarak da düşer, "Sadece yönetici" ve "Yorum kapalı" modlarında açık uçlu cevap yalnız
   * yöneticiye gider. Sohbete katılmamış ve daha önce doğrulanmamış cihaz, bot doğrulaması biletini de gönderir.
   */
  private async answer(ws: WebSocket, attachment: Attachment, frame: AnswerFrame, config: RoomConfig): Promise<void> {
    const fail = (code: ChatErrorCode) => this.reply(ws, { t: "error", code, c: frame.c });
    const device = attachment.d;
    const early = this.answerProblem(frame, config, device);
    if (early) return fail(early);
    const now = Date.now();
    if (!this.member(device) && !this.isVerified(device)) {
      const app = loadConfig(this.env);
      const ticket = frame.ticket && app.ok ? await readChatTicket(app.config.hashSecret, frame.ticket) : null;
      if (!ticket || ticket.s !== attachment.s || ticket.d !== device) return fail("verify");
      // Doğrulama cevaptan ayrı kaydedilir: cevap alınamasa da (ör. soru o anda kapandı) cihaz bu yayında bir
      // daha doğrulama istemez.
      try {
        this.sql.exec(
          "INSERT INTO verified (device, created_at) VALUES (?, ?) ON CONFLICT (device) DO NOTHING",
          device,
          now,
        );
      } catch (error) {
        console.error(JSON.stringify({ msg: "chat_write_failed", op: "verify", error: String(error) }));
        return fail("busy");
      }
      this.sendTo(`d:${device}`, { t: "verified" });
      await this.ensureAlarm(now);
    }
    // Beklerken soru kapanmış ya da ayarlar değişmiş olabilir: denetim güncel ayarlarla yinelenir. Bundan sonrası
    // beklemeden yürür; sonuç sayılırken araya başka cevap giremez.
    const current = this.config && this.config.streamId === attachment.s ? this.config : config;
    const late = this.answerProblem(frame, current, device);
    if (late) return fail(late);
    const written = this.commitAnswer(ws, device, frame, current, Date.now());
    if (written) await this.ensureAlarm(written);
  }

  /** Cevabın alınmasına engel (beklemeden yapılan denetimler); engel yoksa null. */
  private answerProblem(frame: AnswerFrame, config: RoomConfig, device: string): ChatErrorCode | null {
    if (this.isEnded(config, Date.now())) return "ended";
    const question = config.question;
    if (!question || question.id !== frame.q || question.status !== "open") return "qclosed";
    if (!device) return "device";
    if (this.isBlocked(device)) return "blocked";
    if (question.kind === "choice") {
      if (frame.ch === undefined || frame.ch >= question.options.length) return "choice";
    } else {
      const problem = messageProblem(cleanMessage(frame.text ?? ""), config.filter);
      if (problem) return problem;
      // Sohbette takma adla göründüğü için açık uçlu cevap, sohbete düşecekse katılım ister.
      if (this.answerGoesToChat(question.kind, config) && !this.member(device)) return "join";
    }
    if (this.answerOf(question.id, device)) return "answered";
    return null;
  }

  /**
   * Cevap sohbete de düşer mi: sohbet herkese açık ya da onaylıyken açık uçlu cevap her zaman, şıklı cevap
   * "tek tek cevaplar sohbette görünsün" açıksa (katılmamış izleyicinin şıklı cevabı yalnız sayılır).
   */
  private answerGoesToChat(kind: QuestionKind, config: RoomConfig): boolean {
    const chatOpen = config.mode === "open" || config.mode === "approval";
    return chatOpen && (kind === "open" || config.choicesInChat);
  }

  /** Cevabı yazar ve bildirir (denetimlerden sonra, beklemeden). Yazıldıysa yazılma anı, yoksa null döner. */
  private commitAnswer(
    ws: WebSocket,
    device: string,
    frame: AnswerFrame,
    config: RoomConfig,
    now: number,
  ): number | null {
    const fail = (code: ChatErrorCode) => {
      this.reply(ws, { t: "error", code, c: frame.c });
      return null;
    };
    const question = config.question;
    if (!question) return fail("qclosed");
    const choice = question.kind === "choice" ? (frame.ch ?? null) : null;
    const text = choice === null ? cleanMessage(frame.text ?? "") : "";
    const member = this.member(device);
    const pending = config.mode === "approval";
    let toChat = member !== null && this.answerGoesToChat(question.kind, config);
    const queued = toChat && pending ? this.queueSize() : 0;
    if (toChat && pending && queued >= LIMITS.chat.queueMax) {
      // Onay kuyruğu dolu: açık uçlu cevap alınmaz (yeniden denenebilir); şıklı cevap yalnız sayılır.
      if (question.kind === "open") return fail("queue");
      toChat = false;
    }
    const adminOnly = question.kind === "open" && !toChat;
    const tally = this.tallyOf(question);

    let outcome: { duplicate: true } | { duplicate: false; message: ChatMessage | null };
    try {
      // Cevap ve (varsa) sohbet mesajı birlikte yazılır; biri yazılamazsa hiçbiri yazılmaz.
      outcome = this.ctx.storage.transactionSync(() => {
        const inserted = this.sql
          .exec(
            `INSERT INTO answers (question_id, device, choice, body, nick, created_at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (question_id, device) DO NOTHING RETURNING question_id`,
            question.id,
            device,
            choice,
            adminOnly ? text : null,
            adminOnly ? (member?.nick ?? null) : null,
            now,
          )
          .toArray();
        if (inserted.length === 0) return { duplicate: true } as const;
        if (!toChat || !member) return { duplicate: false, message: null } as const;
        const row = this.sql
          .exec<MessageRow>(
            `INSERT INTO messages (seq, device, nick, body, admin, created_at, question)
             VALUES (${pending ? "NULL" : "(SELECT COALESCE(MAX(seq), 0) + 1 FROM messages)"}, ?, ?, ?, 0, ?, ?)
             RETURNING ${MESSAGE_COLUMNS}`,
            device,
            member.nick,
            choice === null ? text : choiceText(question.options, choice),
            now,
            question.id,
          )
          .one();
        return { duplicate: false, message: toMessage(row) } as const;
      });
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_write_failed", op: "answer", error: String(error) }));
      return fail("busy");
    }
    if (outcome.duplicate) return fail("answered");

    tally.n += 1;
    if (choice !== null) tally.c[choice] = (tally.c[choice] ?? 0) + 1;
    // Cihazın bütün sekmeleri "cevabın alındı"yı görür; şıklıda cevaplayan güncel sonucu hemen alır.
    this.sendTo(`d:${device}`, {
      t: "answered",
      id: question.id,
      c: frame.c,
      ...(choice === null ? {} : { ch: choice, r: tally }),
    });
    const message = outcome.message;
    if (message && pending) {
      this.pendingCount = queued + 1;
      this.sendTo(`d:${device}`, { t: "mine", m: message });
      this.sendTo("admin", { t: "pending", m: message });
    } else if (message) {
      this.publish(message);
    } else if (adminOnly) {
      this.sendTo("admin", { t: "qanswer", id: question.id, a: { n: member?.nick ?? null, b: text, at: now } });
    }
    this.scheduleTally();
    return now;
  }

  // -------------------------------------------------------------------------------------------------
  // Yönetici işlemleri (Worker çağırır: src/routes/admin/chat.tsx)

  /** Yönetim ekranının ilk çizimi. */
  async snapshot(streamId: number): Promise<RoomSnapshot> {
    const config = await this.currentConfig(streamId);
    if (!config) {
      return {
        exists: false,
        mode: "closed",
        slow: 0,
        status: "ended",
        startsAt: "",
        version: "",
        messages: [],
        queue: [],
        blocks: [],
        viewers: 0,
        question: null,
        answers: [],
        run: null,
      };
    }
    this.ensureSchema();
    const messages = this.sql
      .exec<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT ${ADMIN_HISTORY}`,
      )
      .toArray()
      .reverse()
      .map(toMessage);
    return {
      exists: true,
      mode: config.mode,
      slow: config.slow,
      status: config.status,
      startsAt: config.startsAt,
      version: config.version,
      messages,
      queue: this.queue(),
      blocks: this.blockList(),
      viewers: this.viewerCount(),
      question: config.question ? this.questionView(config.question, config, "admin") : null,
      answers: config.question?.kind === "open" ? this.adminAnswers(config.question.id) : [],
      run: config.run ? runView(config.run, Date.now()) : null,
    };
  }

  /** Yönetici olarak yazma: mesaj rozetle görünür. Filtre ve bağlantı yasağı yöneticiye uygulanmaz. */
  async adminPost(streamId: number, text: string, name: string): Promise<AdminPostResult> {
    const config = await this.currentConfig(streamId);
    if (!config) return { ok: false, code: "missing" };
    this.ensureSchema();
    const now = Date.now();
    if (this.isEnded(config, now)) return { ok: false, code: "ended" };
    if (config.mode === "closed") return { ok: false, code: "closed" };
    const body = cleanMessage(text);
    if (body === "") return { ok: false, code: "empty" };
    if ([...body].length > LIMITS.chat.messageMax) return { ok: false, code: "long" };
    const row = this.sql
      .exec<MessageRow>(
        `INSERT INTO messages (seq, device, nick, body, admin, created_at)
         VALUES ((SELECT COALESCE(MAX(seq), 0) + 1 FROM messages), NULL, ?, ?, 1, ?)
         RETURNING ${MESSAGE_COLUMNS}`,
        name,
        body,
        now,
      )
      .one();
    const message = toMessage(row);
    this.publish(message);
    await this.ensureAlarm(now);
    return { ok: true, id: message.id };
  }

  /** Onay kuyruğundaki mesajı herkese açar. */
  async approve(_streamId: number, id: number): Promise<ModerationResult> {
    this.ensureSchema();
    const row = this.sql
      .exec<MessageRow>(
        `UPDATE messages SET seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM messages) WHERE id = ? AND seq IS NULL
         RETURNING ${MESSAGE_COLUMNS}`,
        id,
      )
      .toArray()[0];
    if (!row) return "missing";
    this.pendingCount = null;
    this.publish(toMessage(row));
    this.sendTo("admin", { t: "resolved", ids: [row.id] });
    return "ok";
  }

  /** Onay kuyruğundaki mesajı reddeder: silinir, yazan "onaylanmadı" görür. */
  async reject(_streamId: number, id: number): Promise<ModerationResult> {
    this.ensureSchema();
    const row = this.sql
      .exec<MessageRow>(`DELETE FROM messages WHERE id = ? AND seq IS NULL RETURNING ${MESSAGE_COLUMNS}`, id)
      .toArray()[0];
    if (!row) return "missing";
    this.pendingCount = null;
    if (row.device) this.sendTo(`d:${row.device}`, { t: "rejected", id: row.id });
    this.sendTo("admin", { t: "resolved", ids: [row.id] });
    return "ok";
  }

  /** Mesajı siler (görünür ya da onay bekleyen). */
  async remove(_streamId: number, id: number): Promise<ModerationResult> {
    this.ensureSchema();
    const row = this.sql
      .exec<MessageRow>(`DELETE FROM messages WHERE id = ? RETURNING ${MESSAGE_COLUMNS}`, id)
      .toArray()[0];
    if (!row) return "missing";
    if (row.seq === null) {
      this.pendingCount = null;
      if (row.device) this.sendTo(`d:${row.device}`, { t: "rejected", id: row.id });
      this.sendTo("admin", { t: "resolved", ids: [row.id] });
    } else {
      this.forget([row.id]);
      this.broadcast({ t: "del", ids: [row.id] });
    }
    return "ok";
  }

  /** Mesajı yazan cihazı engeller: cihazın bütün mesajları silinir, bir daha yazamaz (en çok 24 saat). */
  async block(_streamId: number, messageId: number): Promise<ModerationResult> {
    this.ensureSchema();
    const target = this.sql
      .exec<{ device: string | null; nick: string; admin: number }>(
        "SELECT device, nick, admin FROM messages WHERE id = ?",
        messageId,
      )
      .toArray()[0];
    if (!target) return "missing";
    if (target.admin || !target.device) return "admin";
    const device = target.device;
    const now = Date.now();
    this.sql.exec(
      "INSERT INTO blocks (device, nick, created_at) VALUES (?, ?, ?) ON CONFLICT (device) DO NOTHING",
      device,
      target.nick,
      now,
    );
    this.blockedSet().add(device);
    const removed = this.sql
      .exec<{ id: number; seq: number | null }>("DELETE FROM messages WHERE device = ? RETURNING id, seq", device)
      .toArray();
    const visible = removed.filter((row) => row.seq !== null).map((row) => row.id);
    const pending = removed.filter((row) => row.seq === null).map((row) => row.id);
    this.pendingCount = null;
    if (visible.length > 0) {
      this.forget(visible);
      this.broadcast({ t: "del", ids: visible });
    }
    if (pending.length > 0) this.sendTo("admin", { t: "resolved", ids: pending });
    this.sendTo(`d:${device}`, { t: "blocked" });
    this.sendTo("admin", { t: "blocks", blocks: this.blockList() });
    await this.ensureAlarm(now);
    return "ok";
  }

  async unblock(_streamId: number, blockId: number): Promise<ModerationResult> {
    this.ensureSchema();
    const row = this.sql
      .exec<{ device: string }>("DELETE FROM blocks WHERE id = ? RETURNING device", blockId)
      .toArray()[0];
    if (!row) return "missing";
    this.blockedSet().delete(row.device);
    this.sendTo(`d:${row.device}`, { t: "unblocked" });
    this.sendTo("admin", { t: "blocks", blocks: this.blockList() });
    return "ok";
  }

  /** Sohbeti temizler: görünen ve onay bekleyen bütün mesajlar silinir. */
  async clear(_streamId: number): Promise<number> {
    this.ensureSchema();
    const removed = this.sql.exec("DELETE FROM messages RETURNING id").toArray().length;
    this.history = [];
    this.historyFrame = null;
    this.pendingCount = 0;
    this.broadcast({ t: "clear" });
    return removed;
  }

  /**
   * Yayının kaydı değişti (panelden kayıt, mod değişikliği, YouTube'dan durum, yayının bitmesi ya da silinmesi):
   * ayarlar yeniden okunur ve değişen ne varsa bağlı herkese hemen bildirilir.
   */
  async refresh(streamId: number): Promise<void> {
    await this.reload(streamId, true);
  }

  /** Soru panelden silindi: o soruya verilen cevaplar da hemen silinir, güncel soru yeniden okunur. */
  async forgetQuestion(streamId: number, questionId: number): Promise<void> {
    this.ensureSchema();
    this.sql.exec("DELETE FROM answers WHERE question_id = ?", questionId);
    if (this.tally?.id === questionId) this.resetTally();
    await this.reload(streamId, true);
  }

  /** Güncel sonucun gönderimi: odanın kendine yaptığı çağrı (sonuç zamanlayıcısından; Worker'dan çağrılmaz). */
  async results(): Promise<void> {
    const started = this.timing ? performance.now() : 0;
    this.flushTally();
    if (this.timing) this.logTiming("results", started);
  }

  // -------------------------------------------------------------------------------------------------
  // Saklama

  override async alarm(): Promise<void> {
    // Çalışan alarm tükendi: aşağıdaki adımlar sıradakini kurar.
    this.alarmAt = null;
    await this.tickRunAlarm(Date.now());
    await this.purge(Date.now());
  }

  /** Yaşı dolan kişisel verileri siler; oda tamamen boşaldıysa bütün depolamayı siler. */
  async purge(
    nowMs: number,
  ): Promise<{ messages: number; members: number; blocks: number; answers: number; verified: number }> {
    this.ensureSchema();
    const cutoff = nowMs - PURGE_AGE_MS;
    // Cevapları silinecek sorunun sonucu D1'e yazılmadıysa önce yazılır (soru kapanmadan yayın kendiliğinden
    // bittiyse olur). Yazılamazsa da cevaplar silinir: 24 saat kuralı önce gelir.
    const due = this.sql
      .exec<{ id: number }>("SELECT DISTINCT question_id AS id FROM answers WHERE created_at <= ?", cutoff)
      .toArray()
      .map((row) => row.id);
    if (due.length > 0) await this.settleById(due, nowMs);
    const answers = this.sql
      .exec<{ question_id: number }>("DELETE FROM answers WHERE created_at <= ? RETURNING question_id", cutoff)
      .toArray();
    if (this.tally && answers.some((row) => row.question_id === this.tally?.id)) this.resetTally();
    const verified = this.sql
      .exec("DELETE FROM verified WHERE created_at <= ? RETURNING device", cutoff)
      .toArray().length;
    const messages = this.sql
      .exec<{ id: number; seq: number | null }>("DELETE FROM messages WHERE created_at <= ? RETURNING id, seq", cutoff)
      .toArray();
    const members = this.sql
      .exec("DELETE FROM members WHERE created_at <= ? RETURNING device", cutoff)
      .toArray().length;
    const blocks = this.sql
      .exec<{ device: string }>("DELETE FROM blocks WHERE created_at <= ? RETURNING device", cutoff)
      .toArray();
    if (messages.length > 0) {
      this.pendingCount = null;
      const visible = messages.filter((row) => row.seq !== null).map((row) => row.id);
      if (visible.length > 0) this.forget(visible);
    }
    for (const row of blocks) this.blocked?.delete(row.device);
    // Bağlantı ekleri (cihaz özeti) de süreyi aşmasın: eski bağlantılar kapatılır, tarayıcı yeniden bağlanır.
    this.deliver({
      text: null,
      sockets: this.ctx.getWebSockets().filter((ws) => {
        const attachment = this.attachment(ws);
        return attachment !== null && attachment.t <= cutoff;
      }),
      next: 0,
      close: { code: 1001, reason: "Bağlantı yenileniyor" },
    });
    const oldest = this.sql
      .exec<{ at: number | null }>(
        `SELECT MIN(at) AS at FROM (
           SELECT MIN(created_at) AS at FROM messages
           UNION ALL SELECT MIN(created_at) FROM members
           UNION ALL SELECT MIN(created_at) FROM blocks
           UNION ALL SELECT MIN(created_at) FROM answers
           UNION ALL SELECT MIN(created_at) FROM verified)`,
      )
      .one().at;
    // Süreli setin sıradaki adımı silme zamanından önceyse alarm ona kurulur.
    const runDue = this.runDue(this.config);
    if (oldest === null && runDue === null) {
      this.alarmAt = null;
      await this.ctx.storage.deleteAlarm();
      if (this.ctx.getWebSockets().length === 0) {
        // Kimse bağlı değil ve kişisel veri kalmadı: odanın bütün depolaması silinir.
        await this.ctx.storage.deleteAll();
        this.resetMemory();
      }
    } else {
      const purgeAt = oldest === null ? null : Math.max(oldest + PURGE_AGE_MS, nowMs + PURGE_GAP_MS);
      const next = Math.min(purgeAt ?? Number.POSITIVE_INFINITY, runDue ?? Number.POSITIVE_INFINITY);
      this.alarmAt = next;
      await this.ctx.storage.setAlarm(next);
    }
    return { messages: messages.length, members, blocks: blocks.length, answers: answers.length, verified };
  }

  /** Kişisel veri yazılınca silme zamanlayıcısı kurulur (yoksa). Yeni veri hep eskisinden sonra silinir. */
  private async ensureAlarm(createdAt: number): Promise<void> {
    if (this.alarmAt === undefined) this.alarmAt = await this.ctx.storage.getAlarm();
    if (this.alarmAt !== null) return;
    this.alarmAt = createdAt + PURGE_AGE_MS;
    try {
      await this.ctx.storage.setAlarm(this.alarmAt);
    } catch (error) {
      // Kurulamadı: bir sonraki yazmada yeniden denenir (yoksa veri 24 saati aşabilirdi).
      this.alarmAt = undefined;
      throw error;
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Soru seti

  /** Süreli setin sıradaki adımının zamanı (duraklatılmışsa ya da set yoksa null). */
  private runDue(config: RoomConfig | null): number | null {
    const dueAt = config?.run?.dueAt;
    if (dueAt === null || dueAt === undefined) return null;
    return Math.max(dueAt, this.runRetryAt ?? 0);
  }

  /**
   * Alarm setin sıradaki adımından sonraya kuruluysa öne alınır. Set sürdükçe yayının numarası depolamada durur:
   * oda bellekten çıksa da alarm hangi yayının setini ilerleteceğini bilir.
   */
  private async syncRunAlarm(config: RoomConfig): Promise<void> {
    if (this.runKey === undefined) this.runKey = (await this.ctx.storage.get<number>(RUN_KEY)) !== undefined;
    if (!config.run) {
      if (this.runKey) {
        await this.ctx.storage.delete(RUN_KEY);
        this.runKey = false;
      }
      return;
    }
    if (!this.runKey) {
      await this.ctx.storage.put(RUN_KEY, config.streamId);
      this.runKey = true;
    }
    const due = this.runDue(config);
    if (due === null) return;
    if (this.alarmAt === undefined) this.alarmAt = await this.ctx.storage.getAlarm();
    if (this.alarmAt !== null && this.alarmAt <= due) return;
    this.alarmAt = due;
    await this.ctx.storage.setAlarm(due);
  }

  /**
   * Süreli setin zamanı gelen adımı (alarmdan). Ardından ayarlar yeniden okunur: değişen ne varsa bağlantılara gider
   * ve alarm sıradaki adıma kurulur. D1'e ulaşılamazsa adım birkaç saniye sonra yeniden denenir.
   */
  private async tickRunAlarm(nowMs: number): Promise<void> {
    const streamId = await this.ctx.storage.get<number>(RUN_KEY);
    this.runKey = streamId !== undefined;
    if (streamId === undefined) return;
    let changed = false;
    try {
      changed = (await tickRun(this.env.DB, streamId, nowMs)) === "changed";
      this.runRetryAt = null;
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_run_failed", op: "tick", stream: streamId, error: String(error) }));
      this.runRetryAt = nowMs + RUN_RETRY_MS;
    }
    try {
      await this.reload(streamId, changed);
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_run_failed", op: "reload", stream: streamId, error: String(error) }));
      this.runRetryAt ??= nowMs + RUN_RETRY_MS;
    }
  }

  /** Yayın bitti: süren set de biter (yayındaki soru settleQuestions'ta kapanmıştır). */
  private async endRunOfEndedStream(config: RoomConfig): Promise<void> {
    try {
      if ((await tickRun(this.env.DB, config.streamId, Date.now())) === "changed") config.run = null;
    } catch (error) {
      console.error(
        JSON.stringify({ msg: "chat_run_failed", op: "end", stream: config.streamId, error: String(error) }),
      );
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Yayının ayarları

  private async currentConfig(streamId: number): Promise<RoomConfig | null> {
    if (this.config?.streamId === streamId && Date.now() - this.configAt < CONFIG_TTL_MS) return this.config;
    return this.reload(streamId);
  }

  /** Ayarları D1'den okur; önceki ayarlara göre değişen ne varsa bağlantılara bildirir. */
  private async reload(streamId: number, changed = false): Promise<RoomConfig | null> {
    // Aynı anda gelen okumalar tek sorguyu bekler. Değişiklik bildirimi (refresh) süren okumaya katılmaz:
    // o okuma değişiklikten önce başlamış olabilir.
    if (this.loading && !changed) return this.loading;
    if (this.loading) await this.loading.catch(() => null);
    let loading: Promise<RoomConfig | null> | null = null;
    loading = (async () => {
      try {
        const previous = this.config?.streamId === streamId ? this.config : null;
        const next = await this.readConfig(streamId, previous);
        // Yeni ayarlar sonuç sayılmadan önce geçerli olur: kapanan soruya bundan sonra cevap alınmaz.
        this.config = next;
        this.configAt = Date.now();
        if (next) await this.settleQuestions(next);
        if (next?.run && this.isEnded(next, Date.now())) await this.endRunOfEndedStream(next);
        await this.announce(previous, next, changed);
        if (next) await this.syncRunAlarm(next);
        return next;
      } finally {
        if (this.loading === loading) this.loading = null;
      }
    })();
    this.loading = loading;
    return loading;
  }

  private async readConfig(streamId: number, previous: RoomConfig | null): Promise<RoomConfig | null> {
    const db = this.env.DB;
    const [streams, settings, questions, unsettled, runs] = await db.batch<Record<string, unknown>>([
      db
        .prepare("SELECT status, starts_at, chat_mode, slow_mode_seconds, updated_at FROM live_streams WHERE id = ?")
        .bind(streamId),
      db
        .prepare(`SELECT key, value FROM settings WHERE key IN (${CHAT_ROOM_SETTINGS.map(() => "?").join(", ")})`)
        .bind(...CHAT_ROOM_SETTINGS),
      // Güncel soru: yayındaki, yoksa en son yayınlanıp kapanan.
      db
        .prepare(
          `SELECT id, kind, body, options, correct, status, result FROM live_questions
            WHERE stream_id = ? AND status != 'draft'
            ORDER BY status = 'open' DESC, opened_at DESC, id DESC LIMIT 1`,
        )
        .bind(streamId),
      db
        .prepare(
          `SELECT id, kind, options, opened_at FROM live_questions
            WHERE stream_id = ? AND status = 'closed' AND result IS NULL ORDER BY id LIMIT 20`,
        )
        .bind(streamId),
      db.prepare(`SELECT ${RUN_COLUMNS} FROM live_question_runs WHERE stream_id = ?`).bind(streamId),
    ]);
    const row = streams?.results[0];
    if (!row) return null;
    const loaded = settingsFromRows((settings?.results ?? []) as { key: string; value: string }[]);
    const words = loaded.moderation.extraWords;
    const wordsKey = words.join("\n");
    const slow = Number(row.slow_mode_seconds);
    return {
      streamId,
      mode: isChatMode(row.chat_mode) ? row.chat_mode : "closed",
      slow: Number.isInteger(slow) && slow > 0 ? Math.min(slow, 600) : 0,
      status: isLiveStatus(row.status) ? row.status : "ended",
      startsAt: String(row.starts_at ?? ""),
      version: String(row.updated_at ?? ""),
      words: wordsKey,
      filter:
        previous && previous.words === wordsKey ? previous.filter : createContentFilter(CONTENT_FILTER_DATA, words),
      connectionsPerIp: loaded.chatRoom.connectionsPerIp,
      question: toRoomQuestion(questions?.results[0]),
      unsettled: (unsettled?.results ?? []).flatMap((item) => {
        if (!isQuestionKind(item.kind)) return [];
        const openedAt = Date.parse(String(item.opened_at ?? ""));
        return [
          {
            id: Number(item.id),
            kind: item.kind,
            optionCount: parseOptions(item.options).length,
            openedAt: Number.isFinite(openedAt) ? openedAt : 0,
          },
        ];
      }),
      choicesInChat: loaded.liveQuestion.choicesInChat,
      revealCorrect: loaded.liveQuestion.revealCorrect,
      run: toQuestionRun(runs?.results[0]),
    };
  }

  /**
   * Önceki ayarlara göre değişeni bağlantılara bildirir. Oda uykudan yeni uyandıysa önceki ayarlar bellekte
   * yoktur: Worker'ın değişiklik bildiriminde (changed) güncel durumun tamamı gönderilir; tarayıcı aynı
   * bilgiyi ikinci kez almaktan etkilenmez.
   */
  private async announce(previous: RoomConfig | null, next: RoomConfig | null, changed: boolean): Promise<void> {
    if (!next) {
      // Yayın silindi: herkes ayrılır ve odanın bütün verisi silinir.
      if (this.ctx.getWebSockets().length > 0) this.closeAll(true);
      this.alarmAt = null;
      await this.ctx.storage.deleteAll();
      this.resetMemory();
      return;
    }
    const now = Date.now();
    const ended = this.isEnded(next, now);
    const questionChanged = !previous || !sameQuestion(previous.question, next.question);
    // Süren set değişti (ya da oda yeni uyandı): yönetim ekranının set kartı güncellenir. Kalan süre değiştiyse
    // izleyicilerin soru kartı da (aşağıda).
    const runChanged = (previous?.run?.version ?? null) !== (next.run?.version ?? null);
    if ((runChanged || !previous) && this.ctx.getWebSockets("admin").length > 0) {
      this.sendTo("admin", { t: "run", run: next.run ? runView(next.run, now) : null });
    }
    // Güncel soru değişti: eski sorunun sayıları ve bekleyen sonuç gönderimi bırakılır.
    if (this.tally && this.tally.id !== next.question?.id) this.resetTally();
    if (ended && (!previous || !this.isEnded(previous, now))) {
      // Yayın bitti: herkese bildirilir, izleyicilerin bağlantısı kapanır (yönetim ekranı açık kalır). Önce
      // durum gider: yayın sayfasındaki sayaç da hemen "yayın sona erdi"ye döner. Yayında kalan soru kapanmıştır
      // (settleQuestions): kesin sonuç da gider.
      if (this.ctx.getWebSockets().length > 0) {
        this.announceStatus({ ...next, status: "ended" }, now);
        if (questionChanged) this.announceQuestion(next);
        this.broadcast({ t: "end" });
        this.closeAll(false);
      }
      return;
    }
    if (!previous) {
      if (changed && this.ctx.getWebSockets().length > 0) {
        this.announceMode(next, true);
        this.announceStatus(next, now);
        this.announceQuestion(next);
      }
      return;
    }
    const modeChanged = previous.mode !== next.mode || previous.slow !== next.slow;
    const statusChanged = previous.status !== next.status || previous.startsAt !== next.startsAt;
    // Yönetim ekranı her sürüm değişikliğini alır (mod formunun sürüm koşulu için).
    if (modeChanged || previous.version !== next.version) this.announceMode(next, modeChanged);
    if (statusChanged) this.announceStatus(next, now);
    // Ayar değişince (doğru şıkkı gösterme) kapanmış sorunun izleyiciye giden hâli de değişebilir.
    const viewChanged =
      next.question?.status === "closed" &&
      (previous.revealCorrect !== next.revealCorrect || previous.choicesInChat !== next.choicesInChat);
    if (questionChanged || viewChanged || runChanged) this.announceQuestion(next);
  }

  /**
   * Güncel soru: izleyicilere kendi hâliyle (doğru şık ve sonuç kapanınca), yönetim ekranına sonuç ve doğru
   * şıkla; açık uçlu soruda yöneticiye gelen cevaplar da. Bağlantı yoksa hiçbir şey hesaplanmaz.
   */
  private announceQuestion(next: RoomConfig): void {
    const question = next.question;
    if (this.ctx.getWebSockets("viewer").length > 0) {
      this.sendTo("viewer", { t: "q", q: question ? this.questionView(question, next, "viewer") : null });
    }
    if (this.ctx.getWebSockets("admin").length > 0) {
      this.sendTo("admin", { t: "q", q: question ? this.questionView(question, next, "admin") : null });
      if (question?.kind === "open") {
        this.sendTo("admin", { t: "qanswers", id: question.id, answers: this.adminAnswers(question.id) });
      }
    }
  }

  /**
   * Kesin sonuçlar: kapanmış ama sonucu yazılmamış sorular ile yayın bittiği hâlde yayında kalan soru odadaki
   * cevaplardan sayılır ve D1'e yazılır (yayında kalan soru böylece kapanır). Cevapları silinmiş olabilecek eski
   * sorunun sonucu yazılmaz: sıfır yazmak yanlış olurdu, panel onu "sonuç yok" diye gösterir. Yazılamayan sonuç
   * sonraki okumada yeniden denenir.
   */
  private async settleQuestions(config: RoomConfig): Promise<void> {
    const now = Date.now();
    const current = config.question;
    const items: SettleItem[] = [];
    if (current?.status === "open" && this.isEnded(config, now)) {
      items.push({ id: current.id, kind: current.kind, optionCount: current.options.length });
    }
    if (config.unsettled.length > 0) {
      this.ensureSchema();
      for (const item of config.unsettled) {
        if (item.openedAt > now - PURGE_AGE_MS || this.hasAnswers(item.id)) items.push(item);
      }
    }
    if (items.length === 0) return;
    const written = await this.settle(items, now);
    const value = current ? written.get(current.id) : undefined;
    if (current && value) config.question = { ...current, status: "closed", result: value };
    config.unsettled = config.unsettled.filter((item) => !written.has(item.id));
  }

  /**
   * Sorunun kesin sonucu odadaki cevaplardan sayılır ve D1'e yazılır; yayında kalmış soru da kapanır (sürümü
   * değişir). Sonucu zaten yazılmış soruya dokunulmaz. Yazılan sonuçlar döner; D1'e ulaşılamazsa boş döner.
   */
  private async settle(items: SettleItem[], nowMs: number): Promise<Map<number, QuestionTally>> {
    const written = new Map<number, QuestionTally>();
    if (items.length === 0) return written;
    this.ensureSchema();
    // Sayım beklemeden yapılır: soru kapalı sayıldığı için bundan sonra cevap alınmaz.
    const tallies = items.map((item) => ({ id: item.id, value: this.countAnswers(item) }));
    const at = new Date(nowMs).toISOString();
    const db = this.env.DB;
    try {
      const results = await db.batch(
        tallies.map(({ id, value }) =>
          db
            .prepare(
              `UPDATE live_questions
                  SET result = ?, status = 'closed', closed_at = COALESCE(closed_at, ?),
                      updated_at = CASE WHEN status = 'open'
                        THEN max(?, strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'))
                        ELSE updated_at END
                WHERE id = ? AND status != 'draft' AND result IS NULL`,
            )
            .bind(JSON.stringify(value), at, at, id),
        ),
      );
      results.forEach((result, index) => {
        const item = tallies[index];
        if (item && (result.meta.changes ?? 0) > 0) written.set(item.id, item.value);
      });
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_settle_failed", error: String(error) }));
    }
    return written;
  }

  /** Cevapları silinmek üzere olan soruların sonucu (yazılmadıysa) önce yazılır (silme zamanlayıcısından). */
  private async settleById(ids: number[], nowMs: number): Promise<void> {
    const db = this.env.DB;
    const items: SettleItem[] = [];
    try {
      for (let start = 0; start < ids.length; start += 50) {
        const chunk = ids.slice(start, start + 50);
        const { results } = await db
          .prepare(
            `SELECT id, kind, options FROM live_questions
              WHERE id IN (${chunk.map(() => "?").join(", ")}) AND status != 'draft' AND result IS NULL`,
          )
          .bind(...chunk)
          .all<Record<string, unknown>>();
        for (const row of results) {
          if (isQuestionKind(row.kind)) {
            items.push({ id: Number(row.id), kind: row.kind, optionCount: parseOptions(row.options).length });
          }
        }
      }
    } catch (error) {
      console.error(JSON.stringify({ msg: "chat_settle_failed", error: String(error) }));
      return;
    }
    const written = await this.settle(items, nowMs);
    // Güncel soru böyle kapandıysa bağlı herkes öğrenir.
    const config = this.config;
    if (config?.question && written.has(config.question.id)) await this.reload(config.streamId, true);
  }

  /** Sohbet modu: izleyicilere (viewers ise) ve yönetim ekranına (sürümle) bildirilir. */
  private announceMode(next: RoomConfig, viewers: boolean): void {
    if (viewers) this.sendTo("viewer", { t: "mode", mode: next.mode, slow: next.slow });
    this.sendTo("admin", { t: "mode", mode: next.mode, slow: next.slow, version: next.version });
  }

  /** Yayının durumu ve saati: sayaç bununla düzelir. Yayın kaydının sürümü yalnız yönetim ekranına gider. */
  private announceStatus(next: RoomConfig, now: number): void {
    const frame = { t: "status", status: next.status, startsAt: next.startsAt, now } as const;
    this.sendTo("viewer", frame);
    this.sendTo("admin", { ...frame, version: next.version });
  }

  private isEnded(config: RoomConfig, now: number): boolean {
    return effectiveStatus(config.status, Date.parse(config.startsAt), now) === "ended";
  }

  // -------------------------------------------------------------------------------------------------
  // Yardımcılar

  private attachment(ws: WebSocket): Attachment | null {
    const value = ws.deserializeAttachment() as Partial<Attachment> | null;
    if (!value || typeof value.s !== "number" || (value.r !== "viewer" && value.r !== "admin")) return null;
    return { s: value.s, r: value.r, d: typeof value.d === "string" ? value.d : "", t: Number(value.t) || 0 };
  }

  /** Bağlantı başına çerçeve sınırı (bellekte; oda uyuyunca sıfırlanır, bu yalnız sel koruması içindir). */
  private allowFrame(ws: WebSocket, now: number): boolean {
    const entry = this.frames.get(ws);
    if (!entry || now - entry.start >= FRAME_WINDOW_MS) {
      this.frames.set(ws, { start: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= LIMITS.chat.framesPer10s;
  }

  private member(device: string): MemberRow | null {
    return (
      this.sql
        .exec<MemberRow>("SELECT nick, last_sent_at, window_start, window_count FROM members WHERE device = ?", device)
        .toArray()[0] ?? null
    );
  }

  private blockedSet(): Set<string> {
    this.blocked ??= new Set(
      this.sql
        .exec<{ device: string }>("SELECT device FROM blocks")
        .toArray()
        .map((row) => row.device),
    );
    return this.blocked;
  }

  private isBlocked(device: string): boolean {
    return this.blockedSet().has(device);
  }

  private blockList(): ChatBlock[] {
    return this.sql
      .exec<{ id: number; nick: string; created_at: number }>("SELECT id, nick, created_at FROM blocks ORDER BY id")
      .toArray()
      .map((row) => ({ id: row.id, n: row.nick, at: row.created_at }));
  }

  private queue(): ChatMessage[] {
    return this.sql
      .exec<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE seq IS NULL ORDER BY id LIMIT ${LIMITS.chat.queueMax}`,
      )
      .toArray()
      .map(toMessage);
  }

  /** Bu cihazın onay kuyruğunda bekleyen mesajlarının sayısı (kuyruk en çok queueMax satırdır). */
  private pendingCountOf(device: string): number {
    return this.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM messages WHERE seq IS NULL AND device = ?", device)
      .one().count;
  }

  private queueSize(): number {
    this.pendingCount ??= this.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM messages WHERE seq IS NULL")
      .one().count;
    return this.pendingCount;
  }

  private pendingOf(device: string): ChatMessage[] {
    return this.sql
      .exec<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE device = ? AND seq IS NULL ORDER BY id`, device)
      .toArray()
      .map(toMessage);
  }

  private historyList(): ChatMessage[] {
    this.history ??= this.sql
      .exec<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT ?`,
        LIMITS.chat.history,
      )
      .toArray()
      .reverse()
      .map(toMessage);
    return this.history;
  }

  /** Son mesajların çerçevesi: bir kez üretilir, değişene kadar her yeni bağlantıya aynı metin gider. */
  private historyText(): string {
    this.historyFrame ??= JSON.stringify({ t: "history", messages: this.historyList() } satisfies ServerFrame);
    return this.historyFrame;
  }

  /** Görünür hâle gelen mesaj: son mesajlara eklenir ve bir kez JSON'a çevrilip herkese gönderilir. */
  private publish(message: ChatMessage): void {
    if (this.history) {
      this.history.push(message);
      if (this.history.length > LIMITS.chat.history) this.history.shift();
    }
    this.historyFrame = null;
    this.broadcast({ t: "msg", m: message });
  }

  /** Silinen görünür mesajlar son mesajlardan çıkar (gerekirse sonraki bağlantıda yeniden okunur). */
  private forget(ids: number[]): void {
    const removed = new Set(ids);
    if (this.history?.some((message) => removed.has(message.id))) this.history = null;
    this.historyFrame = null;
  }

  /** Açık izleyici bağlantısı sayısı (kapanmakta olanlar sayılmaz). */
  private viewerCount(): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets("viewer")) {
      if (ws.readyState === WebSocket.OPEN) count += 1;
    }
    return count;
  }

  /** Yönetim ekranındaki izleyici sayısı: izleyici bağlanınca ya da ayrılınca güncellenir. */
  private sendViewers(): void {
    if (this.ctx.getWebSockets("admin").length === 0) return;
    this.sendTo("admin", { t: "viewers", n: this.viewerCount() });
  }

  private broadcast(frame: ServerFrame): void {
    this.sendTo(undefined, frame);
  }

  /**
   * Çerçeve bir kez JSON'a çevrilir; aynı metin etiketteki (yoksa bütün) bağlantılara gider. sent, çerçeve bütün
   * bağlantılara gidince çağrılır.
   */
  private sendTo(tag: string | undefined, frame: ServerFrame, sent?: () => void): void {
    this.deliver({ text: JSON.stringify(frame), sockets: this.ctx.getWebSockets(tag), next: 0, sent });
  }

  /**
   * Gönderim. Bekleyen gönderim yoksa ve bağlantı sayısı bir çağrıya sığıyorsa hemen gönderilir. Yoksa iş
   * kuyruğa girer: bu çağrıda en çok fanoutPerCall bağlantıya gönderilir, kalanı sonraki çağrılarla gider.
   */
  private deliver(job: Delivery): void {
    if (job.sockets.length === 0) {
      job.sent?.();
      return;
    }
    if (this.outbox.length === 0 && job.sockets.length <= this.fanoutPerCall) {
      this.transmit(job, job.sockets.length);
      job.sent?.();
      return;
    }
    this.outbox.push(job);
    // Kuyruk zaten işleniyorsa yeni iş sırasını bekler (bu çağrıda ikinci kez gönderilmez).
    if (this.outbox.length === 1) this.pump();
  }

  /** Kuyruktan en çok fanoutPerCall bağlantıya gönderir; kalan varsa odanın kendine bir çağrı daha yapar. */
  private pump(): void {
    let budget = this.fanoutPerCall;
    while (budget > 0) {
      const job = this.outbox[0];
      if (!job) break;
      const count = Math.min(budget, job.sockets.length - job.next);
      this.transmit(job, count);
      budget -= count;
      if (job.next >= job.sockets.length) {
        this.outbox.shift();
        job.sent?.();
      }
    }
    if (this.outbox.length === 0 || this.draining) return;
    this.draining = true;
    this.env.CHAT_ROOMS.get(this.ctx.id)
      .drain()
      .then(
        () => undefined,
        (error: unknown) => {
          // Odaya çağrı yapılamadı: kalan, kısa aralıklarla bu nesnenin içinden gönderilir.
          console.error(JSON.stringify({ msg: "chat_drain_failed", error: String(error) }));
          this.draining = false;
          setTimeout(() => this.pump(), 100);
        },
      );
  }

  /** Dağıtım kuyruğunun sıradaki parçası: odanın kendine yaptığı çağrı (Worker'dan çağrılmaz). */
  async drain(): Promise<void> {
    const started = this.timing ? performance.now() : 0;
    this.draining = false;
    this.pump();
    if (this.timing) this.logTiming("drain", started);
  }

  private transmit(job: Delivery, count: number): void {
    const end = job.next + count;
    for (let index = job.next; index < end; index++) {
      const ws = job.sockets[index];
      try {
        if (job.text !== null) ws?.send(job.text);
        if (job.close) ws?.close(job.close.code, job.close.reason);
      } catch {
        // Kapanmakta olan bağlantı.
      }
    }
    job.next = end;
  }

  // -------------------------------------------------------------------------------------------------
  // Canlı soru yardımcıları

  /**
   * Sorunun bağlantıya giden hâli. Yönetici sonucu ve doğru şıkkı her zaman görür. İzleyiciye soru açıkken ikisi
   * de gitmez (cevaplayan güncel sonucu ayrı çerçevelerle alır); soru kapanınca şıklı sorunun sonucu ve ayar
   * açıksa doğru şık gider.
   */
  private questionView(question: RoomQuestion, config: RoomConfig, role: ChatRole): QuestionView {
    const view: QuestionView = {
      id: question.id,
      k: question.kind,
      b: question.body,
      o: question.options,
      st: question.status,
    };
    const admin = role === "admin";
    const closed = question.status === "closed";
    if (admin || (closed && question.kind === "choice")) view.r = question.result ?? this.tallyOf(question);
    if (question.correct !== null && (admin || (closed && config.revealCorrect))) view.x = question.correct;
    const left = closed ? null : questionTimeLeft(config.run, question.id, Date.now());
    if (left !== null) view.e = left;
    return view;
  }

  /** Güncel sorunun sayıları: bellekte yoksa odadaki cevaplardan bir kez sayılır. */
  private tallyOf(question: RoomQuestion): QuestionTally {
    if (this.tally?.id !== question.id) {
      this.tally = {
        id: question.id,
        value: this.countAnswers({ id: question.id, kind: question.kind, optionCount: question.options.length }),
      };
    }
    return this.tally.value;
  }

  private countAnswers(item: SettleItem): QuestionTally {
    const tally = emptyTally(item.kind, item.optionCount);
    const rows = this.sql
      .exec<{ choice: number | null; n: number }>(
        "SELECT choice, COUNT(*) AS n FROM answers WHERE question_id = ? GROUP BY choice",
        item.id,
      )
      .toArray();
    for (const row of rows) {
      tally.n += row.n;
      if (row.choice !== null && row.choice >= 0 && row.choice < tally.c.length) {
        tally.c[row.choice] = (tally.c[row.choice] ?? 0) + row.n;
      }
    }
    return tally;
  }

  private hasAnswers(questionId: number): boolean {
    return this.sql.exec("SELECT 1 FROM answers WHERE question_id = ? LIMIT 1", questionId).toArray().length > 0;
  }

  /** Cihazın bu soruya cevabı (şıklıda şık, açık uçluda null) ya da cevap yoksa null. */
  private answerOf(questionId: number, device: string): { choice: number | null } | null {
    return (
      this.sql
        .exec<{ choice: number | null }>(
          "SELECT choice FROM answers WHERE question_id = ? AND device = ?",
          questionId,
          device,
        )
        .toArray()[0] ?? null
    );
  }

  /** Cihaz bu yayında bot doğrulamasından geçti mi (sohbete katılan da geçmiştir). */
  private isVerified(device: string): boolean {
    return this.sql.exec("SELECT 1 FROM verified WHERE device = ?", device).toArray().length > 0;
  }

  /** Açık uçlu soruya yalnız yöneticiye gelen cevaplar (en yenisi önde). */
  private adminAnswers(questionId: number): QuestionAnswer[] {
    return this.sql
      .exec<{ nick: string | null; body: string; created_at: number }>(
        `SELECT nick, body, created_at FROM answers WHERE question_id = ? AND body IS NOT NULL
          ORDER BY created_at DESC LIMIT ${ADMIN_ANSWERS}`,
        questionId,
      )
      .toArray()
      .map((row) => ({ n: row.nick, b: row.body, at: row.created_at }));
  }

  /**
   * Yeni cevap geldi: güncel sonuç en sık tallyIntervalMs aralıkla, tek çerçeveyle gönderilir. Gönderim odanın
   * kendine yaptığı çağrıyla yapılır (results): her çağrının kendi işlemci süresi vardır.
   */
  private scheduleTally(): void {
    this.tallyDirty = true;
    // Zamanlayıcı kuruluysa ya da gönderim sürüyorsa cevap sıradaki gönderime katılır (sayılar bellekte günceldir).
    // Çağrı da gönderim parçaları da sırada bekleyen cevapların arkasında gecikebilir: aralık, önceki sonucun
    // bütün bağlantılara gittiği andan sayılır. Böylece her izleyiciye saniyede en çok bir sonuç gider ve
    // gönderimler kuyrukta birikmez.
    if (this.tallyTimer !== null || this.tallyBusy) return;
    const wait = Math.max(0, this.tallyAt + this.tallyIntervalMs - Date.now());
    this.tallyTimer = setTimeout(() => {
      this.tallyTimer = null;
      this.tallyBusy = true;
      this.env.CHAT_ROOMS.get(this.ctx.id)
        .results()
        .then(
          () => undefined,
          (error: unknown) => {
            console.error(JSON.stringify({ msg: "chat_results_failed", error: String(error) }));
            this.flushTally();
          },
        );
    }, wait);
  }

  /** Güncel sonuç: şıklı soruda herkese (tarayıcı, cevaplamayana göstermez), açık uçluda yalnız yöneticiye. */
  private flushTally(): void {
    const tally = this.tally;
    const question = this.config?.question;
    if (!this.tallyDirty || !tally || !question || question.id !== tally.id || question.status !== "open") {
      this.tallyBusy = false;
      return;
    }
    this.tallyDirty = false;
    const frame: ServerFrame = { t: "qres", id: tally.id, r: tally.value };
    this.sendTo(question.kind === "choice" ? undefined : "admin", frame, () => {
      this.tallyBusy = false;
      this.tallyAt = Date.now();
      // Gönderim sürerken gelen cevaplar sıradaki gönderimi bekliyor.
      if (this.tallyDirty) this.scheduleTally();
    });
  }

  private resetTally(): void {
    if (this.tallyTimer !== null) clearTimeout(this.tallyTimer);
    this.tallyTimer = null;
    this.tally = null;
    this.tallyDirty = false;
  }

  private reply(ws: WebSocket, frame: ServerFrame): void {
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      // Kapanmakta olan bağlantı.
    }
  }

  /** Yayın bitti ya da silindi: izleyiciler ayrılır (yeniden bağlanmazlar). everyone: yöneticiler de. */
  private closeAll(everyone: boolean): void {
    this.deliver({
      text: everyone ? JSON.stringify({ t: "end" } satisfies ServerFrame) : null,
      sockets: this.ctx.getWebSockets(everyone ? undefined : "viewer"),
      next: 0,
      close: { code: CHAT_CLOSE_ENDED, reason: "Yayın sona erdi" },
    });
  }

  /** Tablolar ilk kullanımda kurulur; oda boşalıp bütün depolama silinince yeniden kurulana kadar hiçbiri yoktur. */
  private ensureSchema(): void {
    if (this.schemaReady) return;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seq INTEGER,
        device TEXT,
        nick TEXT NOT NULL,
        body TEXT NOT NULL,
        admin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        question INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS messages_seq ON messages (seq) WHERE seq IS NOT NULL;
      CREATE INDEX IF NOT EXISTS messages_device ON messages (device) WHERE device IS NOT NULL;
      CREATE INDEX IF NOT EXISTS messages_created ON messages (created_at);
      CREATE TABLE IF NOT EXISTS members (
        device TEXT PRIMARY KEY,
        nick TEXT NOT NULL,
        nick_key TEXT NOT NULL UNIQUE,
        last_sent_at INTEGER NOT NULL DEFAULT 0,
        window_start INTEGER NOT NULL DEFAULT 0,
        window_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS members_created ON members (created_at);
      CREATE TABLE IF NOT EXISTS blocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device TEXT NOT NULL UNIQUE,
        nick TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS blocks_created ON blocks (created_at);
      CREATE TABLE IF NOT EXISTS answers (
        question_id INTEGER NOT NULL,
        device TEXT NOT NULL,
        choice INTEGER,
        body TEXT,
        nick TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (question_id, device)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS answers_created ON answers (created_at);
      CREATE TABLE IF NOT EXISTS verified (
        device TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS verified_created ON verified (created_at);
    `);
    // 2. aşamada kurulan odalarda mesajın soru sütunu yoktur: eklenir.
    try {
      this.sql.exec("SELECT question FROM messages LIMIT 0");
    } catch {
      this.sql.exec("ALTER TABLE messages ADD COLUMN question INTEGER");
    }
    this.schemaReady = true;
  }

  private resetMemory(): void {
    this.schemaReady = false;
    this.runKey = undefined;
    this.history = null;
    this.historyFrame = null;
    this.blocked = null;
    this.pendingCount = null;
    this.resetTally();
  }
}
