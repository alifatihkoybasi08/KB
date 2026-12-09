# Yayına alma

Bu belge siteyi `kadirbasar.com` adresinde yayına almak için gereken hesapları ve adımları sırasıyla anlatır.
Kurulum bir kez yapılır; sonraki güncellemeler tek komutla yayınlanır (`npm run deploy`). Sistemin nasıl
çalıştığı [MIMARI.md](MIMARI.md), panelin kullanımı [KULLANIM-KILAVUZU.md](KULLANIM-KILAVUZU.md) belgesindedir.

`wrangler.jsonc` içinde `DOLDURULACAK` yazan her alan bu belgedeki bir adımda doldurulur. Biri boş kalırsa ya da
bir gizli değer eksikse site canlıda çalışmayı reddeder ve "kısa bir bakımda" sayfası gösterir: eksik ya da
güvensiz bir yapılandırmayla yanlışlıkla yayına çıkılamaz.

Cloudflare panelindeki menü adları zaman zaman değişir; aşağıda bugünkü adlar yazılıdır, eski arayüzdeki adlar
parantez içindedir.

## Maliyet

| Kalem                                                                                    | Ücret                 | Not                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alan adı `kadirbasar.com` (Cloudflare Registrar)                                         | yıllık ~11 ABD doları | Tek sabit gider. Cloudflare alan adını maliyet fiyatına satar; kesin fiyat satın alırken görünür.                                                                                   |
| Workers, D1, R2, Durable Objects (canlı sohbet), Turnstile, Email Routing, Web Analytics | ücretsiz              | Sınırlar: aşağıda, "İzleme ve sınırlar" bölümünde.                                                                                                                                  |
| Zero Trust (Access, yönetim paneli girişi)                                               | ücretsiz              | 50 kullanıcıya kadar. Kurulumda ödeme bilgisi istenir, ücret alınmaz.                                                                                                               |
| Google Cloud (Google ile giriş, YouTube anahtarı)                                        | ücretsiz              |                                                                                                                                                                                     |
| İsteğe bağlı: Workers Paid                                                               | aylık 5 ABD doları    | Öğrencilere "sorun cevaplandı" e-postası göndermek için gerekir (bölüm 4.3). Canlı yayınları düzenli olarak 1000'den çok kişi izliyorsa önerilir ("Canlı sohbet ve ücretsiz plan"). |

R2'yi ilk kez açarken de ödeme bilgisi istenebilir; ücretsiz kota aşılmadıkça ücret alınmaz.

## 1. Cloudflare hesabı ve alan adı

1. Hesap hocanın adına ve kendi e-posta adresiyle açılır: <https://dash.cloudflare.com/sign-up>. Profil
   ayarlarından (**Profile → Authentication**) hesaba iki adımlı doğrulama eklenir.
2. **Alan adı:** **Domain Registration → Register Domains** → `kadirbasar.com`. Kayıt bilgileri hocanın bilgileridir;
   Cloudflare bunları herkese açık kayıtta (WHOIS) gizler. Otomatik yenileme açık kalsın. Cloudflare'den alınan
   alan adı doğrudan Cloudflare DNS'te çalışır, ad sunucusu ayarı gerekmez.
3. **Site yöneticisi:** **Manage Account → Members → Invite**: yöneticinin e-posta adresi, rol
   **Super Administrator - All Privileges**. Yönetici daveti kabul eder ve sonraki adımları kendi hesabıyla yapar;
   hocanın parolası kimseyle paylaşılmaz, hesabın sahibi hoca kalır.

## 2. Yöneticinin bilgisayarı

Gerekenler [README](../README.md) ile aynıdır (Node.js 22.18+, npm 11+). Proje klasöründe:

```bash
npm install
```

```bash
npx wrangler login
```

Açılan tarayıcı penceresinde yöneticinin Cloudflare hesabıyla izin verin. Yönetici birden fazla Cloudflare hesabına
üyeyse Wrangler her komutta hangi hesabın kullanılacağını sorar. Sormaması için hesap kimliğini öğrenin:

```bash
npx wrangler whoami
```

ve hocanın hesabının kimliğini `wrangler.jsonc` dosyasında `"name": "kadirbasar",` satırının altına ekleyin (gizli
bir değer değildir):

```jsonc
"account_id": "<hocanın hesap kimliği>",
```

## 3. Veritabanı ve dosya deposu

```bash
npx wrangler d1 create kadirbasar --location=eeur
```

