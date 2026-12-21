// KVKK aydınlatma metninin varsayılanı. Yönetim panelinden değiştirilebilir. Metin bir hukukçuya
// gözden geçirtilmelidir (docs/YAYINA-ALMA.md). Metin değişirse src/shared/limits.ts içindeki
// CONSENT_VERSION da güncellenir.
export const DEFAULT_KVKK_MD = `Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun ("KVKK") 10. maddesi ile Aydınlatma Yükümlülüğünün Yerine Getirilmesinde Uyulacak Usul ve Esaslar Hakkında Tebliğ uyarınca, kadirbasar.com internet sitesini ziyaret eden, sitede soru soran, soru-cevaplara yorum yazan, canlı yayın sohbetine katılan, canlı yayında sorulan soruları cevaplayan, Kendini Dene bölümündeki soruları cevaplayan veya iletişim formunu kullanan kişileri bilgilendirmek amacıyla hazırlanmıştır.

## 1. Veri sorumlusu

Kişisel verileriniz, veri sorumlusu sıfatıyla Kadir Başar ("Veri Sorumlusu") tarafından işlenmektedir. Veri Sorumlusuna info@kadirbasar.com adresinden ulaşabilirsiniz.

## 2. İşlenen kişisel veriler

**Soru-Cevap bölümünde** soru sorarken:

- Sorunuzun metni, seçtiğiniz sınav, konu ve kitap/sayfa bilgisi.
- Paylaşmanız hâlinde takma adınız. Adınız, soyadınız veya telefon numaranız istenmez.
- Eklemeniz hâlinde sorunuzun fotoğrafları. Fotoğraflardaki konum, cihaz ve çekim zamanı gibi gömülü bilgiler (EXIF/üst veri) fotoğraf sunucuya kaydedilmeden önce silinir.
- Paylaşmanız hâlinde, yalnız sorunuz cevaplandığında size haber verilmesi için e-posta adresiniz.
- Formu gönderirken verdiğiniz açık rızaya ilişkin kayıt.

**Soru-cevaplara yorum yazarken** (bir yoruma cevap yazarken de):

- Yorumunuzun metni ve yorumunuzun hangi soruya ya da hangi yoruma yazıldığı.
- Paylaşmanız hâlinde takma adınız. Adınız, soyadınız, e-posta adresiniz veya telefon numaranız istenmez.
- Eklemeniz hâlinde yorumunuzun fotoğrafı. Fotoğraftaki konum, cihaz ve çekim zamanı gibi gömülü bilgiler (EXIF/üst veri) fotoğraf sunucuya kaydedilmeden önce silinir.
- Formu gönderirken verdiğiniz açık rızaya ilişkin kayıt.

**İletişim formunda:** adınız ve soyadınız, e-posta adresiniz, paylaşmanız hâlinde telefon numaranız, mesajınızın içeriği ve açık rızanıza ilişkin kayıt.

**Soruları oylarken:** verdiğiniz oy (beğendim ya da beğenmedim).

**Canlı yayın sohbetinde:** sohbete yazmak için seçtiğiniz takma ad ve yazdığınız mesajlar; mesajınızın onay beklediği ya da onaylanmadığı bilgisi; kurallara uymadığınız için engellenmeniz hâlinde engel kaydı (takma adınızla birlikte); yayında sorulan sorulara verdiğiniz cevaplar (seçtiğiniz şık ya da yazdığınız cevap). Yazdığınız cevap, sohbetin o anki ayarına göre sohbette ya da yalnız yöneticiye gösterilir; sohbete katıldıysanız takma adınızla birlikte. Seçtiğiniz şık tek başına gösterilmez; izleyicilere yalnız toplu sonuç (her şıkkı kaç kişinin seçtiği) gösterilir. Yönetici şıkların sohbette de görünmesini açarsa, sohbete katılmış izleyicinin seçtiği şık takma adıyla sohbette görünür. Sohbeti yalnız okumak için hiçbir bilgi istenmez; şıklı bir soruyu cevaplamak için de takma ad istenmez. Adınız, soyadınız veya e-posta adresiniz istenmez; takma adınızda, mesajlarınızda ve cevaplarınızda kendinizi ya da başkalarını tanıtan bilgilere yer vermemeniz rica olunur.

**Kendini Dene bölümünde:** sorulara verdiğiniz cevaplar. Şıklı sorularda seçtiğiniz şık kaydedilir. Yazarak cevapladığınız sorularda yazdığınız metin yalnız doğru olup olmadığını belirlemek için kullanılır ve saklanmaz; yalnız cevabın doğru ya da yanlış olduğu kaydedilir. Cevabınız kimseyle ilişkilendirilerek gösterilmez; ziyaretçilere yalnız toplu sonuç (her şıkkı kaç kişinin seçtiği, doğru cevap oranı) gösterilir. Soruları cevaplamak için adınız, e-posta adresiniz veya takma adınız istenmez.

**İşlem güvenliği bilgisi:** formları gönderdiğinizde, canlı yayın sohbetine bağlandığınızda, yayında ya da Kendini Dene bölümünde sorulan bir soruyu cevapladığınızda veya bir soruyu oyladığınızda, kötüye kullanımı önlemek için IP adresiniz ve tarayıcınıza verilen rastgele bir cihaz kimliği. Bu bilgiler sitenin veritabanında açık hâliyle saklanmaz; yalnız geri çevrilemeyen bir özetleri (HMAC) tutulur.

**Siteyi ziyaret ettiğinizde:** siteye yaptığınız her isteğin teknik kaydı (IP adresiniz, tarayıcı bilgileriniz, IP adresinizden çıkarılan yaklaşık konumunuz ve istediğiniz sayfa).

Mesajınızda, sorunuzda veya yorumunuzda sağlık, din, siyasi düşünce gibi özel nitelikli kişisel verilerinize ve başkalarına ait kişisel verilere yer vermemeniz rica olunur.

## 3. İşleme amaçları ve hukuki sebepler

- **Sorunuzu almak, cevaplamak ve cevabı size göstermek.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Sorunuzun ve cevabının, takma adınız ve seçerseniz fotoğraflarınızla birlikte sitede yayınlanması.** Hukuki sebep: açık rızanız (KVKK m.5/1). Yayın öncesinde soru metniniz kişisel bilgilerden arındırılacak biçimde düzenlenebilir.
- **Sorunuz cevaplandığında size e-posta ile haber verilmesi.** Hukuki sebep: açık rızanız (KVKK m.5/1).
- **Yorumunuzu almak, yayından önce incelemek, gerektiğinde cevaplamak; yorumunuzun durumunu ve cevabını size takip bağlantısında göstermek.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Yorumunuzun, onaylanması hâlinde takma adınız ve seçerseniz fotoğrafınızla birlikte soru sayfasında yayınlanması.** Hukuki sebep: açık rızanız (KVKK m.5/1). Yayın öncesinde yorumunuzun metni kişisel bilgilerden arındırılacak biçimde düzenlenebilir; fotoğrafınız yayında gösterilmeyebilir.
- **İletişim formundaki mesajınızı almak ve size yanıt vermek.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f); mesajınız bir iş veya hizmet talebine ilişkinse bir sözleşmenin kurulması veya ifasıyla doğrudan ilgili olması (KVKK m.5/2-c).
- **Formların otomatik (bot) ve istenmeyen gönderimlere karşı korunması, kişi başına soru ve yorum sınırlarının uygulanması.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Soru-cevapların ziyaretçi oylarıyla değerlendirilmesi; bir soruya aynı cihazdan birden çok oy verilmesinin ve toplu sahte oyların önlenmesi.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Canlı yayın sohbetinin yürütülmesi: mesajlarınızın takma adınızla yayın sayfasındaki izleyicilere gösterilmesi, gerektiğinde yayından önce yöneticinin onayına sunulması, kurallara uymayan mesajların silinmesi ve yazanlarının engellenmesi, mesaj sınırlarının uygulanması.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Canlı yayında sorulan sorulara verdiğiniz cevapların alınması, bir soruya aynı cihazdan tek cevap verilmesinin sağlanması, toplu sonucun izleyicilere gösterilmesi, yazdığınız cevabın sohbetin ayarına göre sohbette ya da yalnız yöneticiye gösterilmesi.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Kendini Dene bölümündeki sorulara verdiğiniz cevapların değerlendirilmesi, bir soruya aynı cihazdan verilen cevabın istatistiğe bir kez sayılması, toplu sahte cevapların önlenmesi ve toplu sonucun ziyaretçilere gösterilmesi.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Sitenin güvenliğinin sağlanması, saldırıların tespit edilip önlenmesi ve teknik hataların giderilmesi için siteye yapılan isteklerin teknik kayıtlarının tutulması.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Olası uyuşmazlıklarda bir hakkın tesisi, kullanılması veya korunması.** Hukuki sebep: KVKK m.5/2-e.
- **Yetkili kamu kurum ve kuruluşlarının hukuka uygun taleplerinin karşılanması.** Hukuki sebep: Veri Sorumlusunun hukuki yükümlülüğünü yerine getirebilmesi için zorunlu olması (KVKK m.5/2-ç).

## 4. Toplama yöntemi

Kişisel verileriniz, sitedeki soru, yorum ve iletişim formlarını doldurup göndermeniz, canlı yayın sohbetine katılıp mesaj yazmanız, yayında sorulan soruları cevaplamanız, Kendini Dene bölümündeki soruları cevaplamanız ve soruları oylamanız yoluyla elektronik ortamda toplanır. İşlem güvenliği bilgileri, formu gönderdiğinizde, sohbete bağlandığınızda, yayındaki ya da Kendini Dene bölümündeki bir soruyu cevapladığınızda veya oy verdiğinizde otomatik yollarla toplanır. Siteye yapılan isteklerin teknik kayıtları, siteyi ziyaret ettiğinizde otomatik olarak tutulur.

## 5. Aktarım ve yurt dışına aktarım

Site ve verileri, Cloudflare, Inc. (ABD) altyapısında barındırılır: sitenin sunulması, siteye yapılan isteklerin teknik kayıtlarının tutulması, veritabanı ve dosya depolama, e-posta yönlendirme ve gönderimi, ziyaretçi istatistikleri ile formları otomatik gönderimlere karşı koruyan Cloudflare Turnstile hizmeti bu altyapı üzerinden çalışır. Size ve Veri Sorumlusuna gönderilen bildirim e-postaları, alıcının kullandığı e-posta hizmet sağlayıcısına (ör. Google) ulaşır. Bu hizmet sağlayıcıların sunucuları yurt dışındadır.

Bu aktarım, formları gönderirken vereceğiniz açık rızaya dayanır (KVKK m.9/6-a). Açık rıza vermediğiniz sürece formlar gönderilmez. Siteye yapılan isteklerin teknik kayıtları, soruları oylarken oluşan bilgiler (oy ve yalnız geri çevrilemeyen özetlerden ibaret işlem güvenliği bilgileri), canlı yayın sohbetindeki takma adınız, mesajlarınız ve sorulara verdiğiniz cevaplar ile Kendini Dene bölümündeki cevaplarınız da bu altyapıda işlenir ve saklanır.

Muhtemel riskler: Verilerinizin aktarıldığı ülkelerde Türkiye'dekiyle aynı düzeyde bir kişisel veri koruması bulunmayabilir; bu ülkelerin yetkili makamları kendi mevzuatları uyarınca verilere erişebilir ve haklarınızı bu ülkelerde kullanmanız güçleşebilir.

Kişisel verileriniz ayrıca, hukuki bir yükümlülük bulunması hâlinde ve talep edilenle sınırlı olarak yetkili kamu kurum ve kuruluşları ile yargı mercilerine aktarılabilir.

## 6. Saklama süresi

- Cevap bekleyen sorular en geç 1 yıl sonra silinir.
- Yayınlanan sorular yayında kaldıkları sürece saklanır. Sorunuzu, size verilen takip bağlantısından istediğiniz an kendiniz silebilirsiniz.
- Bildirim için verdiğiniz e-posta adresi şifreli olarak saklanır ve bildirim gönderildiği anda silinir.
- Onay bekleyen yorumlar gönderildikleri günden, yayınlanmamasına karar verilen yorumlar bu karardan en geç 90 gün sonra silinir.
- Yayınlanan yorumlar yayında kaldıkları sürece saklanır. Yorumunuzu, size verilen takip bağlantısından istediğiniz an kendiniz silebilirsiniz. Bir yorum silindiğinde ona yazılan cevaplar, bir soru silindiğinde ona yazılan yorumlar da silinir.
- İletişim formu mesajları en geç 2 yıl sonra silinir.
- IP adresi ve cihaz kimliği özetleri, oy kayıtları dahil, 30 gün sonra silinir. Soruların toplam oy sayıları kimseyle ilişkilendirilmeden saklanır.
- Siteye yapılan isteklerin teknik kayıtları (IP adresi, tarayıcı bilgisi, yaklaşık konum, istenen sayfa) Cloudflare'de en çok 7 gün tutulur, sonra kendiliğinden silinir.
- Kendini Dene bölümündeki cevap kayıtları (seçtiğiniz şık ya da cevabınızın doğru olup olmadığı, cihaz kimliği özetiyle birlikte) 30 gün sonra silinir. Aynı ağdan gelen cevapların günlük sayısı, IP adresi özetiyle yalnız o günün sınırı için tutulur ve ertesi gün silinir. Soruların toplu sonuçları (toplam cevap sayısı, her şıkkı kaç kişinin seçtiği, doğru cevap sayısı) kimseyle ilişkilendirilmeden saklanır.
- Canlı yayın sohbetindeki takma adlar, mesajlar (onay bekleyenler dahil), engel kayıtları, yayında sorulan sorulara verilen cevaplar ve sohbete ait cihaz kimliği özetleri en geç 24 saat içinde silinir. Soruların toplu sonuçları (her şıkkı kaç kişinin seçtiği) kimseyle ilişkilendirilmeden saklanır. Sohbet bağlantısındaki IP adresi özeti hiç kaydedilmez; yalnız bağlantı açıkken kullanılır.

Süresi dolan veriler otomatik görevlerle silinir.

## 7. Çerezler, istatistik ve dış içerikler

Site, yalnız işleyiş için zorunlu çerezler kullanır: soru ya da yorum gönderdiğinizde, bir soruyu oyladığınızda, canlı yayın sohbetine katıldığınızda veya yayında ya da Kendini Dene bölümünde sorulan bir soruyu cevapladığınızda, kişi başına soru ve yorum sınırlarını uygulamak, bir soruya aynı cihazdan tek oy ya da tek cevap verilmesini (Kendini Dene'de istatistiğe tek cevap sayılmasını) sağlamak ve sohbette sizi takma adınızla tanımak için tarayıcınıza rastgele bir cihaz kimliği yazılır. Verdiğiniz oylar, düğmelerde gösterilebilmesi için ayrıca yalnız tarayıcınızda saklanır. Gönderdiğiniz soruların ve yorumların takip bağlantıları da, "Sorularım" sayfasında listelenebilmesi için yalnız tarayıcınızda saklanır; o sayfadaki "Listeden çıkar" düğmesiyle ya da tarayıcınızın site verilerini temizleyerek silebilirsiniz. Kendini Dene bölümündeki cevaplarınız da, kaldığınız yerden devam edebilmeniz ve sonucunuzu görebilmeniz için yalnız tarayıcınızda saklanır; bölümün sonundaki düğmeyle ya da tarayıcınızın site verilerini temizleyerek silebilirsiniz. Deneme sınavının sonunda çıkan rehberlik analizinin bilgileri (hangi konuda kaç doğru, yanlış ve boş cevabınız olduğu, tamamladığınızı işaretlediğiniz öneriler) de yalnız tarayıcınızda saklanır. Bütün denemelerinizin toplam analizini açtığınızda çözdüğünüz denemelerin listesi ile konu başına doğru, yanlış ve boş sayılarınız, analizin hazırlanması için adınız ve cihaz kimliğiniz olmadan siteye gönderilir; sitede saklanmaz. Bu bilgileri toplam analiz sayfasındaki düğmeyle ya da tarayıcınızın site verilerini temizleyerek silebilirsiniz. Reklam veya izleme çerezi kullanılmaz.

Ziyaretçi istatistikleri, çerez kullanmayan ve ziyaretçileri tek tek izlemeyen Cloudflare Web Analytics ile toplu olarak tutulur.

Videolar, siz oynat düğmesine basana kadar YouTube'dan yüklenmez; bastığınızda video YouTube'un çerezsiz oynatıcısı (youtube-nocookie.com) üzerinden oynatılır ve Google'ın gizlilik politikası geçerli olur. Sitedeki sosyal medya ve satış noktası bağlantıları düz bağlantılardır; tıklayana kadar bu sitelerle veri paylaşılmaz.

## 8. Haklarınız

KVKK'nın 11. maddesi uyarınca Veri Sorumlusuna başvurarak:

- a) Kişisel verilerinizin işlenip işlenmediğini öğrenme,
- b) Kişisel verileriniz işlenmişse buna ilişkin bilgi talep etme,
- c) Kişisel verilerinizin işlenme amacını ve bunların amacına uygun kullanılıp kullanılmadığını öğrenme,
- ç) Yurt içinde veya yurt dışında kişisel verilerinizin aktarıldığı üçüncü kişileri bilme,
- d) Kişisel verilerinizin eksik veya yanlış işlenmiş olması hâlinde bunların düzeltilmesini isteme,
- e) KVKK'nın 7. maddesinde öngörülen şartlar çerçevesinde kişisel verilerinizin silinmesini veya yok edilmesini isteme,
- f) (d) ve (e) bentleri uyarınca yapılan işlemlerin, kişisel verilerinizin aktarıldığı üçüncü kişilere bildirilmesini isteme,
- g) İşlenen verilerin münhasıran otomatik sistemler vasıtasıyla analiz edilmesi suretiyle aleyhinize bir sonucun ortaya çıkmasına itiraz etme,
- ğ) Kişisel verilerinizin kanuna aykırı olarak işlenmesi sebebiyle zarara uğramanız hâlinde zararın giderilmesini talep etme

haklarına sahipsiniz. Açık rızanızı dilediğiniz zaman geri alabilirsiniz; bu durumda sorunuz ya da yorumunuz yayından kaldırılır ve silinir.

## 9. Başvuru

Taleplerinizi, Veri Sorumlusuna Başvuru Usul ve Esasları Hakkında Tebliğ'e uygun olarak info@kadirbasar.com adresine iletebilirsiniz. Soru-Cevap bölümündeki bir sorunuzla ya da yorumunuzla ilgili başvurularda, kimliğinizi doğrulayabilmemiz için takip bağlantısını da paylaşmanız gerekir; takip bağlantısı olmadan bir sorunun ya da yorumun kime ait olduğu tespit edilemez. Başvurunuz en geç otuz gün içinde ücretsiz olarak sonuçlandırılır.`;
