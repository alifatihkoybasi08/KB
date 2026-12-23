# Devir notu

Bu dosya, işi yarıda devralacak oturum içindir (13 Aralık 2026). Önce [CLAUDE.md](../CLAUDE.md) okunur: çalışma
kuralları, denetimler, teslim (`main`), göç sırası ve canlıya alma oradadır. Her faz ayrı bir teslimdir; bir faz
bitince aşağıdaki "Durum" satırı ve [KURULUM-KAYDI.md](KURULUM-KAYDI.md) güncellenir.

## Bağlam

- Depo sahibi 13 Aralık'ta ikinci bir güvenlik incelemesinin ara raporunu iletti (`05f5d29` üzerinde). Raporun beş
  bulgusu `0d7280d` ile zaten düzeltilmişti: açık yönlendirme, TOTP deneme sınırı, soru fotoğrafının kenar önbelleği,
  silinen gönderimin günlük sınırdan düşmesi, Content-Length'siz gövde.
- Depo sahibi kalanların değerlendirilip fazlara ayrılmasını ve her fazın ayrı teslim edilmesini istedi. Deneme
  sınavında sonucun zamanı için Claude'un önerisini onayladı ("Önerin mantıklı. Ekle.").
- Depo herkese açık: güvenlik incelemelerinin ayrıntısı (bir zayıflığın nasıl kullanılacağı) depoya yazılmaz. Burada
  yalnız yapılacak iş anlatılır.

## Faz 1: Küçük sağlamlaştırmalar (göç yok)

Durum: tamamlandı, 13 Aralık'ta canlıya alındı (`acd43d2`, kurulum kaydında "Faz 1").

1. Tema önizlemesindeki "Önizlemeyi kapat" bağlantısı istek yolundan doğrudan değil `canonicalPath` ile kurulur
   (`src/views/public/layout.tsx`); bağlantı her zaman sitenin kendi adresine gider.
2. Sohbet takma adlarında harfler yalnız Latin alfabesinden olur (Türkçe ve vurgulu harfler dahil): ad sadeleştirilince
   (`foldForSearch`) düz `a-z` kalmalı; başka alfabelerin benzer harfleriyle ayrılmış ad (hocanın adı, sitenin adı)
   taklit edilemez (`src/shared/chat.ts`). Girdi zaten NFKC'den geçer. Soru ve yorum takma adları hocanın onayından
   geçtiği için bu kurala bağlanmadı.
3. Sohbetin onay kuyruğunda bir cihazın aynı anda bekleyen en çok 3 mesajı olur (`src/chat/room.ts`, `LIMITS.chat`).
4. Hocaya giden "yeni soru" e-postası kuyrukta soruya bağlanır: soran kişi sorusunu silince henüz gönderilmemiş
   e-posta da silinir (`src/lib/email.ts`, `src/services/questions.ts`; yorumdaki `comment_id` gibi).

## Faz 2: Deneme sınavında sonucun zamanı (göç `0012`, onaylandı)

Durum: tamamlandı, 13 Aralık'ta canlıya alındı (kurulum kaydında "Faz 2"). Kurallar [MIMARI.md](MIMARI.md) "Kendini
Dene" bölümünde ("Sonucun zamanı"), hocanın anlatımı kılavuzda ("Sonucu belirlediğiniz zamanda açmak").

Depo sahibinin sorunu: bir denemede biri sonuca gelip doğru cevapları öğrenmiş, başkası onlarla tam puan almış;
"Doğru cevabı göster" açıkken boş bırakılan soruların cevabı da görünüyor. Depo sahibine söylenen ve onaylanan tasarım:

- **Ayar** (yalnız deneme sınavı türündeki kategoriler; **Kendini Dene → Kategoriler**): "Sonuç ve cevaplar ne zaman
  görünsün": "Sınav bitince" (bugünkü davranış, varsayılan) ya da "Belirlediğim zamanda" ve bir tarih-saat (Türkiye
  saati). Hoca zamanı öne alabilir ya da "Sınav bitince"ye dönebilir.
- **Zamandan önce:** gönderim kabul edilir ve istatistiğe sayılır. Yanıtta ve sayfada yalnız "Cevapların kaydedildi.
  Sonuçlar <tarih saat>'te açılacak." yazar; puan, net, doğru/yanlış işaretleri, doğru cevaplar, açıklamalar ve
  yüzdeler görünmez. Doğru cevap sunucudan hiç çıkmaz (bugünkü kural: sayfada doğru cevap yoktur).
