# Aşama 5: Soru-Cevap'ta video ile cevap (araştırma)

Depo sahibinin 10 Aralık 2026 tarihli isteğinin ikinci fazı. İlk fazı Kendini Dene (4. aşama) aynı gün canlıya alındı;
o aşamanın kalıcı anlatımı [MIMARI.md](MIMARI.md) belgesinin "Kendini Dene" bölümünde ve kılavuzun 6. bölümündedir. Bu
belge isteği ve yöntem araştırmasını içerir. Yöntemi depo sahibi seçer. Aşama bitince bu belge silinir ve
`CLAUDE.md`'deki madde kaldırılır.

## 1. İstek

- Hoca Soru-Cevap'ta bir soruya video ile cevap verebilmeli. Videonun depolanması sorun olur mu, hangi yöntemle
  yapılacağı araştırılır.
- **Depo sahibinin ilk araştırmaya cevabı (10 Aralık):** YouTube'a liste dışı yüklemek mantıklı ama hoca için külfetli
  olabilir: videoyu çekecek, YouTube'a yükleyecek, sonra panelde bağlantısını yapıştıracak. Maliyetsiz olması avantaj.
  İstenen: panelde "Yükle" düğmesine basılınca her şeyi site yapsın, YouTube'a yükleme dahil. Ya da başka ücretsiz bir
  yer (Drive vb.). Bu yüzden araştırma tek düğmeyle yükleme için yeniden yapıldı (bölüm 4).

## 2. Worker'ın belleği

"Bellek" sözü Worker'ın çalışma belleği için de değerlendirildi. Worker'ın belleği 128 MB'dır; bir isteğin gövdesi
ücretsiz planda en çok 100 MB olabilir. Görsel en çok 10 MB kabul edilir ve tarayıcıda küçültüldüğü için birkaç yüz KB
gelir. Görselde bellek sorunu yoktur. Videoda gövde sınırı ve bellek önemlidir; bölüm 3.

## 3. İlk araştırma (4. aşamada)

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
- **İlk öneri:** **YouTube (liste dışı)**. Ücretsizdir, sınırı yoktur, her cihazda oynar ve sitenin altyapısı
  hazırdır. YouTube istenmezse R2 yolu yapılabilir; o zaman günlük istek bütçesi ve tarayıcıda çevirme işi hesaba
  katılır.

