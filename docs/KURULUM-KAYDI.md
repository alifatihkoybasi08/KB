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

Claude'un bulut ortamı 12 Aralık 2026'dan beri "KB" adlı kişisel ortamdır: ağ kısıtlı (paket kayıtları, MCP sunucuları,
`kadirbasar.com`, `www.kadirbasar.com`, `dns.google`), kurulum betiği npm 11'i kurar ve depoda `npm ci` çalıştırır.
Kurulum token'ı bu ortamda `api.cloudflare.com` için ağ gizli değeri olarak durur; ortam değişkeni olarak girilmedi.

## Yayın: Workers Builds

9 Aralık 2026'da bağlandı. `main` dalına her gönderim `kadirbasar-production` Worker'ına yayınlanır.

| Ayar              | Değer                                                                              |
| ----------------- | ---------------------------------------------------------------------------------- |
| Worker            | `kadirbasar-production`                                                            |
| Adres             | `https://kadirbasar.com` (özel alan adı). workers.dev ve önizleme adresleri kapalı |
| Git deposu ve dal | `alifatihkoybasi08/KB`, `main`                                                     |
| Build command     | test kapısı (aşağıda "Test kapısı")                                                |
| Deploy command    | `npx wrangler deploy --env production`                                             |
| Root directory    | `/`                                                                                |
| Build variable    | `NODE_VERSION` = `24`                                                              |
| Diğer dallar      | derlenmez (yalnız `main` için tetikleyici var)                                     |
| Derleme token'ı   | Cloudflare'in bağlantıda oluşturduğu "Workers Builds - 2026-12-09 13:29"           |
| Tetikleyici       | `1d2a20f4-c910-46ca-84d9-245977629876` (derleme API ile başlatılırken kullanılır)  |

- Worker, 8 Aralık'ta yarım kalan bir yüklemeden boş kalmıştı. Hiç sürümü olmayan Worker'da panel bağlantıya izin
  vermez. API ile internete kapalı geçici bir yer tutucu yüklendi (sürüm 1), sonra bağlantı kuruldu.
- Bağlantı kurulunca derleme kendiliğinden başlamadı. İlk derleme API ile başlatıldı: commit `7d80f72`, 40 saniye,
  başarılı. Access koruması ve Google girişi tarayıcıda denendi.
- `main` dalına ilk gönderim (`823caac`, 9 Aralık) derlemeyi kendiliğinden başlattı ve bir dakikada yayına çıktı.
- Alan adına geçiş derlemesi önce başarısız oldu, ikinci denemede yayına çıktı (aşağıda "Siteye geçiş").
- **Derleme ortamı:** Node 24.24.0. Derleme günlüğü "npm@10.9.2" algıladığını yazar; 13 Aralık'ta buradan npm 10
  sanıldı. 17 Aralık'ta test kapısındaki `npm -v` 11.21.3 yazdı: kurulumu (`npm clean-install`) ve derlemeyi Node 24'le
  gelen npm 11 yapar (npm 10.9.2 `devEngines` yüzünden kurulumu durdururdu). npm 11.21.3, `package.json`'daki
  `allowScripts` listesini tanır (yereldeki sürümle aynı). Bugün betikli paketler yalnız esbuild ve workerd (ikisi de
  listede; fsevents yalnız macOS'ta kurulur). Betikli yeni bir paket ya da sürüm gelirse
  `test/unit/supply-chain.test.ts` durur. Yayın komutu (`wrangler deploy`) `wrangler.jsonc`'deki derleme komutunu
  (`node scripts/build.mjs`) kendisi de çalıştırır.
- **Test kapısı (17 Aralık 2026 09.59):** Build command, YAYINA-ALMA bölüm 8'deki denetim zinciridir: derleme, Biome,
  üç tip denetimi ve Vitest (Playwright yok). Biri durursa yayın komutu çalışmaz. Önceki ayar (boş) ve tetikleyicinin
  yedeği Claude'un çalışma klasöründe; geri almak için Build command boşaltılır. Önce temiz bir kopyada Workers Builds
  taklit edildi (Node 24.24.0 ve onunla gelen npm 11.21.3, `CI=true`): kurulum 10 saniye, zincir 59 saniye, başarılı.
  Cloudflare'de iki deneme yapıldı: `main`'deki `0dfc673` derlendi, zincir 1 dakika 55 saniyede geçti (Vitest 52
  dosya, 619 test), yayın yapıldı (derleme `5e407899`, sürüm `bca6838e`, aynı kod); sonra Build command bilerek
  başarısız bir komuta çevrilip aynı commit derlendi: derleme durdu, yayın yapılmadı, son yayın değişmedi (derleme
  `32b0a10b`). Zincir 10.05'te geri yazıldı ve API'den okunarak denetlendi. Bir yayın artık yaklaşık 3 dakika sürer.
  Ücretsiz planda ayda 3.000 derleme dakikası var; Aralık'ın ilk 17 gününde 60 derleme, toplam 34 dakika.
- **Günlükler (Workers Logs):** açık. `wrangler.jsonc`'deki üst düzey `observability` ayarı canlıya da geçer; 13 Aralık'ta
  API'den denetlendi: bütün istekler kaydediliyor (örnekleme 1), Logpush yok. İstek günlüğünde adres, yanıt ve istek
  başlıkları durur: ziyaretçinin IP adresi, tarayıcı bilgisi ve yaklaşık konumu açık yazılır; çerezler, Access belirteci ve
  yöneticinin e-postası gizlenir (`REDACTED`). 13 Aralık'ta 9 Aralık'tan (ilk yayın) beri bütün kayıtlar duruyordu.
  Günlükleri yalnız Cloudflare hesabına girebilenler okur. 17 Aralık'tan beri KVKK metninde yazılı (aşağıda "Site
  ayarları"). Saklama süresi 17 Aralık'ta günlerin kayıt sayısıyla ölçüldü: 7 günden eski kayıt yok.

## Gizli değerler

**Workers & Pages → kadirbasar-production → Settings → Variables and secrets**, dördü de **Secret** türünde. 9 Aralık
2026'da Claude, Cloudflare API'siyle girdi. Değerler ekrana, sohbete ya da dosyaya yazılmadı. Girişten sonra Worker
kayıtlarında (Observability) ayar hatası kalmadı ve site bakım sayfasından çıktı.

| Ad                     | Değerin kaynağı                                                                                                    | Değiştirmek gerekirse                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `HASH_SECRET`          | Claude'un ürettiği 64 karakterlik kriptografik rastgele değer. **Kopyası yok** (depo sahibinin kararı).            | Değiştirilmez. Kaybolur ya da değişirse yöneticilerin iki adımlı doğrulaması sıfırlanır, kuyruktaki e-postalar gönderilemez (öğrencilerin takip bağlantıları açılır); ne yapılacağı [OLAY-MUDAHALE.md](OLAY-MUDAHALE.md) bölüm 3'te. |
| `ADMIN_EMAILS`         | Access "Yönetim paneli" uygulamasının "Yöneticiler" kuralındaki iki adres: iletişim adresi ve hocanın Gmail adresi | Access kuralıyla birlikte değiştirilir; iki listede birden olmayan adres panele giremez.                                                                                                                                             |
| `NOTIFY_EMAIL`         | Email Routing'de doğrulanmış adres: iletişim adresi                                                                | Yeni adres önce **Email Routing → Destination addresses**'ta doğrulanır.                                                                                                                                                             |
| `TURNSTILE_SECRET_KEY` | Turnstile'daki `kadirbasar.com` kaydının secret key'i                                                              | Turnstile'da yenilenirse burada da güncellenir.                                                                                                                                                                                      |
| `YOUTUBE_API_KEY`      | Girilmedi (isteğe bağlı)                                                                                           | [YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7.2                                                                                                                                                                                           |

## Alan adı ve DNS

Saatler Türkiye saatidir.

| Ne                      | Kayıt                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Alan adı                | `kadirbasar.com`, Squarespace'te kayıtlı. Kayıt ve yıllık yenileme Squarespace'te kalır.                                             |
| DNS                     | Cloudflare. Ad sunucuları `andy.ns.cloudflare.com` ve `liberty.ns.cloudflare.com`.                                                   |
| Ad sunucusu değişikliği | 9 Aralık 2026 14.13, Squarespace'te **Alan Adları → kadirbasar.com → DNS → Alan Adı Ad Sunucuları → Özel ad sunucularını kullanın**. |
| Cloudflare'de etkin     | 9 Aralık 2026 14.15 (etkinleştirme denetimi API ile istendi).                                                                        |
| Site alan adında        | 9 Aralık 2026 15.23 (aşağıda "Siteye geçiş").                                                                                        |
| DNSSEC                  | Cloudflare'de açık (9 Aralık 2026 16.33). DS kaydının Squarespace'e girilmesi bekleniyor (aşağıda "DNSSEC").                         |

Cloudflare'deki kayıtlar (ilk ikisi **Proxied**, diğerleri **DNS only**):

| Ad                    | Tür           | Değer                                                                                       | Ne için                                                                          |
| --------------------- | ------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `kadirbasar.com`      | AAAA          | `100::`                                                                                     | Site. Worker'ın özel alan adı kaydı; Cloudflare kendisi ekledi ve kilitli tutar. |
| `www`                 | AAAA          | `100::`                                                                                     | Yalnız yönlendirme için: `www` adresleri kök adrese 301 ile yönlenir (aşağıda).  |
| `_domainconnect`      | CNAME         | `_domainconnect.domains.squarespace.com`                                                    | Squarespace'in Domain Connect kaydı.                                             |
| `kadirbasar.com`      | MX            | `1 smtp.google.com`                                                                         | Google Workspace postası. Dokunulmaz.                                            |
| `kadirbasar.com`      | TXT           | `v=spf1 include:_spf.google.com ~all`                                                       | SPF (Workspace). Dokunulmaz.                                                     |
| `google._domainkey`   | TXT           | Workspace'in DKIM anahtarı (`v=DKIM1; k=rsa; p=…`)                                          | DKIM (Workspace). Dokunulmaz.                                                    |
| `_dmarc`              | TXT           | `v=DMARC1; p=none`                                                                          | DMARC, yalnız izleme (aşağıda E-posta).                                          |
| `kadirbasar.com`      | CAA (8 kayıt) | `issue` ve `issuewild`: Let's Encrypt, SSL.com, Sectigo, Google Trust Services              | Sertifikayı yalnız bu yetkililer verir (aşağıda "Site ayarları").                |
| `bildirim`            | MX (3 kayıt)  | `14 route1.mx.cloudflare.net`, `14 route2.mx.cloudflare.net`, `21 route3.mx.cloudflare.net` | Email Routing, yalnız bildirim alt alan adı. Cloudflare kilitli tutar.           |
| `bildirim`            | TXT           | `v=spf1 include:_spf.mx.cloudflare.net ~all`                                                | Bildirim alt alan adının SPF'i.                                                  |
| `cf2024-1._domainkey` | TXT           | Cloudflare'in DKIM anahtarı (`v=DKIM1; h=sha256; k=rsa; p=…`)                               | Email Routing'in imza anahtarı. Cloudflare kilitli tutar.                        |

- Ad sunucusu değişikliğinde Squarespace'ten 9 kayıt aktarıldı: kökte dört A kaydı (`198.185.159.144`,
  `198.185.159.145`, `198.49.23.144`, `198.49.23.145`) ve `www` CNAME'i (`ext-sq.squarespace.com`), ikisi de
  Squarespace'in "Yakında" sayfası için; `_domainconnect` CNAME'i; Workspace'in MX, SPF ve DKIM kayıtları. Geçişten önce
  Squarespace'in DNS listesiyle (panelden) ve yayındaki kayıtlarla tek tek karşılaştırıldı; hepsi aynıydı. A kayıtları
  ve `www` CNAME'i siteye geçişte silindi (aşağıda). `bildirim` ve `_dmarc` kayıtları sonradan eklendi (aşağıda
  E-posta).
- Squarespace'in kendiliğinden eklediği kök adres **HTTPS** kaydı (`1 . alpn=h2,http/1.1 ipv4hint=…`, Squarespace'in
  dört IP'si) bilerek aktarılmadı. Yalnız Squarespace sayfası için tarayıcıya bir hız ipucudur; onsuz sayfa aynen
  açılır. Aktarılsaydı site alan adına geçince eski adresleri göstermeye devam ederdi.
- Squarespace'teki kayıtlar silinmedi, artık kullanılmıyor. Geri dönmek gerekirse aynı sayfada **Squarespace ad
  sunucularını kullanın** (site o zaman kapanır, "Yakında" sayfası geri gelir).

### Siteye geçiş (9 Aralık 2026)

Saatler Türkiye saatidir. Hepsini Claude, Cloudflare API'siyle yaptı.

