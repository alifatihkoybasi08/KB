# Kurulum kaydı

Canlı ortamın kurulum kaydı: hangi ayarın ve değerin nerede durduğu, nereden geldiği ve nasıl değiştirileceği.
Kurulumda yapılan her işten sonra güncellenir; teslim belgesi bu dosyadan hazırlanır. Adımların nasıl yapıldığı
[YAYINA-ALMA.md](YAYINA-ALMA.md) dosyasındadır.

Depo herkese açık olduğu için gizli değerlerin kendisi ve e-posta adresleri burada yazmaz. Adresler görevleriyle
anılır: **iletişim adresi** (alan adının Google Workspace'teki adresi) ve **hocanın Gmail adresi**.

## Hesaplar ve erişim

| Ne                                        | Kayıt                                                                                                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare hesabı                         | Hocanın Gmail adresiyle açıldı (8 Aralık 2026). Hesap kimliği `af3154280dbda95531cd8c4e510ca4f0`. Hesabın tek üyesi bu giriş (Super Administrator).                   |
| Cloudflare girişinde iki adımlı doğrulama | Şimdilik depo sahibinin doğrulama uygulamasında. Kapanışta hocaya taşınır (aşağıda).                                                                                  |
| Kurulum token'ı                           | `kadirbasar-kurulum`, 7 Ocak 2027'de sona erer. Claude'un bulut ortamında ağ gizli değeri olarak durur; yeni token oluşturma yetkisi yoktur. Kurulum bitince silinir. |
| GitHub deposu                             | `alifatihkoybasi08/KB`, şimdilik herkese açık. Cloudflare'in GitHub uygulaması (Cloudflare Workers and Pages) depoya erişir.                                          |

## Yayın: Workers Builds

9 Aralık 2026'da bağlandı. `main` dalına her gönderim `kadirbasar-production` Worker'ına yayınlanır.

| Ayar               | Değer                                                                             |
| ------------------ | --------------------------------------------------------------------------------- |
| Worker             | `kadirbasar-production`                                                           |
| Yayın öncesi adres | `https://kadirbasar-production.kadirbasar.workers.dev` (tamamı Access korumalı)   |
| Git deposu ve dal  | `alifatihkoybasi08/KB`, `main`                                                    |
| Build command      | boş                                                                               |
| Deploy command     | `npx wrangler deploy --env production`                                            |
| Root directory     | `/`                                                                               |
| Build variable     | `NODE_VERSION` = `24`                                                             |
| Diğer dallar       | derlenmez (yalnız `main` için tetikleyici var)                                    |
| Derleme token'ı    | Cloudflare'in bağlantıda oluşturduğu "Workers Builds - 2026-12-09 13:29"          |
| Tetikleyici        | `1d2a20f4-c910-46ca-84d9-245977629876` (derleme API ile başlatılırken kullanılır) |

- Worker, 8 Aralık'ta yarım kalan bir yüklemeden boş kalmıştı. Hiç sürümü olmayan Worker'da panel bağlantıya izin
  vermez. API ile internete kapalı geçici bir yer tutucu yüklendi (sürüm 1), sonra bağlantı kuruldu.
- Bağlantı kurulunca derleme kendiliğinden başlamadı. İlk derleme API ile başlatıldı: commit `7d80f72`, 40 saniye,
  başarılı. Access koruması ve Google girişi tarayıcıda denendi.

## Gizli değerler

**Workers & Pages → kadirbasar-production → Settings → Variables and secrets**, dördü de **Secret** türünde. 9 Aralık
2026'da Claude, Cloudflare API'siyle girdi. Değerler ekrana, sohbete ya da dosyaya yazılmadı.

| Ad                     | Değerin kaynağı                                                                                                    | Değiştirmek gerekirse                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HASH_SECRET`          | Claude'un ürettiği 64 karakterlik kriptografik rastgele değer. **Kopyası yok** (depo sahibinin kararı).            | Değiştirilmez. Kaybolur ya da değişirse yöneticilerin iki adımlı doğrulaması sıfırlanır, öğrencilerin takip bağlantıları açılmaz, kuyruktaki e-postalar gönderilemez. |
| `ADMIN_EMAILS`         | Access "Yönetim paneli" uygulamasının "Yöneticiler" kuralındaki iki adres: iletişim adresi ve hocanın Gmail adresi | Access kuralıyla birlikte değiştirilir; iki listede birden olmayan adres panele giremez.                                                                              |
| `NOTIFY_EMAIL`         | Email Routing'de doğrulanmış adres: iletişim adresi                                                                | Yeni adres önce **Email Routing → Destination addresses**'ta doğrulanır.                                                                                              |
| `TURNSTILE_SECRET_KEY` | Turnstile'daki `kadirbasar.com` kaydının secret key'i                                                              | Turnstile'da yenilenirse burada da güncellenir.                                                                                                                       |
| `YOUTUBE_API_KEY`      | Girilmedi (isteğe bağlı)                                                                                           | [YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7.2                                                                                                                            |

## Diğer kayıtlar (gizli değil)

- **D1:** `kadirbasar` (`d1b4ebf9-c6a8-4a3b-b015-812781c5f735`). Göçler 0001–0003 uygulandı (8 Aralık 2026).
- **R2:** `kadirbasar-uploads`, `kadirbasar-media`. Herkese kapalı; r2.dev adresi ve özel alan adı yok.
- **Access:** ekip adresi `kadirbasar.cloudflareaccess.com`. "Yönetim paneli" uygulaması (AUD `wrangler.jsonc`'de),
  giriş yalnız Google ile, oturum 24 saat. Google OAuth uygulaması "Testing" modunda; test kullanıcıları
  `ADMIN_EMAILS`'teki iki adres.
- **Turnstile:** site key `0x4AAAAAAGmiFrAvNu-AkB3G`, yalnız `kadirbasar.com` için. workers.dev adresinde formlar bu
  yüzden çalışmaz.
- **Alan adı `kadirbasar.com`:** Squarespace'te kayıtlı. Cloudflare'de "pending"; Cloudflare'in ad sunucuları
  `andy.ns.cloudflare.com` ve `liberty.ns.cloudflare.com`. Cloudflare'deki 9 kayıt Squarespace'in yayınladıklarıyla
  aynı (9 Aralık 2026'da karşılaştırıldı). DNSSEC iki tarafta da kapalı: `.com`'da DS kaydı yok, Squarespace imza
  vermiyor.
- **Email Routing:** ana alan adında kapalı ve kapalı kalacak (posta Google Workspace'te). Bildirim adresi
  doğrulanmış.

## Kapanışta yapılacaklar

- Cloudflare girişinin iki adımlı doğrulaması hocanın telefonuna taşınır, yeni kurtarma kodları hocaya verilir. Depo
  sahibi kendi girişiyle hesaba üye olarak davet edilir (**Manage Account → Members**).
- Kurulum token'ı silinir.
- Depo gizliye alınır; Workers Builds'in depoya erişmeye devam ettiği denetlenir.
- Alan adı etkin olunca DNSSEC açılır ve DS kaydı Squarespace'e girilir.
- Site alan adında açılınca Access uygulamasından workers.dev hedefi çıkarılır.
- Önizleme kopyası (alifatihkoybasi.com) depo sahibinin onayıyla kaldırılır.
- KVKK metni bir hukukçuya okutulur.
