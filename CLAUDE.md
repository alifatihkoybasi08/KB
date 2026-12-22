# CLAUDE.md

Bu dosya, bu depoda çalışacak Claude Code oturumları içindir.

## Proje

Türkçe öğretmeni Kadir Başar'ın (ALES, DGS) kişisel sitesi. Cloudflare Workers üzerinde çalışır. Sayfaları
Hono JSX sunucuda üretir, veriler D1'de, dosyalar R2'de durur. Arayüz, belgeler ve commit mesajları Türkçedir.

- Depo sahibi siteyi Kadir Hoca için yapan kişidir ve istekler ondan gelir. alifatihkoybasi.com da ona aittir.
- Site 9 Aralık 2026'dan beri canlıda: <https://kadirbasar.com>. Canlıya almadan önce göstermek için
  alifatihkoybasi.com'da gizli bir klasörde statik bir önizleme kopyası da yayında. Ayrıntısı
  [scripts/onizleme/README.md](scripts/onizleme/README.md) dosyasında.
- Belgeler:
  - [README.md](README.md): tanıtım, yerel demo, komutlar, klasörler.
  - [docs/MIMARI.md](docs/MIMARI.md): istek akışı, veri modeli, tutarlılık, önbellek, temalar, güvenlik.
  - [docs/YAYINA-ALMA.md](docs/YAYINA-ALMA.md): Cloudflare kurulumu ve canlıya alma.
  - [docs/KULLANIM-KILAVUZU.md](docs/KULLANIM-KILAVUZU.md): hocanın panel kılavuzu. Derlemede panele gömülür.
  - [docs/KURULUM-KAYDI.md](docs/KURULUM-KAYDI.md): canlı kurulumun kaydı (hangi ayar ve değer nerede, nereden geldi;
    gizli değerlerin kendisi değil). Teslim belgesinin kaynağıdır; kurulumda yapılan her işten sonra güncellenir.
  - [docs/DEVIR.md](docs/DEVIR.md): yarıda kalan işlerin devir notu (fazlar, durum, nerede kalındı). Açık işlere
    başlamadan önce okunur.
  - [docs/OLAY-MUDAHALE.md](docs/OLAY-MUDAHALE.md): bir hesap ya da gizli değer ele geçirilirse yapılacaklar.

## Çalışma kuralları (depo sahibinin istekleri)

1. **Hataya tolerans yok.** Teslimden önce aşağıdaki denetimlerin hepsi geçmeli. Görünüşü etkileyen her
   değişiklik gerçek tarayıcıda, masaüstü ve telefon boyutunda gözle de kontrol edilir.
2. **Tasarım yapay zekâ işi gibi durmamalı.** Sitenin mevcut görsel dilini sürdürün. Hazır şablon görünümü,
   gereksiz süs, emoji ya da degrade eklemeyin.
3. **Sitenin yapısı dışında her şey panelden düzenlenebilir olmalı.** Yeni bir metin, görsel ya da bağlantı
   eklenirken onun panelde düzenleneceği yer de eklenir (`src/admin/settings-forms.ts`,
   `src/admin/resources.ts`). `docs/KULLANIM-KILAVUZU.md` de güncellenir.
4. **Kod mu, ayar mı?** İstek ancak kodla çözülüyorsa kod değiştirilir. Panelden yapılabiliyorsa kod
   değiştirilmez; depo sahibine paneldeki tam yol söylenir (ör. "Ayarlar → Görünüm").
5. **Açık konuda sorun.** Belirsiz bir istekte varsayım yapmayın, sorun. İstekle birlikte ekran görüntüsü geldiyse
   sonucu o görüntüyle karşılaştırın.
6. **Rapor biçimi.** İstekler numaralı gelir. Cevap Türkçedir ve aynı numaralarla, madde madde verilir. Görsel
   değişikliklerde numaralı ekran görüntüleri eklenir; görüntüler `deviceScaleFactor: 2` ile alınır.
7. **Teslim doğrudan `main` dalına yapılır.** İstenmedikçe PR açılmaz. `main` dalına her gönderim Cloudflare
   Workers Builds ile canlıya yayınlanır; denetimler geçmeden `main` dalına gönderilmez.
8. **Her teslimden sonra önizleme güncellenir** ([scripts/onizleme/README.md](scripts/onizleme/README.md)). Site
   deposunda yalnızca önizleme klasörüne dokunulur. Teslim sitenin görünüşünü ya da içeriğini değiştirmiyorsa
   (yalnız belge ya da betik değişikliği) önizlemeyi yeniden yayınlamak gerekmez.
9. **Depo herkese açıktır.** Gizli değer, parola, kişisel veri (e-posta adresleri dahil) ve önizleme klasörünün
   tam adı depoya yazılmaz. Gizli değerler sohbete de yazdırılmaz: depo sahibi onları kendi terminalinde
   `wrangler secret put` ile girer.

## Komutlar

Node.js 22.18 veya üstü ve npm 11 gerekir. npm 10 ile `npm run …` komutları `EBADDEVENGINES` hatasıyla durur.
Bu durumda ya `npm install -g npm@11` ile npm'i güncelleyin ya da araçları doğrudan çalıştırın:

