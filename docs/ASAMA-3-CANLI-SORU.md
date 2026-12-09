# Aşama 3: Canlı soru (devir belgesi)

Bu belge, canlı yayın özelliğinin üçüncü aşamasını yapacak Claude Code oturumu içindir. Birinci aşama (yayın
planlama, ana sayfa geri sayımı, yayın sayfası) `main` dalında ve canlıda. İkinci aşama (site içi canlı sohbet)
bitti; `main`'e gönderilip gönderilmediğinin nasıl denetleneceği 2. bölümün ilk maddesinde. Üçüncü aşamayı başka bir
oturum yapacak. Bu belge o oturumun bilmesi gerekenleri tek yerde toplar.

Aşama 3 bitince bu belge silinir. Kalıcı bilgiler o zamana kadar `docs/MIMARI.md`, `docs/KULLANIM-KILAVUZU.md`
ve `docs/YAYINA-ALMA.md` dosyalarına geçmiş olmalıdır. `CLAUDE.md`'deki "Açık işler" bölümünde bu belgeyi
gösteren madde de kaldırılır.

## 1. İstek

Depo sahibinin özgün isteği aşağıda, sözcüğü sözcüğüne veriliyor (üç aşamalı isteğin bu aşamayı ilgilendiren
bölümleri).

> **AŞAMA 3: Canlı soru**
>
> 1. Yönetici panelde şıklı (2-5 şık, isteğe bağlı doğru şık) ya da açık uçlu soru hazırlar. Soruyu yayından
>    önce ya da yayın sırasında yayınlar ve kapatır.
> 2. İzleyici soruyu yayın sayfasında görür ve cihaz başına bir kez cevaplar.
> 3. Açık uçlu cevaplar sohbet moduna göre işlenir:
>    - Herkese Açık: filtreden geçince sohbette görünür.
>    - Onaylı: onay kuyruğuna gider.
>    - Sadece yönetici ve Yorum kapalı: sohbete düşmez, yalnız panelde görünür.
> 4. Şıklı sorularda varsayılan (depo sahibi değiştirebilir): Tek tek cevaplar sohbete düşmez. Toplu sonuç
>    (yüzdeler) en çok saniyede bir güncellenir. Yönetici soruyu kapatınca doğru şık işaretlenir.
> 5. 1000 kişinin aynı anda cevapladığı senaryoyu yük testine ekle. Sonuç yayını saniyede bir ile sınırlı kalsın.

Aşama 2'nin saklama maddesi bu aşamayı da bağlar:

> Saklama: Sohbet ve soruyla ilgili hiçbir kişisel veri 24 saatten uzun tutulmaz. Buna takma adlar, mesajlar,
> onay kuyruğu, cihaz ve IP özetleri, engellemeler ve kişi başı cevaplar dahildir. Silmenin çalıştığı testle
> doğrulanır. KVKK metni ve kılavuz buna göre güncellenir.

Bütün aşamalar için konan kurallar:

> - `CLAUDE.md`'deki bütün kurallar geçerli:
>   - Arayüz, belge ve commit mesajları Türkçe olur.
>   - Teslim doğrudan `main` dalına yapılır, PR açılmaz.
>   - Her teslimden önce bütün denetimler geçer: derleme, Biome, üç tip denetimi, Vitest, Playwright (masaüstü ve
>     telefon).
>   - Görünüşü etkileyen her değişiklik gerçek tarayıcıda gözle kontrol edilir; ekran görüntüleri numaralı ve
>     `deviceScaleFactor: 2` ile alınır.
>   - Sitede görünen her metin panelden düzenlenebilir olur ve `docs/KULLANIM-KILAVUZU.md` güncellenir.
>   - Sıkı CSP korunur; renkler yalnız tema değişkenlerinden gelir.
>   - Veritabanı değişikliği yeni bir göç dosyasıyla yapılır; toplu işlem, sürüm koşulu (409) ve `purgePages`
>     kuralları uygulanır.
>   - Her değişikliğe test eklenir.
> - Canlıya alma (deploy) yapma, gizli değer yazma.
> - İşe başlamadan bütün denetimleri bir kez çalıştır. Önceden kırık bir şey varsa raporla.
> - Aşağıdaki kararlar ve varsayılanlar dışında belirsizlik çıkarsa varsayım yapma, depo sahibine sor.

> **TESLİM VE RAPOR (her aşamada)**
>
> - Aşama bitince bütün denetimler geçmeli. Sonra `main`'e gönder ve önizlemeyi `scripts/onizleme/README.md`'ye
>   göre güncelle. Bu ortamdan önizleme deposuna erişim yoksa bunu raporda açıkça yaz.
> - Raporu Türkçe ve numaralı ver: yapılanlar, numaralı ekran görüntüleri (masaüstü ve telefon), yük testi
>   rakamları ve varsayılan olarak verdiğin kararlar.

