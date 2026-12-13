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

Durum: belgeler ve test tamamlandı, 13 Aralık'ta `main`'e gönderildi; kararlar depo sahibinde.

1. **Olay müdahalesi:** [OLAY-MUDAHALE.md](OLAY-MUDAHALE.md). Yönetici Google hesabı, GitHub hesabı, `HASH_SECRET`,
   Cloudflare hesabı ele geçirilirse ve site kötüye kullanılırsa ne yapılır; KVKK'daki 72 saatlik ihlal bildirimi.
   Kaynakla denetlenen bir düzeltme: `HASH_SECRET` değişse de öğrencilerin takip bağlantıları açılır (veritabanında
   bağlantı anahtarının SHA-256 özeti durur); YAYINA-ALMA ve kurulum kaydındaki aksi yöndeki cümle düzeltildi.
2. **Workers Logs:** canlıda açık (kurulum kaydında "Yayın: Workers Builds"). İstek günlüğü ziyaretçinin IP adresini,
   tarayıcı bilgisini ve yaklaşık konumunu açık yazar; çerez, Access belirteci ve yöneticinin e-postası gizlenir.
   Kayıtlar 9 Aralık'tan beri duruyordu. Karar aşağıda (6. madde).
3. **Workers Builds'te npm 10.9.2:** `allowScripts` uygulanmıyor. Bugün etkisi yok (betikli paketler esbuild ve
   workerd, ikisi de onaylı). Betikli yeni paket ya da sürüm gelirse `test/unit/supply-chain.test.ts` durur.

Depo sahibinin kararları (Claude'un önerisiyle):

1. **`HASH_SECRET`'in çevrimdışı kopyası** (bugün yok). Kopyasız kalmanın bedeli bilinir ve sınırlıdır
   (OLAY-MUDAHALE bölüm 3); kopya tutulursa parola yöneticisinde tek bir yerde durmalı. Öneri: bugünkü gibi kopyasız.
2. **Workers Builds'e test kapısı.** Derleme komutuna denetimler yazılırsa testten geçmeyen kod canlıya çıkmaz. npm 10
   yüzünden `npm run check` çalışmaz; araçlar doğrudan çağrılır: `node scripts/build.mjs && ./node_modules/.bin/biome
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

## Nerede kalındı

- 13 Aralık: değerlendirme yapıldı, bu plan yazıldı. Faz 1, Faz 2 (`b7a8f15`, derleme `c62cedfb`) ve Faz 3
  (`78b7c7a`, derleme `7a9a6b69`) canlıya alındı. Faz 4'ün belgeleri ve testi `main`'e gönderildi (`7e740a2`,
  derleme `34d85467`); kalan, depo sahibinin kararları (yukarıdaki liste).
- İnceleyen hesabın raporu bir ara rapordu: ikinci dalga (nesne düzeyinde yetki envanteri, kapsam eleştirmeni, ikinci
  doğrulayıcı) sürüyordu. Son rapor gelince yeni bulgular aynı yolla değerlendirilir: kaynakta doğrula, fazla, tek tek
  teslim et.