| İş                                        | npm 11 ile           | Doğrudan                                                                        |
| ----------------------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| Derleme (tip denetimi ve testlerden önce) | `npm run build`      | `node scripts/build.mjs`                                                        |
| Biçim ve kalite denetimi                  | `npm run lint`       | `./node_modules/.bin/biome check .`                                             |
| Tip denetimi (üç ayrı proje)              | `npm run typecheck`  | `./node_modules/.bin/tsc --noEmit`, aynısı `-p src/client` ve `-p test/e2e` ile |
| Birim ve entegrasyon testleri             | `npm test`           | `./node_modules/.bin/vitest run` (önce derleme)                                 |
| Tarayıcı testleri                         | `npm run test:e2e`   | `./node_modules/.bin/playwright test --trace off`                               |
| Yerel sunucu (<http://localhost:8787>)    | `npm run dev`        | `node node_modules/wrangler/bin/wrangler.js dev`                                |
| Yerel veritabanına göç                    | `npm run db:migrate` | `node node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --local`     |
| Önizleme kopyası                          | —                    | `node scripts/onizleme/generate.mjs <geçici klasör> <önek>`                     |

- İlk kurulum `npm run setup` ile yapılır. Deneme hesapları `hoca@demo.test` ve `yonetici@demo.test`; ilk
  girişte iki adımlı doğrulama kurulur.
- Teslimden önce şunların hepsi geçmeli: derleme, Biome, üç tip denetimi, Vitest ve Playwright (masaüstü ve
  telefon).
- Tarayıcı testleri kendi sunucusunu açar (8788 portu, `.wrangler/e2e`), geliştirme verisine dokunmaz.
- `src/generated/` ve `public/assets/` altındaki derlenmiş dosyalar derlemenin ürünüdür. Elle düzenlenmez, depoya
  girmez.

## Bozulmaması gerekenler

- **Sıkı CSP.** Satır içi betik ve stil yoktur (`<script>` gövdesi, `onclick`, `style="…"`, `<style>`).
  Tarayıcı betikleri `src/client/`, stiller `src/styles/` altındadır. Derleme bunları içerik özetli adlarla
  yayınlar.
- **Renkler yalnız tema değişkenlerinden gelir** (`var(--ink)`, `rgb(var(--ink-rgb) / 0.16)`). Temalar
  `src/shared/themes.ts` dosyasında tanımlıdır. Beyaz ve hata/başarı renkleri dışında sabit renk yazılmaz. Yeni
  renk çiftleri için kontrast testi `test/unit/themes.test.ts` dosyasındadır.
- **Başlıkları (h1–h4) CSS büyük harfe çevirir** (`lang="tr"` ile i→İ doğru çevrilir). Başlık metinleri normal
  yazımla girilir, büyük harfe CSS çevirir.
- **Veritabanı değişiklikleri.** Her değişiklik yeni bir `migrations/000N_ad.sql` dosyasına yazılır; eski
  göçler değiştirilmez. Yerelde `npm run db:migrate` ile uygulanır. Yayın (Workers Builds) göç uygulamaz: canlıda
  göç, onu kullanan kod `main` dalına gönderilmeden önce elle uygulanır
  (`npx wrangler d1 migrations apply DB --remote --env production`). Arada eski kod yeni şemayla çalışır; göçler
  eski kodu bozmayacak biçimde yazılır.
- **Sohbet odaları (Durable Object).** Bağ ve Durable Object göçleri `wrangler.jsonc`'de hem üst düzeyde hem
  `env.production` altında yazılıdır; canlı ortam üst düzeyden bir şey devralmaz. D1 göçlerinden farklı olarak
  Durable Object göçlerini yayın (`wrangler deploy`) kendisi uygular. Var olan göç etiketleri değiştirilmez; sınıfın
  adı değişirse ya da sınıf kaldırılırsa yeni etiket eklenir (YAYINA-ALMA, bölüm 3). Odanın çağrı başına işlemci
  süresi izleyici sayısıyla büyümemeli: toplu gönderim `sendTo` ile yapılır (`src/chat/room.ts`). Ölçmek için yük
  testi: `node scripts/sohbet-yuk-testi.mjs`. Canlı yayın sürerken `main` dalına gönderilmez: odalar yeni koda
  geçerken izleyicilerin bağlantısı kopabilir (YAYINA-ALMA, bölüm 8).
- **Tutarlılık.** Birbirine bağlı yazmalar tek bir `batch` içinde yapılır. Panelde kaydetme sürüm koşuluna
  bağlıdır: arada değişiklik olduysa kayıt yazılmaz, 409 döner. R2 ile D1 arasındaki kurallar
  `src/lib/storage.ts` dosyasındadır.
- **Önbellek.** İçeriği değiştiren her işlem, etkilenen sayfaları `purgePages` ile önbellekten siler
  (`src/lib/page-cache.ts`). Yayından kalkabilen görseller (soru ve çözüm fotoğrafları) kenar önbelleğine yazılmaz
  (`src/lib/media.ts`): kenardaki kopya yalnız bir veri merkezinden silinebilir.
- **İstek gövdeleri ve sınırlar.** Gövde yalnız `readForm` (site), `adminForm` (panel) ya da `readBounded` (JSON) ile
  okunur; `c.req.formData()`, `c.req.parseBody()` ve `c.req.json()` kullanılmaz: boyut sınırı Content-Length gelmese
  de uygulanmalı, panelde gövdeyi ara katman zaten okumuştur. Ham yüklemeler (panelde `PUT`) Content-Length ister.
  Soru ve yorum sınırları gönderim kaydından sayılır (`src/lib/submission-log.ts`); kayıt gönderimle aynı `batch`
  içinde yazılır. Çerezi gelmeyen gönderimler aynı bağlantıda tek cihaz sayılır. İki adımlı doğrulamanın deneme hakkı
  kod denetlenmeden önce ayrılır (`reserveAttempt`). Kullanıcının yolundan kurulan yönlendirme adresi `canonicalPath`
  ile kurulur (`//ornek.com` başka siteye götürmemeli).
- **Kişisel veri.** Veri en az tutulur: sitenin veritabanında IP ve cihaz bilgisi yalnız özet olarak ve 30 gün
  saklanır. Canlı sohbetteki kişisel veriler (takma ad, mesaj, onay kuyruğu, cihaz özeti, engel, soru cevapları) 24 saat
  dolmadan silinir; IP özeti hiç yazılmaz. Cloudflare'in istek günlükleri (Workers Logs) IP adresini açık hâliyle en çok
  7 gün tutar; KVKK metninde yazılıdır (`test/unit/kvkk.test.ts`). Yeni bir kişisel veri toplanırsa KVKK metni ve
  kılavuz da güncellenir.
- **Tedarik zinciri.** Kurulumda betik çalıştıran paketler `package.json` → `allowScripts`'te onaylıdır. Workers Builds
  da Node 24'le gelen npm 11 ile kurar (günlükte "npm@10.9.2" yazsa da). Betikli yeni bir paket ya da sürüm gelirse
  `test/unit/supply-chain.test.ts` durur: paket gözden geçirilmeden listeye yazılmaz.
- **Testler.** Her değişikliğe test eklenir: saf işlevler `test/unit`, istekler `test/integration`, tarayıcıdaki
  davranış ve ölçümler (hizalama gibi) `test/e2e` altında.

## Açık işler

- **Ders notları tek kitap oldu.** Depo sahibinin düzeltmesi (22 Aralık): notlar ayrı ayrı açılan parçalar değil, peş
  peşe akan tek bir kitaptır. Başlıklar ve sayfa numaraları İçindekiler'de durur, düğmesiyle geri dönülür; konu
  sonundaki "İçindekiler" ve sonraki not bağlantıları kalktı. Yazı ekrana uyar, sayfa sayısı cihaza göre değişir.
  Notların kısa açıklaması İçindekiler'de kapalı gelir (**Sayfa metinleri → Ders notları**ndan açılır). Kendi sözleri ve
  ölçümler [docs/DEVIR.md](docs/DEVIR.md) "Ders notları kitap gibi", kurallar [docs/MIMARI.md](docs/MIMARI.md) "Ders
  notları" bölümünde. 22 Aralık'ta canlıya alındı (göç yok; kurulum kaydında "Ders notları tek kitap"). Yalnız
  Chromium'da denendi: Safari'de (iPhone) ve Firefox'ta sayfaların bölünüşüne depo sahibi bir kez bakmalı.
- **Yazım yanlışları slaytından deneme (yapılıyor).** Depo sahibinin isteği (22 Aralık): hocanın slaytındaki gerçek
  fotoğraflar ve metinler Kendini Dene'ye deneme olacak; metinler, yapay zekâ işi gibi durmayan görsellere çevrilecek;
  canlıdaki iki örnek deneme yenisi hazır olunca silinecek. Kararlar: yirmişer soruluk bölümler, TDK esas, işletme adı
  görünen fotoğraf kullanılmaz, görseller fotoğraf gibi. Şartı, her görselin tam boyutta incelenmesi ve yapay zekâ
  hatası kalmaması. Aynı gece slaytta olmayan yazım yanlışlarının da bulunup görselleştirilmesini istedi: 120 sözcük
  TDK'den doğrulanıp yazıldı (11–16. bölümler, yalnız üretilmiş görsel). Görseller Workers AI'nin günlük ücretsiz
  hakkıyla geceleri üretilir; ilk on bölüm, bütün görselleri geçince canlıya alınır. Durum, sayılar ve kurallar
  [docs/DEVIR.md](docs/DEVIR.md) "Yazım yanlışları slaytından deneme" bölümünde. Slaytın içeriği ve soruların metni
  depoya girmez. İstediği sonuç ekranı bütün alıştırmalara eklendi ve 22 Aralık'ta canlıya alındı (göç yok): doğru,
  yanlış, boş, başarı yüzdesi, herkesin ortalaması ve yanlışların doğruları; yazıları **Sayfa metinleri → Kendini
  Dene**'de, kurallar [docs/MIMARI.md](docs/MIMARI.md) "Kendini Dene" bölümünde ("Alıştırmanın sonu").
- **Çıkmış sınav sorularından yeni soru üretmek (vazgeçildi).** Depo sahibi 22 Aralık'ta sordu, aynı gece vazgeçti
  ("Soru işi kalsın o zaman ya."). İstenmedikçe yapılmaz, yeniden sorulmaz. Gerekçeler [docs/DEVIR.md](docs/DEVIR.md)
  "Çıkmış soruların kalıbından özgün sorular" bölümünde.
- **Rehberlik modülü yapıldı.** Depo sahibinin ve hocanın isteği (21 Aralık): deneme sınavını bitiren öğrenciye hangi
  konularda eksiği olduğunu ve o konular için hocanın seçtiği içeriği (ders notu, video, alıştırma, kitap, bağlantı)
  gösteren analiz; ayrıca bütün denemelerin toplamı (`/kendini-dene/rehberlik`, yalnız öğrencinin tarayıcısında
  birikir). Menüye bağlantı eklenmedi, bölüm Kendini Dene'nin içindedir. Her deneme sorusunun bir **gizli kategorisi**
  ve açıklaması vardır; ikisi olmadan soru yayınlanmaz (taslak kaydedilir). Panelde **Rehberlik** (Genel bakış, Gizli
  kategoriler, Ana konular, Kurallar ve yazılar); soru girişine **Ortak metinler**, "Kaydet ve yeni soru ekle" ve altı
  çizili yazı (`++metin++`) eklendi. Yapay zekâ kullanılmaz. On iki karar ve konu listesinin kaynağı
  [docs/DEVIR.md](docs/DEVIR.md) "Rehberlik modülü", kurallar [docs/MIMARI.md](docs/MIMARI.md) "Rehberlik" bölümünde.
  22 Aralık'ta canlıya alındı (göç `0015` koddan önce; kurulum kaydında "Rehberlik modülü"). Hazır gelen 11 ana konu ve
  71 gizli kategori ile Claude'un taslak önerileri hocanın düzeltmesini bekler. 22 Aralık'ta eklenen gerçek ders notları
  gizli kategorilere henüz bağlanmadı; anlatım bozukluğu konusunda sitede içerik yok. Canlıda deneme sınavı türünde
  kategori olmadığı için analiz, hoca bir deneme yayınlayınca görünür.
- **Takvim yapıldı.** Depo sahibinin isteği (21 Aralık gecesi, hocanın fikri): menüde olmayan, sitenin bir yerinde
  duran, panelden yönetilen, denemenin, canlı yayının, notun paylaşılacağı günün aylık ve yıllık görüldüğü takvim. Ana
  sayfada kendi bölümü ve alt bilgide bir bağlantısı vardır; ikisi de yalnız bugün ya da sonrası için kayıt varken
  görünür. Sayfalar `/takvim`, `/takvim/2027-01`, `/takvim/2027`. Panelde **Takvim** (Takvim, Kayıtlar, Türler ve
  renkler, Yazılar): hoca boş güne basıp kayıt ekler, planlanan canlı yayınlar kendiliğinden yazılır, içerik sitede
  açılınca bağlantısı kendiliğinden çıkar. Depo sahibi uyuduğu için ayrıntıları Claude seçti; listesi ve yapılmayan
  öneriler [docs/DEVIR.md](docs/DEVIR.md) "Takvim", kurallar [docs/MIMARI.md](docs/MIMARI.md) "Takvim" bölümünde. 22
  Aralık'ta canlıya alındı (göç `0016` koddan önce; kurulum kaydında "Takvim"). Depo sahibi takvimi görmek için
  canlıda bir örnek kayıt istemişti; 22 Aralık akşamı onayıyla silindi. Takvimde kayıt olmadığı için ana sayfadaki bölüm
  ve alt bilgideki bağlantı şimdi görünmez; hoca ilk kaydını girince geri gelir.
- **Ders notları yapıldı.** Depo sahibinin isteği (10 Aralık): hocanın ders notları sitede spiral defter görünümünde,
  el yazısıyla okunur; indirme, kopyalama ve yazdırma kapalıdır (ekran görüntüsü engellenemez). Bölüm menüde ve ana
  sayfada (Kendini Dene şeridinin yarısında) yer alır; görünür bir kategoride yayında not yokken ikisi de çıkmaz.
  Depo sahibinin kararları: İçindekiler `/ders-notlari`, her notun kendi adresi; resim ve tablo altyapısı; notların
  Google'da görünmesi panelden seçilir (**Sayfa metinleri → Ders notları**). Hoca notu panelde yazar ya da Word'den
  yapıştırır (**Ders notları → Notlar**, **Kategoriler**); resimler `MEDIA` kovasında durur, depo sınırı cevap
  dosyalarıyla ortaktır. Kurallar [docs/MIMARI.md](docs/MIMARI.md) "Ders notları" bölümünde. 16 Aralık'ta canlıya
  alındı (göç `0014` koddan önce; kurulum kaydında "Yayından sonraki değişiklikler"). **Gerçek notlar 22 Aralık'ta
  eklendi:** depo sahibinin verdiği konu anlatımı PDF'i (142 sayfa) metni değiştirilmeden 9 kategori ve 60 not olarak
  canlıya aktarıldı (kurulum kaydında "Gerçek ders notları"). PDF ve notların metni depoya girmez. Görülen yazım ve
  bilgi hataları düzeltilmedi, listesi depo sahibinde; hoca karar vermeden not metni değiştirilmez. Canlıdaki örnek
  notlar (3 kategori, 4 not) depo sahibinin onayıyla aynı akşam silindi; onlara bağlı dört taslak rehberlik önerisi yeni
  notlara bağlandı. Word'den yapıştırma yalnız Chromium'da, Word'ün panoya yazdığı örnek bir içerikle denendi: hoca
  gerçek bir notu Word'den (Windows ya da Mac) bir kez yapıştırıp sitede görmeli. "Word dosyasından al" (.docx yükleme)
  istenmedi; Claude'un önerisidir, karar depo sahibinin.
- **Soru setleri (canlı yayın) yapıldı.** Depo sahibinin isteği (10 Aralık): hoca yayından önce panelde soru setleri
  hazırlar (**Canlı yayın → Soru setleri**, **Set soruları**). Yayında Canlı sohbet ekranında seti seçip "Sırayla ver"
  der, sorular sırayla gelir: sette süre varsa kendiliğinden (izleyici kalan süreyi görür), yoksa "Sıradaki soru"
  düğmesiyle (depo sahibinin cevabı: ikisi de). Kurallar ve zamanlayıcı [docs/MIMARI.md](docs/MIMARI.md) "Soru
  setleri" bölümünde. 10 Aralık'ta canlıya alındı (göç `0006` koddan önce; kurulum kaydında "Yayından sonraki
  değişiklikler"). Depo sahibi 11 Aralık'ta canlıda bir set (4 soru) hazırlayıp bir deneme yayınında sırayla verdi;
  deneme yayını sonra silindi, set panelde duruyor (İşlem kaydı).
- **Video ile cevap (5. aşama) yapıldı.** Depo sahibinin isteği (10 Aralık): hoca Soru-Cevap'ta bir soruya video ile
  cevap verir; panelde tek düğmeyle yükler. Depo sahibi 12 Aralık'ta sitenin kendi deposunu (R2) seçti. Kararları:
  video en çok 10 dakika; panel kullanılan ve kalan depolama alanını (R2'nin ücretsiz 10 GB'ı) gösterir, hoca eski
  videoları silerek yer açar (**Öğrenciler → Cevap dosyaları**); güvenlik ve performans sorunu olmamalı. Alan dolunca
  yükleme durur, site ücret yazmaz. Video tarayıcıda 720p H.264'e çevrilir (Mediabunny) ve parçalar hâlinde kapalı
  `UPLOADS` kovasına yüklenir; Worker sunar. Kurallar [docs/MIMARI.md](docs/MIMARI.md) "Cevap dosyaları" bölümünde.
  12 Aralık'ta canlıya alındı (göç `0008` koddan önce; kurulum kaydında "Yayından sonraki değişiklikler"). Gerçek
  telefonda (iPhone'da Safari, Android'de Chrome) yükleme denenmedi: Claude'un ortamında yalnız Chromium var. Depo
  sahibi ya da hoca bir kez denemeli; sorun çıkarsa ekrandaki uyarı ve cihaz/tarayıcı sürümü yeterli.
- **Logonun solundaki animasyon yapıldı.** Depo sahibinin isteği (12 Aralık): kendi hazırladığı taslak animasyon
  (tahtanın yanındaki çizgi karakter; yüzü değiştirilmedi) logonun solunda, yerinde durur. Sayfa açılınca iki tur oynar
  (4 saniye) ve başparmak karesinde durur; üstüne gelince ya da dokununca yeniden oynar; hareketi azaltmayı seçenler
  ilk kareyi görür. Telefonda ve tablette üst bölüm üç sütundur: solda animasyon, ortada logo, sağda menü düğmesi
  (depo sahibinin isteği, 13 Aralık: bütün telefon boylarında; en dar telefonlarda logo biraz küçülür). Masaüstünde
  961–1199 piksel (imza logosuyla 1249; menüde yedi bağlantı varken 1209 ve 1259) arasında gizlenir. Panelde
  **Ayarlar → Görünüm** (kapatma, dosya değiştirme). Kurallar [docs/MIMARI.md](docs/MIMARI.md) "Renk temaları"
  bölümünde. Göç gerekmedi. Yalnız Chromium'da denendi; Safari'de ve Firefox'ta durduğu kareye depo sahibi bir kez
  bakmalı. Taslaktaki iki kusur dosyada olduğu gibi duruyor: 2. ve son karede kıvılcımların yanında tahtanın sol
  çerçevesi kesik, tur başa dönerken tahtadaki tik kaybolur. Düzeltilmiş dosya gelirse `src/assets/maskot.webp`
  değiştirilir. Depo sahibi 13 Aralık'ta telefonda "masaüstü görünümü"nde animasyonu göremediğini bildirdi: o
  görünümde sayfa yaklaşık 980 piksel genişlikte açılır, 961–1199 aralığına düşer. Değerlendirme verildi (gizli kalması
  önerildi; göstermek, küçük dizüstü ekranlarında menüyü sıkıştırır). Karar gelmedikçe değiştirilmez.
- **Ses ile cevap ve tarayıcıda kayıt yapıldı.** Depo sahibinin isteği (13 Aralık): hoca bir soruyu ses kaydıyla da
  cevaplar. Soru ekranındaki "Ses ya da video ekle" düğmesi seçenekleri açar: video ya da ses kaydı için cihazdan
  dosya seçmek ya da kamerayla, mikrofonla orada kaydetmek; kayıt yüklenmeden önce önizlenir. Kararlar: bir soruya bir
  dosya (video ya da ses kaydı); dosya varken düğme pasif, basılınca "zaten yüklü" uyarısı; ses kaydı da en çok 10
  dakika. Ses kaydı AAC'ye (M4A) çevrilir, `answer_audios` tablosunda durur, `/ses/<id>` adresinden sunulur. Soru
  kartının altına ikinci satır eklendi: site adı, cevabın yayınlandığı gün ve cevabın türü ("Cevaplandı", "Sesli
  Cevaplandı", "Videolu Cevaplandı"); ilk satırda "Fotoğraflı" büyük harfle başlar. Sorulduğu gün **Ayarlar → Soru
  alma**dan gizlenebilir (depo sahibinin isteği: cevaplama süresi uzarsa ziyaretçi görmesin; yalnız sorulduğu gün
  gizlenir). Etiketler **Sayfa metinleri → Soru-Cevap**ta. Kurallar [docs/MIMARI.md](docs/MIMARI.md) "Cevap
  dosyaları" bölümünde. 13 Aralık'ta canlıya alındı (göç `0009` koddan önce; kurulum kaydında "Yayından sonraki
  değişiklikler"). Kaydı sitenin biçiminde (AAC) yapamayan tarayıcıda (ör. Linux'taki Chrome; Firefox'ta denenmedi)
  kayıt hiç başlamaz; hoca dosya seçmeye yönlendirilir. Gerçek telefonda kayıt ve yükleme denenmedi (Claude'un
  ortamında yalnız Linux Chromium var; AAC üretemez, testlerde kaydedici taklit edildi): depo sahibi ya da hoca
  iPhone'da Safari, Android'de Chrome ve bilgisayarda Chrome ile bir kez kaydedip yüklemeli.
- **Cevaplara yorum yapıldı.** Depo sahibinin isteği (13 Aralık): ziyaretçiler cevabın altına yorum, yorumlara da
  cevap yazar (iki düzey; cevaba cevap yazılmaz). Kararları: her yorum ve cevap yönetici onayıyla yayınlanır; yazan
  takip bağlantısıyla izler (Sorularım'da da listelenir) ve kendisi silebilir; yorumda yazı (en çok sorunun yarısı,
  1000 karakter) ve en çok bir fotoğraf olur; hoca yorumlara yazıyla ve bir dosyayla (video ya da ses kaydı) cevap
  verir; yeni yorumda hocaya e-posta gider; KVKK paragraflarını Claude yazdı. Claude'un seçip rapor ettiği
  varsayılanlar: günde cihaz başına 5, bağlantı başına 30 yorum (**Ayarlar → Yorumlar**); bekleyen ve yayınlanmayan
  yorumlar 90 gün sonra silinir (sabit, `LIMITS.comment.retentionDays`); fotoğraf onaylanınca görünür (panelde
  **Yayında göster**). Panelde **Öğrenciler → Yorumlar**; yazılar **Sayfa metinleri → Soru-Cevap**ta. Kurallar
  [docs/MIMARI.md](docs/MIMARI.md) "Yorumlar" bölümünde. 13 Aralık'ta canlıya alındı (göç `0010` koddan önce; KVKK
  metninin yorum paragrafları canlı metne panelden kaydedilmiş gibi eklendi; kurulum kaydında "Yayından sonraki
  değişiklikler"). Gerçek telefonda fotoğraflı yorum göndermek ve hocanın yoruma dosyayla cevabı denenmedi (Claude'un
  ortamında yalnız Linux Chromium var): depo sahibi bir kez denemeli (kurulum kaydında "Sonraya kalanlar").
- **Güvenlik denetiminin bulguları düzeltildi.** Depo sahibi 13 Aralık'ta bağımsız bir hesaba yaptırdığı güvenlik
  denetiminin (`c67fd97` üzerinde) bulgularını iletti; Claude değerlendirdi, depo sahibi düzeltilmesini istedi.
  Doğrulanan altı bulgu: sonu eğik çizgili adreste açık yönlendirme (`//ornek.com/`), `/medya` adresinde bozuk yüzde
  kodlamasının 500 vermesi, aynı anda gönderilen TOTP kodlarının beş deneme sınırını aşması, yayından kalkan soru
  fotoğrafının kenar önbelleğinde günlerce kalması, silinen soru ve yorumun günlük sınırdan düşmesi (göç `0011`,
  gönderim kaydı; soru ve yorum satırlarına artık özet yazılmaz) ve Content-Length'siz gövdelerin sınırsız okunması.
  Canlıda kötüye kullanım izi görülmedi. Kurallar [docs/MIMARI.md](docs/MIMARI.md) "İstek akışı", "Yönetim paneline
  giriş", "Soru-cevap" ve "Güvenlik ve kişisel veriler" bölümlerinde. 13 Aralık'ta canlıya alındı (göç `0011` koddan
  önce; kurulum kaydında "Yayından sonraki değişiklikler").
