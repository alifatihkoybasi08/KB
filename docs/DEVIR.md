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

Durum: başlanmadı.

1. Oyu değiştirmeye ve geri almaya da sınır (bağlantı ve cihaz başına) ve sayfaların önbellekten silinmesinin
   seyreltilmesi (`src/services/votes.ts`). Bugün yalnız yeni oy sınırlı.
2. Ziyaretçi fotoğraflarına (soru ve yorum) ayrı bir depolama payı ve site geneli günlük bayt sınırı. Hocanın video ve
   ses yüklemesi ziyaretçi fotoğrafları yüzünden reddedilmemeli. Paneldeki depolama göstergesi (**Öğrenciler → Cevap
   dosyaları**) ziyaretçi fotoğraflarını ayrı gösterir (`storageUsage`, `src/services/videos.ts`).
   Göç gerekip gerekmediği tasarıma bağlı; gerekirse sıradaki boş numara.

## Faz 4: İşletim (kod değil; çoğu depo sahibinin kararı)

Durum: başlanmadı.

- Olay müdahale kontrol listeleri: yönetici Google hesabı, GitHub hesabı, `HASH_SECRET`, Cloudflare hesabı ele
  geçirilirse ne yapılır; KVKK'daki 72 saatlik ihlal bildirimi. Yarım sayfalık listeler (`docs/OLAY-MUDAHALE.md`).
- Canlıda Workers Logs açık mı (panelden bakılır; kapalıysa `wrangler.jsonc` → `env.production.observability`).
- Workers Builds günlüğünde npm sürümü.
- Depo sahibinin kararları: `HASH_SECRET`'in çevrimdışı kopyası (bugünkü karar: kopya yok); Workers Builds'e test
  kapısı; GitHub'da `main` için silme ve zorla gönderme kapalı kuralı ve hesabın iki adımlı doğrulaması; deponun gizliye
  alınması; DMARC'ın sıkılaştırılması (önce raporla izleme, sonra `quarantine`); Cloudflare'de hız sınırı kuralı; DNSSEC
  DS kaydı (kurulum kaydında "DNSSEC"); CAA kaydı; kurulum token'ının silinmesi ve Cloudflare girişinin devri (kurulum
  kaydında "Kapanışta yapılacaklar"); KVKK metninin hukukçuya okutulması.

## Nerede kalındı

- 13 Aralık: değerlendirme yapıldı, bu plan yazıldı. Faz 1 ve Faz 2 canlıya alındı. Sırada Faz 3.
