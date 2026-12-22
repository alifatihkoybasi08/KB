# kadirbasar.com

Türkçe öğretmeni Kadir Başar'ın kişisel sitesi. ALES ve DGS'ye hazırlanan öğrenciler için:

- **Ana sayfa ve Hakkımda:** biyografi, öne çıkan kitaplar ve videolar.
- **Yayınlar:** kitapların tanıtımı ve yayınevi/mağaza satın alma bağlantıları (birden fazla mağaza varsa
  “Satın al” mağaza seçtiren bir pencere açar).
- **Videolar:** YouTube videoları sitede izlenir (gizlilik dostu, tıklanınca yüklenen oynatıcı) ya da YouTube'da açılır.
- **Soru-Cevap:** üye olmadan, fotoğraflı soru sorulur. Hoca cevaplayınca soru sitede yayınlanır ya da yalnız
  soran kişiye özel kalır. Hoca cevaba metin, çözüm fotoğrafı ve bir cevap dosyası (video ya da ses kaydı) ekler:
  dosyayı cihazdan seçer ya da kamerayla, mikrofonla panelde kaydedip önizler ve yükler. Dosya tarayıcıda sitenin
  biçimine çevrilip (video 720p) sitenin kendi deposunda saklanır (en çok 10 dakika; panel depodaki boş yeri gösterir).
  Soru kartında soranın ve cevaplayanın adı, günler ve cevabın türü görünür. Öğrenci sorusunu kendisine verilen takip
  bağlantısından izler. Ziyaretçiler yayındaki soruları beğenir ya da beğenmez; sayılar ve beğenme oranı sorunun
  altında görünür. Ziyaretçiler cevaba yorum, yorumlara da cevap yazar (yazı ve bir fotoğraf, takma adla); her biri
  hocanın onayıyla yayınlanır, yazan kişi takip bağlantısından izler. Hoca yorumlara yazıyla ve bir dosyayla cevap
  verir.
- **Canlı yayın:** hoca YouTube'da "Liste dışı" açtığı yayını panelden planlar; ana sayfada geri sayım penceresi
  açılır, öğrenciler yayını sitede izler. YouTube anahtarı (`YOUTUBE_API_KEY`) girildiyse yayının başladığı ve
  bittiği YouTube'dan kendiliğinden öğrenilir; girilmediyse hoca yayını panelden bitirir (bitirilmezse başlangıcından
  12 saat sonra kendiliğinden biter).
  Yayın sayfasında site içi sohbet vardır: öğrenciler takma adla katılır; sohbet kapalı, yalnız yönetici, yönetici
  onaylı ya da herkese açık olur ve panelden canlı yönetilir. Hoca yayın sırasında şıklı ya da açık uçlu soru
  sorar: öğrenciler sohbet penceresindeki karttan cevaplar, şıklı sorunun sonucu saniyede bir güncellenir, soru
  kapanınca doğru şık gösterilir. Hoca soruları yayından önce soru setleri olarak hazırlayıp yayında sırayla
  verebilir: sıradaki soru düğmeyle ya da setin süresi dolunca kendiliğinden gelir, öğrenciler kalan süreyi görür.
  Sohbetin ve cevapların verisi en çok 24 saat tutulur.
- **Kendini Dene:** hocanın panelden eklediği sorular (ör. tabela ve broşürlerdeki yazım yanlışları); şıklı ya da
  yazarak cevaplanan, görselli ya da görselsiz. Sorular kategorilere ayrılır; her kategori açılıp kapanır, sırası ve
  cevaptan sonra ne gösterileceği (doğru cevap ve açıklama, her şıkkı kaç kişinin seçtiği) panelden ayarlanır.
  Ziyaretçi soruları tek tek çözer, sonunda sonucunu görür; cevapları yalnız kendi tarayıcısında saklanır.
- **Rehberlik:** deneme sınavının sorularına hoca panelde birer gizli kategori (ör. "Ana düşünce") verir. Sınav bitince
  öğrenci yanlışlarının ve boşlarının hangi konularda toplandığını ve o konular için hocanın seçtiği ders notunu, videoyu,
  alıştırmayı ya da kitabı görür; çözdüğü bütün denemelerin toplamı da ayrı bir sayfadadır ve yalnız kendi tarayıcısında
  birikir. Panelde öğrencilerin hangi konularda zorlandığı görünür; konular, öneriler, kurallar ve yazılar panelden
  düzenlenir.
