# Aşama 4: Kendini Dene (tasarım belgesi)

Depo sahibinin 10 Aralık 2026 tarihli isteği. Bu belge isteği, uygulanan tasarımı, görsellerin depolanmasının
değerlendirmesini ve sonraki faz için (Soru-Cevap'ta video ile cevap) yapılan araştırmayı içerir. Depo sahibine
sorulanlar bölüm 7'dedir. 4a, bu önerilerle `claude/exciting-darwin-sqy5ln` dalında yapıldı; bütün denetimler geçiyor.
Göç `0005` canlıya uygulanmadı, kod `main`'e gönderilmedi: cevaplar gelince teslim edilir (bölüm 8). Kalıcı teknik
anlatım [MIMARI.md](MIMARI.md) belgesinin "Kendini Dene" bölümünde, hocanın anlatımı kılavuzun 6. bölümündedir. Aşama
bitince bu belge silinir ve `CLAUDE.md`'deki madde kaldırılır.

## 1. İstek (özet)

- Ana sayfadaki "Takıldığın bir soru mu var? / Soru sor" bandının yerine **Kendini Dene** bandı ve düğmesi gelir.
  "Soru sor" menüde ve üst çubukta zaten vardır.
- Kendini Dene ekranında hocanın panelden eklediği görseller olur: günlük hayattan broşürler, tabelalar vb.
  Görsellerde yazım yanlışları vardır. Örnek soru: "Görseldeki ifadenin doğru yazımı nedir?" Soru metni panelden
  değiştirilebilir.
- Soruların şıkları vardır, doğru cevabı hoca panelde belirler. Ziyaretçi bir şıkkı işaretleyince doğru cevabı ve
  hoca eklediyse açıklamayı görür.
- İstatistik tutulur: ziyaretçi her şıkkı kaç kişinin işaretlediğini görür. Bu gösterim ayarla açılıp kapanır.
  Doğru cevabın gösterilmesi de ayarla açılıp kapanır.
- Bölüm ileride gerçek bir sınav ekranı olarak da kullanılabilmelidir. Bu yüzden kategoriler vardır: "Yazım
  yanlışları" bir kategori, "KPSS hazırlık deneme sınavı" başka bir kategori olabilir. Her kategori açılıp kapanır.
  Kategorilerin gösterim sırası panelden değişir.
- Açık uçlu soru da konulabilmelidir.
- Canlı soru (3. aşama) yapısı örnek alınabilir.
- Görsel yükleneceği için depolama durumu değerlendirilir. Sonraki fazda hoca Soru-Cevap'ta video ile cevap
  verecek; orada depolama sorunu olur mu, yöntemleri araştırılır.
- İş fazlara bölünebilir.

## 2. Fazlar

- **4a:** Kendini Dene: kategoriler, görselli ve görselsiz sorular (şıklı ya da yazarak cevaplanan), doğru cevap,
  açıklama, istatistik, ana sayfa bandı, panel. Kategori türü "Alıştırma": cevap her sorudan sonra görünür.
- **4b:** Deneme sınavı türü: süre, cevaplar ve puan sınav bitince, soruların karışık sırası. Altyapı 4a'da hazırdır
  (kategorinin türü ve ayarları, bölüm 3.1); 4b'de göç gerekirse yalnız sütun eklenir.
- **5:** Soru-Cevap'ta video ile cevap. Yöntem önerisi bölüm 6'dadır.

## 3. Tasarım (uygulandığı gibi)

### 3.1 Veri (D1, yeni göç `0005_kendini_dene.sql`)

Göç yalnız yeni tablo ekler. Canlıya koddan önce uygulanır; arada çalışan eski kod bu tabloları görmez.

- **Kategori (`quiz_categories`):** ad, adres (kısa ad), kısa açıklama, varsayılan soru metni, sitede göster
  (aç/kapa), sıra. Ayarlar kategori başınadır:
  - **Cevaptan sonra:** "Doğru cevabı ve açıklamayı göster", "Yalnız doğru mu yanlış mı olduğunu göster" ya da
    "Hiçbirini gösterme (yalnız “Cevabın alındı”)". Deneme sınavı gibi kategoriler için son ikisi vardır.
  - **Cevaptan sonra her şıkkı kaç kişinin seçtiğini göster** (aç/kapa).
  - Varsayılan soru metni (ör. "Görseldeki ifadenin doğru yazımı hangisidir?"). Sorunun kendi metni boşsa bu
    kullanılır; hoca metni bir yerden değiştirince bütün sorular değişir.
  - Tür sütunu (`mode`: `practice` alıştırma, `exam` deneme sınavı) 4b için ayrıldı; panelde henüz görünmez.
- **Soru (`quiz_questions`):** kategori, tür (`choice` şıklı, `text` yazarak cevap), soru metni (boşsa
  kategorinin varsayılanı), görsel (isteğe bağlı; genişlik ve yükseklikle), görselin açıklaması, şıklar (2–5, A–E),
  doğru şık, yazarak cevapta kabul edilen cevaplar (satır satır) ve "büyük/küçük harf ayrımı yap" seçeneği,
  açıklama (Markdown, isteğe bağlı), durum (yayında / taslak), sıra.
- **Sayılar sorunun satırındadır:** toplam cevap, doğru cevap sayısı, şık başına sayılar. Sayfalar cevap tablosunu
  taramadan çizilir; sayılar, kişi başı kayıtlar silindikten sonra da kalır (oylardaki gibi).
- **Kişi başı cevap (`quiz_answers`):** soru, cihaz özeti, seçilen şık ya da yalnız doğru/yanlış bilgisi, zaman.
  Birincil anahtar (soru, cihaz): aynı cihazın bir soruya verdiği ilk cevap sayılır. 30 gün sonra silinir.
  **Yazarak verilen cevabın metni saklanmaz** (bölüm 7, soru 4). IP özeti bu kayıtta yoktur.
- **Günlük sayaçlar:** `quiz_ip_counts` aynı ağdan (IP özeti) bir günde sayılan cevaplar (bütün sorular ve soru
  başına), `quiz_day_counts` bütün siteden bir günde sayılan cevaplar. İkisi de ertesi gün silinir. İlk tasarımda
  sınır, cevap kayıtları IP'ye göre sayılarak denetleniyordu; aynı IP'yi paylaşan bir okulda her cevap o ağın günlük
  bütün cevaplarını okurdu. Sayaçla denetim, cevap sayısından bağımsız olarak birkaç satır okur.

### 3.2 Sayfalar

- **`/kendini-dene`:** görünür kategoriler, paneldeki sırayla. Kartta ad, açıklama ve soru sayısı. Düğme
  "Başla"; ziyaretçi kategoriyi yarıda bıraktıysa "Devam et", bitirdiyse "Sonucu gör".
- **`/kendini-dene/<kategori>`:** kategorinin yayındaki bütün soruları tek sayfada. Betik soruları tek tek gösterir:
  "Soru 3 / 20", önceki ve sonraki soru; ziyaretçi istemediği soruyu atlayabilir. Adres `#soru-3` olur: yenilenen ya
  da paylaşılan sayfa o sorudan açılır. Görselin genişliği ve yüksekliği sayfada yazılıdır: görsel yüklenirken sayfa
  kaymaz. Görsele dokunulunca tam boyutu yeni sekmede açılır (tabeladaki küçük yazılar için).
  - Cevaplanınca (sayfa yenilenmeden): "Doğru!" ya da "Yanlış.", kategorinin ayarına göre doğru şık, ziyaretçinin
    şıkkı, açıklama, her şıkkın yüzdesi ve toplam cevap (yazarak cevaplanan soruda doğru cevap oranı). Sonra
    "Sonraki soru".
  - Doğru şık ve açıklama cevaptan önce sayfada da bağlantıda da yoktur (canlı sorudaki kural).
  - Son sorudan sonra sonuç özeti: "14 / 20 doğru cevap" ve her sorunun durumu (doğru, yanlış, cevaplanmadı);
    özetteki bir soruya dönülüp cevaplanabilir. "Baştan çöz" tarayıcıdaki kaydı siler.
  - Ziyaretçinin cevapları yalnız tarayıcısında saklanır (sunucuya gönderilmez; özet de tarayıcıda kurulur). Ayrı bir
    sonuç sayfası ve soru başına ayrı sayfa yoktur: kategori tek sayfa olduğu için soru başına istek sayısı azalır
    (bölüm 4). Daha önce cevaplanan soruya dönülünce sonucu yeniden alınır, istatistiğe yeniden sayılmaz.
  - Betik kapalıyken sorular alt alta görünür, cevap form olarak gönderilir ve sonuç ayrı bir sayfada gelir
    (`/kendini-dene/<kategori>/<soru>/cevap`, ziyaretçiye özel, önbelleğe alınmaz); "Sonraki soru" kategori
    sayfasındaki sonraki soruya döner.
- Sayfalar herkese aynıdır ve sayfa önbelleğine alınır. Soru yokken sayfalar arama motorlarına kapalıdır.

### 3.3 Cevabın işlenmesi

- Soru yayında ve kategorisi görünür olmalıdır; değilse 404 ("Bu soru yayından kaldırılmış olabilir…").
- Cihaz çerezi (`kb_cihaz`, oylarla aynı). Aynı cihaz soruyu daha önce cevapladıysa cevap değerlendirilir ama sayılar
  değişmez; kartta "Bu soruyu daha önce cevaplamıştın; istatistiğe ilk cevabın sayıldı." yazar.
- Yeni cevap: cevap kaydı, sorunun sayıları ve günlük sayaçlar **tek `batch` içinde** yazılır; her adım bir öncekinin
  gerçekten yazıldığına bağlıdır. Aynı anda gelen iki istek sayıları bozamaz.
- **Sınırlar:** aynı ağdan bir soruya günde 200, bütün sorulara günde 3.000 cevap sayılır (bir sınıf aynı ağdan
  çözer; ilk öneri soru başına 300'dü). Bütün siteden günde 10.000 cevap sayılır: sayılan cevap veritabanına 6 satır
  yazar, bu sınırla Kendini Dene ücretsiz planın günlük yazma hakkının (100.000 satır) en çok %60'ını kullanır ve
  sitenin geri kalanı (sorular, iletişim, panel) çalışmayı sürdürür. Sınırı aşan cevap değerlendirilir, sonucu ve
  sayılar gösterilir; yalnız istatistiğe sayılmaz. Ziyaretçi hata görmez.
- Veritabanı yazmayı reddederse (ör. günlük yazma hakkı dolduysa) cevap yine değerlendirilir, sayılmaz.
- Yazarak cevap sunucuda denetlenir: baştaki ve sondaki boşluklar, aradaki fazla boşluklar, sondaki nokta (ünlem,
  soru işareti) ve cevabı saran tırnaklar yok sayılır; kesme işaretinin türleri (’ ‘ ` ´) tek türe çevrilir.
  Büyük/küçük harf, soruda ayar açık değilse Türkçe kurala göre (İ/i, I/ı) yok sayılır. Şapka (â, î, û) ve kesme
  işaretinin varlığı yazım kuralının parçası olduğu için korunur.
- Cevap sayfa HTML'ini değiştirmez (sayılar yalnız cevabın yanıtında gelir); önbellek temizliği gerekmez.

### 3.4 Panel

- Yeni bölüm **Kendini Dene**:
  - **Kategoriler:** ad, adres (boş bırakılırsa addan üretilir), açıklama, varsayılan soru metni, "Cevaptan sonra",
    "her şıkkı kaç kişinin seçtiği", sıra, sitede göster. Listede kategorinin soru sayısı görünür. İçinde soru olan
    kategori silinemez (önce sorular silinir ya da başka kategoriye taşınır).
  - **Sorular:** kategoriye göre süzülen liste; soru başına toplam cevap ve doğru oranı. Form: kategori, tür, soru
    metni (boşsa kategorinin varsayılanı kullanılır), görsel ve açıklaması, şıklar ve doğru şık, kabul edilen
    cevaplar, açıklama, durum, sıra. Panel, türüne göre yanlış doldurulan alanı açıklayan bir hata gösterir.
  - Sorunun düzenleme ekranında **İstatistik**: toplam cevap, doğru cevap oranı, şık başına sayılar ve yüzdeler,
    **İstatistiği sıfırla** (şıklar ya da doğru cevap sonradan değişirse; işlem kaydına yazılır).
- **Görsel yükleme:** panel, görseli yüklemeden önce tarayıcıda küçültür (uzun kenar en çok 1600 piksel, JPEG).
  Telefonla çekilen 3–5 MB'lık fotoğraf yaklaşık 200–500 KB'a iner. Sunucu bunun üstüne her görselin üst verisini
  (konum vb.) siler.
- **Yazılar:** sitede görünen her yazı panelden değişir (çalışma kuralı 3). Ana sayfa şeridinin başlığı, yazısı ve
  düğmesi **Sayfa metinleri → Ana sayfa**'dadır. Kendini Dene sayfalarının yazıları ("Cevapla", "Sonraki soru",
  "Doğru cevap", "Toplam cevap", sonuç özeti vb.) **Sayfa metinleri → Kendini Dene**'dedir. Menüdeki "Kendini Dene"
  adı sitenin yapısının parçasıdır.
- İşlem kaydı, sürüm koşulu (409) ve önbellek temizliği diğer içerik türleriyle aynıdır.
- Uygulama sırasında panelde önceden var olan bir hata bulunup düzeltildi: adres (kısa ad) alanı addan hiç
  doldurulmuyordu (`data-slugFrom` özniteliği HTML'de `data-slugfrom` olarak çıkıyordu). Artık yeni kayıtta ad
  yazılırken adres doldurulur; var olan kaydın adresi ad değişince değişmez (eski bağlantılar bozulmasın).

### 3.5 Ana sayfa ve menü

- Görünür bir kategoride yayında en az bir soru varsa ana sayfada **Kendini Dene** şeridi görünür. Yoksa eski
  "Soru sor" şeridi kalır: ana sayfa boş bir sayfaya götürmez (bölüm 7, soru 1).
- Menüde "Kendini Dene", Soru-Cevap'tan sonra; yalnız yayında soru varken (bölüm 7, soru 2). Menünün
  masaüstü genişliklerinde (961 piksel ve üstü) tek satıra sığdığı tarayıcı testinde ölçülür.

### 3.6 Kişisel veri (KVKK)

Yeni toplanan veri: soruya verilen cevap (seçilen şık ya da yalnız doğru/yanlış bilgisi) ve cihaz çerezinin özeti
(30 gün); aynı ağdan gelen cevapların günlük sayısı IP adresinin özetiyle (ertesi gün silinir). Toplu sayılar
kimseyle ilişkilendirilmeden saklanır. KVKK metninin varsayılanı güncellendi (amaç, hukuki sebep: meşru menfaat,
toplama yolu, aktarım, saklama, çerez); canlıdaki kopyaya teslimde 2. ve 3. aşamadaki yolla eklenir. Kılavuz
güncellendi.

## 4. Görseller ve depolama (değerlendirme)

**Bugünkü durum (Cloudflare istatistiği, 9 Aralık 2026):** iki R2 kovasında toplam 3,7 MB (29 dosya). Site o gün
3.164 Worker isteği aldı (testler dahil).

| Konu                | Ücretsiz sınır                 | Kendini Dene'de                                                              |
| ------------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| R2 depolama         | 10 GB / ay                     | Görsel başına 200–500 KB. 1000 görsel yaklaşık 0,2–0,5 GB (kotanın %2–5'i)   |
| R2 yazma (A sınıfı) | 1 milyon / ay                  | Görsel başına bir yazma: önemsiz                                             |
| R2 okuma (B sınıfı) | 10 milyon / ay                 | Görseller kenar önbelleğinden sunulur; R2'ye yalnız önbellekte yoksa gidilir |
| R2 dışarı trafik    | Ücretsiz                       | Ücret yok                                                                    |
| D1 yazma            | 100.000 satır / gün            | Sayılan cevap 6 satır (ölçüldü); site sınırıyla günde en çok 60.000 satır    |
| D1 okuma            | 5 milyon satır / gün           | Cevap 6–10 satır (ölçüldü; tablo büyüdükçe artmaz)                           |
| **Worker isteği**   | **100.000 / gün (bütün site)** | **Soru başına yaklaşık 2 istek: görsel ve cevap (sayfa kategori başına 1)**  |

**Sonuç:** Depolama sorun değildir. Sınırlayıcı olan, ücretsiz plandaki **günlük 100.000 Worker isteğidir**. Bu sınır
bütün site için ortaktır. Görseller de `/medya/` üzerinden Worker'dan sunulduğu için sayılır; kenar önbelleğinden
gelse bile sayılır. Kategori tek sayfa olduğu için 20 soruluk görselli bir çözüm yaklaşık 41 istektir (sayfa, 20
görsel, 20 cevap; ilk tasarımda 60). Sitenin geri kalanı az kullanılırsa günde yaklaşık 2.400 tam çözüme yeter. Sınır
aşılırsa günün geri kalanında (Türkiye saatiyle 03.00'e kadar) **bütün site** hata verir.

D1'in günlük yazma hakkı da bütün site için ortaktır: dolarsa günün geri kalanında soru gönderme, iletişim formu ve
panelde kaydetme de çalışmaz. Bu yüzden Kendini Dene'nin günlük sayılan cevabı 10.000 ile sınırlıdır (bölüm 3.3);
sınırdan sonra istatistik o gün artmaz, çözme sürer.

- **Bugünkü trafikte sorun yoktur.** Cloudflare panelinde **Workers → kadirbasar-production → Metrics** günlük istek
  sayısını gösterir; düzenli bakılması önerilir.
- **Kendini Dene yayılırsa** (ör. okullarda topluca çözülürse) yol Workers Paid'dir: ayda 5 dolar, ayda 10 milyon
  istek; D1'in yazma hakkı da ayda 50 milyon satıra çıkar ve sitenin günlük sınırı yükseltilebilir. Karar depo
  sahibinindir (bugünkü karar: ücretsiz planda kalınır). Bir soruda isteği 2'ye indirmek (kategori tek sayfa) 4a'da
  yapıldı.
- R2 kovaları kapalı kalır (depo sahibinin kuralı). Görselleri Worker'a uğratmadan sunmanın yolu kovayı herkese
  açmaktır; bu yüzden o yol kullanılmaz.

## 5. Worker'ın belleği

"Bellek" sözü Worker'ın çalışma belleği için de değerlendirildi. Worker'ın belleği 128 MB'dır; bir isteğin gövdesi
ücretsiz planda en çok 100 MB olabilir. Görsel en çok 10 MB kabul edilir ve tarayıcıda küçültüldüğü için birkaç yüz KB
gelir. Görselde bellek sorunu yoktur. Videoda gövde sınırı ve bellek önemlidir; bölüm 6.

## 6. Sonraki faz: Soru-Cevap'ta video ile cevap (araştırma)

| Yöntem                      | Maliyet                                                                    | Depolama ve trafik                                                                                        | Uygunluk                                                                                       | İş            |
| --------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------- |
| **YouTube (liste dışı)**    | Ücretsiz                                                                   | YouTube'da; sitenin Worker isteklerine ve R2'ye yük yok                                                   | YouTube her cihaza uygun biçime çevirir; site YouTube'u zaten "dokununca yükle" ile gösteriyor | Az            |
| **R2 (sitenin depolaması)** | 10 GB'a kadar ücretsiz, sonra GB başına ayda 0,015 dolar                   | 720p'de dakikası yaklaşık 15 MB: 10 GB'a yaklaşık 650 dakika video sığar; her izleme birkaç Worker isteği | iPhone varsayılan olarak HEVC kaydeder; HEVC her tarayıcıda oynamaz, H.264'e çevirmek gerekir  | Çok           |
| **Cloudflare Stream**       | 1000 dakika depolama 5 dolar (önceden ödenir), 1000 dakika izlenme 1 dolar | Stream'de; çevirme ve uyarlanır yayın dahil                                                               | Her cihaz                                                                                      | Orta, ücretli |

- **YouTube:**
  - Hoca videoyu telefondan YouTube uygulamasıyla "Liste dışı" olarak yükler. Panelde cevabın formuna bağlantısını
    yapıştırır, site videoyu cevabın içinde gösterir.
  - Liste dışı video aramada ve kanalda görünmez. Bağlantısı olan herkes izleyebilir.
  - Videonun "Yerleştirmeye izin ver" ayarı açık olmalıdır.
  - Gizlilik artırılmış mod (youtube-nocookie) kullanılır.
  - Kanal para kazanıyorsa reklam çıkabilir; bu, video başına YouTube Studio'dan ayarlanır.
- **R2:**
  - Yükleme: ücretsiz planda bir isteğin gövdesi en çok 100 MB, Worker'ın belleği 128 MB. Video tek istekle değil,
    parçalar hâlinde yüklenir (R2 çok parçalı yükleme: parça en az 5 MiB). Her parça belleğe alınmadan R2'ye
    aktarılır.
  - Biçim: telefon videosu panelde tarayıcıda H.264 720p'ye çevrilir (WebCodecs; ör. Mediabunny kütüphanesi). Bu,
    hem her tarayıcıda oynamayı sağlar hem boyutu küçültür. Ya da hoca iPhone kamerasını "En Uyumlu" kayda alır.
  - Oynatma: Worker parça parça (Range) sunar. Kenar önbelleği 512 MB'a kadar dosyayı tutar. Ama her parça isteği
    günlük 100.000 Worker isteğinden düşer.
  - 10 GB aşılırsa R2 ücret yazar (küçük tutar). Bu, Workers Paid'den ayrı bir ücrettir.
- **Öneri:** 5. fazda **YouTube (liste dışı)**. Ücretsizdir, sınırı yoktur, her cihazda oynar ve sitenin altyapısı
  hazırdır. YouTube istenmezse R2 yolu yapılabilir; o zaman günlük istek bütçesi ve tarayıcıda çevirme işi hesaba
  katılır.

Kaynaklar: [R2 fiyatları](https://developers.cloudflare.com/r2/pricing/),
[Workers sınırları](https://developers.cloudflare.com/workers/platform/limits/),
[R2 çok parçalı yükleme](https://developers.cloudflare.com/r2/api/workers/workers-multipart-usage/),
[önbellek boyut sınırı](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/),
[Stream fiyatları](https://developers.cloudflare.com/stream/pricing/),
[YouTube yerleştirme](https://support.google.com/youtube/answer/171780),
[HEVC tarayıcı desteği](https://caniuse.com/hevc), [Mediabunny](https://github.com/Vanilagy/mediabunny).

## 7. Depo sahibine sorular (önerilerle)

Uygulama bu önerilerle sürüyor; farklı karar verilirse değiştirilir. Çoğu panelden ayarlanabildiği için değişiklik
küçüktür.

1. **Ana sayfa bandı:** Kendini Dene'de henüz soru yokken ana sayfada eski "Soru sor" bandı mı kalsın? **Öneri:**
   evet. İlk soru yayınlanınca bant kendiliğinden Kendini Dene'ye döner.
2. **Menü:** "Kendini Dene" ana menüye (masaüstü ve telefon) eklensin mi? **Öneri:** evet, Soru-Cevap'tan sonra.
3. **Şıklı soruda cevap verme:** şık seçilip "Cevapla"ya mı basılsın, yoksa şıkka dokununca hemen mi cevaplansın?
   **Öneri:** seçip "Cevapla". Telefonda yanlış dokunuşla cevap gitmez ve deneme sınavında da aynı akış kullanılır.
4. **Açık uçlu soru:** ziyaretçinin yazdığı metin saklanmasın. Hocanın girdiği kabul edilen cevaplarla otomatik
   denetlensin; yalnız doğru/yanlış sayılsın. Hocanın girdiği kabul edilen cevap yoksa ziyaretçi örnek cevabı görüp
   kendini değerlendirir. **Öneri:** evet. Hoca yazılan cevapları okumak isterse metin saklanır, KVKK metni ve süre
   ona göre yazılır.
5. **Ayarlar kategori başına mı?** "Doğru cevabı göster" ve "Kaç kişinin seçtiğini göster" kategori başına ayarlansın.
   Ör. yazım yanlışlarında ikisi de açık, denemede kapalı ya da sınav sonunda. **Öneri:** evet.
6. **Tekrar çözme:** aynı cihaz bir soruyu tekrar çözebilir ama istatistiğe yalnız ilk cevabı sayılır (oylardaki gibi,
   30 gün). **Öneri:** evet.
7. **Video cevap (5. faz):** YouTube (liste dışı) mı, sitenin kendi depolaması (R2) mı? **Öneri:** YouTube.

## 8. Teslim listesi

- [ ] Depo sahibi bölüm 7'deki soruları cevaplar; farklı karar varsa uygulanır.
- [ ] Göç `0005_kendini_dene.sql` canlıya koddan önce uygulanır
      (`npx wrangler d1 migrations apply DB --remote --env production`).
- [x] Bütün denetimler (derleme, Biome, üç tip denetimi, Vitest, Playwright masaüstü ve telefon) geçiyor.
- [x] Testler:
  - birim: yazarak cevabın karşılaştırılması, soru denetimi, yüzdeler, sonucun biçimi, KVKK metni;
  - entegrasyon: sayfalar ve menü, doğru cevabın sayfada olmaması, kategorinin ayarları, cevap, tekrar cevap, sayılar,
    taslak soru ve kapalı kategori, ağ ve site sınırları, yazma hatasında sonuç, betik kapalıyken sonuç sayfası,
    önbellek, panel (kayıt, denetimler, süzgeç, istatistiği sıfırlama, silme), saklama süreleri;
  - tarayıcı: ana sayfa şeridi, adım adım çözme, sonuç özeti, kaldığı yerden devam, deneme kategorisi, betik kapalıyken
    çözme, panelde görselli soru ve istatistik, masaüstü menüsünün sığması.
- [x] Belgeler: kılavuz, mimari, README; KVKK varsayılanı.
- [ ] KVKK metninin canlıdaki kopyasına Kendini Dene paragrafları eklenir
      (**Sayfa metinleri → KVKK aydınlatma metni**; 2. ve 3. aşamadaki yolla) ve kurulum kaydına yazılır. Teslim 10
      Aralık'tan sonra olursa `CONSENT_VERSION` (`src/shared/limits.ts`) ve `DEFAULT_SETTINGS.kvkk.updatedOn` teslim
      gününe birlikte çekilir; canlı metnin tarihi de.
- [x] Masaüstü ve telefonda numaralı ekran görüntüleri.
- [ ] `main`'e gönderim (canlı yayın yokken), yayının ve canlı sayfanın denetimi; kurulum kaydı.
- [ ] Önizleme kopyası güncellenir (bulut oturumundan yapılamıyor; `CLAUDE.md`, "Önizleme geçicidir").
- [ ] Bu belge silinir, `CLAUDE.md`'deki madde kaldırılır.
