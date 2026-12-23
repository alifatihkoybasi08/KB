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
                       │                                ├─ send_email: bildirimler       │
 İzleyici ──WebSocket─▶│                                └─ Durable Objects: canlı sohbet │
                       │                                   (yayın başına bir oda)        │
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
- **Dosyalar:** R2. `UPLOADS` herkese kapalıdır (öğrenci fotoğraflarının ham kopyaları, cevap videoları ve
  kapakları; videoları Worker sunar); `MEDIA` herkese açık
  görselleri tutar (kitap kapakları, video kapakları, yayınlanmış soru ve çözüm fotoğrafları, Kendini Dene
  görselleri, ders notlarının resimleri).
- **Yapılandırma:** `src/config.ts` her ortam değişkenini doğrular. Canlıda eksik, yer tutucu (`DOLDURULACAK`)
  ya da güvensiz bir değer varsa site çalışmayı reddeder ve bakım sayfası gösterir (fail-closed).

## İstek akışı

`src/app.tsx` içinde her istek sırayla:

1. Bir istek kimliği alır; yapılandırma doğrulanır.
2. Durum değiştiren isteklerde (POST) köken denetlenir: `Origin` aynı site değilse istek reddedilir.
   Formlarda ayrıca oturuma bağlı CSRF belirteci (panel) ya da imzalı form damgası (herkese açık formlar) vardır.
3. Sonu eğik çizgiyle biten adres (kök dışında) aynı sitedeki eğik çizgisiz adrese 301 ile gider. Yol
   `canonicalPath` ile kurulur (`src/lib/http.ts`): baştaki fazla eğik çizgiler de atılır, `//ornek.com/` başka bir
   siteye değil `/ornek.com` adresine gider.
4. Herkese açık sayfalar kenar önbelleğinden sunulabilir (aşağıda).
5. Rota çalışır. Beklenmeyen hata kullanıcıya düzgün bir sayfayla döner, ayrıntısı istek kimliğiyle loglanır.
   Panelde oturum açmış yöneticinin gördüğü 4xx hatası (olmayan adres, silinmiş kaydın adresi, reddedilen işlem)
   panelin çerçevesinde, menüsüyle gösterilir; oturum yoksa, hata 5xx ise ya da panel çizilemezse sitenin herkese açık
   hata sayfası kullanılır (o sayfa veritabanına bağlı değildir).
