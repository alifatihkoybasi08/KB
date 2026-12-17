// Bot doğrulamasının (Cloudflare Turnstile) formlarda ziyaretçiye söylenen yazısı: sunucu (src/lib/forms.ts) ve
// tarayıcı betiği (src/client/site.ts) aynı yazıyı kullanır.

/** Doğrulama kutusu hiç yüklenmedi (ör. bir eklenti Cloudflare'in betiğini engelledi). */
export const TURNSTILE_UNLOADED_TEXT =
  "Doğrulama kutusu yüklenemedi. Tarayıcınızdaki bir eklenti (ör. reklam engelleyici) onu engelliyor olabilir; bu site için kapatıp sayfayı yenileyin.";
