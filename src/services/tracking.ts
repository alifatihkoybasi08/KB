// Soru takip bağlantısının anahtarı. Yalnız Web Crypto kullanır; Workers'a özgü bir modüle bağlı değildir,
// bu yüzden yerel örnek veri betiği (scripts/seed.mjs) de aynı işlevleri kullanır.
//
// Anahtar, formdaki tekrar gönderim anahtarından (idempotency key) HASH_SECRET ile türetilir. Veritabanında
// anahtarın kendisi değil, yalnız SHA-256 özeti (questions.tracking_hash) durur.
import type { AppConfig } from "../config.ts";
import { hmacBase64Url } from "../lib/crypto.ts";

export function trackingToken(config: Pick<AppConfig, "hashSecret">, idempotencyKey: string): Promise<string> {
  return hmacBase64Url(config.hashSecret, "tracking", idempotencyKey);
}

/** Bildirim adresinin şifrelenmesinde kullanılan ek doğrulama verisi (satırın kendisine bağlanır). */
export function notifyAad(trackingHash: string): string {
  return `notify:${trackingHash}`;
}
