// KVKK aydınlatma metninin varsayılanı. Yönetim panelinden değiştirilebilir. Metin bir hukukçuya
// gözden geçirtilmelidir (docs/YAYINA-ALMA.md). Metin değişirse src/shared/limits.ts içindeki
// CONSENT_VERSION da güncellenir.
export const DEFAULT_KVKK_MD = `Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun ("KVKK") 10. maddesi ile Aydınlatma Yükümlülüğünün Yerine Getirilmesinde Uyulacak Usul ve Esaslar Hakkında Tebliğ uyarınca, kadirbasar.com internet sitesini ziyaret eden, sitede soru soran veya iletişim formunu kullanan kişileri bilgilendirmek amacıyla hazırlanmıştır.

## 1. Veri sorumlusu

Kişisel verileriniz, veri sorumlusu sıfatıyla Kadir Başar ("Veri Sorumlusu") tarafından işlenmektedir. Veri Sorumlusuna info@kadirbasar.com adresinden ulaşabilirsiniz.

## 2. İşlenen kişisel veriler

**Soru-Cevap bölümünde** soru sorarken:

- Sorunuzun metni, seçtiğiniz sınav, konu ve kitap/sayfa bilgisi.
- Paylaşmanız hâlinde takma adınız. Adınız, soyadınız veya telefon numaranız istenmez.
- Eklemeniz hâlinde sorunuzun fotoğrafları. Fotoğraflardaki konum, cihaz ve çekim zamanı gibi gömülü bilgiler (EXIF/üst veri) fotoğraf sunucuya kaydedilmeden önce silinir.
- Paylaşmanız hâlinde, yalnız sorunuz cevaplandığında size haber verilmesi için e-posta adresiniz.
- Formu gönderirken verdiğiniz açık rızaya ilişkin kayıt.

**İletişim formunda:** adınız ve soyadınız, e-posta adresiniz, paylaşmanız hâlinde telefon numaranız, mesajınızın içeriği ve açık rızanıza ilişkin kayıt.

**Soruları oylarken:** verdiğiniz oy (beğendim ya da beğenmedim).

**İşlem güvenliği bilgisi:** formları gönderdiğinizde veya bir soruyu oyladığınızda, kötüye kullanımı önlemek için IP adresiniz ve tarayıcınıza verilen rastgele bir cihaz kimliği. Bu bilgiler açık hâliyle saklanmaz; yalnız geri çevrilemeyen bir özetleri (HMAC) tutulur.

Mesajınızda veya sorunuzda sağlık, din, siyasi düşünce gibi özel nitelikli kişisel verilerinize ve başkalarına ait kişisel verilere yer vermemeniz rica olunur.

## 3. İşleme amaçları ve hukuki sebepler

- **Sorunuzu almak, cevaplamak ve cevabı size göstermek.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Sorunuzun ve cevabının, takma adınız ve seçerseniz fotoğraflarınızla birlikte sitede yayınlanması.** Hukuki sebep: açık rızanız (KVKK m.5/1). Yayın öncesinde soru metniniz kişisel bilgilerden arındırılacak biçimde düzenlenebilir.
- **Sorunuz cevaplandığında size e-posta ile haber verilmesi.** Hukuki sebep: açık rızanız (KVKK m.5/1).
- **İletişim formundaki mesajınızı almak ve size yanıt vermek.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f); mesajınız bir iş veya hizmet talebine ilişkinse bir sözleşmenin kurulması veya ifasıyla doğrudan ilgili olması (KVKK m.5/2-c).
- **Formların otomatik (bot) ve istenmeyen gönderimlere karşı korunması, kişi başına soru sınırının uygulanması.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Soru-cevapların ziyaretçi oylarıyla değerlendirilmesi; bir soruya aynı cihazdan birden çok oy verilmesinin ve toplu sahte oyların önlenmesi.** Hukuki sebep: Veri Sorumlusunun meşru menfaati (KVKK m.5/2-f).
- **Olası uyuşmazlıklarda bir hakkın tesisi, kullanılması veya korunması.** Hukuki sebep: KVKK m.5/2-e.
- **Yetkili kamu kurum ve kuruluşlarının hukuka uygun taleplerinin karşılanması.** Hukuki sebep: Veri Sorumlusunun hukuki yükümlülüğünü yerine getirebilmesi için zorunlu olması (KVKK m.5/2-ç).

## 4. Toplama yöntemi

Kişisel verileriniz, sitedeki soru ve iletişim formlarını doldurup göndermeniz ve soruları oylamanız yoluyla elektronik ortamda toplanır. İşlem güvenliği bilgileri, formu gönderdiğinizde veya oy verdiğinizde otomatik yollarla toplanır.

## 5. Aktarım ve yurt dışına aktarım

Site ve verileri, Cloudflare, Inc. (ABD) altyapısında barındırılır: sitenin sunulması, veritabanı ve dosya depolama, e-posta yönlendirme ve gönderimi, ziyaretçi istatistikleri ile formları otomatik gönderimlere karşı koruyan Cloudflare Turnstile hizmeti bu altyapı üzerinden çalışır. Size ve Veri Sorumlusuna gönderilen bildirim e-postaları, alıcının kullandığı e-posta hizmet sağlayıcısına (ör. Google) ulaşır. Bu hizmet sağlayıcıların sunucuları yurt dışındadır.

Bu aktarım, formları gönderirken vereceğiniz açık rızaya dayanır (KVKK m.9/6-a). Açık rıza vermediğiniz sürece formlar gönderilmez. Soruları oylarken oluşan bilgiler (oy ve yalnız geri çevrilemeyen özetlerden ibaret işlem güvenliği bilgileri) de bu altyapıda saklanır.

Muhtemel riskler: Verilerinizin aktarıldığı ülkelerde Türkiye'dekiyle aynı düzeyde bir kişisel veri koruması bulunmayabilir; bu ülkelerin yetkili makamları kendi mevzuatları uyarınca verilere erişebilir ve haklarınızı bu ülkelerde kullanmanız güçleşebilir.

Kişisel verileriniz ayrıca, hukuki bir yükümlülük bulunması hâlinde ve talep edilenle sınırlı olarak yetkili kamu kurum ve kuruluşları ile yargı mercilerine aktarılabilir.

## 6. Saklama süresi

- Cevap bekleyen sorular en geç 1 yıl sonra silinir.
- Yayınlanan sorular yayında kaldıkları sürece saklanır. Sorunuzu, size verilen takip bağlantısından istediğiniz an kendiniz silebilirsiniz.
- Bildirim için verdiğiniz e-posta adresi şifreli olarak saklanır ve bildirim gönderildiği anda silinir.
- İletişim formu mesajları en geç 2 yıl sonra silinir.
- IP adresi ve cihaz kimliği özetleri, oy kayıtları dahil, 30 gün sonra silinir. Soruların toplam oy sayıları kimseyle ilişkilendirilmeden saklanır.

Süresi dolan veriler, her gün çalışan otomatik bir görevle silinir.

## 7. Çerezler, istatistik ve dış içerikler

Site, yalnız işleyiş için zorunlu çerezler kullanır: soru gönderdiğinizde veya bir soruyu oyladığınızda, kişi başına soru sınırını uygulamak ve bir soruya aynı cihazdan tek oy verilmesini sağlamak için tarayıcınıza rastgele bir cihaz kimliği yazılır. Verdiğiniz oylar, düğmelerde gösterilebilmesi için ayrıca yalnız tarayıcınızda saklanır. Reklam veya izleme çerezi kullanılmaz.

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

haklarına sahipsiniz. Açık rızanızı dilediğiniz zaman geri alabilirsiniz; bu durumda sorunuz yayından kaldırılır ve silinir.

## 9. Başvuru

Taleplerinizi, Veri Sorumlusuna Başvuru Usul ve Esasları Hakkında Tebliğ'e uygun olarak info@kadirbasar.com adresine iletebilirsiniz. Soru-Cevap bölümündeki bir sorunuzla ilgili başvurularda, kimliğinizi doğrulayabilmemiz için sorunuzun takip bağlantısını da paylaşmanız gerekir; takip bağlantısı olmadan bir sorunun kime ait olduğu tespit edilemez. Başvurunuz en geç otuz gün içinde ücretsiz olarak sonuçlandırılır.`;
