// Entegrasyon testleri için küçük bir "tarayıcı": çerezleri saklar, aynı kökenden gönderim başlıklarını ekler ve
// isteği Worker'ın kendisine (exports.default.fetch) iletir. Ağ kullanılmaz.
import { applyD1Migrations, createExecutionContext, reset, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import type { Bindings } from "../../src/bindings.ts";
import worker from "../../src/index.ts";
import { randomToken } from "../../src/lib/crypto.ts";
import { createFormStamp } from "../../src/lib/csrf.ts";
import { base32Decode, currentStep, totpCode } from "../../src/lib/totp.ts";

export const ORIGIN = "http://localhost:8787";

export class Browser {
  readonly cookies = new Map<string, string>();
  /** Verilirse istekler bu değişkenlerle değiştirilmiş ortamda işlenir (ör. { STUDENT_EMAIL: "off" }). */
  envOverride: Partial<Bindings> | undefined;

  /** origin: sitenin açıldığı adres (ör. yerel olmayan bir adresten açılmış gibi denemek için). */
  constructor(
    readonly ip = "203.0.113.10",
    readonly origin = ORIGIN,
  ) {}

  async fetch(path: string, init: RequestInit & { origin?: string | null } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("CF-Connecting-IP", this.ip);
    if (this.cookies.size > 0) {
      headers.set("Cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && init.origin !== null && !headers.has("Origin")) {
      headers.set("Origin", init.origin ?? this.origin);
    }
    const request = new Request(`${this.origin}${path}`, {
      method,
      headers,
      body: init.body ?? null,
      redirect: "manual",
    });
    let response: Response;
    if (this.envOverride) {
      const ctx = createExecutionContext();
      response = await worker.fetch(request, { ...env, ...this.envOverride }, ctx);
      await waitOnExecutionContext(ctx);
    } else {
      response = await exports.default.fetch(request);
    }
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = cookie.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some((attr) => /^\s*max-age=0\s*$/i.test(attr));
      if (expired || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  get(path: string): Promise<Response> {
    return this.fetch(path);
  }

  post(path: string, form: FormData, init: { origin?: string | null } = {}): Promise<Response> {
    return this.fetch(path, { method: "POST", body: form, ...init });
  }
}

/** Herkese açık formların istediği alanlar: imzalı zaman damgası (10 sn önce), tekrar gönderim anahtarı, tuzak alan. */
export async function publicForm(purpose: string, fields: Record<string, string>): Promise<FormData> {
  const form = new FormData();
  form.set("damga", await createFormStamp(env.HASH_SECRET, purpose, Date.now() - 10_000));
  form.set("islem", randomToken(18));
  form.set("web_sitesi", "");
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

/** Content-Length taşımayan gövde (parçalı gönderim): metin 1 KB'lık parçalar hâlinde gelir. */
export function chunkedBody(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + 1024));
      offset += 1024;
    },
  });
}

/** Content-Length taşımayan, verilen uzunlukta sıfır baytlık gövde (64 KB'lık parçalar; bellekte bütünü tutulmaz). */
export function zeroBody(length: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= length) {
        controller.close();
        return;
      }
      const size = Math.min(64 * 1024, length - sent);
      controller.enqueue(new Uint8Array(size));
      sent += size;
    },
  });
}

export function hiddenValue(html: string, name: string): string {
  const match = new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html);
  if (!match?.[1]) throw new Error(`Sayfada ${name} alanı bulunamadı.`);
  return match[1].replace(/&amp;/g, "&");
}

/** Yerel giriş + iki adımlı doğrulama kurulumu; oturumu açılmış bir tarayıcı döner. */
export async function signedInAdmin(email = "hoca@demo.test"): Promise<Browser> {
  const browser = new Browser("198.51.100.20");
  const loginPage = await (await browser.get("/yonetim/giris")).text();
  const login = new FormData();
  login.set("eposta", email);
  login.set("_damga", hiddenValue(loginPage, "_damga"));
  const loggedIn = await browser.post("/yonetim/giris", login);
  if (loggedIn.status !== 303) throw new Error(`Giriş başarısız: ${loggedIn.status}`);
  const enrollPage = await (await browser.get("/yonetim/dogrulama")).text();
  const secret = /class="secret">([A-Z2-7 ]+)</.exec(enrollPage)?.[1];
  if (!secret) throw new Error("Doğrulama kurulum sayfasında gizli anahtar bulunamadı.");
  const enroll = new FormData();
  enroll.set("_csrf", hiddenValue(enrollPage, "_csrf"));
  enroll.set("sonra", "/yonetim");
  enroll.set("kod", await totpCode(base32Decode(secret) ?? new Uint8Array(), currentStep()));
  const enrolled = await browser.post("/yonetim/dogrulama/kurulum", enroll);
  if (enrolled.status !== 200) throw new Error(`Doğrulama kurulumu başarısız: ${enrolled.status}`);
  return browser;
}

export async function insertExam(slug = "ales", name = "ALES"): Promise<number> {
  const row = await env.DB.prepare("INSERT INTO exams (slug, name) VALUES (?, ?) RETURNING id")
    .bind(slug, name)
    .first<{ id: number }>();
  return row?.id ?? 0;
}

/** Bütün bağlamalardaki veriyi siler ve şemayı yeniden kurar (her testten önce). */
export async function freshDatabase(): Promise<void> {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
}