- **İkinci güvenlik incelemesi ve fazlar.** Depo sahibi 13 Aralık'ta ikinci bir incelemenin ara raporunu iletti ve
  kalanların fazlara ayrılıp tek tek teslim edilmesini istedi. Fazlar, tasarımlar ve nerede kalındığı
  [docs/DEVIR.md](docs/DEVIR.md) dosyasında: Faz 1 küçük sağlamlaştırmalar (canlıda), Faz 2 deneme sınavında sonucun
  zamanı (canlıda, göç `0012`), Faz 3 kaynak tüketimi sınırları (oy işlemlerinin günlük sayaçları, ziyaretçi
  fotoğraflarının alanı ve günlük sınırı; canlıda, göç `0013`), Faz 4 işletim (olay müdahale listeleri, tedarik
  zinciri testi, Workers Logs ve derleme ortamının denetimi; `main`'de). Depo sahibinin on kararı DEVIR'de Faz 4'ün
  altında. 14 Aralık'ta test kapısı, günlüklerin KVKK metnine eklenmesi, CAA kaydı ve DMARC izleme onaylandı (şartı:
  ücretsiz olmalı, başka yeri bozmamalı). CAA kaydı, test kapısı ve KVKK cümlesi 17 Aralık'ta uygulandı (kurulum
  kaydında "Site ayarları"); DMARC izlemeyi depo sahibi panelden açar (DEVIR, "Onaylanan kararlar"). Kalan kararlar
  gelmedikçe uygulanmaz. İnceleyenin son raporu gelince yeni bulgular aynı yolla ele alınır. İkinci hesabın 13
  Aralık'taki test kampanyası (748 vaka) değerlendirildi: Faz 5–8, DEVIR'de. Depo sahibinin 16 Aralık'taki sırası: Faz
  5, Faz 6, Faz 8, Faz 7, en sonda onaylanan site ayarları. Faz 5 16 Aralık'ta canlıya alındı (göç yok; kurulum
  kaydında "Faz 5"). Faz 6'nın 1. ve 3. maddeleri ile 4. maddenin ilk yarısı aynı gün canlıya alındı (göç yok; oy
  sayaçları da; kurulum kaydında "Faz 6"). Kalan iki maddeyi depo sahibi 22 Aralık'ta onayladı, ikisi de yapıldı (göç
  yok; kurulum kaydında "Faz 6'nın kalanı"): çerezi gelmeyen gönderimler bağlantı başına tek cihaz sayılır, sohbetin
  ağ sınırı **Ayarlar → Canlı sohbet**'ten değişir. Faz 8 17 Aralık'ta canlıya alındı (göç yok; kurulum kaydında "Faz
  8"). Faz 7 17 Aralık'ta ölçüldü (DEVIR'de); isteğe bağlı iki öneri (soğuk başlangıcın kısaltılması, kapakların WebP
  ve `srcset` ile hafifletilmesi) depo sahibinin kararında.