- **Ders notları:** hoca notlarını panelde yazar ya da Word'den yapıştırır (başlıklar, listeler, renkli yazı,
  tablolar ve resimlerle). Sitede bütün notlar tek bir kitaptır: spiral bir defterde, el yazısıyla, İçindekiler'in
  ardından peş peşe okunur; sayfalar düğmeyle, klavyeyle ya da parmakla çevrilir, her notun kendi adresi vardır.
  İndirme yoktur; metin seçilemez, kopyalanamaz ve yazdırılamaz. Notların Google'da görünüp görünmeyeceği panelden
  seçilir.
- **Takvim:** hoca denemeyi, canlı yayını, ders notunu ya da videoyu hangi gün paylaşacağını panelde takvime yazar.
  Ziyaretçi ana sayfada ayın küçük takvimini ve sıradaki kayıtları, takvim sayfasında ayları ve yılın tamamını görür.
  Planlanan canlı yayınlar takvime kendiliğinden yazılır; içerik sitede açılınca takvimdeki bağlantısı kendiliğinden
  çıkar. Kayıt türleri, renkleri ve yazılar panelden düzenlenir.
- **İletişim:** mesaj formu.
- **Yönetim paneli:** hoca ve site yöneticisi Google hesabı + iki adımlı doğrulama ile girer. Sitenin yapısı
  dışında her şey panelden düzenlenir; sitenin renkleri de sekiz hazır pastel temadan biriyle değiştirilir.
  Panelin içinde [kullanım kılavuzu](docs/KULLANIM-KILAVUZU.md) vardır.

Site tamamen Cloudflare'in ücretsiz katmanında çalışır: sunucu kiralanmaz. Sabit gider yalnız alan adıdır.
Ayrıntılar ve isteğe bağlı ücretli kalemler için [docs/YAYINA-ALMA.md](docs/YAYINA-ALMA.md).

## Bilgisayarınızda çalıştırma (demo)

Gerekenler: **Node.js 22.18 veya üstü** (önerilen: 24 LTS, `.nvmrc`) ve **npm 11 veya üstü**
(`npm install -g npm@11`). Hesap, alan adı ya da internet bağlantısı gerekmez; veritabanı ve dosya deposu
bilgisayarınızda taklit edilir.

```bash
npm install
```

```bash
npm run setup
```

`setup`: gizli değerler dosyasını (`.dev.vars`, depoya girmez) rastgele bir anahtar ve deneme hesaplarıyla oluşturur,
stilleri ve betikleri derler, veritabanını kurar ve örnek içeriği (gerçek kitaplar, YouTube videoları, örnek sorular,
demo için çizilmiş görselli Kendini Dene soruları) yükler. Video kapakları için internet bağlantısı varsa YouTube'dan
indirilir, yoksa kapaksız devam edilir.

```bash
npm run dev
```

- Site: <http://localhost:8787>
- Yönetim paneli: <http://localhost:8787/yonetim>. Demoda Google yerine listeden bir deneme hesabı
  (`hoca@demo.test` ya da `yonetici@demo.test`) seçilir. İlk girişte iki adımlı doğrulama kurulur: telefonunuzdaki
  bir doğrulama uygulamasıyla (Google Authenticator, Microsoft Authenticator, 1Password vb.) ekrandaki QR kodu
  okutun ve uygulamanın verdiği 6 haneli kodu yazın.
- Demoda e-posta gönderilmez; gönderilecek e-postalar panelde **Giden posta** ekranında okunur.
- Kodda yaptığınız değişiklikler `npm run dev` açıkken kendiliğinden yansır.