`eeur` (Doğu Avrupa) Türkiye'ye en yakın konum ipucudur. Wrangler yapılandırma dosyasına kendisi eklemeyi önerirse
**hayır** deyin. Çıktıdaki `database_id` değerini `wrangler.jsonc` içinde `env.production` → `d1_databases`
altındaki `"database_id": "DOLDURULACAK"` yerine yazın. Üst düzeydeki sıfırlı kimlik yerel geliştirme içindir;
ona dokunmayın. Tabloları ilk yayın komutu kendisi kurar.

Dosya deposu için panelde **R2 Object Storage** sayfasını açıp R2'yi bir kez etkinleştirin, sonra iki kovayı
oluşturun:

```bash
npx wrangler r2 bucket create kadirbasar-uploads --location=eeur
```

```bash
npx wrangler r2 bucket create kadirbasar-media --location=eeur
```

İki kova da herkese kapalı kalmalıdır: kovaların ayarlarında **Public access** ya da `r2.dev` adresini açmayın.
`kadirbasar-uploads` öğrenci fotoğraflarının ham kopyalarını tutar; `kadirbasar-media` içindeki görseller sitenin
kendi adresinden (`/medya/…`) sunulur.

**Canlı sohbet odaları (Durable Objects)** için panelde bir şey oluşturulmaz. `wrangler.jsonc` içindeki
`durable_objects` bağı (`CHAT_ROOMS` → `ChatRoom`) ve **Durable Object göçü** (`migrations`: etiket `v1`,
`new_sqlite_classes: ["ChatRoom"]`) ilk yayında sınıfı kendisi kurar. İkisi hem üst düzeyde (yerel geliştirme) hem
`env.production` altında yazılıdır: canlı ortam üst düzeyden hiçbir şey devralmaz. Ücretsiz plan yalnız SQLite
tabanlı Durable Object'lere izin verir; `ChatRoom` öyledir. Göç kuralı D1'deki gibidir: sınıfın adı değişirse
ya da sınıf kaldırılırsa `migrations` listesine yeni bir etiketle (`v2` …) `renamed_classes` ya da
`deleted_classes` eklenir; var olan `v1` satırı değiştirilmez, silinmez. Sınıf silinirse bütün odaların verisi
de silinir (sohbet verisi zaten en çok 24 saat tutulur).

## 4. E-posta

### 4.1 Gelen posta: info@kadirbasar.com (ücretsiz)

Alan adına gelen postayı hocanın Gmail adresine yönlendirir.

1. **Compute → Email Service → Email Routing** (eski arayüzde alan adının altında **Email → Email Routing**) →
   **Enable Email Routing**. Cloudflare'in önerdiği DNS kayıtlarını ekleyin.
2. **Destination addresses** → hocanın Gmail adresini ekleyin. Gmail'e gelen doğrulama e-postasındaki
   **Verify email address** bağlantısına tıklayın.
3. **Routing rules → Create address:** `info` → **Send to an email** → hocanın Gmail adresi.
4. Aynı yönlendirmeyi `bildirim` için de ekleyin. Site e-postaları `bildirim@kadirbasar.com` adresinden gönderir;
   bir öğrenci bu e-postayı yanıtlarsa yanıtı kaybolmaz, hocaya ulaşır.

Email Routing yalnız gelen postayı yönlendirir. Hoca, gelen e-postalara Gmail'den kendi adresiyle yanıt verir.

### 4.2 Hocaya bildirimler (ücretsiz)

Site, yeni soru ve iletişim mesajı geldiğinde hocaya e-posta gönderir. Cloudflare'in ücretsiz planında bir Worker
yalnız hesapta doğrulanmış adreslere e-posta gönderebilir. Bu yüzden bildirim adresi (`NOTIFY_EMAIL`, bölüm 7.2)
4.1'de doğruladığınız adres olmalıdır. Gönderen adres `bildirim@kadirbasar.com`'dur (`EMAIL_FROM`); Email Routing
açıkken ayrıca bir ayar gerekmez.

### 4.3 Öğrencilere "sorun cevaplandı" e-postası (karar gerekiyor)

`wrangler.jsonc` → `env.production` → `vars` → `STUDENT_EMAIL`:

- **`"off"`** (ücretsiz; başlangıç için önerilen): soru formunda e-posta alanı hiç görünmez. Öğrenci cevabı,
  soruyu gönderince aldığı takip bağlantısından izler.
- **`"on"`:** formda isteğe bağlı bir e-posta alanı çıkar; soru cevaplanınca (ya da reddedilince) öğrenciye
  e-posta gider ve adresi hemen silinir. İki koşulu vardır:
  1. **Workers Paid** planı (**Workers & Pages → Plans**): aylık 5 ABD doları; ayda 3.000 e-posta dahildir,
     sonrası 1.000 e-posta başına 0,35 ABD dolarıdır. Bu plan Workers ve D1 sınırlarını da büyütür.
  2. Gönderen alan adının tanıtılması: **Compute → Email Service → Email Sending → Onboard Domain** →
     `kadirbasar.com`. Cloudflare gerekli DNS kayıtlarını (`cf-bounce` alt alan adında MX, SPF ve DKIM; ayrıca bir
     DMARC kaydı) kendisi ekler.

