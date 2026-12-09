# Mimari

Bu belge sitenin nasıl çalıştığını ve hangi kurallara göre yazıldığını anlatır. Kurulum ve canlıya alma için
[YAYINA-ALMA.md](YAYINA-ALMA.md), panel kullanımı için [KULLANIM-KILAVUZU.md](KULLANIM-KILAVUZU.md).

## Genel bakış

```text
                       ┌───────────────────────── Cloudflare ─────────────────────────┐
 Ziyaretçi ──HTTPS──▶  │  Statik dosyalar (public/)      Worker (src/index.ts, Hono)   │
                       │  stil, betik, yazı tipi    ──▶  sayfaları sunucuda üretir      │
 Hoca ──Google──▶ Access (yalnız /yonetim) ──JWT──▶     ├─ D1 (SQLite): bütün veriler   │
                       │                                ├─ R2 UPLOADS: kapalı fotoğraflar│
                       │                                ├─ R2 MEDIA: açık görseller      │
                       │                                ├─ Cache API: sayfa önbelleği    │
                       │                                ├─ Turnstile: bot koruması       │
                       │                                └─ send_email: bildirimler       │
                       │  Zamanlanmış görevler: dakikada bir (canlı yayının durumu)       │
                       │                        15 dakikada bir (e-posta, depo temizliği) │
                       │                        her gece (YouTube eşitlemesi, saklama)    │
                       └──────────────────────────────────────────────────────────────────┘
```

- **Çalışma ortamı:** Cloudflare Workers. Sunucu yoktur; kod her istekte Cloudflare'in en yakın veri
  merkezinde çalışır. Ücretsiz katman bu sitenin trafiğine fazlasıyla yeter.
