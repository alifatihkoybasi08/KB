// Sohbet odası testlerinin ortak yardımcıları (canlı sohbet ve canlı soru): gerçek WebSocket bağlantısı, yayın
// kaydı, katılım, yönetim ekranı bağlantısı ve odanın kendi veritabanına bakış. Ağ kullanılmaz.
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { ChatRoom } from "../../src/chat/room.ts";
import { hmacHex } from "../../src/lib/crypto.ts";
import { DEVICE_COOKIE } from "../../src/lib/forms.ts";
import { chatRoom } from "../../src/services/chat.ts";
import {
  CHAT_JOIN_PATH,
  CHAT_PONG,
  CHAT_SOCKET_PATH,
  type ClientFrame,
  type ServerFrame,
} from "../../src/shared/chat.ts";
import { type Browser, hiddenValue, ORIGIN } from "./helpers.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type FrameOf<T extends ServerFrame["t"]> = Extract<ServerFrame, { t: T }>;

export function settle(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) throw new Error("Beklenen durum oluşmadı.");
    await settle(10);
  }
}

/** Gelen çerçeveleri biriktiren WebSocket: next() önceden gelmiş ya da sonra gelecek ilk uyan çerçeveyi verir. */
export class TestSocket {
  readonly raw: string[] = [];
  pongs = 0;
  closedWith: { code: number; reason: string } | null = null;
  readonly closed: Promise<{ code: number; reason: string }>;
  private readonly buffer: ServerFrame[] = [];
  private waiters: { test: (frame: ServerFrame) => boolean; resolve: (frame: ServerFrame) => void }[] = [];

  constructor(readonly ws: WebSocket) {
    let onClose: (value: { code: number; reason: string }) => void = () => undefined;
    this.closed = new Promise((resolve) => {
      onClose = resolve;
    });
    ws.addEventListener("message", (event) => {
      const data = typeof event.data === "string" ? event.data : "";
      this.raw.push(data);
      if (data === CHAT_PONG) {
        this.pongs += 1;
        return;
      }
      const frame = JSON.parse(data) as ServerFrame;
      const index = this.waiters.findIndex((waiter) => waiter.test(frame));
      if (index >= 0) this.waiters.splice(index, 1)[0]?.resolve(frame);
      else this.buffer.push(frame);
    });
    ws.addEventListener("close", (event) => {
      this.closedWith = { code: event.code, reason: event.reason };
      onClose(this.closedWith);
    });
  }