- **Kendini Dene.** 4. aşama 10 Aralık'ta, deneme sınavı türü 12 Aralık'ta canlıya alındı (kurulum kaydında "Yayından
  sonraki değişiklikler"). Canlıdaki örnek soruları depo sahibi kendi soruları gelince silecek; onaysız silinmez.
  Deneme sınavı süreli olabilir; doğru cevaplar ve puan sınav bitince görünür. Kurallar [docs/MIMARI.md](docs/MIMARI.md)
  "Kendini Dene" bölümünde. Depo sahibinin kararları: "4 yanlış 1 doğruyu götürür" kategori başına panelden seçilir;
  her denemede yalnız soruların sırası karışır, şıkların harfleri değişmez. Canlıdaki "Yazım kuralları denemesi"
  kategorisi alıştırma olarak kaldı (canlı içerik onaysız değiştirilmez); deneme sınavına çevirmek isterse depo sahibi
  panelden çevirir (**Kendini Dene → Kategoriler → Tür**). **Sonucun zamanı yapıldı (Faz 2, docs/DEVIR.md):** depo
  sahibi 13 Aralık'ta doğru cevapların sınav biter bitmez görünmesini sordu (biri sonuca gelip cevapları öğrenir,
  başkası onlarla tam puan alır). Claude'un önerisini onayladı ("Önerin mantıklı. Ekle."): kategoride **Sonuçların
  açılacağı zaman** (boşsa sonuç sınav bitince görünür). Zamandan önce gönderim sayılır ama yalnız "Cevapların
  kaydedildi", zaman ve kişisel sonuç bağlantısı (cevaplar `#` sonrasında) görünür; sonuç aynı tarayıcıda sayfa
  yeniden açılınca ya da bağlantıyla açılır. Zamandan sonraki gönderimler sayılmaz. Sunucuda yeni veri tutulmaz.
  13 Aralık'ta canlıya alındı (göç `0012` koddan önce; kurulum kaydında "Faz 2").