Demo verisini baştan kurmak için (önce `npm run dev`'i Ctrl+C ile durdurun):

```bash
npm run db:reset
```

Kodun yeni bir sürümünü aldıktan sonra (`git pull`) veritabanı değişikliklerini (göçleri) yerel veritabanına
uygulayın; demodaki içerik ve sizin girdikleriniz korunur:

```bash
npm run db:migrate
```

## Komutlar

| Komut                               | Ne yapar                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run setup`                     | İlk kurulum: `.dev.vars`, derleme, veritabanı, örnek içerik. Tekrar çalıştırılabilir.                  |
| `npm run dev`                       | Yerel sunucu (<http://localhost:8787>).                                                                |
| `npm run db:migrate`                | Yeni veritabanı göçlerini yerel veritabanına uygular (içerik korunur).                                 |
| `npm run db:reset`                  | Yerel veritabanını ve dosyaları silip örnek içerikle yeniden kurar.                                    |
| `npm test`                          | Birim ve entegrasyon testleri (gerçek Workers çalışma ortamında, Miniflare).                           |
| `npm run test:e2e`                  | Tarayıcı testleri (Playwright; masaüstü ve telefon boyutu).                                            |
| `npm run check`                     | Derleme + biçim/kalite denetimi (Biome) + tip denetimi + testler.                                      |
| `npm run format`                    | Biçimlendirme ve otomatik düzeltmeler.                                                                 |
| `npm run blocklist`                 | Yasaklı kelime listesini koda işler (ayrıntı: `scripts/blocklist.mjs`).                                |
| `npm run deploy`                    | Elle yayın (yedek yol). Normalde `main` dalı Workers Builds ile yayınlanır.                            |
| `node scripts/sohbet-yuk-testi.mjs` | Canlı sohbetin ve canlı sorunun yük testi; elle çalıştırılır, CI'da yoktur (bkz. docs/YAYINA-ALMA.md). |

Tarayıcı testleri ilk kez çalıştırılmadan önce tarayıcıyı bir kez indirin:

```bash
npx playwright install chromium
```

## Klasörler

```text
src/
  index.ts          Worker giriş noktası: HTTP istekleri ve zamanlanmış görevler
  app.tsx           Ara katmanlar, rotalar, hata yönetimi
  config.ts         Ortam değişkenlerinin doğrulanması (eksik/hatalıysa site çalışmayı reddeder)
  routes/           Herkese açık sayfalar ve yönetim paneli rotaları
  services/         İş kuralları: soru gönderme, cevaplama, oylar, yorumlar ve onayları, Kendini Dene cevabı,
                    rehberlik analizi, canlı yayının durumu, soru setlerinin sırayla verilmesi, sohbet odalarının
                    uyarılması, ders notlarının resimleri, takvim, bakım
  chat/             Canlı sohbet odası (Durable Object, WebSocket); canlı sorunun cevapları, sonucu ve süreli soru
                    setinin zamanlayıcısı da burada
  lib/              Altyapı: veritabanı, depo, e-posta, şifreleme, CSRF, Turnstile, Access, TOTP, görseller
  views/            Sunucuda üretilen sayfalar (JSX)
  admin/            Panelde düzenlenen içerik türlerinin ve ayar formlarının tanımları
  client/           Tarayıcıda çalışan betikler (fotoğraf küçültme, cevap dosyasının kaydı, çevrilmesi ve
                    yüklenmesi, video oynatıcı, menü, geri sayım, sohbet, canlı soru, Kendini Dene, ders
                    notlarının defteri ve paneldeki düzenleyicisi)
  styles/           Site ve panel stilleri
  shared/           Sunucu ve tarayıcının ortak kodu (metin işleme, sınırlar, içerik filtresi, renk temaları)
  generated/        Derlemenin ürettikleri (tema stilleri, derlenen dosyaların adları, kılavuz); depoya girmez
migrations/         Veritabanı şeması (D1)
seed/               Örnek içerik (yalnız yerel demo için); media/ altında örnek görseller
scripts/            Kurulum, derleme, örnek içerik, test sunucusu, sohbet yük testi
  onizleme/         Geçici statik önizleme kopyasının üretimi ve denetimi
test/               unit/, integration/ (Vitest), e2e/ (Playwright)
docs/               Mimari, yayına alma, kurulum kaydı ve kullanım kılavuzu
```

## Belgeler

- [docs/MIMARI.md](docs/MIMARI.md): sistemin nasıl çalıştığı, veri modeli, güvenlik ve tutarlılık kuralları.
- [docs/YAYINA-ALMA.md](docs/YAYINA-ALMA.md): hesaplar, alan adı, Cloudflare kurulumu, gizli değerler, canlıya alma.
- [docs/KULLANIM-KILAVUZU.md](docs/KULLANIM-KILAVUZU.md): hocanın panel kılavuzu (panelde de görünür).
- [docs/KURULUM-KAYDI.md](docs/KURULUM-KAYDI.md): canlı kurulumun kaydı: hangi ayar ve değer nerede, nereden geldi.
- [docs/OLAY-MUDAHALE.md](docs/OLAY-MUDAHALE.md): bir hesap ya da gizli değer ele geçirilirse yapılacaklar.
- [scripts/onizleme/README.md](scripts/onizleme/README.md): geçici önizleme kopyasının üretilmesi ve
  yayınlanması.
- [CLAUDE.md](CLAUDE.md): Claude Code oturumları için çalışma kuralları, komutlar ve açık işler.

## Gizli değerler

Depo herkese açık olabilir: hiçbir parola, anahtar ya da kişisel veri depoda tutulmaz. Yerelde gizli değerler
`.dev.vars` dosyasındadır (`.gitignore` ile dışarıda). Canlıda Cloudflare'in şifreli deposuna
`wrangler secret put` ile yazılır. Yönetim paneline giriş de parola değil, Google hesabı ve iki adımlı
doğrulamayla yapılır; bu yüzden depoda saklanacak bir giriş bilgisi yoktur.
