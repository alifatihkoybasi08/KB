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
- `main` dalına ilk gönderim (`823caac`, 9 Aralık) derlemeyi kendiliğinden başlattı ve bir dakikada yayına çıktı.

## Gizli değerler

**Workers & Pages → kadirbasar-production → Settings → Variables and secrets**, dördü de **Secret** türünde. 9 Aralık
2026'da Claude, Cloudflare API'siyle girdi. Değerler ekrana, sohbete ya da dosyaya yazılmadı. Girişten sonra Worker
kayıtlarında (Observability) ayar hatası kalmadı ve site bakım sayfasından çıktı.

| Ad                     | Değerin kaynağı                                                                                                    | Değiştirmek gerekirse                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HASH_SECRET`          | Claude'un ürettiği 64 karakterlik kriptografik rastgele değer. **Kopyası yok** (depo sahibinin kararı).            | Değiştirilmez. Kaybolur ya da değişirse yöneticilerin iki adımlı doğrulaması sıfırlanır, öğrencilerin takip bağlantıları açılmaz, kuyruktaki e-postalar gönderilemez. |
| `ADMIN_EMAILS`         | Access "Yönetim paneli" uygulamasının "Yöneticiler" kuralındaki iki adres: iletişim adresi ve hocanın Gmail adresi | Access kuralıyla birlikte değiştirilir; iki listede birden olmayan adres panele giremez.                                                                              |
| `NOTIFY_EMAIL`         | Email Routing'de doğrulanmış adres: iletişim adresi                                                                | Yeni adres önce **Email Routing → Destination addresses**'ta doğrulanır.                                                                                              |
| `TURNSTILE_SECRET_KEY` | Turnstile'daki `kadirbasar.com` kaydının secret key'i                                                              | Turnstile'da yenilenirse burada da güncellenir.                                                                                                                       |
| `YOUTUBE_API_KEY`      | Girilmedi (isteğe bağlı)                                                                                           | [YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7.2                                                                                                                            |

## Alan adı ve DNS

Saatler Türkiye saatidir.

| Ne                      | Kayıt                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Alan adı                | `kadirbasar.com`, Squarespace'te kayıtlı. Kayıt ve yıllık yenileme Squarespace'te kalır.                                             |
| DNS                     | Cloudflare. Ad sunucuları `andy.ns.cloudflare.com` ve `liberty.ns.cloudflare.com`.                                                   |
| Ad sunucusu değişikliği | 9 Aralık 2026 14.13, Squarespace'te **Alan Adları → kadirbasar.com → DNS → Alan Adı Ad Sunucuları → Özel ad sunucularını kullanın**. |
| Cloudflare'de etkin     | 9 Aralık 2026 14.15 (etkinleştirme denetimi API ile istendi).                                                                        |
| DNSSEC                  | Kapalı: `.com`'da DS kaydı yok, Squarespace imza vermiyor. Açılması aşağıdaki listede.                                               |

Cloudflare'deki kayıtlar (hepsi **DNS only**):

| Ad                    | Tür          | Değer                                                                                       | Ne için                                                                               |
| --------------------- | ------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `kadirbasar.com`      | A (4 kayıt)  | `198.185.159.144`, `198.185.159.145`, `198.49.23.144`, `198.49.23.145`                      | Squarespace'in "Yakında" sayfası. Site alan adına geçince Worker'ın kaydıyla değişir. |
| `www`                 | CNAME        | `ext-sq.squarespace.com`                                                                    | Aynı sayfa. Siteye geçişte www yönlendirmesine çevrilir (YAYINA-ALMA bölüm 10).       |
| `_domainconnect`      | CNAME        | `_domainconnect.domains.squarespace.com`                                                    | Squarespace'in Domain Connect kaydı.                                                  |
| `kadirbasar.com`      | MX           | `1 smtp.google.com`                                                                         | Google Workspace postası. Dokunulmaz.                                                 |
| `kadirbasar.com`      | TXT          | `v=spf1 include:_spf.google.com ~all`                                                       | SPF (Workspace). Dokunulmaz.                                                          |
| `google._domainkey`   | TXT          | Workspace'in DKIM anahtarı (`v=DKIM1; k=rsa; p=…`)                                          | DKIM (Workspace). Dokunulmaz.                                                         |
| `_dmarc`              | TXT          | `v=DMARC1; p=none`                                                                          | DMARC, yalnız izleme (aşağıda E-posta).                                               |
| `bildirim`            | MX (3 kayıt) | `14 route1.mx.cloudflare.net`, `14 route2.mx.cloudflare.net`, `21 route3.mx.cloudflare.net` | Email Routing, yalnız bildirim alt alan adı. Cloudflare kilitli tutar.                |
| `bildirim`            | TXT          | `v=spf1 include:_spf.mx.cloudflare.net ~all`                                                | Bildirim alt alan adının SPF'i.                                                       |
| `cf2024-1._domainkey` | TXT          | Cloudflare'in DKIM anahtarı (`v=DKIM1; h=sha256; k=rsa; p=…`)                               | Email Routing'in imza anahtarı. Cloudflare kilitli tutar.                             |

- İlk altı satır (9 kayıt) Squarespace'ten aktarıldı. Geçişten önce Squarespace'in DNS listesiyle (panelden) ve
  yayındaki kayıtlarla tek tek karşılaştırıldı; hepsi aynıydı. Son dört satır geçişten sonra eklendi (aşağıda E-posta).
- Squarespace'in kendiliğinden eklediği kök adres **HTTPS** kaydı (`1 . alpn=h2,http/1.1 ipv4hint=…`, Squarespace'in
  dört IP'si) bilerek aktarılmadı. Yalnız Squarespace sayfası için tarayıcıya bir hız ipucudur; onsuz sayfa aynen
  açılır. Aktarılsaydı site alan adına geçince eski adresleri göstermeye devam ederdi.
- Squarespace'teki kayıtlar silinmedi, artık kullanılmıyor. Geri dönmek gerekirse aynı sayfada **Squarespace ad
  sunucularını kullanın**.
- Etkinleşmeden sonra (14.16) kayıt listesi değişmedi; "Yakında" sayfası açılıyor, posta kayıtları Cloudflare'den aynı
  değerlerle geliyor.

## E-posta

- **Ana alan adının postası Google Workspace'te.** MX, SPF ve `google._domainkey` kayıtlarına dokunulmaz. Ana alan
  adında Email Routing açılmaz.
- **Bildirim alt alan adı:** Email Routing yalnız `bildirim.kadirbasar.com` için açık (9 Aralık 2026, API ile; durum
  "ready"). Cloudflare alt alan adına üç MX ve bir SPF kaydı, kendi imza anahtarı için de
  `cf2024-1._domainkey.kadirbasar.com` adına bir DKIM kaydı ekledi. Workspace'in kayıtları değişmedi (öncesi ve sonrası
  karşılaştırıldı).
- **Uyarı:** Cloudflare panelinde Email Routing ana alan adı için "misconfigured" görünür. Bu beklenen durumdur: ana
  alan adının postası Google'dadır. Panelin önerdiği kayıt ekleme ya da düzeltme düğmelerine basılmaz; basılırsa ana
  alan adına Cloudflare'in MX kayıtları eklenir ve Workspace postası bozulur.
- **Gönderen ve alıcı:** site bildirimleri `site@bildirim.kadirbasar.com` adresinden (`EMAIL_FROM`) iletişim adresine
  (`NOTIFY_EMAIL`) gider. İletişim adresi Email Routing'de doğrulanmış tek hedef adrestir.
- **Yanıt yönlendirme kuralı eklenmedi:** kurulum token'ının yönlendirme kurallarına yetkisi yok. İletişim formu
  bildirimlerinde yanıt adresi ziyaretçinin adresidir; hoca "yanıtla" deyince yanıt ziyaretçiye gider. Yeni soru
  bildirimlerine verilen yanıtlar ise `site@bildirim.kadirbasar.com` adresine gider ve teslim edilmez. İstenirse
  panelden eklenir: **Email Routing → Routing rules**, `site` adresi → iletişim adresi.
- **DMARC:** `_dmarc.kadirbasar.com` = `v=DMARC1; p=none` (9 Aralık 2026, API ile). Yalnız izler, hiçbir postayı
  engellemez. Rapor adresi (rua) yok; raporlar istenirse panelde **Email → DMARC Management** açılır.
- **Deneme:** bildirim e-postası uçtan uca, site alan adına geçince iletişim formuyla denenir (workers.dev adresinde
  formlar çalışmaz).

## İlk içerik

9 Aralık 2026 14.55'te Claude, depodaki gerçek içeriği (`seed/`) canlı veritabanına ve görsel deposuna aktardı. Kayıtlar
panelden girilmiş gibidir: her biri için **İşlem kaydı**'nda bir "Kayıt eklendi" satırı vardır, yapan "kurulum".

| Ne                  | Sayı                                                                         | Kaynak                                            |
| ------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------- |
| Sınavlar            | 2 (ALES, DGS)                                                                | `scripts/seed.mjs`                                |
| Konular             | 4 (Sözcükte Anlam, Cümlede Anlam, Paragraf, Sözel Mantık)                    | `scripts/seed.mjs`                                |
| Yayınevi            | 1 (Benim Hocam Yayınları; sayfası `benimhocam.com/kadir-basar`)              | `seed/books.json`                                 |
| Kitaplar            | 5, kapaklarıyla                                                              | `seed/books.json`, `seed/media/covers`            |
| Video serileri      | 2 (2026 ve 2024 ALES/DGS Türkçe Konu Anlatımı), YouTube oynatma listeleriyle | `seed/videos.json`                                |
| Videolar            | 42, kapak görselleriyle; 4'ü ana sayfada öne çıkan                           | `seed/videos.json`; kapaklar önizleme kopyasından |
| Sosyal medya        | 2 (YouTube: Benim Hocam, yayınevinin sayfası)                                | `seed/videos.json`, `seed/books.json`             |
| Duyuru              | 1 ("2027 ALES Türkçe Soru Bankası çıktı.", kitabın sayfasına bağlı)          | `scripts/seed.mjs`                                |
| Canlı yayın sayfası | "Geçmiş yayınların kayıtları" bağlantısı 2026 serisine gider                 | `seed/canli-yayin.json`                           |

- **Satın alma bağlantıları eklenmedi.** Depo sahibi bağlantıları kesinleştirecek. O zamana kadar kitap sayfasında
  satın alma düğmesi yerine "Yayınevinin sayfası" bağlantısı görünür. Bağlantılar panelde **Kitaplar → kitap → Satın
  alma bağlantıları** alanına girilir.
- **Aktarılmayanlar:** örnek soru-cevaplar, örnek iletişim mesajı ve yer tutucu canlı yayın. Bunlar yalnız yerel demo
  içindir.
- **Video kapakları** 8 Aralık'ta önizleme kopyası üretilirken YouTube'dan indirilmişti (bu ortamdan YouTube'un görsel
  sunucusuna erişilemiyor). Site kapakları aynı adla (içerik özetiyle) saklar; her dosyanın özeti adıyla karşılaştırıldı.
  2024 serisinin 22 videosu YouTube'da da aynı kapağı kullanır, bu yüzden 42 video için 21 görsel var.
- **Panelden girilmiş kayıtlara dokunulmadı:** Görünüm (tema "Gökyüzü"), Ana sayfa metinleri, KVKK metni ve "Deneme"
  canlı yayını.
- **Denetim:** aktarım önce yerel bir kopyada denendi; sayfalar masaüstü ve telefon boyutunda açıldı, kırık görsel ve
  konsol hatası yoktu. Canlıda görseller (26 dosya) boyut ve sağlama toplamıyla, veritabanı kayıtları sayılarıyla
  doğrulandı.

## Diğer kayıtlar (gizli değil)

- **D1:** `kadirbasar` (`d1b4ebf9-c6a8-4a3b-b015-812781c5f735`). Göçler 0001–0003 uygulandı (8 Aralık 2026).
- **R2:** `kadirbasar-uploads`, `kadirbasar-media`. Herkese kapalı; r2.dev adresi ve özel alan adı yok.
- **Access:** ekip adresi `kadirbasar.cloudflareaccess.com`. "Yönetim paneli" uygulaması (AUD `wrangler.jsonc`'de),
  giriş yalnız Google ile, oturum 24 saat. Google OAuth uygulaması "Testing" modunda; test kullanıcıları
  `ADMIN_EMAILS`'teki iki adres. Korunan adresler: `kadirbasar-production.kadirbasar.workers.dev` (tamamı) ile
  `kadirbasar.com/yonetim` ve `kadirbasar.com/yonetim/*` (9 Aralık 2026 14.56'da API ile eklendi; kural ve AUD
  değişmedi).
- **Turnstile:** site key `0x4AAAAAAGmiFrAvNu-AkB3G`, yalnız `kadirbasar.com` için. workers.dev adresinde formlar bu
  yüzden çalışmaz.

## Kapanışta yapılacaklar

- Cloudflare girişinin iki adımlı doğrulaması hocanın telefonuna taşınır, yeni kurtarma kodları hocaya verilir. Depo
  sahibi kendi girişiyle hesaba üye olarak davet edilir (**Manage Account → Members**).
- Kurulum token'ı silinir.
- Depo gizliye alınır; Workers Builds'in depoya erişmeye devam ettiği denetlenir.
- DNSSEC açılır: Cloudflare'de **DNS → Settings → DNSSEC**, verilen DS kaydı Squarespace'te **DNS → DNSSEC** sayfasına
  girilir.
- Site alan adında açılınca Access uygulamasından workers.dev hedefi çıkarılır.
- Önizleme kopyası (alifatihkoybasi.com) depo sahibinin onayıyla kaldırılır.
- KVKK metni bir hukukçuya okutulur.