Bu iki koşul olmadan `"on"` seçilirse öğrenci e-postaları gönderilemez (Cloudflare `E_RECIPIENT_PLAN_RESTRICTED`
hatası verir). Site çalışmaya devam eder; e-postalar panelde **Giden posta** ekranında hata olarak görünür. Karar
sonradan değiştirilebilir: değeri değiştirip `npm run deploy` çalıştırmak yeter.

## 5. Bot koruması (Turnstile)

1. **Turnstile → Add widget:** ad `kadirbasar.com`, hostname `kadirbasar.com`, mod **Managed**.
2. **Site Key** → `wrangler.jsonc` → `TURNSTILE_SITE_KEY` (herkese açık bir değerdir).
3. **Secret Key** → gizli değer `TURNSTILE_SECRET_KEY` (bölüm 7.2).

## 6. Yönetim paneli girişi: Cloudflare Access ve Google

Panel iki kilitle korunur. Önce Cloudflare Access, `/yonetim` adresine yalnız izin verilen Google hesaplarıyla
girilmesine izin verir. Sonra site Access'in imzasını kendisi de doğrular ve doğrulama uygulamasından 6 haneli kod
ister. Access yanlış ayarlanırsa panel açılmaz; açıkta kalmaz.

### 6.1 Zero Trust kuruluşu

1. Panelde **Zero Trust** sayfasını açın ve bir takım adı seçin (örnek: `kadirbasar`). Giriş sayfasının adresi
   bu addan oluşur: `kadirbasar.cloudflareaccess.com`.
2. **Free** planı seçin (ödeme bilgisi istenir, ücret alınmaz).
3. Takım alan adı (`<takım>.cloudflareaccess.com`) → `wrangler.jsonc` → `ACCESS_TEAM_DOMAIN`. Sonradan bakmak
   için: **Zero Trust → Settings → Team name and domain**.

### 6.2 Google ile giriş

Google Cloud tarafı (hocanın ya da yöneticinin Google hesabıyla, bir kez):

1. <https://console.cloud.google.com> → yeni proje: `kadirbasar`.
2. **APIs & Services → OAuth consent screen** (yeni arayüzde **Google Auth Platform**): uygulama adı
   `kadirbasar.com yönetim`, destek e-postası, kullanıcı türü **External**. **Audience** bölümünde **Publish app**
   ile uygulamayı yayına alın. Yalnız temel bilgiler (ad, e-posta) istendiği için Google incelemesi gerekmez.
   Yayına almak herkesin panele girebileceği anlamına gelmez: kimin gireceğine Access kuralı (6.3) karar verir.
3. **Credentials → Create credentials → OAuth client ID** (yeni arayüzde **Clients → Create client**): tür
   **Web application**.
   - **Authorized JavaScript origins:** `https://<takım>.cloudflareaccess.com`
   - **Authorized redirect URIs:** `https://<takım>.cloudflareaccess.com/cdn-cgi/access/callback`

   Kaydedince verilen **Client ID** ve **Client secret** değerlerini not edin.

Cloudflare tarafı:

4. **Zero Trust → Integrations → Identity providers** (eski arayüzde **Settings → Authentication → Login methods**)
   → **Add new → Google**: **App ID** alanına Client ID'yi, **Client secret** alanına Client secret'ı yazın, kaydedin
   ve **Test** ile deneyin.

### 6.3 Access uygulaması

1. **Zero Trust → Access controls → Applications** (eski arayüzde **Access → Applications**) →
   **Add an application → Self-hosted**.
2. Ad: `Yönetim paneli`. **Session duration:** 24 saat. Site kendi oturumunu ayrıca 12 saatte, 3 saat işlem
   yapılmazsa daha önce kapatır.
3. Korunacak adresler (**Public hostname**): alan adı `kadirbasar.com` olan iki satır ekleyin; yolları `yonetim` ve
   `yonetim/*`. Joker karakterli yol (`yonetim/*`) üst yolu (`/yonetim`) kapsamadığı için ikisi birlikte gerekir.
4. Giriş yöntemi olarak yalnız **Google**'ı seçin. Tek yöntem olduğunda **Instant Auth** açılabilir: Access yöntem
   seçme ekranını atlayıp doğrudan Google'a gönderir.