- **Kurulumun kalanı.** Site canlıda. Yapılanlar ve kullanılan değerler [docs/KURULUM-KAYDI.md](docs/KURULUM-KAYDI.md)
  dosyasına yazılır. Hazır olanlar (8–9 Aralık 2026): Cloudflare hesabı, D1 (`database_id` `wrangler.jsonc`'de, göçler
  canlı veritabanına uygulandı), iki kapalı R2 kovası, Turnstile, Zero Trust ve Google girişi, Access uygulaması
  (`ACCESS_AUD` `wrangler.jsonc`'de), doğrulanmış bildirim adresi, alan adı ayarları (YAYINA-ALMA bölüm 10), Workers
  Builds bağlantısı, dört gizli değer (API ile; `HASH_SECRET`'in kopyası yok, depo sahibinin kararı), ad sunucularının
  Cloudflare'e çevrilmesi, `bildirim.kadirbasar.com`'da Email Routing ve DMARC (`p=none`), ilk içerik (`seed/`'deki
  gerçek kitaplar, videolar, sınavlar ve konular; satın alma bağlantıları depo sahibinin onayını bekliyor, kurulum
  kaydında "İlk içerik"), alan adına geçiş ve www yönlendirmesi (kurulum kaydında "Siteye geçiş"), bildirim
  e-postasının iletişim formuyla denenmesi (başarılı). `STUDENT_EMAIL` `"off"` (Workers Paid'e geçilmeyecek). DNSSEC
  Cloudflare'de açık; sırada DS kaydının Squarespace'e girilmesi (değerler kurulum kaydında "DNSSEC"; depo sahibi
  girer, sonra DNS'ten denetlenir). Google Search Console 12 Aralık'ta istendi: depo sahibi Search Console'da alan
  adı (Domain) mülkü açıp doğrulama TXT değerini getirir, Claude kaydı Cloudflare DNS'e ekler (posta kayıtlarına
  dokunmadan), depo sahibi doğrular ve site haritasını gönderir. Depo sahibinin bakacakları kurulum kaydında "Sonraya
  kalanlar" bölümündedir. Kapanış işleri
  (Cloudflare girişindeki iki adımlı doğrulamanın hocaya devri dahil) kurulum kaydındadır. **Ana alan adında Email
  Routing açılmaz:** posta Google Workspace'tedir ([docs/YAYINA-ALMA.md](docs/YAYINA-ALMA.md) bölüm 4). Panel Email
  Routing'i ana alan adı için "misconfigured" gösterir; bu beklenir, panelin önerdiği düzeltme yapılmaz.
- **Alan adı düzeni.** `wrangler.jsonc` → `env.production`: `kadirbasar.com` özel alan adı (route,
  `custom_domain: true`), `workers_dev: false`, `preview_urls: false`, `SITE_URL` `https://kadirbasar.com`.
  `test/unit/config.test.ts` bu ayarların birbiriyle tutarlı kalmasını denetler. Kökteki AAAA kaydını Cloudflare
  Worker için kendisi tutar. `www` bir yönlendirme kuralıyla (Rules → Redirect Rules) köke 301 ile gider. "Yönetim
  paneli" Access uygulaması yalnız `kadirbasar.com/yonetim` ve `/yonetim/*` yollarını korur. **İstatistik betiğini
  site kendisi ekler** (Cloudflare Web Analytics, çerezsiz; anahtar `wrangler.jsonc` → `WEB_ANALYTICS_TOKEN`).
  **Cloudflare'in otomatik eklemesi kapalı kalmalı:** Cloudflare ücretsiz alan adlarında Web Analytics'i kendiliğinden
  açıp her sayfaya `cloudflareinsights` betiği ekler; açılırsa her ziyaret iki kez sayılır. Kapatma yolu ve
  ayrıntılar YAYINA-ALMA bölüm 9'da. Kurulum token'ı Web Analytics kaydını okuyabilir, değiştiremez. **Sayı
  toplanmıyor** (22 Aralık'ta görüldü): kaydın türünü depo sahibi panelden değiştirir (kurulum kaydında "Sonraya
  kalanlar").
- **Yayın Workers Builds ile.** `kadirbasar-production` Worker'ı GitHub'daki `main` dalına bağlıdır (9 Aralık): Build
  command test kapısıdır (derleme, Biome, üç tip denetimi ve Vitest; biri durursa yayın yapılmaz; YAYINA-ALMA bölüm 8),
  deploy komutu `npx wrangler deploy --env production`, Node 24 (`.nvmrc`, `NODE_VERSION`). Derleme bu
  oturumdan Workers Builds API'siyle başlatılıp izlenebilir (tetikleyici kurulum kaydında). Cloudflare API'si zaman
  zaman `971` (HTTP 429) ile "bekleyin" der, özellikle panel açıkken: `Retry-After` kadar beklenip yeniden denenir. Bu
  bulut oturumundan `wrangler deploy` çalışmaz: Cloudflare token'ı ağ gizli değeri (network secret) olarak durduğu için
  vekil, statik dosya yüklemesinin geçici anahtarının (`Authorization` başlığı) üzerine token'ı yazar ve yükleme 401
  alır. Depo sahibinin kararı: token ortam değişkenine taşınmaz, ortam ayarları değiştirilmez. Bu oturumdan D1 göçleri
  ve diğer API işleri yapılabilir; Wrangler'a sahte bir `CLOUDFLARE_API_TOKEN` değeri verilir, vekil gerçek token'ı
  kendisi ekler.
- **KVKK metni** bir hukukçuya okutulmalı (yayından önce yapılamadı, bekleyen iş). Canlı veritabanında kayıtlıdır:
  başvuru adresi `info@` yerine hocanın Workspace adresi (panelden kaydedilmiş gibi; İşlem kaydında "kurulum"). Bu
  yüzden `src/content/kvkk.ts` içindeki varsayılan metinde yapılan değişiklikler canlıya kendiliğinden geçmez; canlıda
  panelden yapılır (**Sayfa metinleri → KVKK aydınlatma metni**). Canlı sohbetin paragrafları (2. aşama) 9 Aralık'ta,
  canlı sorunun (3. aşama) ve Kendini Dene'nin (4. aşama) paragrafları 10 Aralık'ta, yorumlarınki 13 Aralık'ta,
  Cloudflare'in istek günlüklerinin cümleleri 17 Aralık'ta, rehberlik analizininkiler 22 Aralık'ta canlı metne aynı yolla
  eklendi (kurulum kaydında "Yayından sonraki değişiklikler"). Canlı sohbete katılım, yayında sorulan soruların
  cevapları ve Kendini Dene cevapları için hukuki dayanak olarak meşru menfaat yazıldı; katılım formunda, soru kartında
  ve Kendini Dene'de onay kutusu yok. Hukukçu açık rıza gerektiğini söylerse ilgili forma onay kutusu eklenir.
- **Canlı sohbet ve ücretsiz plan.** Ücretsiz planın günlük Durable Object sınırları yaklaşık 14.000 sohbet
  mesajına yeter. Yayınları düzenli olarak 1000'den çok kişi izlerse Workers Paid önerilir (YAYINA-ALMA, "Canlı
  sohbet ve ücretsiz plan"). Karar depo sahibinindir.
- **Canlı yayında yerleştirme denenmeli.** Kadir Hoca'nın kanalında canlı yayınların başka sitelerde oynatılmasına
  (yerleştirme) izin verildiği, liste dışı bir deneme yayınıyla doğrulanmalı (YAYINA-ALMA, yayın sonrası kontrol
  listesi). Depo sahibi 10 Aralık'ta canlıda bir deneme yayını açtı ("Canlı Yayın", 16.20): sohbet, engelleme, canlı
  soru ve açık uçlu cevap denendi (İşlem kaydı). Soru setleri teslim edilirken sohbet bağlantısı ve açık soru yeni kodla
  canlıda doğrulandı. Depo sahibi aynı yayına herkese açık bir YouTube canlı yayınının bağlantısını verdi; sitenin
  oynatıcısı 4–5 saat sorunsuz oynadı (depo sahibinin bildirimi; YouTube adresleri Claude'un ortamından kapalı). Hocanın
  kendi kanalındaki izin henüz görülmedi. `YOUTUBE_API_KEY` girilmediği için site yayının başladığını ve bittiğini
  YouTube'dan öğrenemez: yayın panelde **Yayını bitir** ile ya da başlangıcından 12 saat sonra kendiliğinden biter.
  Örnek verideki yayın (`seed/canli-yayin.json`) yalnız yerel demo için bir yer tutucudur.
- **Önizleme geçicidir.** Site canlıya alındı; önizlemenin site deposundan kaldırılması önerildi, depo sahibinin onayı
  bekleniyor. Onay olmadan silinmez. Bulut oturumundan güncellenemiyor (video kapaklarının sunucusu `i.ytimg.com` ve
  alifatihkoybasi.com deposu erişilemez); imza logosundan (`5ebfb20`) beri eski hâliyle duruyor.
