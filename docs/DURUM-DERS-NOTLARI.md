# Ders notları: durum kaydı

Bu dosya "Ders notları" işini yapan Claude oturumunun durum kaydıdır. İş `claude/exciting-darwin-sqy5ln` dalında
yürür. Her ara adımda bu dosya güncellenir ve dala gönderilir. Depo sahibi "devam" deyince iş buradan sürdürülür.
İş `main`'e teslim edilince bu dosya silinir; kalıcı bilgiler MIMARI, kılavuz ve kurulum kaydına geçer. `main`'deki
kopyası eski kalabilir, güncel hâli daldadır.

Bu sırada başka bir Claude hesabı `main`'de başka özellikler geliştirebilir (depo sahibinin 10 Aralık notu). Devam
etmeden önce `main`'i dala birleştirin (aşağıda "Devam ederken").

## İstek (depo sahibi, 10 Aralık 2026)

- Hocanın çok sayıda ders notu var, çoğu Word (docx) dosyası. Notlar siteye yüklenecek ama yalnız gösterilecek; indirme
  olmayacak.
- "Ders notları" bölümü menüde ve ana sayfada olacak. Ana sayfadaki Kendini Dene şeridi dikey olarak ikiye bölünecek:
  bir yanda Kendini Dene, öbür yanda Ders notları; düğmeler aynı tipte.
- Düğmeye basınca açılan sayfada iki yana açılmış bir spiral defter olacak. Notlar defterde, el yazısıyla yazılmış
  okunabilir notlar gibi görünecek. Telefonda iki sayfa büyük gelirse tek sayfa olabilir. Amaç görsellik katmak.
- Panelde ayrı bir menü olacak: kategori ve açıklama girilecek, notlar yapıştırılacak. Yapıştırılan metin defterde
  görünecek.
- Performansı bozmuyorsa sayfa çevirmede küçük bir animasyon olacak.

## Kararlar (depo sahibinin cevapları, 10 Aralık)

1. **Kopyalama da kapalı.** İndirme düğmesi ve indirilecek dosya yok. Metin fareyle seçilemez; sağ tık, Ctrl+C ve
   Ctrl+S işe yaramaz. Yazdırmak ya da PDF olarak kaydetmek isteyen yalnız "Ders notları yazdırılamaz" yazısını görür.
   Ekran görüntüsünün engellenemeyeceği depo sahibine söylendi.
2. **Defter hemen açılsın.** Ders notları sayfası açık defterle gelir. İlk sayfalar İçindekiler'dir: kategoriler,
   açıklamaları ve notların adları el yazısıyla. Nota dokununca defter o notun sayfasına geçer. Her notun kendi adresi
   olur, paylaşılabilir.
3. **Görsel ve tablo altyapısı kurulsun.** Depo sahibi notlarda neler olduğunu bilmiyor: "görsel olur, tablo olur,
   buna uygun altyapı kuralım".
4. **Google'da çıksın.** Panelden kapatılabilsin.

Aynı mesajda Kendini Dene için: "4- sınav bitene kadar saklansa öğrenci görse fena olmaz aslında." Bu zaten böyle:
öğrencinin yazdığı cevap kendi tarayıcısında kalır ve soruya dönünce "Senin cevabın" olarak görünür, "Baştan başla"
diyene kadar. Sunucuda saklanmaz (`src/client/quiz.ts`, `t` alanı). Depo sahibine bu söylenecek; başka bir şey
isterse ayrıca yapılır.

## Tasarım

Ayrıntıların kesinleşeni işlendikçe buraya yazılır.

- **Veri (göç `0007_ders_notlari.sql`):**
  - `note_categories`: ad, adres (slug), açıklama, sıra, sitede göster.
  - `notes`: kategori, başlık, adres, kısa açıklama, metin, sıra, yayında. Metin, temizlenmiş sınırlı bir HTML'dir.
  - Görseller `kadirbasar-media` kovasında `ders-notlari/` altında durur ve notun metnindeki `<img>` ile anılır.
    Depo ile veritabanı arasındaki kurallar `src/lib/storage.ts`'teki gibidir:
    - yüklenen görsel `reserve` ile işaretlenir;
    - not kaydedilince metinde geçen görseller aynı toplu işlemde `forget` ile işaretten çıkarılır;
    - metinden çıkan ya da silinen notun görselleri, başka bir notta geçmiyorsa silinmek üzere işaretlenir.
- **İzin verilen HTML:**
  - Öğeler: `p`, `br`, `h2`–`h4`, `strong`, `em`, `u`, `s`, `sub`, `sup`, `mark`, `span` (yalnız renk sınıfı), `ul`,
    `ol`, `li`, `blockquote`, `hr`, `table`, `thead`, `tbody`, `tr`, `th`, `td`, `img`.
  - Öznitelikler: yalnız `colspan`/`rowspan` (sayı), `img` için `src` (yalnız kendi görsel yolumuz), `alt`, `width`,
    `height`, renk sınıfı.
  - Sunucu kendi ayrıştırıcısıyla yeniden üretir: metin her zaman kaçışlanır, etiketler listeden kurulur, kapanmayan
    etiketler kapatılır. Panel de yapıştırılan Word HTML'ini tarayıcıda bu biçime çevirir: Word'ün sahte listelerini
    (`mso-list`) gerçek listeye, renkli yazıyı iki kalem rengine (kırmızı: `accent`, renkli: `ink600`), arka plan
    rengini fosforlu kaleme (`mark`), `h1`'i `h2`'ye çevirir.