5. Kural (**Policy**): ad `Yöneticiler`, **Action: Allow**, **Include → Emails:** hocanın ve yöneticinin Google
   adresleri. Aynı adresler `ADMIN_EMAILS` gizli değerine de yazılır (7.2). İki listenin ikisinde birden olmayan
   adres panele giremez.
6. Kaydedin. Uygulamanın **Overview** sekmesindeki **Application Audience (AUD) Tag** (64 karakter) →
   `wrangler.jsonc` → `ACCESS_AUD`.

## 7. Ayarlar ve gizli değerler

### 7.1 `wrangler.jsonc` (herkese açık değerler)

`env.production` altında:

| Alan                           | Değer                           | Bölüm |
| ------------------------------ | ------------------------------- | ----- |
| `d1_databases` → `database_id` | `wrangler d1 create` çıktısı    | 3     |
| `vars.STUDENT_EMAIL`           | `"off"` ya da `"on"`            | 4.3   |
| `vars.TURNSTILE_SITE_KEY`      | Turnstile site key              | 5     |
| `vars.ACCESS_TEAM_DOMAIN`      | `<takım>.cloudflareaccess.com`  | 6.1   |
| `vars.ACCESS_AUD`              | Access uygulamasının AUD değeri | 6.3   |
| `vars.WEB_ANALYTICS_TOKEN`     | İsteğe bağlı; boş kalabilir     | 9     |
| `vars.MEDIA_BASE_URL`          | Boş bırakın                     | 10    |

Bu değerler gizli değildir (tarayıcıya ve ziyaretçiye zaten görünürler); depoda durabilirler.

### 7.2 Gizli değerler

Gizli değerler depoya yazılmaz; her biri şu biçimde Cloudflare'in şifreli deposuna kaydedilir:

```bash
npx wrangler secret put HASH_SECRET --env production
```

Komut değeri sorar; yapıştırıp Enter'a basın (ekranda görünmez). Kayıt hemen geçerli olur.

| Ad                     | Değer                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `HASH_SECRET`          | Rastgele, en az 32 karakter. Aşağıdaki komutla üretin.                                 |
| `ADMIN_EMAILS`         | Panele girebilecek Google adresleri, virgülle: `<hocanın adresi>,<yöneticinin adresi>` |
| `NOTIFY_EMAIL`         | Bildirimlerin gideceği, 4.1'de doğrulanmış adres                                       |
| `TURNSTILE_SECRET_KEY` | Turnstile secret key (bölüm 5)                                                         |
| `YOUTUBE_API_KEY`      | İsteğe bağlı: oynatma listelerinin eşitlenmesi ve canlı yayının durumu için (aşağıda)  |

`HASH_SECRET` üretmek için:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

> **`HASH_SECRET`'i bir kez üretin, hoca ve yöneticinin parola yöneticisine kaydedin ve hiç değiştirmeyin.**
> Şifreli veriler ve bağlantılar bu değerden türetilir. Değişirse iki adımlı doğrulama anahtarları ve kurtarma
> kodları geçersiz olur (sıfırlama gerekir: "Sorun giderme" bölümü), öğrencilerin takip bağlantıları
> açılmaz ve kuyruktaki e-postalar gönderilemez.

**YouTube anahtarı** (isteğe bağlı; yoksa videolar panelden elle eklenir, canlı yayın panelden bitirilir):

1. Google Cloud'da (6.2'deki proje) **APIs & Services → Library → YouTube Data API v3 → Enable**.
2. **Credentials → Create credentials → API key.** Anahtarın ayarlarında **API restrictions → Restrict key →
   YouTube Data API v3** seçin.
3. `YOUTUBE_API_KEY` olarak kaydedin. Google'ın ücretsiz günlük kotası (10.000 birim) yeter: gece eşitlemesi
   birkaç birim harcar; canlı yayının durumu yalnız yayın penceresinde (yayın saatinden 15 dakika önce başlar,
   yayın bitince ya da en geç 12 saat sonra kapanır) dakikada bir sorulur ve her soru 1 birimdir (3 saatlik bir
   yayın için yaklaşık 200 birim). Pencere dışında YouTube'a hiç istek gitmez.

Anahtar yoksa site, yayının başladığını YouTube'dan öğrenemez; sayaç yine yayın saatinde sıfıra iner ve
"Canlı Yayına Gir" düğmesi çıkar. Yayın panelden **Canlı yayınlar → yayın → Yayını bitir** ile bitirilir;
bitirilmezse başlangıcından 12 saat sonra kendiliğinden biter.

## 8. İlk yayın

```bash
npm run deploy
```