6. Her yanıta güvenlik başlıkları eklenir (CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`,
   `Permissions-Policy`, çerçeveleme yasağı).

## Veri modeli

| Tablo                                                   | İçerik                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `settings`                                              | Sayfa metinleri ve site ayarları (anahtar → JSON)                             |
| `admins`, `admin_recovery_codes`, `admin_sessions`      | Yöneticiler, iki adımlı doğrulama, kurtarma kodları (özet), oturumlar (özet)  |
| `audit_log`                                             | Panelde kim, ne zaman, ne yaptı (kişisel veri içermez; 2 yıl)                 |
| `exams`, `topics`                                       | Sınavlar (ALES, DGS) ve konular                                               |
| `publishers`, `books`, `book_exams`, `book_links`       | Yayınevleri, kitaplar, satın alma bağlantıları                                |
| `video_series`, `videos`, `video_exams`, `video_topics` | YouTube oynatma listeleri ve videolar                                         |
| `questions`, `question_images`                          | Öğrenci soruları, cevaplar, soru/çözüm fotoğrafları                           |
| `answer_videos`, `answer_audios`                        | Cevap dosyaları: video ya da ses kaydı (soruda en çok biri), süre ve boyut    |
| `question_comments`, `comment_images`                   | Cevaplara yorumlar, yorumlara cevaplar, hocanın cevabı; yorumun fotoğrafı     |
| `question_votes`                                        | Ziyaretçi oyları: cihaz özeti başına tek oy (30 gün; sayılar sorudadır)       |
| `submission_log`                                        | Soru ve yorum sınırlarının kaydı: tür, cihaz ve bağlantı özeti (2 gün)        |
| `vote_counts`                                           | Oy işlemlerinin günlük sayaçları: cihaz, ağ, site (ertesi gün silinir)        |
| `visitor_photo_bytes`                                   | Ziyaretçi fotoğraflarının toplamı ve günlük yüklenen (tetikleyicilerle)       |
| `announcements`, `social_links`                         | Duyuru şeridi, sosyal medya bağlantıları                                      |
| `live_streams`                                          | Canlı yayınlar: başlık, YouTube kimliği, saat (UTC), durum, sohbet modu       |
| `live_questions`                                        | Canlı sorular: soru, şıklar, doğru şık, durum, kapanınca toplu sonuç          |
| `question_sets`, `question_set_items`                   | Soru setleri (süreleriyle) ve setlerin soruları                               |
| `live_question_runs`                                    | Yayında sırayla verilen set: sorular, güncel soru, evre, sıradaki adımın anı  |
| `quiz_categories`, `quiz_questions`                     | Kendini Dene: kategoriler (ayarlarıyla) ve sorular; sayılar sorudadır         |
| `quiz_answers`                                          | Kendini Dene cevapları: cihaz özeti başına ilk cevap (30 gün)                 |
| `quiz_ip_counts`, `quiz_day_counts`                     | Kendini Dene'nin günlük sayaçları: ağ (IP özeti) ve site (ertesi gün silinir) |
| `quiz_passages`                                         | Ortak metinler: birkaç sorunun bağlı olduğu metin (ve görseli)                |
| `guidance_groups`, `guidance_topics`                    | Rehberlik: ana konular ve soruların gizli kategorileri, hocanın kısa notu     |
| `guidance_items`                                        | Rehberlik önerileri: not, video, alıştırma, kitap ya da bağlantı              |
| `note_categories`, `notes`                              | Ders notları: kategoriler ve notlar (temizlenmiş HTML; resimler MEDIA'da)     |
| `calendar_types`, `calendar_entries`                    | Takvim: kayıt türleri (ad, renk) ve kayıtlar (gün, saat, başlık, bağlantı)    |
| `contact_messages`                                      | İletişim formu mesajları                                                      |
| `email_outbox`                                          | Giden e-posta kuyruğu (alıcı ve içerik şifreli)                               |
| `storage_trash`                                         | Depodan silinecek dosyalar (aşağıda: "Depo ile veritabanının tutarlılığı")    |

Şema `migrations/` altındadır; değişiklik yeni bir göç dosyasıyla yapılır, eski göç dosyası değiştirilmez.
Canlı sohbetin mesajları, takma adları ve engelleri ile canlı soruya verilen cevaplar D1'de değil, yayının sohbet
odasında (Durable Object'in kendi SQLite deposunda) en çok 24 saat durur (aşağıda: "Canlı sohbet", "Canlı soru").

## Yönetim paneline giriş

1. **Kimlik:** Canlıda `/yonetim` yolları Cloudflare Access arkasındadır; Access, Google ile giriş yaptırır ve
   isteğe imzalı bir JWT ekler. Worker bu imzayı, yayıncıyı, hedef kitleyi ve süreyi kendisi de doğrular
   (`src/lib/access.ts`): Access yanlış yapılandırılsa da panel açılmaz. E-posta, `ADMIN_EMAILS` listesinde
   olmalıdır. Yerelde Access yerine deneme giriş ekranı vardır (`ADMIN_AUTH_MODE=dev`): canlıda yasaktır ve
   yalnız bu bilgisayardan ya da yerel ağdan açılan adreslerde çalışır.
2. **İkinci adım:** TOTP (doğrulama uygulaması, RFC 6238) ya da tek kullanımlık kurtarma kodu. Aynı kod iki kez
   kullanılamaz; 5 yanlış denemede hesap 15 dakika kilitlenir. Deneme hakkı kod denetlenmeden önce tek bir koşullu
   sorguyla ayrılır (`reserveAttempt`, `src/lib/admin-auth.ts`): aynı anda gönderilen çok sayıda kod da sınırı aşamaz,
   doğru kod sayacı sıfırlar. İlk kurulumdaki kod denetimi de aynı kurala bağlıdır. TOTP gizli anahtarı şifreli
   tutulur.
3. **Oturum:** Çerezde yalnız rastgele bir anahtar vardır (`HttpOnly`, `Secure`, `SameSite=Strict`);
   veritabanında bu anahtarın SHA-256 özeti durur. Oturum 12 saat, işlemsiz 3 saat sürer. Her istekte oturum
   sahibiyle o anki Access kimliğinin aynı kişi olduğu yeniden denetlenir.

## Soru-cevap

- **Gönderme:** Metin, 0–3 fotoğraf, sınav, isteğe bağlı kitap/sayfa, takma ad ve e-posta. Bot koruması
  (Turnstile), tuzak alan, en kısa doldurma süresi, içerik filtresi ve günlük sınırlar (cihaz başına ve
  bağlantı başına; ayarlardan değişir) uygulanır. Sınırlar soruların kendisinden değil, gönderim kaydından sayılır
  (`submission_log`, `src/lib/submission-log.ts`, göç `0011`): kayıt soruyla aynı toplu işlemde yazılır, soran kişi
  sorusunu silse de gönderim o gün sınıra sayılır. Kayıtta yalnız tür, cihazın ve bağlantının HMAC özeti ve zaman
  vardır; 2 gün sonra silinir. Soru satırına özet yazılmaz (eski satırlardaki özetler 30 gün sonra boşaltılır).
- **Çerezi gelmeyen gönderim:** Cihaz sınırı cihaz çereziyle sayılır. Çerez gelmediyse aynı bağlantının çerezsiz
  gönderimleri tek cihazdan gelmiş sayılır (`device_hash` boş, `ip_hash` aynı olan kayıtlar): çerez göndermemek cihaz
  sınırını kaldırmaz, aynı ağdaki çerezli ziyaretçiler de bu yüzden sınıra takılmaz. Uyarı nedenini söyler ve yanıt
  çerezi yazar; çerezleri açık tarayıcı aynı soruyu hemen yeniden gönderebilir. Yorumlarda da aynıdır.
- **Sınırlar ve eşzamanlılık:** Sınırlar iki kez denetlenir: gönderimin başında (fotoğraflar yüklenmeden, hızlı uyarı
  için) ve soruyu yazan toplu işlemin içinde, sorunun yazılma koşulu olarak (`INSERT … SELECT … WHERE`;
  `underDailyLimits`, ziyaretçi fotoğraflarının payı için `photoRoomGuard`). D1 toplu işlemleri sırayla çalıştırdığı
  için aynı anda gelen gönderimler başta aynı sayıyı görse de sınırı birlikte aşamaz. Sınırı ölçen sorgular soruyu
  yazan sorgudan hemen önce aynı işlemde çalışır: soru yazılmazsa hangi sınırın dolduğu söylenir ve yüklenen
  fotoğraflar hemen silinir. Fotoğraflar, e-posta ve gönderim kaydı sorunun bu işlemde yazılmasına bağlıdır (soru
  yoksa yazılmaz). Aynı anahtarlı soru zaten varsa (çift tıklama) koşul ne olursa olsun yazma denenir; tekrar gönderim
  kısıtı bütün işlemi geri alır ve kişi aynı takip bağlantısını görür. Yorum ve iletişim formu aynı yolu izler.
- **Doğrulama kutusu yüklenmezse** (ör. reklam engelleyici Turnstile'ı engeller): sayfa bunu kutunun yerine yazar
  (`initTurnstileNotice`, `src/client/site.ts`), "kutucuğun onaylanmasını bekleyin" denmez. Sunucu da ayırır: gönderimde
  Turnstile alanı hiç yoksa kutu yüklenmemiştir (`TURNSTILE_UNLOADED_TEXT`, `src/shared/turnstile.ts`); alan boşsa kutu
  yüklenmiş ama onaylanmamıştır.
- **Fotoğraflar:** Tarayıcı fotoğrafı yüklemeden önce küçültür. Sunucu dosyanın türünü ilk baytlarından
  belirler, görüntüyü yeniden kurarak EXIF/GPS dahil bütün üst verileri ve dosyaya eklenmiş fazlalıkları atar
  (`src/lib/images.ts`). Ham kopya kapalı depoya yazılır; hoca yayınlamayı seçerse açık depoya bir kopyası çıkar,
  yayından kalkınca bu kopya silinir. Açık depodaki soru ve çözüm fotoğrafları (`/medya/sorular/…`) kenar önbelleğine
  yazılmaz, tarayıcıda en çok bir saat kalır (`serveMedia`, `src/lib/media.ts`): yayından kalkan ya da silinen soru
  fotoğrafı en geç bir saatte hiçbir yerden açılmaz. Kenardaki kopya yalnız o veri merkezinden silinebildiği için
  önbelleğe alınsaydı günlerce açık kalırdı. Kapakların ve sayfa görsellerinin adı içerikleriyle değiştiği için bunlar
  bir yıl önbellekte kalır.
- **Ziyaretçi fotoğraflarının payı** (`src/lib/visitor-photos.ts`, göç `0013`): Soru ve yorum fotoğrafları (kapalı
  depoda `sorular/` ve `yorumlar/`) birlikte bir payı aşamaz (varsayılan 2000 MB) ve bütün ziyaretçiler günde (UTC)
  en çok belli bir miktar yükler (varsayılan 200 MB); ikisi de **Ayarlar → Soru alma**dan ayarlanır. Böylece deponun
  ücretsiz alanı (10 GB) ziyaretçi fotoğraflarıyla dolup hocanın video ve ses yüklemesini durduramaz. Boyutlar
  `visitor_photo_bytes` tablosundadır: `question_images` (`kind = 'question'`) ve `comment_images` üzerindeki
  tetikleyiciler eklemede toplamı ve günün satırını artırır, silmede toplamı azaltır (sorunun ya da yorumun silinmesiyle
  zincirleme silinenler dahil); denetim iki satır okur. Aşan gönderim fotoğraf alanında hatayla döner, fotoğraf depoya
  yazılmadan önce; ziyaretçi fotoğrafsız gönderebilir. Panelde **Cevap dosyaları**nın depo kutusu ziyaretçi
  fotoğraflarını ayrılan alanla birlikte gösterir ve alan dolarken uyarır. Günün satırları ertesi gün bakım göreviyle
  silinir.
- **Takip bağlantısı:** Formdaki tekrar gönderim anahtarından HMAC ile türetilir; aynı form iki kez
  gönderilirse soru ikinci kez kaydedilmez, öğrenci aynı bağlantıyı görür. Veritabanında yalnız bağlantının
  özeti durur. Bağlantı adres çubuğunda `#` sonrasında taşınır (sunucu günlüklerine ve önbelleklere girmez). Takip
  sayfası açıkken adresteki `#` değişirse (başka bir takip bağlantısı açılır) sayfa o soruyu açar (`hashchange`,
  `src/client/site.ts`). Boş gönderilen takip kutusu "bulamadım" demez, bağlantının yapıştırılmasını ister (400).
- **Cevaplama:** Hoca öğrenci metnini (yazım, kişisel bilgi) düzeltebilir, cevabı, çözüm fotoğraflarını, sitedeki
  bir videonun bağlantısını ve kendi yüklediği video ya da ses kaydını (aşağıda: "Cevap dosyaları") ekler; soruyu
  sitede yayınlar ya da yalnız soran kişiye özel bırakır, reddeder veya spam sayar.
- **Soru kartı:** Kartın altında iki satır vardır: soru (soran, sorduğu gün, yayında gösterilen fotoğrafı varsa
  "Fotoğraflı") ve cevap (site adı, cevabın yayınlandığı gün, cevabın türü: "Cevaplandı", "Sesli Cevaplandı", "Videolu
  Cevaplandı"). Tür sorguda hesaplanır (`answer_kind`, `src/data/public.ts`): YouTube videosu seçilmiş ya da hazır bir
  cevap videosu varsa video, hazır bir ses kaydı varsa ses, yoksa yazı. Soru sayfasında cevaba hem video yüklendiyse hem
  YouTube videosu seçildiyse YouTube videosu ayarlardaki başlıkla ("Videolu anlatım") değil kendi adıyla anılır; iki
  aynı başlık olmaz. Başlangıç zamanı okunuşa uygun ekle yazılır ("12:30'dan itibaren", `formatClockFrom`). Sorulduğu gün `questions.showAskedDate` ayarıyla
  (**Ayarlar → Soru alma**) gizlenir: hoca cevaplama süresinin uzadığı dönemlerde bunu ziyaretçilere göstermemeyi
  seçebilir. Etiketler **Sayfa metinleri → Soru-Cevap** (`qa`) bölümündedir.
- **Bildirim:** Öğrenci e-posta bıraktıysa ilk cevapta (ya da reddedilince) bir e-posta kuyruğa girer ve adres
  hemen silinir. Öğrencilere e-posta göndermek Cloudflare'in ücretli planını gerektirdiği için
  `STUDENT_EMAIL=off` ile kapatılabilir; o zaman formda e-posta alanı hiç görünmez.
- **Oylar** (`src/services/votes.ts`): Ziyaretçi yayındaki soruyu beğenir, beğenmez ya da oyunu geri alır. Üyelik
  yoktur; ziyaretçi rastgele cihaz çerezinin HMAC özetiyle tanınır ve bir soruya tek oy verir. Sayılar
  (`like_count`, `dislike_count`) sorunun satırındadır ve oy kaydıyla aynı toplu işlemde güncellenir: eski oyun
  payı düşülür, yenisi eklenir; aynı anda gelen istekler sayıları bozamaz. Aynı bağlantıdan bir soruya günde en
  çok 20, bütün sorulara günde en çok 300 yeni oy verilir (`src/shared/limits.ts`). Her oy işlemi (vermek,
  değiştirmek, geri almak) birkaç satır yazdığı için ayrıca günlük sayaçlarla sınırlıdır (`vote_counts`, göç `0013`;
  UTC günü): cihaz başına 100, ağ başına 600, bütün sitede 3000. Sınırdaki istek hiçbir şey yazmaz (429), oyu
  değişmeyen istek sayılmaz. Sınırlar önce okunan durumla, sonra toplu işlemin her yazmasında aynı SQL koşuluyla
  denetlenir (`VOTE_ALLOWED`): aynı anda gelen istekler okumada sınırın altında görünse de sınırı birlikte aşamaz.
  Koşulun her yazmada aynı sonucu vermesi için sayaçlar en son ve tek sorguda artar, oy kaydı silinip yeniden eklenmez
  (eklenir ya da değiştirilir). Aynı oy aynı anda iki kez gelirse sayılar bozulmaz, işlem iki kez sayılır. Site
  sınırı, veritabanının günlük yazma hakkını sitenin geri kalanına bırakır. Oy değişince yalnız sorunun sayfası önbellekten silinir (betiksiz tarayıcı oydan sonra oraya döner);
  listelerdeki sayılar en geç `PUBLIC_CACHE_SECONDS` sonra tazelenir. Oy kayıtları 30 gün sonra silinir, sayılar kalır (bu süreden sonra aynı cihaz o soruya
  yeniden oy verebilir; kişisel veriyi az tutmanın bilinen bedeli). Sayfalar önbellekten herkese aynı
  geldiği için düğmenin basılı hâlini tarayıcı betiği kurar: oy, sunucunun döndüğü sayılar ve sunucu saatiyle
  tarayıcıda saklanır; sayfadaki sayılar daha eskiyse (önbellekteki kopya, "geri" ile dönülen sayfa, başka sekme)
  kayıttaki sayılar gösterilir. Betik çalışmazsa form gönderilir ve soru sayfasına dönülür.

### Cevap dosyaları (video ve ses kaydı)

Hoca cevaba panelden bir video (5. aşama, 12 Aralık 2026) ya da ses kaydı (13 Aralık 2026) ekler. Dosya sitenin
kendi deposunda (`UPLOADS`, kapalı) durur ve Worker sunar; YouTube'a ya da başka bir şirkete gitmez. Sınırlar ve saf
yardımcılar `src/shared/video.ts`, sunucu `src/lib/videos.ts`, `src/services/videos.ts` ve
`src/routes/admin/videos.tsx` (iki tür için aynı uçlar: videolar `/yonetim/videolar`, ses kayıtları
`/yonetim/sesler` altında), tarayıcı tarafı `src/client/video-upload.ts` dosyasındadır. Videolar `answer_videos`,
ses kayıtları `answer_audios` tablosundadır (göç `0009`: yalnız yeni tablo, eski kod etkilenmez).

- **Sınırlar (depo sahibinin kararları):** Bir soruya en çok bir dosya eklenir: video ya da ses kaydı. Dosya en çok
  10 dakika olur. Soruda dosya varken yenisi eklenmez (409); hoca önce şimdikini siler. Deponun ücretsiz alanı 10
  GB'tır ve iki kovadaki bütün dosyalar (fotoğraflar dahil) bu alana sayılır. Alan dolunca yeni dosya yüklenmez; site
  ücret yazmaz. Hoca **Öğrenciler → Cevap dosyaları** sayfasında kullanılan ve boş alanı görür, eski videoları ve ses
  kayıtlarını silerek yer açar. Alanın %80'i dolunca panel uyarır.
- **Boş yer iki kez denetlenir:** Yükleme başlarken kovalar sayılır (anlaşılır uyarı için). Yüklemenin satırı
  koşullu sorguyla yazılır (`storageRoomGuard`, `src/services/videos.ts`): sayılan dosyalar, süren yüklemeler (iki
  tablodaki `uploading` satırları, sorgunun içinde sayılır), sayım başladıktan sonra hazır olanlar ve yeni dosya alanı
  aşmıyorsa. Aynı anda başlayan iki yükleme alanı birlikte aşamaz; koşul tutmazsa depo yeniden sayılır, yer yoksa
  uyarılır. Sayım sırasında tamamlanan dosya iki kez sayılabilir (yeniden sayımla düzelir), hiç sayılmaması olmaz.
  Ders notlarının resimlerinde (`storeNoteImage`) satır olmadığı için yalnız ilk denetim vardır: düzenleyici en çok üç
  resmi aynı anda yükler, alanın sınırındayken en çok bu kadarlık (birkaç MB) aşım olabilir.
- **Tek dosya kuralı iki tabloda:** Yüklemenin başında sorunun iki tablodaki hazır dosyalarına bakılır. Asıl güvence
  tamamlama sorgusundadır: dosya ancak soruda (iki tabloda da) hazır bir dosya yoksa hazır yapılır (`NOT EXISTS`).
  Aynı soruya iki sekmeden aynı anda dosya yüklenirse önce tamamlanan kalır; diğer yükleme ve dosyaları silinir, hocaya
  409 ve sayfayı yenilemesi söylenir. Her tabloda soru başına tek hazır satır ayrıca benzersiz dizinle korunur.
- **Tarayıcıda hazırlama:** Dosya tarayıcıda Mediabunny ile (tarayıcının kendi kodekleri, WebCodecs) hazırlanır.
  - **Video** en çok 1280×720'ye (dikey videoda 720×1280) çevrilir: H.264 görüntü (2 Mbit/sn, en çok 30 kare/sn) ve
    AAC ses (128 kbit/sn). 10 dakikalık video yaklaşık 160 MB olur. Döndürme bilgisi karelere işlenir. Videonun bir
    karesinden kapak görseli (JPEG) çıkarılır. Zaten sitenin biçiminde ve küçük olan video çevrilmeden yeniden
    paketlenir (`isSmallVideo`): H.264 Baseline, Main ya da High; en çok 720p ve 30 kare/sn; döndürme bilgisi yok; ses
    yoksa ya da en çok iki kanallı AAC; toplam bit hızı 2,128 Mbit/sn'yi aşmıyor. Çevirmek böyle bir videoyu büyütür
    (hedef bit hızı kaynağınkinden yüksek) ve görüntüsünü bir kez daha bozar.
  - **Ses kaydı** AAC'ye (M4A; tek kanal, 48 kHz, 96 kbit/sn) çevrilir; 10 dakika yaklaşık 7 MB olur. Zaten AAC olan
    ve 160 kbit/sn'yi aşmayan kayıt (telefonların ses kaydedicisi) çevrilmeden yeniden paketlenir. Okunan biçimler:
    M4A/MP4, MOV, MP3, WAV, OGG, WebM, MKV, AAC, FLAC. Ses dosyasındaki kapak görüntüsü atılır. En çok 40 MB.
  - İki türde de telefonun eklediği üst bilgiler (konum, cihaz) atılır ve oynatma bilgisi dosyanın başına yazılır.
  - Tarayıcı çeviremiyorsa (WebCodecs ya da kodlayıcı yoksa) ve dosya zaten sitenin biçimindeyse (H.264 ve AAC), dosya
    küçültülmeden yeniden paketlenir (video en çok 300 MB). Değilse hocaya dosyayı bilgisayarda Chrome ya da Edge ile
    yüklemesi söylenir.
  - Mediabunny (MPL-2.0) yalnız soru ekranında yüklenir (yaklaşık 140 KB, sıkıştırılmış). Derlenen dosyanın başında
    lisans notu ve kaynak kodunun adresi vardır (`scripts/build.mjs`).
- **Tarayıcıda kayıt:** "Ses ya da video ekle" düğmesi seçenekleri açar: dosya seçmek ya da kamerayla, mikrofonla
  kaydetmek. Kayıt `MediaRecorder` ile yapılır: tarayıcının kaydedebildiği ilk biçim seçilir, önce sitenin biçimi
  (MP4: H.264 ve AAC; `pickRecorderType`). Video 2 Mbit/sn, ses 128 kbit/sn kaydedilir; 10 dakika dolunca kayıt
  kendiliğinden biter. Kayıt bitince kamera ve mikrofon hemen kapanır, kayıt sayfada önizlenir (`blob:` adresi);
  **Yükle** ile seçilen bir dosya gibi hazırlanıp yüklenir. Ön kamera önizlemede ayna gibi gösterilir, kayıt
  çevrilmez; iki kameralı cihazda kamera çevrilebilir.
  - Kayıt başlamadan tarayıcının kaydı sitenin biçiminde yapıp yapamayacağına ya da o biçime çevirip çeviremeyeceğine
    bakılır (`recordingUsable`). Yapamıyorsa (Linux'taki Chrome gibi AAC üretemeyen tarayıcılar; Firefox'ta
    denenmedi) kamera ve mikrofon hiç açılmaz; hocaya kaydı cihazının kendi uygulamasıyla yapıp dosya olarak seçmesi
    söylenir.
  - Kamera ve mikrofon izni yalnız soru ekranında açıktır: o sayfada `Permissions-Policy: camera=(self),
    microphone=(self)` ve CSP'de `media-src 'self' blob:` vardır (`CspNeeds.recorder`). Bütün diğer sayfalarda
    `camera=()`, `microphone=()` ve `media-src 'self'`.
- **Bellek:** Video için oynatma bilgisi (MP4'ün `moov` kutusu) dosyanın başına yer ayrılarak yazılır
  (`fastStart: "reserve"`) ve çevrilen video doğrudan 8 MiB'lık yükleme parçalarına yazılır (`VideoParts`). 10
  dakikalık 720p videoda sayfanın belleği en çok yaklaşık 395 MB olur (Chromium'da ölçüldü). Bütün videoyu bellekte
  toplayan yol (`"in-memory"`) yaklaşık 570 MB'a çıkıyordu. Ayrılan yerin kullanılmayan kısmı dosyada boş kalır: 10
  dakikada yaklaşık 3 MB, dosyanın %2'si kadar. Ses kaydı küçük olduğu için bellekte hazırlanır (`"in-memory"`).
- **Yükleme:** R2'nin çok parçalı yüklemesiyle yapılır (iki tür için aynı akış).
  1. Tarayıcı `POST …/yeni` ile dosyanın boyutunu ve süresini (videoda en-boyunu da) gönderir.
  2. Sunucu bu bilgileri denetler, soruda dosya olmadığına ve depoda yer olduğuna bakar; süren yüklemelerin ayırdığı
     alan da sayılır. Sonra çok parçalı yüklemeyi açar ve satırı `uploading` durumunda ekler.
  3. Kapak (yalnız videoda) ve parçalar `PUT` ile gelir: aynı anda 3 parça yüklenir, ağ hatasında bir parça 4 kez
     yeniden denenir. Parçanın gövdesi Worker'ın belleğine alınmadan R2'ye akar. Uzunluğu tam olarak beklenen kadar
     olmalıdır (8 MiB, son parça kalan kadar). `PUT` istekleri CSRF belirtecini `X-CSRF-Token` başlığında taşır; köken
     denetimi bunlarda da yapılır.
  4. `tamamla` parçaları birleştirir, dosyanın boyutunu ve MP4 olduğunu (`ftyp` kutusu; ses kaydı da M4A, yani MP4)
     denetler. Dosyayı hazır yapan sorgu, işlem kaydıyla birlikte tek toplu işlemdedir.

  Yükleme ya da kayıt sürerken (önizlenen kayıt yüklenmemişken de) cevap formu gönderilmez, sayfadan çıkılmak
  istenince tarayıcı uyarır. **Vazgeç** yüklemeyi iptal eder.
- **Sunma:** Video `/video/<id>`, kapağı `/video/<id>/kapak`, ses kaydı `/ses/<id>` adresinden sunulur.
  - Soru yayındaysa adres herkese açıktır. Yayında değilse (yalnız soran kişiye özel cevap, panelde önizleme) adres
    yalnız imzalıyken açılır: HMAC'li, 6 saat geçerli, paylaşılan önbelleğe girmez, arama motorlarına kapalıdır. İmza
    türe bağlıdır: bir videonun imzası aynı numaralı ses kaydını açmaz.
  - Dosya parça parça sunulur (`Range`, 206). İleri sarınca yalnız gereken bölüm iner. `If-None-Match` ile 304 döner;
    `If-Range` da desteklenir.
  - Yanıtlarda `Content-Security-Policy: default-src 'none'; sandbox` ve `nosniff` vardır.
  - Sayfada tarayıcının kendi oynatıcısı kullanılır. Kapak varsa video, oynatılana kadar indirilmez (`preload="none"`);
    ses kaydının yalnız başı (süresi) iner (`preload="metadata"`).
- **Depo ile veritabanı:** `uploading` durumundaki satır, dosyalarının "kullanılmazsa silinecek" işaretidir;
  fotoğraflardaki `storage_trash` bekleme payının yerini tutar. Satır, depoya bir şey yazılmadan önce eklenir.
  - Yükleme 6 saatte tamamlanmazsa 15 dakikalık bakım görevi (turda en çok 5) yüklemeyi iptal eder, dosyalarını siler
    ve satırı kaldırır. R2 de yarım kalan yüklemeyi 7 günde kendisi siler.
  - Silinen dosyalar, silme sorgusuyla aynı toplu işlemde `storage_trash`'e işaretlenir.
  - Soru silinince, istenmeyen işaretlenince, soran kişi sorusunu silince ve saklama süresi dolunca cevap dosyası da
    silinir.
- **Cevabın tek içeriği:** Cevap yalnız bir dosyadan (video ya da ses kaydı) oluşabilir. O durumda dosya silinmez,
  çünkü cevap boş kalırdı. Kural silme sorgusunun içinde denetlenir: aynı anda başka bir sekmede cevabın metni silinse
  de bozulmaz. Tersi de korunur: metinsiz bir cevap kaydedilirken dosya aynı anda silinirse kayıt yazılmaz (409).
- **Panel:** **Öğrenciler → Cevap dosyaları** (`/yonetim/videolar`) sayfasında depo göstergesi ve dosyaların listesi
  vardır (türüyle; en yeni, en eski ve en büyük sırasıyla), her dosyanın yanında **Sil** düğmesi durur. Soru
  ekranındaki **Cevap dosyası** alanında ekleme seçenekleri, kayıt, ilerleme, önizleme ve silme düğmesi bulunur.
  Soruda dosya varken ekle düğmesi pasiftir (`aria-disabled`); basılınca neden eklenemediği yazılır.

### Yorumlar

Ziyaretçiler cevabın altına yorum yazar, birbirinin yorumuna da cevap verir (13 Aralık 2026). Depo sahibinin kararları:
her yorum ve cevap yönetici onayından sonra yayınlanır; yazan kişi takip bağlantısıyla izler; yorumda yazı (en çok
sorunun yarısı kadar, 1000 karakter) ve en çok bir fotoğraf olur; hoca her yoruma yazıyla ve bir dosyayla (video ya da
ses kaydı) cevap verebilir; yeni yorum gelince hocaya e-posta gider (kapatılabilir). Ziyaretçi tarafı
`src/services/comments.ts`, panel `src/services/comment-moderation.ts` ve `src/routes/admin/comments.tsx`, görünümler
`src/views/public/comments.tsx` ve `src/views/admin/comments.tsx` dosyalarındadır. Tablolar `question_comments` ve
`comment_images` (göç `0010`).

- **İki düzey:** Soruya yazılan yorum (`parent_id` boş) ve bir yoruma yazılan cevap. Cevaba cevap yazılmaz; cevaplar
  yorumun altında sırayla akar. "Cevap yaz" bağlantısı yalnız yayındaki yorumlarda ve yorum formu açıkken görünür.
  Yorum silinince cevapları da silinir.
- **Gönderme:** Form ayrı bir sayfadadır (`/sorular/<id>/yorum`, cevapta `?cevap=<yorum>`); önbelleğe alınmaz, arama
  motorlarına kapalıdır. Yalnız yayındaki bir soruya ve yayındaki bir yoruma yazılır. Soru göndermedeki korumalar
  aynen uygulanır: imzalı zaman damgası, tuzak alan, Turnstile, tekrar gönderim anahtarı, içerik süzgeci ve günlük
  sınırlar (son 24 saatte cihaz başına varsayılan 5, bağlantı başına 30; yorum ve cevap birlikte sayılır). Metin 2–1000
  karakter, takma ad isteğe bağlıdır (2–30). Fotoğraf sunucuda yeniden kurulur, üst bilgileri atılır ve kapalı `UPLOADS`
  kovasına yazılır. Sınırlar sorudaki gibi gönderim kaydından sayılır (yukarıda: "Soru-cevap"): yazan kişinin
  sildiği yorum da o gün sınıra sayılır. Kayıt yalnız yorum gerçekten yazıldıysa yazılır (aynı koşulla, aynı toplu
  işlemde). Yorum satırına özet yazılmaz.
- **Takip:** `/yorum-takip#<bağlantı>`, soru takibindeki gibidir (veritabanında yalnız özeti durur). Yazan kişi durumu,
  özgün metnini, fotoğrafını (yayında gizlenmiş olsa da), hocanın cevabını ve yorumuna gelen yayındaki cevapları görür;
  cevap yazdıysa cevap yazdığı yorumu da. Yorumunu oradan kalıcı olarak siler: cevapları, fotoğrafı, hocanın cevap
  dosyası ve kuyrukta bekleyen e-postası da silinir. "Sorularım" sayfası bu tarayıcıdan gönderilen yorumları da
  listeler (`localStorage`'da `kb-yorumlarim`; durumlar `/api/yorumlar/durum`'dan).
- **Panel:** **Öğrenciler → Yorumlar** (`/yonetim/yorumlar`): Bekleyen, Yayında, Yayınlanmayan ve Hepsi sekmeleri,
  arama ve soru süzgeci (`?soru=`; soru ekranındaki "Yorumlar" satırı buraya götürür). Yorum ekranında yazanın özgün
  metni değişmez. Hoca sitede görünecek metni (`public_body`) ve takma adı düzeltir, fotoğrafı "Yayında göster"
  kutusuyla gizler, cevabını yazar (Markdown) ve bir dosya ekler. Dosya, cevap dosyalarıyla aynı yoldan yüklenir ve
  aynı tablolarda `comment_id` ile durur. Yükleyici yorumla birlikte ekrandaki sorunun kimliğini de gönderir; yorum o
  soruya ait değilse yükleme reddedilir (404). İşlemler: **Yayınla**, **Kaydet**, **Yayından kaldır** (yayında
  değilse **Yayınlama**), **Kalıcı olarak sil**. Kayıt sürüm koşuludur (409). Menü ve pano onay bekleyenlerin
  sayısını gösterir.
- **Sitede:** Soru sayfasının altında "Yorumlar" bölümü. Yalnız yayındaki yorumlar ve yayındaki yorumların yayındaki
  cevapları görünür; soru yayında değilse hiçbiri görünmez. Görünen metin `public_body`'dir; özgün metne hiç
  dönülmez. Tarih ilk yayın günüdür (`published_at`; onayın gecikmesi görünmez), sıra da ona göredir. Bir soru
  sayfasında en çok 300 yorum ve cevap gösterilir. Hocanın cevabı yorumun içinde, dosyası tarayıcının oynatıcısıyla
  görünür. Cevabın günü, metnin ve dosyanın ilk hazır olduğu anların en erkenidir. Soru kartındaki cevap türü yalnız
  sorunun kendi dosyasından gelir.
- **Dosyalar:** Fotoğraf `/yorum-gorseli/<id>` adresinden sunulur. Yorum (cevapsa bağlı olduğu yorum da) ve sorusu
  yayındayken ve fotoğraf yayında gösteriliyorsa adres herkese açıktır; değilse yalnız imzalıyken açılır (takip
  sayfası, panel). İmza anahtarı soru fotoğraflarınınkinden ayrıdır. Arama motorlarına kapalıdır (`noindex`,
  `robots.txt`). Hocanın cevap dosyası da aynı kurala uyar. Yoruma en çok bir hazır dosya eklenir (benzersiz dizin);
  soruda tek dosya kuralı yalnız sorunun kendi dosyalarını (`comment_id` boş) kapsar.
- **E-posta:** Yeni yorumda ve cevapta hocaya "Yeni yorum (onay bekliyor)" ya da "Yeni cevap (onay bekliyor)" gider
  (**Ayarlar → Yorumlar**'dan kapanır). Kuyruktaki e-posta yoruma bağlıdır (`email_outbox.comment_id`): yorum
  silinince, içinde yorumdan bir alıntı olan bekleyen e-postası da silinir.
- **Silme ve saklama:** Soru silinince, istenmeyen işaretlenince ya da soran kişi sorusunu silince yorumları da
  (cevapları, fotoğrafları ve dosyalarıyla) silinir. Onay bekleyen yorumlar gönderildikleri günden, yayınlanmayanlar
  karardan 90 gün sonra silinir (`LIMITS.comment.retentionDays`; KVKK metni bölüm 6). Yayından kaldırılan yorum
  yayınlanmayan sayılır.
- **Ayarlar:** **Ayarlar → Yorumlar** (`comments`): formun açık olması (kapalıyken yayındaki yorumlar görünür, yeni
  yorum ve cevap yazılamaz, form sayfası kapalı mesajını gösterir), iki günlük sınır, e-posta. Yazılar **Sayfa
  metinleri → Soru-Cevap**'tadır; formun açıklaması ve gönderildi mesajı yorumda ve cevapta ortaktır.
- **Göç `0010`:** Yeni tablolar ve üç boş sütun (`answer_videos.comment_id`, `answer_audios.comment_id`,
  `email_outbox.comment_id`). Cevap dosyalarının "soruda tek hazır dosya" dizinleri yalnız sorunun kendi dosyalarını
  kapsayacak biçimde yeniden kurulur. Arada çalışan eski kod yeni tabloları görmez; `comment_id` dolu satır olmadığı
  için dizinlerin değişmesi onun için bir şey değiştirmez.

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
  Biten yayın (`ended`) yeniden açılamaz: bitişte sohbeti kapanmış, canlı sorusu ve soru seti bitmiştir. Formda durum
  yalnız "Bitti" olur, sunucu da başka bir durumu reddeder (`LIVE_ENDED_LOCKED`, `src/admin/resources.ts`); yeniden
  yayın için yeni kayıt eklenir.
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

## Canlı sohbet

Sohbet yalnız yayın sayfasındadır ve yayın planlıyken ya da sürerken açıktır. Her yayının bir sohbet odası
vardır: SQLite tabanlı bir Durable Object (`src/chat/room.ts`, sınıf `ChatRoom`, bağ `CHAT_ROOMS`; Workers
ücretsiz planı yalnız SQLite tabanlı Durable Object'leri destekler). Odanın adı yayının numarasından türetilir
(`yayin-<numara>`); bir yayının bütün izleyicileri aynı odaya bağlanır. Sorgulama (polling) yerine WebSocket
seçildi: bin izleyicinin birkaç saniyede bir sorması ücretsiz planın günlük 100.000 istek sınırını aşar.

```text
 Tarayıcı ──WebSocket /api/canli-yayin/sohbet?yayin=N──▶ Worker ──▶ Sohbet odası (Durable Object)
          ──POST /api/canli-yayin/sohbet/katil─────────▶ Worker    SQLite: mesajlar, takma adlar, engeller
            (takma ad + Turnstile → imzalı bilet, 5 dk)            (en çok 24 saat)
 Panel ──WebSocket /yonetim/canli-sohbet/N/baglan (yalnız dinler)──▶ oda
       ──form (onayla, sil, engelle, mod…) ─▶ Worker ──RPC──▶ oda
```

- **Bağlantı** (`src/routes/chat.ts`): Worker bağlantıyı açmadan önce kökeni (yalnız sitenin kendi sayfaları),
  yayını (yoksa 404, bittiyse 410) denetler; cihaz ve IP özetlerini (HMAC) başlıkla odaya iletir. Odaya Worker
  dışından ulaşılamaz. Oda **WebSocket Hibernation API** ile çalışır: boşta kalınca bellekten çıkar, bağlantılar
  açık kalır ve beklerken süre ücreti işlemez. Bağlantıya özgü bilgi (yayın, rol, cihaz özeti, açılış anı)
  bağlantının ekinde durur. Tarayıcı 30 saniyede bir `ping` gönderir; oda uyandırılmadan `pong` ile cevaplanır
  (`setWebSocketAutoResponse`). CSP'nin `connect-src` yönergesine sitenin kendi `wss://` adresi eklenir (yalnız
  sohbetli sayfada).
- **Protokol** (`src/shared/chat.ts`): JSON çerçeveler, kısa alan adlarıyla. Bağlanan tarayıcıya önce odanın durumu
  (`hello`: mod, yavaş mod, yayının durumu, sunucu saati, bu cihazın takma adı ve onay bekleyen mesajları) ve son
  50 mesaj (`history`) gider; sonra yeni mesaj (`msg`), silme (`del`), temizleme (`clear`), mod (`mode`), yayın
  durumu (`status`) ve bitiş (`end`) çerçeveleri gelir. Yönetim ekranının bağlantısı ayrıca onay kuyruğunu,
  engelleri ve izleyici sayısını alır; yalnız dinler, işlemler panelin formlarıyla (oturum ve CSRF denetiminden
  geçerek) yapılır ve Worker odayı RPC ile çağırır.
- **Katılım:** İzleyici okumak için katılmaz; yazmak için takma ad seçer. Ad tarayıcıda denetlenir (yalnız
  uyarı), Worker'da kesin olarak: uzunluk, izinli karakterler, içerik filtresi ve panelden eklenen kelimeler,
  ayrılmış adlar ("hoca", "yönetici", "admin" içerenler ve panelde yönetici mesajları için seçilen ad). Harfler yalnız
  Latin alfabesinden olabilir (Türkçe ve vurgulu harfler dahil; ad sadeleştirilince düz `a-z` kalmalı): başka
  alfabelerin benzer harfleriyle ("Кadir") ayrılmış ad taklit edilemez. Sonra
  Turnstile doğrulanır ve kısa ömürlü (5 dakika), imzalı bir **sohbet bileti** verilir (`src/lib/chat-ticket.ts`:
  yayın, cihaz özeti, takma ad, süre; HMAC). Bilet bağlantıdan odaya gönderilir; oda imzayı, süreyi, yayını ve
  cihazı denetler, takma adın bu odada başka bir cihaza ait olmadığına bakar. Cihaz, soru oylarındaki rastgele
  cihaz çerezinin özetiyle tanınır: aynı tarayıcının bütün sekmeleri aynı adla yazar.
- **Modlar** (yayının kaydında; panelde yayının kaydından ya da Canlı sohbet ekranından değişir): `closed` (kimse
  yazamaz), `admins` (yalnız yönetici, panelden), `approval` (izleyicinin mesajı onay kuyruğuna düşer; yazan "onay
  bekliyor" görür; onaylanınca herkese görünür, reddedilirse yalnız yazanı "onaylanmadı" görür; kuyrukta en çok 300
  mesaj, bir cihazın en çok 3 mesajı bekler: `LIMITS.chat.queueMax`, `pendingPerDevice`), `open` (kurallardan geçen
  mesaj hemen görünür). Mod ya da yavaş mod değişince, yayın bitince ya da silinince, odanın okuduğu bir ayar
  (`CHAT_ROOM_SETTINGS`, `src/lib/settings.ts`: yasaklı kelimeler, canlı soru, ağ sınırı) panelden değişince Worker
  ilgili odaları uyarır (`src/services/chat.ts`, `refresh`); oda ayarları D1'den yeniden okur ve değişeni bağlı
  herkese hemen bildirir. Uyarı bir sebeple ulaşmazsa oda ayarları en çok bir dakikada bir kendisi yeniden okur. Mod
  değişikliği de sürüm koşuluna bağlıdır (409).
- **Filtre ve sınırlar** (`LIMITS.chat`, `src/shared/limits.ts`): mesaj en çok 300 karakter; bağlantı, alan adı,
  IP ve e-posta adresi yasak; içerik filtresi (`src/shared/content-filter.ts`) panelden eklenen kelimelerle
  birlikte. Tarayıcı aynı denetimi gönderimden önce yapıp uyarır, kararı oda verir. Yavaş mod (yayın başına,
  panelden), cihaz başına dakikada 6 mesaj, cihaz başına bir yayına 5, aynı ağdan (IP) 100 bağlantı (**Ayarlar → Canlı
  sohbet**'ten 20–500 arasında değişir: `chatRoom.connectionsPerIp`); onay kuyruğu en çok 300 mesaj. Bir bağlantıdan 10
  saniyede 20'den çok ya da 4096 karakterden uzun çerçeve gelirse bağlantı kapatılır.
- **Bağlantı sınırı dolunca:** Oda bağlantıyı kabul edip hemen nedenini bildiren kodla kapatır (`refuseConnection`: ağ
  için 4001, tarayıcı için 4002; HTTP 429 tarayıcıya yalnız "bağlantı kurulamadı" diye ulaşırdı). Reddedilen bağlantı
  odaya kaydedilmez ve sınıra sayılmaz. Sınır yalnız yeni bağlantıya uygulanır: ağın sınırı panelden düşürülünce bağlı
  izleyici koparılmaz. Tarayıcı nedeni sohbetin durum satırında yazar ("Bu internet bağlantısından … sohbete çok kişi
  bağlı", "… başka sekmelerinde de açık") ve 1, 2, 4, en çok 5 dakikada bir yeniden dener (`crowdedReconnectDelay`;
  sekmeye dönülünce hemen). Her deneme bir Worker ve bir oda isteği harcar; sık deneme ücretsiz planın günlük
  isteklerini tüketirdi. Reddedilen bağlantılar Workers Logs'a `chat_connection_refused` olarak yazılır (yayın ve kod;
  kişisel veri yok).
- **Moderasyon:** silme, engelleme (izleyicinin bütün mesajları silinir; engel yalnız o yayında ve en çok 24
  saat), engeli kaldırma, onay ve ret, sohbeti temizleme, yönetici olarak yazma (panelde seçilen adla ve
  rozetle). İşlem kaydına işlem ve yayın yazılır; takma ad ya da mesaj yazılmaz (24 saat kuralı).
- **Yayının bitmesi:** YouTube bitişi bildirince, panelde "Yayını bitir"e basılınca ya da başlangıçtan 12 saat
  geçince oda izleyicilere önce yayının durumunu (sayfadaki sayaç "Yayın sona erdi"ye döner), sonra bitişi
  bildirir ve izleyici bağlantılarını 4000 koduyla kapatır; tarayıcı yeniden bağlanmaz. Yönetim ekranı açık
  kalır. Yayın silinirse bütün bağlantılar kapanır ve odanın bütün depolaması silinir.
- **Yeniden bağlanma** (`src/client/chat.ts`): kopan bağlantı artan aralıklarla (1, 2, 4, 8, 16, en çok 30
  saniye; her bekleme yarısıyla tamamı arasında rastgele, sunucu yeniden açılınca herkes aynı anda bağlanmasın)
  yeniden açılır. Gelen son mesajlarla ekran birleştirilir: arada gelenler eklenir, arada silinenler kalkar.
  Bağlantı açıkken yayın sayfası durum sorgusunu (yukarıda, geri sayım) yapmaz; saati ve durumu bağlantıdan
  alır. Bağlantı koparsa sorgu kaldığı yerden sürer.
- **Yönetim ekranı bağlanamazsa** (`src/client/moderation.ts`): tarayıcı WebSocket'in neden açılmadığını söylemez.
  Dört denemede bağlanılamazsa ekran nedeni bağlantı adresine sıradan bir istekle sorar ve yazar: 426 dönerse oturum
  açıktır, bağlantıyı ağ ya da bir eklenti engelliyordur; giriş sayfasına yönlendirme ya da 401/403 dönerse oturum
  bitmiştir; istek hiç gitmezse internet yoktur. Neden her başarısız denemede yeniden sorulur (ağ ya da oturum bu arada
  değişebilir); internet gelince eski neden silinir. Denemeler sürer: bağlantı gelince ekran kendiliğinden eşitlenir.
- **Saklama (KVKK):** sohbetle ilgili hiçbir kişisel veri 24 saatten uzun tutulmaz. Mesajlar, onay kuyruğu, takma adlar,
  cihaz özetleri ve engeller yazıldıkları andan 23 saat 45 dakika sonra odanın zamanlayıcısıyla (alarm) silinir;
  zamanlayıcı her zaman en eski kaydın silinme anına kurulur (süreli soru seti sürerken setin sıradaki adımı daha
  önceyse ona; aşağıda: "Soru setleri"). Oda boşalınca ve kişisel veri kalmayınca bütün depolama silinir. IP özeti hiç
  yazılmaz, yalnız bağlantı açıkken bağlantının etiketinde durur. Bağlantıların ekleri de bu süreyi aşmasın diye o kadar
  eski bağlantılar kapatılır (tarayıcı yeniden bağlanır). İşlem kaydı ve D1'de sohbete ait kişisel veri yoktur. Test:
  `test/integration/chat.test.ts` ("kişisel verilerin saklanması").
- **Performans:** bir mesaj bir kez JSON'a çevrilir; aynı metin bütün bağlantılara gider. Sık okunanlar (son
  mesajlar, engeller, kuyruk uzunluğu, yayının ayarları) bellekte tutulur. Ücretsiz planda bir çağrının işlemci
  süresi 10 ms ile sınırlıdır ve sınır izleyici sayısıyla büyümez; bu yüzden oda bir çağrıda en çok 400
  bağlantıya gönderir (`LIMITS.chat.fanoutPerCall`). Daha çok izleyici varsa kalanı, odanın kendine yaptığı
  sonraki çağrılarla (`drain`) gider; her çağrının kendi işlemci süresi vardır. Bekleyen gönderim varken gelen
  yeni çerçeve sıraya girer; her bağlantı çerçeveleri gönderildikleri sırayla alır. Bu ek çağrılar istek sayılır:
  1000 izleyicide mesaj başına 2 ek istek.
- **Yük testi** (`scripts/sohbet-yuk-testi.mjs`, CI'da çalışmaz): kendi yerel sunucusunu kendi veri klasörüyle açar,
  1000 (ya da `--izleyici` ile verilen sayıda) WebSocket istemcisi bağlar (ağ başına 50, `--ag` ile değişir),
  yazanları katıştırır ve sürekli akışta ve patlamada gecikmeyi, sohbet odasının çağrı başına süresini
  (`CHAT_TIMING=1` iken oda her çağrının süresini günlüğe yazar) ve sunucu süreçlerinin işlemci süresini ölçer.
  Kullanım ve son ölçümler [YAYINA-ALMA.md](YAYINA-ALMA.md) belgesinin "İzleme ve sınırlar" bölümündedir.
- **Önizleme:** statik önizleme kopyasında sohbet çalışmaz; sohbet bölümünün yerinde bunu söyleyen bir not
  görünür (`scripts/onizleme/`).

### Canlı soru

Yayın sırasında izleyicilere şıklı (2–5 şık) ya da açık uçlu soru sorulur. Soru yöneticinin içeriğidir ve D1'de
durur (`live_questions`, göç `0004`). İzleyicilerin tek tek cevapları kişisel veridir: yayının sohbet odasında durur
ve 24 saat dolmadan silinir. Sohbetin bağlantısı kullanılır, soru için ayrı bağlantı açılmaz.

```text
 Panel ──form (yaz, yayınla, kapat, sil)──▶ Worker ──▶ D1 (live_questions) ──refresh──▶ oda ──"q"──▶ herkes
 Tarayıcı ──WebSocket: answer (soru, şık ya da yazı, bilet)──▶ oda: answers (SQLite, 24 saat), sayılar bellekte
          ◀── answered (cevaplayan cihaz) · qres (saniyede en çok bir) · q (kapanınca sonuç ve doğru şık)
 Tarayıcı ──POST /api/canli-yayin/soru/dogrula (Turnstile)──▶ Worker ──▶ imzalı bilet (5 dk) ve cihaz çerezi
```

- **Soru** (`src/routes/admin/live-questions.tsx`, `src/services/live-questions.ts`): yayının kaydında taslak olarak
  yazılır ya da hemen yayınlanır; yayın başına en çok 50 soru. Durumlar: taslak, yayında, kapandı. Bir yayında aynı
  anda tek soru yayındadır (veritabanında da tekil dizinle); yenisi yayınlanınca eskisi kapanır. Kapanan soru
  yeniden açılmaz, yayınlanan soru değiştirilemez (silinebilir). Kayıtlar sürüm koşuluna bağlıdır (409) ve tek
  `batch` içinde yazılır. İşlem kaydına sorunun ilk 80 karakteri ve yayın yazılır; cevap ya da takma ad yazılmaz.
  Yayınlama, kapatma ve silme odayı uyarır (`refreshChatRooms`); oda soruyu ayarlarla birlikte D1'den okur ve bağlı
  herkese bildirir. Soru sayfaya bağlantıdan gelir, sayfanın HTML'i değişmez; `purgePages` gerekmez. Bitmiş yayında
  soru yayınlanmaz; yayın bitince yayındaki soru sonucuyla kapanır.
- **Doğru şık sızmaz:** soru açıkken izleyiciye giden hiçbir çerçevede (`hello`, `q`) ve sayfanın HTML'inde doğru
  şık ya da sonuç yoktur. Soru kapanınca sonuç ve, panelde "Soru kapanınca doğru şıkkı göster" açıksa, doğru şık
  herkese gider. Yönetici ikisini her zaman görür. `hello` açık soruyu, bu cihazın cevabını ve cihazın doğrulanıp
  doğrulanmadığını da taşır: sayfayı yenileyen izleyici "Cevabın alındı" durumunu görür.
- **Cevap** (`answer` çerçevesi): oda sırayla denetler: yayın bitmemiş mi, soru açık mı, cihaz var mı, cihaz engelli
  mi; şıklı soruda şık numarası, açık uçluda sohbet mesajının kuralları (uzunluk, bağlantı yasağı, içerik filtresi).
  Cihaz başına bir cevap: `answers (question_id, device, …)` tablosunun birincil anahtarı ve
  `INSERT … ON CONFLICT DO NOTHING`. Cevap ve, sohbete düşüyorsa, mesajı tek `transactionSync` içinde yazılır.
- **Bot doğrulaması:** sohbete katılmamış izleyici şıklı soruyu takma adsız cevaplar. İlk cevaptan önce doğrulama
  ucu Turnstile'ı denetler, cihaz çerezini yazar ve 5 dakikalık imzalı bir bilet verir (sohbet biletinin takma adsız
  hâli). Oda bileti denetler ve cihazı o yayın için doğrulanmış sayar (`verified`, 24 saat); aynı yayının sonraki
  sorularında bilet gerekmez. Sohbete katılmış izleyici zaten doğrulanmıştır.
- **Açık uçlu cevap sohbetin moduna göre işlenir:** Herkese Açık modda mesaj olarak hemen yayınlanır, Onaylı modda
  onay kuyruğuna düşer. İkisinde de takma adla göründüğü için önce sohbete katılmak gerekir. Mesaj `r: 1` alanıyla
  gider ve sohbette "Soruya cevap" etiketiyle görünür. Sadece yönetici ve Yorum kapalı modlarında cevap sohbete
  düşmez: yalnız yönetici bağlantılarına gider (`qanswer`) ve odada saklanır; sonradan bağlanan yönetici bunları
  `qanswers` ile alır. Bu modlarda katılmamış izleyici de doğrulamayla cevaplar (panelde "Takma adsız izleyici").
- **Şıklı cevaplar sohbette** (panel ayarı, varsayılan kapalı): açıkken sohbete katılmış izleyicinin şıklı cevabı
  "B) …" biçiminde (şıklar yalnız harfse "B") mesaj olarak sohbete ya da onay kuyruğuna düşer. Katılmamış izleyicinin
  cevabı yalnız sayılır.
- **Sonuç yayını:** sayılar odanın belleğinde tutulur; her cevapta sorgu yapılmaz, oda uykudan uyanınca bir kez yeniden
  hesaplanır. Cevap gelince yalnız "değişti" işareti konur. Güncel sonuç tek bir çerçeveyle (`qres`) gider: şıklı soruda
  herkese (tarayıcı, cevaplamamış izleyiciye göstermez), açık uçluda yalnız yöneticiye. Sonraki sonuç, önceki sonuç
  bütün bağlantılara gittikten en az bir saniye sonra gönderilir (`tallyIntervalMs`, `setTimeout`; odanın tek `alarm`'ı
  silme ve soru setinin adımları içindir). Gönderim parçaları sırada bekleyen cevapların arkasında gecikse de bir
  izleyiciye saniyede birden çok sonuç gitmez ve gönderimler kuyrukta birikmez. Cevaplayan, güncel sonucu kendi
  cevabının onayıyla hemen alır (`answered`). Soru kapanınca son sonuç beklemeden gider ve D1'e yazılır (`result`): kişi
  başı cevaplar silindikten sonra da panel sonucu gösterir.
- **Yüzdeler** (`sharePercents`, `src/shared/live-question.ts`): en büyük kalan yöntemiyle, toplamları 100 olur.
- **Yayın sayfası** (`src/client/live-question.ts`, sohbet betiğine katılır): soru kartı sohbet penceresinde,
  mesajların altında durur. Pencerenin yüksekliği sabittir (`clamp(340px, 50vh, 460px)`): kart açılıp kapanırken ya
  da değişirken sayfa kaymaz, telefonda içeriği kaplamaz. Odadan gelen bir değişiklikte kart, sayfadaki boş iskeletin
  yeni bir kopyasıyla baştan çizilir; tarayıcı yeni öğeleri kayma saymaz. Kart pencereye sığmazsa (beş uzun şık, dar
  ekran) kendi içinde kayar; durum ve toplam cevap sorunun hemen altında olduğu için görünür kalır. Sonuçta "Doğru
  cevap" ve "Senin cevabın" etiketleri sığarsa şıkkın yanında durur. İzleyici kartı küçültebilir. Ekran okuyucu yeni
  soruyu ve durumu duyurur; saniyelik sonuç güncellemelerini okumaz. Betik kapalıyken sohbetin `noscript` notu
  görünür.
- **Panel:** Canlı sohbet ekranındaki "Canlı soru" kartı (`src/client/moderation-question.ts`) yayındaki soruyu,
  canlı sonucu, yalnız yöneticiye gelen açık uçlu cevapları ve hazır (taslak) soruları gösterir; soru buradan da
  yayınlanır ve kapatılır.
- **Saklama (KVKK):** cevaplar ve doğrulama kayıtları sohbetin 24 saat kuralına bağlıdır (odanın silme zamanlayıcısı);
  silinmeden önce açık sorunun sonucu D1'e yazılır. Test: `test/integration/live-questions.test.ts` ("kişisel
  verilerin saklanması").
- **Yazma bütçesi** (SQLite `rowsWritten` ile ölçüldü): cevap 2 satır (24 saat sonra silinmesi +1), cihazın yayındaki
  ilk doğrulaması 2 satır (+1), sohbete düşen cevap 7 satır (+2). Yük testinin "Canlı soru" senaryosu ve sonuçları
  [YAYINA-ALMA.md](YAYINA-ALMA.md) belgesinin "İzleme ve sınırlar" bölümündedir.
- **Önizleme:** statik önizleme kopyasında soru da çalışmaz; sohbetin yerindeki not ikisini birlikte anlatır.

### Soru setleri

Hoca soruları yayından önce panelde set olarak hazırlar, yayında Canlı sohbet ekranında seti seçip "Sırayla ver" der.
Setler ve soruları yöneticinin içeriğidir, kişisel veri içermez (göç `0006`). Setin sorusu yayınlanırken sıradan bir
canlı soruya kopyalanır: cevap, sonuç, saklama ve doğru şıkkın sızmaması yukarıdaki "Canlı soru" kurallarıyla aynıdır.

```text
 Panel ──Sırayla ver, Sıradaki soru, Duraklat, Devam et, Seti bitir──▶ Worker ──▶ D1 (live_question_runs,
                                                                                    live_questions) ──refresh──▶ oda
 Oda ──alarm (süreli sette soru ya da sonuç süresi doldu)──▶ tickRun ──▶ D1
 Oda ──"q" (süreli setin sorusunda kalan süre e)──▶ herkes · "run" (setin durumu)──▶ yönetim ekranları
```

- **Set** (`question_sets`, `question_set_items`; panel kaynakları `src/admin/resources.ts`): adı (yalnız panelde),
  soru süresi ve sonuç süresi. Soru süresi boşsa sıradaki soru hocanın "Sıradaki soru" düğmesiyle gelir; doluysa
  (10–600 sn) her soru o kadar sonra kendiliğinden kapanır, sonucu sonuç süresi (0–120 sn) kadar görünür, sonra
  sıradaki soru gelir. Setin soruları canlı soruyla aynı denetimden geçer (`validateQuestion`); sette en çok 50 soru
  olur. Setin kaydında soruları sırasıyla listelenir; eksik soru (ör. tek şıklı) işaretlenir ve yayında atlanır.
- **Süren set** (`live_question_runs`, yayın başına en çok bir satır; `src/services/question-runs.ts`): başlarken
  setin soru numaraları sırasıyla yazılır (`items`). Sorunun metni yayınlandığı anda okunur (`itemToQuestion`):
  sonradan değişen set sorusu yayınlanmış soruyu değiştirmez, silinen set sorusu atlanır. Her adım (başlatma,
  sıradaki soru, duraklatma, devam, bitirme, zamanlayıcının adımı) tek `batch` içinde yazılır ve süren setin
  sürümüne (`updated_at`) bağlıdır: panelden basılan düğme ile zamanlayıcı aynı adımı aynı anda atmaya kalksa da
  yalnız biri yazar; eski sürümle basılan "Sıradaki soru" 409 alır ve bir soru daha atlanmaz. İşlem kaydına setin
  adı, yayın ve sorunun ilk 80 karakteri yazılır; zamanlayıcının adımları "soru seti zamanlayıcısı" adıyla.
- **Kurallar:** set sürerken başka soru yayınlanmaz (taslak yazılabilir); önce set bitirilir. Setin son sorusu
  kapanınca (süre dolunca ya da hoca kapatınca, `closeLiveQuestion`) set biter. "Seti bitir" seti hemen bitirir;
  yayındaki soru açık kalır. Süreli sette hoca soruyu elle kapatırsa sonuç süresi başlar. Set, yayının 50 soru
  sınırına sığmıyorsa başlamaz; arada eklenen sorularla sınır dolarsa sıradaki soruyu vermeden biter. Yayın bitince
  set de biter.
- **Zamanlayıcı** (`src/chat/room.ts`): süreli setin sıradaki adımının anı (`due_at`) D1'dedir; adımı yayının sohbet
  odası atar (`tickRun`). Odanın tek alarmı vardır: kişisel verinin silinme anı ile setin sıradaki adımından hangisi
  önceyse ona kurulur. Oda bellekten çıksa da alarm çalışır; hangi yayının setini ilerleteceğini depolamadaki
  `soru-seti` anahtarından okur (set sürdükçe yayının numarası orada durur). Adım D1'e yazılamazsa 5 saniye sonra
  yeniden denenir. Duraklatılan sette evrenin kalan süresi saklanır (`paused_ms`) ve `due_at` boşalır; "Devam et"
  kalan süreyi o andan başlatır.
- **Kalan süre:** süreli setin yayındaki sorusunun çerçevesi (`q`, `hello`) kapanmaya kalan süreyi milisaniye olarak
  taşır (`e`). Tarayıcı bunu kendi tekdüze saatine (`performance.now`) ekleyip geri sayar; cihazın saati yanlış olsa
  da sayım doğrudur. Geri sayım soru kartının başlığının yanında durur ("Kalan süre 0:42"; yazısı panelden). Süre
  dolunca soruyu oda kapatır, tarayıcı kendiliğinden kapatmaz. Set duraklatılınca `e` gönderilmez, sayım kaybolur.
- **Panel:** Canlı sohbet ekranındaki "Canlı soru" kartının "Soru seti" bölümü (`src/client/moderation-question.ts`)
  seti seçtirir; süren setin sırasını, durumunu ve kalan süresini gösterir. Setin durumu odadan `run` çerçevesiyle
  gelir (bağlanınca ve set her değiştiğinde); düğmelerin cevabı da setin yeni hâlini taşır. Set sürerken hazır
  soruların "Yayınla" düğmeleri gizlenir.

## Kendini Dene

Hocanın panelden eklediği sorular (ör. tabela ve broşürlerdeki yazım yanlışları): şıklı (2–5 şık) ya da yazarak
cevaplanan, görselli ya da görselsiz. Sorular kategorilere ayrılır (`quiz_categories`, `quiz_questions`, göç `0005`).
Kategori bir **alıştırma** (her sorunun sonucu cevaptan hemen sonra) ya da bir **deneme sınavıdır** (sonuç sınavın
sonunda; aşağıda). Üyelik yoktur; ziyaretçi cihaz çerezinin özetiyle tanınır (oylardaki gibi).

```text
 Tarayıcı ──GET /kendini-dene/<kategori> (önbellekten, herkese aynı; doğru şık ve sayılar yok)──▶ Worker ──▶ D1
 Alıştırma:
 Tarayıcı ──POST /kendini-dene/<kategori>/<soru>/cevap (JSON)──▶ Worker: değerlendirir, ilk cevapsa sayar (batch)
          ◀── doğru mu · doğru cevap ve açıklama (ayara göre) · sayılar (ayara göre) · sayıldı mı, tekrar mı
 Alıştırmanın sonunda (tarayıcıda saklı cevaplarla):
 Tarayıcı ──POST /kendini-dene/<kategori>/sonuc (JSON)──▶ Worker: yeniden değerlendirir, hiçbir şey yazmaz
          ◀── cevaplanan soruların doğruları · herkesin ortalaması (ayara göre)
 Deneme sınavı (sınavın sonunda, bütün cevaplar birlikte):
 Tarayıcı ──POST /kendini-dene/<kategori>/sinav (JSON)──▶ Worker: bütün soruları değerlendirir, ilk cevapları sayar
          ◀── her sorunun sonucu (alıştırmadaki gibi) · 4 yanlış 1 doğruyu götürür mü
```

- **Kategori:** ad, kısa ad (adres), açıklama, varsayılan soru metni (sorunun kendi metni boşsa), sıra, sitede
  göster. Açıklamanın yalnız ilk satırı listedeki kartta görünür (`quizCardText`), tamamı kategorinin sayfasındadır:
  bölümlere ayrılmış bir alıştırmada ortak not her kartta tekrar etmez. Kategori başına iki ayar: **Cevaptan sonra**
  (doğru cevap ve açıklama, yalnız doğru mu yanlış mı, ya da hiçbiri) ve **her şıkkı kaç kişinin seçtiği**. **Tür**
  (`mode`): alıştırma ya da deneme sınavı; deneme sınavında ayrıca **süre** (dakika, 1–300; boşsa süresiz), **4 yanlış
  1 doğruyu götürür** (göç `0007`) ve **sonucun açılacağı zaman** (göç `0012`; aşağıda). İçinde soru olan kategori
  silinemez.
- **Sayfalar** (`src/routes/quiz.tsx`, `src/views/public/quiz.tsx`): `/kendini-dene` görünür kategorileri sırayla,
  `/kendini-dene/<kategori>` kategorinin yayındaki bütün sorularını listeler. İkisi de herkese aynıdır ve önbelleğe
  alınır. Doğru şık, kabul edilen cevaplar, açıklama ve sayılar sayfada yoktur (`src/data/quiz.ts` onları okumaz);
  yalnız cevabın yanıtıyla gelir. Görselin genişliği ve yüksekliği sayfada yazılıdır: görsel yüklenirken sayfa
  kaymaz. Menüdeki bağlantı ve ana sayfanın şeridi, görünür bir kategoride yayında soru varsa çizilir; yoksa ikisi
  de çizilmez (boş bir sayfaya götürmezler). Ana sayfada "Soru sor" şeridi yoktur; Soru sor menüde ve üst çubuktadır.
- **Ortak metin** (`quiz_passages`, göç `0015`): "4–6. soruları aşağıdaki metne göre cevaplayın" gibi, birkaç sorunun
  bağlı olduğu metin ve görsel. Metin her sorunun üstünde açılır kapanır bir kutudadır: sorular tek tek gelirken
  (betikle) hep açık, sonuçta kapalıdır; betik kapalıyken grubun ilk sorusunda açık gelir. Aynı metnin soruları her
  yerde art arda gelir ve kendi sıralarını korur (`passageGroups`): sayfada, sınavın değerlendirilmesinde ve betiksiz
  sonuçta sıra aynıdır; deneme sınavında karışırken grup tek parça gibi taşınır. Metin ve soruları aynı kategoridedir:
  metnin kategorisi panelde değişince soruları da aynı `batch` içinde taşınır.
- **Altı çizili yazı** (`++metin++`, `src/shared/markup.ts`): sitenin bütün Markdown alanlarında ve şıklarda geçer;
  sayfada `<u>` olur. Panelde soru metni, açıklama, ortak metin ve şıkların üstünde biçim düğmeleri vardır (kalın,
  italik, altı çizili; Ctrl+B, I, U; `src/client/form-tools.ts`, kuralları `mark-rules.ts`). Betik kapalıyken işaretler
  elle yazılır.
- **Tarayıcı** (`src/client/quiz.ts`, yalnız bu sayfalarda yüklenir): soruları tek tek gösterir ("Soru 3 / 12",
  adres `#soru-3`), cevabı sayfa yenilenmeden gönderir ve sonucu kartta açar. Adres ancak ziyaretçi ilerleyince ya da
  cevap verince değişir: sayfa açılırken değişseydi tarayıcı soruya kayar, başlık ve açıklama görünmezdi. Ekrandaki sorunun görseli inince
  sıradakininkini indirir (yalnız bir sonrakini). Cevaplar yalnız bu tarayıcıda saklanır (`localStorage`; sunucuda
  cevap metni ve kime ait olduğu durmaz): dönen ziyaretçi kaldığı sorudan devam eder, son sorudan sonra sonuç gelir;
  kategoriler sayfasında düğme "Devam et" ya da "Sonucu gör" olur. Betik kapalıyken sorular alt alta görünür, cevap
  form olarak gider ve sonuç ayrı bir sayfada gelir (`…/<soru>/cevap`, ziyaretçiye özel, `no-store`); alıştırmanın
  sonundaki sonuç yalnız betikledir. Sonucun görünüşü iki yolda aynıdır: betik, sunucudaki `QuizResultView` ile aynı
  yapıyı kurar.
- **Alıştırmanın sonu** (`QuizEnd`, `practiceSummary`): doğru, yanlış ve boş sayısı, başarı yüzdesi (doğruların bütün
  sorulara oranı: boş bırakılan soru da düşürür) ve soruların işaretleri tarayıcıda saklı cevaplardan hemen çizilir.
  Geri kalanı sunucudan gelir (`…/sonuc`; saklı cevaplar form alanlarının adlarıyla gider): **herkesin ortalaması**
  (kategoride istatistik gösteriliyorsa) ve **yanlışların doğruları** (doğru cevap gösteriliyorsa). Ortalama,
  soruların doğru cevap oranlarının ortalamasıdır (`quizAverage`): her soru eşit sayılır, alıştırmayı yarıda
  bırakanlar baştaki soruları ağır bastırmaz. Yanıt gelene kadar ortalamanın yeri ayrılmıştır, yanlışlar ayrı bir
  kutuda en alta eklenir: gelince üstteki hiçbir şey kaymaz. Yanıt alınamazsa bu söylenir, sayılar durur; özet yeniden
  açılınca yine denenir, aynı cevaplarla bir kez istenir. Sunucu cevapları yeniden değerlendirir, hiçbir şey yazmaz,
  cihaz çerezini de okumaz. Cevaplanmayan sorunun doğrusu yanıtta yoktur; adres deneme sınavına kapalıdır (404).
- **Cevap** (`src/services/quiz.ts`): soru yayında, kategorisi görünür değilse 404. Yazarak verilen cevap
  `normalizeAnswer` ile karşılaştırılır: baştaki ve sondaki boşluklar, aradaki fazla boşluklar, sondaki nokta, ünlem ve
  soru işareti, cevabı saran tırnaklar yok sayılır, kesme işaretinin türleri eşitlenir; büyük/küçük harf, soruda ayar
  açık değilse Türkçe kurala göre (İ/i, I/ı) yok sayılır; şapka ve kesme işaretinin varlığı korunur. Cevap her zaman
  değerlendirilir; **istatistiğe cihazın bir soruya verdiği ilk cevap sayılır.** Cevap kaydı (`quiz_answers`; birincil
  anahtar soru ve cihaz, `ON CONFLICT DO NOTHING`), sorunun sayıları ve günlük sayaçlar tek `batch` içinde yazılır; her
  adım bir öncekinin gerçekten yazıldığına bağlıdır (`changes() > 0`). Aynı anda gelen iki istek sayıları bozamaz.
  Tekrar cevap değerlendirilir ama sayılmaz; kartta "istatistiğe ilk cevabın sayıldı" notu çıkar. Sayılar sürüm
  sayılmaz: `updated_at` değişmez, panelde açık form çakışmaya (409) düşmez. Yazılan cevabın metni saklanmaz, yalnız
  doğru mu yanlış mı olduğu.
- **Deneme sınavı** (`src/views/public/quiz-exam.tsx`, `src/client/quiz-exam.ts`, `submitExam`): sayfa yine
  herkese aynıdır ve önbelleğe alınır: sınavın girişi (soru sayısı, süre, kural), bütün soruları içeren tek bir form,
  sonuç bölümü ve sınavı bitirirken açılan onay penceresi (`<dialog>`). Betik "Sınava başla" ile sınavı başlatır:
  **soruların sırası her denemede karışır** (şıkların harfleri değişmez), sorular tek tek gelir; soru numaralarıyla
  istenen soruya gidilir, cevap değiştirilir ya da silinir (boş bırakılır). Sıra, başlangıç anı ve cevaplar bu
  tarayıcıda saklanır (`localStorage`, `kb-kendini-dene-sinav:<kategori>`): sayfaya dönen ziyaretçi sınava kaldığı
  yerden devam eder. **Süre yalnız tarayıcıda işler** (başlangıç anından hesaplanır, sayfa kapatılıp açılsa da sürer;
  son dakikada şerit kırmızıya döner): süre dolunca cevaplar kilitlenir ve kendiliğinden gönderilir. Kendini
  değerlendirme aracıdır; cihazın saatini değiştiren ziyaretçi süreyi uzatabilir, bunun bir zararı yoktur. Cevaplar
  sunucuya yalnız sınav bitince, birlikte gider; sonuç sayfada açılır (soru numaraları sonuçlarıyla, ardından sorular
  sınavdaki sırayla). Bitirilen sınavın sayfasına dönülünce cevaplar yeniden gönderilip sonuç yeniden alınır
  (istatistiğe yeniden sayılmaz). Betik kapalıyken sorular alt alta görünür, form "Sınavı bitir" ile gider ve sonuç
  ayrı bir sayfada gelir (`QuizExamResultPage`, `no-store`; süre ve karışık sıra yalnız betikle). Sonuç: doğru,
  yanlış, boş, (varsa) değerlendirilmeyen (kabul edilen cevabı girilmemiş açık uçlu soru) ve kategoride açıksa
  **net = doğru − yanlış / 4** (`quizScore`). "Hiçbirini gösterme" seçili kategoride puan da gösterilmez; yalnız
  cevaplanan soru sayısı. Sunucu kategorinin yayındaki bütün sorularını tek sorguda okur ve hepsini değerlendirir
  (gönderilmeyen soru boştur; sorunun şıkları arasında olmayan harf boş sayılır). Kurallar alıştırmadaki gibidir: ilk
  cevap sayılır, ağ ve site sınırları uygulanır. Bir gönderim ağın ve sitenin günlük sınırına ya bütünüyle sayılır ya
  hiç (sınır en çok bir sınavın soru sayısı kadar aşılabilir); soru başına sınır soru soru uygulanır. Yazma, soru
  sayısından bağımsız olarak 6 ifadelik tek bir `batch`tır: cevaplar tek JSON parametresiyle gider (`json_each`);
  sayılar `UPDATE … FROM … RETURNING` ile artar, sayaçlar ve cevap kayıtları aynı kümeyi görür (cevap kayıtları en
  son yazılır). Aynı cihazdan aynı anda gelen iki gönderim bir kez sayılır. Alıştırmanın tek soruluk cevabı deneme
  sınavının sorularına kapalıdır (sonuç sınav bitmeden öğrenilemez); `…/sinav` da alıştırma kategorisine kapalıdır.
- **Sonucun zamanı** (göç `0012`, `quiz_categories.results_at`; panelde **Sonuçların açılacağı zaman**, Türkiye
  saati): deneme sınavında boşsa sonuç sınav bitince görünür. Doluysa zamandan önce gelen gönderim yukarıdaki
  kurallarla sayılır ama yanıtta yalnız `{pending, resultsAt, resultsAtText}` döner (`QuizExamPending`): puan, doğru
  cevap, açıklama ve sayılar sunucudan çıkmaz. Zamandan sonra sonuç döner ve **hiçbir gönderim sayılmaz** (doğru
  cevaplar artık biliniyor olabilir; `examResultsOpen`). Sınavı bitirmiş tarayıcı, sayfa yeniden açılınca cevapları
  `yalniz-sonuc=1` alanıyla yeniden gönderir; bu gönderim hiçbir zaman sayılmaz (zaman olmayan kategoride de).
  Son yanıt "sonuç henüz açılmadı" ise tarayıcı zamanı da saklar (`pending`): sayfa açılınca "Cevapların kaydedildi"
  bölümü hemen görünür, sonuç yeniden sorulur. **Sonuç bağlantısı** sınav sayfasının adresidir; ziyaretçinin cevapları `#cevaplarim:`
  önekinden sonra, sınavdaki sırayla ve form alanlarının adlarıyla durur (`examLinkHash`, `parseExamLinkHash`). `#`
  sonrası sunucuya gitmez: cevaplar günlüklere ve önbelleğe girmez, sunucuda yeni veri tutulmaz. Bağlantıyla açılan
  sayfa cevapları adresten okur, sonucu (ya da zamanı) gösterir ve o tarayıcıda saklı sınava dokunmaz; "Baştan çöz"
  bağlantısız sayfayı açar. Betik kapalıyken bekletme sayfası (`QuizExamPendingPage`) zamanı, sonuç bağlantısını ve
  cevapları gizli alanlarda taşıyan **Sonucu göster** düğmesini gösterir. Sınavın girişi sayfa üretilirken zamana
  bakar: zaman ileride ise girişte yazar, değilse "sonuç sınav bitince görünür" yazısı çıkar (sayfa en geç
  önbellek süresi dolunca yenilenir).
- **Sınırlar** (`QUIZ_LIMITS`; gün UTC): aynı ağdan (IP özeti) bir soruya günde 200, bütün sorulara günde 3.000;
  bütün siteden günde 10.000 cevap sayılır. Sınırı aşan cevap değerlendirilir ama sayılmaz ve hiçbir şey yazılmaz
  (429 dönmez: aynı okul ağındaki öğrenciler çözmeyi sürdürür). Sayaçlar ayrı tablolardadır (`quiz_ip_counts`,
  `quiz_day_counts`) ve birincil anahtardan okunur: denetimin maliyeti cevap sayısıyla büyümez. Veritabanı yazmayı
  reddederse (ör. günlük yazma hakkı dolduysa) toplu işlemden hiçbir şey yazılmaz; cevap yine değerlendirilir,
  sayılmaz ve hata loglanır (`quiz_answer_write_failed`).
- **Maliyet** (D1'in `rows_read` ve `rows_written` değerleriyle, 20.000 cevap kaydı ve 5.000 sayaç varken
  ölçüldü): sayılan cevap 7–10 satır okur, 6 satır yazar; tekrar cevap 6 satır okur, yazmaz. Ücretsiz planın günlük
  100.000 satırlık yazma hakkından Kendini Dene en çok 60.000 satır kullanır (sitenin günlük sınırı); kalanı
  sorulara, iletişime ve panele kalır. Alıştırmanın sonucu yazmaz, kategorinin yayındaki sorularını bir kez okur.
  Worker isteği: 20 soruluk görselli bir çözüm yaklaşık 42 istektir (sayfa, 20 görsel, 20 cevap, sonuç); görseller kenar
  önbelleğinden gelse de Worker'dan geçer ve sayılır. Deneme sınavı (aynı
  koşullarda, 20 soru): bütün soruları cevaplanıp sayılan gönderim 401 satır okur, 82 satır yazar (7 sorgu; sayılan
  cevap başına yaklaşık 4 satır yazma); tekrar gönderim 63 satır okur, yazmaz (1 sorgu). 20 soruluk sınav 21 istektir
  (sayfa, 20 görsel ve sınavın sonunda tek gönderim).
- **Panel** (`src/admin/resources.ts`): **Kendini Dene → Kategoriler** ve **Sorular** (kategoriye göre süzülen
  liste; soru başına toplam cevap ve doğru oranı). Soru `validateQuizQuestion` ile denetlenir (şıklı soruda en az A
  ve B, şıklar arada boş şık bırakmadan, doğru şık doldurulan şıklardan biri; yazarak cevaplanan soruda şık yok, en
  az bir kabul edilen cevap ya da açıklama var). **Deneme sınavındaki soru, açıklaması ve gizli kategorisi
  girilmeden yayınlanmaz**; taslak olarak kaydedilir (`src/admin/quiz-checks.ts`). Aynı kural alıştırma deneme sınavına
  çevrilirken, metin bir denemeye taşınırken ve denemenin analizi açılırken yayındaki sorulara bakar. Gizli kategori
  yalnız analiz çıkacaksa aranır (aşağıda: "Rehberlik"). **Kaydet ve yeni soru ekle** kategoriyi, ortak metni, türü ve
  durumu taşıyarak yeni form açar; boş bırakılan sıra numarası sona eklenir. Liste kategoriye ve gizli kategoriye göre
  süzülür. Denemenin ve ortak metnin sayfasında soruları, eksikleri ve doğru oranlarıyla listelenir.
  Görsel panelde tarayıcıda küçültülür (uzun kenar en çok 1600 piksel, JPEG; `src/client/images.ts`); sunucu üst
  veriyi siler, genişliği ve yüksekliği kaydeder. Düzenleme ekranında sorunun istatistiği ve **İstatistiği sıfırla**
  vardır (`src/views/admin/quiz.tsx`): sayılar ve cevap kayıtları işlem kaydıyla birlikte tek `batch` içinde
  sıfırlanır. Soru silinince cevap kayıtları da silinir (`ON DELETE CASCADE`). Kategori ya da soru kaydedilince menüyü
  taşıyan ana sayfalar, Kendini Dene sayfası ve bütün kategori sayfaları önbellekten silinir.
- **Saklama (KVKK):** cevap kayıtları (cihaz özeti) 30 gün sonra, günlük sayaçlar (ağınki IP özetiyle) ertesi gün
  silinir (`src/services/maintenance.ts`); sorunun toplu sayıları kalır.

### Rehberlik

Deneme sınavındaki yanlış ve boş cevaplardan öğrencinin eksik konularını bulan ve "şu ders notunu oku, şu videoyu izle"
diyen modül (göç `0015`). Her deneme sorusunun panelde seçilen bir **gizli kategorisi** vardır (ör. "Ana düşünce");
gizli kategoriler **ana konuların** altındadır (ör. "Paragraf"). Hoca öneri listesini gizli kategoriye ya da ana konuya
ekler. Kurala dayalıdır, yapay zekâ kullanılmaz: aynı cevaplar her zaman aynı analizi verir, ek maliyeti yoktur.

```text
 Sınavın sonu:
 Tarayıcı ──POST /kendini-dene/<deneme>/sinav──▶ Worker: değerlendirir ──▶ D1 (konular, öneriler; yalnız okunur)
          ◀── sonuç · analiz (HTML) · konu başına [doğru, yanlış, boş] ──▶ localStorage (kb-rehberlik)
 Bütün denemelerin toplamı:
 Tarayıcı ──POST /kendini-dene/rehberlik (toplanmış sayılar, çerezsiz)──▶ Worker ──▶ analiz (HTML), hiçbir şey yazılmaz
```

- **Gizlilik.** Gizli kategori sınav sayfasında yoktur (`src/data/quiz.ts` okumaz) ve sonuçtan önce hiçbir yanıtta
  geçmez; adı yalnız analizde görünür. Sonucun açılacağı zaman ilerideyse analiz de o zaman gelir. Sonucu ziyaretçiye
  hiç gösterilmeyen sınavda (**Hiçbirini gösterme**) analiz çıkmaz.
- **Sayım** (`tallyQuestions`, `submitExam`): konu başına doğru, yanlış ve boş. Gizli kategorisi olmayan ve
  değerlendirilemeyen soru (kabul edilen cevabı girilmemiş açık uçlu soru) sayılmaz. Alıştırmalar analize girmez.
- **Sıralama** (`rankGuidance`, `src/shared/guidance.ts`): eksik = yanlış + (ayara göre) boş. Dengeli sırada puan
  eksik² / soru sayısıdır: 4 sorudan 3'ünü kaçırdığı konu, 50 sorudan 5'ini kaçırdığından önce gelir. Eşitlikte eksiği
  çok olan, sonra eksiklerin daha çok toplandığı ana konu, sonra panelin sırası öndedir. İlk üç konu (sayısı ayardan)
  önerileriyle öne çıkar; eksiği olan ötekiler altta tek satırdır ve dokununca açılır; eksiği olmayanlar "İyi olduğun
  konular"da yazar. "En çok zorlandığın ana konu" yalnız birden çok ana konu varsa, bu konuda en az iki eksik varsa ve
  ikinciyle başa baş değilse yazılır.
- **Öneriler** (`guidanceReport`, `src/services/guidance.ts`): sitedeki içerik (ders notu, video, alıştırma ya da deneme,
  kitap) kimliğiyle tutulur: başlık ve adres o içerikten okunur, yayından kalkan içerik öğrenciye önerilmez (panelde
  işaretlenir), silinen içeriğin önerileri de silinir (`ON DELETE CASCADE`). Bağlantı türünde adres ve başlık elle
  yazılır (`https://` ya da site içi yol). Çözülen deneme kendisine önerilmez. Konunun kendi önerisi yoksa ana
  konununkiler çıkar (ayar); ana konunun not ve önerileri raporda bir kez yazar, sonraki konularında "yukarıda" denir.
- **Görünüm** (`src/views/public/guidance.tsx`): analiz her zaman sunucuda çizilir. Betik kapalıyken sonuç sayfasının
  içindedir; betik açıkken JSON yanıtındaki HTML olarak sayfaya yerleşir ve soru numaraları öğrencinin gördüğü sıraya
  çevrilir (`src/client/guidance.ts`). Çubuktaki parçalar sorulardır; aynı sayılar yanında yazıyla durur.
- **Toplam analiz** (`/kendini-dene/rehberlik`): öğrencinin her denemesinin konu sayıları kendi tarayıcısında birikir
  (en çok 100 deneme; aynı deneme yeniden çözülürse son sonuç sayılır). Sayfa herkese aynıdır ve önbelleğe alınır; betik
  toplanmış sayıları aynı adrese gönderir, sunucu analizi çizip döner ve hiçbir şey saklamaz. İstek çerezsizdir
  (`credentials: "omit"`), gövdesi en çok 32 KB'tır, sayılar `parseGuidanceTotalRequest` ile denetlenir. "Tamamladım"
  işaretleri de yalnız tarayıcıda durur (`kb-rehberlik-biten`). Başkasının sonuç bağlantısıyla açılan sınav toplama
  katılmaz. Öğrenci bilgileri sayfadaki düğmeyle siler. Sayfa arama motorlarına kapalıdır; `rehberlik` kısa adı
  kategorilere verilmez. Kendini Dene sayfasındaki kutu, sonunda analiz çıkan en az bir deneme varsa görünür.
- **Hazır liste.** Göç, Türkçe sınavlarının konularını hazır getirir (11 ana konu, 71 gizli kategori). Sitedeki **Konular**
  (videoların ve soruların herkese açık süzgeci, `topics`) bilerek ayrıdır: gizli kategoriler oradaki süzgeçlerde
  görünmez.
- **Panel: Rehberlik** (`src/routes/admin/guidance.tsx`, `src/views/admin/guidance.tsx`). **Genel bakış:** eksikler
  (gizli kategorisi ya da açıklaması girilmemiş yayındaki deneme sorusu, önerisi olmayan konu, yayından kalkmış öneri)
  ve öğrencilerin konu başına doğru oranı; oranlar soruların zaten tutulan toplu sayılarındandır, yeni kişisel veri
  yoktur. **Gizli kategoriler:** ana konulara göre liste, süzgeç, toplu silme ve kapatma. Soruda kullanılan kategori
  silinemez (koşul silme sorgusunun içindedir); kapatılan kategori yeni soruda çıkmaz, eski sorularda ve analizde kalır.
  **Ana konular** ve **Kurallar ve yazılar** (`settings` → `guidance`): kaç konunun öne çıkacağı, sıralama, boşların
  sayılması, ana konu önerileri, bütün yazılar. Öneriler konunun kendi sayfasında eklenir, sıralanır ve silinir (konu
  başına en çok 30); notun, videonun, kitabın ve denemenin kendi sayfasından da bir konuya eklenebilir. Her değişiklik
  İşlem kaydına yazılır (`guidance.*`).
- **Maliyet.** Analiz yazmaz; tek veritabanı turunda üç sorgudur ve yalnız sınavda geçen konuların satırlarını okur
  (konu başına 5 öneriyle 10 konu yaklaşık 210 satır, 20 konu 420 satır; Miniflare'in `rows_read` değeriyle ölçüldü).
  Analiz kurulamazsa öğrenci sonucunu yine görür (`guidance_failed` loglanır).

## Ders notları

Hocanın ders notları sitede spiral bir defterde, el yazısıyla okunur (`note_categories`, `notes`, göç `0014`). Bütün
notlar tek bir kitaptır: önce İçindekiler, sonra kategoriler (ana konular) ve altlarındaki notlar peş peşe akar. Notlar
yalnız okunur: indirme yoktur, metin seçilemez ve kopyalanamaz, yazdırılamaz. Ziyaretçiden hiçbir veri toplanmaz (KVKK
metni değişmedi).

```text
 Panel:  Word'de kopyala ──yapıştır──▶ düzenleyici (tarayıcıda: Word HTML'i ve RTF'teki resimler → sınırlı HTML)
         resim ──POST /yonetim/icerik/ders-notlari/gorsel──▶ Worker: doğrular, MEDIA'ya yazar (24 saat bekleme payı)
         Not ekle (body_html) ──▶ Worker: yeniden temizler, yeni resimlerin depoda olduğunu denetler, tek batch
 Site:   GET /ders-notlari, /ders-notlari/<not> (önbellekten, herkese aynı) ──▶ sayfadaki parça: İçindekiler ya da not
         GET /api/ders-notlari/<sürüm> (bir gün önbellekte) ──▶ kitabın tamamı; tarayıcı defterin sayfalarına böler
```

- **Veri:** `note_categories` (ad, kısa ad, açıklama, sıra, sitede göster) ve `notes` (kategori, ad, adres, kısa
  açıklama, metin, durum, sıra). Metin (`body_html`) temizlenmiş, sınırlı bir HTML'dir; en çok 100.000 karakter
  (veritabanı da denetler; defterde 60-100 sayfa). Ücretsiz planda istek başına işlemci süresi 10 ms'dir: 100.000
  karakteri temizlemek yaklaşık 3 ms, 300.000 karakteri 10 ms'den uzun sürer (ölçüldü). Bir notta en çok 200 resim
  olur. Notu olan kategori silinemez.
- **İzin verilen HTML** (`sanitizeNoteHtml`, `src/shared/notes.ts`; Worker'da ve panelin tarayıcısında aynı kod, dış
  bağımlılığı yok): `p`, `br`, `h2`–`h4`, `strong`, `em`, `u`, `s`, `sub`, `sup`, `mark`, `span` (yalnız `vurgu`
  sınıfıyla: kırmızı kalem), `ul`, `ol` (`start`, harfli ve Roma rakamlı liste için `type`), `li`, `blockquote`, `hr`,
  `table`, `thead`, `tbody`, `tr`, `th`, `td` (`colspan`, `rowspan`), `img` (yalnız `data-gorsel` anahtarı, `width`,
  `height`, `alt`); paragraf ve başlıkta `orta` sınıfı (ortalanmış). Eş anlamlılar çevrilir (`b` → `strong`, `h1` →
  `h2`…). Girdi her zaman baştan kurulur: metin kaçışlanır, öznitelikler tek tek denetlenir (stil, bağlantı ve olay
  yok), betik ve stil içerikleriyle atılır, yerinde olmayan öğeler düzeltilir, açık kalan kapatılır, iç içelik
  sınırlıdır. Sayfada `img`'nin `src`'si gösterimde anahtardan kurulur (`noteHtmlForDisplay`): metinde hiçbir adres
  saklanmaz.
- **Sayfalar** (`src/routes/notes.tsx`, `src/views/public/notes.tsx`, `src/data/notes.ts`): `/ders-notlari`
  İçindekiler'dir (görünür kategoriler ve yayındaki notları sırayla), `/ders-notlari/<not>` o notun metnidir (kategori,
  başlık, metin). Betik kapalıyken ve arama motorlarında her adreste kitabın yalnız o parçası görünür. İkisi de herkese
  aynıdır ve önbelleğe alınır. Taslak not ve gizli kategorideki not 404'tür. Notun kısa açıklaması arama sonuçlarındaki
  açıklamadır; İçindekiler'de yalnız **İçindekiler'de notların kısa açıklaması görünsün** açıkken görünür (metin hep
  sayfadadır, `notebook--brief` gizler). Menüdeki **Ders Notları** ve ana sayfa şeridi, görünür bir kategoride yayında
  not varken çıkar; Kendini Dene de varsa şerit ikiye bölünür. **Sayfa metinleri → Ders notları**ndaki **Google'da
  görünsün** kapalıyken (ya da hiç not yokken) sayfalara `noindex` konur ve notlar site haritasından çıkar.
- **Kitabın metni** (`GET /api/ders-notlari/<sürüm>`, `BookText`): ilk bölüm İçindekiler, ardından her ana konu bir
  bölüm, içinde notları. Sürüm; biçim numarası (`BOOK_FORMAT`), derleme, yayındaki notların sayısı ve son değişikliğin
  tarihidir: not ya da kategori değişince adres de değişir, bu yüzden yanıt tarayıcıda ve kenar önbelleğinde bir gün
  durur (`immutable`) ve ayrıca silinmez. Önbellekteki eski bir sayfa eski sürümü isterse güncele yönlendirilir (302,
  saklanmaz). Adres çubuğuna yazılırsa İçindekiler açılır; `/api/` robots.txt'de kapalıdır ve yanıt `noindex` taşır.
  Kitap tek istekte üretildiği için hazırlama kodu hızlı olmalıdır (ücretsiz planda istek başına 10 ms işlemci): 60 not
  ve 390 KB için yerelde yaklaşık 5 ms ölçüldü. Metin altı saniyede gelmezse ya da alınamazsa defterde yalnız o sayfanın
  notu görünür, bağlantılar sayfayı yükler.
- **Defter** (`src/client/notebook.ts`, `src/styles/site.css` "Ders notları"; yalnız ders notu sayfalarında yüklenir):
  - Betik kapalıyken sayfadaki parça tek uzun kâğıttır. Betik kitabı sayfalara böler: `.notebook__flow` sayfa boyunda,
    tek sütunlu bir CSS çok sütun kutusudur; içerik sağa doğru yeni sütunlara taşar, her sütun bir sayfadır. Bölüm
    (İçindekiler ya da bir ana konu) yeni sayfadan başlar, notları birbirinin ardından sürer. Bölümler başta tek tek
    ölçülür (40 ms'de bir tarayıcıya fırsat verilir); sayfa sayısı, metnin sonuna eklenen `.notebook__tail` öğesinin
    konumundan okunur. Her sayfa yuvası (sol, sağ, çevrilen yaprağın iki yüzü) yalnız gösterdiği sayfanın bölümünü
    taşır ve `scrollLeft` ile kendi sütununu gösterir. Sayfa sayısı ekrana ve yazı tipine göre değişir; notların sayfa
    numarası İçindekiler'e ölçümden sonra yazılır.
  - Asıl metin (kâğıt) sayfada kalır ama görünmezdir: ekran okuyucular onu okur, defterdeki kopyalar `aria-hidden`'dır.
    Kâğıtta hep okunan konunun metni vardır.
  - Adres okunan konunundur (`src/shared/note-book.ts`): konunun başladığı sayfada `/ders-notlari/<not>`, sonrakilerde
    ayrıca `#sayfa-N` (konunun kaçıncı sayfası). Sayfa çevrildikçe adres, sekmenin başlığı ve sayfa başındaki yol
    değişir, geçmişe kayıt eklenmez; İçindekiler'deki bir ada ya da **İçindekiler** düğmesine basınca sayfa yeniden
    yüklenmeden kitap orada açılır ve geçmişe kayıt eklenir (geri düğmesi çalışır). Düğme, okunan notun yazılı olduğu
    İçindekiler sayfasını açar ve adını kısa süre işaretler.
  - Ekranın boyu ya da yazı tipi değişince kitap yeniden ölçülür, okunan yer açık kalır (açık sayfada başlayan ilk öğe
    not edilir). Bu sırada tarayıcının pencereyi kendiliğinden kaydırması sayfa çevirme sayılmaz (`measuredBy`).
  - Satır aralığı (`--nb-line`) her yerde aynıdır; başlık, liste ve tablo boşlukları çizgi katıdır, tablo kenarları
    gölgeyle çizilir (yer kaplamaz). Görselin yüksekliğini betik çizgi katına yuvarlar (`data-satir`, en çok yarım
    sayfa); sığmayan geniş tabloyu kademe kademe sıkıştırır (`data-sik` 1–3: önce yazı ve hücre boşluğu küçülür, en
    sonda sözcükler de bölünür). Satır içi stil yoktur.
  - Sayfa sonları: uzun tablo satırların arasından bölünür ve başlık satırı her sayfada yinelenir (destekleyen
    tarayıcıda); hücresinde liste olan satırın kendisi de bölünür. Başlık iki sayfaya bölünmez, ardından gelen satırdan
    ayrılmaz; İçindekiler'de notun adı, sayfa numarası ve açıklaması da ayrılmaz. Eklerin başındaki çizgi ("-lar") satır
    sonunda ekinden ayrılmaz: `keepSuffixesWhole` (`src/shared/text.ts`) çizginin ardına görünmez birleştirici
    (U+2060) koyar; kayıtlı metne yazılmaz. Panelden yazılan bütün Markdown metinlerinde de aynı işlev çalışır.
  - 880 pikselden geniş defter iki yana açılır, daha darı tek sayfadır. Sayfa düğmelerle, klavyede ← ve → ile,
    telefonda parmakla kaydırarak çevrilir (iki parmakla büyütülmüşken kaydırmak görüntüyü gezdirir, sayfayı çevirmez).
    Çevirme Web Animations ile 3B bir yapraktır; hareketi azaltma ayarında animasyon yoktur. Sayfanın üst kenarında ana
    konunun (solda) ve notun (sağda; tek sayfada yalnız notun) adı yazar.
  - Yazı tipi Kalam'dır (`@fontsource/kalam`, 400 ve 700, latin ve latin-ext, yaklaşık 68 KB; OFL); yalnız bu
    sayfalarda yüklenir. **Düz yazı** sitenin yazı tipine geçer; tercih tarayıcıda saklanır (`localStorage`).
  - Koruma: defterde `user-select: none`; `copy` ve `cut` (seçim defterdeyse), `contextmenu`, `dragstart` ve
    `selectstart` olayları ile Ctrl/Cmd+S ve Ctrl/Cmd+P engellenir. Yazdırılınca `@media print` sayfanın yerine yalnız
    uyarıyı gösterir (`body[data-no-print]`, `.print-guard`). Ekran görüntüsü engellenemez.
- **Panel** (`src/admin/resources.ts`): **Ders notları → Notlar** ve **Kategoriler**. Notun metni yeni bir alan
  türüdür (`richtext`): sunucuda yeniden temizlenir, boş paragraflardan ibaret metin boş sayılır. Kayıtta metne yeni
  giren resimlerin depoda olduğu denetlenir (`missingNoteImages`: bekleme payı dolmamış bir yükleme ya da başka bir
  notta geçen resim); yoksa 422 ve açıklama. Kaydetme ve silme, notun bütün sayfalarını taşıyan önbelleği siler (bir
  istekte en çok 30 adres, `PURGE_LIMIT`: ücretsiz planda istek başına 50 Cache API çağrısı; kalanlar en geç önbellek
  süresi dolunca yenilenir).
- **Düzenleyici** (`src/client/note-editor.ts`, `note-schema.ts`, `word-paste.ts`, `paste-rules.ts`): ProseMirror ve
  yardımcı paketleri (MIT; derlenen dosyanın başında lisans notu, `scripts/build.mjs`). Yaklaşık 300 KB'tır ve yalnız
  not formunda yüklenir; form gönderilmeden önce metni gizli `textarea`'ya yazar. Word'den yapıştırma:
  - Word'ün panoya yazdığı HTML çözülür: sınıf stilleri (`<style>`) ve satır içi stiller okunur; sahte listeler
    (`mso-list`) gerçek listeye, siyah ve gri dışı yazı rengi kırmızı kaleme (`vurgu`), arka plan rengi ve Word'ün
    vurgusu fosforlu kaleme (`mark`), başlıklar `h2`–`h4`'e (belgedeki en üst düzey `h2` olur) çevrilir; ilk satırı
    kalın tablonun ilk satırı başlık satırı olur; gizli yazı, sayfa sonu ve boş paragraf yığınları atılır.
  - Word masaüstünden gelen HTML'deki resmin adresi bilgisayardaki geçici bir dosyadır (`file:///`). Resmin kendisi
    panonun RTF kopyasındadır: `\shppict` içindeki PNG ya da JPEG alınır, eski programlar için yazılan `\nonshppict`
    yedeği atlanır. RTF'teki resim sayısı HTML'deki `file:` resimlerinin sayısını tutmazsa resimler alınmaz; kaç resmin
    alınamadığı söylenir (grafik, SmartArt gibi EMF/WMF biçimleri de böyle).
  - Resimler tarayıcıda küçültülür (uzun kenar en çok 1600 piksel) ve hemen, aynı anda en çok üç tane yüklenir;
    yüklenirken soluk, yüklenemeyince kırmızı çerçeveli görünür. Yükleme sürerken form gönderilirse gönderim
    yüklemelerin bitmesini bekler; yüklenemeyen resim varsa form gönderilmez.
- **Resimler** (`src/services/notes.ts`): `MEDIA` kovasında `ders-notlari/<20 onaltılık>.(jpg|png|webp)`; anahtar
  rastgeledir (aynı dosya iki kez yüklenirse iki resim olur). Yüklemede resim doğrulanır, üst verisi silinir ve depo
  sınırı denetlenir (videolar ve ses kayıtlarıyla aynı 10 GB; doluysa 422). Depo ile veritabanı arasındaki kurallar
  işlem kutusu desenidir (aşağıda: "Depo ile veritabanının tutarlılığı"): yüklenen resim 24 saatlik bekleme payıyla
  "silinecek" diye işaretlenir (not, hoca kaydedince yazılır); not kaydedilince metindeki resimlerin işareti aynı
  `batch` içinde kalkar (güncellemede yalnız not gerçekten yazıldıysa); metinden çıkan ya da silinen notun resimleri,
  hiçbir notun metninde geçmiyorsa aynı `batch` içinde işaretlenir ve hemen silinir. Kaydedilmeyen notun resimlerini
  bekleme payı dolunca bakım görevi siler. Resimler `/medya` adresinden, öteki içerik görselleri gibi kenar önbelleğiyle
  sunulur.

## Takvim

Hocanın hangi gün ne paylaşacağını yazdığı, ziyaretçinin aylık ve yıllık gördüğü takvim (`calendar_types`,
`calendar_entries`, göç `0016`). Kişisel veri toplamaz. Ortak kurallar `src/shared/calendar.ts`, sorgular
`src/data/calendar.ts`, kayıtların ekrana hazırlanması `src/services/calendar.ts` dosyasındadır.

- **Sayfalar** (`src/routes/calendar.tsx`): `/takvim` (içinde bulunulan ay), `/takvim/2027-01` (ay), `/takvim/2027` (yıl).
  Ay adresin yolundadır, çünkü önbellek anahtarı sorgu parametrelerini atar. Betik gerekmez: "bugün" sunucuda işaretlenir,
  aylar arasında bağlantıyla gezilir, tablodaki gün ve kayıt alttaki listede kendi yerine götürür (`#gun-…`, `#kayit-…`,
  `:target`). Gezilebilen yıllar 2026'dan bugünün yılından iki yıl sonrasına kadardır; ötesi 404 döner. "Önceki" en eski
  kaydın ayında biter. Kaydı olmayan ay ve yıl arama motorlarına kapalıdır.
- **Yeri.** Menüde bağlantısı yoktur. Ana sayfadaki bölüm (solda ayın küçük takvimi, sağda sıradaki kayıtlar), alt
  bilgideki bağlantı ve site haritasındaki satır yalnız takvimde bugün ya da sonrası için bir kayıt varken görünür
  (`calendarReadyQuery`). Bu ayın kayıtları bitmişse küçük takvim sıradaki kaydın ayını gösterir.
- **Gün**, Türkiye takvimindeki gündür ve `'2027-01-05'` biçiminde yazıdır; saat isteğe bağlıdır. Böylece kayıt saat
  dilimiyle kaymaz, sorgular ve sıralama yazı karşılaştırmasıyla yapılır. Olmayan gün (30 Şubat) veritabanında da
  reddedilir.
- **Bağlantı.** Kayıt en çok bir yere bağlanır: sitedeki bir içerik (deneme ya da alıştırma, ders notu, video, kitap) ya da
  bir adres (`CHECK`). İçerik sitede açık değilken (`CONTENT_VISIBLE_SQL`, rehberlik önerileriyle aynı koşul) ziyaretçi
  yalnız başlığı görür; açılınca bağlantı kendiliğinden çıkar. İçerik silinirse kayıt bağlantısız kalır
  (`ON DELETE SET NULL`). Takvim içeriği kendisi yayınlamaz: günü gelen (son 14 gün) ama sitede açılmamış kayıt ve yayın
  kaydı olmayan bugünkü "Canlı yayın" kaydı panelde hatırlatılır (`calendarReminders`).
- **Canlı yayınlar** takvime kendiliğinden yazılır (`live_streams.show_on_calendar`), tabloya kopyalanmaz: okurken
  birleştirilir (`calendarItems`). Aynı güne "Canlı yayın" türünde yayında bir kayıt girildiyse ikisi tek kayıt olur:
  yazılar kayıttan, saat ve bağlantı yayından gelir. Bir günün birden çok yayını ve kaydı saat sırasıyla eşleşir. Biten
  yayın takvimde bağlantısız kalır, "sıradakiler"de yer almaz.
- **Türler ve renkler.** Göç yedi tür getirir. Türün rengi (`tone`) temanın renklerinden kurulan yedi görünümden biridir
  (dolu, açık, çerçeveli); renk kodu saklanmaz, tema değişince takvim de değişir. Tür adı her yerde yazıyla da görünür:
  bilgi yalnız renkle verilmez. `content_kind` türün karşıladığı içeriktir; `live` türü silinemez. Kaydı olan tür de
  silinemez.
- **Panel** (`src/routes/admin/calendar.tsx`): ay (`?ay=`), yıl (`?yil=`) ve işaretli gün (`?gun=`) görünümü. Boş güne
  basınca kayıt formu o günle açılır; kaydedince ve silince o günün ayına dönülür. Kayıtlar, türler ve yazılar panelin
  ortak formlarındadır (`src/admin/resources.ts`: `takvim`, `takvim-turleri`; `settings` → `calendar`). Başlık boşsa
  seçilen içeriğin adı yazılır (`src/admin/calendar-checks.ts`). Denemenin, notun, videonun ve kitabın kaydında takvimdeki
  günleri ve "Takvime ekle" vardır.
- **Görünüm.** Ay tablosu, gezinme çubuğu ve tür etiketi site ile panelde ortaktır (`src/views/calendar.tsx`,
  `src/styles/calendar.css`). Geniş ekranda kayıtların adı hücrede yazar (`calendar-wide.css`; sitede 900, yan menüsü olan
  panelde 1080 pikselden); dar ekranda günün kutusu listeye götürür. Telefonda yıl görünümü iki sütundur ve ayın kartının
  tamamı o ayı açar.
- **Önbellek.** Kayıt değişince eski ve yeni gününün ayı ve yılı, takvimin kendisi, ana sayfalar ve site haritası silinir.
  Bağlanabilen bir içerik açılınca, kapanınca ya da silinince kayıtların bulunduğu ay sayfaları da silinir
  (`calendarMonthPages`); çünkü takvimdeki bağlantısı da değişir.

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
- Cevap dosyalarında (video, ses kaydı) yeni dosyanın işareti, yükleme sürerken dosyanın kendi satırıdır (yukarıda:
  "Cevap dosyaları").
- Ders notlarının resimlerinde bekleme payı 24 saattir: resim not yazılırken yüklenir, not ancak hoca kaydedince
  yazılır. Aynı resim birden çok notta geçebilir; onu kullanan son not da bırakınca silinir (yukarıda: "Ders
  notları").

**E-posta kuyruğu** (`src/lib/email.ts`). E-posta, onu doğuran değişiklikle aynı toplu işlemde kuyruğa yazılır,
hemen gönderilmeye çalışılır, olmazsa artan aralıklarla (en çok 6 deneme, son aralık 12 saat) yeniden denenir.
Aynı e-postayı iki görevin birden göndermesi "sahiplenme" sorgusuyla engellenir. Alıcı ve içerik şifrelidir;
gönderilince içerik silinir. Yerelde (`EMAIL_MODE=outbox`) e-posta gönderilmez, panelde okunur. Soru ya da yorumla
ilgili e-posta kuyrukta ona bağlıdır (`question_id`, `comment_id`; aynı toplu işlemde yazılan soru ve yorum tekrar
gönderim anahtarından bulunur): soru ya da yorum silinince gönderilmemiş e-postası da silinir. Hocaya giden "yeni soru"
e-postası da buna dahildir; soran kişi sorusunu silince gönderilmemişse gitmez.

## Önbellek

Herkese açık sayfalar Cloudflare Cache API ile `PUBLIC_CACHE_SECONDS` (canlıda 120 sn) boyunca kenarda tutulur
(`src/lib/page-cache.ts`). Panelde bir değişiklik yapılınca ilgili sayfalar o veri merkezinin önbelleğinden hemen
silinir (Cache API veri merkezine özeldir); diğer veri merkezlerinde en geç bu süre dolunca yenilenir. Bir soruya
oy değişince de o sorunun sayfası silinir; Soru-Cevap ve ana sayfadaki sayılar en geç bu süre dolunca tazelenir (oy
veren, kendi oyunu ve güncel sayıları tarayıcısındaki kayıttan görür). Sitede görünen ya da görünecek bir yorum
yayınlanınca, yayından kalkınca, düzenlenince ya da silinince (yazanın silmesi ve hocanın cevap dosyası dahil) o
sorunun sayfası silinir. Bütün soru sayfalarını etkileyen ayarlar (**Ayarlar → Yorumlar**, **Sayfa metinleri →
Soru-Cevap**) soru sayfalarına en geç bu süre dolunca yansır; süzülmüş ve sayfalanmış listeler (ör.
`/sorular?konu=paragraf`) en geç bu süre dolunca yenilenir. Kendini Dene'de cevap sayfaları silmez: sayılar sayfada
değil, cevabın yanıtındadır. Rehberlik analizi de yanıttadır ve önbelleğe alınmaz: öneriler ve gizli kategoriler
değişince silinecek sayfa yoktur, sonraki analizde yeni hâli çıkar. Formlar, takip sayfası ve panel hiç önbelleğe
alınmaz. Sayfa yeniden üretilirken veritabanı hata verirse son başarılı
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
  ve e-postalar sabit renklerindedir. Yalnız paneldeki takvim sitenin temasıyla görünür: derleme aynı değişkenleri
  `.site-colors` sınıfına yazılmış olarak da üretir (`src/generated/site-colors.css`, `scopedThemesCss`).
- **Önizleme:** Herkese açık bir sayfa `?tema=<kimlik>` ile açılınca o temayla çizilir; hiçbir şey kaydedilmez.
  Böyle bir yanıt önbellekten okunmaz, önbelleğe yazılmaz (`no-store`), arama motorlarına kapalıdır (`noindex`)
  ve sayfanın üstünde önizleme şeridi görünür. Şeritteki "Önizlemeyi kapat" bağlantısı yolu `canonicalPath` ile
  kurar: bulunamayan bir sayfada da (`//ornek.com?tema=…`) bağlantı sitede kalır. Tarayıcı betiği site içi bağlantılara ve arama formlarına `tema`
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
- **Logonun solundaki animasyon:** `src/assets/maskot.webp` (176×176, saydam, hareketli WebP). Derleme dosyayı
  `src/lib/animation.ts` ile hazırlar: tur sayısını yazar (bir tur 2,5 saniyeye kadarsa iki, daha uzunsa bir tur;
  dosyanın kendi değeri ne olursa olsun) ve hareketi azaltmayı seçenler için ilk kareden tek karelik bir kopya çıkarır
  (`ASSETS.mascot`; sayfada `<picture>` içinde `prefers-reduced-motion` kaynağı). Böylece hareket sayfa açılınca en
  çok 5 saniyede durur (WCAG 2.2.2) ve son karede kalır. Tarayıcı betiği (`src/client/mascot.ts`) fareyle üstüne
  gelince ya da dokununca dosyayı bir kez indirir ve her oynatmada yeni bir `blob:` adresiyle yeniden yükler; oynarken
  gelen istekler yok sayılır, hareketi azaltmayı seçenlerde oynatmaz. **Ayarlar → Görünüm**'de animasyon kapatılır
  (`mascot`) ya da değiştirilir: panel yüklenen WebP ya da APNG dosyasını aynı kurallarla hazırlar (en çok 400 KB,
  bir turu en çok 5 saniye), iki dosyayı `MEDIA` kovasına yazar; ilk karenin adresi ve oynama süresi
  `mascotStillKey` ile `mascotPlayMs` alanlarına girer. Telefonda ve tablette (960 piksel ve altı) üst bölüm üç
  sütunlu bir ızgaradır (`minmax(0, 1fr) auto minmax(0, 1fr)`, `.brand` için `display: contents`): solda animasyon,
  ortada logo, sağda menü düğmesi. Yan sütunlar eşit olduğu için logo animasyon kapalıyken de ortadadır. Yan sütunda
  en az 60 piksel kalır (52 piksellik menü düğmesi ve arada 8 piksel). Yaklaşık 345 pikselden dar ekranlarda logo aynı
  oranla küçülür: yazı logosunun ölçüleri em iledir, `font-size` ekran genişliğinden hesaplanır; imzanın genişliği de
  aynı sınırla küçülür. Masaüstünde yer dar olduğunda (961–1199 piksel; imza logosuyla 1249 piksele kadar) animasyon
  gizlenir, menü hiç daralmaz. Menüde yedi bağlantı varken (Kendini Dene ve Ders Notları ikisi de açık) bu sınırlar
  1209 ve 1259 pikseldir; menünün aralıkları 18 pikselde durur, böylece sayfa kabı 1200 pikselde sabitlendikten sonra
  da logo ile menü arasında en az 40 piksel kalır.
- **Paylaşım görseli** (`shareImage`, `src/views/public/layout.tsx`): bağlantı WhatsApp, Instagram ya da X'te
  paylaşılınca görünen `og:image`. Sıra: sayfanın kendi görseli (kitap ve video kapağı, notun ya da sorunun görseli),
  panelden yüklenen görsel (**Ayarlar → Görünüm**, `shareImageKey`), ana sayfadaki fotoğraf. Fotoğraf dikey ya da kare
  olduğu için küçük kartla (`twitter:card` `summary`), ötekiler geniş kartla gösterilir.
- **Yazı tipleri** (`src/styles/fonts.css`): Hanken Grotesk ve Fraunces siteden iner (`font-display: swap`). İnene
  kadar görünen yedek, cihazdaki Arial, Georgia, Roboto ya da Noto Serif'tir; `size-adjust` ile sitenin yazı tipinin
  genişliğine ölçeklenir. Böylece yazı tipi inince satırlar yeniden bölünmez, sayfa kaymaz (canlıda yavaş ağda ölçülen
  kayma Hakkımda'da 0,196'dan 0,001'e, KVKK metninde 0,131'den 0,001'e indi). Sayfa başında `preload` ile yalnız metnin
  ana dosyası istenir (`ASSETS.bodyFont`). ğ, ş ve İ'nin dosyası (latin-ext) daha küçüktür; o da önceden istenirse ana
  dosyadan önce iner ve KVKK metninde 0,076 kayma yapar. Yazı tipi değişirse oranlar yeniden ölçülür
  (`test/e2e/public.spec.ts` yüzde 4'ten büyük farkta durur).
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
  sekmede `noopener noreferrer` ile açılır. Metindeki başlıklar sayfadaki yerine göre düzeylenir (`renderMarkdown(source,
  top)`): metnin en büyük başlığı bulunduğu bölümün bir altına (`h2`, `h3` ya da `h4`) iner ve düzey atlanmaz; ekran
  okuyucu başlıkların sırasını doğru okur. Özet, sayfa açıklaması ve arama metni (`markdownToText`) aynı ayrıştırıcıdan
  çıkarılır: sayfada görünen yazının aynısıdır (işaret sayılmayan `*` ve `_`, boşluk doldurmadaki `___` korunur).
  Eklerin başındaki çizgi satır sonunda ekinden ayrılmaz (`keepSuffixesWhole`); kendisi yazılmış adreslere dokunulmaz:
  kopyalanan adres de çalışmalı.
  Videonun başlangıç zamanı ve süresi en çok 99:59:59'dur (`parseClock`); başlangıç, süresi girilmiş videonun içinde
  olmalıdır.
- **Arama:** Sitede ve paneldeki aramalar `LIKE` ile yapılır. D1'de bir `LIKE` deseni en çok 50 bayttır;
  `likePattern` (`src/lib/db.ts`) aranan sözcüğü kaçış karakterleriyle birlikte bu sınıra sığacak biçimde kısaltır
  (Türkçe harf 2 bayt). Kısalan desen uzun sözcüğü içeren kaydı yine bulur. Panelin soru ve yorum listelerinde arama
  sekmelerdeki sayıları da daraltır: sekmede yazan sayı, o sekmede aramaya uyan kayıt sayısıdır.
- **Gövde boyutu:** Formlar ve JSON istekleri sınırlı okunur (`readBounded`, `src/lib/forms.ts`). Content-Length
  bildirildiyse ona bakılır; bildirilmediyse (parçalı gönderim) baytlar okunurken sayılır, sınır aşılınca okuma durur
  ve 413 döner. Sınırı aşan gövde hiçbir zaman bütünüyle belleğe alınmaz. Panelin sınırı 32 MB'tır (`ADMIN_BODY_LIMIT`);
  panel formu ara katmanda (güvenlik belirteci) ve rotada aynı okumayla açılır.
- **Adresler:** Bozuk yüzde kodlaması (ör. `/medya/%FF`) hata değil, bulunamayan adrestir (404; `decodePathPart`).
  Sitenin kurduğu yönlendirmeler yalnız aynı siteye gider (yukarıda: "İstek akışı").
- **Başlıklar:** Sıkı CSP (satır içi betik yok; YouTube yalnız `youtube-nocookie.com` çerçevesi, Turnstile ve
  Web Analytics dışında dış kaynak yok; WebSocket yalnız sitenin kendi `wss://` adresine), HSTS, çerçeveleme
  yasağı.
- **Ziyaretçi istatistiği:** Cloudflare Web Analytics, çerezsiz. `WEB_ANALYTICS_TOKEN` doluysa (canlıda dolu)
  herkese açık sayfalar Cloudflare'in betiğini yükler ve CSP yalnız o zaman `static.cloudflareinsights.com`
  (betik) ile `cloudflareinsights.com` (gönderim) adreslerine izin verir. Yönetim panelinde betik yoktur.
  Cloudflare'in betiği kendiliğinden eklemesi (otomatik kurulum) kapalıdır; açılırsa ziyaretler iki kez sayılır.
- **Kişisel veri en aza indirilir (KVKK):** öğrenci e-postası yalnız şifreli ve bildirim gidene kadar, IP/cihaz
  yalnız özet olarak ve 30 gün tutulur (soru oyları dahil; oy sayıları kimseyle ilişkilendirilmeden kalır). Cevapsız sorular (varsayılan 365 gün), reddedilenler (90 gün), iletişim
  mesajları (varsayılan 730 gün), giden e-posta kayıtları (30 gün) ve işlem kaydı (2 yıl) her gece silinir
  (`src/services/maintenance.ts`). Öğrenci sorusunu takip bağlantısından kendisi de kalıcı olarak silebilir.
  Canlı sohbetin takma adları, mesajları, cihaz özetleri ve engelleri ile canlı soruya verilen cevaplar en çok 24
  saat tutulur (yukarıda). Kendini Dene cevapları cihaz özetiyle 30 gün, ağların günlük sayaçları ertesi güne kadar
  tutulur; yazılan cevabın metni hiç saklanmaz (yukarıda). Rehberlik analizinin konu sayıları yalnız öğrencinin
  tarayıcısında durur; toplam analiz istenince çerezsiz gönderilir, sunucuda saklanmaz (yukarıda). Onay bekleyen ve yayınlanmayan yorumlar 90 gün sonra
  silinir; yazan kişi yorumunu takip bağlantısından kendisi silebilir (yukarıda: "Yorumlar"). Soru ve yorum
  sınırlarının gönderim kaydı (cihaz ve bağlantı özeti) 2 gün sonra silinir; soru ve yorum satırlarında özet tutulmaz,
  göç `0011`'den önce yazılmış satırlardaki özetler 30 gün sonra boşaltılır. Bunlar sitenin veritabanı içindir:
  Cloudflare'in istek günlükleri (Workers Logs, `wrangler.jsonc` → `observability`) her isteğin adresini, ziyaretçinin
  IP adresini, tarayıcı bilgisini ve yaklaşık konumunu açık hâliyle en çok 7 gün tutar (çerezler ve Access belirteci
  gizlenir). KVKK metni bunu anlatır; `test/unit/kvkk.test.ts` günlükler açıkken metnin bunu söylediğini denetler.

## Zamanlanmış görevler

| Zaman                | Görev                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Dakikada bir         | Canlı yayının durumu (yalnız yayın penceresinde YouTube'a tek istek; yukarıda)                                                              |
| 15 dakikada bir      | Bekleyen e-postaların gönderimi (tur başına 15), silinecek dosyaların silinmesi, yarıda kalan video yüklemelerinin temizliği (tur başına 5) |
| Her gece 06:15 (TSİ) | YouTube oynatma listelerinin eşitlenmesi, saklama süresi dolan verilerin silinmesi                                                          |

Workers ücretsiz planında tek bir çağrı en çok 50 veritabanı sorgusu (toplu işlem tek sorgu sayılır) ve 50 dış
istek yapabilir. Görevler bu sınırların altında kalacak şekilde parça parça çalışır: kalan iş bir sonraki tura
kalır. YouTube eşitlemesi 50 videoluk her sayfa için iki sorgu yapar ve bir turda en çok 20 yeni video ekler.

## Testler

- `test/unit`: saf işlevler (yapılandırma, şifreleme, CSRF, TOTP, görsel temizleme, Markdown, içerik filtresi, tema
  renklerinin kontrastı, canlı yayının durumu ve geri sayımı, canlı sorunun yüzdeleri ve denetimi, soru setinin
  sorusunun canlı soruya dönüşmesi ve geri sayımın yazısı, Kendini Dene'de yazılan cevabın karşılaştırılması ve sorunun
  denetimi, deneme sınavının puanı, neti, kalan süresi, sonucun zamanı ve sonuç bağlantısı, rehberlikte sayım, sıralama,
  öneriler, çubuk, tarayıcıdaki kayıtlar ve panelin genel bakışı, altı çizili yazı ve biçim düğmelerinin kuralları, cevap
  videosunun parçalara yazılması ve bölünmesi, hedef boyutu, `Range` başlığı, depo göstergesi, hareketli WebP ve APNG dosyasının çözümlenmesi, tur sayısının yazılması ve
  ilk karenin çıkarılması, ders notunun HTML temizleyicisi, Word'den yapıştırmanın RTF'teki resimleri, stil sayfası,
  renkleri ve liste imleri, takvimin günleri, haftaları, adresleri, renkleri, yayınla kaydın birleşmesi ve
  hatırlatmaları…).
- `test/integration`: gerçek Workers çalışma ortamında (Miniflare) uçtan uca istekler: soru gönderme, cevaplama, çakışma
  (409), güvenlik (sonu eğik çizgili adresin aynı sitede kalması, bozuk yüzde kodlaması, aynı anda gönderilen yanlış
  TOTP kodları, Content-Length'siz ve sınırı aşan gövdeler, silinen soru ve yorumun günlük sınıra sayılması), depo
  tutarlılığı, saklama süreleri, YouTube eşitlemesinin sorgu ve istek sayıları, tema seçimi, önizleme ve
  önbellek, canlı yayın kayıtları ve dakikalık YouTube denetimi; canlı sohbet (gerçek WebSocket bağlantılarıyla:
  katılım, modlar, filtre ve sınırlar, moderasyon, yayının bitmesi, oda uykudan uyanınca süreklilik, çok izleyicide
  parça parça gönderim, kişisel verilerin 24 saat dolmadan silinmesi); canlı soru (panelde soru kaydı ve sürüm koşulu,
  yayınlama ve kapatma, doğru şıkkın sızmaması, cevap kuralları ve bot doğrulaması, sonucun saniyede en çok bir kez
  gitmesi, modlara göre açık uçlu cevaplar, 24 saat kuralı); soru setleri (panelde set ve soruları, sırayla verme ve
  sürüm koşulu, set sürerken soru yayınlanamaması, süreli sette odanın zamanlayıcısıyla ilerleme, duraklatma, yayın
  bitince setin bitmesi, işlem kaydı); Kendini Dene (sayfalar ve menü, doğru cevabın sayfada olmaması, kategorinin
  ayarları, ilk cevabın sayılması, günlük sınırlar ve sayaçlar, yazma hatasında sonuç, betik kapalıyken sonuç sayfası,
  deneme sınavının cevaplarının birlikte değerlendirilmesi, neti ve sınırları, aynı anda gelen iki gönderim, sonucun
  zamanı: zamandan önce yalnız "kaydedildi" ve sayılması, sonuca bakmanın sayılmaması, zamandan sonra sonuç, betik
  kapalıyken bekletme sayfası; panel, saklama süreleri); rehberlik (sınavın yanıtındaki ve betiksiz sonuç sayfasındaki
  analiz, gizli kategorinin sınav sayfasında olmaması, analizin kapalı olduğu durumlar, zamanı gelmemiş sonuç, yayından
  kalkmış öneri, ana konunun önerileri, ortak metnin sorularının art arda gelmesi, toplam sayfası ve isteğinin sınırları;
  panelde hazır liste, toplu silme ve kapatma, önerilerin eklenmesi, sıralanması ve silinmesi, yayın denetimleri, ortak
  metnin taşınması, genel bakış, kuralların analize yansıması); cevap dosyaları (videoda ve ses kaydında parçalı yükleme ve tamamlama, boyut ve biçim
  denetimleri, başlıktaki belirteç ve köken, depo sınırı, imzalı adresler ve imzanın türe bağlı olması, `Range` ve
  304, bir soruya bir dosya kuralı ve iki türün aynı anda yüklenmesi, cevabın tek içeriği olan dosyanın korunması ve
  aynı anda iki sekme, soru silinince ve saklama süresi dolunca dosyanın silinmesi, yarıda kalan yüklemenin temizliği,
  kamera ve mikrofon izninin yalnız soru ekranında açık olması); soru kartının satırları (soran, gün, Fotoğraflı;
  cevaplayan, gün, cevabın türü), sorulduğu günün ayarla gizlenmesi ve etiketlerin panelden değişmesi; logonun
  solundaki animasyon (varsayılanı, kapatılması, WebP ve APNG yükleme, reddedilen
  dosyalar, varsayılana dönüşte dosyaların silinmesi); yorumlar (gönderme ve tekrar gönderim, fotoğrafın imzalı ve
  imzasız adresi, takip ve durum sorgusu, yayınlama, düzeltme, fotoğrafı gizleme, yayın tarihinin korunması, yayından
  kaldırma, cevaplar ve cevaba cevap yazılamaması, yazanın silmesi, doğrulama ve günlük sınır, kapalı form, panelde
  sekmeler, arama ve sürüm çakışması, yoruma ses kaydıyla cevap ve dosyanın soruya ait olması, soru silinince ve
  saklama süresi dolunca yorumların silinmesi); ders notları (menü ve ana sayfa şeridi, İçindekiler ve not sayfaları,
  taslak ve gizli kategori, Google ayarı ve site haritası, önbellek; panelde resim yükleme, depo sınırı, kayıtta
  resmin işaretinin kalkması ve metinden çıkan, silinen notun resminin silinmesi, sunucuda olmayan resim, zorunlu
  metin ve sınırlar, notu olan kategorinin silinememesi); takvim (ay ve yıl sayfaları, gezinme sınırları, taslak ve
  sitede açılmamış içerik, kendiliğinden yazılan yayınlar, ana sayfa bölümü, alt bilgi ve site haritası; panelde kayıt
  formu, taşıma ve sürüm koşulu, ay ve yıl görünümü, hatırlatmalar, türler, yazılar ve önbellek).
- `test/e2e`: Playwright ile gerçek tarayıcıda masaüstü ve telefon boyutunda: menüler, kitap bağlantıları, video
  oynatıcı, fotoğraflı soru, takip ve silme, yönetici girişi (TOTP kurulumu dahil), cevaplama ve yayınlama, tema
  önizlemesi ve seçimi, canlı yayın penceresi (cihaz saati yanlışken geri sayım, küçültme, düzen kayması, betik
  kapalıyken görünüm), canlı sohbet (onaylı mod ve moderasyon, bağlantı kopunca yeniden bağlanma ve kaçırılan mesajlar,
  yayın bitince sohbetin kapanması, betik kapalıyken görünüm), canlı soru (şıklı ve açık uçlu soru, sonuçlar, soru kartı
  açılıp değişirken sayfa kaymasının ölçülmesi), soru seti (düğmeyle ve süreyle sırayla verme, izleyicinin geri sayımı
  ve başlığa sığması, duraklatma, kendiliğinden geçişte sayfanın kaymaması), Kendini Dene (ana sayfa şeridi, soruları
  tek tek çözme, alıştırmanın sonu: yüzde, herkesin ortalaması, yanlışların doğruları ve gelince sayfanın kaymaması,
  sonraki görselin önceden inmesi, kaldığı yerden devam, deneme sınavı: karışık sıra, soru numaraları, cevabı silme,
  onay penceresi, sonuç ve net, kaldığı yerden devam, süre dolması, kalan süre şeridinin soruyu örtmemesinin ölçülmesi,
  sonucun belirlenen zamanda açılması ve sonuç bağlantısının başka tarayıcıda açılması;
  betik kapalıyken çözme, panelde görselli soru ve istatistik, masaüstü menüsünün tek satıra sığması), rehberlik (15
  soruluk denemeden analiz, soru numaraları, "Tamamladım", toplam sayfası ve silme, sunucuya ulaşılamayınca uyarı, betik
  kapalıyken analiz; hocanın panelden ortak metinli deneme kurup öneri eklemesi ve öğrencinin bunu görmesi; gizli
  kategorilerde toplu seçim), cevap videosu
  (ekle seçenekleri, gerçek bir 1080p videonun tarayıcıda 720p'ye çevrilip yüklenmesi, kapak, oynatma bilgisinin başta
  olması, sitede oynatma ve kartta "Videolu Cevaplandı"; çeviremeyen tarayıcıda küçültmeden yükleme, uzun ya da video
  olmayan dosya, silme; süren yüklemenin listedeki etiketinin hizası ve iptali), ses kaydı (AAC kaydın olduğu gibi
  kalması, üst bilgilerin atılması, sitede çalma, ana sayfada ve Soru-Cevap'ta kartın iki satırı, pasif düğmenin
  uyarısı, birden çok dosya, ses kaydı varken video eklenmemesi, tek içerik olan kaydın korunması, uzun ya da ses
  olmayan dosya, çevrilmesi gereken WAV), tarayıcıda kayıt (sahte kamera ve mikrofonla: kaydı sitenin biçiminde
  yapamayan tarayıcıda kaydın hiç başlamaması, başlat, süre, bitir, önizleme, yeniden kaydet, vazgeç, kamera ve
  mikrofonun kapanması, kayıt sürerken formun gönderilmemesi, 10 dakikada kendiliğinden bitme, ayna görüntü ve iki
  kamerada çevirme, izin verilmemesi, sitenin biçiminde kaydeden tarayıcıda ses kaydının ve videonun yüklenmesi),
  logonun solundaki animasyon (320–1920
  piksel genişliklerde boyutu; telefonda ve tablette logonun ortada, animasyonla menü düğmesinin kenarlarda durması,
  animasyon kapalıyken de; masaüstünde gizlendiği aralıklar ve menüyle arasının ölçülmesi; durması, yeniden oynaması,
  hareketi azaltma; panelden değiştirme), panel menüsünün üstünde kaydırma (telefonda parmakla, bilgisayarda
  tekerlekle sayfanın kayması), yorumlar (fotoğraflı yorum, takip sayfası ve kutuların arasının ölçülmesi,
  "Sorularım", hocanın yazıyla ve gerçek bir ses kaydı yükleyerek cevap vermesi, sitede çalma, başka bir ziyaretçinin
  yoruma cevabı ve girintisi), ders notları (ana sayfada ikiye bölünen şeritte başlık, yazı ve düğmelerin hizasının
  ölçülmesi, masaüstünde yedi bağlantılı menü, İçindekiler'den açılan notun deftere bölünmesi, düğmeyle, klavyeyle ve
  adresle çevrilmesi, kopyalama, sağ tık, sürükleme, kaydetme ve yazdırmanın kapalı olması, "Düz yazı" tercihi;
  panelde Word'den yapıştırılan notun biçimleri ve resmiyle kaydedilip defterde görünmesi, araç çubuğu, başlık, kalın
  yazı, resim ve tablo, boş notun kaydedilmemesi, telefonda araç çubuğunun yana kaymasıyla sayfanın taşmaması), takvim
  (ana sayfadan takvime ve günden listeye geçiş, aylar arasında gezinme okunun yerinde durması, betik kapalıyken gezinme,
  hocanın boş güne basıp kayıt eklemesi, ziyaretçinin görmesi ve silinince kalkması, yedi rengin farklı olması, temanın
  yalnız takvimin renklerini değiştirmesi),
  erişilebilirlik (sitenin ve panelin sayfaları gezilerek; paneldeki takvimin gün, ay ve yıl bağlantılarından birer örnek: tek `h1`, başlık düzeyinin atlanmaması, her form
  alanının adı, tuzak alanın ekran okuyucuya görünmemesi), panelin canlı bağlantısı kurulamayınca yazdığı neden
  (internet yok, bağlantı engelli, oturum bitti), Turnstile yüklenmeyince formdaki not, takip sayfasında adresteki
  `#` değişince sorunun açılması, zaten küçük olan videonun çevrilmeden yüklenmesi.
- `scripts/sohbet-yuk-testi.mjs`: canlı sohbetin ve canlı sorunun yük testi; elle çalıştırılır (yukarıda).
