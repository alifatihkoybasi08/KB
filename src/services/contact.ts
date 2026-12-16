// İletişim formu iş akışı.
import type { Bindings } from "../bindings.ts";
import { type AppConfig, isEmail } from "../config.ts";
import { addDays, nowIso, type SqlGuard } from "../lib/db.ts";
import { enqueueEmailStatement } from "../lib/email.ts";
import { contactMessageEmail } from "../lib/email-templates.ts";
import type { Settings } from "../lib/settings.ts";
import { createContentFilter } from "../shared/content-filter.ts";
import { CONTENT_FILTER_DATA } from "../shared/content-filter-data.ts";
import { CONSENT_VERSION, LIMITS } from "../shared/limits.ts";

export interface ContactInput {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
}

export type ContactResult =
  | { kind: "sent"; notify: boolean }
  | { kind: "invalid"; errors: Record<string, string> }
  | { kind: "limited"; message: string }
  | { kind: "closed" };

const PHONE_RE = /^\+?[0-9][0-9 ()-]{6,28}$/;

const CONTACT_LIMITED: ContactResult = {
  kind: "limited",
  message: "Bugün bu bağlantıdan çok sayıda mesaj gönderildi. Lütfen yarın tekrar deneyin.",
};

/**
 * Mesajın yazılma koşulu: bağlantının son 24 saatteki mesajları sınırın altında (bağlantı özeti yoksa sınır sayılmaz).
 * Mesajı yazan toplu işlemde denetlenir: aynı anda gelen mesajlar sınırı birlikte aşamaz.
 */
function underContactLimit(ipHash: string | null, perIpPerDay: number, nowMs: number): SqlGuard {
  return {
    sql: "(? IS NULL OR (SELECT COUNT(*) FROM contact_messages WHERE ip_hash = ? AND created_at > ?) < ?)",
    params: [ipHash, ipHash, addDays(nowMs, -1), perIpPerDay],
  };
}

export function validateContact(input: ContactInput, settings: Settings): Record<string, string> {
  const errors: Record<string, string> = {};
  const filter = createContentFilter(CONTENT_FILTER_DATA, settings.moderation.extraWords);
  const { nameMin, nameMax, phoneMax, messageMin, messageMax } = LIMITS.contact;
  if (input.name.length < nameMin || input.name.length > nameMax)
    errors.ad = `Ad soyad ${nameMin}-${nameMax} karakter olmalı.`;
  else if (/[<>@/\\]|https?:/i.test(input.name) || input.name.includes("\n"))
    errors.ad = "Ad soyad özel karakter içeremez.";
  if (!input.email) errors.eposta = "Size dönebilmem için e-posta adresinizi yazın.";
  else if (input.email.length > LIMITS.emailMax || !isEmail(input.email.toLowerCase()))
    errors.eposta = "Geçerli bir e-posta adresi yazın.";
  if (input.phone && (input.phone.length > phoneMax || !PHONE_RE.test(input.phone))) {
    errors.telefon = "Telefon numarası yalnız rakam, boşluk, +, ( ) ve - içerebilir.";
  }
  if (input.message.length < messageMin) errors.mesaj = `Mesajınız en az ${messageMin} karakter olmalı.`;
  else if (input.message.length > messageMax) errors.mesaj = `Mesajınız en çok ${messageMax} karakter olabilir.`;
  else if (filter.contains(input.message) || filter.contains(input.name)) {
    errors.mesaj = "Mesajınızda uygunsuz bir ifade var. Lütfen düzeltip tekrar gönderin.";
  }
  if (!input.consent) errors.onay = "Devam etmek için aydınlatma metnini okuduğunuzu onaylamalısınız.";
  return errors;
}

export async function submitContact(
  input: ContactInput,
  ctx: {
    env: Bindings;
    config: AppConfig;
    settings: Settings;
    idempotencyKey: string;
    ipHash: string | null;
    nowMs?: number;
  },
): Promise<ContactResult> {
  const { env, config, settings } = ctx;
  const db = env.DB;
  if (!settings.contactForm.open) return { kind: "closed" };
  const errors = validateContact(input, settings);
  if (Object.keys(errors).length > 0) return { kind: "invalid", errors };

  // Aynı form ikinci kez geldiyse (çift tıklama) mesaj zaten kayıtlıdır: sınır dolmuş olsa da "gönderildi" görünür.
  const previous = await db
    .prepare("SELECT 1 AS found FROM contact_messages WHERE idempotency_key = ?")
    .bind(ctx.idempotencyKey)
    .first();
  if (previous) return { kind: "sent", notify: false };

  const nowMs = ctx.nowMs ?? Date.now();
  if (ctx.ipHash) {
    const recent = await db
      .prepare("SELECT COUNT(*) AS total FROM contact_messages WHERE ip_hash = ? AND created_at > ?")
      .bind(ctx.ipHash, addDays(nowMs, -1))
      .first<{ total: number }>();
    if ((recent?.total ?? 0) >= settings.contactForm.perIpPerDay) return CONTACT_LIMITED;
  }

  // Mesaj yalnız sınır bu toplu işlemde hâlâ izin veriyorsa yazılır; e-posta mesajın bu işlemde yazılmasına bağlıdır.
  // Aynı anahtarlı mesaj zaten varsa koşul ne olursa olsun yazma denenir ve tekrar gönderim kısıtı bütün işlemi geri
  // alır; böylece "written" yalnız bu işlemin yazdığı mesajı gösterir.
  const createdAt = nowIso(nowMs);
  const email = input.email.toLowerCase();
  const limit = underContactLimit(ctx.ipHash, settings.contactForm.perIpPerDay, nowMs);
  const written: SqlGuard = {
    sql: "EXISTS (SELECT 1 FROM contact_messages WHERE idempotency_key = ?)",
    params: [ctx.idempotencyKey],
  };
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO contact_messages (name, email, phone, message, ip_hash, consent_version, idempotency_key, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${limit.sql} OR ${written.sql}`,
      )
      .bind(
        input.name,
        email,
        input.phone,
        input.message,
        ctx.ipHash,
        CONSENT_VERSION,
        ctx.idempotencyKey,
        createdAt,
        createdAt,
        ...limit.params,
        ...written.params,
      ),
  ];
  const notify = settings.contactForm.notifyTeacher && Boolean(config.email.notifyTo);
  if (notify) {
    const mail = contactMessageEmail({
      adminUrl: `${config.origin}/yonetim/mesajlar`,
      name: input.name,
      email,
      phone: input.phone,
      message: input.message,
    });
    statements.push(
      await enqueueEmailStatement(
        db,
        config,
        {
          kind: "contact_message",
          to: config.email.notifyTo,
          replyTo: email,
          ...mail,
        },
        written,
      ),
    );
  }
  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    // Aynı form ikinci kez gönderildi: mesaj zaten kayıtlı.
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message))
      return { kind: "sent", notify: false };
    throw error;
  }
  // Mesaj yazılmadı: bu arada aynı bağlantıdan gelen mesajlar sınırı doldurdu.
  if ((results[0]?.meta.changes ?? 0) === 0) return CONTACT_LIMITED;
  return { kind: "sent", notify };
}