Komut sırasıyla: derler; biçim, tip ve testleri denetler (biri başarısızsa durur); veritabanı tablolarını kurar
(onay ister); Worker'ı yayınlar. Sohbet odalarının Durable Object göçü yayınla birlikte uygulanır. İlk yayında `kadirbasar.com` adresi ve sertifikası Worker'a kendiliğinden bağlanır
(birkaç dakika sürebilir). Worker panelde **Workers & Pages** altında `kadirbasar-production` adıyla görünür.

Gizli değerler 7.2'de girildiyse site hemen açılır. Önce yayınlayıp gizli değerleri sonra girmek de güvenlidir:
eksik değer kalan her an site "kısa bir bakımda" sayfası gösterir, son değer girilince açılır.

## 9. Ziyaretçi istatistikleri (isteğe bağlı)

Cloudflare Web Analytics çerez kullanmaz.

1. **Analytics & Logs → Web Analytics → Add a site:** `kadirbasar.com`. Otomatik kurulumu açmayın: istatistik
   betiğini site kendisi ekler. İkisi birden açık olursa ziyaretler iki kez sayılır.
2. Gösterilen JavaScript parçasındaki `"token": "…"` değerini (32 karakter) `wrangler.jsonc` →
   `WEB_ANALYTICS_TOKEN` alanına yazın ve `npm run deploy` çalıştırın.

## 10. www yönlendirmesi ve diğer ayarlar

**www → kök adres:**

1. **DNS → Records → Add record:** tür `AAAA`, ad `www`, IPv6 adresi `100::`, **Proxied** (turuncu bulut açık).
2. **Rules → Redirect Rules → Create rule:** **Redirect from WWW to root** şablonu; hedef
   `https://kadirbasar.com`, durum kodu **301**, **Preserve query string** işaretli.

**`MEDIA_BASE_URL`:** boş bırakın. Görseller sitenin kendi adresinden (`/medya/…`) sunulur ve önbelleğe alınır.

## 11. İlk içerik

Canlı veritabanı boş başlar. Sayfa metinleri (ana sayfa, hakkımda, soru formu açıklamaları, KVKK) varsayılan
metinlerle gelir ve panelden düzenlenir; kitaplar, videolar, sınavlar ve konular boştur. Yerel demodaki örnek
içerik (`seed/`) canlıya kendiliğinden aktarılmaz.

1. Hoca ve yönetici <https://kadirbasar.com/yonetim> adresinden Google ile girer, iki adımlı doğrulamayı kurar ve
   kurtarma kodlarını parola yöneticisine kaydeder.
2. **Sınavlar ve konular:** ALES, DGS ve konular. Kitap, video ve soru formlarındaki seçenekler buradan gelir
   (soru formunda sınav seçmek isteğe bağlıdır; liste boşken form yine çalışır).
3. **Yayınevleri**, ardından **Kitaplar** (kapak, satın alma bağlantıları).
4. **Video serileri** (YouTube oynatma listesi kimliğiyle), sonra **Videolar → YouTube'dan eşitle**.
5. **Sosyal medya**, **Sayfa metinleri** (biyografi), **KVKK metni** (yayından önce bir hukukçuya okutulmalı).

## 12. Yayın sonrası kontrol listesi

- [ ] `https://kadirbasar.com` açılıyor; `http://` ve `www.` adresleri kök adrese yönleniyor.
- [ ] `/yonetim`: Google girişi ve iki adımlı doğrulama her iki yönetici için çalışıyor; listede olmayan bir Google
      hesabı giremiyor.
- [ ] Fotoğraflı bir deneme sorusu gönderildi; takip bağlantısı açılıyor; panelde cevaplanıp yayınlandı, sitede
      görünüyor; sonra silindi.