**İstek yazıldıktan sonra değişenler.** İstek, site canlıya alınmadan önce yazıldı. O zamandan beri:

- **`main` canlıdır.** Site 9 Aralık 2026'dan beri <https://kadirbasar.com>'da yayında. `main` dalına her gönderim
  Workers Builds ile canlıya yayınlanır (`CLAUDE.md`, 7. kural). Bu yüzden istekteki "`main`'e gönder" kuralı ile
  "Canlıya alma yapma" kuralı artık çelişir. Çözüm: `main`'e göndermeden önce depo sahibinden açık onay al, o zamana
  kadar çalışma dalında kal. Başka dallar derlenmez; onlara gönderim güvenlidir. 2. aşamada da böyle yapıldı.
- **D1 göçü canlıya elle ve koddan önce uygulanır.** Yayın, göç uygulamaz. Yeni göç, onu kullanan kod `main`'e
  gönderilmeden önce canlı veritabanına uygulanır:
  `npx wrangler d1 migrations apply DB --remote --env production`. Arada eski kod yeni şemayla çalışır, bu yüzden göç
  eski kodu bozmamalı. Yeni tablo eklemek güvenlidir. Canlı veritabanına göç de canlıya yapılan bir değişikliktir ve
  `main` gönderimiyle aynı onaya bağlıdır. Bu oturumda Cloudflare yetkisi yoksa komutu depo sahibi kendi terminalinde
  çalıştırır.
- **Canlıdaki KVKK metni panelden değişir.** Canlıdaki metin veritabanında durur; kurulumda kaydedildi.
  `src/content/kvkk.ts`'teki varsayılan metne yapılan değişiklik canlıya geçmez. Ayrıntı 4.6'da.
