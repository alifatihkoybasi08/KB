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
  yer (Drive vb.). Bu yüzden araştırma tek düğmeyle yükleme için yeniden yapılıyor (bölüm 4).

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

## 4. Panelden tek düğmeyle yükleme

Araştırılıyor: YouTube'a panelden yükleme (YouTube Data API), Google Drive, Cloudflare Stream, sitenin kendi deposu
(R2) ve diğer ücretsiz yerler. Sonuç ve öneri bu bölüme yazılır.