  next<T extends ServerFrame["t"]>(
    type: T,
    match: (frame: FrameOf<T>) => boolean = () => true,
    timeoutMs = 3000,
  ): Promise<FrameOf<T>> {
    const test = (frame: ServerFrame): boolean => frame.t === type && match(frame as FrameOf<T>);
    const index = this.buffer.findIndex(test);
    if (index >= 0) return Promise.resolve(this.buffer.splice(index, 1)[0] as FrameOf<T>);
    return new Promise((resolve, reject) => {
      const waiter = {
        test,
        resolve: (frame: ServerFrame) => {
          clearTimeout(timer);
          resolve(frame as FrameOf<T>);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((item) => item !== waiter);
        reject(new Error(`"${type}" çerçevesi gelmedi. Gelenler: ${this.raw.join(" | ")}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  /** Kısa bir beklemeden sonra bu türden çerçeve gelmemiş olmalı. */
  async none(type: ServerFrame["t"], waitMs = 150): Promise<void> {
    await settle(waitMs);
    expect(this.buffer.filter((frame) => frame.t === type)).toEqual([]);
  }

  send(frame: ClientFrame | string): void {
    this.ws.send(typeof frame === "string" ? frame : JSON.stringify(frame));
  }

  close(): void {
    this.ws.close(1000, "test bitti");
  }
}

export interface StreamFields {
  status?: "planned" | "live" | "ended";
  starts_at?: string;
  chat_mode?: "closed" | "admins" | "approval" | "open";
  slow_mode_seconds?: number;
}

export async function insertStream(fields: StreamFields = {}): Promise<number> {
  const row = {
    title: "Cümlede Anlam",
    source_id: "jfKfPfyJRdk",
    starts_at: new Date(Date.now() - 10 * MINUTE).toISOString(),
    show_on_home: 1,
    status: "live",
    description_md: "",
    chat_mode: "open",
    slow_mode_seconds: 0,
    ...fields,
  };
  const names = Object.keys(row);
  const inserted = await env.DB.prepare(
    `INSERT INTO live_streams (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) RETURNING id`,
  )
    .bind(...Object.values(row))
    .first<{ id: number }>();
  return inserted?.id ?? 0;
}

export async function setExtraWords(words: string[]): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('moderation', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  )
    .bind(JSON.stringify({ extraWords: words }))
    .run();
}

export function upgrade(browser: Browser, path: string, origin: string | null = ORIGIN): Promise<Response> {
  const headers: Record<string, string> = { Upgrade: "websocket" };
  if (origin) headers.Origin = origin;
  return browser.fetch(path, { headers });
}

export function socketPath(streamId: number | string): string {
  return `${CHAT_SOCKET_PATH}?yayin=${streamId}`;
}

export function accept(response: Response): TestSocket {
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  if (!ws) throw new Error("Yanıtta WebSocket yok.");
  ws.accept();
  return new TestSocket(ws);
}

/** İzleyici bağlantısı: ilk iki çerçeve odanın durumu (hello) ve son mesajlardır (history). */
export async function connect(browser: Browser, streamId: number) {
  const socket = accept(await upgrade(browser, socketPath(streamId)));
  const hello = await socket.next("hello");
  const history = await socket.next("history");
  return { socket, hello, history };
}

export function joinForm(streamId: number, nickname: string): FormData {
  const form = new FormData();
  form.set("yayin", String(streamId));
  form.set("takma_ad", nickname);
  return form;
}

export async function ticketFor(browser: Browser, streamId: number, nickname: string): Promise<string> {
  const response = await browser.post(CHAT_JOIN_PATH, joinForm(streamId, nickname));
  expect(response.status, await response.clone().text()).toBe(200);
  return ((await response.json()) as { ticket: string }).ticket;
}

/** Takma adla katılmış izleyici (bilet, çerezli bağlantı, katılım çerçevesi). */
export async function joined(browser: Browser, streamId: number, nickname: string) {
  const ticket = await ticketFor(browser, streamId, nickname);
  const connection = await connect(browser, streamId);
  expect(connection.hello.device).toBe(true);
  connection.socket.send({ t: "join", ticket });
  expect((await connection.socket.next("joined")).nick).toBe(nickname);
  return { browser, ...connection };
}

let clientCounter = 0;
export function say(socket: TestSocket, text: string): string {
  clientCounter += 1;
  const c = `c${clientCounter}`;
  socket.send({ t: "send", text, c });
  return c;
}

/** Mesaj gönderir ve odanın kabul cevabını (ack) bekler. */
export async function post(socket: TestSocket, text: string): Promise<FrameOf<"ack">> {
  const c = say(socket, text);
  return socket.next("ack", (frame) => frame.c === c);
}

/** Mesaj gönderir ve odanın ret cevabını (error) bekler. */
export async function refused(socket: TestSocket, text: string): Promise<FrameOf<"error">> {
  const c = say(socket, text);
  return socket.next("error", (frame) => frame.c === c);
}

export async function deviceOf(browser: Browser): Promise<string> {
  const cookie = browser.cookies.get(DEVICE_COOKIE);
  if (!cookie) throw new Error("Cihaz çerezi yok.");
  return hmacHex(env.HASH_SECRET, "device", cookie);
}

/** Yönetim ekranının bağlantısı: durum, son mesajlar, kuyruk, engeller ve izleyici sayısı gelir. */
export async function adminSocket(admin: Browser, streamId: number) {
  const socket = accept(await upgrade(admin, `/yonetim/canli-sohbet/${streamId}/baglan`));
  const hello = await socket.next("hello");
  await socket.next("history");
  const queue = await socket.next("queue");
  const blocks = await socket.next("blocks");
  const viewers = await socket.next("viewers");
  return { socket, hello, queue, blocks, viewers };
}

export async function csrfOf(admin: Browser, streamId: number): Promise<string> {
  return hiddenValue(await (await admin.get(`/yonetim/canli-sohbet/${streamId}`)).text(), "_csrf");
}

export function moderate(
  admin: Browser,
  streamId: number,
  action: string,
  fields: Record<string, string>,
  options: { csrf: string; json?: boolean },
): Promise<Response> {
  const form = new FormData();
  form.set("_csrf", options.csrf);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return admin.fetch(`/yonetim/canli-sohbet/${streamId}/${action}`, {
    method: "POST",
    body: form,
    headers: options.json === false ? {} : { Accept: "application/json" },
  });
}

export async function roomRows(streamId: number, sql: string): Promise<Record<string, SqlStorageValue>[]> {
  return runInDurableObject(chatRoom(env, streamId), (_instance: ChatRoom, state) =>
    state.storage.sql.exec(sql).toArray(),
  );
}

/** Odadaki kişisel veri tabloları (oda bütün depolamasını silince hiçbiri kalmaz). */
export async function roomTables(streamId: number): Promise<string[]> {
  const rows = await roomRows(
    streamId,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name != 'sqlite_sequence' ORDER BY name",
  );
  return rows.map((row) => String(row.name));
}