Kaynaklar: [R2 fiyatları](https://developers.cloudflare.com/r2/pricing/),
[Workers sınırları](https://developers.cloudflare.com/workers/platform/limits/),
[R2 çok parçalı yükleme](https://developers.cloudflare.com/r2/api/workers/workers-multipart-usage/),
[önbellek boyut sınırı](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/),
[Stream fiyatları](https://developers.cloudflare.com/stream/pricing/),
[YouTube yerleştirme](https://support.google.com/youtube/answer/171780),
[HEVC tarayıcı desteği](https://caniuse.com/hevc), [Mediabunny](https://github.com/Vanilagy/mediabunny).

## 4. Panelden tek düğmeyle yükleme (10 Aralık araştırması)

İstenen akış: hoca Soru-Cevap'ta cevabın formunda **Video ekle**'ye basar, telefondan ya da bilgisayardan videoyu seçer;
gerisini site yapar. Hoca başka bir uygulama açmaz, bağlantı kopyalamaz.

| Yol                                    | Hocanın yaptığı                                      | Maliyet                                                               | İzleyicinin gördüğü                          | Engel ve risk                                                                                   | İş   |
| -------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---- |
| **Sitenin kendi deposu (R2)**          | Video seçer, bekler                                  | 10 GB'a kadar ücretsiz (720p'de ~650 dakika), sonra çok az            | Sitenin içinde, tarayıcının kendi oynatıcısı | Eski telefonlarda tarayıcıda çevirme olmayabilir (bölüm 4.1)                                    | Çok  |
| **Google Drive** (hocanın Workspace'i) | Bir kez Google'a bağlanır; sonra video seçer, bekler | Ücretsiz (Workspace depolaması)                                       | Drive oynatıcısı, çerçeve içinde             | iPhone ve Safari'de Drive videolarının çerçevede oynamadığı bildirilmiş; Drive işlerken bekleme | Orta |
| **YouTube** (panelden, API ile)        | Bir kez Google'a bağlanır; sonra video seçer         | Ücretsiz                                                              | YouTube oynatıcısı                           | **Google denetimi olmadan yüklenen video "özel" kilitlenir**, liste dışına alınamaz             | Orta |
| **Cloudflare Stream**                  | Video seçer, bekler                                  | Ücretli: 1000 dakika depolama 5 dolar/ay, 1000 dakika izlenme 1 dolar | Her cihazda, uyarlanır kalite                | Ücretsiz planı yok                                                                              | Az   |
| **Vimeo** (ücretsiz plan)              | Bir kez bağlanır; sonra video seçer                  | Ücretsiz, siteye yerleştirilen videolar için toplam 3 GB              | Vimeo oynatıcısı                             | 3 GB R2'nin 10 GB'ından az                                                                      | Orta |

- **YouTube:** Google, 28 Temmuz 2020'den sonra açılmış ve YouTube'un uygunluk denetiminden (audit) geçmemiş bir API
  projesiyle yüklenen videoları özel (private) olarak kilitler. Kilitli videonun görünürlüğü YouTube Studio'dan
  değiştirilemez, itiraz da edilemez; video YouTube uygulamasından yeniden yüklenmelidir. Denetim bir formla istenir,
  süresi belli değildir, sonucu garanti değildir. Ayrıca Google'ın doğrulamasından geçmemiş ("Testing" durumundaki)
  bir Google uygulamasının bağlantısı 7 günde bir düşer; hocanın kanalı Google Workspace hesabındaysa kuruluş içi
  ("Internal") uygulama bu doğrulamayı gerektirmez. Bu yüzden **YouTube'a tek düğmeyle yükleme bugün yapılamaz**;
  denetim başvurusu yapılır ve kabul edilirse aynı düğme sonradan YouTube'a da gönderebilir. Liste dışı videonun
  bağlantısını yapıştırma yolu her durumda açık kalabilir.
- **Google Drive:** hocanın Google Workspace hesabıyla "Internal" (yalnız kuruluş içi) bir Google uygulaması açılır;
  bu türde Google'ın doğrulaması gerekmez ve bağlantı 7 günde düşmez. İzin olarak yalnız uygulamanın kendi açtığı
  dosyalara erişen `drive.file` kullanılır (hassas değildir). Site videoyu hocanın Drive'ına yükler, "bağlantıya sahip
  herkes görüntüleyebilir" yapar ve cevabın içinde Drive oynatıcısıyla gösterir. Riskler: iPhone ve Mac'te Safari'nin
  izlemeyi önleme ayarı yüzünden Drive videolarının çerçevede dönüp oynamadığı bildirilmiş (eski bildirimler; bugünkü
  durum gerçek iPhone'da denenmeden bilinemez). Drive videoyu yükledikten sonra birkaç dakika işler; çok izlenen
  dosyalarda Drive oynatmayı geçici olarak durdurabilir. Workspace yöneticisi dışarıyla paylaşımı kapatırsa çalışmaz.
- **R2 (sitenin kendi deposu):** video sitenin kapalı R2 kovasına gider, Worker sunar; YouTube'a ya da Google'a veri
  gitmez (KVKK açısından en sade yol). Ücretsiz kotası 10 GB depolama, ayda 1 milyon yazma ve 10 milyon okuma; dışarı
  trafik ücretsizdir. 10 GB aşılırsa GB başına ayda 0,015 dolar (20 GB için ayda yaklaşık 0,15 dolar). İzleme başına
  birkaç Worker isteği gider; günlük 100.000 istekte önemsizdir.
- **Cloudflare Stream:** tek düğme ve en iyi oynatma (her cihaz, uyarlanır kalite), ama ücretsiz planı yoktur.
  Cloudflare'in R2'deki videoyu çeviren ürünü (Media Transformations) en çok 60 saniyelik çıktı verdiği için cevap
  videosuna uymaz.
- Diğerleri: Mux'un ücretsiz planında en çok 10 video saklanır. Dailymotion'da API ile yükleme var; ücretsiz hesapta
  videolardaki reklamların kapatılamadığı bildiriliyor.

### 4.1 R2 yolunun ayrıntısı

1. Hoca cevabın formunda videoyu seçer. Tarayıcı videoyu 720p H.264 MP4'e çevirir (WebCodecs; Mediabunny kütüphanesi).
   iPhone videolarının sesi (AAC) çevrilmeden aynen kopyalanır; yalnız görüntü çevrilir. Çevirme cihazın donanımıyla
   yapılır; birkaç dakikalık video için birkaç dakika sürer, ilerleme çubuğu görünür.
2. Çevrilen dosya parçalar hâlinde yüklenir (R2 çok parçalı yükleme; parça en az 5 MiB, istek gövdesi en çok 100 MB).
   Bağlantı koparsa kalan parçalar yeniden denenir.
3. İzleyici videoyu sitenin içinde, tarayıcının kendi oynatıcısıyla izler. Worker videoyu parça parça (Range) sunar.
4. Tarayıcı desteği: görüntü çevirme Chrome, Edge ve Android'de, iPhone'da iOS 16.4'ten beri vardır; iPhone'un HEVC
   videolarını okumak iOS 17.4 ister. Çeviremeyen tarayıcıda video zaten H.264 MP4 ise olduğu gibi yüklenir; değilse
   hocaya "bu videoyu bilgisayardan Chrome ile yükleyin" denir.
5. Video silinince R2'deki dosyası da silinir (`src/lib/storage.ts` kuralları).

### 4.2 Öneri

**R2 (sitenin kendi deposu).** Depo sahibinin iki şartını da karşılar: tek düğme ve ücretsiz. Hoca hiçbir hesaba
bağlanmaz; video her cihazda sitenin içinde oynar; başka şirkete veri gitmez. Bedeli işin büyüklüğüdür (çevirme,
parçalı yükleme, oynatma) ve 10 GB'tan sonra çok küçük bir R2 ücretidir. YouTube'u isteyen için bağlantı yapıştırma
yolu da kalır. Drive ikinci seçenektir; seçilirse önce gerçek bir iPhone'da Drive oynatıcısı denenir.

Karar depo sahibinindir; seçilen yolla 5. aşama yapılır.

Kaynaklar: [YouTube videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert),
[YouTube'da özel kilitli videolar](https://support.google.com/youtube/answer/7300965),
[YouTube API denetimi](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits),
[Google uygulamasının kitlesi ve 7 günlük sınır](https://support.google.com/cloud/answer/10311615),
[Workspace içi](https://developers.google.com/identity/protocols/oauth2/production-readiness/google-workspace),
[Drive izinleri](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
[Drive videolarının Safari'de oynamaması](https://discussions.apple.com/thread/252015568),
[Stream fiyatları](https://developers.cloudflare.com/stream/pricing/),
[Media Transformations sınırları](https://developers.cloudflare.com/stream/transform-videos/),
[R2 fiyatları](https://developers.cloudflare.com/r2/pricing/),
[Vimeo ücretsiz planı](https://help.vimeo.com/hc/en-us/articles/12425432518801-What-s-included-with-the-Free-plan),
[Mux ücretsiz planı](https://www.mux.com/docs/changelog/video-free-plan),
[WebCodecs desteği](https://caniuse.com/webcodecs),
[Safari 17.4 (HEVC)](https://developer.apple.com/documentation/safari-release-notes/safari-17_4-release-notes),
[Safari 26 (ses kodlama)](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes).
