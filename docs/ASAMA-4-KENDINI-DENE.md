# Aşama 4: Kendini Dene (tasarım belgesi)

Depo sahibinin 10 Aralık 2026 tarihli isteği. Bu belge isteği, önerilen tasarımı, görsellerin depolanmasının
değerlendirmesini ve sonraki faz için (Soru-Cevap'ta video ile cevap) yapılan araştırmayı içerir. Depo sahibine
sorulanlar bölüm 7'dedir. Uygulama bu önerilerle oturum dalında başladı. Cevaplar gelince göç canlıya uygulanır ve
`main`'e gönderilir. Aşama bitince bu belge silinir ve `CLAUDE.md`'deki madde kaldırılır.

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

## 3. Önerilen tasarım

### 3.1 Veri (D1, yeni göç `0005_kendini_dene.sql`)

Göç yalnız yeni tablo ekler. Canlıya koddan önce uygulanır; arada çalışan eski kod bu tabloları görmez.

- **Kategori (`quiz_categories`):** ad, adres (kısa ad), kısa açıklama, görünür mü (aç/kapa), sıra, tür
  (`practice` alıştırma, `exam` deneme sınavı; 4a'da panel yalnız alıştırmayı sunar). Ayarlar kategori başınadır:
  - "Cevaptan sonra doğru cevabı ve açıklamayı göster"
  - "Her şıkkı kaç kişinin seçtiğini göster"
  - Varsayılan soru metni (ör. "Görseldeki ifadenin doğru yazımı hangisidir?"). Sorunun kendi metni boşsa bu
    kullanılır; hoca metni bir yerden değiştirince bütün sorular değişir.
- **Soru (`quiz_questions`):** kategori, tür (`choice` şıklı, `text` yazarak cevap), soru metni (boşsa
  kategorinin varsayılanı), görsel (isteğe bağlı; genişlik ve yükseklikle), şıklar (2–5, A–E), doğru şık, yazarak
  cevapta kabul edilen cevaplar (bir ya da birkaç) ve "büyük/küçük harf ayrımı yap" seçeneği, açıklama (Markdown,
  isteğe bağlı), durum (yayında / taslak), sıra.
- **Sayılar sorunun satırındadır:** toplam cevap, doğru cevap sayısı, şık başına sayılar. Sayfalar cevap tablosunu
  taramadan çizilir; sayılar, kişi başı kayıtlar silindikten sonra da kalır (oylardaki gibi).
- **Kişi başı cevap (`quiz_answers`):** soru, cihaz özeti, seçilen şık ya da yalnız doğru/yanlış bilgisi, IP özeti,
  zaman. Birincil anahtar (soru, cihaz): aynı cihazın bir soruya verdiği ilk cevap sayılır. 30 gün sonra silinir
  (bakım görevi, oylarla aynı yol). **Yazarak verilen cevabın metni saklanmaz**, yalnız doğru mu yanlış mı olduğu
  saklanır (bölüm 7, soru 4).

### 3.2 Sayfalar

- **`/kendini-dene`:** görünür kategoriler, paneldeki sırayla. Kartta ad, açıklama ve soru sayısı.
- **`/kendini-dene/<kategori>`:** kategorinin tanıtımı ve "Başla" düğmesi. Ziyaretçi daha önce başladıysa
  "Kaldığın yerden devam et".
- **`/kendini-dene/<kategori>/<soru>`:** tek soru: "Soru 3 / 20", görsel, soru metni, şıklar ya da cevap kutusu,
  "Cevapla" düğmesi. Görselin genişliği ve yüksekliği sayfada yazılıdır: görsel yüklenirken sayfa kaymaz. Görsele
  dokunulunca tam boyutu açılır (tabeladaki küçük yazılar için).
  - Cevaplanınca (betik açıksa sayfa yenilenmeden): ziyaretçinin şıkkı işaretlenir, "Doğru" ya da "Yanlış", ayar
    açıksa doğru şık ve açıklama, ayar açıksa her şıkkın yüzdesi ve toplam cevap. Sonra "Sonraki soru".
  - Doğru şık ve açıklama cevaptan önce sayfada da bağlantıda da yoktur (canlı sorudaki kural).
  - Betik kapalıyken form gönderilir, sonuç sayfası gelir.
- **`/kendini-dene/<kategori>/sonuc`:** "20 sorudan 14'ünü doğru cevapladın" ve sorular tek tek (ayar açıksa doğru
  cevaplarla). Cihaz çereziyle bulunur, önbelleğe alınmaz.
- Soru sayfaları herkese aynı görünür ve sayfa önbelleğine alınır. Ziyaretçinin cevapları tarayıcıda da saklanır
  (oylardaki gibi): daha önce cevaplanan soru, sunucuya sorulmadan sonucuyla açılır.

### 3.3 Cevabın işlenmesi

- Soru yayında ve kategorisi görünür olmalıdır; değilse 404.
- Cihaz çerezi (`kb_cihaz`, oylarla aynı) ve IP özeti. IP başına günlük sınır cömert tutulur: bir sınıf aynı ağdan
  çözer. Öneri: IP başına günde 3000 cevap, soru başına 300.
- Aynı cihaz soruyu daha önce cevapladıysa sayı değişmez; ilk cevabın sonucu döner.
- Yeni cevap: cevap satırı ve sorunun sayıları **tek `batch` içinde** yazılır (sayı yalnız cevap satırı gerçekten
  eklendiyse artar).
- Yazarak cevap sunucuda denetlenir: baştaki ve sondaki boşluklar atılır, aradaki boşluklar teke iner, sondaki nokta
  atılır, kesme işaretinin türleri (’ ‘ `) tek türe çevrilir. Büyük/küçük harf, soruda ayar açık değilse Türkçe
  kurala göre (İ/i, I/ı) yok sayılır. Şapka (â, î, û) ve kesme işareti yazım kuralının parçası olduğu için korunur.
- Cevap sayfa HTML'ini değiştirmez (sayılar yalnız cevabın yanıtında gelir); önbellek temizliği gerekmez.

### 3.4 Panel

- Yeni bölüm **Kendini Dene**:
  - **Kategoriler:** ad, adres, açıklama, görünür, sıra, tür, iki ayar ve varsayılan soru metni.
  - **Sorular:** kategoriye göre süzülen liste. Listede soru başına toplam cevap ve doğru oranı görünür. Form: kategori,
    tür, soru metni (boşsa kategorinin varsayılanı yazılı görünür), görsel, şıklar ve doğru şık, kabul edilen
    cevaplar, açıklama, durum, sıra.
- **Görsel yükleme:** panel, görseli yüklemeden önce tarayıcıda küçültür (uzun kenar en çok 1600 piksel, JPEG).
  Telefonla çekilen 3–5 MB'lık fotoğraf yaklaşık 200–500 KB'a iner. Sunucu bunun üstüne her görselin üst verisini
  (konum vb.) siler. Bu temizliği bugün de bütün yüklemelerde yapıyor.
- **Yazılar:** sitede görünen her yazı panelden değişir (çalışma kuralı 3). Ana sayfa bandının başlığı, yazısı ve
  düğmesi **Ayarlar → Ana sayfa**'dadır. Kendini Dene sayfalarının yazıları ("Cevapla", "Sonraki soru", "Doğru cevap",
  "Toplam cevap" vb.) **Sayfa metinleri → Kendini Dene**'dedir.
- İşlem kaydı, sürüm koşulu (409) ve önbellek temizliği diğer içerik türleriyle aynıdır.

### 3.5 Ana sayfa ve menü

- Görünür bir kategoride yayında en az bir soru varsa ana sayfada **Kendini Dene** bandı görünür. Yoksa eski
  "Soru sor" bandı kalır: ana sayfa boş bir sayfaya götürmez (bölüm 7, soru 1).
- Menüye "Kendini Dene" eklenmesi önerilir (bölüm 7, soru 2).

### 3.6 Kişisel veri (KVKK)

Yeni toplanan veri: soruya verilen cevap (seçilen şık ya da yalnız doğru/yanlış bilgisi), cihaz çerezinin özeti, IP
adresinin özeti. Kayıtlar 30 gün sonra silinir; toplu sayılar kimseyle ilişkilendirilmeden saklanır. Bu, soru
oylarıyla aynı yapıdır. KVKK metninin varsayılanı ve canlıdaki kopyası güncellenir (canlı kopyaya 2. ve 3. aşamadaki
yolla eklenir). Kılavuz da güncellenir.

## 4. Görseller ve depolama (değerlendirme)

**Bugünkü durum (Cloudflare istatistiği, 9 Aralık 2026):** iki R2 kovasında toplam 3,7 MB (29 dosya). Site o gün
3.164 Worker isteği aldı (testler dahil).

| Konu                | Ücretsiz sınır                 | Kendini Dene'de                                                              |
| ------------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| R2 depolama         | 10 GB / ay                     | Görsel başına 200–500 KB. 1000 görsel yaklaşık 0,2–0,5 GB (kotanın %2–5'i)   |
| R2 yazma (A sınıfı) | 1 milyon / ay                  | Görsel başına bir yazma: önemsiz                                             |
| R2 okuma (B sınıfı) | 10 milyon / ay                 | Görseller kenar önbelleğinden sunulur; R2'ye yalnız önbellekte yoksa gidilir |
| R2 dışarı trafik    | Ücretsiz                       | Ücret yok                                                                    |
| D1 yazma            | 100.000 satır / gün            | Cevap başına birkaç satır (dizinlerle); testte ölçülüp buraya yazılacak      |
| **Worker isteği**   | **100.000 / gün (bütün site)** | **Soru başına yaklaşık 3 istek: sayfa, görsel, cevap**                       |

**Sonuç:** Depolama sorun değildir. Sınırlayıcı olan, ücretsiz plandaki **günlük 100.000 Worker isteğidir**. Bu sınır
bütün site için ortaktır. Görseller de `/medya/` üzerinden Worker'dan sunulduğu için sayılır; kenar önbelleğinden
gelse bile sayılır. 20 soruluk bir çözüm yaklaşık 60 istektir. Sitenin geri kalanı az kullanılırsa günde yaklaşık
1.500 tam çözüme yeter. Sınır aşılırsa günün geri kalanında (Türkiye saatiyle 03.00'e kadar) **bütün site** hata
verir.

- **Bugünkü trafikte sorun yoktur.** Cloudflare panelinde **Workers → kadirbasar-production → Metrics** günlük istek
  sayısını gösterir; düzenli bakılması önerilir.
- **Kendini Dene yayılırsa** (ör. okullarda topluca çözülürse) iki yol vardır. Birincisi Workers Paid'dir: ayda
  5 dolar, ayda 10 milyon istek. İkincisi bir soruda isteği 3'ten 2'ye indirmektir: sonraki soru, cevabın yanıtıyla
  birlikte gelir ve sayfa yenilenmez. İkincisi 4a'da gerekirse yapılır; karar depo sahibinindir.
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

- [ ] Göç `0005_kendini_dene.sql`, canlıya koddan önce uygulanır.
- [ ] Bütün denetimler (derleme, Biome, üç tip denetimi, Vitest, Playwright masaüstü ve telefon).
- [ ] Testler:
  - birim: yazarak cevabın denetimi, soru doğrulaması, yüzdeler;
  - entegrasyon: cevap, tekrar cevap, sayılar, ayarlar kapalıyken doğru cevabın ve sayıların gönderilmemesi, taslak
    soru ve kapalı kategori, IP sınırı;
  - tarayıcı: ana sayfa bandı, cevaplama, sonuç, özet, sayfa kayması, panelde görselli soru.
- [ ] Belgeler: kılavuz, mimari, README, kurulum kaydı; KVKK varsayılanı ve canlı kopyası.
- [ ] Masaüstü ve telefonda numaralı ekran görüntüleri.
- [ ] Bu belge silinir, `CLAUDE.md`'deki madde kaldırılır.
