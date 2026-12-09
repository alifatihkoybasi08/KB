// Canlı sohbet yük testi. Otomatik testlere (CI) dahil değildir; elle çalıştırılır:
//
//   node scripts/sohbet-yuk-testi.mjs                      1000 izleyici, 20 yazan (varsayılan)
//   node scripts/sohbet-yuk-testi.mjs --izleyici 2000 --json sonuc.json
//   node scripts/sohbet-yuk-testi.mjs --sunucu http://127.0.0.1:8799   açık bir sunucuyu kullanır
//
// Kendi yerel sunucusunu kendi veri klasörüyle açar (.wrangler/yuk-testi, 8799 portu): geliştirme verisine
// (.wrangler/state) ve tarayıcı testlerinin verisine (.wrangler/e2e) dokunmaz. Bu klasörde örnek verideki yayının
// sohbeti "Herkese Açık" moda alınır ve yavaş mod kapatılır.
//
// Senaryo:
//   1. İzleyiciler bağlanır. Her 50 bağlantı ayrı bir IP'den gelir (IP başına bağlantı sınırı 100'dür).
//   2. Yazanlar takma adla katılır; her biri ayrı bir cihaz ve IP'dir.
//   3. Boşta ölçüm: mesaj yokken sunucunun harcadığı işlemci süresi (sonraki ölçümlerden düşülür).
//   4. Sürekli akış: yazanlar sırayla mesaj gönderir (varsayılan saniyede 20 mesaj).
//   5. Patlama: bütün yazanlar aynı anda birer mesaj gönderir.
//
// Ölçülenler:
//   * Gecikme: her mesajın gönderiminden her izleyiciye ulaşmasına kadar geçen süre. Yükü üreten bu betik de aynı
//     makinede çalıştığı için gerçekte olduğundan biraz uzun çıkar.
//   * Çağrı başına süre: sohbet odasının bir çağrıda harcadığı süre. Çağrılar: bir bağlantının kabulü, bir mesajın
//     alınıp ilk izleyicilere gönderilmesi ve kalan izleyicilere gönderim parçaları (oda bir çağrıda en çok
//     LIMITS.chat.fanoutPerCall bağlantıya gönderir, kalanı kendine yaptığı sonraki çağrılarla gider). Oda bunu
//     CHAT_TIMING=1 iken günlüğe yazar; betik kendi açtığı sunucuda bu değişkeni açar. Bu süre odanın kendi işini
//     (kodu, SQLite yazımı, gönderim çağrıları) kapsar; Cloudflare'in çağrı başına işlemci sınırıyla
//     karşılaştırılacak değer budur.
//   * Süreç işlemci süresi: sohbet odasını çalıştıran workerd sürecinin bütün iş parçacıklarının harcadığı süre
//     (/proc; yalnız Linux'ta). Ağ yazımı gibi çalışma ortamının kendi işlerini de içerir; üst sınır olarak okunur.
//     Yerelde bağlantılar wrangler'ın önündeki ara süreçten (proxy) geçer; onun süresi ayrıca yazılır, canlıda bu
//     ara adım yoktur.
//
// Yeni bir senaryo (ör. canlı soruya 1000 kişinin aynı anda cevap vermesi) aşağıdaki "Senaryolar" bölümüne
// aynı biçimde eklenir: gönderim zamanı kaydedilir, izleyicideki varış zamanı onMessage içinde ölçülür.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, readdirSync, readFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CHAT_JOIN_PATH, CHAT_SOCKET_PATH } from "../src/shared/chat.ts";
import { LIMITS } from "../src/shared/limits.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const { values: args } = parseArgs({
  options: {
    izleyici: { type: "string", default: "1000" },
    yazan: { type: "string", default: "20" },
    mesaj: { type: "string", default: "5" },
    aralik: { type: "string", default: "50" },
    port: { type: "string", default: "8799" },
    sunucu: { type: "string" },
    json: { type: "string" },
  },
});

const LISTENERS = positive(args.izleyici, "--izleyici");
const SENDERS = positive(args.yazan, "--yazan");
const PER_SENDER = positive(args.mesaj, "--mesaj");
const INTERVAL_MS = positive(args.aralik, "--aralik");
// Patlamada her yazan bir mesaj daha gönderir: cihaz başına dakikalık sınır aşılmamalı.
if (PER_SENDER + 1 > LIMITS.chat.perDevicePerMinute) {
  fail(
    `--mesaj en çok ${LIMITS.chat.perDevicePerMinute - 1} olabilir (cihaz başına dakikada ${LIMITS.chat.perDevicePerMinute} mesaj).`,
  );
}
const PER_IP = 50;
const PERSIST = ".wrangler/yuk-testi";
const SERVER_LOG = `${PERSIST}/sunucu.log`;
const WRANGLER = "node_modules/wrangler/bin/wrangler.js";
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const base = (args.sunucu ?? `http://127.0.0.1:${args.port}`).replace(/\/$/, "");
const basePort = new URL(base).port || "80";