- [ ] Hocaya "yeni soru" e-postası geldi (panelde **Giden posta**'da "Gönderildi").
- [ ] İletişim formundan gelen mesaj panelde görünüyor ve hocaya e-postası geldi.
- [ ] Dışarıdan `info@kadirbasar.com` adresine gönderilen e-posta hocanın Gmail'ine düştü.
- [ ] YouTube anahtarı girildiyse **YouTube'dan eşitle** çalışıyor.
- [ ] Canlı yayın: Kadir Hoca'nın kanalında "Liste dışı" bir deneme yayını planlandı ve panelde **Canlı
      yayınlar**'a eklendi. Ana sayfada geri sayım penceresi görünüyor; yayın sayfasında oynatıcı açılıyor ve
      "Bu video başka web sitelerinde oynatılamaz" gibi bir uyarı vermiyor (kanalda yerleştirmeye izin
      verilmeli). Yayın bitince pencere kalkıyor (anahtar yoksa **Yayını bitir** ile).
- [ ] Canlı sohbet (aynı deneme yayınında, iki ayrı cihazla): sohbete takma adla katılınıyor (bot doğrulaması
      görünüyor); **Herkese Açık** modda bir cihazın mesajı diğerinde hemen görünüyor; panelde **Canlı yayın →
      Canlı sohbet** ekranında silinen mesaj iki cihazdan da kalkıyor; mod **Yönetici Onaylı Paylaşım**'a alınınca
      yeni mesaj onay kuyruğuna düşüyor ve yazan "Onay bekliyor" görüyor. Tarayıcının geliştirici araçlarında
      (Console) içerik güvenliği (CSP) hatası yok. Yayın bitince sohbet "Yayın sona erdi" notuyla kapanıyor.
- [ ] Ertesi gün: **Workers & Pages → kadirbasar-production → Observability** kayıtlarında gece görevi
      (`daily_maintenance`) hatasız.
- [ ] `HASH_SECRET` ve kurtarma kodları parola yöneticisinde.

## Güncellemeler ve yedek

- **Kod güncellemesi:** `npm run deploy`. Denetimlerden biri başarısız olursa yayın yapılmaz.
- **Önceki sürüme dönme:** `npx wrangler rollback --env production` (yalnız kodu geri alır, veritabanını değil).
- **Şema değişikliği:** `migrations/` altına yeni bir göç dosyası eklenir; `npm run deploy` önce göçleri uygular.
  Var olan göç dosyaları değiştirilmez. Sohbet odalarının tabloları odanın kendi kodunda kurulur
  (`src/chat/room.ts`); Durable Object sınıfının adı değişirse yukarıdaki (bölüm 3) Durable Object göçü gerekir.
- **Sohbet verisi** yedeklenmez: odalardaki mesajlar, takma adlar ve engeller en çok 24 saat tutulur.
- **Veritabanı yedeği:** D1 her değişikliği kaydeder ve son 7 günün (Workers Paid ile 30 günün) herhangi bir anına
  dönülebilir (Time Travel). Elde ayrıca bir kopya tutmak için:

```bash
npx wrangler d1 export kadirbasar --remote --env production --output=yedek.sql
```

Belirli bir ana dönmek (o andan sonraki bütün değişiklikler geri alınır):

```bash
npx wrangler d1 time-travel restore kadirbasar --env production --timestamp=2027-01-15T10:00:00Z
```

## İzleme ve sınırlar

Worker'ın istek, hata ve işlemci süresi grafikleri **Workers & Pages → kadirbasar-production → Metrics**,
kayıtları **Observability** sekmesindedir. Canlı kayıtları terminalden izlemek için:

```bash
npx wrangler tail --env production
```

Ücretsiz plan sınırları ve aşıldığında ne olduğu:

| Kaynak            | Ücretsiz sınır                                                            | Aşılırsa                                            |
| ----------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| Worker istekleri  | Günde 100.000 (stil, betik, yazı tipi gibi statik dosyalar sayılmaz)      | O gün (UTC gece yarısına kadar) hata sayfası (1027) |
| Worker işlemci    | İstek başına 10 ms (veritabanını ve ağı beklemek sayılmaz)                | O istek hata verir (1102)                           |
| D1                | Günde 5 milyon satır okuma, 100.000 satır yazma; veritabanı başına 500 MB | Sorgular UTC gece yarısına kadar hata verir         |
| R2                | 10 GB; ayda 1 milyon yazma ve 10 milyon okuma işlemi                      | Aşan kısım ücretlendirilir (çok düşük)              |
| Zamanlanmış görev | Hesap başına 5 tetikleyici; bu site 3 tanesini kullanır                   | Yayın komutu hata verir                             |

Bu sitenin beklenen trafiği bu sınırların çok altındadır. Herkese açık sayfalar önbellekten sunulduğu için
veritabanı okuması ziyaretçi sayısıyla doğru orantılı artmaz. Planlı bir canlı yayın varken ana sayfayı ya da
yayın sayfasını açan her ziyaretçi, saati öğrenmek için önbelleğe alınmayan küçük bir istek yapar (açılışta bir,
sayfa açık ve görünür kaldıkça planlı yayında 15, canlı yayında 5 dakikada bir); 1.000 kişinin bir saat açık
tuttuğu bir yayın sayfası yaklaşık 13.000 istek eder; sohbet bağlantısı açıkken bu sorgu yapılmaz (saat ve durum
bağlantıdan gelir). Dakikalık canlı yayın görevi günde 1.440 istek sayılır. Zamanlanmış görevler de parça parça
çalışarak tek çağrıdaki sorgu ve dış istek sınırlarının (50) altında kalır. Grafiklerde 1102 hataları ya da
günlük sınıra yaklaşma görülürse Workers Paid planına geçmek (aylık 5 ABD doları) bu sınırları büyütür.

### Canlı sohbet ve ücretsiz plan

Sohbet odaları Durable Objects ile çalışır (MIMARI.md, "Canlı sohbet"). Grafikleri **Storage & databases →
Durable Objects** (eski arayüzde **Workers & Pages → Durable Objects**) sayfasındadır. Ücretsiz planın günlük
sınırları UTC 00:00'da (TSİ 03:00) sıfırlanır; biri aşılırsa o türdeki işlemler sıfırlanana kadar hata verir.

| Kaynak             | Ücretsiz sınır     | Sohbetin kullanımı                                                                                                                                                                                                            |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| İstek              | Günde 100.000      | Her sohbet bağlantısı (sayfa açılışı, yeniden bağlanma) 1; izleyicilerden gelen her 20 WebSocket mesajı 1; 400'den çok izleyici varken oda her mesajı kendine yaptığı ek çağrılarla dağıtır (1000 izleyicide mesaj başına 2). |
| Süre               | Günde 13.000 GB-sn | Oda yalnız iş yaparken çalışır; mesaj yokken uyur, bağlantılar açık kalır. Sürekli uyanık bir oda saatte 450 GB-sn harcar: günlük sınır yaklaşık 28 saatlik yoğun sohbete yeter.                                              |
| SQLite satır yazma | Günde 100.000      | Bir mesaj 6 satır (24 saat sonra silinmesi +1), bir katılım 4 satır (+1). Günde yaklaşık 14.000 sohbet mesajı demektir.                                                                                                       |
| SQLite satır okuma | Günde 5 milyon     | Bağlantı başına birkaç satır; son mesajlar odanın belleğinde tutulur.                                                                                                                                                         |
| Depolama           | Toplam 5 GB        | Bir odada en çok 24 saatlik sohbet durur (birkaç MB); bu sınırın çok altındadır.                                                                                                                                              |
| İşlemci            | Çağrı başına 10 ms | Oda bir çağrıda en çok 400 bağlantıya gönderir; yük testinde çağrı başına süre izleyici sayısıyla büyümedi (aşağıda). Aşan çağrı hata verir, oda yeniden başlar; tarayıcılar yeniden bağlanır.                                |

Sınır aşılırsa: satır yazma dolduysa sohbet o gün mesaj ve yeni katılım almaz (yazan "Sohbet şu an mesaj
alamıyor" uyarısını görür), mesajları okumak sürer. İstek sınırı dolduysa sohbet açılmaz; tarayıcı artan
aralıklarla yeniden dener. Yayın sayfası ve oynatıcı iki durumda da çalışır.

**1000'i aşan kitle için öneri: Workers Paid** (aylık 5 ABD doları; kod değişmez). Ücretsiz plan 1000 izleyiciye
kadar yeter ama payı dardır: çağrı başına işlemci sınırı 10 ms'dir (Paid'de varsayılan 30 saniye; her gelen istek ve
mesajla yenilenir), günlük yazma sınırı yaklaşık 14.000 mesajdır (saniyede 4 mesajlık hareketli bir "Herkese
Açık" sohbet bunu bir saatte doldurur) ve günlük istek sınırı bin kişinin sayfayı açıp kapatmasıyla hızla
tükenir. Yayınlar düzenli olarak 1000'den çok kişiye ulaşıyorsa ya da sohbet çok hareketliyse Workers Paid'e
geçin. Paid plandaki ücretsiz kotalar ve sonrası için Durable Objects fiyat sayfasına bakın (Kaynaklar).

**Yük testi** (CI'da çalışmaz; elle çalıştırılır):

```bash
node scripts/sohbet-yuk-testi.mjs
```

Betik kendi yerel sunucusunu kendi veri klasörüyle (`.wrangler/yuk-testi`, 8799 portu) açar; geliştirme verisine
dokunmaz. Seçenekler: `--izleyici 2000`, `--yazan 20`, `--mesaj 5`, `--aralik 200` (iki mesaj arası, ms),
`--json sonuc.json`. 9 Aralık 2026 ölçümleri (`wrangler dev`, 4 çekirdekli paylaşımlı bir bulut makinesi; yükü
üreten betik de aynı makinede çalıştı, bu yüzden gecikmeler gerçekte olduğundan uzundur):

| Senaryo                           | Teslim (kayıp)        | Gecikme p50 / p95 / en çok | Odada çağrı başına süre p50 / p95 / p99 / en çok |
| --------------------------------- | --------------------- | -------------------------- | ------------------------------------------------ |
| 1000 izleyici bağlanıyor          | 1000 bağlantı, 3,4 sn | —                          | 0 / 0 / 1 / 3 ms (bağlantı başına)               |
| 1000 izleyici, saniyede 5 mesaj   | 100.000 (0)           | 48 / 71 / 95 ms            | 3 / 5 / 8 / 34 ms                                |
| 1000 izleyici, saniyede 20 mesaj  | 100.000 (0)           | 811 / 1351 / 1402 ms       | 3 / 4 / 6 / 26 ms                                |
| 1000 izleyici, 20 mesaj aynı anda | 20.000 (0)            | 566 / 1039 / 1080 ms       | 3 / 4 / 5 / 5 ms                                 |
| 2000 izleyici, saniyede 5 mesaj   | 200.000 (0)           | 78 / 128 / 155 ms          | 3 / 5 / 9 / 23 ms                                |
| 2000 izleyici, 20 mesaj aynı anda | 40.000 (0)            | 1059 / 1915 / 1979 ms      | 2 / 4 / 4 / 4 ms                                 |

"Odada çağrı başına süre", odanın bir çağrıda (bir mesajın alınıp ilk 400 izleyiciye gönderilmesi ya da kalan
izleyicilere gönderimin bir parçası) geçirdiği süredir; ücretsiz planın 10 ms sınırıyla karşılaştırılacak değer
budur. Yerelde bu ölçüm duvar saatiyle ve 1 ms çözünürlükle yapılır; çöp toplama ve paylaşımlı makinede
işlemcinin başka işlere verilmesi de içindedir. Birkaç yüz çağrıda bir görülen 20-35 ms'lik tekil değerler
bunlardandır; Cloudflare'in saydığı işlemci süresi beklemeyi içermez. Saniyede 20 mesajda gecikmenin artması bu
makinenin doymasındandır (bin izleyiciye saniyede 20.000 teslim; oda süreci mesaj başına yaklaşık 48 ms işlemci
harcadı, bunun çoğu ağ yazımıdır). Gönderimi parçalara bölmeden önceki ölçümde 1000 izleyicide çağrı başına süre
p99 36 ms idi; şimdi izleyici sayısı iki katına çıkınca da değişmiyor.

## Sorun giderme

**Site "kısa bir bakımda" diyor.** Yapılandırmada eksik ya da hatalı değer var. `npx wrangler tail --env production`
açıkken siteyi yenileyin: `config_invalid` kaydı eksik değerleri tek tek sayar.

**Panel "Erişim yok" diyor.** Google adresi `ADMIN_EMAILS` gizli değerinde ya da Access kuralında yok, ya da
`ACCESS_AUD` / `ACCESS_TEAM_DOMAIN` Access uygulamasıyla eşleşmiyor.

### İki adımlı doğrulamayı sıfırlama

Hoca telefonunu ve kurtarma kodlarını birlikte kaybederse yönetici, hocanın doğrulamasını sıfırlar; hoca bir
sonraki girişte doğrulamayı baştan kurar. Komuttaki adresi hocanın adresiyle değiştirin:

```bash
npx wrangler d1 execute kadirbasar --remote --env production --command "DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE email = 'hoca@ornek.com'); DELETE FROM admin_recovery_codes WHERE admin_id IN (SELECT id FROM admins WHERE email = 'hoca@ornek.com'); UPDATE admins SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled_at = NULL, totp_last_step = 0, failed_attempts = 0, locked_until = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE email = 'hoca@ornek.com';"
```

## Kod deposu

Kod herkese açık bir GitHub deposunda durabilir: depoda parola, anahtar ya da kişisel veri yoktur (`.dev.vars`,
`.wrangler/` ve derleme çıktıları `.gitignore` ile dışarıdadır). Yayın, yöneticinin bilgisayarından
`npm run deploy` ile yapılır; GitHub'a gönderilen kod kendiliğinden yayına çıkmaz.

## Kaynaklar

- [Workers sınırları](https://developers.cloudflare.com/workers/platform/limits/) ve
  [fiyatlandırma](https://developers.cloudflare.com/workers/platform/pricing/)
- [D1 sınırları](https://developers.cloudflare.com/d1/platform/limits/) ve
  [ücretsiz plan sınırlarının uygulanması](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)
- [R2 fiyatlandırma](https://developers.cloudflare.com/r2/pricing/)
- [Durable Objects fiyatlandırma](https://developers.cloudflare.com/durable-objects/platform/pricing/),
  [sınırlar](https://developers.cloudflare.com/durable-objects/platform/limits/) ve
  [WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Email Service fiyatlandırma](https://developers.cloudflare.com/email-service/platform/pricing/) ve
  [e-posta gönderimine başlama](https://developers.cloudflare.com/email-service/get-started/send-emails/)
- [Access: Google ile giriş](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)
  ve [uygulama yolları](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
- [Web Analytics](https://developers.cloudflare.com/web-analytics/get-started/)
