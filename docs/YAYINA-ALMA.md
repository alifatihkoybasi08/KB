# Yayına alma

Bu belge siteyi `kadirbasar.com` adresinde yayına almak için gereken hesapları ve adımları sırasıyla anlatır.
Kurulum bir kez yapılır; sonra GitHub'da `main` dalına gönderilen kod kendiliğinden yayınlanır (bölüm 8). Sistemin
nasıl çalıştığı [MIMARI.md](MIMARI.md), panelin kullanımı [KULLANIM-KILAVUZU.md](KULLANIM-KILAVUZU.md) belgesindedir.

`wrangler.jsonc` içinde `DOLDURULACAK` yazan her alan bu belgedeki bir adımda doldurulur. Biri boş kalırsa ya da
bir gizli değer eksikse site canlıda çalışmayı reddeder ve "kısa bir bakımda" sayfası gösterir: eksik ya da
güvensiz bir yapılandırmayla yanlışlıkla yayına çıkılamaz.

Cloudflare panelindeki menü adları zaman zaman değişir; aşağıda bugünkü adlar yazılıdır, eski arayüzdeki adlar
parantez içindedir.

## Maliyet

| Kalem                                                                                    | Ücret              | Not                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alan adı `kadirbasar.com` (Squarespace'te kayıtlı)                                       | yıllık yenileme    | Tek sabit gider; kayıt Squarespace'te kalır, yalnız DNS Cloudflare'e taşınır.                                                                                                       |
| Workers, D1, R2, Durable Objects (canlı sohbet), Turnstile, Email Routing, Web Analytics | ücretsiz           | Sınırlar: aşağıda, "İzleme ve sınırlar" bölümünde.                                                                                                                                  |
| Zero Trust (Access, yönetim paneli girişi)                                               | ücretsiz           | 50 kullanıcıya kadar. Kurulumda ödeme bilgisi istenir, ücret alınmaz.                                                                                                               |
| Google Cloud (Google ile giriş, YouTube anahtarı)                                        | ücretsiz           |                                                                                                                                                                                     |
| İsteğe bağlı: Workers Paid                                                               | aylık 5 ABD doları | Öğrencilere "sorun cevaplandı" e-postası göndermek için gerekir (bölüm 4.3). Canlı yayınları düzenli olarak 1000'den çok kişi izliyorsa önerilir ("Canlı sohbet ve ücretsiz plan"). |

R2'yi ilk kez açarken de ödeme bilgisi istenebilir; ücretsiz kota aşılmadıkça ücret alınmaz.

## 1. Cloudflare hesabı ve alan adı

1. Hesap hocanın adına ve kendi e-posta adresiyle açılır: <https://dash.cloudflare.com/sign-up>. Profil
   ayarlarından (**Profile → Authentication**) hesaba iki adımlı doğrulama eklenir.
2. **Alan adı:** `kadirbasar.com` Squarespace'te kayıtlıdır ve orada kalır; yalnız DNS'i Cloudflare'e taşınır.
   Alan adının postası Google Workspace'tedir: taşırken Workspace kayıtları (MX, SPF, `google._domainkey` DKIM)
   birebir korunmalıdır. Sıra önemlidir:
   1. Squarespace'te alan adının **DNSSEC** ayarı kapatılır. Kapatınca `.com` kaydındaki DS kaydı silinir, ama
      ağdaki DNS sunucuları onu 24 saate kadar hatırlar. Bu süre dolmadan ad sunucuları değişirse DNSSEC
      denetleyen sunucular (Google DNS gibi) alan adını açamaz; posta da gelmez. En az iki gün beklenir ve
      `dig DS kadirbasar.com +short` boş dönmelidir.
   2. Cloudflare'de **Add a domain** → `kadirbasar.com`, **Free** plan. Alan adı "pending" durumda bekler; ad
      sunucuları değişmeden hiçbir şeyi etkilemez. İçe aktarılan kayıtlar Squarespace'in **DNS Ayarları**
      sayfasındaki listeyle tek tek karşılaştırılır; posta kayıtları **DNS only** (gri bulut) kalır. Squarespace'in
      kendi eklediği kök adres **HTTPS** kaydı aktarılmaz: yalnız Squarespace sayfası için bir ipucudur, site alan
      adına geçince eski adresleri göstermeye devam ederdi.
   3. Squarespace'te **DNS → Alan Adı Ad Sunucuları → Özel ad sunucularını kullanın**: Cloudflare'in verdiği iki ad
      girilir, **Kaydedin**. Cloudflare değişikliği görünce alan adı "active" olur. Cloudflare'de etkinleştirme
      denetimi istenirse dakikalar içinde olur; istenmezse birkaç saat, en çok 48 saat sürer. Geçişte iki tarafın
      kayıtları aynı olduğundan kesinti olmaz. Squarespace'teki kayıtlar silinmez: geri dönmek gerekirse aynı
      sayfada **Squarespace ad sunucularını kullanın** seçilir.
   4. Alan adı etkin olunca Cloudflare'de **DNS → Settings → DNSSEC** açılır ve verilen DS kaydı Squarespace'e
      girilir.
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

Açılan tarayıcı penceresinde yöneticinin Cloudflare hesabıyla izin verin. (Tarayıcı açılamayan bir ortamda bunun
yerine süreli bir API token'ı `CLOUDFLARE_API_TOKEN` ortam değişkeniyle verilir; kurulum bitince token silinir.) Yönetici birden fazla Cloudflare hesabına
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
`new_sqlite_classes: ["ChatRoom"]`) sınıfı, sohbeti içeren ilk yayında kendisi kurar (bölüm 8). İkisi hem üst
düzeyde (yerel geliştirme) hem `env.production` altında yazılıdır: canlı ortam üst düzeyden hiçbir şey devralmaz.
Ücretsiz plan yalnız SQLite tabanlı Durable Object'lere izin verir; `ChatRoom` öyledir. Göç kuralı D1'deki
gibidir: sınıfın adı değişirse ya da sınıf kaldırılırsa `migrations` listesine yeni bir etiketle (`v2` …)
`renamed_classes` ya da `deleted_classes` eklenir; var olan `v1` satırı değiştirilmez, silinmez. Sınıf silinirse
bütün odaların verisi de silinir (sohbet verisi zaten en çok 24 saat tutulur). Cloudflare yeni Worker'lar için
`migrations` yerine `exports` alanını öneriyor; `migrations` geçerlidir. İkisi aynı yapılandırmada kullanılamaz ve
`exports`'a geçiş geri alınamaz, bu yüzden geçilmedi.

## 4. E-posta

Alan adının postası Google Workspace'tedir (hocanın Workspace adresi). Workspace'in DNS kayıtlarına (MX, SPF,
`google._domainkey` DKIM) dokunulmaz.

> **Ana alan adında (`kadirbasar.com`) Email Routing'i açmayın.** Email Routing alan adının MX kayıtlarını
> kendisine çevirir; Workspace'e gelen posta durur. Site e-postaları bu yüzden ayrı bir alt alan adından gönderilir.

### 4.1 Gönderen alt alan adı: bildirim.kadirbasar.com (ücretsiz)

Cloudflare bir Worker'ın e-posta gönderebilmesi için gönderen adresin alan adında Email Routing'in açık olmasını
ister. Gönderen adres bu yüzden `site@bildirim.kadirbasar.com`'dur (`EMAIL_FROM`). Alan adının Cloudflare'de etkin
(active) olması gerekir; ad sunucuları değişmeden açılamaz.

1. **Compute → Email Service → Email Routing → Settings → Subdomains → Add subdomain:** `bildirim`. Cloudflare
   `bildirim.kadirbasar.com` adına üç MX ve bir SPF kaydı, kendi imza anahtarı için de
   `cf2024-1._domainkey.kadirbasar.com` adına bir DKIM kaydı ekler; ana alan adının kayıtlarına dokunmaz. API ile:
   `POST /zones/{zone_id}/email/routing/dns`, gövde `{"name": "bildirim.kadirbasar.com"}`.
2. Açmadan önce ve sonra DNS kayıtlarını karşılaştırın: ana alan adındaki MX, SPF ve DKIM kayıtları aynı kalmalı. Biri
   değiştiyse Email Routing'i kapatın, kayıtları geri getirin; site bildirimsiz de çalışır, hoca panele bakar.
3. **Routing rules** (isteğe bağlı): `site@bildirim.kadirbasar.com` → hocanın Workspace adresi. İletişim formu
   bildirimlerinde yanıt adresi ziyaretçinin adresidir; bu kural yalnız yeni soru ve yeni yorum bildirimlerine verilen
   yanıtların kaybolmaması içindir.

> Alt alan adı açılınca panel Email Routing'i ana alan adı için **misconfigured** gösterir: ana alan adının postası
> Google'da olduğu için beklenen durumdur. Panelin önerdiği kayıt ekleme ya da düzeltme düğmelerine basılmaz; basılırsa
> ana alan adına Cloudflare'in MX kayıtları eklenir ve Workspace postası bozulur.

### 4.2 Hocaya bildirimler (ücretsiz)

Site, yeni soru, yeni yorum ve iletişim mesajı geldiğinde hocaya e-posta gönderir. Cloudflare'in ücretsiz planında
bir Worker yalnız hesapta doğrulanmış adreslere e-posta gönderebilir: **Email Routing → Destination addresses** →
hocanın Workspace adresi eklenir ve gelen doğrulama e-postasındaki **Verify email address** bağlantısına tıklanır.
Aynı adres `NOTIFY_EMAIL` gizli değerine yazılır (bölüm 7.2).

### 4.3 Öğrencilere "sorun cevaplandı" e-postası (kapalı)

`wrangler.jsonc` → `env.production` → `vars` → `STUDENT_EMAIL`. **Karar: `"off"`.** Workers Paid'e geçilmez:
ücretsiz plandaki günlük istek sınırı, bir saldırıda fatura çıkmasını da engeller.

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
sonradan değiştirilebilir: değeri değiştirip `main` dalına göndermek yeter (bölüm 8).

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
   `kadirbasar.com yönetim`, destek e-postası, kullanıcı türü **External**. Uygulama **Testing** durumunda
   bırakılır ve **Audience → Test users** listesine iki yöneticinin Google adresi eklenir: listede olmayan bir
   hesap Google'dan geçemez. Bu, Access kuralına (6.3) ek bir kilittir. **Yeni bir yönetici eklenirken adresi üç
   yere yazılır:** bu liste, Access kuralı ve `ADMIN_EMAILS` (7.2).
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

`kadirbasar.com` adresleri Access uygulamasına ancak alan adı Cloudflare'de etkin (active) olunca eklenebilir;
"pending" durumda Cloudflare "domain does not belong to zone" hatası verir. O zamana kadar uygulama Worker'ın
workers.dev adresini korur (8.1).

1. **Zero Trust → Access controls → Applications** (eski arayüzde **Access → Applications**) →
   **Add an application → Self-hosted**.
2. Ad: `Yönetim paneli`. **Session duration:** 24 saat. Site kendi oturumunu ayrıca 12 saatte, 3 saat işlem
   yapılmazsa daha önce kapatır.
3. Korunacak adresler (**Public hostname**): alan adı `kadirbasar.com` olan iki satır ekleyin; yolları `yonetim` ve
   `yonetim/*`. Joker karakterli yol (`yonetim/*`) üst yolu (`/yonetim`) kapsamadığı için ikisi birlikte gerekir.
   Yayın öncesi düzende (8.1) bunların yerine tek satır vardır: `kadirbasar-production.kadirbasar.workers.dev`, yol
   boş (adresin tamamı korunur).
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
| `vars.WEB_ANALYTICS_TOKEN`     | Web Analytics anahtarı          | 9     |
| `vars.MEDIA_BASE_URL`          | Boş bırakın                     | 10    |

Bu değerler gizli değildir (tarayıcıya ve ziyaretçiye zaten görünürler); depoda durabilirler.

### 7.2 Gizli değerler

Gizli değerler depoya yazılmaz; her biri şu biçimde Cloudflare'in şifreli deposuna kaydedilir:

```bash
npx wrangler secret put HASH_SECRET --env production
```

Komut değeri sorar; yapıştırıp Enter'a basın (ekranda görünmez). Kayıt hemen geçerli olur. Aynı değerler panelden
de girilebilir: **Workers & Pages → kadirbasar-production → Settings → Variables and secrets → Add**. Ortam
**Production** seçili kalır, **Key** ve **Value** girilir, **Secret** kutusu işaretlenir ve **Add variable and deploy**
ile kaydedilir. Kutu işaretlenmezse değer açıkta görünür ve bir sonraki yayın onu siler.

| Ad                     | Değer                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `HASH_SECRET`          | Rastgele, en az 32 karakter. Aşağıdaki komutla üretin.                                 |
| `ADMIN_EMAILS`         | Panele girebilecek Google adresleri, virgülle: `<hocanın adresi>,<yöneticinin adresi>` |
| `NOTIFY_EMAIL`         | Bildirimlerin gideceği, 4.2'de doğrulanmış adres                                       |
| `TURNSTILE_SECRET_KEY` | Turnstile secret key (bölüm 5)                                                         |
| `YOUTUBE_API_KEY`      | İsteğe bağlı: oynatma listelerinin eşitlenmesi ve canlı yayının durumu için (aşağıda)  |

`HASH_SECRET` üretmek için:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

> **`HASH_SECRET`'i bir kez üretin, hoca ve yöneticinin parola yöneticisine kaydedin ve hiç değiştirmeyin.**
> Şifreli veriler ve imzalar bu değerden türetilir. Değişirse iki adımlı doğrulama anahtarları ve kurtarma
> kodları geçersiz olur (sıfırlama gerekir: "Sorun giderme" bölümü) ve kuyruktaki e-postalar gönderilemez;
> öğrencilerin takip bağlantıları açılmaya devam eder. Sızarsa ya da silinirse yapılacaklar
> [OLAY-MUDAHALE.md](OLAY-MUDAHALE.md) bölüm 3'te.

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

## 8. Yayın: GitHub'dan Workers Builds

Kod GitHub'daki `main` dalına gönderilince Cloudflare (Workers Builds) depoyu çeker, derler ve `kadirbasar-production`
Worker'ına yayınlar. Bağlantı bir kez kurulur: **Workers & Pages → kadirbasar-production → Settings → Build** →
**Connect**. Worker'da hiç sürüm yoksa panel bağlantıya izin vermez (**Connect** soluk görünür); önce bir sürüm
yüklenir. Bağlantı kurulunca derleme kendiliğinden başlamaz: ilk derleme `main` dalına yeni bir gönderimle ya da
Workers Builds API'siyle başlatılır.

| Ayar                                   | Değer                                  |
| -------------------------------------- | -------------------------------------- |
| Git deposu                             | `alifatihkoybasi08/KB`                 |
| **Production branch**                  | `main`                                 |
| **Build command**                      | denetim zinciri (aşağıda)              |
| **Deploy command**                     | `npx wrangler deploy --env production` |
| **Root directory**                     | boş (deponun kökü)                     |
| **Builds for non-production branches** | kapalı                                 |
| **Build variables**                    | `NODE_VERSION` = `24`                  |
| **API token**                          | Cloudflare'in oluşturduğu              |

- **Build command test kapısıdır** (17 Aralık 2026'dan beri). Bağımlılıkları Cloudflare `package-lock.json`
  dosyasından kendisi kurar (`npm clean-install`), sonra şu zinciri çalıştırır:

  ```bash
  node -v && npm -v && node scripts/build.mjs && ./node_modules/.bin/biome check . && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/tsc --noEmit -p src/client && ./node_modules/.bin/tsc --noEmit -p test/e2e && ./node_modules/.bin/vitest run
  ```

  Biri durursa Deploy command çalışmaz, canlıdaki sürüm yerinde kalır. Araçlar `npm run` yerine doğrudan çağrılır:
  zincir npm'in sürümüne bağlı kalmaz; baştaki `node -v && npm -v` kayda gerçek sürümleri yazar. Stil ve betikleri
  derleyen `node scripts/build.mjs` komutunu `wrangler deploy` ayrıca kendisi de çalıştırır. Kapıyla bir yayın
  yaklaşık 3 dakika sürer (kapısız 1 dakika). Ücretsiz planda ayda 3.000 derleme dakikası var (Aralık'ın ilk 17
  gününde 60 derleme, 34 dakika); aşım ücreti yalnız ücretli planlarda. Kapı ortamdan gelen bir sebeple (testin
  kendisi değil) yayını durdurursa Build command geçici olarak boşaltılır ve sebep giderilince zincir geri yazılır
  (panelde **Settings → Build**, ya da API ile; tetikleyici kurulum kaydında).
- **Node.js 24 gerekir** (npm 11 onunla gelir). Depodaki `.nvmrc` ve `NODE_VERSION` değişkeni bunu seçer. Derleme
  kaydının başında Node 24 görünmeli. Kayıt "npm@10.9.2" algıladığını yazar ama kurulumu ve derlemeyi Node 24'le gelen
  npm yapar: 17 Aralık'ta zincirdeki `npm -v` 11.21.3 yazdı. Kurulum `EBADDEVENGINES` hatasıyla durursa npm 11'den eski
  bir sürüm kullanılmıştır.
- **Tarayıcı testleri Cloudflare'de çalışmaz:** kapıda derleme, biçim, tip denetimleri ve Vitest var; Playwright
  (tarayıcı gerekir) yok. Hepsi yine göndermeden önce yerelde çalıştırılır (`npm run check`, `npm run test:e2e`).
- **Veritabanı göçleri yayına dahil değildir** (Cloudflare'in oluşturduğu token'ın veritabanı yetkisine
  güvenilmez). Yeni bir göç, onu kullanan kod `main` dalına gönderilmeden önce ayrıca uygulanır:

  ```bash
  npx wrangler d1 migrations apply DB --remote --env production
  ```

  Göç koddan önce yayına çıktığı için arada eski kod yeni şemayla çalışır. Göçler eski kodu bozmayacak biçimde
  yazılır (yeni tablo ya da sütun eklemek gibi).
- **Durable Object göçü yayına dahildir.** Sohbet odalarının sınıfını (bölüm 3) `wrangler deploy` kendisi kurar;
  elle bir şey yapılmaz. Cloudflare, sınıfı kuran yayından önceki sürümlere geri dönmeye izin vermez (**Deployments**
  sekmesi ve `wrangler rollback`). O yayından sonra çıkan bir sorun, düzeltmenin `main` dalına gönderilmesiyle
  giderilir.
- **Canlı yayın sürerken `main` dalına gönderilmez.** Yeni kod yayınlanınca sohbet odaları da yeni koda geçer.
  Etkin bir oda eski kodla en çok 5 dakika daha çalışır. Oda bu sürede uykuya geçemezse (sohbet hareketliyse)
  bağlantılar kopar. İzleyicilerin tarayıcısı yeniden bağlanır ve kaçırdığı mesajları alır, ama sohbet birkaç saniye
  kesilir. Gönderim yayın saatleri dışında yapılır.
- Derleme ya da yayın başarısız olursa önceki sürüm yayında kalır. Derleme kayıtları Worker'ın **Deployments**
  sekmesindedir.
- Gizli değerler (7.2) yayından bağımsızdır: bir kez girilir, sonraki yayınlarda korunur. İlk yayından sonra
  gizli değerler girilene kadar her istek "kısa bir bakımda" sayfası alır ve zamanlanmış görevler hiçbir şey
  yapmadan döner; son değer girilince site açılır.

Yedek yol: Workers Builds kullanılamazsa yönetici kendi bilgisayarından `npm run deploy` ile yayınlar (denetimler,
göçler ve yayın sırasıyla).

### 8.1 Yayın öncesi düzen (workers.dev) ve alan adına geçiş

Site alan adına geçirilene kadar yalnız `https://kadirbasar-production.kadirbasar.workers.dev` adresinden açılır.
`wrangler.jsonc` → `env.production` bu sırada şöyledir: `routes` yok, `"workers_dev": true`, `"preview_urls": false`,
`SITE_URL` workers.dev adresi. Adresin tamamı "Yönetim paneli" Access uygulamasıyla korunur (6.3): yalnız Access
kuralındaki Google hesapları girer, ziyaretçiler siteyi göremez. Panelde girilen içerik canlı veritabanına yazılır ve
alan adına geçince olduğu gibi kalır. Bu adreste formlar çalışmaz (Turnstile yalnız alan adı için tanımlıdır); gerçek
öğrenci verisi girilmez. Sürüm önizleme adresleri (`preview_urls`) her zaman kapalıdır: Access korumasının dışında
kalırlardı.

Alan adına geçiş, alan adı Cloudflare'de etkin olduktan sonra (bölüm 1.2) sırasıyla yapılır. Geçiş 9 Aralık 2026'da
yapıldı; kaydı [KURULUM-KAYDI.md](KURULUM-KAYDI.md) dosyasında ("Siteye geçiş").

1. Access uygulamasına `kadirbasar.com` alan adında `yonetim` ve `yonetim/*` yolları eklenir (6.3, adım 3). AUD
   değişmez.
2. **DNS → Records:** `kadirbasar.com` adındaki A, AAAA ve CNAME kayıtları (Squarespace'ten kalan dört A kaydı)
   silinir. MX ve TXT kayıtlarına dokunulmaz. Bu kayıtlar dururken Cloudflare Worker'ı alan adına bağlamaz; yayın son
   adımında `100117` hatasıyla durur ("Hostname 'kadirbasar.com' already has externally managed DNS records"). Workers
   Builds kayıtları kendisi silmez. Silmeyle yayın arasında kök adres açılmaz; 3. adım hemen ardından yapılır.
3. `wrangler.jsonc` → `env.production`: `"routes": [{ "pattern": "kadirbasar.com", "custom_domain": true }]`
   eklenir, `"workers_dev": false` ve `SITE_URL` `"https://kadirbasar.com"` yapılır; `main` dalına gönderilir.
   Yayınla birlikte Cloudflare köke Worker'ın AAAA kaydını ekler ve sertifikayı verir (birkaç dakika sürebilir). Yayın
   `100117` ile durduysa 2. adım yapılıp derleme yeniden başlatılır (panelde Worker'ın derleme geçmişinden ya da API
   ile; tetikleyici kimliği KURULUM-KAYDI'nda).
4. Site `https://kadirbasar.com` adresinde açılınca Access uygulamasından workers.dev hedefi çıkarılır.
5. Sayfa kaynağında `cloudflareinsights` aranır. Cloudflare'in kendiliğinden eklediği istatistik betiği varsa
   kapatılır (bölüm 9).

Yayından önce ve sonra DNS kayıtları karşılaştırılır; posta kayıtları değişmemelidir.

## 9. Ziyaretçi istatistikleri

Cloudflare Web Analytics ücretsizdir, çerez kullanmaz ve ziyaretçileri tek tek izlemez. `kadirbasar.com`'da 9 Aralık
2026'dan beri açıktır: betiği site kendisi ekler (`WEB_ANALYTICS_TOKEN`), Cloudflare'in otomatik eklemesi kapalıdır.
Sayılar **Analytics & Logs → Web Analytics → kadirbasar.com** altında görünür.

**Cloudflare'in kendiliğinden açtığı istatistik:** Cloudflare, ücretsiz plandaki alan adlarında Web Analytics'i
kendiliğinden açar (duyurusuna göre 15 Ekim 2025'ten beri) ve her sayfaya `static.cloudflareinsights.com` betiğini
ekler. Site istatistik anahtarı olmadan yayındayken sitenin güvenlik politikası (CSP) bu betiği engeller:
istatistik toplanmaz, her sayfada tarayıcı konsoluna hata düşer. Anahtar girildikten sonra CSP betiğe izin verir;
bu kez otomatik ekleme de açıksa betik iki kez yüklenir ve her ziyaret iki kez sayılır. Bu yüzden otomatik ekleme
her zaman kapalı kalır. `kadirbasar.com`'da (9 Aralık 2026) API'de alan adının `rum` ayarı "off" görünüyordu ama
betik ekleniyordu. Ayar API ile açıkça yeniden "off" yazılınca (`PATCH /zones/<alan adı kimliği>/settings/rum`,
gövde `{"value":"off"}`) betik birkaç dakikada kalktı. Sonra hesapta `kadirbasar.com` için bir Web Analytics sitesi
göründü (otomatik ekleme türünde, kapalı). Kaydı Cloudflare kendisi açmıştı: oluşturulma saati alan adına geçişten
öncedir ve eklenen betik bu kaydın anahtarını taşıyordu. Site bu kaydın anahtarını kullanır.

**Kayıt kapalıyken sayı toplanmıyor (22 Aralık 2026'da görüldü):** betik her sayfada olduğu hâlde 9–22 Aralık arasında
hiç ziyaret kaydedilmedi. Büyük olasılıkla nedeni, Cloudflare'in açtığı kaydın otomatik ekleme türünde ve kapalı
olması. Kaydın **Enable with JS Snippet installation** türüne çevrilmesi gerekir (Web Analytics → site → **Manage
site**); betiği yine site ekler. Depo sahibini bekliyor (kurulum kaydında "Sonraya kalanlar").

Kurulum (yapıldı; başka bir alan adında ya da kayıt silinirse):

1. **Analytics & Logs → Web Analytics:** `kadirbasar.com` listede yoksa **Add a site** ile ekleyin. Kurulum
   seçeneklerinde otomatik eklemeyi açmayın (**Enable with JS Snippet installation**): istatistik betiğini site
   kendisi ekler.
2. Gösterilen JavaScript parçasındaki `"token": "…"` değerini (32 karakter) `wrangler.jsonc` → `env.production` →
   `WEB_ANALYTICS_TOKEN` alanına yazın ve `main` dalına gönderin. Anahtar gizli değildir: sayfanın kaynağında herkese
   görünür.
3. Yayından sonra sayfa kaynağında betiğin bir kez geçtiğini (`cloudflareinsights` araması tek sonuç) ve birkaç
   ziyaretten sonra Web Analytics'te sayıların göründüğünü denetleyin.

## 10. www yönlendirmesi ve diğer ayarlar

**www → kök adres** (sırası önemli: kural önce kurulursa `www` hiçbir an hata sayfası göstermez):

1. **Rules → Redirect Rules → Create rule:** **Redirect from WWW to root** şablonu; hedef
   `https://kadirbasar.com`, durum kodu **301**, **Preserve query string** işaretli. (Canlıdaki kural API ile kuruldu,
   etkisi aynı: ad "www → kök adres", koşul `http.host eq "www.kadirbasar.com"`, hedef
   `concat("https://kadirbasar.com", http.request.uri.path)`.)
2. Squarespace'ten kalan `www` CNAME kaydı silinir. **DNS → Records → Add record:** tür `AAAA`, ad `www`, IPv6
   adresi `100::`, **Proxied** (turuncu bulut açık).

**`MEDIA_BASE_URL`:** boş bırakın. Görseller sitenin kendi adresinden (`/medya/…`) sunulur ve önbelleğe alınır.

**Alan adı ayarları** (yeni eklenen bir alan adında varsayılanlar farklıdır):

| Ayar                                                  | Değer                    | Neden                                                                                                             |
| ----------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| **SSL/TLS → Edge Certificates → Always Use HTTPS**    | açık                     | `http://` istekleri `https://` adresine yönlenir; site düz HTTP'den açılmaz.                                      |
| **SSL/TLS → Edge Certificates → Minimum TLS Version** | TLS 1.2                  | Eski, güvensiz sürümler kapanır.                                                                                  |
| **Security → Settings → Email Address Obfuscation**   | kapalı                   | Açıkken Cloudflare sayfadaki adresleri değiştirir ve sayfaya kendi betiğini ekler; site sayfaları kendisi üretir. |
| **Caching → Configuration → Browser Cache TTL**       | Respect Existing Headers | Sayfaların tarayıcıda ne kadar kalacağına site karar verir; aksi halde değişiklikler saatlerce görünmeyebilir.    |
| **Speed → Speed Brain**, **Rocket Loader**            | kapalı                   | Sayfaya betik ya da başlık ekler.                                                                                 |

**DMARC:** alan adı etkin olunca `_dmarc` adına `v=DMARC1; p=none` (yalnız izleme) TXT kaydı eklenir; hiçbir posta
engellenmez. Raporları Cloudflare panelinde görmek için **Email → DMARC Management** açılır ve panelin önerdiği
rapor adresi (rua) kayda eklenir.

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
   Hazır metin başvurular için `info@kadirbasar.com` adresini verir; posta bu adrese ulaşmıyorsa metindeki adres
   düzeltilir. Panelden kaydedilen KVKK metni, koddaki varsayılan metin değişse de kendiliğinden güncellenmez.

## 12. Yayın sonrası kontrol listesi

- [ ] `https://kadirbasar.com` açılıyor; `http://` ve `www.` adresleri kök adrese yönleniyor.
- [ ] `kadirbasar-production.kadirbasar.workers.dev` artık açılmıyor (workers.dev kapalı) ve Access uygulamasında
      yalnız `kadirbasar.com` yolları kaldı.
- [ ] Sayfa kaynağında Cloudflare'in eklediği bir betik yok (`/cdn-cgi/`), `cloudflareinsights` yalnız bir kez
      geçiyor (sitenin kendi istatistik betiği, bölüm 9) ve tarayıcı konsolunda CSP hatası yok.
- [ ] `/yonetim`: Google girişi ve iki adımlı doğrulama her iki yönetici için çalışıyor; listede olmayan bir Google
      hesabı giremiyor.
- [ ] Fotoğraflı bir deneme sorusu gönderildi; takip bağlantısı açılıyor; panelde cevaplanıp yayınlandı, sitede
      görünüyor; sonra silindi.
- [ ] Hocaya "yeni soru" e-postası geldi (panelde **Giden posta**'da "Gönderildi").
- [ ] Yayındaki bir soruya fotoğraflı bir deneme yorumu ve ona bir cevap yazıldı; takip bağlantıları açılıyor;
      panelde **Öğrenciler → Yorumlar**'da yayınlandı ve yoruma cevap verildi, sitede görünüyor; hocaya "yeni yorum"
      e-postası geldi; sonra yorum silindi (cevabıyla birlikte).
- [ ] İletişim formundan gelen mesaj panelde görünüyor ve hocaya e-postası geldi.
- [ ] Ana alan adının MX, SPF ve DKIM kayıtları Google Workspace'inkilerle aynı; hocanın Workspace adresi
      dışarıdan e-posta alıyor. KVKK metnindeki başvuru adresine gönderilen e-posta da ulaşıyor.
- [ ] DNSSEC Cloudflare'de açık, DS kaydı Squarespace'te girili; `dig DS kadirbasar.com +short` Cloudflare'in
      verdiği değeri döndürüyor.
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
- [ ] Canlı soru (aynı deneme yayınında): **Canlı sohbet** ekranından şıklı bir soru yayınlanıyor; iki cihazda da
      soru kartı sayfa kaymadan açılıyor. Takma adsız cihaz bot doğrulamasıyla cevaplıyor ve sonucu görüyor;
      panelde sonuç ve **Toplam cevap** güncelleniyor. **Soruyu kapat**tan sonra iki cihazda sonuç ve doğru şık
      görünüyor. Açık uçlu bir soruda **Herkese Açık** modda cevap sohbette "Soruya cevap" etiketiyle görünüyor.
- [ ] Ertesi gün: **Workers & Pages → kadirbasar-production → Observability** kayıtlarında gece görevi
      (`daily_maintenance`) hatasız.
- [ ] `HASH_SECRET` ve kurtarma kodları parola yöneticisinde.

## Güncellemeler ve yedek

- **Kod güncellemesi:** denetimler geçtikten sonra `main` dalına gönderilir; Workers Builds yayınlar (bölüm 8).
- **Önceki sürüme dönme:** Worker'ın **Deployments** sekmesinden ya da `npx wrangler rollback --env production`
  (yalnız kodu geri alır, veritabanını değil). `main` dalına yapılan bir sonraki gönderim yeniden yayınlar.
  Sohbet odalarının (Durable Object) ilk yayınından önceki sürümlere dönülemez (bölüm 8, "Durable Object göçü").
- **Şema değişikliği:** `migrations/` altına yeni bir göç dosyası eklenir ve kod gönderilmeden önce uygulanır
  (bölüm 8). Var olan göç dosyaları değiştirilmez. Sohbet odalarının tabloları odanın kendi kodunda kurulur
  (`src/chat/room.ts`); Durable Object sınıfının adı değişirse bölüm 3'teki Durable Object göçü gerekir.
- **Sohbet verisi** yedeklenmez: odalardaki mesajlar, takma adlar, engeller ve soru cevapları en çok 24 saat
  tutulur. Kapanan soruların toplu sonucu veritabanındadır (D1).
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

| Kaynak            | Ücretsiz sınır                                                            | Aşılırsa                                                                                          |
| ----------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Worker istekleri  | Günde 100.000 (stil, betik, yazı tipi gibi statik dosyalar sayılmaz)      | O gün (UTC gece yarısına kadar) hata sayfası (1027)                                               |
| Worker işlemci    | İstek başına 10 ms (veritabanını ve ağı beklemek sayılmaz)                | O istek hata verir (1102)                                                                         |
| D1                | Günde 5 milyon satır okuma, 100.000 satır yazma; veritabanı başına 500 MB | Sorgular UTC gece yarısına kadar hata verir                                                       |
| R2                | 10 GB; ayda 1 milyon yazma ve 10 milyon okuma işlemi                      | Aşan kısım ücretlendirilir (çok düşük). Depo 10 GB'a ulaşınca site yeni cevap dosyası kabul etmez |
| Zamanlanmış görev | Hesap başına 5 tetikleyici; bu site 3 tanesini kullanır                   | Yayın komutu hata verir                                                                           |

Bu sitenin beklenen trafiği bu sınırların çok altındadır. Herkese açık sayfalar önbellekten sunulduğu için veritabanı
okuması ziyaretçi sayısıyla doğru orantılı artmaz. Planlı bir canlı yayın varken ana sayfayı ya da yayın sayfasını açan
her ziyaretçi, saati öğrenmek için önbelleğe alınmayan küçük bir istek yapar (açılışta bir, sayfa açık ve görünür
kaldıkça planlı yayında 15, canlı yayında 5 dakikada bir); 1.000 kişinin bir saat açık tuttuğu bir yayın sayfası
yaklaşık 13.000 istek eder; sohbet bağlantısı açıkken bu sorgu yapılmaz (saat ve durum bağlantıdan gelir). Dakikalık
canlı yayın görevi günde 1.440 istek sayılır. Cevap videosu ya da ses kaydı oynarken tarayıcı dosyayı parça parça
ister: bir izleme birkaç istektir, ileri sarmak yeni bir istek açar; dosya R2'den okunduğu gibi Worker'dan akar ve
neredeyse hiç işlemci süresi harcamaz. Zamanlanmış görevler de parça parça çalışarak tek çağrıdaki sorgu ve dış
istek sınırlarının (50) altında kalır. Grafiklerde 1102 hataları ya da günlük sınıra yaklaşma görülürse Workers Paid
planına geçmek (aylık 5 ABD doları) bu sınırları büyütür.

### Canlı sohbet ve ücretsiz plan

Sohbet odaları Durable Objects ile çalışır (MIMARI.md, "Canlı sohbet"). Grafikleri **Storage & databases →
Durable Objects** (eski arayüzde **Workers & Pages → Durable Objects**) sayfasındadır. Ücretsiz planın günlük
sınırları UTC 00:00'da (TSİ 03:00) sıfırlanır; biri aşılırsa o türdeki işlemler sıfırlanana kadar hata verir.

| Kaynak             | Ücretsiz sınır     | Sohbetin kullanımı                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| İstek              | Günde 100.000      | Her sohbet bağlantısı (sayfa açılışı, yeniden bağlanma) 1; izleyicilerden gelen her 20 WebSocket mesajı 1; 400'den çok izleyici varken oda her mesajı kendine yaptığı ek çağrılarla dağıtır (1000 izleyicide mesaj başına 2). Canlı soruya verilen cevap da bir WebSocket mesajıdır; şıklı sorunun güncel sonucu saniyede en çok bir kez herkese gider (1000 izleyicide gönderim başına 3 çağrı). |
| Süre               | Günde 13.000 GB-sn | Oda yalnız iş yaparken çalışır; mesaj yokken uyur, bağlantılar açık kalır. Sürekli uyanık bir oda saatte 450 GB-sn harcar: günlük sınır yaklaşık 28 saatlik yoğun sohbete yeter.                                                                                                                                                                                                                  |
| SQLite satır yazma | Günde 100.000      | Bir mesaj 6 satır (24 saat sonra silinmesi +1), bir katılım 4 satır (+1). Günde yaklaşık 14.000 sohbet mesajı demektir. Canlı soru: bir cevap 2 satır (+1); takma adsız izleyicinin o yayındaki ilk bot doğrulaması 2 satır (+1); sohbete düşen cevap 7 satır (+2). 1000 kişinin cevapladığı şıklı soru, silinmesiyle birlikte yaklaşık 6.000 satırdır (aynı yayının sonraki sorularında 3.000).  |
| SQLite satır okuma | Günde 5 milyon     | Bağlantı başına birkaç satır; son mesajlar odanın belleğinde tutulur. Canlı sorunun sonucu odanın belleğinde tutulur; cevaplar yalnız oda uykudan uyanınca bir kez sayılır.                                                                                                                                                                                                                       |
| Depolama           | Toplam 5 GB        | Bir odada en çok 24 saatlik sohbet durur (birkaç MB); bu sınırın çok altındadır.                                                                                                                                                                                                                                                                                                                  |
| İşlemci            | Çağrı başına 10 ms | Oda bir çağrıda en çok 400 bağlantıya gönderir; yük testinde çağrı başına süre izleyici sayısıyla büyümedi (aşağıda). Aşan çağrı hata verir, oda yeniden başlar; tarayıcılar yeniden bağlanır.                                                                                                                                                                                                    |

Sınır aşılırsa: satır yazma dolduysa sohbet o gün mesaj, yeni katılım ve soruya cevap almaz (yazan "Sohbet şu an
mesaj alamıyor", cevaplayan "Cevap şu an alınamıyor" uyarısını görür), mesajları okumak sürer. İstek sınırı dolduysa sohbet açılmaz; tarayıcı artan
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
dokunmaz. Seçenekler: `--izleyici 2000`, `--yazan 20`, `--mesaj 5`, `--aralik 200` (iki mesaj arası, ms), `--ag 500`
(aynı ağdan kaç izleyici), `--json sonuc.json`. 9-10 Aralık 2026 ölçümleri (`wrangler dev`, 4 çekirdekli paylaşımlı
bir bulut makinesi; yükü üreten betik de aynı makinede çalıştı, bu yüzden gecikmeler gerçekte olduğundan uzundur):

| Senaryo                            | Teslim (kayıp)        | Gecikme p50 / p95 / en çok | Odada çağrı başına süre p50 / p95 / p99 / en çok |
| ---------------------------------- | --------------------- | -------------------------- | ------------------------------------------------ |
| 1000 izleyici bağlanıyor           | 1000 bağlantı, 3,4 sn | —                          | 0 / 0 / 1 / 3 ms (bağlantı başına)               |
| 1000 izleyici, saniyede 5 mesaj    | 100.000 (0)           | 48 / 71 / 95 ms            | 3 / 5 / 8 / 34 ms                                |
| 1000 izleyici, saniyede 20 mesaj   | 100.000 (0)           | 811 / 1351 / 1402 ms       | 3 / 4 / 6 / 26 ms                                |
| 1000 izleyici, 20 mesaj aynı anda  | 20.000 (0)            | 566 / 1039 / 1080 ms       | 3 / 4 / 5 / 5 ms                                 |
| 2000 izleyici, saniyede 5 mesaj    | 200.000 (0)           | 78 / 128 / 155 ms          | 3 / 5 / 9 / 23 ms                                |
| 2000 izleyici, 20 mesaj aynı anda  | 40.000 (0)            | 1059 / 1915 / 1979 ms      | 2 / 4 / 4 / 4 ms                                 |
| 1000 izleyici aynı anda cevaplıyor | 1000 cevap (0 hata)   | 420 / 892 / 926 ms         | 0 / 1 / 1 / 2 ms (cevap başına)                  |

"Odada çağrı başına süre", odanın bir çağrıda (bir mesajın alınıp ilk 400 izleyiciye gönderilmesi ya da kalan
izleyicilere gönderimin bir parçası) geçirdiği süredir; ücretsiz planın 10 ms sınırıyla karşılaştırılacak değer
budur. Yerelde bu ölçüm duvar saatiyle ve 1 ms çözünürlükle yapılır; çöp toplama ve paylaşımlı makinede
işlemcinin başka işlere verilmesi de içindedir. Birkaç yüz çağrıda bir görülen 20-35 ms'lik tekil değerler
bunlardandır; Cloudflare'in saydığı işlemci süresi beklemeyi içermez. Saniyede 20 mesajda gecikmenin artması bu
makinenin doymasındandır (bin izleyiciye saniyede 20.000 teslim; oda süreci mesaj başına yaklaşık 48 ms işlemci
harcadı, bunun çoğu ağ yazımıdır). Gönderimi parçalara bölmeden önceki ölçümde 1000 izleyicide çağrı başına süre
p99 36 ms idi; şimdi izleyici sayısı iki katına çıkınca da değişmiyor.

**Kalabalık ağ:** aynı ağdan (IP) kaç kişinin bağlanabileceği panelden 500'e kadar çıkarılabilir (**Ayarlar → Canlı
sohbet**). Oda yeni bağlantıyı kabul ederken o ağın bağlantılarını sayar. 22 Aralık 2026'da 1000 izleyici iki ağdan (her
birinden 500) bağlandı: bağlantı başına süre 0 / 1 / 1 / 3 ms (p50 / p95 / p99 / en çok), yukarıdaki ilk satırla aynı.

**Canlı soru senaryosu:** betik, sunucuyu açmadan önce ilk yayına yayında olan bir şıklı soru yazar; izleyiciler
bağlanırken bot doğrulamasından geçer ve sohbet ölçümlerinden sonra bin izleyici soruyu aynı anda cevaplar. Betik,
bütün cevapların alınmasını, son sonucun (toplam bin) herkese ulaşmasını ve bir izleyiciye iki sonuç arasında en az
900 ms geçmesini denetler; biri tutmazsa hata verir. 10 Aralık 2026'da iki kez çalıştırıldı. Tablodaki satır ikinci
çalıştırmadır; gecikme sütunu cevabın alınma süresidir (gönderimden "cevabın alındı"ya). İki çalıştırmada:

- Bin cevabın hepsi alındı, hata yok. Odada cevap başına süre en çok 2 ms; sonuç gönderiminin ilk parçası 4-7 ms,
  sonraki parçalar en çok 4 ms. Bin cevap için 2 sonuç gönderimi ve 4 gönderim parçası çağrısı yapıldı.
- Her izleyiciye 2 sonuç çerçevesi geldi; bir izleyiciye iki sonuç arası en az 1043 ms. Son sonuç, son cevaptan
  0,8-1 saniye sonra herkesteydi (önceki sonuç herkese gittikten sonra bir saniye beklenir).
- Odada 4000 satır yazıldı (cevap başına 4: cevap 2, doğrulama 2). Oda süreci cevap başına 1,1-1,2 ms işlemci
  harcadı.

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
`.wrangler/` ve derleme çıktıları `.gitignore` ile dışarıdadır). `main` dalına gönderilen kod Workers Builds ile
kendiliğinden yayına çıkar (bölüm 8). Depo gizliye alınırsa Cloudflare'in GitHub uygulamasının depoya erişimi
sürmelidir; aksi halde yayınlar durur.

## Kaynaklar

- [Workers sınırları](https://developers.cloudflare.com/workers/platform/limits/) ve
  [fiyatlandırma](https://developers.cloudflare.com/workers/platform/pricing/)
- [D1 sınırları](https://developers.cloudflare.com/d1/platform/limits/) ve
  [ücretsiz plan sınırlarının uygulanması](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)
- [R2 fiyatlandırma](https://developers.cloudflare.com/r2/pricing/)
- [Durable Objects fiyatlandırma](https://developers.cloudflare.com/durable-objects/platform/pricing/),
  [sınırlar](https://developers.cloudflare.com/durable-objects/platform/limits/) ve
  [WebSocket Hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Durable Object göçleri (`migrations`)](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/)
  ve [sürüme geri dönme](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- [Durable Object'lerin kod güncellemesini erteleyişi](https://developers.cloudflare.com/changelog/post/2026-10-30-durable-objects-deferred-code-updates/)
  ve [yaşam döngüsü](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)
- [Email Service fiyatlandırma](https://developers.cloudflare.com/email-service/platform/pricing/) ve
  [e-posta gönderimine başlama](https://developers.cloudflare.com/email-service/get-started/send-emails/)
- [Access: Google ile giriş](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)
  ve [uygulama yolları](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
- [Web Analytics](https://developers.cloudflare.com/web-analytics/get-started/)