function positive(raw, name) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) fail(`${name} pozitif bir tam sayı olmalı.`);
  return value;
}

function fail(message) {
  console.error(`✖ ${message}`);
  stopServer();
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------------
// Sunucu

let server = null;

function prepare(command, label) {
  const result = spawnSync(process.execPath, command, { env, encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    fail(`${label} yapılamadı.`);
  }
}

async function startServer() {
  console.log(`Yerel sunucu hazırlanıyor (${PERSIST})…`);
  await rm(PERSIST, { recursive: true, force: true });
  prepare(["scripts/setup-local.mjs"], "Yerel ayar dosyası");
  prepare([WRANGLER, "d1", "migrations", "apply", "DB", "--local", "--persist-to", PERSIST], "Veritabanı göçü");
  prepare(["scripts/seed.mjs", "--persist-to", PERSIST, "--offline"], "Örnek veri");
  prepare(
    [
      WRANGLER,
      ...["d1", "execute", "DB", "--local", "--persist-to", PERSIST],
      ...["--command", "UPDATE live_streams SET chat_mode = 'open', slow_mode_seconds = 0"],
    ],
    "Sohbet modunun ayarlanması",
  );
  const log = openSync(SERVER_LOG, "w");
  server = spawn(
    process.execPath,
    [
      ...[WRANGLER, "dev", "--port", args.port, "--ip", "127.0.0.1", "--persist-to", PERSIST],
      ...["--var", `SITE_URL:${base}`, "--var", "CHAT_TIMING:1", "--show-interactive-dev-session=false"],
    ],
    { env, stdio: ["ignore", log, log], detached: true },
  );
  closeSync(log);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${base}/`)).ok) return;
    } catch {
      // Henüz açılmadı.
    }
    await sleep(1000);
  }
  stopServer();
  fail(`Sunucu açılamadı; ayrıntı: ${SERVER_LOG}`);
}

function stopServer() {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    // Zaten kapanmış.
  }
  server = null;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopServer();
    process.exit(130);
  });
}

// ---------------------------------------------------------------------------------------------------
// İşlemci süresi (/proc)

function readProcesses() {
  const list = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      const comm = stat.slice(stat.indexOf("(") + 1, close);
      const ppid = Number(stat.slice(close + 2).split(" ")[1]);
      const cmdline = readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ");
      list.push({ pid: Number(name), ppid, comm, cmdline });
    } catch {
      // Süreç bu arada kapandı.
    }
  }
  return list;
}

/**
 * wrangler dev iki workerd süreci açar: biri dışarıya açık porttaki ara süreç (proxy), öteki Worker'ı ve sohbet
 * odasını çalıştıran asıl süreç (aynı üst süreçten).
 */
function findWorkerd() {
  const all = readProcesses();
  const proxy = all.find((p) => p.comm === "workerd" && p.cmdline.includes(`entry=127.0.0.1:${basePort}`));
  if (!proxy) return null;
  const workers = all.filter((p) => p.comm === "workerd" && p.ppid === proxy.ppid && p.pid !== proxy.pid);
  return workers.length > 0 ? { proxy: [proxy.pid], worker: workers.map((p) => p.pid) } : null;
}

/** Süreçlerin bütün iş parçacıklarının işlemcide geçirdiği süre (ns). */
function cpuNs(pids) {
  let total = 0;
  for (const pid of pids) {
    try {
      for (const task of readdirSync(`/proc/${pid}/task`)) {
        total += Number(readFileSync(`/proc/${pid}/task/${task}/schedstat`, "utf8").split(" ")[0]);
      }
    } catch {
      // Süreç bu arada kapandı.
    }
  }
  return total;
}

function rssMb(pids) {
  let kb = 0;
  for (const pid of pids) {
    try {
      const match = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
      kb += Number(match?.[1] ?? 0);
    } catch {
      // Süreç bu arada kapandı.
    }
  }
  return Math.round(kb / 1024);
}

let processes = null;

function cpuSnapshot() {
  return processes
    ? { at: performance.now(), worker: cpuNs(processes.worker), proxy: cpuNs(processes.proxy) }
    : { at: performance.now(), worker: 0, proxy: 0 };
}

// ---------------------------------------------------------------------------------------------------
// Çağrı başına süre (sohbet odasının günlüğünden)

let logOffset = 0;

/** Sunucu günlüğünde son okumadan bu yana yazılan çağrı süreleri, türüne göre (bağlantı, mesaj, gönderim parçası). */
async function readTimings() {
  const timings = { connect: [], message: [], drain: [] };
  if (args.sunucu) return timings;
  await sleep(300);
  const text = readFileSync(SERVER_LOG, "utf8");
  const fresh = text.slice(logOffset);
  logOffset = text.length;
  for (const match of fresh.matchAll(/\{"msg":"chat_timing","op":"(\w+)","ms":([\d.]+)\}/g)) {
    timings[match[1]]?.push(Number(match[2]));
  }
  return timings;
}

// ---------------------------------------------------------------------------------------------------
// Bağlantılar

/** Gönderim zamanı (ms) ve ulaşan izleyici sayısı, mesajın sırasına göre. */
const sent = new Map();
const latencies = [];
const stats = { errors: new Map(), closed: 0 };
/** Betiğin kendi kapattığı bağlantılar (beklenmedik kapanma sayılmaz). */
const closing = new WeakSet();

function closeSocket(ws) {
  closing.add(ws);
  ws.close(1000);
}

function countError(code) {
  stats.errors.set(code, (stats.errors.get(code) ?? 0) + 1);
}

function socketUrl(streamId) {
  const url = new URL(CHAT_SOCKET_PATH, base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("yayin", String(streamId));
  return url.toString();
}

/** Bağlantıyı açar; odanın ilk çerçevesi (hello) gelince döner. */
function openSocket(streamId, ip, cookie, onFrame) {
  return new Promise((resolve, reject) => {
    const headers = { Origin: base, "CF-Connecting-IP": ip };
    if (cookie) headers.Cookie = cookie;
    const ws = new WebSocket(socketUrl(streamId), { headers });
    const timer = setTimeout(() => reject(new Error("Bağlantı 30 saniyede açılmadı.")), 30_000);
    let greeted = false;
    ws.addEventListener("message", (event) => {
      const data = typeof event.data === "string" ? event.data : "";
      if (!greeted && data.startsWith('{"t":"hello"')) {
        greeted = true;
        clearTimeout(timer);
        resolve({ ws, hello: JSON.parse(data) });
        return;
      }
      onFrame(data);
    });
    ws.addEventListener("close", (event) => {
      clearTimeout(timer);
      if (!greeted) reject(new Error(`Bağlantı açılamadı (kod ${event.code}).`));
      else if (!closing.has(ws)) stats.closed += 1;
    });
  });
}

/** İzleyici: gelen mesajın kaçıncı mesaj olduğunu metinden okur ve gecikmeyi kaydeder. */
function onListenerFrame(data) {
  if (!data.startsWith('{"t":"msg"')) return;
  const now = performance.now();
  const frame = JSON.parse(data);
  const match = /^Yük testi (\d+)$/.exec(frame.m?.b ?? "");
  const entry = match ? sent.get(Number(match[1])) : undefined;
  if (!entry) return;
  entry.received += 1;
  entry.last = now;
  latencies.push(now - entry.at);
}

async function openListeners(streamId) {
  const sockets = [];
  const batch = 100;
  for (let start = 0; start < LISTENERS; start += batch) {
    const count = Math.min(batch, LISTENERS - start);
    const opened = await Promise.all(
      Array.from({ length: count }, (_, offset) => {
        const index = start + offset;
        const ip = `10.100.${Math.floor(index / PER_IP / 250)}.${(Math.floor(index / PER_IP) % 250) + 1}`;
        return openSocket(streamId, ip, null, onListenerFrame);
      }),
    );
    sockets.push(...opened.map((item) => item.ws));
  }
  return sockets;
}

// Takma ad bir sohbette 24 saat başka cihaza verilmez: açık bir sunucuda betik yeniden çalışınca adlar çakışmasın.
const RUN = Date.now().toString(36).slice(-5);

async function joinSender(streamId, index) {
  const ip = `10.200.${Math.floor(index / 250)}.${(index % 250) + 1}`;
  const form = new FormData();
  form.set("yayin", String(streamId));
  form.set("takma_ad", `Yazan ${index + 1} ${RUN}`);
  const response = await fetch(new URL(CHAT_JOIN_PATH, base), {
    method: "POST",
    body: form,
    headers: { Origin: base, "CF-Connecting-IP": ip, Accept: "application/json" },
  });
  if (!response.ok) fail(`Katılım reddedildi (${response.status}): ${await response.text()}`);
  const { ticket } = await response.json();
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  let joined = () => undefined;
  const joinedOnce = new Promise((resolve) => {
    joined = resolve;
  });
  let joining = true;
  const frames = [];
  const { ws, hello } = await openSocket(streamId, ip, cookie, (data) => {
    if (joining) frames.push(data.slice(0, 120));
    if (data.startsWith('{"t":"joined"')) {
      joining = false;
      joined();
    } else if (data.startsWith('{"t":"error"')) {
      const { code } = JSON.parse(data);
      if (joining) fail(`Yazan katılamadı (oda: "${code}").`);
      countError(code);
    }
  });
  if (!hello.device) fail("Yazanın cihaz çerezi odaya ulaşmadı.");
  ws.send(JSON.stringify({ t: "join", ticket }));
  const timer = setTimeout(
    () => fail(`Yazan ${index + 1} 10 saniyede katılamadı. Gelenler: ${frames.join(" | ")}`),
    10_000,
  );
  await joinedOnce;
  clearTimeout(timer);
  return ws;
}

let sequence = 0;

function sendMessage(ws) {
  sequence += 1;
  const seq = sequence;
  sent.set(seq, { at: performance.now(), received: 0, last: 0 });
  ws.send(JSON.stringify({ t: "send", text: `Yük testi ${seq}`, c: `y${seq}` }));
  return seq;
}

/** Gönderilen mesajlar bütün izleyicilere ulaşana kadar (en çok timeoutMs) bekler. */
async function waitDelivered(seqs, timeoutMs = 30_000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (seqs.every((seq) => (sent.get(seq)?.received ?? 0) >= LISTENERS)) return true;
    await sleep(20);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------
// Ölçümler

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function summary(values) {
  const sorted = Float64Array.from(values).sort();
  return {
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? 0),
  };
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Bir aşamanın işlemci süresi (ms), boştaki süre düşülerek; count'a bölünür. */
function cpuPer(before, after, idle, count) {
  const seconds = (after.at - before.at) / 1000;
  const worker = Math.max(0, after.worker - before.worker - idle.worker * seconds) / 1e6;
  const proxy = Math.max(0, after.proxy - before.proxy - idle.proxy * seconds) / 1e6;
  return { worker: round(worker / count, 2), proxy: round(proxy / count, 2) };
}

async function phase(name, seqsOf, idle) {
  latencies.length = 0;
  await readTimings();
  const before = cpuSnapshot();
  const seqs = await seqsOf();
  const delivered = await waitDelivered(seqs);
  const after = cpuSnapshot();
  const timings = await readTimings();
  const calls = [...timings.message, ...timings.drain];
  const fanout = seqs.map((seq) => (sent.get(seq)?.last ?? 0) - (sent.get(seq)?.at ?? 0));
  const expected = seqs.length * LISTENERS;
  return {
    name,
    messages: seqs.length,
    deliveries: latencies.length,
    lost: expected - latencies.length,
    complete: delivered,
    latencyMs: summary(latencies),
    fanoutMs: summary(fanout),
    callMs: calls.length > 0 ? summary(calls) : null,
    calls: { message: timings.message.length, drain: timings.drain.length },
    processCpuMsPerMessage: cpuPer(before, after, idle, seqs.length),
  };
}

function line(label, values) {
  return `  ${label.padEnd(40)} p50 ${values.p50} ms · p95 ${values.p95} ms · p99 ${values.p99} ms · en çok ${values.max} ms`;
}

function printPhase(result) {
  console.log(`\n${result.name}: ${result.messages} mesaj, ${result.deliveries} teslim, kayıp ${result.lost}`);
  console.log(line("gecikme (gönderim → izleyici):", result.latencyMs));
  console.log(line("bir mesajın bütün izleyicilere varışı:", result.fanoutMs));
  if (result.callMs) {
    console.log(line("sohbet odasında çağrı başına süre:", result.callMs));
    console.log(
      `  çağrılar:                                ${result.calls.message} mesaj · ${result.calls.drain} gönderim parçası`,
    );
  }
  if (processes) {
    const cpu = result.processCpuMsPerMessage;
    console.log(
      `  süreç işlemci süresi, mesaj başına:      oda süreci ${cpu.worker} ms · yerel ara süreç ${cpu.proxy} ms`,
    );
  }
}

// ---------------------------------------------------------------------------------------------------
// Senaryolar

async function main() {
  if (!args.sunucu) await startServer();
  processes = findWorkerd();
  if (!processes)
    console.warn("! workerd süreçleri bulunamadı: işlemci süresi ölçülmeyecek (yalnız Linux'ta ölçülür).");

  const page = await (await fetch(`${base}/canli-yayin`)).text();
  const streamId = Number(/data-chat-stream="(\d+)"/.exec(page)?.[1] ?? 0);
  if (!streamId) fail("Yayın sayfasında sohbet bulunamadı.");
  console.log(
    `Yayın ${streamId}: ${LISTENERS} izleyici, ${SENDERS} yazan, ${SENDERS * PER_SENDER} + ${SENDERS} mesaj.`,
  );

  // 1. İzleyiciler
  await readTimings();
  const beforeConnect = cpuSnapshot();
  const listeners = await openListeners(streamId);
  const afterConnect = cpuSnapshot();
  const connectCalls = (await readTimings()).connect;
  const connectSeconds = (afterConnect.at - beforeConnect.at) / 1000;
  console.log(`\nBağlanma: ${listeners.length} bağlantı ${round(connectSeconds)} sn'de açıldı.`);
  if (connectCalls.length > 0) console.log(line("sohbet odasında bağlantı başına süre:", summary(connectCalls)));

  // 2. Yazanlar
  const writers = [];
  for (let index = 0; index < SENDERS; index++) writers.push(await joinSender(streamId, index));
  const check = await openSocket(streamId, "10.250.0.1", null, () => undefined);
  if (check.hello.mode !== "open" || check.hello.slow !== 0) {
    fail(
      `Sohbet "Herkese Açık" modda ve yavaş mod kapalı olmalı (şu an: ${check.hello.mode}, ${check.hello.slow} sn).`,
    );
  }
  closeSocket(check.ws);

  // 3. Boşta ölçüm
  await sleep(1500);
  const idleStart = cpuSnapshot();
  await sleep(3000);
  const idleEnd = cpuSnapshot();
  const idleSeconds = (idleEnd.at - idleStart.at) / 1000;
  const idle = {
    worker: (idleEnd.worker - idleStart.worker) / idleSeconds,
    proxy: (idleEnd.proxy - idleStart.proxy) / idleSeconds,
  };
  const connectCpu = cpuPer(beforeConnect, afterConnect, idle, listeners.length);
  if (processes) {
    console.log(
      `  süreç işlemci süresi, bağlantı başına:   Worker ve oda ${connectCpu.worker} ms · yerel ara süreç ${connectCpu.proxy} ms`,
    );
    console.log(
      `  boşta: saniyede ${round(idle.worker / 1e6, 2)} ms işlemci; oda sürecinin belleği ${rssMb(processes.worker)} MB`,
    );
  }

  // 4. Sürekli akış
  const steady = await phase(
    `Sürekli akış (her ${INTERVAL_MS} ms'de bir mesaj)`,
    async () => {
      const seqs = [];
      const start = performance.now();
      for (let k = 0; k < SENDERS * PER_SENDER; k++) {
        const wait = start + k * INTERVAL_MS - performance.now();
        if (wait > 0) await sleep(wait);
        seqs.push(sendMessage(writers[k % SENDERS]));
      }
      return seqs;
    },
    idle,
  );
  printPhase(steady);

  // 5. Patlama
  await sleep(1000);
  const burst = await phase(
    `Patlama (${SENDERS} yazan aynı anda)`,
    async () => writers.map((ws) => sendMessage(ws)),
    idle,
  );
  printPhase(burst);

  const errors = Object.fromEntries(stats.errors);
  if (stats.errors.size > 0) console.log(`\nOdanın reddettiği mesajlar: ${JSON.stringify(errors)}`);
  if (stats.closed > 0) console.log(`Beklenmedik biçimde kapanan bağlantı: ${stats.closed}`);

  const result = {
    date: new Date().toISOString(),
    listeners: LISTENERS,
    senders: SENDERS,
    cpus: (await import("node:os")).availableParallelism(),
    connect: {
      seconds: round(connectSeconds),
      callMs: connectCalls.length > 0 ? summary(connectCalls) : null,
      processCpuMsPerConnection: connectCpu,
    },
    idleCpuMsPerSecond: round(idle.worker / 1e6, 2),
    workerRssMb: processes ? rssMb(processes.worker) : null,
    steady,
    burst,
    errors,
    unexpectedCloses: stats.closed,
  };
  if (args.json) await writeFile(args.json, `${JSON.stringify(result, null, 2)}\n`);

  const ok = steady.lost === 0 && burst.lost === 0 && stats.errors.size === 0 && stats.closed === 0;
  for (const ws of [...listeners, ...writers]) closeSocket(ws);
  await sleep(300);
  stopServer();
  console.log(ok ? "\n✔ Bütün mesajlar bütün izleyicilere ulaştı." : "\n✖ Kayıp ya da hata var (yukarıya bakın).");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  stopServer();
  process.exit(1);
});