- **Çatı:** [Hono](https://hono.dev) ve sunucuda üretilen JSX sayfalar. Tarayıcıya yalnız küçük, işlevsel
  betikler gider (fotoğraf küçültme, video oynatıcı, menü); sayfalar betik kapalıyken de çalışır.
- **Veritabanı:** D1 (SQLite). Bütün tablolar `STRICT`; kimlikler `AUTOINCREMENT` (silinen kaydın numarası
  başka kayda verilmez, eski bir sayfadan gelen istek yanlış kayda dokunamaz).
- **Dosyalar:** R2. `UPLOADS` herkese kapalıdır (öğrenci fotoğraflarının ham kopyaları); `MEDIA` herkese açık
  görselleri tutar (kitap kapakları, video kapakları, yayınlanmış soru ve çözüm fotoğrafları).
- **Yapılandırma:** `src/config.ts` her ortam değişkenini doğrular. Canlıda eksik, yer tutucu (`DOLDURULACAK`)
  ya da güvensiz bir değer varsa site çalışmayı reddeder ve bakım sayfası gösterir (fail-closed).

## İstek akışı

`src/app.tsx` içinde her istek sırayla:

1. Bir istek kimliği alır; yapılandırma doğrulanır.
2. Durum değiştiren isteklerde (POST) köken denetlenir: `Origin` aynı site değilse istek reddedilir.
   Formlarda ayrıca oturuma bağlı CSRF belirteci (panel) ya da imzalı form damgası (herkese açık formlar) vardır.
3. Herkese açık sayfalar kenar önbelleğinden sunulabilir (aşağıda).
4. Rota çalışır. Beklenmeyen hata kullanıcıya düzgün bir sayfayla döner, ayrıntısı istek kimliğiyle loglanır.
5. Her yanıta güvenlik başlıkları eklenir (CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`,
   `Permissions-Policy`, çerçeveleme yasağı).

## Veri modeli

| Tablo                                                   | İçerik                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `settings`                                              | Sayfa metinleri ve site ayarları (anahtar → JSON)                            |
| `admins`, `admin_recovery_codes`, `admin_sessions`      | Yöneticiler, iki adımlı doğrulama, kurtarma kodları (özet), oturumlar (özet) |
| `audit_log`                                             | Panelde kim, ne zaman, ne yaptı (kişisel veri içermez; 2 yıl)                |
| `exams`, `topics`                                       | Sınavlar (ALES, DGS) ve konular                                              |
| `publishers`, `books`, `book_exams`, `book_links`       | Yayınevleri, kitaplar, satın alma bağlantıları                               |
| `video_series`, `videos`, `video_exams`, `video_topics` | YouTube oynatma listeleri ve videolar                                        |
| `questions`, `question_images`                          | Öğrenci soruları, cevaplar, soru/çözüm fotoğrafları                          |
| `question_votes`                                        | Ziyaretçi oyları: cihaz özeti başına tek oy (30 gün; sayılar sorudadır)      |
| `announcements`, `social_links`                         | Duyuru şeridi, sosyal medya bağlantıları                                     |
| `live_streams`                                          | Canlı yayınlar: başlık, YouTube kimliği, saat (UTC), durum, sohbet kuralları |
| `contact_messages`                                      | İletişim formu mesajları                                                     |
| `email_outbox`                                          | Giden e-posta kuyruğu (alıcı ve içerik şifreli)                              |
| `storage_trash`                                         | Depodan silinecek dosyalar (aşağıda: "Depo ile veritabanının tutarlılığı")   |

Şema `migrations/` altındadır; değişiklik yeni bir göç dosyasıyla yapılır, eski göç dosyası değiştirilmez.

## Yönetim paneline giriş

1. **Kimlik:** Canlıda `/yonetim` yolları Cloudflare Access arkasındadır; Access, Google ile giriş yaptırır ve
   isteğe imzalı bir JWT ekler. Worker bu imzayı, yayıncıyı, hedef kitleyi ve süreyi kendisi de doğrular
   (`src/lib/access.ts`): Access yanlış yapılandırılsa da panel açılmaz. E-posta, `ADMIN_EMAILS` listesinde
   olmalıdır. Yerelde Access yerine deneme giriş ekranı vardır (`ADMIN_AUTH_MODE=dev`): canlıda yasaktır ve
   yalnız bu bilgisayardan ya da yerel ağdan açılan adreslerde çalışır.
2. **İkinci adım:** TOTP (doğrulama uygulaması, RFC 6238) ya da tek kullanımlık kurtarma kodu. Aynı kod iki kez
   kullanılamaz; art arda yanlış denemede hesap geçici olarak kilitlenir. TOTP gizli anahtarı şifreli tutulur.
3. **Oturum:** Çerezde yalnız rastgele bir anahtar vardır (`HttpOnly`, `Secure`, `SameSite=Strict`);
   veritabanında bu anahtarın SHA-256 özeti durur. Oturum 12 saat, işlemsiz 3 saat sürer. Her istekte oturum
   sahibiyle o anki Access kimliğinin aynı kişi olduğu yeniden denetlenir.

## Soru-cevap

- **Gönderme:** Metin, 0–3 fotoğraf, sınav, isteğe bağlı kitap/sayfa, takma ad ve e-posta. Bot koruması
  (Turnstile), tuzak alan, en kısa doldurma süresi, içerik filtresi ve günlük sınırlar (cihaz başına ve
  bağlantı başına; ayarlardan değişir) uygulanır. IP ve cihaz bilgisi yalnız HMAC özeti olarak, 30 gün tutulur.
- **Fotoğraflar:** Tarayıcı fotoğrafı yüklemeden önce küçültür. Sunucu dosyanın türünü ilk baytlarından
  belirler, görüntüyü yeniden kurarak EXIF/GPS dahil bütün üst verileri ve dosyaya eklenmiş fazlalıkları atar
  (`src/lib/images.ts`). Ham kopya kapalı depoya yazılır; hoca yayınlamayı seçerse açık depoya bir kopyası çıkar,
  yayından kalkınca bu kopya silinir.
- **Takip bağlantısı:** Formdaki tekrar gönderim anahtarından HMAC ile türetilir; aynı form iki kez
  gönderilirse soru ikinci kez kaydedilmez, öğrenci aynı bağlantıyı görür. Veritabanında yalnız bağlantının
  özeti durur. Bağlantı adres çubuğunda `#` sonrasında taşınır (sunucu günlüklerine ve önbelleklere girmez).
- **Cevaplama:** Hoca öğrenci metnini (yazım, kişisel bilgi) düzeltebilir, cevabı, çözüm fotoğraflarını ve video
  bağlantısını ekler; soruyu sitede yayınlar ya da yalnız soran kişiye özel bırakır, reddeder veya spam sayar.
- **Bildirim:** Öğrenci e-posta bıraktıysa ilk cevapta (ya da reddedilince) bir e-posta kuyruğa girer ve adres
  hemen silinir. Öğrencilere e-posta göndermek Cloudflare'in ücretli planını gerektirdiği için
  `STUDENT_EMAIL=off` ile kapatılabilir; o zaman formda e-posta alanı hiç görünmez.
- **Oylar** (`src/services/votes.ts`): Ziyaretçi yayındaki soruyu beğenir, beğenmez ya da oyunu geri alır. Üyelik
  yoktur; ziyaretçi rastgele cihaz çerezinin HMAC özetiyle tanınır ve bir soruya tek oy verir. Sayılar
  (`like_count`, `dislike_count`) sorunun satırındadır ve oy kaydıyla aynı toplu işlemde güncellenir: eski oyun
  payı düşülür, yenisi eklenir; aynı anda gelen istekler sayıları bozamaz. Aynı bağlantıdan bir soruya günde en
  çok 20, bütün sorulara günde en çok 300 yeni oy verilir (`src/shared/limits.ts`); oyu değiştirmek ve geri almak
  her zaman serbesttir. Oy kayıtları 30 gün sonra silinir, sayılar kalır (bu süreden sonra aynı cihaz o soruya
  yeniden oy verebilir; kişisel veriyi az tutmanın bilinen bedeli). Sayfalar önbellekten herkese aynı
  geldiği için düğmenin basılı hâlini tarayıcı betiği kurar: oy, sunucunun döndüğü sayılar ve sunucu saatiyle
  tarayıcıda saklanır; sayfadaki sayılar daha eskiyse (önbellekteki kopya, "geri" ile dönülen sayfa, başka sekme)
  kayıttaki sayılar gösterilir. Betik çalışmazsa form gönderilir ve soru sayfasına dönülür.

## Canlı yayın

Hoca yayını YouTube'da "Liste dışı" olarak açar; ziyaretçi yayını sitede, `/canli-yayin` sayfasında izler.

- **Kaynak tek yerde** (`src/lib/live-source.ts`): panelde bağlantı alanının adı ve açıklaması, bağlantıdan
  kimlik çıkarma (`/live/`, `watch?v=`, `youtu.be` biçimleri), oynatıcı ve izleme adresleri, sayfanın çerçeve
  izni (CSP `frame-src`) ve yayın durumunun sorulması buradadır. Veritabanında yalnız kaynaktaki kimlik durur.
  Başka bir yayın hizmetine geçilirse değişecek tek dosya budur.
- **Kayıt** (`live_streams`): başlık, açıklama, kimlik, başlangıç (panelde Türkiye saatiyle girilir, UTC
  saklanır), "ana sayfada göster", sohbet kipi, yavaş mod ve durum (`planned`, `live`, `ended`). Yayının
  gerçek başlangıç ve bitiş anı (`live_at`, `ended_at`) YouTube bildirince ya da durum panelden değişince yazılır.
  Kaydetme diğer içerikler gibi sürüm koşuluna bağlıdır (409) ve ana sayfa ile yayın sayfasını önbellekten siler.
- **Sitede görünen yayın** (`src/data/live.ts`): canlı olan, yoksa en yakın planlı yayın. Başlangıcından 12 saat
  geçen yayın, durumu güncellenmemiş olsa da gösterilmez. Ana sayfadaki pencere yalnız "ana sayfada göster"
  işaretli yayını gösterir; yayın sayfası her yayını gösterir.
- **Durum** (`src/services/live.ts`): dakikalık görev, bitmemiş ve penceresi açık yayınlara bakar. Pencere
  yayın saatinden 15 dakika önce açılır, başlangıçtan 12 saat sonra kapanır; pencere dışında YouTube'a hiç istek
  gitmez. Pencerede tek istekte (en çok 50 yayın) `videos.list` (`snippet,liveStreamingDetails`) sorulur; yayın
  başladıysa durum `live`, bittiyse `ended` olur, işlem kaydı yazılır ve iki sayfa önbellekten silinir. Her
  güncelleme sürüm koşuluna bağlıdır: yanıt beklenirken panelden değiştirilen yayına dokunulmaz. Anahtar
  (`YOUTUBE_API_KEY`) yoksa hiç sorulmaz: yayın panelden "Yayını bitir" ile biter, bitirilmezse başlangıçtan
  12 saat sonra görev onu kendiliğinden bitirir. Bir tur en çok bir okuma, bir toplu yazma ve bir dış istek yapar.
- **Geri sayım cihaz saatine güvenmez** (`src/client/live.ts`). Sayfa kenarda 2 dakikaya kadar önbellekte
  kalabilir, cihazın saati de yanlış olabilir. Tarayıcı önbelleğe alınmayan küçük bir yanıttan
  (`GET /api/canli-yayin/durum?yayin=N`, `no-store`) sunucunun saatini ve yayının güncel durumunu okur; saate
  gidiş-dönüş süresinin yarısını ekler ve sonra sayfanın tekdüze saatiyle (`performance.now`) ilerler. İstekler:
  açılışta bir, sayfa görünür kaldıkça planlı yayında 15, canlı yayında 5 dakikada bir, sayaç sıfıra inince
  (ertelendi mi diye, 20 saniyeye yayılarak) bir, sayfa uzun süre arka planda kaldıysa öne gelince bir. Cihaz
  uyuyup saat 5 saniyeden fazla kayarsa yeniden sorulur. Saat öğrenilemezse sayaç çalışmaz, yayının tarihi
  görünür.
- **Pencere ve düzen:** Ana sayfadaki pencere sabit konumludur (telefonda ekranın altında bir şerit), sayfa
  akışında yer kaplamaz; saat öğrenilene kadar gizlidir. Durumların (tarih, sayaç, "Canlı Yayına Gir" düğmesi,
  "Yayın sona erdi") içeriği aynı ızgara hücresinde üst üste durur, yalnız görünürlüğü değişir: durum değişince
  kutunun boyu değişmez, sayfa kaymaz (CLS). Pencere açıkken sayfanın sonuna onun kadar boşluk eklenir ki alt
  bilgi kapanmasın. Küçültülen pencere, yayın numarasıyla tarayıcıda hatırlanır; yeni bir yayında yeniden açık
  gelir. Betik kapalıyken pencere yerine sayfanın üstünde yayının adı, tarihi ve bağlantısı görünür.
- **Erişilebilirlik:** Saniyelik rakamlar ekran okuyucuya kapalıdır (`aria-hidden`); okunan, sayacın başlığı
  ve yayının tarihidir. Yayın saati gelince çıkan düğme kibar (`polite`) bir canlı bölgede bir kez okunur. Esc
  pencereyi küçültür (açık bir iletişim penceresi ya da telefon menüsü yoksa).
- **Oynatıcı:** Diğer videolar gibi tıklayınca yüklenir (`youtube-nocookie.com`). Sayfanın çerçeve izni yalnız
  yayın varken açılır.
- **Geçmiş kayıtlar:** Yeni kod gerekmez. Hoca yayın bitince kaydı YouTube'da herkese açık yapar ve bir oynatma
  listesine ekler; gecelik eşitleme videoyu siteye getirir. Yayın sayfasındaki "Geçmiş yayınların kayıtları"
  bağlantısı panelde seçilen serinin Videolar sayfasındaki yerine gider.

## Tutarlılık kuralları

**Toplu işlemler.** Birbirine bağlı yazmalar tek bir D1 toplu işleminde (`batch`) yapılır; toplu işlem tek bir
işlemdir (transaction): ya hepsi yazılır ya hiçbiri. İşlem kaydı ve e-posta kuyruğu da aynı toplu işlemdedir.

**Eşzamanlı düzenleme.** Panelde bir kayıt açıldığında sürümü (`updated_at`) forma gizli alan olarak konur.
Kaydetme toplu işlemindeki bütün sorgular "kayıt hâlâ bu sürümde mi" koşuluna bağlıdır ve kaydı güncelleyen sorgu
en sondadır. Arada başka bir sekmede değişiklik olduysa hiçbir şey yazılmaz ve kullanıcıya 409 çakışma sayfası
gösterilir (sessizce üzerine yazmak yerine). Yeni sürüm her zaman eskisinden büyüktür (aynı milisaniyede iki
kayıt olsa bile).

**Depo ile veritabanının tutarlılığı** (`src/lib/storage.ts`). R2 ile D1 arasında ortak bir işlem yoktur. Kural:
veritabanı hiçbir an depoda olmayan bir dosyayı göstermez ve depoda sahipsiz dosya birikmez.

- Yeni dosya yazılmadan önce `storage_trash` tablosuna bir saatlik bekleme payıyla "silinecek" diye eklenir;
  dosyayı kullanan kayıt yazılırken aynı toplu işlemde bu satır kaldırılır. İstek yarıda kalırsa dosya sahipsiz
  kalmaz: bekleme payı dolunca temizlenir.
- Bir değişiklik dosyayı gereksiz kılıyorsa (soru silindi, fotoğraf yayından kalktı) dosya aynı toplu işlemde
  "silinecek" diye işaretlenir; toplu işlem başarılı olduktan sonra depodan silinir. Silme başarısız olursa
  15 dakikada bir çalışan görev yeniden dener.

**E-posta kuyruğu** (`src/lib/email.ts`). E-posta, onu doğuran değişiklikle aynı toplu işlemde kuyruğa yazılır,
hemen gönderilmeye çalışılır, olmazsa artan aralıklarla (en çok 6 deneme, son aralık 12 saat) yeniden denenir.
Aynı e-postayı iki görevin birden göndermesi "sahiplenme" sorgusuyla engellenir. Alıcı ve içerik şifrelidir;
gönderilince içerik silinir. Yerelde (`EMAIL_MODE=outbox`) e-posta gönderilmez, panelde okunur.

## Önbellek

Herkese açık sayfalar Cloudflare Cache API ile `PUBLIC_CACHE_SECONDS` (canlıda 120 sn) boyunca kenarda tutulur
(`src/lib/page-cache.ts`). Panelde bir değişiklik yapılınca ilgili sayfalar o veri merkezinin önbelleğinden hemen
silinir (Cache API veri merkezine özeldir); diğer veri merkezlerinde en geç bu süre dolunca yenilenir. Bir soruya
oy verilince de o sorunun sayfası, Soru-Cevap ve ana sayfa silinir; süzülmüş ve sayfalanmış listeler (ör.
`/sorular?konu=paragraf`) en geç bu süre dolunca yenilenir. Formlar,
takip sayfası ve panel hiç önbelleğe alınmaz. Sayfa yeniden üretilirken veritabanı hata verirse son başarılı
kopya (en çok 7 gün eski) sunulur: D1'deki geçici bir aksaklıkta site açık kalır. Statik dosyaların adlarında
içerik özeti vardır ve bir yıl önbellekte kalırlar. Önbellek anahtarında derlemenin kimliği de vardır
(`ASSETS.build`, dosya adlarından üretilir): yeni bir yayında eski derlemenin kopyaları, yani artık olmayan stil
ve betik dosyalarını çağıran sayfalar, hiç sunulmaz.

## Renk temaları

Sitenin renkleri tek bir yerde tanımlıdır: `src/shared/themes.ts`. Her tema aynı renk rollerini doldurur (zemin,
yazı, düğme, bant, soluk yazı…). Derleme bu listeden `src/generated/themes.css` dosyasını üretir: varsayılan tema
`:root`'a, diğerleri `:root[data-theme="…"]` seçicisine yazılır. Stiller renkleri yalnız bu değişkenlerden alır
(`var(--ink)`; saydam tonlar `rgb(var(--ink-rgb) / 0.16)` biçiminde); beyaz ve hata/başarı renkleri dışında
stillerde sabit renk yoktur.

- **Seçim:** Panelde **Ayarlar → Görünüm**, `appearance` ayarını yazar. İzinli değerler tema kimlikleridir;
  veritabanındaki bozuk ya da artık olmayan bir değer varsayılan temaya düşer. Sayfa sunucuda
  `<html data-theme="…">` ile üretilir: betik gerekmez, sayfa ilk boyamada doğru renkle gelir. Kaydedince ana
  sayfalar önbellekten silinir; kitap, video ve soru sayfaları önbellek süresi dolunca yenilenir. Yönetim paneli
  ve e-postalar sabit renklerindedir.
- **Önizleme:** Herkese açık bir sayfa `?tema=<kimlik>` ile açılınca o temayla çizilir; hiçbir şey kaydedilmez.
  Böyle bir yanıt önbellekten okunmaz, önbelleğe yazılmaz (`no-store`), arama motorlarına kapalıdır (`noindex`)
  ve sayfanın üstünde önizleme şeridi görünür. Tarayıcı betiği site içi bağlantılara ve arama formlarına `tema`
  değerini ekler; önizlemede site içinde gezilir. Tanınmayan değer yok sayılır.
- **Simgeler:** Sitenin simgesi `public/favicon.svg`'dir: mürekkep renginde daire, içinde imzadaki dolma kalemin
  ucu (varsayılan temanın renkleriyle). Derleme her tema için o temanın renklerinde SVG sekme simgesini ve
  PNG kopyalarını (`sharp` ile) üretir: 32 piksel (SVG'yi göstermeyen tarayıcılar), 180 piksel kare zeminli
  (iPhone ana ekranı), 192 ve 512 piksel ile 512 piksellik maskelenen simge (Android; kare zemin, uç güvenli
  alanda küçültülmüş). Adresler `ASSETS.favicons` ve `ASSETS.appIcons` altındadır. Alt bilgideki yuvarlak işaret
  aynı çizimden üretilen bir semboldür (`ASSETS.mark`, `currentColor`); renklerini CSS'ten alır. Sayfada
  belirtilmeden istenen `/favicon.ico`, `/apple-touch-icon.png` gibi adresler seçili temanın PNG dosyasına geçici
  yönlendirmeyle (302) gider (`src/routes/site.ts`).
- **Ana ekran bilgisi:** `/site.webmanifest` (`src/lib/web-manifest.ts`) site adını, açıklamayı, temanın
  renklerini ve simgelerini ayarlardan üretir; önbelleğe alınır, **Genel bilgiler** ya da **Görünüm** kaydedilince
  silinir. Ana ekrandan açılan site tarayıcının sade penceresinde açılır (`minimal-ui`). Chrome'un kendiliğinden
  gösterdiği yükleme çubuğu tarayıcı betiğinde kapatılır (`beforeinstallprompt`); isteyen menüden ekler.
- **Logo:** Üst bölümdeki imza `src/assets/imza.svg` dosyasındaki tek bir SVG sembolüdür. Derleme onu içerik özetli
  adla yayınlar (`ASSETS.signature`), sayfa `<use>` ile çağırır. Çizim `currentColor` ile boyanır: rengi temanın
  yazı rengidir (`--ink`), her tema için ayrı dosya gerekmez. **Ayarlar → Görünüm**'deki kutu (`signatureLogo`)
  kaldırılırsa imzanın yerine site adı yazıyla çizilir.
- **Okunabilirlik:** `test/unit/themes.test.ts`, her temada sitede birlikte kullanılan yazı/zemin çiftlerinin
  WCAG AA kontrastını (yazı 4,5:1, arayüz öğeleri 3:1) denetler.
- **Yeni tema:** `THEMES` listesine bir kayıt eklemek yeter; panel listesi, ayarın izinli değerleri, stiller ve
  simge kendiliğinden çıkar. Kontrastı yetersiz bir renk varsa test hangi çiftin kaç oranda kaldığını söyler.

## Güvenlik ve kişisel veriler

- **Gizli değerler:** Tek bir ana gizli değerden (`HASH_SECRET`) amaç başına ayrı anahtarlar türetilir
  (HMAC-SHA-256; şifreleme için HKDF → AES-256-GCM). Şifreli her değer, ait olduğu kayda bağlanır (AAD):
  bir kaydın şifreli alanı başka bir kayda kopyalanırsa çözülmez.
- **Girdi:** Her form alanı sunucuda doğrulanır (uzunluk, biçim, izinli değerler). Markdown ham HTML'e izin
  vermeden işlenir; tehlikeli bağlantı türleri (`javascript:`, `data:` vb.) reddedilir, dış bağlantılar yeni
  sekmede `noopener noreferrer` ile açılır.
- **Başlıklar:** Sıkı CSP (satır içi betik yok; YouTube yalnız `youtube-nocookie.com` çerçevesi, Turnstile ve
  Web Analytics dışında dış kaynak yok), HSTS, çerçeveleme yasağı.
- **Ziyaretçi istatistiği:** Cloudflare Web Analytics, çerezsiz. `WEB_ANALYTICS_TOKEN` doluysa (canlıda dolu)
  herkese açık sayfalar Cloudflare'in betiğini yükler ve CSP yalnız o zaman `static.cloudflareinsights.com`
  (betik) ile `cloudflareinsights.com` (gönderim) adreslerine izin verir. Yönetim panelinde betik yoktur.
  Cloudflare'in betiği kendiliğinden eklemesi (otomatik kurulum) kapalıdır; açılırsa ziyaretler iki kez sayılır.
- **Kişisel veri en aza indirilir (KVKK):** öğrenci e-postası yalnız şifreli ve bildirim gidene kadar, IP/cihaz
  yalnız özet olarak ve 30 gün tutulur (soru oyları dahil; oy sayıları kimseyle ilişkilendirilmeden kalır). Cevapsız sorular (varsayılan 365 gün), reddedilenler (90 gün), iletişim
  mesajları (varsayılan 730 gün), giden e-posta kayıtları (30 gün) ve işlem kaydı (2 yıl) her gece silinir
  (`src/services/maintenance.ts`). Öğrenci sorusunu takip bağlantısından kendisi de kalıcı olarak silebilir.

## Zamanlanmış görevler

| Zaman                | Görev                                                                              |
| -------------------- | ---------------------------------------------------------------------------------- |
| Dakikada bir         | Canlı yayının durumu (yalnız yayın penceresinde YouTube'a tek istek; yukarıda)     |
| 15 dakikada bir      | Bekleyen e-postaların gönderimi (tur başına 15), silinecek dosyaların silinmesi    |
| Her gece 06:15 (TSİ) | YouTube oynatma listelerinin eşitlenmesi, saklama süresi dolan verilerin silinmesi |

Workers ücretsiz planında tek bir çağrı en çok 50 veritabanı sorgusu (toplu işlem tek sorgu sayılır) ve 50 dış
istek yapabilir. Görevler bu sınırların altında kalacak şekilde parça parça çalışır: kalan iş bir sonraki tura
kalır. YouTube eşitlemesi 50 videoluk her sayfa için iki sorgu yapar ve bir turda en çok 20 yeni video ekler.

## Testler

- `test/unit`: saf işlevler (yapılandırma, şifreleme, CSRF, TOTP, görsel temizleme, Markdown, içerik filtresi,
  tema renklerinin kontrastı, canlı yayının durumu ve geri sayımı…).
- `test/integration`: gerçek Workers çalışma ortamında (Miniflare) uçtan uca istekler: soru gönderme, cevaplama,
  çakışma (409), depo tutarlılığı, saklama süreleri, YouTube eşitlemesinin sorgu ve istek sayıları, tema seçimi,
  önizleme ve önbellek, canlı yayın kayıtları ve dakikalık YouTube denetimi.
- `test/e2e`: Playwright ile gerçek tarayıcıda masaüstü ve telefon boyutunda: menüler, kitap bağlantıları,
  video oynatıcı, fotoğraflı soru, takip ve silme, yönetici girişi (TOTP kurulumu dahil), cevaplama ve yayınlama,
  tema önizlemesi ve seçimi, canlı yayın penceresi (cihaz saati yanlışken geri sayım, küçültme, düzen kayması,
  betik kapalıyken görünüm).