- **Önizleme geçicidir.** Önizlemenin kaldırılması önerildi; depo sahibinin onayı bekleniyor (`CLAUDE.md`, "Açık
  işler"). Önizleme hâlâ yayındaysa güncellenir.

Arka plandaki kararlar: Site Cloudflare Workers ücretsiz planında çalışıyor. Sohbet bu yüzden Durable Objects ve
WebSocket ile kuruldu, sorgulama (polling) kullanılmadı. Ücretsiz planda yalnız SQLite tabanlı Durable Object
sınıfları kullanılabilir. Gelen WebSocket mesajları 20'de 1 istek sayılır ve her çağrıya 10 ms işlemci süresi
düşer. Ayrıntılar ve kaynaklar: `docs/YAYINA-ALMA.md`, "Canlı sohbet ve ücretsiz plan".

## 2. Başlamadan

1. **2. aşama nerede?** 2. aşama `claude/intelligent-cori-ilevox` dalında bitti. `main`'e gönderilmesi, yani
   canlıya yayınlanması, depo sahibinin onayını bekliyordu. Denetim için önce `git fetch origin main` çalıştır, sonra
   `git cat-file -e origin/main:src/chat/room.ts` komutuna bak. Komut hatasız biterse 2. aşama `main`'dedir ve oradan
   başlanır. Hata verirse 3. aşamaya başlamadan depo sahibine sor: 3. aşama 2. aşama dalının üstüne mi kurulacak, yoksa
   önce 2. aşama mı yayınlanacak? 3. aşama 2. aşamanın üstüne kurulur.
2. `CLAUDE.md`'yi, `README.md`'yi ve `docs/MIMARI.md`'nin "Canlı sohbet" bölümünü oku. Canlı kurulumun ayarları
   `docs/KURULUM-KAYDI.md`'dedir.
3. Bütün denetimleri bir kez çalıştır (komutlar `CLAUDE.md`'de). npm 10 kuruluysa `npm run …` komutları
   `EBADDEVENGINES` ile durur; araçları doğrudan çalıştır ya da `npm install -g npm@11` yap. Kırık bir şey varsa
   raporla.
4. **Önizleme.** Önizleme hâlâ yayındaysa onu güncellemek için site deposuna (alifatihkoybasi.com) da erişim gerekir.
   Erişim yoksa bunu raporda yaz. Bazı bulut oturumları bu depoya ve video kapaklarının sunucusuna (`i.ytimg.com`)
   erişemedi (`CLAUDE.md`, "Önizleme geçicidir").
5. Aşağıdaki 5. bölümdeki soruları işe başlarken depo sahibine tek seferde sor. Cevap beklerken sorulardan
   etkilenmeyen işlere (göç, oda, yük testi) başlayabilirsin. Canlıya dokunan iki iş teslimde, raporla birlikte
   onaya sunulur: canlı veritabanına göç ve `main`'e gönderim.

## 3. Şu anki yapı

| Parça                         | Dosyalar                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Yayın kaydı (D1)              | `migrations/0003_live_streams.sql`: `live_streams` (sohbet modu `chat_mode`, yavaş mod, durum, `updated_at` sürümü). Yeni göç `0004_…` olur.                                   |
| Yayın verisi ve durumu        | `src/data/live.ts`, `src/services/live.ts` (YouTube durumu, yayının bitmesi), `src/shared/live.ts` (modlar ve adları: `CHAT_MODE_LABELS`, `effectiveStatus`)                   |
| Panel: yayınlar               | `src/admin/resources.ts` (yayın kaydı formu), `src/views/admin/live.tsx`, `src/routes/admin/content.tsx`                                                                       |
| Panel: Canlı sohbet ekranı    | `src/routes/admin/chat.tsx` (yollar `/yonetim/canli-sohbet/<yayın>/…`), `src/views/admin/chat.tsx`, `src/client/moderation.ts`                                                 |
| Bağlantı ve katılım (Worker)  | `src/routes/chat.ts` (WebSocket ve `/api/canli-yayin/sohbet/katil`), `src/lib/chat-ticket.ts` (imzalı bilet), `src/services/chat.ts` (`chatRoom`, `refreshChatRooms`)          |
| Sohbet odası (Durable Object) | `src/chat/room.ts`                                                                                                                                                             |
| Ortak kurallar ve çerçeveler  | `src/shared/chat.ts` (çerçeve türleri, `parseClientFrame`, `parseServerFrame`, hata yazıları), `src/shared/limits.ts` (`LIMITS.chat`), `src/shared/content-filter.ts`          |
| Yayın sayfası                 | `src/views/public/live.tsx`, `src/views/public/chat.tsx` (sohbet iskeleti), `src/client/chat.ts` (bağlantının sahibi), `src/client/live-events.ts` (sayaçla haberleşme)        |
| Metinler ve ayarlar           | `src/admin/settings-forms.ts`: "Canlı sohbet" (`chat`, Sayfa metinleri → Canlı sohbet), "Yasaklı kelimeler" (`moderation`); varsayılanlar `src/lib/settings.ts`                |
| Testler                       | `test/unit/chat.test.ts`, `test/integration/chat.test.ts` (`TestSocket` ve yardımcılar), `test/e2e/sohbet.spec.ts` (`newViewer`, `join`, `write`, `openModeration`, `setMode`) |
| Yük testi                     | `scripts/sohbet-yuk-testi.mjs` (CI'ya girmez)                                                                                                                                  |
| Önizleme                      | `scripts/onizleme/crawl.mjs` (`stubChat`: sohbetin yerine not), `scripts/onizleme/verify.mjs`                                                                                  |
| Canlı ortamın ayarları        | `wrangler.jsonc` (bağlar ve Durable Object göçleri hem üst düzeyde hem `env.production` altında; tutarlılığını `test/unit/config.test.ts` denetler), `docs/KURULUM-KAYDI.md`   |

Sohbet odasının bilinmesi gerekenleri (`src/chat/room.ts` başındaki açıklama daha ayrıntılıdır):

- **Oda.** Her yayının bir odası vardır, adı `yayin-<numara>`dır. Worker odaya `chatRoom(env, id)` ile ulaşır ve
  RPC ile çağırır (`snapshot`, `adminPost`, `approve`, `reject`, `remove`, `block`, `unblock`, `clear`,
  `refresh`). Panelde yayının kaydı değişince `refreshChatRooms` odayı uyarır. Oda ayarları D1'den yeniden okur
  (`readConfig`), değişeni bağlı herkese bildirir (`announce`). Uyarı gelmese de ayarlar en çok bir dakikada bir
  yeniden okunur.
- **Bağlantılar.** Bağlantılar Hibernation API ile kabul edilir. Etiketler `viewer`, `admin`, `d:<cihaz özeti>`
  ve `i:<IP özeti>`dir. Bağlantının eki (`Attachment`: yayın, rol, cihaz, açılış anı) uykudan sonra da durur.
  Yönetici bağlantısı yalnız dinler. Yönetici işlemleri panelden, CSRF korumalı formlarla gelir.
- **Gönderim.** Bir çerçeve bir kez `JSON.stringify` edilir. `sendTo(etiket, çerçeve)` aynı metni o etiketli
  bütün bağlantılara gönderir. Bir çağrıda en çok `LIMITS.chat.fanoutPerCall` (400) bağlantıya gönderilir;
  kalanı odanın kendine yaptığı `drain()` çağrılarıyla gider. Sıra korunur. Tek bir bağlantıya cevap `reply()`
  ile doğrudan gider. Yeni toplu gönderimler mutlaka `sendTo`/`deliver` yolundan geçmeli, döngüyle tek tek
  `ws.send` yapılmamalı.
- **Yazma.** Birbirine bağlı yazmalar `this.ctx.storage.transactionSync` içinde yapılır. Yazma başarısız olursa
  (ör. ücretsiz planın günlük yazma sınırı dolduysa) izleyiciye `busy` hatası gider ve yarım kayıt kalmaz.
  Testi: `test/integration/chat.test.ts`, "yazma hatası".
- **Saklama.** Kişisel veri yazılınca `ensureAlarm` silme zamanlayıcısını kurar. `purge` yaşı 23 saat 45 dakikayı
  geçenleri siler. Hiç veri ve bağlantı kalmayınca odanın bütün depolaması silinir. Yeni bir tablo eklenirse
  `purge` içindeki silmeye ve "en eski kayıt" sorgusuna da eklenmeli.
- **Şema.** Odanın tabloları `ensureSchema` içinde `CREATE TABLE IF NOT EXISTS` ile kurulur. Odaya yeni tablo eklemek
  için Durable Object göçü gerekmez; tabloyu `ensureSchema`'ya yazmak yeter. Var olan bir tabloya sütun eklemek ise
  dikkat ister. Oda boşalana kadar eski tablo durur ve `CREATE TABLE IF NOT EXISTS` ona sütun eklemez. Bu durumda
  sütun `PRAGMA table_info` ile denetlenir, yoksa `ALTER TABLE … ADD COLUMN` ile eklenir. Ya da veri yeni bir tabloya
  yazılır.
- **Bellek.** Sık okunanlar bellekte tutulur (son mesajlar ve hazır JSON'u, engeller, kuyruk uzunluğu). Oda
  uykudan uyanınca bunlar SQLite'tan yeniden kurulur.
- **İzleyicinin kimliği.** Cihaz, rastgele cihaz çerezinin HMAC özetidir (soru oylarındakiyle aynı çerez,
  `DEVICE_COOKIE`). Çerez ilk sohbet katılımında yazılır. Katılım: takma ad, Turnstile, ardından imzalı ve kısa
  ömürlü bir bilet; bilet bağlantıdan odaya gönderilir.
- **Tarayıcı.** Sayfada tek bir sohbet bağlantısı vardır ve `src/client/chat.ts`'tedir. Bağlantı koparsa artan
  aralıklarla yeniden açılır. Oda yeniden bağlananlara `hello` ve son mesajları gönderir. Sayaçla haberleşme
  `src/client/live-events.ts`'teki olaylarla yapılır. Sayfa kenar önbelleğinde 120 saniye kalır; bu yüzden
  iskelette kişiye özel bilgi yoktur.

## 4. Önerilen tasarım

Bu bölüm teknik bir öneridir, depo sahibinin kararı değildir. Gerekçesi Aşama 2'de ölçülenlerdir. Değiştirirsen
nedenini raporda yaz.

### 4.1 Veri

- **Soru D1'de durur** (yeni göç, ör. `migrations/0004_live_questions.sql`). Soru kişisel veri değildir, yöneticinin
  içeriğidir. Alanlar: yayın (`live_streams`'e bağlı, yayın silinince silinir), tür (şıklı / açık uçlu), soru
  metni, şıklar (2–5), isteğe bağlı doğru şık, durum (taslak / yayında / kapandı), açılış ve kapanış anı, sürüm
  (`updated_at`, panelde 409 koşulu için). Bir de kapanınca yazılan toplu sonuç (şık başına sayı) olur.
- **Kişi başı cevaplar odada (SQLite) durur.** Bunlar kişisel veridir: 24 saat dolmadan silinir. Tablo örneği:
  `answers (question_id, device, choice, body, nick, created_at, PRIMARY KEY (question_id, device))` ve
  `created_at` dizini. Birincil anahtar "cihaz başına bir kez" kuralını veritabanında da güvenceye alır. Açık uçlu
  cevap sohbete mesaj olarak düşüyorsa mesaj zaten `messages` tablosundadır.
- **Toplu sonuç kişisel veri değildir.** Soru kapanınca D1'e yazılabilir. Böylece kişi başı cevaplar silindikten
  sonra da panel sonucu gösterir.
- **Göç canlıyla uyumlu olmalı.** `main`'deki son göç `0003_live_streams.sql`dir. 2. aşama göç eklemedi, yeni göç
  `0004` olur. Göç canlıya koddan önce uygulanır (1. bölüm, "İstek yazıldıktan sonra değişenler"). Bu yüzden yalnız
  ekleme yapar: yeni tablo kurar, var olan tabloları değiştirmez. Arada çalışan 2. aşama kodu yeni tabloyu görmez.

### 4.2 Oda

- **Ayarlar.** `readConfig` aynı `batch` içinde yayının açık sorusunu da okusun. Panel soruyu yayınlayınca ya da
  kapatınca `refreshChatRooms` odayı uyarır. Oda yeni soruyu herkese bildirir (bkz. `announce`).
- **Çerçeveler.** `src/shared/chat.ts`'e yeni sunucu çerçeveleri eklenir: soru, sonuç, kapanış. İzleyiciden
  gelen yeni bir çerçeve de eklenir: cevap (`c` istemci kimliğiyle, `ack` ve `error` mevcut düzende).
  `parseClientFrame` ve `parseServerFrame` genişletilir ve birim testleri yazılır. Kısa alan adları bilinçlidir:
  aynı metin bin bağlantıya gider.
- **Doğru şık sızmamalı.** Soru açıkken doğru şık izleyiciye giden hiçbir çerçevede (ne `hello` ne soru çerçevesi)
  ve sayfanın HTML'inde bulunmamalı. Yalnız kapanış çerçevesiyle gider. Bunun testi yazılır.
- **`hello`.** Açık soruyu ve bu cihazın verdiği cevabı da taşısın. Bağlantı kopup geri gelen ya da sayfayı
  yenileyen izleyici "cevabın alındı" durumunu görür.
- **Cevap.** Önce bu denetimler yapılır: soru açık mı, yayın bitmemiş mi, cihaz var mı, cihaz engelli mi, cevap
  geçerli mi (şık numarası; açık uçluda `cleanMessage` ve `messageProblem`, yani filtre, bağlantı yasağı ve
  uzunluk). Sonra `transactionSync` içinde yazılır. `INSERT … ON CONFLICT DO NOTHING` ile ikinci cevap
  reddedilir.
- **Sayılar bellekte tutulur.** Her cevapta `GROUP BY` sorgusu yapılmaz. Bu, 1000 cevapta 1000 × 1000 satır okumak
  demektir; ücretsiz planda günlük 5 milyon satır okuma sınırı vardır. Sayılar yalnız oda uykudan uyanınca bir
  kez yeniden hesaplanır.
- **Sonuç yayını en çok saniyede bir.** Cevap gelince yalnız bir "değişti" işareti konur. İlk değişiklikte bir
  zamanlayıcı kurulur (`setTimeout`). Zamanlayıcı dolunca güncel sayılar tek bir çerçeveyle `sendTo` üzerinden
  gönderilir. Aynı anda tek zamanlayıcı olur. Aralık `fanoutPerCall` gibi bir alanda dursun (ör.
  `tallyIntervalMs = 1000`), testte küçültülebilsin. Soru kapanınca son sonuç beklemeden gider. Odanın tek
  `alarm`'ı silme zamanlayıcısıdır; sonuç yayını için kullanılmamalı.
- **Açık uçlu cevap sohbet moduna göre işlenir.** Herkese Açık modda mesaj olarak yayınlanır (`publish`). Onaylı
  modda kuyruğa düşer (`post`'taki `pending` yolu). Sadece yönetici ve Yorum kapalı modlarında yalnız yönetici
  bağlantısına gider (`sendTo("admin", …)`), sohbete düşmez. Mesajın soruya cevap olduğu çerçevede bir alanla
  belirtilebilir; ekranda nasıl görüneceği 5. bölümde soruluyor.
- **Yazma bütçesi.** Ücretsiz planda günde 100.000 satır yazılabilir. Bir sohbet mesajı yaklaşık 6 satır yazar
  (`YAYINA-ALMA.md`, "Canlı sohbet ve ücretsiz plan"). Cevabın kaç satır yazdığını ölç (`sql.exec(…).rowsWritten`)
  ve aynı tabloya ekle.
- **Saklama.** `answers` tablosunu `purge`'ün silme ve "en eski kayıt" sorgularına ekle. Saklama testi var:
  `test/integration/chat.test.ts`, "kişisel verilerin saklanması". Cevaplar için aynı testi yaz.

### 4.3 Panel

- **Soru hazırlama.** Soru, yayının kaydında hazırlanır: ekleme, düzenleme, silme, yayınlama, kapatma. Kayıtta
  sürüm koşulu (409) ve `batch` kullanılır, işlem kaydına (`src/lib/audit.ts`) yazılır. İşlem kaydına cevap ya da
  takma ad yazılmaz.
- **Canlı sohbet ekranı.** Yayın sırasında yönetici bu ekrandadır. Açık soru, canlı sonuç, açık uçlu cevaplar
  (Sadece yönetici ve Yorum kapalı modlarında yalnız burada görünür) ve "Yayınla / Kapat" düğmeleri bu ekrana
  da gelir.
- **Önbellek.** Soru sayfaya bağlantıdan gelirse yayın sayfasının HTML'i değişmez ve `purgePages` gerekmez.
  Sunucuda çizilen bir şey değişiyorsa etkilenen sayfalar `purgePages` ile silinir.
- **Metinler.** Sitede görünen her yazı (bölüm başlığı, düğmeler, "Cevabın alındı", "Doğru cevap" vb.) panelden
  düzenlenir. Bunun için `src/admin/settings-forms.ts`'e yeni bir "Canlı soru" bölümü eklenir, varsayılanlar
  `src/lib/settings.ts`'e yazılır. `docs/KULLANIM-KILAVUZU.md` de güncellenir.

### 4.4 Yayın sayfası

- **Bağlantı.** Tek bağlantı kalır. Soru arayüzü ayrı bir modülde yazılabilir (ör. `src/client/live-question.ts`)
  ve sohbet betiğine katılır (`scripts/build.mjs`, `chat` girişi). Çerçeveleri `src/client/chat.ts`'teki
  `switch`'ten alır.
- **Yüzdeler.** Yüzdeler, toplamı 100 olacak biçimde (en büyük kalan yöntemi) saf bir işlevle
  `src/shared/`'da hesaplanır. Birim testi yazılır.
- **Erişilebilirlik.** Saniyelik sonuç güncellemesi ekran okuyucuda her saniye okunmaz (sayaçtaki gibi).
- **Düzen.** Soru alanı açılıp kapanırken sayfa kaymamalı (CLS). Telefonda içeriği kaplamamalı.
- **Betik kapalıyken.** Sohbetin `noscript` notu yeterli olabilir. Soru alanı da betik ister.
- **Kurallar.** CSP, tema renkleri ve CSS'in büyük harfe çevirdiği başlıklar için `CLAUDE.md`, "Bozulmaması
  gerekenler".

### 4.5 Yük testi

`scripts/sohbet-yuk-testi.mjs`'in "Senaryolar" bölümüne bir "canlı soru" senaryosu eklenir:

- **Cevaplayanlar.** 1000 izleyici, her biri ayrı cihaz çereziyle. IP başına bağlantı sınırı 100'dür; betik
  bağlantıları zaten 50'şerli IP'lere dağıtıyor. Yerelde Turnstile kapalıdır (`wrangler.jsonc`,
  `TURNSTILE_MODE: "off"`); katılım betikteki `joinSender` gibi yapılır.
- **Sorunun yayınlanması.** Soru paneldeki yolla yayınlanır ya da sunucu açılmadan önce D1'e yazılır. Betik sohbet
  modunu da sunucu açılmadan önce `wrangler d1 execute … --local --persist-to` ile değiştiriyor. Üretim koduna
  yalnız test için bir uç eklenmez.
- **Senaryo ve ölçümler.** Bütün izleyiciler aynı anda cevaplar. Ölçülecekler:
  - cevap çağrısı başına süre (`CHAT_TIMING=1` ile oda yazar; `message` ve `drain`),
  - bir izleyicinin saniyede aldığı sonuç çerçevesi sayısı (en çok 1; betik aşılırsa hata versin),
  - son cevaptan sonucun herkese ulaşmasına kadar geçen süre,
  - süreç işlemci süresi ve yazılan satır sayısı.
- **Sonuçlar.** Rakamlar `docs/YAYINA-ALMA.md`'deki yük testi tablosuna eklenir. Aşama 2'nin rakamları da orada:
  1000 izleyicide odada çağrı başına süre p99 5–8 ms, 2000 izleyicide 4–9 ms. Ücretsiz planda çağrı başına sınır
  10 ms'dir.

### 4.6 KVKK ve belgeler

- **KVKK, varsayılan metin.** `src/content/kvkk.ts` metninde "Canlı yayın sohbetinde" paragrafına soruya verilen
  cevaplar eklenir. Saklama bölümüne 24 saat kuralı yazılır. Metin değişince iki değer de değişir:
  `src/shared/limits.ts`'teki `CONSENT_VERSION` ve `src/lib/settings.ts`'teki KVKK güncelleme tarihi (`updatedOn`).
- **KVKK, canlıdaki metin.** Varsayılan metindeki değişiklik canlıya geçmez. Canlıdaki metin veritabanındaki
  ayarlarda durur (`kvkk` ayarı; kurulumda kaydedildi, başvuru adresi de orada değiştirildi). Aynı ekleme canlıda
  panelden yapılır: **Sayfa metinleri → KVKK aydınlatma metni**, "Güncelleme tarihi" alanıyla birlikte. Raporda depo
  sahibine canlı metne eklenecek paragrafları ve yerlerini ver. 2. aşamanın sohbet paragraflarının da canlı metne aynı
  yolla eklenmesi gerekiyordu (`CLAUDE.md`, "Açık işler", KVKK maddesi). 3. aşamaya başlarken canlı metinde olup
  olmadıklarına bak (<https://kadirbasar.com/kvkk>, "Canlı yayın sohbetinde").
- **Hukuki dayanak.** Sohbet katılımının hukuki dayanağı meşru menfaattir ve onay kutusu yoktur. Bu, hukukçunun
  okumasını bekliyor (`CLAUDE.md`, "Açık işler"). Cevaplar için de aynı dayanak kullanılırsa raporda belirt.
- **Belgeler.**
  - `docs/MIMARI.md`: "Canlı sohbet" bölümünün altına "Canlı soru" (veri, çerçeveler, sonuç yayını, saklama).
  - `docs/KULLANIM-KILAVUZU.md`: soru hazırlama, yayınlama, kapatma; modlara göre açık uçlu cevaplar.
  - `docs/YAYINA-ALMA.md`: sınırlar ve yük testi rakamları.
  - `README.md` ve `CLAUDE.md`.

### 4.7 Önizleme

Önizleme statiktir; soru alanı da orada çalışmaz. `scripts/onizleme/crawl.mjs`'teki `stubChat` sohbetin yerine
bir not koyar. Soru alanı için de bir not konur ve `verify.mjs`'e denetimi eklenir. Tarayıcı `data-*`
özniteliklerinde kök yolu gibi görünen değerleri tarar; bağlantı adresleri `NO_CRAWL` listesine eklenmeli.
Aksi hâlde tarama 426 hatasıyla durur.

## 5. Depo sahibine sorulacaklar

Bu konular istekte açık değildir. `CLAUDE.md`'nin 5. kuralı gereği sorulur. Her birinin yanında bir öneri var:

1. **Şıklı soruya cevap vermek için takma adla sohbete katılmak gerekir mi?** "Cihaz başına bir kez" kuralı için
   cihaz çerezi gerekir. Çerez şu an sohbete katılımda (Turnstile'dan sonra) yazılıyor. Öneri: Şıklı soruda takma
   ad istenmez, yalnız bot doğrulaması yapılır ve cihaz çerezi yazılır. Açık uçlu cevap sohbette takma adla
   göründüğü için katılım gerekir.
2. **"Depo sahibi değiştirebilir" panelden mi olacak?** Kastedilen şu varsayılanlar: tek tek cevaplar sohbete
   düşmez, sonuç saniyede bir güncellenir, kapanınca doğru şık işaretlenir. Öneri: Panelde bir "Canlı soru" ayar
   bölümü olsun ("Tek tek cevaplar sohbette görünsün", "Kapanınca doğru şıkkı göster"). Saniyede bir sınırı
   koddadır, panelden düşürülemez.
3. **Toplu sonucu izleyiciler ne zaman görür?** Seçenekler: cevap vermeden önce de, yalnız cevapladıktan sonra
   ya da soru kapanınca. Öneri: İzleyici cevapladıktan sonra görür, soru kapanınca herkes görür. Yönetici her
   zaman görür.
4. **Aynı anda birden çok soru yayında olabilir mi?** Öneri: Bir yayında aynı anda tek soru açık olur; yenisi
   yayınlanınca eskisi kapanır.
5. **Açık uçlu cevap sohbette nasıl görünür?** Öneri: Normal mesaj gibi, takma adla ve küçük bir "Soruya cevap"
   etiketiyle.

## 6. Teslim kontrol listesi

- [ ] İsteğin her maddesi testle doğrulandı:
  - şıklı ve açık uçlu soru; 2–5 şık; doğru şık isteğe bağlı,
  - yayından önce ve yayın sırasında yayınlama ve kapatma,
  - cihaz başına bir kez cevap,
  - dört sohbet modunda açık uçlu cevap,
  - doğru şıkkın kapanmadan sızmaması,
  - sonuç yayınının saniyede birle sınırlı kalması,
  - cevapların 24 saat dolmadan silinmesi.
- [ ] Test yerleri: saf işlevler `test/unit`, oda ve uçlar `test/integration`, tarayıcıdaki davranış
      `test/e2e` (masaüstü ve telefon).
- [ ] Yük testi: 1000 kişi aynı anda cevaplıyor; rakamlar `docs/YAYINA-ALMA.md`'de.
- [ ] Yeni yazıların hepsi panelden düzenleniyor; kılavuz, KVKK metni ve belgeler güncel.
- [ ] Denetimlerin hepsi geçti: derleme, Biome, üç tip denetimi, Vitest, Playwright (masaüstü ve telefon).
- [ ] Görünüş gerçek tarayıcıda, masaüstü ve telefon boyutunda gözle kontrol edildi. Numaralı ekran görüntüleri
      `deviceScaleFactor: 2` ile alındı.
- [ ] Depo sahibinin onayı alındı. Önce D1 göçü canlı veritabanına uygulandı, sonra `main`'e gönderildi.
- [ ] Workers Builds yayını başarıyla bitti; canlı sitede yayın sayfası açılıyor ve konsolda hata yok.
- [ ] Canlıdaki KVKK metni panelden güncellendi ya da eklenecek paragraflar depo sahibine verildi.
- [ ] Önizleme hâlâ yayındaysa `scripts/onizleme/README.md`'ye göre güncellendi ve GitHub Pages yayını tamamlandı.
- [ ] Bu belge silindi; `CLAUDE.md` "Açık işler" güncellendi.
- [ ] Türkçe, numaralı rapor verildi: yapılanlar, ekran görüntüleri, yük testi rakamları, varsayılan kararlar.

## 7. Aşama 2'de öğrenilenler

- **RPC sözü (`JsRpcPromise`).** `.then` ilk değişken olarak bir işlev ister: `.then(undefined, hata)` TypeError
  verir. Doğrusu `.then(() => undefined, hata)`.
- **`connect` adı.** `DurableObject` sınıfında `connect` ayrılmış bir addır; odanın yöntemlerine başka ad ver.
- **Yerel ölçüm.** Yerel workerd'de `performance.now` duvar saatidir ve 1 ms adımla ilerler. Çağrı süresi yalnız
  `CHAT_TIMING=1` iken günlüğe yazılır, canlıda kapalıdır. Paylaşımlı makinede tek tük uç değerler (çöp toplama)
  görülür. Tabloda p50, p95 ve p99 verilir.
- **Testte oda.** `fanoutPerCall` testte küçültülerek çok izleyicili oda denenir. Yazma hatası,
  `state.storage.sql.exec` geçici olarak değiştirilerek denenir. İki örnek de `test/integration/chat.test.ts`'te.
- **Ücretsiz plan sınırları.** Günlük satır yazma sınırı dolarsa yazmalar 00.00 UTC'ye (TSİ 03.00) kadar başarısız
  olur. Kullanıcıya `busy` hatası gider, oda çalışmayı sürdürür.
- **Silme zamanlayıcısı.** `setAlarm` başarısız olursa bir sonraki yazmada yeniden denenmeli (`ensureAlarm`).
  Yoksa veri 24 saati aşabilir.
- **Yayın sırasında kod güncellemesi.** Yeni kod yayınlanınca sohbet odaları da yeni koda geçer. Cloudflare, etkin
  bir odanın eski kodla en çok 5 dakika daha çalışmasına izin verir. Oda bu sürede uykuya geçerse Hibernation API
  bağlantıları kopmaz. Geçemezse güncelleme zorla yapılır ve bağlantılar kopar. Tarayıcı yeniden bağlanır ve kaçırdığı
  mesajları alır. Bellekteki her şey (sayılar, zamanlayıcılar) kaybolur ve SQLite'tan yeniden kurulabilmelidir. Bu
  yüzden canlı yayın sürerken `main`'e gönderim yapılmaz (`docs/YAYINA-ALMA.md`, bölüm 8 ve kaynakları).
- **Geri dönüş.** Cloudflare, sohbet odalarının sınıfını kuran yayından (2. aşama) önceki sürümlere geri dönmeye izin
  vermez (`docs/YAYINA-ALMA.md`, bölüm 8). 3. aşama yeni bir Durable Object göçü eklemezse 2. aşamanın sürümüne
  dönülebilir. D1 göçü ise geri alınmaz: dönülen eski kod yeni şemayla çalışabilmelidir.
- **Gizli bilgiler.** Önizleme klasörünün tam adı, gizli değerler ve kişisel veriler (e-posta adresleri dahil)
  depoya yazılmaz (`CLAUDE.md`, 9. kural).