- **Panel:**
  - Sol menüde "Ders notları" grubu: **Notlar** ve **Kategoriler** (Kendini Dene'deki gibi).
  - Notun metni için yeni bir alan türü: yapıştırılan Word metnini biçimiyle gösteren düzenleyici, araç çubuğu ve
    **Resim ekle** düğmesi. Resim tarayıcıda küçültülür, mevcut görsel yolu kullanılır.
  - Sonraki adım (2. evre): **Word dosyasından al**. Dosya tarayıcıda açılır, metin ve resimler alınır, dosyanın
    kendisi saklanmaz.
- **Site:**
  - `/ders-notlari`: açık defter, İçindekiler sayfaları.
  - `/ders-notlari/<not>`: o notun sayfaları. Masaüstünde iki sayfa, telefonda tek sayfa.
  - Sayfalama tarayıcıda CSS sütunlarıyla yapılır: metin sayfa boyunda sütunlara akar, her sütun bir sayfadır.
  - Sayfa çevirme 3B bir yaprak dönüşüyle olur; hareketi azaltma ayarı açıksa animasyon yoktur. Klavyede ← / →,
    telefonda kaydırma çalışır.
  - Defterin görüntüsü:
    - el yazısı yazı tipi (siteyle birlikte sunulur, Türkçe harfleri var);
    - çizgili kâğıt ve kenar çizgisi;
    - ortada spiral halkalar;
    - renkler tema değişkenlerinden.
  - Öğrenci için "Düz yazı" düğmesi olur: el yazısı okumakta zorlanan düz yazı tipine geçer.
  - JavaScript kapalıyken not tek uzun sayfa olarak okunur.
  - Kopyalama koruması:
    - `user-select: none`;
    - `copy`, `cut`, `contextmenu` ve `dragstart` olayları engellenir;
    - Ctrl/Cmd+S ve Ctrl/Cmd+P engellenir;
    - `@media print` yalnız uyarıyı gösterir.
  - Google: ayar açıkken sayfalar dizine girer ve site haritasında yer alır; kapalıyken `noindex` konur.
  - Menü ve ana sayfa şeridi, sitede görünen bir kategoride yayında not varken görünür (Kendini Dene'deki gibi).
  - Ana sayfa şeridi masaüstünde yan yana iki yarımdır, telefonda alt alta. Tek bölüm varsa o tam genişlikte görünür.
- **Ayarlar:**
  - **Sayfa metinleri → Ders notları**: başlık, giriş, İçindekiler, düğme yazıları, yazdırma uyarısı, "Google'da
    görünsün".
  - Ana sayfa şeridinin yazıları **Sayfa metinleri → Ana sayfa**'da, Kendini Dene'ninkilerin yanında.
- **KVKK:** kişisel veri toplanmıyor, metin değişmez.

## Yapılacaklar

- [x] Depo sahibine sorular (4 karar yukarıda)
- [x] Diğer Claude hesabı için devir talimatı (sohbette verildi)
- [x] Yazı tipi: **Kalam** (`@fontsource/kalam`, 400 ve 700; latin ve latin-ext, toplam ~68 KB). Altı aday
      (Playpen Sans, Caveat, Kalam, Patrick Hand, Shantell Sans, Mali) Türkçe örnek metinle karşılaştırıldı; kalem
      yazısına en çok benzeyen ve uzun metinde okunaklı kalan Kalam.
- [x] Göç `0007_ders_notlari.sql`, ortak kurallar (`src/shared/notes.ts`), HTML temizleyici ve birim testleri
      (`test/unit/notes.test.ts`, 24 test). D1'in 300 KB'lık bağlı parametreyi kabul ettiği canlıda salt okunur bir
      sorguyla denendi (`SELECT length(?)`). Metin sınırı 100.000 karakter: ücretsiz planda istek başına işlemci süresi
      10 ms, 300.000 karakteri temizlemek 10 ms'yi aşıyor (ölçüldü), 100.000 karakter yaklaşık 3 ms.
- [x] Veri sorguları (`src/data/notes.ts`), sayfalar (`src/routes/notes.tsx`, `src/views/public/notes.tsx`), site
      haritası, `noindex` (not yokken ya da "Google'da görünsün" kapalıyken)
- [x] Defter görünümü (`src/styles/site.css`, "Ders notları") ve sayfalama ile çevirme betiği
      (`src/client/notebook.ts`). Yerelde masaüstünde, telefonda, düz yazıda ve betik kapalıyken gözle denendi.
- [x] Kopyalama ve yazdırma koruması (yerelde denendi: kopyalama, sağ tık, Ctrl+S engelli; yazdırınca yalnız uyarı)
- [x] Menüde "Ders Notları" (yayında not varken), ayarların şeması (`src/lib/settings.ts`: `notes` ve `home`'daki üç
      şerit alanı)
- [x] Ana sayfada ikiye bölünmüş şerit (masaüstünde yan yana, başlık, yazı ve düğme aynı hizada; telefonda alt alta);
      panelde **Sayfa metinleri → Ders notları** formu ve ana sayfa formundaki üç alan (`src/admin/settings-forms.ts`)
- [x] Yedi bağlantılı menü (Kendini Dene ve Ders Notları ikisi birden açık): 1121 px'ten genişte yazı biraz küçülür,
      961–1120 px'te menü açılır menüdür (`site-header--crowded`). Önceden 1440 px'te bile "Soru sor" düğmesi iki
      satıra kırılıyordu.
- [x] Önbellek silmeye üst sınır: bir istekte en çok 30 sayfa (`PURGE_LIMIT`, ücretsiz planda istek başına 50 Cache API
      çağrısı). Not sayısı çok olunca sınırı aşan sayfalar 120 sn içinde kendiliğinden yenilenir.
- [ ] Panel: kategoriler, notlar, metin düzenleyici (Word'den yapıştırma), resim ekleme, önbellek silme
- [x] Yerel demo verisi: `seed/ders-notlari.json` (3 kategori, 4 özgün not: tablo, liste, fosforlu kalem, alıntı,
      ara çizgi) ve `seed/media/ders-notlari/paragraf-yapisi.png` (demo için çizilen şema); `scripts/seed.mjs`
      `seedNotes`
- [ ] Testler: birim (temizleyici, Word dönüştürücü), entegrasyon (sayfalar, panel, görsel), e2e (sayfalama,
      çevirme, telefon, kopyalama, yazdırma, şerit hizası). Yazılanlar: `test/unit/notes.test.ts` (temizleyici ve
      formlar), `test/integration/notes.test.ts` (menü, şerit, sayfalar, 404, Google ayarı, site haritası, önbellek),
      `test/integration/page-cache.test.ts` (silme sınırı), `test/e2e/ders-notlari.spec.ts` (şerit hizası, yedi
      bağlantılı menü). Eksik: panel, Word dönüştürücü, defterin e2e'si (sayfalama, çevirme, kopyalama, yazdırma).
- [ ] Belgeler: kılavuz (Ders notları bölümü), MIMARI, README, CLAUDE.md
- [ ] Ekran görüntüleri (masaüstü ve telefon), denetimlerin hepsi, teslim:
  1. canlıya göç `0007`;
  2. `main`'e gönderim;
  3. canlı denetimi;
  4. kurulum kaydının güncellenmesi.
- [ ] 2. evre: **Word dosyasından al**

## Nerede kaldım

10 Aralık 2026, gece: herkese açık sayfalar, defter, ana sayfa şeridi, menü ve Sayfa metinleri formları bitti
(yerelde `npm run db:reset` sonrası `/` ve `/ders-notlari`). Derleme, Biome, üç tip denetimi ve Vitest (405 test)
geçiyor; e2e'de yalnız yeni ve değişen menü/şerit testleri çalıştırıldı (geçti). Sırada: panel (kaynaklar, metin
düzenleyicisi, resim ekleme).

Defterin nasıl çalıştığı (kalıcı belgelere, MIMARI'ye geçecek):

- Sayfalama: `.notebook__flow` tek sütunlu, sayfa boyunda bir CSS çok sütun kutusudur; içerik sağa doğru yeni
  sütunlara taşar, her sütun bir sayfadır. Her sayfa yuvası (sol, sağ, çevrilen yaprağın iki yüzü) metnin bir
  kopyasını taşır ve `scrollLeft` ile kendi sütununu gösterir. Sayfa sayısı, metnin sonuna eklenen
  `.notebook__tail` öğesinin (kendinden önce sütun kırar) konumundan okunur.
- Çizgi hizası: satır aralığı (`--nb-line`) her yerde aynıdır; başlık, liste, tablo boşlukları çizgi katıdır. Tablo
  kenarları gölgeyle çizilir (yer kaplamaz). Görselin yüksekliğini betik çizgi katına yuvarlar (`data-satir`, en çok
  yarım sayfa); sığmayan geniş tabloyu sıkıştırır (`data-sik`). Satır içi stil yoktur.
- Çevirme: Web Animations ile 3B yaprak (`.notebook__leaf`); masaüstünde sağ sayfa sola döner, telefonda sayfa
  spiralden kalkıp gider. Hareketi azaltma ayarında animasyon yoktur.

## Devam ederken

1. `git fetch origin main`, sonra `git merge --no-edit origin/main` (diğer hesap `main`'de çalışmış olabilir).
2. `main`'de `0007` numaralı bir göç varsa bu işin göçünü sıradaki numaraya taşıyın. Bu işin göçü canlıya
   uygulanmadı.
3. Bu dosyada "Yapılacaklar" listesinde ilk işaretsiz maddeden devam edin. Yarım kalan bir iş varsa "Nerede kaldım"
   bölümüne yazılıdır.