1. **15.12:** alan adı düzeni (`093096f`) `main` dalına gönderildi. Derleme (`a4b824c5`) yayının son adımında durdu:
   Cloudflare, kök adreste başka kayıtlar (Squarespace'in A kayıtları) olduğu için Worker'ı alan adına bağlamadı
   (`100117`: "Hostname 'kadirbasar.com' already has externally managed DNS records"). Kayıtlar yalnız panelde ya da
   API ile silinir; Workers Builds onları kendisi silmez.
2. **15.22:** kökteki dört A kaydı silindi (değerleri yukarıda). Derleme API ile yeniden başlatıldı (`9c554bea`, commit
   `dc6a2ce`). **15.23'te** yayına çıktı: Worker `kadirbasar.com`'a özel alan adı olarak bağlandı, Cloudflare köke kendi
   AAAA kaydını ekledi ve sertifikayı verdi, workers.dev adresi kapandı.
3. **15.29: Cloudflare'in istatistik betiği kapatıldı.** Cloudflare, ücretsiz plandaki alan adlarında Web Analytics'i
   kendiliğinden açıyor (duyurusuna göre 15 Ekim 2025'ten beri). Site alan adına geçince her sayfaya
   `static.cloudflareinsights.com` betiği eklendi. Sitenin güvenlik politikası (CSP) betiği engelledi, her sayfada
   tarayıcı konsolunda hata çıktı. API'de alan adının `rum` ayarı "off" görünüyordu ve hesapta Web Analytics sitesi
   yoktu. Ayar API ile açıkça yeniden "off" yazılınca (`PATCH /zones/…/settings/rum`) betik birkaç dakikada kalktı.
   İstatistik istenirse YAYINA-ALMA bölüm 9 izlenir; otomatik kurulum açılmaz.
4. **15.32: www yönlendirmesi.** Önce **Rules → Redirect Rules**'a "www → kök adres" kuralı eklendi:
   `www.kadirbasar.com` isteği `https://kadirbasar.com` + aynı yol adresine **301** ile yönlenir, sorgu korunur. Sonra
   `www` CNAME'i silinip yerine `100::` AAAA kaydı (Proxied) eklendi.
5. **15.33:** Access uygulamasından workers.dev hedefi çıkarıldı (aşağıda Diğer kayıtlar).

**Denetim (15.35):** sitenin 15 genel sayfası gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı. Kırık görsel,
yatay taşma ve CSP hatası yok. Soru sorma ve iletişim sayfalarındaki tek hata, Claude'un bulut ortamının Turnstile'a
(`challenges.cloudflare.com`) erişememesinden gelir, sitenin hatası değildir. `http://` ve `www.` adresleri
`https://kadirbasar.com`'a yönlenir. `/yonetim` adresleri Google girişine (Access) yönlenir. Posta kayıtları
değişmedi.

### DNSSEC

- **9 Aralık 2026 16.33:** Claude, DNSSEC'i Cloudflare'de API ile açtı (`PATCH /zones/…/dnssec`). Öncesinde `.com`'da
  eski bir DS kaydı olmadığı ve ad sunucularının Cloudflare'de olduğu denetlendi. Cloudflare bölgeyi imzalar; durum
  "pending", yani DS kaydı bekleniyor. DS kaydı girilene kadar hiçbir şey değişmez.
- **DS kaydı** (gizli değil, DNS'te herkese açıktır): Key tag `2371`, Algorithm `13` (ECDSA P-256 / SHA-256), Digest
  type `2` (SHA-256), Digest `63205F24BE2A136E7E6A43FC610B904AA79E1E66BF4ABD29FEAFE134630FFB99`.
- **Kalan adım:** depo sahibi DS kaydını Squarespace'te alan adının DNS ayarlarındaki **DNSSEC** bölümüne girer.
  Squarespace, özel ad sunucusu kullanan alan adlarında DS kaydını bu bölümde alır. Kaydın `.com`'a yansıması birkaç
  saat sürebilir; Cloudflare'de durum "active" olunca iş biter. Claude sonucu DNS'ten de denetler.
- **Uyarı:** DS kaydı girildikten sonra ad sunucuları değiştirilecekse önce Squarespace'teki DS kaydı silinir ve en az
  bir gün beklenir. Yoksa DNSSEC doğrulayan çözümleyicilerde site ve posta açılmaz.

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
- **Deneme (9 Aralık 2026, başarılı):** depo sahibi 15.47'de iletişim formuyla bir mesaj gönderdi. Bildirim e-postası
  3 saniyede gönderildi ("sent", tek denemede) ve iletişim adresine ulaştı. Deneme mesajını depo sahibi
  15.49'da panelden sildi (**İşlem kaydı**'nda "message.delete"). Form Turnstile ister ve Claude'un bulut ortamı
  Turnstile'a erişemediği için deneme tarayıcıdan elle yapıldı.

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
- **Panelden girilmiş kayıtlara aktarımda dokunulmadı:** Görünüm (tema "Gökyüzü"), Ana sayfa metinleri, KVKK metni ve
  "Deneme" canlı yayını.
- **Depo sahibinin denemeleri silindi (15.07):** "Deneme" canlı yayını silindi, Ana sayfa metinleri varsayılan
  metinlere döndürüldü. Panelden yapılmış gibidir: **İşlem kaydı**'nda iki satır, yapan "kurulum". Görünüm ve KVKK
  metni olduğu gibi kaldı.
- **"Ana sayfada göster" düğmesi (`dc6a2ce`):** kitaplardaki bu işaret önceden işe yaramıyordu, ana sayfa bütün
  kitapları gösteriyordu. Artık ana sayfada yalnız işaretli kitaplar görünür. İşaretli: 2027 ALES Türkçe Soru Bankası,
  2026 ALES - DGS Türkçe Video Ders Notları, 2026 DGS Türkçe Soru Bankası. İşaretsiz: 2026 DGS 6'lı Deneme, 2026 ALES -
  DGS Türkçe Seti; bunlar Yayınlar sayfasında görünür. Panelde **Kitaplar → kitap → Ana sayfada göster**.
- **Denetim:** aktarım önce yerel bir kopyada denendi; sayfalar masaüstü ve telefon boyutunda açıldı, kırık görsel ve
  konsol hatası yoktu. Canlıda görseller (26 dosya) boyut ve sağlama toplamıyla, veritabanı kayıtları sayılarıyla
  doğrulandı.

## Yayından sonraki değişiklikler

- **İmza logosu (9 Aralık 2026 16.32, `5ebfb20`, derleme `aff1e832`):** depo sahibinin verdiği logodaki imza vektöre
  çevrildi. Altındaki "Türkçe öğretmeni" yazısı ve kırmızı çizgiler istek üzerine alınmadı. İmza sitenin üst bölümünde
  site adının yerinde durur; rengi temanın yazı rengidir. Panelde **Ayarlar → Görünüm → Logo olarak imzamı göster**;
  işaret kaldırılırsa eski yazı logosu görünür. Canlı veritabanında değişiklik gerekmedi: logo seçimi olmayan eski
  Görünüm kaydı imzayla açılır. Alt bilgideki "KB" yuvarlağı ve sekme simgesi bu teslimde değişmedi (aşağıda "Kalem ucu
  simgesi").
- **Sayfa önbelleği yayına bağlandı (aynı teslim):** yeni bir yayından sonra önbellekteki sayfalar en çok 2 dakika
  daha eski stil dosyasını çağırabiliyordu. O dosya yayında artık yoktur (canlıda denetlendi: 404), sayfa stilsiz
  görünürdü. Önbellek anahtarına derlemenin kimliği eklendi; yeni yayın eski kopyaları okumaz.
- **Kalem ucu simgesi, ana ekran bilgisi ve ziyaretçi istatistiği (9 Aralık 2026 17.16, `b0d40d5`, derleme
  `566cc1dc`):**
  - Sekme simgesi ve alt bilgideki "KB" yuvarlağı yerine imzadaki dolma kalemin ucu geldi. Simge seçili temanın
    renklerini alır; iPhone ve Android ana ekranı için PNG kopyaları da vardır. Panelde ayrı bir ayarı yoktur, tema
    değişince simge de değişir (**Ayarlar → Görünüm**). Diğer üç çizim seçeneği depo sahibine gösterildi; istenirse
    değiştirilir.
  - Ana ekran bilgisi (`/site.webmanifest`): site, telefonun ana ekranına adı ve simgesiyle eklenebilir. Chrome'un
    kendiliğinden açtığı "Uygulamayı yükle" çubuğu gösterilmez; isteyen tarayıcının menüsünden ekler.
  - Ziyaretçi istatistiği açıldı: Cloudflare Web Analytics (ücretsiz, çerezsiz). Betiği site kendisi ekler, anahtar
    `wrangler.jsonc`'de. KVKK metni bu istatistiği zaten anlatıyordu (bölüm 7), değişiklik gerekmedi.
  - **Denetim (20.22):** sitenin 7 sayfası ve 404 sayfası gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı.
    İstatistik betiği her sayfada bir kez var; Cloudflare kendisi ikinci bir betik eklemiyor. Güvenlik politikası (CSP)
    betiğe izin veriyor, CSP hatası yok. Simge dosyaları, ana ekran bilgisi ve `/favicon.ico` ile
    `/apple-touch-icon.png` yönlendirmeleri çalışıyor; Chromium siteyi ana ekrana eklenebilir buluyor. Claude'un bulut
    ortamı istatistik sunucusuna erişemediği için ilk sayıların gelişi buradan denenemedi; gerçek ziyaretlerden sonra
    Web Analytics'te denetlenir.
- **Canlı yayın sohbeti, 2. aşama (9 Aralık 2026 20.46, `6abaf8a`, derleme `32e8ed1a`):** diğer oturumun hazırladığı
  site içi sohbet güncel `main` ile birleştirildi, bütün denetimler geçtikten sonra depo sahibinin onayıyla yayına
  alındı. Panelde **Canlı yayın → Canlı sohbet** ekranı, sohbetin yazıları **Sayfa metinleri → Canlı sohbet**, yasaklı
  kelimeler **Ayarlar → Yasaklı kelimeler**'dedir.
  - Sohbet odaları için Durable Object yayınla birlikte kuruldu: `kadirbasar-production_ChatRoom`, SQLite depolamalı
    (ücretsiz planda çalışan tür). Veritabanında (D1) göç gerekmedi.
  - **KVKK (20.48):** canlıdaki metne sohbet paragrafları eklendi; son güncelleme tarihi 9 Aralık 2026. Başvuru adresi
    canlıdaki gibi kaldı, metnin geri kalanı koddaki varsayılanla aynı. Panelden kaydedilmiş gibi yazıldı: sürüm koşullu
    ve **İşlem kaydı**'nda "kurulum" adıyla.
  - **Denetim:** sayfalar açılıyor, canlı KVKK sayfası yeni metni gösteriyor. Canlıda henüz yayın kaydı olmadığı için
    sohbet bağlantısı canlıda denenmedi; 3. aşamanın tesliminde denenecek.
- **Canlı soru, 3. aşama (10 Aralık 2026 02.32, `3e998ba`, derleme `5577b194`):** yayında izleyicilere şıklı ya da açık
  uçlu soru sorulur. Şıklı soruda izleyici sonucu (her şıkkın yüzdesi) cevapladıktan sonra, herkes soru kapanınca görür.
  Diğer oturumun başlattığı iş tamamlandı, depo sahibinin onayladığı tasarımla yayına alındı. Sorular panelde **Canlı
  yayınlar → yayın → Canlı sorular**'da hazırlanır; yayında **Canlı sohbet** ekranından da yayınlanıp kapatılır. Ayarlar
  ve yazılar **Sayfa metinleri → Canlı soru**'dadır.
  - **Göç (02.30):** `0004_live_questions.sql` canlı veritabanına koddan önce uygulandı; tablo ve iki dizini denetlendi.
    Sohbet odasının Durable Object sınıfı aynı kaldığı için yeni Durable Object göçü gerekmedi.
  - **KVKK (02.33):** canlıdaki metne soru cevaplarının paragrafları eklendi: toplanan veri, amaç ve hukuki sebep
    (meşru menfaat), 24 saat içinde silinme, toplu sonucun kimseyle ilişkilendirilmeden saklanması. Son güncelleme tarihi
    10 Aralık 2026. Başvuru adresi canlıdaki gibi kaldı, metnin geri kalanı koddaki varsayılanla aynı. Panelden
    kaydedilmiş gibi yazıldı: sürüm koşullu ve **İşlem kaydı**'nda "kurulum" adıyla. Sayfa önbelleği 2 dakika içinde
    yenilendi; canlı KVKK sayfası yeni metni gösteriyor.
  - **Denetim (02.34):** 8 sayfa gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı. Sitenin kendi kodunda konsol
    hatası yok; görülen hatalar yalnız Claude'un bulut ortamının engellediği istatistik ve Turnstile adresleri. Gönderim
    sırasında canlıda yayın yoktu. Canlıda henüz yayın kaydı olmadığı için sohbet ve canlı soru canlıda denenmedi: ilk
    liste dışı deneme yayınında denenir (YAYINA-ALMA, yayın sonrası kontrol listesi).
- **Kendini Dene, 4. aşama (10 Aralık 2026 15.43, `c85624a`, derleme `17264439`):** ziyaretçiler kategorilere ayrılmış
  soruları (şıklı ya da yazarak cevaplanan, görselli ya da görselsiz) üye olmadan çözer. Her sorudan sonra doğru
  cevabı, açıklamayı ve her şıkkı kaç kişinin seçtiğini görür; bunlar kategori başına ayarlanır. Sorular ve kategoriler
  panelde **Kendini Dene → Sorular** ve **Kendini Dene → Kategoriler**'de, yazılar **Sayfa metinleri → Kendini
  Dene**'dedir. Depo sahibinin isteğiyle ana sayfadaki "Soru sor" şeridi kaldırıldı. Ana sayfadaki Kendini Dene şeridi
  ve menüdeki bağlantı, sitede görünen bir kategoride yayında soru varken görünür.
  - **Göç (15.42):** `0005_kendini_dene.sql` canlı veritabanına koddan önce uygulandı; beş tablo ve iki dizin
    denetlendi.
  - **Örnek içerik (15.42):** depo sahibinin isteğiyle yerel demodaki örnekler (`seed/kendini-dene.json`) canlıya
    aktarıldı: "Yazım yanlışları" (6 soru) ve "Yazım kuralları denemesi" (3 soru) kategorileri, 5 görsel
    (`kadirbasar-media` kovasında `kendini-dene/` altında). Sayılar sıfırdan başlar. Kayıtlar panelden girilmiş
    gibidir: **İşlem kaydı**'nda "kurulum" adıyla 11 satır. Örnekler 23 Aralık'ta silindi (aşağıda "Yazım yanlışları:
    ilk on bölüm").
  - **KVKK (15.43):** canlıdaki metne Kendini Dene paragrafları eklendi: toplanan veri (cihaz özeti 30 gün; aynı
    ağdan gelen cevapların günlük sayısı bağlantı özetiyle, ertesi gün silinir), amaç ve hukuki sebep (meşru
    menfaat), toplu sayıların kimseyle ilişkilendirilmeden saklanması. Son güncelleme tarihi 10 Aralık 2026 olarak
    kaldı. Başvuru adresi canlıdaki gibi kaldı, metnin geri kalanı koddaki varsayılanla aynı. Panelden kaydedilmiş gibi
    yazıldı: sürüm koşullu ve **İşlem kaydı**'nda "kurulum" adıyla.
  - **Denetim (15.46):** ana sayfa, Kendini Dene sayfası ve bir kategori gerçek tarayıcıda masaüstü ve telefon
    boyutunda açıldı. Görseller yükleniyor; sitenin kendi kodunda konsol hatası yok (görülen hata yalnız Claude'un
    bulut ortamının engellediği istatistik adresi). Canlı veritabanına yazmayı denemek için bir soru cevaplandı
    ("Doğru!", toplam cevap 1). Sonra sorunun istatistiği panelin **İstatistiği sıfırla** düğmesiyle aynı yoldan
    sıfırlandı (15.47, **İşlem kaydı**'nda "kurulum" adıyla). Gönderim sırasında canlıda yayın yoktu.
- **Soru setleri (10 Aralık 2026 20.54, `d81c3d3`, derleme `97bfb005`):** hoca soruları yayından önce panelde set
  olarak hazırlar (**Canlı yayın → Soru setleri** ve **Canlı yayın → Set soruları**). Yayında **Canlı sohbet**
  ekranındaki **Canlı soru** kartından seti seçip **Sırayla ver** der. Sette soru süresi yoksa sıradaki soru **Sıradaki
  soru** düğmesiyle gelir. Süre varsa soru süre dolunca kapanır, sonucu sonuç süresi kadar görünür, sonra sıradaki soru
  gelir; izleyiciler kalan süreyi görür (yazısı **Sayfa metinleri → Canlı soru → Geri sayımın yazısı**). Aynı
  gönderimle video cevabı araştırması da (`bd3f2d4`, yalnız belge) `main`'e geçti.
  - **Göç (19.42):** `0006_soru_setleri.sql` canlı veritabanına koddan önce uygulandı; üç tablo (`question_sets`,
    `question_set_items`, `live_question_runs`) ve bir dizin denetlendi, üçü de boş. Sohbet odasının Durable Object
    sınıfı aynı kaldığı için Durable Object göçü gerekmedi. Kayıtlı ayarlar varsayılanlarla birleştiği için geri sayımın
    yazısı canlıda varsayılanıyla ("Kalan süre") gelir.
  - **KVKK:** yeni kişisel veri toplanmıyor (setler yöneticinin içeriğidir; cevaplar canlı sorudaki gibi en çok 24
    saat tutulur). Metin değişmedi.
  - **Gönderim:** canlıda depo sahibinin "Canlı Yayın" adlı deneme yayını açıktı (16.20'de başladı; sohbet, engelleme,
    canlı soru ve açık uçlu cevap denenmişti). Depo sahibi gerçek yayın olmadığını söyledi, gönderim bu yüzden
    beklemedi.
  - **Denetim (20.56):** deneme yayınının sayfası gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı. Sayfa yeni
    derlemenin dosyalarını yüklüyor; sohbet odası yeni kodla bağlandı, açık soruyu ve sohbetteki mesajları gösterdi.
    Set sürmediği için geri sayım görünmüyor. Konsol hatası yalnız Claude'un bulut ortamının engellediği istatistik
    adresi. Yeni panel adresleri (`/yonetim/icerik/soru-setleri`, `/yonetim/icerik/set-sorulari`, `…/soru-seti/…`)
    Access girişine yönleniyor. Panel Access arkasında olduğu için set canlıda bu oturumdan başlatılamadı; depo sahibi
    ilk yayında (ya da bir deneme yayınında) dener. YouTube adresleri bu ortamdan kapalı olduğu için oynatıcının sitede
    açılması (yerleştirme izni) buradan denetlenemedi. Depo sahibi aynı akşam deneme yayınına herkese açık bir YouTube
    canlı yayınının bağlantısını verdi; oynatıcı sitede 4–5 saat sorunsuz oynadı. Hocanın kendi kanalındaki
    yerleştirme izni ilk gerçek ya da liste dışı deneme yayınında görülür.
- **Panel formları ve telefon menüsü (12 Aralık 2026 12.04, `3f253b6`, derleme `96914b42`):**
  - Telefondaki açılır menüden sosyal medya simgeleri kaldırıldı (depo sahibinin kararı); simgeler alt bilgide duruyor.
    Masaüstü üst menüde simge zaten yoktu.
  - Depo sahibinin bildirdiği hata: set sorusu formunda A şıkkının açıklaması kutusunu aşağı itiyor, A ile B kutuları
    kayıyordu; kaydın altındaki düğmeler iki sıkışık satıra iniyordu. Şıklar artık tek bir "Şıklar" kutusunda,
    harfleriyle alt alta (Kendini Dene sorusunda da). Panelin bütün içerik ve ayar formlarında yan yana iki alanın
    kutuları, açıklamaları farklı olsa da aynı çizgide. Set sorusunun altındaki bağlantılar setin adıyla ayrı bir
    bölümde; silme bölümlerinin başlığı düğmeye yapışmıyor.
  - Panelde görünmeyen üç onay kutusu açıklaması artık görünüyor: **Sayfa metinleri → Canlı soru**'daki iki kutu ve
    Kendini Dene sorusundaki büyük/küçük harf kutusu. Uzun etiketli onay kutusu telefonda daralmıyor.
  - Veritabanında değişiklik ve göç yok. KVKK metni değişmedi.
  - **Gönderim:** canlıda süren yayın yoktu.
  - **Denetim (12.06):** ana sayfa gerçek tarayıcıda telefon ve masaüstü boyutunda açıldı. Yeni derlemenin stil dosyası
    yükleniyor; telefon menüsünde sosyal simge yok, alt bilgide üç simge duruyor, yatay taşma yok. Konsol hatası yalnız
    Claude'un bulut ortamının engellediği istatistik adresi. Panel adresleri Access girişine yönleniyor; panel formları
    bu oturumdan canlıda açılamadığı için yerelde, masaüstü ve telefon boyutunda denetlendi.
- **Kendini Dene: deneme sınavı (12 Aralık 2026 13.02, `6dd1591`, derleme `e5f15026`):** kategorinin türü panelden
  seçilir (**Kendini Dene → Kategoriler → Tür**): Alıştırma (cevap her sorudan sonra) ya da Deneme sınavı. Deneme
  sınavında sorular her denemede karışık sırayla gelir, şıkların harfleri değişmez; süre (1–300 dakika, boşsa süresiz)
  ve "4 yanlış 1 doğruyu götürür" kategori başına seçilir. Doğru, yanlış, boş, net ve cevaplar sınav bitince görünür.
  Sınavın yazıları **Sayfa metinleri → Kendini Dene**'nin sonundadır. Alıştırmada boş gönderilen cevap artık
  sayılmıyor, uyarı çıkıyor.
  - **Göç (13.00):** `0007_deneme_sinavi.sql` canlı veritabanına koddan önce uygulandı. `quiz_categories`'e iki sütun
    eklendi (`time_limit_minutes`, `wrong_penalty`) ve denetlendi. Canlıdaki iki kategori alıştırma olarak kaldı (süre
    boş, 4 yanlış seçeneği kapalı); canlı içerik değiştirilmedi.
  - **KVKK:** yeni kişisel veri toplanmıyor. Sınavın sırası, başlangıç zamanı ve cevaplar sınav bitene kadar
    ziyaretçinin tarayıcısında durur; sunucuya giden cevaplar ve tutulan sayılar alıştırmadakiyle aynı. Metin
    değişmedi.
  - **Gönderim:** canlıda süren yayın yoktu.
  - **Denetim (16.05):** Kendini Dene sayfası ve iki kategori gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı.
    Sayfalar yeni derlemenin stil ve betik dosyalarını yüklüyor; iki kategori de alıştırma olarak çalışıyor (cevap
    gönderilmedi, canlıya yazı yazılmadı). Sınavın gönderim adresi alıştırma kategorisine kapalı (404, yazı yok).
    Konsol hatası yalnız Claude'un bulut ortamının engellediği istatistik adresi ve bilerek denenen bu 404. Canlıda
    deneme sınavı kategorisi olmadığı için sınavın kendisi canlıda denenmedi; yerelde masaüstü ve telefon boyutunda
    denetlendi (tarayıcı testleri dahil).
- **Video ile cevap, 5. aşama (12 Aralık 2026 21.54, `9dbf19e`, derleme `8536eddb`):** hoca Soru-Cevap'ta cevaba
  panelden video yükler (**Öğrenciler → Sorular → soru → Cevap videosu**). Video tarayıcıda 720p'ye küçültülür, kapalı
  `kadirbasar-uploads` kovasına parçalar hâlinde yüklenir ve Worker sunar. **Öğrenciler → Cevap videoları** sayfası
  depodaki kullanılan ve boş alanı gösterir (R2'nin ücretsiz 10 GB'ı); alan dolunca yükleme durur, hoca eski videoları
  silerek yer açar. Video en çok 10 dakika (depo sahibinin kararları, 12 Aralık).
  - **Göç (21.53):** `0008_video_cevap.sql` canlı veritabanına koddan önce uygulandı; `answer_videos` tablosu ve üç
    dizini denetlendi, tablo boş.
  - **Ayarlar:** yeni bağ, gizli değer ya da ortam değişkeni yok; R2 kovaları herkese kapalı kaldı, Workers Paid'e
    geçilmedi. İki kovada bugün toplam ~4,1 MB dosya var (Cloudflare API'si, 12 Aralık).
  - **KVKK:** ziyaretçilerden yeni kişisel veri toplanmıyor. Video hocanın içeriğidir; telefonun eklediği konum gibi
    üst bilgiler yüklemeden önce atılır, panelde videoyu tanımak için seçilen dosyanın adı tutulur. Metin değişmedi.
  - **Gönderim:** canlıda süren yayın yoktu.
  - **Denetim (21.55):** ana sayfa, Soru-Cevap ve bir soru sayfası gerçek tarayıcıda masaüstü ve telefon boyutunda
    açıldı: yeni derlemenin stil dosyası yükleniyor, yatay taşma yok, konsol hatası yalnız Claude'un bulut ortamının
    engellediği istatistik adresi. Canlıda henüz video yok: `/video/1` 404, bozuk imzalı adres 403. Panelin video
    adresleri Access girişine yönleniyor. Yükleme canlıda denenmedi (panel bu oturumdan canlıda açılamıyor); yerelde
    masaüstü ve telefon boyutunda denetlendi (tarayıcı testleri dahil). Gerçek telefonda denenmesi Sonraya
    kalanlar'da.
- **Logonun solundaki animasyon (12 Aralık 2026 23.31, `44b7c71`, derleme `05d9022b`):** depo sahibinin hazırladığı
  taslak animasyon (tahtanın yanındaki çizgi karakter) logonun solunda, yerinde durur. Yüzü değiştirilmedi; arka planı
  saydam yapıldı, 176 piksele küçültüldü (WebP, 68 KB). Sayfa açılınca iki tur (4 saniye) oynayıp başparmak karesinde
  durur; üstüne gelince ya da dokununca yeniden oynar; hareketi azaltmayı seçenler ilk kareyi görür. Telefonda 44–56
  piksel; 360 pikselden dar ekranlarda ve 961–1199 piksel (imza logosuyla 1249) arasında gizlenir. Panelde **Ayarlar →
  Görünüm** (açma, kapama, dosya değiştirme, sitenin kendi animasyonuna dönüş).
  - **Canlı veritabanı:** değişiklik gerekmedi. Canlıdaki Görünüm kaydında (Adaçayı teması, yazı logosu) animasyonun
    alanları yok; eksik alanlar varsayılanla dolar, animasyon açık gelir.
  - **KVKK:** yeni kişisel veri toplanmıyor. Metin değişmedi.
  - **Gönderim:** canlıda süren yayın yoktu.
  - **Denetim (23.34):** ana sayfa, Hakkımda ve Soru-Cevap gerçek tarayıcıda masaüstü (1440) ve telefon (412)
    boyutunda açıldı: yeni derlemenin stil dosyası yükleniyor; animasyon logonun solunda, masaüstünde 88, telefonda 56
    piksel; yatay taşma yok. İki turdan sonra başparmak karesinde duruyor; üstüne gelince ve dokununca yeniden oynuyor.
    "Hareketi azalt" ayarında ilk kare görünüyor; 1100 piksel genişlikte gizli. İki dosya 200 dönüyor (`image/webp`,
    67.798 ve 8.332 bayt, bir yıllık değişmez önbellek). Konsol hatası yalnız Claude'un bulut ortamının engellediği
    istatistik adresi. Yalnız Chromium'da denendi; Safari ve Firefox Sonraya kalanlar'da.
- **Ses ile cevap ve tarayıcıda kayıt (13 Aralık 2026 03.53, `f2e6f51`, derleme `fed9f915`):** hoca Soru-Cevap'ta bir
  soruyu ses kaydıyla da cevaplar. Soru ekranındaki **Ses ya da video ekle** düğmesi seçenekleri açar: video ya da ses
  kaydı için cihazdan dosya seçmek ya da kamerayla, mikrofonla orada kaydetmek; kayıt yüklenmeden önce dinlenir ya da
  izlenir. Bir soruya bir cevap dosyası eklenir (video ya da ses kaydı); dosya varken düğme pasif görünür, basılınca
  uyarı verir. Ses kaydı tarayıcıda AAC'li M4A'ya çevrilir, en çok 10 dakikadır, kapalı `kadirbasar-uploads` kovasına
  yüklenir ve `/ses/<id>` adresinden sunulur. **Öğrenciler → Cevap videoları** sayfasının adı **Cevap dosyaları** oldu
  (videolar ve ses kayıtları birlikte). Soru kartının altına ikinci satır geldi: site adı, cevabın yayınlandığı gün ve
  cevabın türü (Cevaplandı, Sesli Cevaplandı, Videolu Cevaplandı); ilk satırdaki "Fotoğraflı" büyük harfle başlar.
  Sorulduğu gün **Ayarlar → Soru alma**dan gizlenebilir; etiketler **Sayfa metinleri → Soru-Cevap**ta (depo sahibinin
  kararları, 13 Aralık).
  - **Göç (03.52):** `0009_ses_cevap.sql` canlı veritabanına koddan önce uygulandı; `answer_audios` tablosu ve üç
    dizini denetlendi, tablo boş.
  - **Canlı veritabanı:** başka değişiklik gerekmedi. Soru alma ve Soru-Cevap ayarlarının yeni alanları kayıtlı
    değil; eksik alanlar varsayılanla dolar (sorulduğu gün görünür, etiketler yukarıdaki gibi).
  - **Ayarlar:** yeni bağ, gizli değer ya da ortam değişkeni yok; R2 kovaları herkese kapalı kaldı, Workers Paid'e
    geçilmedi. Kamera ve mikrofon izni yalnız panelin soru ekranında açılır (Access arkasında); sitenin diğer
    sayfalarında kapalıdır.
  - **KVKK:** ziyaretçilerden yeni kişisel veri toplanmıyor. Ses kaydı hocanın içeriğidir; kayıt hocanın tarayıcısında
    yapılır, yalnız yüklenen dosya saklanır, dosyanın konum gibi üst bilgileri yüklemeden önce atılır. Metin
    değişmedi.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
  - **Denetim (03.53):** ana sayfa, Soru-Cevap ve bir soru sayfası gerçek tarayıcıda masaüstü (1440) ve telefon (412)
    boyutunda açıldı: yeni derlemenin stil dosyası yükleniyor, yatay taşma yok; yayındaki sorunun kartında iki satır
    doğru (soran, sorduğu gün, Fotoğraflı; site adı, cevabın günü, Cevaplandı). Konsol hatası yalnız Claude'un bulut
    ortamının engellediği istatistik adresi. Canlıda henüz ses kaydı yok: `/ses/999999` 404, bozuk imzalı adres 403.
    Sitenin sayfalarında kamera ve mikrofon izni kapalı (`camera=()`, `microphone=()`), `media-src 'self'`. Panelin
    Cevap dosyaları sayfası Access girişine yönleniyor. Yükleme ve tarayıcıda kayıt canlıda denenmedi (panel bu
    oturumdan canlıda açılamıyor); yerelde masaüstü ve telefon boyutunda denetlendi (tarayıcı testleri dahil). Gerçek
    telefonda denenmesi Sonraya kalanlar'da.
- **Cevaplara yorum (13 Aralık 2026 16.52, `93e73f8`, derleme `9aa7cdbb`):** ziyaretçiler yayındaki bir sorunun cevabına
  üye olmadan yorum, yorumlara da cevap yazar (iki düzey; cevaba cevap yazılmaz). Yorumda yazı (en çok 1000 karakter),
  en çok bir fotoğraf ve takma ad olur. Her yorum ve cevap hocanın onayıyla yayınlanır; yazan kişi takip bağlantısıyla
  izler ve kendisi silebilir. Hoca yorumlara yazıyla ve bir dosyayla (video ya da ses kaydı) cevap verir. Panelde
  **Öğrenciler → Yorumlar**; ayarlar **Ayarlar → Yorumlar**'da (form açık, günde cihaz başına 5, bağlantı başına 30
  yorum, yeni yorumda e-posta), yazılar **Sayfa metinleri → Soru-Cevap**'ta (depo sahibinin kararları, 13 Aralık).
  - **Göç (16.51):** `0010_yorumlar.sql` canlı veritabanına koddan önce uygulandı; `question_comments` ve
    `comment_images` tabloları, cevap dosyalarının ve giden postanın yeni `comment_id` sütunları ve dizinleri
    denetlendi, yeni tablolar boş.
  - **Canlı veritabanı:** Yorumlar ayarı ve Soru-Cevap metinlerinin yeni alanları kayıtlı değil; eksik alanlar
    varsayılanla dolar (yorum formu açık, sınırlar 5 ve 30, e-posta açık, yazılar koddaki gibi).
  - **Ayarlar:** yeni bağ, gizli değer ya da ortam değişkeni yok; R2 kovaları herkese kapalı kaldı, Workers Paid'e
    geçilmedi. Yorum fotoğrafları kapalı `kadirbasar-uploads` kovasında durur; Worker yalnız yorum, sorusu ve (cevapsa)
    bağlı olduğu yorum yayındayken herkese sunar.
  - **KVKK (16.52):** canlıdaki metne yorum paragrafları eklendi: toplanan veri (yorum metni, takma ad, fotoğraf;
    cihaz ve bağlantı özeti 30 gün), amaç ve hukuki sebep (inceleme ve cevap için meşru menfaat, yayın için açık rıza;
    formda onay kutusu var), saklama (onay bekleyen ve yayınlanmayan yorumlar 90 gün), tarayıcıdaki takip kaydı ve
    başvuru. Son güncelleme tarihi 13 Aralık 2026. Başvuru adresi canlıdaki gibi kaldı, metnin geri kalanı koddaki
    varsayılanla aynı. Panelden kaydedilmiş gibi yazıldı: sürüm koşullu ve **İşlem kaydı**'nda "kurulum" adıyla.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
  - **Denetim (16.53):** ana sayfa, Soru-Cevap, bir soru sayfası, yorum formu, yorum takibi ve KVKK sayfası gerçek
    tarayıcıda masaüstü (1440) ve telefon (412) boyutunda açıldı: hepsi 200, yeni derlemenin stil dosyası yükleniyor,
    yatay taşma yok. Soru sayfasında Yorumlar bölümü, **Yorum yaz** düğmesi ve "Henüz yorum yok." görünüyor. Yorum formu
    ve takip sayfası arama motorlarına kapalı ve önbelleğe alınmıyor (`noindex`, `no-store`); KVKK sayfası yeni metni ve
    tarihi gösteriyor. Konsol hatası yalnız Claude'un bulut ortamının engellediği istatistik ve Turnstile adresleri.
    Canlıda henüz yorum yok: `/yorum-gorseli/999999` 404, bozuk imzalı adres 403. Panelin yorum adresleri Access
    girişine yönleniyor. Yorum gönderme ve onay canlıda denenmedi (Turnstile bu ortamdan çözülemiyor, panel bu oturumdan
    canlıda açılamıyor); yerelde masaüstü ve telefon boyutunda denetlendi (tarayıcı testleri dahil). Gerçek telefonda
    denenmesi Sonraya kalanlar'da.
- **Ortalı üst bölüm ve panelde kaydırma (13 Aralık 2026 17.41, `d014d15`, derleme `ab9ec84e`):** depo sahibinin
  bildirimi ve isteği (13 Aralık, ekran görüntüsüyle).
  - **Panel:** telefonda menü açıkken parmak menünün üstündeyse sayfa kaymıyordu. Bilgisayarda da menü ekrana
    sığdığında, fare menünün üstündeyken tekerlek sayfayı kaydırmıyordu. Nedeni yan menüdeki
    `overscroll-behavior: contain` idi; kural kaldırıldı, telefonda menünün kendi kaydırması yok.
  - **Üst bölüm:** 960 piksel ve altında solda animasyon, ortada logo, sağda menü düğmesi; logo animasyon kapalıyken
    de ortada. Animasyon artık 360 pikselden dar telefonlarda da görünür; yaklaşık 345 pikselden dar ekranlarda logo
    aynı oranla küçülür. Masaüstü değişmedi.
  - **Canlı veritabanı ve ayarlar:** değişiklik gerekmedi, göç yok.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
  - **Denetim (17.41–17.44):** ana sayfa, Soru-Cevap, bir soru sayfası, yorum formu, Hakkımda ve Yayınlar gerçek
    tarayıcıda masaüstü (1440) ve telefon (412) boyutunda açıldı: hepsi 200, yeni stil dosyası yükleniyor, yatay
    taşma yok. Konsol hatası yalnız Claude'un bulut ortamının engellediği istatistik ve Turnstile adresleri. Üst bölüm
    320–960 piksel arasında 10 genişlikte ölçüldü: logo tam ortada, animasyon ve menü düğmesi kenarlarda, taşma yok.
    Masaüstünde 1024 pikselde animasyon gizli, 1280 ve 1440'ta görünüyor. Panelin yeni stil dosyası yayında: yan
    menüde kaydırmayı tutan kural yok. Panel Access girişine yönleniyor; panelde kaydırma canlıda denenmedi (panel bu
    oturumdan açılamıyor), yerelde tarayıcı testleriyle telefonda ve masaüstünde denetlendi.
- **Güvenlik denetiminin bulguları (13 Aralık 2026 18.56, `0d7280d`, derleme `857195e0`):** depo sahibinin bağımsız
  bir hesaba yaptırdığı güvenlik denetiminin (`c67fd97` üzerinde) doğrulanan altı bulgusu düzeltildi (depo sahibinin
  isteği, 13 Aralık).
  - **Açık yönlendirme:** `kadirbasar.com//ornek.com/` gibi bir adres `//ornek.com`'a, yani başka bir siteye
    yönlendiriyordu (canlıda görüldü). Yönlendirme artık aynı sitede kalır (`/ornek.com`).
  - **Bozuk adres:** `/medya/%FF` gibi bozuk yüzde kodlamalı adresler 500 veriyordu (canlıda görüldü); artık 404.
  - **İki adımlı doğrulama:** aynı anda gönderilen çok sayıda yanlış kod beş deneme sınırını aşabiliyordu (yerelde 20
    eşzamanlı kodun hepsi denendi). Deneme hakkı artık kod denetlenmeden önce ayrılır; ilk kurulumdaki kod da aynı
    kurala bağlı. Canlıda başarısız deneme ya da kilitli hesap yoktu.
  - **Soru fotoğrafları:** yayından kalkan ya da silinen soru fotoğrafı kenar önbelleğinde günlerce açık kalabiliyordu
    (`/medya` görselleri bir yıllık önbellekteydi; canlıda bir video kapağının kopyası yaklaşık 4 günlüktü). Artık soru
    ve çözüm fotoğrafları kenar önbelleğine yazılmaz, tarayıcıda en çok bir saat kalır.
  - **Günlük sınırlar:** soru ve yorum sınırları satırların kendisinden sayıldığı için takip bağlantısıyla silinen
    gönderim sınırdan düşüyordu. Sınırlar artık gönderim kaydından sayılır (göç `0011`); soru ve yorum satırlarına cihaz
    ve bağlantı özeti yazılmaz.
  - **Gövde boyutu:** Content-Length bildirmeyen (parçalı) gönderimlerde form ve JSON gövdeleri sınırsız okunuyordu;
    artık okunurken sayılır, sınır aşılınca 413 döner.
  - **Göç (18.54):** `0011_gonderim_kaydi.sql` canlı veritabanına koddan önce uygulandı; `submission_log` tablosu ve
    üç dizini denetlendi. Son 24 saatte gelen bir yorumun özetleri kayda taşındı; o süre içinde özetli soru yoktu.
  - **KVKK:** metin değişmedi. Özetlerin amacı (kötüye kullanımı önleme, günlük sınır) ve en çok 30 günlük süresi aynı;
    yeni kişisel veri yok, soru ve yorum satırlarında artık özet tutulmuyor (eski satırlardakiler 30 günde boşalır).
  - **Ayarlar:** yeni bağ, gizli değer ya da ortam değişkeni yok; R2 kovaları herkese kapalı kaldı.
  - **Gönderim (18.55):** canlıda süren ya da planlı yayın yoktu.
  - **Denetim (18.56–18.57):** `//example.com/`, `///example.com//` ve `//example.com/yol/?a=1` aynı sitede kalıyor
    (301, `/example.com`, `/example.com/yol?a=1`); `/yayinlar/` → `/yayinlar`. `/medya/%FF` ve `/medya/a%C3` 404
    (sonu yarım kalan `%A` gibi kodlamaları Cloudflare Worker'a ulaşmadan 400 ile reddediyor). Yayındaki soru
    fotoğrafı `public, max-age=3600` ile ve kenar önbelleğinden değil, depodan geliyor (iki istekte de önbellek başlığı
    yok). Content-Length'siz 8,8 KB'lık gövde `/api/sorular/durum`'da 413, küçük istek 200. Ana sayfa, Soru-Cevap,
    Kendini Dene, KVKK, Hakkımda, Soru sor ve Sorularım 200; yeni derlemenin betik dosyası yükleniyor. Soru takibi ve
    yorum takibi bozuk bağlantıyla (`#%FF`) gerçek tarayıcıda masaüstü (1440) ve telefon (412) boyutunda açıldı: betik
    hatası yok, takip alanı boş geliyor, yatay taşma yok. Konsol hatası yalnız Claude'un bulut ortamının engellediği
    istatistik adresi. İki adımlı doğrulama ve günlük sınırlar canlıda denenmedi (panel bu oturumdan açılamıyor,
    Turnstile çözülemiyor); yerelde testlerle denetlendi.
- **Faz 1, küçük sağlamlaştırmalar (13 Aralık 2026):** ikinci güvenlik incelemesinin değerlendirmesinden çıkan ilk
  faz ([DEVIR.md](DEVIR.md)).
  - **Tema önizlemesi:** "Önizlemeyi kapat" bağlantısı bulunamayan sayfada da sitede kalır.
  - **Sohbet takma adları:** harfler yalnız Latin alfabesinden (Türkçe harfler dahil); başka alfabelerin benzer
    harfleriyle hocanın ya da sitenin adı taklit edilemez.
  - **Onay kuyruğu:** bir cihazın en çok 3 mesajı onay bekler; tek kişi kuyruğu dolduramaz.
  - **Yeni soru e-postası:** kuyrukta soruya bağlı; soran kişi sorusunu silince gönderilmemiş e-posta da silinir.
  - **Canlı veritabanı ve ayarlar:** değişiklik ve göç yok.
  - **Yayın:** `acd43d2`, derleme `846e33fc` başarılı (22.10). Canlıda denendi: bulunamayan sayfada (`//example.com`
    ve tema önizlemesi) kapatma bağlantısı `/example.com`, yani sitenin kendi adresi.
- **Faz 2, deneme sınavında sonucun zamanı (13 Aralık 2026):** depo sahibinin onayladığı öneri ([DEVIR.md](DEVIR.md)).
  Kategoride **Sonuçların açılacağı zaman** (Kendini Dene → Kategoriler); boşsa sonuç sınav bitince görünür.
  - **Göç `0012`** (`quiz_categories.results_at`, boş değerli tek sütun) canlı veritabanına koddan önce uygulandı
    (22.19); iki kategoride de değer boş, yani davranış değişmedi.
  - **Canlı içerik:** değiştirilmedi. Kendini Dene yazılarının canlıda kayıtlı bir kopyası yok (varsayılanlar
    kullanılıyor): sınavın giriş yazısındaki "Cevapların ve sonucun sınavı bitirince görünür." cümlesi ayrı bir
    yazıya taşındı (**Sayfa metinleri → Kendini Dene**), görünüş aynı kaldı.
  - **Yayın:** `b7a8f15`, derleme `c62cedfb` başarılı (22.26). Canlıda denendi: ana sayfa, Kendini Dene ve kategori
    sayfası açılıyor, sayfa yeni betiği yüklüyor; iki kategoride `results_at` boş.
- **Faz 3, kaynak tüketimi sınırları (13 Aralık 2026):** ikinci güvenlik incelemesinin iki bulgusu ([DEVIR.md](DEVIR.md)).
  - **Oylar:** oy vermek, değiştirmek ve geri almak günde sınırlı (tarayıcı başına 100, bağlantı başına 600, bütün
    sitede 3000); oy değişince yalnız sorunun sayfası önbellekten silinir, listeler en geç 2 dakikada tazelenir.
  - **Ziyaretçi fotoğrafları:** soru ve yorum fotoğraflarına ayrılan alan (2000 MB) ve bütün ziyaretçilerin günlük
    sınırı (200 MB), **Ayarlar → Soru alma**; panelde **Cevap dosyaları**nın depo kutusu ziyaretçi fotoğraflarını
    ayrılan alanla birlikte gösterir. Canlıda bu ayarlar varsayılan değerleriyle gelir (panelden kaydedilmedi).
  - **Göç `0013`** (`vote_counts`, `visitor_photo_bytes` ve dört tetikleyici) canlı veritabanına koddan önce
    uygulandı (22.40). Ziyaretçi fotoğraflarının toplamı var olan fotoğraflardan başlatıldı: 438.253 bayt, fotoğrafların
    gerçek toplamıyla aynı (bugünün satırı 148.709 bayt).
  - **Yayın:** `78b7c7a`, derleme `7a9a6b69` başarılı (23.00). Canlıda denendi: menüdeki bütün sayfalar ve bir soru
    sayfası açılıyor; yayından sonra ziyaretçi fotoğraflarının toplamı gerçek toplamla aynı (438.253 bayt).
  - **Canlı içerik:** değiştirilmedi.
- **Ders notları (16 Aralık 2026 16.44, `ff52a03`, derleme `101dafea`):** depo sahibinin 10 Aralık'taki isteği. Hocanın
  ders notları sitede spiral defter görünümünde, el yazısıyla okunur; indirme, kopyalama ve yazdırma kapalı. Hoca notu
  panelde yazar ya da Word'den yapıştırır (**Ders notları → Notlar**, **Kategoriler**); yazılar ve "Google'da görünsün"
  ayarı **Sayfa metinleri → Ders notları**nda. Kurallar [MIMARI.md](MIMARI.md) "Ders notları" bölümünde.
  - **Göç `0014`** (`note_categories`, `notes` ve bir dizin) canlı veritabanına koddan önce uygulandı (16.42). Öncesinde
    açık yayın yoktu.
  - **Canlı içerik ve ayarlar:** yayında değiştirilmedi. Not yokken menüde Ders Notları bağlantısı ve ana sayfadaki şerit
    görünmez, `/ders-notlari` boş hâliyle açılır ve arama motorlarına kapalıdır; ilk not yayınlanınca üçü de kendiliğinden
    gelir. Sayfaların Google'da görünmesi varsayılan olarak açık (ayar panelden kaydedilmedi).
  - **KVKK metni:** değişmedi; ders notları ziyaretçiden veri toplamaz.
  - **Logonun solundaki animasyon:** menüde yedi bağlantı varken (Kendini Dene ve Ders Notları ikisi birden) masaüstünde
    1209 piksele (imza logosuyla 1259) kadar gizlenir, menü bağlantılarının arası daraldı.
  - **Yayından sonra denendi:** ana sayfa, Ders Notları, Kendini Dene ve site haritası açılıyor; menüde altı bağlantı,
    site haritasında ders notları yok, bulunamayan not adresi 404. Masaüstü (1280) ve telefon (Pixel 7) boyutunda
    gerçek tarayıcıda açıldı; konsol hatası yalnız Claude'un bulut ortamının engellediği istatistik adresi.
  - **Örnek içerik (20.34):** depo sahibinin isteğiyle ("Bu kısma demo bir şey ekle") yerel demodaki örnekler
    (`seed/ders-notlari.json`) canlıya aktarıldı: "Sözcükte anlam" (2 not), "Paragraf" (1 not, demo için çizilmiş bir
    şema) ve "Yazım kuralları" (1 not) kategorileri. Notlar panelin temizleyicisinden geçti; şema `kadirbasar-media`
    kovasında `ders-notlari/` altında. Kayıtlar panelden girilmiş gibidir: **İşlem kaydı**'nda "kurulum" adıyla 7 satır.
    Aktarım önce boş bir yerel kopyada denendi. Canlıda menüde yedi bağlantı var, ana sayfadaki şerit ikiye bölündü
    (Kendini Dene ve Ders notları), dört not ve site haritası açılıyor (sitenin kendi dosyalarında hata yok). Bu
    örnekler 22 Aralık'ta depo sahibinin onayıyla silindi (aşağıda "Örneklerin silinmesi").
  - **Denenmeyen:** Word'den yapıştırma yalnız Chromium'da, Word'ün panoya yazdığı örnek bir içerikle denendi. Hoca
    gerçek bir notu Word'den (Windows ya da Mac) bir kez yapıştırıp sitede görmeli (aşağıda Sonraya kalanlar).
- **Faz 5, kesin hatalar (16 Aralık 2026 21.07, `4c88df6`, derleme `ea2a09db`):** ikinci hesabın test kampanyasından
  ([DEVIR.md](DEVIR.md)); yedi bulgunun yedisi de koddan doğrulandıktan sonra düzeltildi.
  - **Arama:** uzun sözcükle arama 500 vermez (sitede ve paneldeki bütün listelerde).
  - **Canlı yayın:** boş "Başlangıç" kaydedilmez, "Bu alan zorunlu." uyarısı çıkar. Listenin açıklaması YouTube anahtarı
    yokken yayının **Yayını bitir** ile bitirildiğini söyler.
  - **Ayarlar:** bir formun etiketi başka formun kutusunu değiştirmez.
  - **Soru cevabı:** videonun başlangıç zamanı en çok 99:59:59, süresi girilmiş videonun içinde olmalı.
  - **Özet metni:** kartlardaki özet, sayfa açıklaması ve arama metni sayfadaki yazıyla aynı. Yayındaki eski soruların
    arama metni, soru panelde yeniden kaydedilince yenilenir (canlı veriye dokunulmadı).
  - **Panel:** olmayan adres ve silinmiş kaydın adresi panelin içinde, menüsüyle açılır. Kendini Dene istatistiğinde
    yazılı soru için doğru yazı.
  - **Göç ve canlı içerik:** göç yok; canlı içerik ve ayarlar değişmedi. Öncesinde açık yayın yoktu; canlıda başlangıcı
    sınırı aşan ya da videonun süresini geçen kayıt yoktu.
  - **Yayından sonra denendi:** 60 `a`, 25 `ş` ve 60 işaretle arama 200 (canlıda yayında bir soru var; eskiden 500
    dönüyordu); ana sayfa, Soru-Cevap, Ders Notları, Kendini Dene, Yayınlar, Videolar, Canlı yayın ve site haritası
    açılıyor. Panel bu oturumdan açılamadığı için panel değişiklikleri canlıda denenmedi; yerelde testlerle ve masaüstü
    ile telefon boyutunda gerçek tarayıcıda denetlendi.
- **Faz 6, sınırların eşzamanlılığı (16 Aralık 2026 21.46, `dfb2b3f`, derleme `55834291`):** ikinci hesabın test
  kampanyasından ([DEVIR.md](DEVIR.md)); dört bulgunun dördü de bugünkü kodda doğrulandı. 1. ve 3. maddeler ile 4.
  maddenin ilk yarısı düzeltildi; 2. madde (çerezsiz gönderimde cihaz sınırı) ve sohbet sınırının panelden
  ayarlanması 22 Aralık'ta yapıldı (aşağıda "Faz 6'nın kalanı").
  - **Formlar:** aynı anda gönderilen sorular, yorumlar ve iletişim mesajları günlük sınırları ve ziyaretçi
    fotoğraflarının alanını birlikte aşamaz. Reddedilen gönderim hangi sınıra takıldığını söyler, fotoğrafları hemen
    silinir; e-posta ve gönderim kaydı yalnız yazılan gönderim için oluşur.
  - **Oylar:** aynı açık soru oylarının günlük sayaçlarında da vardı (bulgu listesinde yoktu, doğrularken bulundu);
    aynı yolla kapatıldı.
  - **Depo:** aynı anda başlayan video ve ses yüklemeleri depodaki boş yeri birlikte aşamaz.
  - **Canlı sohbet:** bağlantı sınırı dolunca izleyici nedenini görür (aynı internet bağlantısından çok kişi ya da aynı
    tarayıcıda çok sekme); sohbet saniyede bir yerine 30 saniye ile 5 dakika arasında bir yeniden denenir.
  - **Göç ve canlı içerik:** göç yok; canlı içerik ve ayarlar değişmedi. Öncesinde açık yayın yoktu.
  - **Yayından sonra denendi:** ana sayfa, Soru-Cevap, Soru sor, İletişim, Canlı yayın, Ders Notları, Kendini Dene,
    Yayınlar, Videolar ve site haritası açılıyor; canlıdaki sohbet betiği yeni sürüm (yeni uyarı yazısını içeriyor).
    Canlı formlara gönderim yapılmadı (gerçek kayıt ve e-posta oluşturur); eşzamanlılık yerelde testlerle denetlendi
    (aynı testler eski kodda sınırın aşıldığını gösteriyor).
- **Faz 8, küçük arayüz ve erişilebilirlik (17 Aralık 2026 09.44, `b7d8deb`, derleme `dba2fc45`):** ikinci hesabın
  test kampanyasından ([DEVIR.md](DEVIR.md)); yedi maddenin hepsi önce bugünkü kodda doğrulandı.
  - **Formlar:** bot doğrulama kutusu yüklenmezse (ör. bir reklam engelleyici yüzünden) form bunu söyler. Takip
    sayfası adresteki `#` değişince yeni kodu açar; kutu boş gönderilince "yapıştır" denir.
  - **Erişilebilirlik:** sayfalarda başlık sırası atlanmaz (yazılardaki ara başlıklar bulunduğu yerin düzeyinden
    başlar; liste sayfalarında görünmez bir ara başlık var); panelde adı olmayan alanlara ad verildi. Görünüş değişmedi.
  - **Panel:** kitabın satın alma bağlantılarındaki hataların hepsi birden yazılır; Canlı sohbet ekranı bağlanamayınca
    nedenini yazar (internet yok, bağlantı engelli ya da oturum bitti); biten yayının durumu geri çevrilemez; soru
    listesinin sekme sayıları aramaya uyar.
  - **Cevap dosyaları:** zaten küçük olan video yeniden kodlanmadan yüklenir (üst bilgileri yine atılır); cevapta
    YouTube videosu ve yüklenen video birlikteyse başlıklar ayrılır; başlangıç "1:30'dan itibaren" diye yazılır.
  - **Düzeltilmeyenler (gerekçeli):** İşlem kaydında arama kutusu yok (bulgu değil); set silinince soruları için ayrı
    kayıt düşülmez (tek kayıt, tasarım böyle); form damgası süresi içinde yeniden kullanılabilir (canlıda Turnstile
    cevabı tek kullanımlık, sınırlar gönderim kaydından sayılır); cevaplanan sorunun e-posta adresi silinir (KVKK);
    soru fotoğrafı tarayıcıda en çok 1 saat önbellekte kalır; Linux'taki Chromium WAV'ı AAC'ye çeviremez (tarayıcının
    sınırı).
  - **Göç ve canlı içerik:** göç yok; canlı içerik ve ayarlar değişmedi. Öncesinde açık yayın yoktu.
  - **Yayından sonra denendi:** ana sayfa, Soru-Cevap, Soru sor, Soru takibi, Yorum takibi, İletişim, Canlı yayın, Ders
    Notları, Kendini Dene, Yayınlar, Videolar, KVKK ve site haritası açılıyor; canlıdaki site betiği yerel derlemeyle
    aynı; denetlenen sayfalarda başlık sırası atlanmıyor. Canlıda YouTube başlangıçlı bir cevap olmadığı için
    "…'dan itibaren" yazısı yerelde denetlendi. Panel bu oturumdan açılamadığı için panel değişiklikleri canlıda
    denenmedi; yerelde testlerle ve masaüstü ile telefon boyutunda gerçek tarayıcıda denetlendi.
- **Site ayarları (17 Aralık 2026; KVKK kodu `930c6dd`, derleme `db919652`, 10.27):** depo sahibinin 14 Aralık'ta
  onayladığı dört ayar ([DEVIR.md](DEVIR.md), "Onaylanan kararlar"); şartı: ücretsiz olmalı, başka yeri bozmamalı.
  - **CAA (09.52):** `kadirbasar.com`'a API ile sekiz kayıt: `0 issue` ve `0 issuewild`, her biri `letsencrypt.org`,
    `ssl.com`, `sectigo.com` ve `pki.goog; cansignhttpexchanges=yes` için (yukarıdaki DNS tablosunda). Cloudflare kendi
    yetkililerinin (`digicert.com`, `comodoca.com`) kayıtlarını kendiliğinden ekledi: panelde görünmez, dns.google'da
    12 CAA kaydı. DNS kayıtları öncesiyle karşılaştırıldı: MX (`1 smtp.google.com`), SPF, DKIM, DMARC ve `bildirim`
    kayıtları aynı. Site açılıyor, `www` köke 301 ile gidiyor; sunulan sertifika aynı (Google Trust Services, 9 Mart
    2027'ye kadar). Geri almak için bu sekiz kayıt silinir (panelde "Sertifika yetkilileri (Cloudflare Universal SSL),
    17 Aralık 2026" notuyla görünürler; kimlikleri Claude'un çalışma klasöründe).
  - **Test kapısı (09.59):** yukarıda "Yayın: Workers Builds".
  - **DMARC izleme:** bekliyor. API'de DMARC Management'ın yolu yok; depo sahibi panelden açar (aşağıda "Sonraya
    kalanlar").
  - **KVKK:** varsayılan metne Cloudflare'in istek günlüklerinin cümleleri yazıldı: 2. bölümde veri ("Siteyi ziyaret
    ettiğinizde": IP adresi, tarayıcı bilgisi, IP adresinden çıkarılan yaklaşık konum, istenen sayfa), 3. bölümde amaç
    ve hukuki sebep (güvenlik, saldırıların ve hataların takibi; meşru menfaat), 4. bölümde toplama yolu, 5. bölümde
    aktarım (Cloudflare), 6. bölümde süre (en çok 7 gün). 2. bölümdeki "bu bilgiler açık hâliyle saklanmaz" cümlesi
    "sitenin veritabanında" diye daraltıldı: IP adresi günlüklerde açık durur. Metnin tarihi ve onay sürümü 17 Aralık
    2026. Bu teslim test kapısından geçen ilk gönderim: zincir geçti (Vitest 53 dosya, 622 test), yayın yapıldı (sürüm
    `aee5ee86`); gönderimden yayına 6 dakika (2,5 dakikası Cloudflare'in sırası).
  - **KVKK, canlı metin (10.28):** canlıdaki metin (13 Aralık'ta "kurulum" kaydetmişti) başvuru adresi dışında eski
    varsayılanla aynıydı; varsayılandaki değişiklikler aynen uygulandı, sonuç yeni varsayılanla aynı (başvuru adresi
    canlıdaki gibi). Son güncelleme tarihi 17 Aralık 2026. Panelden kaydedilmiş gibi yazıldı: sürüm koşullu ve
    **İşlem kaydı**'nda "kurulum" adıyla (kayıt 204).
  - **Denetim (10.30):** önbellek yenilenince canlı KVKK sayfası masaüstü (1440) ve telefon (412) boyutunda açıldı:
    200, tarih 17 Aralık 2026, yeni cümlelerin hepsi görünüyor, başlık sırası atlanmıyor, yatay taşma yok. Ana sayfa,
    Soru-Cevap ve Canlı yayın 200.
  - **Göç ve canlı içerik:** göç yok; KVKK metni dışında canlı içerik ve ayarlar değişmedi. Gönderimden önce açık yayın
    yoktu.
- **Rehberlik modülü (22 Aralık 2026 01.59, `9b23062`, derleme `a3f14b0f`, 02.03'te yayında):** hocanın 21 Aralık'taki
  isteği. Deneme sınavını bitiren öğrenci hangi konularda eksiği olduğunu ve hocanın o konular için seçtiği içeriği
  (ders notu, video, alıştırma, kitap, bağlantı) görür; çözdüğü bütün denemelerin toplamı `/kendini-dene/rehberlik`
  sayfasındadır ve yalnız kendi tarayıcısında birikir. Panelde **Rehberlik** bölümü, soru girişinde gizli kategori,
  ortak metin, "Kaydet ve yeni soru ekle" ve altı çizili yazı. Hocayla verilen on iki karar [DEVIR.md](DEVIR.md)
  "Rehberlik modülü" bölümünde.
  - **Göç (01.58):** `0015_rehberlik.sql` canlı veritabanına koddan önce uygulandı; yeni dört tablo, iki tablodaki yeni
    sütunlar ve hazır gelen liste (11 ana konu, 71 gizli kategori) denetlendi. Eski kod yeni şemayla sayfaları açmaya
    devam etti. Canlıdaki iki Kendini Dene kategorisi ve 9 sorusu değişmedi.
  - **Denetim (02.06):** on sayfa gerçek tarayıcıda masaüstü (1440) ve telefon (390) boyutunda açıldı: hepsi 200, yeni
    derlemenin dosyaları yükleniyor, yatay taşma ve sayfa hatası yok. Konsol hatası yalnız Claude'un bulut ortamının
    engellediği Turnstile adresi. Toplam analiz sayfası boş hâliyle açılıyor ve arama motorlarına kapalı.
  - **Taslak öneriler (02.07):** hocanın isteğiyle ilk önerileri Claude sitedeki içerikten hazırladı: 5 ana konuya ve 19
    gizli kategoriye 38 öneri (31 video, 4 ders notu, 3 Kendini Dene kategorisi). Panelden eklenmiş gibi yazıldı
    (**İşlem kaydı**'nda "kurulum" adıyla 24 kayıt). Hoca **Rehberlik → Gizli kategoriler**'den düzeltir.
  - **KVKK (02.07):** canlıdaki metne üç cümle eklendi: analizin bilgileri (konu başına doğru, yanlış, boş; tamamlanan
    öneriler) yalnız öğrencinin tarayıcısında saklanır; toplam analiz için ad ve cihaz kimliği olmadan siteye
    gönderilir, sitede saklanmaz; öğrenci bunları nasıl siler. Canlı metin başvuru adresi dışında eski varsayılanla
    aynıydı, şimdi yeni varsayılanla aynı. Son güncelleme tarihi 22 Aralık 2026. Panelden kaydedilmiş gibi yazıldı:
    sürüm koşullu ve **İşlem kaydı**'nda "kurulum" adıyla. 02.08'de canlı sayfada görüldü.
  - **Görünürlük:** canlıda deneme sınavı türünde kategori yok; analiz, hoca bir deneme yayınlayınca görünür.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Takvim (22 Aralık 2026 11.32, `3a385f6`, derleme `ced6e6bc`, 11.35'te yayında):** hocanın 21 Aralık gecesi iletilen
  fikri. Hoca denemeyi, canlı yayını, ders notunu ya da videoyu hangi gün paylaşacağını panelde takvime yazar
  (**Takvim**); ziyaretçi `/takvim` sayfasında ayları ve yılın tamamını, ana sayfada ayın küçük takvimini ve sıradaki
  kayıtları görür. Menüde bağlantısı yoktur. Depo sahibi uyuduğu için ayrıntıları Claude seçti: [DEVIR.md](DEVIR.md)
  "Takvim" bölümünde.
  - **Göç (11.31):** `0016_takvim.sql` canlı veritabanına koddan önce uygulandı; yeni iki tablo, hazır gelen yedi tür
    ve `live_streams.show_on_calendar` sütunu denetlendi. Eski kod yeni şemayla sayfaları açmaya devam etti.
  - **Denetim (11.36):** on iki sayfa gerçek tarayıcıda masaüstü (1440) ve telefon (390) boyutunda açıldı: hepsi 200,
    yeni derlemenin dosyaları yükleniyor, yatay taşma ve sayfa hatası yok. Konsol hatası yalnız Claude'un bulut
    ortamının engellediği Turnstile adresi. Gezilemeyen yıllar (2025, 2029) 404; panelin takvimi Access girişine
    yönleniyor.
  - **Görünürlük:** takvimde kayıt yok, canlı içerik onaysız eklenmez. Ana sayfadaki bölüm, alt bilgideki bağlantı ve
    site haritasındaki satır, hoca bugün ya da sonrası için ilk kaydı girince (ya da bir canlı yayın planlayınca)
    kendiliğinden belirir. Boş takvim sayfası adresiyle açılıyor ve arama motorlarına kapalı.
  - **Canlı içerik ve ayarlar:** değişmedi. KVKK metni değişmedi: takvim kişisel veri toplamaz.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Örnek takvim kaydı (22 Aralık 2026 12.51):** depo sahibi takvimi masaüstünde ve telefonda görmek için örnek bir kayıt
  istedi. Canlıya tek kayıt eklendi: "Örnek kayıt", türü Deneme, 30 Aralık 2026 20.00, yayındaki "Yazım kuralları
  denemesi"ne bağlı. Panelden eklenmiş gibi yazıldı (**İşlem kaydı**'nda "kurulum" adıyla). Ana sayfadaki Takvim bölümü,
  alt bilgideki bağlantı ve site haritasındaki satır bu kayıtla belirdi; iki boyutta canlıda görüldü. Kayıt 30 Aralık'a
  kadar kalacaktı; depo sahibinin onayıyla aynı akşam silindi (aşağıda "Örneklerin silinmesi").
- **Faz 6'nın kalanı (22 Aralık 2026 13.17, `4334971`, derleme `c313be6a`, 13.22'de yayında, göç yok):** depo
  sahibinin aynı gün onayladığı iki madde.
  - **Çerezsiz gönderim:** çerezi gelmeyen soru ve yorumlar aynı internet bağlantısında tek cihaz sayılır; günlük cihaz
    sınırı (soruda 3, yorumda 5) onlara da işler. Aynı ağdaki çerezli ziyaretçiler etkilenmez. Uyarı nedenini söyler,
    çerezlere izin veren ziyaretçi hemen yeniden gönderebilir. Çerezleri kapalı gerçek bir Chromium'da denendi.
  - **Sohbetin ağ sınırı:** aynı internet bağlantısından bir yayının sohbetine kaç kişinin bağlanabileceği panelden
    ayarlanır (**Ayarlar → Canlı sohbet**, 20 ile 500 arasında). Canlıda ilk değerinde: 100. Yük testinde aynı ağdan 500
    bağlantıda bağlantının kabul süresi değişmedi (YAYINA-ALMA, "Kalabalık ağ").
  - **Denetim (13.22):** on iki sayfa gerçek tarayıcıda masaüstü ve telefon boyutunda açıldı: hepsi 200, yatay taşma
    ve sayfa hatası yok; örnek takvim kaydı yerinde. Canlı formlara gönderim yapılmadı (gerçek kayıt ve e-posta
    oluşturur), panel bu oturumdan açılamaz: iki değişiklik testlerle ve yerelde gerçek tarayıcıda denendi. Konsol
    hatası yalnız Claude'un bulut ortamının engellediği Turnstile adresi.
  - **Canlı içerik ve ayarlar:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Gerçek ders notları (22 Aralık 2026; notlar 16.52'de, kod `eeec746`, derleme `75006375`, 16.56'da yayında, göç
  yok):** depo sahibi hocanın konu anlatımı PDF'ini (142 sayfa) verdi ve metin değiştirilmeden ders notlarına
  aktarılmasını istedi.
  - **Eklenen:** 9 kategori (Sözcükte anlam, Cümlede anlam, Paragrafta anlam, Yapı bilgisi, Sözcük türleri, Cümle
    bilgisi, Ses bilgisi, Yazım kuralları, Noktalama işaretleri) ve 60 not, hepsi yayında; `MEDIA` kovasına 2 resim.
    Panelden eklenmiş gibi, tek işlemde yazıldı (**İşlem kaydı**'nda "kurulum" adıyla 69 satır) ve geri okunup yerel
    kopyayla karşılaştırıldı: fark yok. PDF ve notların metni depoya girmedi (depo herkese açık).
  - **Aktarımın kuralları:** hocanın sözlerine ve yazımına dokunulmadı. PDF'teki öğrenci yorumları ve işaretleri,
    kapak, sayfa başlıkları ve numaraları ile dış bağlantılar alınmadı. Depo sahibinin isteğiyle önemli yerler
    vurgulandı ve kalın yazıldı. Not özetleri ve kategori açıklamaları Claude'un yazısıdır. Aktarırken görülen yazım ve
    bilgi hataları düzeltilmedi; sayfa sayfa listesi depo sahibine dosya olarak verildi, karar hocanın.
  - **Koddaki değişiklik:** uzun notlarda görülen sayfa sonu kusurları giderildi. Başlık, tablonun başlık satırı ve
    notun sonundaki bağlantılar sayfada tek başına kalmaz; İçindekiler'de notun adı ile açıklaması ayrı sayfalara
    düşmez; geniş tablo sayfaya sığana kadar üç kademede küçülür; ekin başındaki çizgi satır sonunda ekinden ayrılmaz.
    Sayfa parmakla büyütülmüşken kaydırmak sayfayı çevirmez. Kayıtlı metinler değişmedi.
  - **Denetim (16.57):** canlıdaki 64 not sayfasının hepsi 200 ve yerel kopyayla aynı (örnek notun kendi resminin adı
    dışında); İçindekiler'de 64 bağlantı doğru sırada, site haritasında 65 ders notu adresi var. 60 not canlıda gerçek
    Chromium'da masaüstü (1280) ve telefon (390) boyutunda açıldı: taşan yazı ya da sayfa sonunda tek kalan başlık
    yok. Safari, Firefox ve gerçek telefon denenmedi.
  - **Örnek notlar** (3 kategori, 4 not) o gün durdu; aynı akşam silindi (aşağıda "Örneklerin silinmesi").
  - **Canlı ayarlar:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Ders notları tek kitap (22 Aralık 2026, `65bff85`, derleme `b59c2788`, 18.58'de yayında, göç yok):** depo sahibinin
  düzeltmesi: notlar ayrı parçalar değil, peş peşe akan tek bir kitaptır.
  - **Davranış:** bir konunun son sayfası çevrilince sıradaki konu gelir; sayfa numarası kitap boyunca artar. Konuların
    listesi ve sayfa numaraları İçindekiler'dedir, kitabın her yerinden **İçindekiler** düğmesiyle dönülür. Konu
    sonundaki bağlantılar kalktı. Notların adresleri ve paneldeki kayıtlar değişmedi.
  - **Yeni ayar:** **Sayfa metinleri → Ders notları**nda konuların kısa açıklamasını İçindekiler'de göstermek; kapalı
    gelir.
  - **Denetim (canlıda, gerçek Chromium):** masaüstünde (1280) 343, telefonda (390) 456 sayfa; konudan konuya geçiş,
    İçindekiler'e dönüş, geri düğmesi ve kitabın sonu doğru, sayfa hatası yok. Kitabın metni tek istekte gelir (109 kB),
    kenarda 24 saat saklanır; günlükte işlemci süresi yeni açılan Worker'da 18–26 ms, hata yok. Safari, Firefox ve
    gerçek telefon denenmedi.
  - **Canlı içerik ve ayarlar:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Örneklerin silinmesi (22 Aralık 2026 20.49):** depo sahibinin onayıyla canlıdaki örnekler tek işlemde silindi: 4
  ders notu, 3 not kategorisi ve takvimdeki "Örnek kayıt" (**İşlem kaydı**'nda "kurulum" adıyla 12 satır). Önce onlara
  bağlı dört taslak rehberlik önerisi karşılığı olan yeni notlara bağlandı; 38 önerinin hepsi yerinde. Örnek notun
  şeması `MEDIA` kovasından da silindi. Geriye 60 not ve 9 kategori kaldı. Takvimde kayıt kalmadığı için ana sayfadaki
  bölüm, alt bilgideki bağlantı ve site haritasındaki satır kendiliğinden kalktı; hoca ilk kaydını girince geri gelir.
- **Alıştırmanın sonuç ekranı (22 Aralık 2026, `4e6b88a`, derleme `2726feea`, 21.19'da yayında, göç yok):** depo
  sahibinin isteği: denemeyi bitiren öğrenci istatistiğini görsün.
  - **Davranış:** son sorudan sonra doğru, yanlış ve boş sayısı, başarı yüzdesi, herkesin ortalaması ve yanlışların
    doğruları görünür. Bütün alıştırmalarda geçerlidir; ortalama yalnız istatistiği açık, doğrular yalnız doğru cevabı
    gösteren kategoride çıkar. Deneme sınavının sonucu değişmedi. Sonraki sorunun görseli önceden iner.
  - **Yeni yazılar:** **Sayfa metinleri → Kendini Dene**'de "Senin başarın", "Herkesin ortalaması", ortalamanın notu ve
    "Yanlışlarının doğruları"; canlıda varsayılan hâlleriyle.
  - **Denetim (canlıda, gerçek Chromium, masaüstü ve telefon):** sonuç, tarayıcıya konan cevaplarla açıldı; sayılar,
    yüzdeler ve doğrular doğru, taşma ve sayfa hatası yok. İstek hiçbir şey yazmaz: canlıdaki cevap sayısı (14)
    değişmedi. Günlükte işlemci süresi 7–16 ms.
  - **Canlı içerik:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Alıştırma baştan açılır (23 Aralık 2026, `87c72ff` ve `bad1f8a`, derleme `c1967ed5`, 01.53'te yayında, göç yok):**
  çok bölümlü "Yazım yanlışları" denemesine hazırlık.
  - **Davranış:** alıştırma ilk açılınca sayfa kendiliğinden soruya kaymaz, bölümün adı ve açıklaması görünür; bitirilmiş
    deneme sınavının sayfası da baştan açılır. Kendini Dene sayfasındaki kartta kategorinin kısa açıklamasının yalnız
    ilk satırı görünür, tamamı kategorinin sayfasındadır.
  - **Denetim (canlıda, gerçek Chromium, masaüstü ve telefon):** liste ve iki alıştırma sayfası en baştan açılıyor,
    başlık görünüyor, taşma ve sayfa hatası yok.
  - **Canlı içerik ve ayarlar:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Site taramasından kalanlar (23 Aralık 2026, `97931c1`, derleme `9c71d944`, 02.14'te yayında, göç yok; yazı
  tiplerinin son hâli `f90552a`, derleme `dd04ce63`, 02.31'de yayında):** depo sahibinin 9 Aralık'ta istediği taramanın
  onayladığı küçük düzeltmeleri.
  - **Yazı tipleri:** metnin yazı tipi sayfa başında istenir; inene kadar görünen yedek onunla aynı genişliğe
    ölçeklenir. Yavaş ağda sayfa kaymaz. İlk gönderim dört dosyayı da önceden istiyordu; canlıda ölçülünce KVKK
    metninde küçük bir kayma (0,076) kaldığı görüldü, yalnız ana dosya bırakıldı.
  - **Paylaşım görseli:** bağlantı WhatsApp, Instagram ya da X'te paylaşılınca görsel görünür. Kendi görseli olmayan
    sayfalarda ana sayfadaki fotoğraf kullanılır; başka bir görsel **Ayarlar → Görünüm → Paylaşım görseli**nden
    yüklenir. Canlıda yüklenmiş paylaşım görseli yok.
  - **Video başlıkları:** aynı adlı dersler sekmede ve arama sonuçlarında seriyle ayrılır; sayfadaki başlık değişmedi.
  - **Erişilebilirlik:** duyuru şeridi ekran okuyucuda adı olan bir bölgedir; yazı logosunun adı görünen yazıdır.
  - **Panel:** kapaklar, ana sayfa ile Hakkımda fotoğrafı ve paylaşım görseli yüklenmeden önce tarayıcıda küçültülür (uzun
    kenar en çok 1400 piksel); saydam arka plan saydam kalır. Eskiden yüklenmiş görseller bununla değişmedi; ana
    sayfadaki 2 MB'lık fotoğraf aynı gün hafif kopyasıyla değiştirildi (sıradaki madde).
  - **Denetim (canlıda, gerçek Chromium, yavaş ağ, masaüstü ve telefon):** on iki sayfa 200; taşma ve sayfa hatası yok.
  - **Canlı içerik ve ayarlar:** değişmedi. KVKK metni değişmedi: yeni bir veri toplanmıyor.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Ana sayfadaki fotoğrafın hafif kopyası (23 Aralık 2026, 10.14, kod ve göç yok):** depo sahibinin onayıyla
  hocanın 2,0 MB'lık PNG fotoğrafı aynı boyuttaki (1254×1254) 186 KB'lık JPEG kopyasıyla değiştirildi.
  - **Yazma:** panelden kaydedilmiş gibi, sürüm koşuluyla ve işlem kaydıyla tek işlemde (İşlem kaydında "kurulum", **Ana
    sayfa**). Ayarın öteki alanları değişmedi. Eski dosya, panelin yaptığı gibi `kadirbasar-media` kovasından silindi.
  - **Görünüş:** iki dosya piksel piksel karşılaştırıldı (en büyük fark 15/255), en farklı bölge iki kat büyütülüp gözle
    bakıldı; masaüstünde ve telefonda aynı.
  - **Hız (canlıda, gerçek Chromium, 1,6 Mbit/sn ve 150 ms gecikmeli ağ, üçer ölçüm):** ana sayfa yaklaşık 13 saniye
    yerine 3,7 saniyede yüklenir; inen veri 2,4 MB'tan 0,64 MB'a indi.
  - Kendi görseli olmayan sayfaların paylaşım görseli de bu dosyadır.
- **Yazım yanlışları: ilk on bölüm (23 Aralık 2026, 10.46, kod ve göç yok):** depo sahibinin isteğiyle, hocanın
  slaytından hazırlanan deneme hazır olan 182 soruyla açıldı.
  - **İçerik:** on bölüm ("Yazım yanlışları 1" … "10"; adresler `yazim-yanlislari`, `yazim-yanlislari-2` … `-10`), bölüm
    başına 16–20 soru; 64'ü gerçek fotoğraftan, 118'i üretilmiş görselden. Bölümler alıştırmadır: cevaptan sonra doğru
    cevap ve açıklama, sonda istatistik görünür. Eksik 18 sorunun sıra numaraları boş bırakıldı; görselleri hazır olunca
    yerlerine eklenir. Hepsi panelden düzenlenir (**Kendini Dene → Sorular** ve **Kategoriler**).
  - **Örnekler silindi:** "Yazım kuralları denemesi" kategorisi, dokuz örnek soru, cevapları ve beş görseli. İlk
    kategori ve adresi korundu, adı "Yazım yanlışları 1" oldu. Silinen kategoriye bağlı taslak rehberlik önerisi ikinci
    bölüme bağlandı; 38 önerinin hepsi yerinde.
  - **Yazma:** 182 görsel (21 MB) `kadirbasar-media` kovasında `kendini-dene/` altına yüklendi ve siteden okunup bayt
    bayt karşılaştırıldı. Sorular tek işlemde yazıldı (**İşlem kaydı**'nda "kurulum" adıyla 30 satır).
  - **Denetim (canlıda, gerçek Chromium, masaüstü ve telefon):** liste ve on bölüm açılıyor, 182 sorunun hepsi ve
    görselleri yükleniyor; taşma ve sayfa hatası yok. Canlıda cevap gönderilmedi: bölümler yayından önce yerel kopyada
    baştan sona çözüldü.
  - **Harf düzeltmesi (11.13):** üretilmiş on iki görselde harflerin kenarı boncuk gibiydi (kullanılan yazı tipinin
    çizimi); düzeltilmiş kopyaları yeni anahtarla yüklendi ve sorulara bağlandı. Birinde masadaki kutunun etiketindeki
    uydurma yazı da silindi. Görsellerin yazı dışında kalan yerleri değişmedi.
- **Eklerin başındaki çizgi (23 Aralık 2026, `1080cfc`, derleme `8ab7d845`, 11.17'de yayında, göç yok):** Kendini
  Dene'nin yeni açıklamaları telefonda denetlenirken görüldü.
  - **Davranış:** "-mez", "-lık" gibi bir ekin çizgisi satır sonunda kalıp ek alt satıra inmez. Ders notlarında olan
    kural artık panelden yazılan bütün Markdown metinlerinde çalışır. Kayıtlı metin değişmez; sözcük içindeki çizgiye ve
    kendisi yazılmış adreslere dokunulmaz.
  - **Denetim:** Vitest 816 ve Playwright 193 testi geçti. Canlıda 129 adresin hepsi 200; ders notlarındaki ekler
    yerinde. Açıklama canlıda ancak cevap gönderilince göründüğü için orada denenmedi, yerel kopyada bakıldı.
  - **Canlı içerik ve ayarlar:** değişmedi.
  - **Gönderim:** canlıda süren ya da planlı yayın yoktu.
- **Önizleme güncellenmedi:** aşağıda Kapanışta yapılacaklar.

## Diğer kayıtlar (gizli değil)

- **D1:** `kadirbasar` (`d1b4ebf9-c6a8-4a3b-b015-812781c5f735`). Göçler: 0001–0003 8 Aralık 2026'da, 0004 10 Aralık
  02.30'da, 0005 10 Aralık 15.42'de, 0006 10 Aralık 19.42'de, 0007 12 Aralık 13.00'te, 0008 12 Aralık
  21.53'te, 0009 13 Aralık 03.52'de, 0010 13 Aralık 16.51'de, 0011 13 Aralık 18.54'te, 0012 13 Aralık 22.19'da,
  0013 13 Aralık 22.40'ta, 0014 16 Aralık 16.42'de, 0015 22 Aralık 01.58'de, 0016 22 Aralık 11.31'de uygulandı.
- **Durable Object:** `kadirbasar-production_ChatRoom` (sınıf `ChatRoom`, SQLite depolamalı, göç etiketi `v1`). Canlı
  sohbetin odaları; 9 Aralık 2026 20.46'daki yayınla kuruldu.
- **R2:** `kadirbasar-uploads`, `kadirbasar-media`. Herkese kapalı; r2.dev adresi ve özel alan adı yok.
- **Access:** ekip adresi `kadirbasar.cloudflareaccess.com`. "Yönetim paneli" uygulaması (AUD `wrangler.jsonc`'de),
  giriş yalnız Google ile, oturum 24 saat. Google OAuth uygulaması "Testing" modunda; test kullanıcıları
  `ADMIN_EMAILS`'teki iki adres. Korunan adresler: `kadirbasar.com/yonetim` ve `kadirbasar.com/yonetim/*` (9 Aralık
  2026 14.56'da API ile eklendi). Yayın öncesi korunan `kadirbasar-production.kadirbasar.workers.dev` adresi,
  workers.dev kapandıktan sonra 15.33'te çıkarıldı. Kural ve AUD değişmedi. Depo sahibi 9 Aralık'ta
  `kadirbasar.com/yonetim` adresinden Google ile girip panele ulaştı (**İşlem kaydı**'nda "auth.login").
- **Turnstile:** site key `0x4AAAAAAGmiFrAvNu-AkB3G`, yalnız `kadirbasar.com` için.
- **Yönlendirme kuralı:** **Rules → Redirect Rules → "www → kök adres"**: `www.kadirbasar.com` →
  `https://kadirbasar.com` ve aynı yol, 301, sorgu korunur (9 Aralık 2026 15.32).
- **Web Analytics:** açık (9 Aralık 2026 17.16). Site `kadirbasar.com`, site etiketi `d96b4f5126d34c7bbd8427ab04fff956`.
  Anahtar (gizli değil) `wrangler.jsonc` → `env.production` → `WEB_ANALYTICS_TOKEN`. Kaydı Cloudflare kendisi açmış:
  oluşturulma saati 14.15, alan adının Cloudflare'de etkinleştiği saat. Kayıt otomatik ekleme türünde ve kapalı. Alan
  adının `rum` ayarı "off": Cloudflare sayfalara betik eklemez, betiği site ekler. Kurulum token'ı kaydı okuyabilir,
  değiştiremez. **Sayı toplamıyor** (22 Aralık 2026'da görüldü; aşağıda "Sonraya kalanlar"). Yukarıda "Siteye geçiş" ve
  "Yayından sonraki değişiklikler"; ayrıntısı YAYINA-ALMA bölüm 9.

## Kapanışta yapılacaklar

- Cloudflare girişinin iki adımlı doğrulaması hocanın telefonuna taşınır, yeni kurtarma kodları hocaya verilir. Depo
  sahibi kendi girişiyle hesaba üye olarak davet edilir (**Manage Account → Members**).
- Kurulum token'ı silinir (7 Ocak 2027'de kendiliğinden de sona erer).
- Depo gizliye alınır; Workers Builds'in depoya erişmeye devam ettiği denetlenir.
- Bu üç iş depo sahibinin onayıyla kapanışa bırakıldı (9 Aralık 2026).
- DNSSEC: Cloudflare'de açıldı; DS kaydı Squarespace'e girilir (yukarıda "DNSSEC").
- Önizleme kopyası (alifatihkoybasi.com) depo sahibinin onayıyla kaldırılır. İmza logosundan (`5ebfb20`) beri
  önizleme güncellenmiyor: Claude'un bulut ortamı video kapaklarının sunucusuna (`i.ytimg.com`) ve alifatihkoybasi.com
  deposuna erişemiyor.
- KVKK metni bir hukukçuya okutulur (aşağıda).

## Sonraya kalanlar

Depo sahibinin kararıyla (9 Aralık 2026):

- **Google Search Console** ilerleyen günlerde eklenir. Site doğrulanır (DNS'e bir TXT kaydı), site haritası
  `https://kadirbasar.com/sitemap.xml` gönderilir. 12 Aralık'ta istendi: depo sahibi Search Console'da alan adı
  (Domain) mülkü açıp TXT değerini getirir, Claude kaydı Cloudflare DNS'e ekler (posta kayıtlarına dokunmadan).
- **Depo sahibinin bakacakları:**
  - Kitapların satın alma bağlantıları: **Kitaplar → kitap → Satın alma bağlantıları**.
  - KVKK metninin bir hukukçuya okutulması: **Sayfa metinleri → KVKK aydınlatma metni**.
  - Hocanın fotoğrafı: ana sayfada var (9 Aralık 2026'da panelden yüklendi). Hakkımda sayfasında fotoğraf yok:
    **Sayfa metinleri → Hakkımda → Fotoğraf**.
  - Deneme sınavı (12 Aralık 2026'da canlıya alındı): canlıda deneme sınavı türünde kategori yok, bütün bölümler
    alıştırmadır. Hoca ilkini **Kendini Dene → Kategoriler → Yeni kategori → Tür**'den açar; süre ve "4 yanlış 1 doğruyu
    götürür" aynı formdadır.
  - Cevap dosyası (video 12 Aralık, ses kaydı ve tarayıcıda kayıt 13 Aralık 2026'da canlıya alındı): gerçek telefonda
    (iPhone'da Safari, Android'de Chrome) ve bilgisayarda Chrome ile bir kez denenmeli: **Öğrenciler → Sorular → soru →
    Cevap dosyası → Ses ya da video ekle**. Dosya seçerek video ve ses kaydı yüklemek, kamerayla ve mikrofonla orada
    kaydedip önizleyerek yüklemek ayrı ayrı denenir. Claude'un ortamında yalnız Linux'ta Chromium var; bu tarayıcı
    kaydı sitenin biçiminde (AAC) yapamadığı için tarayıcıda kayıt ancak taklit edilerek denenebildi. Bir soruya bir
    dosya eklenebildiği için her deneme ayrı bir soruda yapılır ya da deneme dosyası silinip sıradakine geçilir.
    Deneme dosyaları sonra **Öğrenciler → Cevap dosyaları**'ndan silinebilir. Sorun çıkarsa ekrandaki uyarı ile
    cihazın ve tarayıcının sürümü yeterli. Depo sahibi 12 Aralık gecesi panelden iki video yükleyip sildi (İşlem
    kaydı; hangi cihazdan olduğu belirtilmedi). Ses kaydı ve tarayıcıda kayıt canlıda henüz denenmedi.
  - Logonun solundaki animasyon (12 Aralık 2026'da canlıya alındı): iPhone'da Safari'de ve bilgisayarda Firefox'ta bir
    kez bakılmalı: sayfa açılınca iki tur oynayıp başparmak karesinde duruyor mu, üstüne gelince ya da dokununca
    yeniden oynuyor mu. iPhone'da aynı bakışta üst bölümün ortalı hâli de görülür (13 Aralık 2026'dan beri telefonda
    solda animasyon, ortada logo, sağda menü düğmesi). Claude'un ortamında yalnız Chromium olduğu için denenemedi.
    Taslaktaki iki kusur dosyada olduğu gibi duruyor (2. ve son karede tahtanın sol çerçevesi kıvılcımların yanında
    kesik; tur başa dönerken tik kaybolur); düzeltilmiş dosya **Ayarlar → Görünüm → Logonun solundaki animasyon**'dan
    yüklenebilir.
  - Cevaplara yorum (13 Aralık 2026'da canlıya alındı): gerçek telefonda (iPhone'da Safari, Android'de Chrome) bir kez
    denenmeli. Yayındaki bir sorunun sayfasında **Yorum yaz** ile fotoğraflı bir yorum gönderilir ve verilen takip
    bağlantısı açılır. Panelde **Öğrenciler → Yorumlar**'da yorum açılır; fotoğrafı görünmeli. Yoruma yazıyla ve bir
    dosyayla (**Ses ya da video ekle**) cevap verilip **Yayınla**'ya basılır. Soru sayfasında yorum, fotoğrafı ve cevap
    görünmeli, dosya oynamalı; yorumun altındaki **Cevap yaz** ile bir cevap da yazılır. Bildirim adresine "yeni yorum"
    e-postası gelmeli (**Giden posta**'da "Size: yeni yorum"). Deneme bitince yorum panelden **Kalıcı olarak sil** ile
    silinir; cevapları ve dosyası da silinir. Claude'un ortamında yalnız Linux'ta Chromium var: telefon fotoğrafının
    küçültülmesi ve telefondan dosya yükleme orada denenemedi.
  - Ders notları (16 Aralık 2026'da canlıya alındı): hoca gerçek bir notu Word'den (Windows ya da Mac) bir kez
    yapıştırıp sitede görmeli: **Ders notları → Notlar → Yeni not** (var olan bir kategori seçilir ya da
    **Ders notları → Kategoriler → Yeni kategori** ile yenisi açılır); Word'deki not **Notun metni** alanına
    yapıştırılır. Başlıklar, kalın ve renkli yazılar, listeler, tablolar ve resimler gelmeli. **Not ekle** ile
    kaydedilir, **Sitede gör** ile defterde bakılır. Taslak not sitede açılmaz. Deneme bitince not silinir ya da
    **Taslak** yapılır. Claude'un ortamında Word yok: yapıştırma yalnız Chromium'da, Word'ün panoya yazdığı örnek bir
    içerikle denendi.
  - Ders notları kitabı (22 Aralık 2026'da canlıya alındı): depo sahibi iPhone'da Safari ile, mümkünse Firefox'la da
    birkaç konu açıp sayfa çevirmeli; Claude'un ortamında yalnız Chromium var.
  - Rehberlik (22 Aralık 2026'da canlıya alındı): hoca hazır gelen konu listesine ve taslak önerilere bakar
    (**Rehberlik → Gizli kategoriler**); kullanmayacağı kategorileri işaretleyip siler, önerileri düzeltir. 22
    Aralık'ta eklenen ders notları (dil bilgisi, ses bilgisi, noktalama ve ötekiler) gizli kategorilere henüz
    bağlanmadı; anlatım bozukluğu konusunda sitede içerik yok. Analiz, ilk deneme sınavı yayınlanınca görünür (**Kendini
    Dene → Kategoriler → Tür: Deneme sınavı**; her soruda gizli kategori ve açıklama ister).
  - Ziyaretçi istatistiği (22 Aralık 2026'da görüldü): Web Analytics 9 Aralık'tan beri hiç kayıt almamış, oysa site her
    gün ziyaret ediliyor (Worker'ın istek sayıları API'den okundu). Betik her sayfada var ve CSP izin veriyor. Büyük
    olasılıkla nedeni kaydın türü: Cloudflare'in kendiliğinden açtığı kayıt "otomatik ekleme" türünde ve kapalı
    (`auto_install: true`, `ruleset.enabled: false`); kapalı kayda gelen ziyaretler sayılmıyor. Düzeltmesi paneldedir,
    kurulum token'ı değiştiremez: **Analytics & Logs → Web Analytics → kadirbasar.com → Manage site → Enable with JS
    Snippet installation**. Yalnız **Enable** seçilmez: Cloudflare betiği ayrıca kendisi ekler, ziyaretler iki kez
    sayılır. Sonra Claude sayfalarda ikinci bir betik olmadığını ve sayıların geldiğini denetler.
  - DMARC izleme (14 Aralık'ta onaylandı, 17 Aralık'tan beri depo sahibini bekliyor): **Cloudflare → kadirbasar.com →
    Email → DMARC Management → Enable DMARC Management**. Cloudflare `_dmarc` kaydına kendi rapor adresini (`rua`)
    ekler; `p=none` kalır, MX kayıtlarına dokunmaz. Aynı menüdeki **Email Routing açılmaz** (posta Google
    Workspace'te). Açılınca Claude kaydı dns.google ile denetler; 2–4 hafta raporlar izlenince `quarantine` kararı
    verilir.