- **Sonucu görmek:** aynı tarayıcıda sınav sayfası yeniden açılınca (cevaplar zaten `localStorage`'da) zaman geçtiyse
  cevaplar yeniden gönderilir ve sonuç gelir; bu ikinci gönderim istatistiğe sayılmaz. Başka cihaz için kişisel "sonuç
  bağlantısı" verilir: sınav sayfasının adresi ve `#` sonrasında cevaplar (sunucuya, günlüklere ve önbelleğe girmez).
- **Zamandan sonra** yapılan denemeler sonucu hemen görür ama istatistiğe sayılmaz (cevaplar artık biliniyor olabilir).
- Sunucuda yeni kişisel veri tutulmaz; KVKK metni değişmez.
- **Göç `0012`:** `quiz_categories.results_at` (tek sütun; boşsa bugünkü davranış). Panelde tek alan: **Sonuçların
  açılacağı zaman** (boş = sınav bitince). Eski kod bu sütunu görmez. Göç canlıya koddan önce uygulanır. Ders notları
  işinin göçü bir sonraki boş numaraya (`0013`) kayar.
- **Testler:** saf işlevler (zaman denetimi), istekler (zamandan önce yanıtta puan ve doğru cevap yok, sonra var,
  sonraki gönderim sayılmıyor), tarayıcı (masaüstü ve telefon: "kaydedildi" ekranı, aynı tarayıcıda sonradan sonuç,
  sonuç bağlantısı). Görünüş değiştiği için numaralı ekran görüntüleri (`deviceScaleFactor: 2`).
- **Belgeler:** kılavuzun Kendini Dene bölümü, MIMARI "Kendini Dene", kurulum kaydı; yazılar panelden düzenlenir
  (**Sayfa metinleri → Kendini Dene**).

## Faz 3: Kaynak tüketimi sınırları

Durum: tamamlandı, 13 Aralık'ta canlıya alındı (göç `0013` koddan önce, 22.40; kurulum kaydında "Faz 3"). Ders
notları işinin göçü bu yüzden `0014`'e kayar.

1. **Oylar** (`src/services/votes.ts`). Bugün yalnız yeni oy sınırlı; değiştirmek ve geri almak sınırsız ve her biri
   birkaç satır yazar.
   - Göç `0013`: `vote_counts (scope, hash, day, actions)` (`scope` `device`, `ip` ya da `site`; site satırının özeti
     boş metin; `day` UTC günü). Kendini Dene'deki `quiz_ip_counts` ve `quiz_day_counts` ile aynı düzen: denetim
     birkaç satır okur, satırlar ertesi gün bakım göreviyle silinir.
   - `castVote`: ilk sorgu soru, cihazın şimdiki oyu ve üç sayacı okur. Oy değişmiyorsa hiçbir şey yazılmaz ve
     sayılmaz. Sayaçlardan biri sınırdaysa 429 (yazma yok). Yeni oyda bugünkü ağ sınırları (`question_votes`'tan
     sayılan) olduğu gibi kalır. Oy değişince üç sayaç oyla aynı `batch` içinde bir artar.
   - Sınırlar `LIMITS.votes`: cihaz başına günde 100, ağ başına günde 600, bütün sitede günde 3000 oy işlemi (bir oy
     işlemi yaklaşık 10–15 satır yazar; 3000 işlem ücretsiz planın günlük 100.000 satırlık yazma hakkının yarısından
     azdır).
   - Oy değişince yalnız sorunun sayfası önbellekten silinir (betiksiz tarayıcı oydan sonra oraya döner); Soru-Cevap ve
     ana sayfa artık silinmez. Gerekçe: önbellek veri merkezi başınadır, silmek zaten yalnız o merkezi tazeler; listedeki
     sayılar en geç `PUBLIC_CACHE_SECONDS` (canlıda 2 dakika) sonra tazelenir; oy veren kendi oyunu ve güncel sayıları
     tarayıcısındaki kayıttan görür (`src/client/site.ts`, oylar bölümü). Silmelerin sayısını oy sayaçları sınırlar.
2. **Ziyaretçi fotoğrafları** (soru ve yorum). Hocanın video ve ses yüklemesi ziyaretçi fotoğrafları yüzünden
   reddedilmemeli.
   - Göç `0013`: `visitor_photo_bytes (period, bytes)`; `period` `all` (bütün ziyaretçi fotoğrafları) ya da UTC günü
     (o gün yüklenenler). `question_images` (`kind = 'question'`) ve `comment_images` üzerindeki tetikleyiciler
     (trigger) eklemede iki satırı artırır, silmede `all` satırını azaltır; bütün silme yolları (ziyaretçi, panel,
     bakım, sorunun silinmesiyle zincirleme silme) kendiliğinden sayılır. Göç `all` satırını var olan fotoğraflardan
     başlatır.
   - Ayarlar → Soru alma: **Ziyaretçi fotoğraflarına ayrılan alan (MB)** (varsayılan 2000) ve **Bütün ziyaretçilerin
     günde yükleyebileceği fotoğraf (MB)** (varsayılan 200); ikisi de soru ve yorum fotoğraflarını birlikte sayar
     (`settings.questions.photoShareMb`, `photoDailyMb`). Aşılırsa gönderim fotoğraf alanında hatayla döner; ziyaretçi
     fotoğrafı çıkarıp gönderebilir.
   - Paneldeki depolama göstergesi (**Öğrenciler → Cevap dosyaları**) ziyaretçi fotoğraflarını (sınırın saydığı
     toplam) ayrılan alanla birlikte gösterir ve alan dolarken uyarır; dökümün geri kalanı kovanın listesinden
     (`storageUsage`, `src/lib/videos.ts`; `sorular/` ve `yorumlar/` önekleri).
3. Testler: birim (sınır yardımcıları), entegrasyon (oy sayaçları ve 429, önbellek silinmemesi, fotoğraf payı ve
   günlük sınır, tetikleyicilerin silmede azaltması, panel ayarları), tarayıcı (depo kutusunda her değer tek satır;
   telefonda başlık ve değer alt alta). Belgeler: MIMARI (oylar, soru-cevap), kılavuz (Soru alma, Cevap dosyaları),
   CLAUDE.md (Ders notları göçü `0014`), kurulum kaydı. Kişisel veri eklenmez (özetler en çok iki gün durur, KVKK
   metnindeki 30 günün içinde).
   Tarayıcı testlerinin ortak yardımcısı `openNewQuestion` artık dosya alanının betiğinin yüklenmesini bekler: ses
   testi telefon projesinde ara sıra, betik yüklenmeden dosya seçtiği için kalıyordu.

## Faz 4: İşletim (kod değil; çoğu depo sahibinin kararı)

Durum: belgeler ve test tamamlandı, 13 Aralık'ta `main`'e gönderildi. 14 Aralık'ta depo sahibi dört kararı onayladı;
17 Aralık'ta üçü uygulandı, DMARC izlemeyi depo sahibi panelden açar (aşağıda "Onaylanan kararlar"). Kalan kararlar
gelmedikçe uygulanmaz.

1. **Olay müdahalesi:** [OLAY-MUDAHALE.md](OLAY-MUDAHALE.md). Yönetici Google hesabı, GitHub hesabı, `HASH_SECRET`,
   Cloudflare hesabı ele geçirilirse ve site kötüye kullanılırsa ne yapılır; KVKK'daki 72 saatlik ihlal bildirimi.
   Kaynakla denetlenen bir düzeltme: `HASH_SECRET` değişse de öğrencilerin takip bağlantıları açılır (veritabanında
   bağlantı anahtarının SHA-256 özeti durur); YAYINA-ALMA ve kurulum kaydındaki aksi yöndeki cümle düzeltildi.
2. **Workers Logs:** canlıda açık (kurulum kaydında "Yayın: Workers Builds"). İstek günlüğü ziyaretçinin IP adresini,
   tarayıcı bilgisini ve yaklaşık konumunu açık yazar; çerez, Access belirteci ve yöneticinin e-postası gizlenir.
   Kayıtlar 9 Aralık'tan beri duruyordu. Karar aşağıda (6. madde).
3. **Workers Builds'te npm:** 13 Aralık'ta günlükteki "npm@10.9.2" yüzünden `allowScripts`'in uygulanmadığı sanıldı.
   17 Aralık'ta test kapısındaki `npm -v` 11.21.3 yazdı: kurulumu Node 24'le gelen npm 11 yapıyor, liste tanınıyor.
   Betikli yeni paket ya da sürüm gelirse `test/unit/supply-chain.test.ts` yine durur.

Depo sahibinin kararları (Claude'un önerisiyle):

1. **`HASH_SECRET`'in çevrimdışı kopyası** (bugün yok). Kopyasız kalmanın bedeli bilinir ve sınırlıdır
   (OLAY-MUDAHALE bölüm 3); kopya tutulursa parola yöneticisinde tek bir yerde durmalı. Öneri: bugünkü gibi kopyasız.
2. **Workers Builds'e test kapısı.** Derleme komutuna denetimler yazılırsa testten geçmeyen kod canlıya çıkmaz. Araçlar
   doğrudan çağrılır (zincir npm'in sürümüne bağlı kalmaz): `node scripts/build.mjs && ./node_modules/.bin/biome
   check . && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/tsc --noEmit -p src/client &&
   ./node_modules/.bin/vitest run`. Her yayın 2–3 dakika uzar; ilk kez denenirken izlenmeli. Öneri: eklenmesi.
3. **GitHub:** `main` için silme ve zorla gönderme kapalı kuralı (Settings → Rules → Rulesets; teslim yine doğrudan
   `main`'e olur) ve hesapta iki adımlı doğrulama (tercihen geçiş anahtarı). Öneri: ikisi de.
4. **Deponun gizliye alınması** (kapanış listesinde). Cloudflare'in GitHub uygulamasının erişimi sürmeli.
5. **DMARC:** bugün `p=none` ve rapor adresi yok. Önce bir rapor adresiyle (`rua`) 2–4 hafta izlenir, sonra
   `quarantine`. Rapor adresi depo sahibinin seçeceği bir posta kutusudur.
6. **Workers Logs ve KVKK:** (a) günlükler açık kalır ve KVKK metnine "siteye yapılan isteklerin teknik kayıtları (IP
   adresi, tarayıcı bilgisi, istenen sayfa) güvenlik ve hata takibi için Cloudflare'de birkaç gün tutulur" gibi bir
   cümle eklenir (canlıda panelden: **Sayfa metinleri → KVKK aydınlatma metni**; hukukçuya da okutulur) ya da (b) istek
   günlükleri kapatılır (`wrangler.jsonc` → `observability.logs.invocation_logs: false`), yalnız sitenin kendi hata
   kayıtları kalır. Öneri: (a), olay müdahalesinde istek günlüğü gerekir.
7. **Cloudflare'de hız sınırı kuralı** (ücretsiz planda bir kural): oy, takip durumu ve soru formu yolları için.
   Sitenin kendi sınırları zaten var; kural kenarda, Worker'a gelmeden keser.
8. **DNSSEC** DS kaydının Squarespace'e girilmesi (kurulum kaydında "DNSSEC") ve **CAA kaydı** (Cloudflare kendi
   sertifika yetkililerini ekler).
9. **Kapanış:** kurulum token'ının silinmesi (7 Ocak 2027'ye kadar geçerli), Cloudflare girişinin ve iki adımlı
   doğrulamanın hocaya devri, kurtarma kodlarının kasada durması (kurulum kaydında "Kapanışta yapılacaklar").
10. **KVKK metninin hukukçuya okutulması.**

### Onaylanan kararlar (14 Aralık; üçü 17 Aralık'ta uygulandı)

Depo sahibinin cevapları: test kapısı "Evet, ekle"; günlükler "Açık kalsın, KVKK'ya ekle"; Cloudflare'de CAA kaydı ve
DMARC izleme. Şartı: "Maliyet çıkmasın yeterli. Ve başka yerleri bozmasın." Hız sınırı kuralı (7. madde) seçilmedi,
eklenmez. 14 Aralık'ta Claude'un sınırı dolduğu için uygulanamadı; 17 Aralık'ta CAA, test kapısı ve KVKK cümlesi
uygulandı, kurulum kaydında "Site ayarları". DMARC izleme depo sahibini bekliyor (aşağıda 2. madde).

1. **CAA kaydı** (8. madde; kod yok, ücretsiz). Yalnız sertifika verilmesini etkiler; posta ve MX kayıtlarına dokunmaz.
   14 Aralık'ta `kadirbasar.com`'da CAA kaydı yok (dns.google). Cloudflare belgesi: Universal SSL açık bir alana
   herhangi bir CAA kaydı eklenince Cloudflare kendi sertifika yetkililerinin kayıtlarını kendiliğinden ekler (panelde
   görünmez, `dig` ile görünür). DNS API ile eklenecekler: `0 issue "letsencrypt.org"`, `0 issue "ssl.com"`,
   `0 issue "sectigo.com"`, `0 issue "pki.goog; cansignhttpexchanges=yes"` ve aynılarının `issuewild` kayıtları.
   Sonra Cloudflare'in eklediği kayıtlar dns.google ile görülür; SSL/TLS → Edge Certificates'ta sertifika "Active"
   kalmalı. Geri alma: eklenen kayıtlar silinir.
   **Yapıldı (17 Aralık 09.52):** sekiz kayıt API ile eklendi; Cloudflare kendi yetkililerinin (DigiCert, Comodo)
   kayıtlarını ekledi, dns.google'da 12 CAA kaydı. Sertifika (Google Trust Services) değişmedi; MX ve posta kayıtları
   aynı. Eklenen kayıtların kimlikleri Claude'un çalışma klasöründe; geri almak için silinir.
2. **DMARC izleme** (5. maddenin ilk adımı; ücretsiz). Bugün `_dmarc.kadirbasar.com`: `v=DMARC1; p=none`, rapor adresi
   yok. Cloudflare'in DMARC Management'ı bütün planlarda ücretsiz (beta, yalnız ana alan adı); belgede yalnız panelden
   açılıyor: Cloudflare → kadirbasar.com → Email → DMARC Management → Enable DMARC Management. Cloudflare var olan
   kayda kendi rapor adresini (`rua`) ekler, MX kayıtlarına dokunmaz. Aynı menüdeki **Email Routing açılmaz** (posta
   Google Workspace'te). Depo sahibi açar; sonra kaydın `p=none` kaldığı ve `rua` eklendiği dns.google ile denetlenir.
   2–4 hafta raporlar izlenince `quarantine` kararı verilir.
   **Bekliyor:** API'de DMARC Management'ın yolu yok (17 Aralık'ta denendi); depo sahibi panelden açar, sonra Claude
   kaydı denetler.
3. **Workers Builds'e test kapısı** (2. madde). Maliyet: ücretsiz planda ayda 3.000 derleme dakikası, derleme başına 20
   dakika sınırı; aşım ücreti yalnız ücretli planlarda (Workers Paid'e geçilmez). Bugünkü derlemeler 1–2 dakika sürüyor.
   Adımlar: (a) Temiz bir kopyada Workers Builds taklit edilir: Node 24.24.0 (nodejs.org), npm 10.9.2 ile
   `npm clean-install`, `CI=true`. 2. maddedeki zincir `./node_modules/.bin/tsc --noEmit -p test/e2e` eklenerek
   çalıştırılır, süresi ölçülür. Vitest'in bağları `vitest.config.ts`'te, `.dev.vars` gerekmez. Playwright kapıya
   girmez; teslimden önce yerelde çalışmaya devam eder. (b) Tetikleyicinin ayarı API ile okunur (tetikleyici kurulum
   kaydında), `build_command` zincire çevrilir. (c) Bir derleme başlatılıp günlüğü izlenir; ortamdan gelen bir sorun
   çıkarsa `build_command` eski hâline (boş) döner. (d) Kurulum kaydı, YAYINA-ALMA bölüm 8 ve CLAUDE.md'deki "Build
   command boş" cümlesi güncellenir.
   **Yapıldı (17 Aralık 09.59):** npm 10.9.2 ile taklit kurulum `devEngines` yüzünden durdu; Workers Builds kurulumu
   aslında Node 24'le gelen npm 11.21.3 ile yapıyor (zincirdeki `npm -v`). Taklit bu sürümle geçti (zincir 59 saniye).
   Cloudflare'de bir yeşil (yayın yapıldı) ve bir kırmızı (yayın yapılmadı) deneme; kurulum kaydında "Test kapısı".
4. **Workers Logs KVKK'ya** (6. madde, a). Cloudflare belgesine göre günlükler en çok 7 gün tutulur. Cümle
   `src/content/kvkk.ts`'teki varsayılan metne (Cloudflare paragrafı ya da saklama süreleri) yazılır: siteye yapılan
   isteklerin teknik kayıtları (IP adresi, tarayıcı bilgisi, yaklaşık konum, istenen sayfa) güvenlik ve hata takibi
   için Cloudflare'de en çok 7 gün tutulur; dayanak meşru menfaat. Canlı metin veritabanında durduğu için cümle canlıya
   panelden kaydedilmiş gibi eklenir (kurulum kaydında "Yayından sonraki değişiklikler"deki yol). Kod değiştiği için
   bütün denetimler (Playwright dahil) çalışır. Hukukçuya okutulacak metne de girer.
   **Yapıldı (17 Aralık):** cümleler 2. (veri), 3. (amaç ve hukuki sebep), 4. (toplama yolu), 5. (aktarım) ve 6.
   (süre) bölümlere yazıldı; "özetler açık hâliyle saklanmaz" cümlesi "sitenin veritabanında" diye daraltıldı (IP
   adresi günlüklerde açık durur). Süre ölçüldü: 7 günden eski kayıt yok. Canlı metne ekleniş kurulum kaydında.

## Test kampanyası (13 Aralık, ikinci hesap): değerlendirme ve Faz 5–8

Kaynak: depo sahibinin ilettiği `BULGULAR.md`, `TEST-VAKALARI.md` ve `TEST-VAKALARI.csv` (748 vaka: 708 geçti, 36
kaldı, 4 koşulmadı; 111'i canlıda). Dosyalar depoya konmadı (canlı veriden parçalar var, depo herkese açık); gerekince
depo sahibinden istenir. Vakalar `b6436fe` üzerinde koşuldu; sonraki Faz 1–3 bu bulguları kapatmıyor (yalnız 12.
bulgunun bir kısmını Faz 2 kapatır). Kalan 36 vakanın hepsi aşağıdaki bulgulara düşüyor (numaralar BULGULAR.md'deki).
Claude 14 Aralık'ta kaynakta denetledi; hiçbiri uygulanmadı. Her faz ayrı teslim edilir; "karar" yazan maddeler depo
sahibine sorulmadan uygulanmaz.

Kesinlik:

- **Kesin** (kaynakta doğrulandı; çoğu canlıda da görüldü): 1, 2, 3, 4, 6, 10, 11, 16, 17, 19.
- **Büyük olasılıkla** (inceleyen yerelde ya da canlıda gördü; Claude kaynakta bakmadı): 5, 7, 8, 13, 14, 15, 18, 21.
- **Ölçüm ve tahmin** (yerel ölçüm; Cloudflare'de farklı olabilir): 22–26.
- **Bilinen ya da bilgi:** 9, 12, 20. 12: deneme sınavının süresi yalnız tarayıcıda denetlenir, çünkü sunucu sınavın
  başladığı anı tutmuyor (Faz 2'de "sunucuda yeni veri tutulmaz"). Boş gönderimde doğru cevapların görünmesi, kategoriye
  sonuç zamanı girilirse o zamana kadar önlenir (Faz 2).

### Faz 5: Kesin hatalar (küçük, göç yok)

1. **Uzun kelimeyle arama 500 veriyor (1).** D1'de LIKE deseni en çok 50 bayt; `likePattern` (`src/lib/db.ts`)
   uzunluğu sınırlamıyor. Sitede (`src/data/public.ts` ~396), panel listelerinde (`src/admin/resources.ts` ~1154) ve
   panelin yorum aramasında aynı. Kelime, kaçış karakterleriyle birlikte 50 baytı aşmayacak biçimde kısaltılır (Türkçe
   harf 2 bayt). Test: 60 `a` ve 25 `ş` ile arama 200 döner.
2. **Canlı yayında boş "Başlangıç" 500 veriyor (2).** `case "datetime"` (`src/admin/resources.ts` ~1439) zorunlu alanı
   denetlemiyor, veritabanı NOT NULL'a takılıyor. Zorunlu alanda "Bu alan zorunlu." ile 422; formda `required`.
3. **Ayarlar sayfasında yinelenen kimlikler (3).** `alan-${field.name}` (`src/views/admin/resource.tsx` ~286) birden çok
   formda aynı (`open`, `notifyTeacher`, `perIpPerDay`…); bir etikete tıklamak başka formun kutusunu değiştiriyor.
   Kimliğe formun adı eklenir (hata özetindeki bağlantılar da).
4. **Videonun başlangıç zamanı (16).** `parseClock` (`src/lib/format.ts`) yalnız rakamdan oluşan her değeri saniye
   sayıyor; çok büyük değer kaydediliyor, sonra form bir daha kaydedilemiyor. Üst sınır konur (ör. videonun süresi).
5. **Kart özetindeki metin (17).** `markdownToText` (`src/lib/markdown.ts` ~68) iç içe parantezli bağlantıyı,
   `5 * 3 * 2`'yi, `a_b_c`'yi ve boşluk doldurmadaki `___`'ü bozuyor. Kurallar daraltılır; testler bu örneklerle.
6. **Panelde olmayan adres sitenin 404 sayfasını açıyor (19).** `app.notFound` (`src/app.tsx` ~162) tek; `/yonetim`
   altında panel çerçeveli 404 gösterilir (silinmiş soru ve yorumun panel adresi dahil).
7. **Yanlış yazılar (4, 6).** Yazarak cevaplanan soruda cevap yokken "Henüz cevap yok." (`src/views/admin/quiz.tsx`
   ~48). Canlı yayın listesindeki "YouTube'dan kendiliğinden öğrenilir" cümlesi `YOUTUBE_API_KEY` yokken yanlış
   (`src/admin/resources.ts` ~610).

### Faz 6: Sınırların eşzamanlılığı

Göç gerekirse sıradaki boş numara alınır (bugün `0017`; `0016` takvimin).

1. **Aynı anda gönderilen formlar günlük sınırı aşıyor (10).** Sayım (`src/lib/submission-log.ts`) ayrı bir sorgu,
   gönderim sonra `batch` ile yazılıyor; arada başka istek girebiliyor (soru, yorum, iletişim). Denetim gönderimle aynı
   `batch`'e SQL koşulu olarak taşınır, aşımda `batch`'in tamamı geri alınır. (Faz 3'teki oy sayaçları da okumadan
   sonra yazıyordu; Faz 6'da onlar da aynı yolla düzeltildi.) Canlıda her gönderim ayrı bir Turnstile çözümü istediği
   için risk sınırlı.
2. **Cihaz çerezi gelmezse cihaz sınırı sayılmıyor (11).** Cihaz özeti yoksa sayı 0 dönüyor, yalnız bağlantı (IP)
   sınırı kalıyor. Karar: çerezsiz gönderimde cihaz sınırı bağlantı özetine uygulanır ya da gönderim reddedilir.
   **Yapıldı (22 Aralık, depo sahibinin onayıyla):** çerezi gelmeyen gönderimler aynı bağlantıda tek cihaz sayılır;
   aynı ağdaki çerezli ziyaretçiler etkilenmez (MIMARI, "Soru-cevap").
3. **Depo doluluğu (15).** Yükleme başında boş alan okunup kayıt sonra yazılıyor (`src/services/videos.ts` ~195); aynı
   anda başlayan iki yükleme sınırı birlikte aşabilir. Yükleyen yalnız hoca, olasılık düşük; R2 aşımı ücretli olduğu
   için aynı yolla düzeltilir.
4. **Sohbette ağ başına 100 bağlantı (21).** 101. bağlantı 429 alıyor; tarayıcı sebebini söylemeden durmadan yeniden
   deniyor, her deneme Worker ve Durable Object isteği harcıyor. Okul, yurt ve operatörün ortak IP'si arkasındaki
   öğrenciler takılabilir. 429'da yeniden deneme seyrekleşir ve "bu ağdan çok kişi bağlı" denir; sınırın panelden
   ayarlanması karar. **Yapıldı (22 Aralık, depo sahibinin onayıyla):** **Ayarlar → Canlı sohbet**, başlangıçta 100,
   20 ile 500 arasında. Ağ başına 500 bağlantı yük testiyle ölçüldü (YAYINA-ALMA, "Kalabalık ağ").

### Faz 7: Ücretsiz planın kapasitesi (izleme ve karar)

1. **Worker istekleri (22).** Önbellekten gelen sayfa da 1 Worker isteği. `/medya/*` kapakları, `/favicon.ico` ve
   `/apple-touch-icon.png` (`src/routes/site.ts` ~148; simge panelden değiştiği için) Worker'dan geçiyor. Ücretsiz plan
   günde 100 bin istek; aşılınca site 03.00'e kadar 1027 hatası verir. Kovayı herkese açmak (R2'ye özel alan adı) depo
   sahibinin kuralına aykırı. Öneri: Workers → Metrics'te günlük istek sayısı izlenir, büyük bir duyurudan önce karar
   verilir. "Günde 15–20 bin yeni ziyaretçi" tahmini ölçülmedi.
2. **Arama (23).** Her farklı kelime önbelleği atlayıp yayındaki soruları tarıyor; bugün sorun değil. Faz 5'in 1.
   maddesi kelimeyi kısaltır; soru sayısı yüzleri aşınca yeniden bakılır.
3. **İşlemci (25).** Önbelleksiz sayfalar yerelde 9–11 ms (ortamın payı dahil; Worker'ın payı tahminen 4–8 ms),
   ücretsiz planın 10 ms sınırına yakın. Workers → Metrics'te işlemci p99 izlenir.
4. **Sayfa ağırlığı (26).** Kapaklar 720×990 JPEG (60–93 KB), `srcset` ve WebP yok; maskot 68 KB. Ayrı iş, karar.
5. **Canlı sohbet (24).** Yerel yük testi: 1000 izleyicide kayıpsız, 2500'de gecikme 5–12 sn. YAYINA-ALMA'daki "düzenli
   olarak 1000'den çok izleyicide Workers Paid" önerisiyle uyumlu; yeni iş yok.

**Ölçüm (17 Aralık; Cloudflare'in istatistikleri ve günlükleri yalnız okundu, kişisel veri yazılmadı):**

- **İstekler:** 10–16 Aralık'ta günde 2.000–5.100 Worker isteği; bunun yaklaşık 1.540'ı zamanlanmış görevler. Sınır
  günde 100 bin. 7 günde hata yok: 22.840 başarılı, 66 bağlantıyı ziyaretçi kopardı, kaynak sınırı aşımı hiç yok.
- **İşlemci:** bütün çağrılarda ortanca yaklaşık 2 ms, p99 50–60 ms. Son 24 saatin sayfa isteklerinde (500 istek)
  ortanca 2 ms, p90 26, p99 64, en çok 119 ms. Bir dakikadan uzun aradan sonra gelen isteklerin ortancası 28 ms (soğuk
  başlangıç: Worker yeniden yükleniyor), ardışık isteklerde 2 ms. p99 ücretsiz planın 10 ms sınırının üstünde ama hiçbir
  istek bu yüzden durmadı. Zamanlanmış görevler: dakikalık ortanca 0,97 ms, 15 dakikalık 4,3 ms, günlük 18,5 ms.
- **D1 ve Durable Objects:** günde 14–95 bin satır okuma (sınır 5 milyon), en çok 462 satır yazma (sınır 100 bin);
  sohbet odalarına günde en çok 83 istek.
- **Sonuç:** 1., 2. ve 5. madde için iş yok. 3. madde: bugün iş yok; isteğe bağlı kod işi soğuk başlangıcı kısaltmak
  (önce sürenin nereden geldiği ölçülür; derleme günlüğünde açılış süresi 59–105 ms, "Worker Startup Time"). 4. madde
  isteğe bağlı (kapaklar WebP ve `srcset`). İkisi de depo sahibinin kararında.

### Faz 8: Küçük arayüz ve erişilebilirlik (düşük)

1. Kitabın satın alma bağlantılarındaki hataların hepsi birden gösterilir (5).
2. Turnstile yüklenmezse "kutucuğu bekleyin" yerine doğrulamanın yüklenemediği söylenir (7).
3. Erişilebilirlik (8): panel soru ekranında `cevap_fotograf` alanının etiketi; 17 liste sayfasında ve kılavuzda h1'den
   h3'e atlama; tuzak alanın ekran okuyucudan gizlenmesi.
4. Canlı yayın panelinde bağlantı hatasının yazısı; canlı soru cevaplarının kendiliğinden yenilenmesi (13).
5. Bitmiş yayın panelden yeniden "Canlı" yapılamaz (14).
6. Takip sayfası adresteki `#` değişince yenilenir (18).
7. Bilgi (9, 20): sekme sayılarının aramaya uyması, İşlem kaydında `ara`, boş takip kutusunda "bağlantıyı yapıştırın",
   küçük videoların da yeniden kodlanması, iki "Videolu anlatım" başlığı, "1:30 dakikasından" ifadesi.

Koşulmayan 4 vaka: Playwright (inceleyenin ortamında tarayıcı inmedi) ve canlıda soru, yorum ve iletişim formlarının
gönderimi (Turnstile otomatik tarayıcıda geçmiyor). Bu üç formu depo sahibi canlıda bir kez elle denemeli. İnceleyen
canlıda TEST kayıtları açıp sildi (İşlem kaydında görünür); listeler test öncesi hâlinde.

## Rehberlik modülü (21 Aralık; göç `0015`)

Durum: canlıda (göç `0015` 22 Aralık 01.58'de, `9b23062`, derleme `a3f14b0f`). Taslak öneriler (`seed/rehberlik.json`;
`advice` ve `note` alanları yalnız yerel demo örneğidir) ve KVKK cümleleri 02.07'de canlıya yazıldı (kurulum kaydında
"Rehberlik modülü"). Hocanın konu listesine ve önerilere bakması bekleniyor.

Depo sahibinin isteği (21 Aralık): öğrencinin deneme sınavındaki yanlışlarını konu konu çözümleyip "şu ders notunu oku,
şu videoyu izle, şu konuya çalış" diyen modül; bütün süreç panelden yönetilir. Hocayla birlikte verilen cevaplar:

| No  | Karar                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Türkçe konularının hepsi araştırılıp hazır gelir (11 ana konu, 71 gizli kategori); hoca istemediklerini siler: kullanılmayanı silmek kolay olmalı |
| 2   | Yanlışı olan her kategori listelenir; en çok zorlanılan üçü önerileriyle öne çıkar                                                                |
| 3   | Boş bırakılan soru da eksik sayılır                                                                                                               |
| 4   | Kategori başına tek öneri listesi                                                                                                                 |
| 5   | İlk önerileri Claude sitedeki videolardan ve notlardan hazırlar (2026 serisi öncelikli); hoca panelden düzeltir                                   |
| 6   | Analiz her sınavın sonunda; ayrıca bütün denemelerin toplamı ayrı bir sayfada. Toplam öğrencinin kendi tarayıcısında birikir (üyelik yok)         |
| 7   | Panelde kategori başına doğru oranı (toplam tablo); yeni kişisel veri yok                                                                         |
| 8   | Yalnız deneme sınavları çözümlenir, alıştırmalar değil                                                                                            |
| 9   | Bölüm Kendini Dene'nin içindedir; menüye bağlantı eklenmez                                                                                        |
| 10  | Gizli kategori süzgeci panelde, hoca içindir                                                                                                      |
| 11  | Soru grubu için ortak metin eklenir; gruptaki sorular sınavda bir arada kalır                                                                     |
| 12  | Sorular bugünkü gibi tek tek girilir; giriş kolaylaştırılır                                                                                       |

"Zengin bir yapı tasarla. Panelden çoğu şey yönetilebilir olsun." İtiraz gelmeyen varsayılanlar: soru başına bir gizli
kategori; deneme sorusu kategorisi ve açıklaması girilmeden yayınlanamaz (taslak kaydedilir); öğrenci kategoriyi sınav
sırasında görmez; sonucun zamanı ilerideyse analiz de o zaman açılır; yapay zekâ kullanılmaz (kurala dayalı, ücretsiz);
soru metnine ve şıklara altı çizili yazı (`++metin++`) eklenir.

**Tasarım.** Tablolar ve gerekçeleri göç dosyasında (`migrations/0015_rehberlik.sql`). Ortak kurallar
`src/shared/guidance.ts`, analiz `src/services/guidance.ts`, öğrenci görünümü `src/views/public/guidance.tsx` (betiksiz
sonuç, JSON sonuç ve toplam sayfa aynı bileşeni kullanır), tarayıcı `src/client/guidance.ts`. Toplam sayfa
`/kendini-dene/rehberlik`: tarayıcı çözülen denemelerin listesini ve konu başına doğru, yanlış, boş sayılarını gönderir,
sunucu hiçbir şey saklamadan analizi çizer. Panelde **Rehberlik** bölümü: Genel bakış, Gizli kategoriler (toplu silme),
Ana konular, Kurallar ve yazılar. Öneriler kategorinin ve ana konunun kendi sayfasında, bir de içeriğin (ders notu,
video, kitap, Kendini Dene kategorisi) kendi sayfasından eklenir. Kurallar [MIMARI.md](MIMARI.md) "Rehberlik"
bölümünde, hocanın anlatımı kılavuzun 7. bölümünde.

**Konu listesinin kaynağı.** Liste arama sonuçlarındaki özetlerden (TYT, ALES, DGS ve KPSS Türkçe konu listeleri) ve
Türkçe öğretiminin yerleşik konu dağılımından derlendi; sayfaların kendisi bu ortamdan açılamadı. ÖSYM konu listesi
yayımlamaz. Son söz hocanındır.

## Takvim (21 Aralık gecesi istendi; göç `0016`)

Depo sahibinin isteği, kendi sözleriyle: "Hoca yeni bir fikirle geldi. Takvim yapısı. Menü olarak değil ama. Sitenin bir
yerinde duran, panelden yönetilen, denemenin, canlı yayının, notun paylaşılacağı günü aylık yıllık takvimde planladığı ve
ziyaretçilerin gördüğü bir yapı. […] Sen bu geliştirme bitince bunu da yap. Hoca panelden takvime log girsin, kullanıcı
görsün özetle." Uyuyacağı için soru sorulmadı: aşağıdaki kararları Claude verdi, raporda depo sahibine yazılır.
Durum: canlıda (göç `0016` 22 Aralık 11.31'de, `3a385f6`, derleme `ced6e6bc`; kurulum kaydında "Takvim"). Kurallar MIMARI
"Takvim" bölümünde, hocanın anlatımı kılavuzun 9. bölümünde.

**Claude'un seçtikleri** (depo sahibi ya da hoca başka bir şey isterse değişir):

1. **Yer:** menüde bağlantı yok. Ana sayfada kendi bölümü (Kendini Dene ve Ders notları şeridinin altında): solda ayın
   küçük takvimi, sağda sıradaki kayıtlar. Alt bilgide küçük bir "Takvim" bağlantısı. Bugün ve sonrası için kayıt yokken
   ikisi de görünmez.
2. **Sayfalar:** `/takvim` (bu ay), `/takvim/2027-01` (ay), `/takvim/2027` (yıl). Betik gerekmez; sunucu çizer,
   önbelleğe alınır.
3. **Kayıt:** gün, isteğe bağlı saat, tür, başlık, kısa açıklama, isteğe bağlı bağlantı; tek günlüktür. Taslak kayıt yalnız
   panelde görünür.
4. **Türler panelden:** Deneme, Canlı yayın, Ders notu, Video, Kitap, Sınav, Diğer hazır gelir; adı ve rengi değişir,
   kullanılmayan silinir. Renkler temadan gelir (yedi görünüm).
5. **Canlı yayınlar kendiliğinden yazılır:** panelde planlanan yayın takvimde de görünür ("Takvimde göster" kapatılabilir).
   Hoca aynı güne "Canlı yayın" kaydı girdiyse ikisi tek kayıt olur.
6. **İçeriğe bağlanma:** kayıt bir denemeye, nota, videoya ya da kitaba bağlanır; içerik yayına girince bağlantısı
   kendiliğinden çıkar. İçeriği o gün yayına hoca alır (kendiliğinden yayınlama yapılmadı); günü gelip içeriği açılmamış
   kayıtlar ve yayın kaydı girilmemiş bugünkü yayınlar panelde hatırlatılır.
7. **Panel:** **Takvim** bölümü: ay ve yıl görünümü (güne tıklayınca kayıt formu o günle açılır), aranabilir kayıt listesi,
   türler, yazılar.
8. **Canlıda tek örnek kayıt var:** takvim örnek kayıt olmadan yayınlandı (canlı içerik onaysız eklenmez). Depo sahibi 22
   Aralık'ta takvimi görmek için bir örnek kayıt istedi: "Örnek kayıt", 30 Aralık 20.00, "Yazım kuralları denemesi"ne
   bağlı. Aynı akşam onayıyla silindi. Öteki örnek kayıtlar yalnız
   yerel demodadır (`seed/takvim.json`).

**Yapılmayanlar (öneri olarak raporda):** telefon takvimine abonelik (.ics), içeriği gününde kendiliğinden yayınlama, her
hafta yineleme, birkaç gün süren kayıt, ÖSYM'nin sınav günlerinin hazır girilmesi.

## Ders notları kitap gibi (22 Aralık'ta istendi)

Durum: yapıldı, 22 Aralık'ta canlıya alındı (`65bff85`, göç yok; kurulum kaydında "Ders notları tek kitap"). Kurallar
[MIMARI.md](MIMARI.md) "Ders notları" bölümünde.

Depo sahibinin isteği, kendi sözleriyle: "Notları bölmüşsün, ben peş peşe devam etsin istiyorum. 500 sayfaysa 500 sayfa.
Her içeriğin zaten başlığı var, alt başlığı var. Bu yapı içindekilerde dursun. İçindekiler butonu ile geri gidilsin
içindekilere. Sayfa sonlarındaki içindekiler ve sonraki nota gerek yok. Bu bir kitap sonuçta. Mantık öyle olmalı."

**Yapılan:**

1. Bütün notlar tek bir kitaptır: bir konunun son sayfası çevrilince sıradaki konu gelir. Ana konu (kategori) yeni
   sayfadan başlar, altındaki konular birbirinin ardından sürer. Sayfa numarası kitap boyunca artar.
2. İçindekiler'de ana konular, altlarında konular ve sayfa numaraları durur; konuya basınca kitap o sayfada açılır.
   Kitabın her sayfasından İçindekiler düğmesiyle, okunan konunun yazılı olduğu yere dönülür. Konuların kısa açıklaması
   İçindekiler'i uzattığı için kapalı gelir; **Sayfa metinleri → Ders notları**ndan açılır.
3. Konu sonundaki "İçindekiler" ve sonraki not bağlantıları kalktı ("sonraki not" yazısının paneldeki alanı da).
4. Notların adresleri (`/ders-notlari/<not>`) korundu: rehberlik önerileri, takvim kayıtları, site haritası ve
   paylaşılmış bağlantılar kitabı o konuda açar. Panelde notlar ayrı kayıt olarak kalır: hoca kitabı konu konu düzenler.

**Ölçüm (22 Aralık, 64 notla yerelde):** 1280 piksellik ekranda 353, 390 piksellik telefonda 470 sayfa. Kitap 0,6
saniyede, işlemcisi dört kat yavaşlatılmış telefonda 2,3 saniyede açılır. 17 genişlikte (320–1920) bütün sayfalar tek
tek denetlendi: kenardan taşan yazı ve boş sayfa yok. Ekran boyu ve yazı tipi değişince okunan yer 80 denemenin
hiçbirinde kaymadı.

**Cevaplar (22 Aralık):** yazı ekrana uyar, sayfa sayısı cihaza göre değişir. Canlıdaki örnekler (dört not, üç kategori ve
takvimdeki "Örnek kayıt") aynı akşam silindi; onlara bağlı dört taslak rehberlik önerisi önce yeni notlara bağlandı.

## Yazım yanlışları slaytından deneme (22 Aralık'ta istendi)

Durum (23 Aralık): **ilk on bölüm 182 soruyla canlıda** (10.46; kurulum kaydında "Yazım yanlışları: ilk on bölüm").
Depo sahibi hazır olanların hemen açılmasını istedi ("Elimizde kilerden canlıya alabileceğimiz yok mu"). Eksik 18 soru
yayında yer tutuyor (sıra numaraları boş): görselleri 24 Aralık'ta 03.00'ten sonra üretilir, geçenler kendi yerlerine
eklenir. Sonra 11–16. bölümler gelir. Slayt dosyası (kapalı `kadirbasar-uploads` kovasında, `Slayt/` altında) son
eklemeyle birlikte silinir. Slayt 207 sayfa: 71'i fotoğraf, 136'sı iki yazımın alt alta durduğu metin. İşletme adı
görünenler ve tekrarlar çıkarılınca 57 fotoğraf kaldı; plaka, telefon, kişi ve işletme adları kapatıldı.

- **Sorular tamam:** yirmişer soruluk 10 bölüm; 64 soru gerçek fotoğraflardan (birden çok yanlışı olan birkaçından
  ikinci soru çıktı), 136 soru üretilen görselle. Bir bölümde 6–7 gerçek fotoğraf var, arada iki üretilen görsel
  gelir. Şıklar, açıklamalar ve alternatif metinler sitenin kendi kurallarından geçti; sözcükler TDK'nin sözlüğüyle
  karşılaştırıldı. Birkaç görselde yazım bilerek doğrudur.
- **Tarz seçildi (22 Aralık gecesi):** fotoğraf gibi olan. Depo sahibinin şartı: her görsel gerçekten incelensin, saçma
  yapay zekâ hataları olmasın, sahneler tamamlansın; acele yok. Görseller bu yüzden küçük tabloda değil tam boyutta tek
  tek incelenir; kusurlu olan geçmez.
- **Görseller:** 22 Aralık'ta 43 görsel geçmişti. 23 Aralık 03.06'da kalan 93'ü üretildi ve tek tek tam boyutta
  incelendi: 39'u olduğu gibi geçti, 36'sının yazısı ya da küçük bir kusuru düzeltildi, 18'i elendi. Hazır 118 görselin
  hepsine sonra bir kez daha bakıldı, altı küçük kusur daha giderildi (örnek: havaalanı levhasında uçak simgesi son
  harfe nokta gibi biniyordu). Ardından hepsi bir yazı tanıma aracıyla tarandı: sekiz görselin arka planında gözden
  kaçmış küçücük uydurma yazı ya da iz bulundu ve silindi, görseldeki yazılar sorudaki yazımla harf harf karşılaştırıldı.
  Aynı araç 64 gerçek fotoğrafta da çalıştırıldı: açıkta telefon, plaka ya da işletme adı kalmamış. Yeni görseller de bu
  yoldan geçer. Elenen 18'inin sahnesi yeniden yazıldı (tek ana nesne, düz ya da bulanık arka plan, insan ve ikinci yazı
  yok); önce birer görsel üretilir, geçmeyenler için ikinci kez denenir. Modelin bozduğu harfler yeni istekle değil,
  doğru yazı gerçek yazı tipiyle tabelanın perspektifinde basılarak düzeltilir. Günlük ücretsiz hak (yaklaşık 93 görsel)
  Türkiye saatiyle 03.00'te yenilenir. On bölümün hepsi yayından önce yerel kopyada masaüstünde ve telefonda baştan
  sona çözüldü.
- **Metinlerin son okuması (23 Aralık):** on altı bölümün 320 sorusu baştan sona bir kez daha okundu (soru, şıklar,
  doğru cevap, açıklama, görseldeki yazı, görsel açıklaması). Açıklamalardaki köken bilgileri ve örnek sözcükler TDK'nin
  sözlüğünde tek tek arandı; üç açıklamanın cümlesi düzeltildi.
- **Üretimde öğrenilenler:** sekiz ile on beş harflik yazı en temiz çıkıyor; ince el yazısı tiplerinde (kalam, caveat)
  ve uzun yazılarda harfler bozuluyor. Müzik aleti, el aleti, çok bacaklı hayvan, küçük gazete yazısı ve yaka kartı
  zor sahnelerdir. Model kimi zaman sahneyi hiç kurmayıp yalnız yazı örneğini kopyalıyor (93 görselin altısı): üretim
  betiği bunu artık kendisi anlayıp bir kez daha dener. Bu yüzden 11–16. bölümlerin 24 yazısı kısaltıldı, dokuzunun yazı
  tipi değiştirildi. Pangolin yazı tipinin harf kenarları kendiliğinden boncukludur, model bunu tabelaya aynen geçirir:
  örnek yazı artık yumuşatılarak basılır, yayındaki on iki görselin harfleri de düzeltildi. Yazı tanıma aracı eğik ve
  bulanık küçük etiketleri görmez (bir teneke kutunun uydurma yazılı etiketi böyle kaçmıştı): görseller 30'ar derece
  döndürülerek de taranır.
- **Slaytın dışından 120 sözcük daha (22 Aralık gecesi istendi).** Depo sahibinin sözleri: "Soru işi kalsın o zaman ya.
  Sen resimlere çalış. Hatta bulabilirsen daha da çok yazım yanlışı bul ve görselleştir." Slaytta olmayan 120 sözcük
  seçildi, hepsi TDK'nin sözlüğünden doğrulandı, soruları, açıklamaları ve sahneleri yazıldı: 11–16. bölümler (yirmişer
  soru). Gerçek fotoğrafların hepsi ilk on bölümde olduğu için bu bölümlerde yalnız üretilmiş görsel vardır; görselleri
  ilk on bölümün eksikleri bittikten sonra, günlük hakkın kalanıyla üretilir (yaklaşık iki gece).
- **Listede her bölümün kendi tanıtımı var.** On altı kartta aynı açıklama tekrar ediyordu. Artık karta kategorinin kısa
  açıklamasının yalnız ilk satırı çıkar (`quizCardText`), tamamı kategorinin sayfasındadır. İlk satır o bölümün
  görsellerinden üç dört sahnedir; ortak not (yazım doğru da olabilir, TDK, görseller temsilî) alt satırdadır.
- **Canlıya alma (23 Aralık 10.46):** 1. bölüm canlıdaki `yazim-yanlislari` kategorisinin yerine geçti (adresi
  değişmedi), öbür dokuz bölüm `yazim-yanlislari-2` … `-10` adresleriyle yeni kategori oldu. Örnek iki deneme silindi;
  onlara bağlı taslak önerilerden 13 ve 38 birinci bölümde kaldı, 14 ikinci bölüme bağlandı. Kalan sorular ve 11–16.
  bölümler aynı yolla yazılır: tek toplu işlem; canlı yayın sürüyorsa, sıra doluysa ya da işlem ikinci kez gönderilirse
  hiçbir şey yazılmaz. Yayındaki bir sorunun görseli değişince yeni anahtarla yüklenir (görseller bir yıl önbellekte
  kalır). Sonradan soru eklenmesi güvenlidir: öğrencinin tarayıcısındaki yarım deneme kaybolmaz, yeni soru cevapsız
  görünür. Siyasi slogan içeren bir fotoğraf (slayt 30) dışarıda, karar depo sahibinin.

Çalışma dosyaları (sorular, betikler, görseller) bu oturumun geçici klasöründedir, depoda değil.

Hocanın yazım yanlışları slaytı (yaklaşık 200 slayt: bir bölümü gerçek tabela ve ilan fotoğrafı, bir bölümü yanlış ve
doğru yazımın alt alta durduğu metin) Kendini Dene'ye deneme olacak. Depo sahibinin istedikleri:

1. Fotoğraflar tek tek incelenir, yanlış araştırılır, şıklar ve açıklama yazılır.
2. Her metin slaytı, sözcükle ilgili bir görsele çevrilir; görseller yapay zekâ işi gibi durmamalıdır.
3. Sorular bir gerçek fotoğraf, bir üretilmiş görsel diye sıralanır; sayılar tutmazsa iki üretilmiş, bir gerçek.
4. Cevaptan sonra, doğruda da yanlışta da doğru cevap ve açıklama görünür. Denemenin sonunda öğrenci istatistiği görür.
5. Canlıdaki iki örnek deneme, yenisi hazır olunca silinir. Hız önemli değil.

**22 Aralık'taki durum** (kodda ve canlıda bakıldı):

- İstenen akış alıştırma türünde hazırdır (**Cevaptan sonra**: doğru cevap ve açıklama; her şıkkı kaç kişinin seçtiği).
  Sondaki özet yalnız doğru sayısını ve soruların işaretlerini gösteriyordu; 7. cevapta istenenler (yanlış sayısı, yüzde,
  herkesin ortalaması, yanlışların doğruları) 22 Aralık'ta bütün alıştırmalara eklendi (canlıda; kurulum kaydında
  "Alıştırmanın sonuç ekranı"). Görselli denemede beklenmesin diye sıradaki sorunun görseli de önceden iner. Kurallar
  [MIMARI.md](MIMARI.md) "Kendini Dene" bölümünde ("Alıştırmanın sonu"). Deneme sınavının sonucu değişmedi; orada
  herkesin ortalaması yoktur.
- Örnek denemelerde 6 ve 3 soru vardı; rehberlikte üç taslak öneri (13, 14, 38) onlara bağlıydı. İkisi de 23 Aralık'ta
  silindi (yukarıda "Canlıya alma").
- İstatistiğe bütün siteden günde en çok 10.000 cevap sayılır (`QUIZ_LIMITS.perSitePerDay`; cevap başına 6 satır
  yazılır): 200 soruluk bir denemede bu yaklaşık 50 öğrencidir, sonrası çözer ama sayılmaz. 200 görselli soru, öğrenci
  başına yaklaşık 400 Worker isteğidir (ücretsiz planda günde 100.000). Bölümlere ayırmak ve cevapları deneme
  sınavındaki gibi toplu yazmak değerlendirilir.
- Bu ortamda görsel üreten bir araç yok; Cloudflare Workers AI'nin günlük ücretsiz hakkı kullanılır (hak dolunca istek
  reddedilir, ücret yazılmaz). Kurulum token'ına izni depo sahibi 22 Aralık'ta ekledi (Workers AI / Read ve Edit; token
  yenilenmedi). Kullanılan model `@cf/black-forest-labs/flux-2-klein-4b`: 1024×768 bir görsel yaklaşık 107 neuron, günde
  yaklaşık 90 görsel. Görseldeki yazı modele bırakılmaz (Türkçe harfleri bozar): yazı gerçek bir yazı tipiyle küçük bir
  örnek görsele basılır, model onu harf harf sahnedeki tabelaya, etikete ya da karta yerleştirir (`input_image_0`). Her
  görselin yazısı harf harf okunur.
- Sözcükler TDK'den denetlenir: `https://sozluk.gov.tr/gts?ara=<sözcük>` (ortamın izinli adreslerine depo sahibinin
  onayıyla eklendi). `/yazim` adresi JSON dönmez; Ç ve İ ile başlayan sözcükler küçük harfle aranır (yoksa bulunmaz).
  Metin slaytlarındaki 136 çiftin hepsi arandı: hocanın doğrusu bugünkü sözlükle aynı. Slaytta koyu yazılan biçim her
  zaman ikinci yazımdır, doğrusu demek değildir; doğrusu yapıştırılmış sözlük görüntüsündedir. Altı çiftte iki yazım da
  sözlükte vardır, anlamları ayrıdır (el vermek, göz altı, iki yüzlü, takdir, yer altı; "makina" "makine"ye gönderir):
  soruda bağlam verilir.

**Kurallar:** slayt, fotoğraflar ve soruların metni depoya girmez. Fotoğraflardaki plaka, telefon, kullanıcı adı ve
yüzler kapatılır. Doğru cevaplar yayından önce denetlenir.

**Cevaplar (22 Aralık):**

1. Yirmişer soruluk bölümler: "Yazım yanlışları 1, 2, 3…".
2. Görsel tarzı: ikisinden de (fotoğraf gibi üretilmiş; elle çizilmiş) örnek hazırlandı; depo sahibi aynı akşam
   fotoğraf gibi olanı seçti.
3. Doğru cevapta TDK esas alınır; hoca sonra panelden düzeltebilir (**Kendini Dene → Sorular**, hazır).
4. Şık sayısı 2, 3 ya da 4: soruya göre, uydurma şık eklenmez.
5. Fotoğrafların hepsi kendilerinin, hepsi kullanılır (Instagram ekran görüntüsü dahil).
6. İşletme adı görünen fotoğraflar kullanılmaz.
7. Sonda doğru ve yanlış sayısı, yüzde, öteki öğrencilerin ortalaması ve yanlış yapılan soruların doğruları görünür.
8. Yayından önce 10 soruluk örnek gösterilir; onaylanınca kalanı doğrudan canlıya alınır.
9. Örnek iki deneme, yenisi yayınlanınca silinir (taslak rehberlik önerileri 13, 14 ve 38 onlara bağlı).

## Çıkmış soruların kalıbından özgün sorular (22 Aralık'ta soruldu, aynı gece vazgeçildi)

**Vazgeçildi.** Depo sahibi 22 Aralık gecesi "Soru işi kalsın o zaman ya. Sen resimlere çalış." dedi. İstenmedikçe
yapılmaz ve yeniden sorulmaz. Aşağısı, konu yeniden açılırsa diye duruyor.

Depo sahibinin sorusu: Kendini Dene'yi doldurmak için ÖSYM'nin son yirmi yılda bütün sınavlarda sorduğu Türkçe
sorularını bulup küçük dokunuşlarla yeni soru üretmek; hata yapma ve telif sorunu yaşama lüksü yok.

**Claude'un cevabı:** küçük dokunuş telif sorununu çözmez. ÖSYM kitapçıklarında soruların tamamının ya da bir kısmının
yazılı izinsiz çoğaltılması, yayımlanması ve kullanılması yasaktır; soruların eser olduğu ve hakkının ÖSYM'de olduğu
yazar. Var olan bir eseri değiştirerek yenisini yapmak (işleme, 5846 sayılı Kanun md. 21) da hak sahibinin iznine
bağlıdır. Paragraf sorularındaki metinlerin ayrıca yazarları olabilir. Bir sözcüğü değiştirmek ikinci bir şıkkı doğru
yapabildiği için hataya karşı da güvenli değildir. Önerilen yol: sınavlardan yalnız kalıp (konu, soru tipi, sayı,
zorluk) alınır; cümle, metin ve şıklar sıfırdan yazılır, kurallar hocanın ders notlarına ve TDK'ye dayanır.

- **Denetim:** her soru cevap anahtarına bakılmadan ikinci kez çözülür; her yanlış şıkkın neden yanlış olduğu yazılır;
  iki şıkkı savunulabilen soru atılır; sözcükler TDK'den, mantık soruları bütün olasılıkları deneyen betikle, özgünlük
  internet aramasıyla denetlenir. Sorular panele taslak girer, hoca onaylamadan yayınlanmaz.
- **Örnek:** 12 özgün soru (sözcükte ve cümlede anlam, paragraf, yazım, noktalama, anlatım bozukluğu, ortak metinli üç
  sözel mantık sorusu) cevapları ve açıklamalarıyla PDF olarak depo sahibine gönderildi. Soruların metni depoya girmez.
- **Kaynak durumu:** ÖSYM; ALES, DGS ve KPSS kitapçıklarının son yıllarda yalnız %10'unu herkese açıyor, YKS
  kitapçıkları açık. `osym.gov.tr` bu ortamın ağ izinlerinde yok; dağılım kitapçıklardan çıkarılacaksa depo sahibinin
  onayı gerekir ("ortamı değiştirme" kuralı), ya da dağılımı hoca verir.

## Nerede kalındı

- 13 Aralık: değerlendirme yapıldı, bu plan yazıldı. Faz 1, Faz 2 (`b7a8f15`, derleme `c62cedfb`) ve Faz 3
  (`78b7c7a`, derleme `7a9a6b69`) canlıya alındı. Faz 4'ün belgeleri ve testi `main`'e gönderildi (`7e740a2`,
  derleme `34d85467`); kalan, depo sahibinin kararları (yukarıdaki liste).
- 14 Aralık: depo sahibi Faz 4'ün dört kararını onayladı (yukarıda "Onaylanan kararlar"). Claude'un sınırı dolduğu
  için uygulanmadı; gönderilmemiş değişiklik yok, bütün teslimler canlıda. Sıradaki hesap oradan başlar (önerilen
  sıra: CAA, DMARC, test kapısı, KVKK cümlesi).
- 14 Aralık: ikinci hesabın test kampanyası (748 vaka) değerlendirildi, Faz 5–8 olarak yukarıya yazıldı. Önerilen
  sıra: onaylanan dört karar, Faz 5, Faz 6, Faz 8; Faz 7 izleme ve karar. Depo sahibi "devam" deyince sırayla.
- 16 Aralık: depo sahibi sırayı değiştirdi: önce ders notları, sonra hatalar (Faz 5, Faz 6, Faz 8, Faz 7), onaylanan
  dört site ayarı en sonda. Her bulgu düzeltilmeden önce kodda yeniden doğrulanır; düzeltilmeyenler gerekçesiyle
  raporlanır. Ders notları canlıya alındı (göç `0014` 16.42'de, `ff52a03`, derleme `101dafea`); depo sahibinin
  isteğiyle canlıya örnek notlar eklendi (20.34, kurulum kaydında). Faz 5'in yedi bulgusunun yedisi de bugünkü kodda
  doğrulandı ve düzeltildi; canlıda (`4c88df6`, derleme `ea2a09db`, 21.07, göç yok). Faz 6'nın dört bulgusu da
  doğrulandı: 1. ve 3. maddeler ile 4. maddenin ilk yarısı (sohbetin nedeni söylemesi ve seyrek deneme) canlıda
  (`dfb2b3f`, derleme `55834291`, 21.46, göç yok); aynı açık oy sayaçlarında da vardı, o da kapatıldı. Açık kararlar:
  2. madde (çerezsiz gönderimde cihaz sınırı) ve sohbet sınırının panelden ayarlanması. Sırada Faz 8.
- 17 Aralık: Faz 8'in yedi maddesi de bugünkü kodda doğrulandı; 1–6. maddeler ve 7. maddenin (bilgi) gerçek olanları
  (sekme sayıları, boş takip kutusu, küçük videolar, iki video başlığı, "1:30'dan itibaren", boş depo satırı) canlıda
  (`b7d8deb`, derleme `dba2fc45`, 09.44, göç yok). Düzeltilmeyenler gerekçesiyle kurulum kaydında ("Faz 8"). Sırada
  Faz 7 (öneriler ve depo sahibinin kararı), sonra onaylanan dört site ayarı.
- 17 Aralık (öğleden önce): Faz 7 ölçüldü (yukarıda); iki isteğe bağlı öneri depo sahibinin kararında. Onaylanan site
  ayarlarından CAA (09.52), test kapısı (09.59) ve KVKK cümlesi (`930c6dd`, derleme `db919652`, canlı metin 10.28)
  yapıldı (kurulum kaydında "Site ayarları"). DMARC
  izlemeyi depo sahibi panelden açar; açınca Claude kaydı dns.google ile denetler. Açık kararlar: Faz 6'nın 2. maddesi
  (çerezsiz gönderimde cihaz sınırı), sohbet sınırının panelden ayarlanması, Faz 7'nin iki önerisi.
- 21–22 Aralık: hocanın Rehberlik modülü yapıldı ve canlıya alındı (yukarıda "Rehberlik modülü"). Aynı gece istenen
  takvim de yapıldı (yukarıda "Takvim"); sırada depo sahibinin ve hocanın değerlendirmesi var.
- 22 Aralık: depo sahibi kalan iki kararı onayladı ("Evet ekle"): çerezsiz gönderimde cihaz sınırı (Faz 6, 2. madde) ve
  sohbetin ağ sınırının panelden ayarlanması (Faz 6, 4. madde). İkisi de yapıldı (göç yok; kurulum kaydında "Faz 6'nın
  kalanı"). Takvimi görebilmek için istediği örnek kayıt canlıya eklendi. Açık kararlar: Faz 7'nin iki önerisi, Faz 4'ün
  kalanları.
- 22 Aralık (öğleden sonra): depo sahibinin verdiği konu anlatımı PDF'i ders notlarına aktarıldı (9 kategori, 60 not;
  kurulum kaydında "Gerçek ders notları"). Açık kararlar: örnek notların silinmesi, yeni notların rehberlikteki gizli
  kategorilere bağlanması, hocanın düzeltme listesi.
- 22 Aralık (akşamüstü): depo sahibi iki iş verdi ve önce soru sorulmasını istedi: ders notları tek kitap gibi aksın,
  hocanın yazım yanlışları slaytından deneme hazırlansın (yukarıdaki iki bölüm). Sorular cevaplandı, slayt ve görsel
  üretme izni geldi. Kitap canlıya alındı, canlıdaki örnekler silindi. Görsel tarzından iki örnek gösterildi; seçim
  bekleniyor. Tarzdan bağımsız işler sürüyor: fotoğrafların kırpılması, sorular ve denemenin sonundaki istatistik.
- 22 Aralık (akşam ve gece): denemenin sonundaki istatistik ve kitabın son düzeltmeleri canlıya alındı. Depo sahibi
  fotoğraf gibi olan tarzı seçti; görseller Workers AI ile üretilip tek tek incelendi. Çıkmış sınav sorularından yeni
  soru üretme işi sorulduğu gece bırakıldı.
- 23 Aralık: sitenin genel taramasından kalan küçük düzeltmeler canlıya alındı, ana sayfadaki fotoğraf onayla hafif
  kopyasıyla değiştirildi. "Yazım yanlışları"nın ilk on bölümü 182 soruyla açıldı (10.46). Sırada: günlük ücretsiz
  hak yenilenince (24 Aralık 03.00) eksik 18 sorunun görselleri, ardından slaytta olmayan 120 sözcüğün altı bölümü
  (yukarıda "Yazım yanlışları slaytından deneme").
- İnceleyen hesabın raporu bir ara rapordu: ikinci dalga (nesne düzeyinde yetki envanteri, kapsam eleştirmeni, ikinci
  doğrulayıcı) sürüyordu. Son rapor gelince yeni bulgular aynı yolla değerlendirilir: kaynakta doğrula, fazla, tek tek
  teslim et.
