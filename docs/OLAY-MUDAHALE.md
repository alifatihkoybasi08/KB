# Olay müdahalesi

Bir hesap ya da gizli değer ele geçirilirse ne yapılacağının kısa listeleri. Sıra önemlidir: önce erişimi kesin, sonra
zararı ölçün, sonra düzeltip kaydedin. Komutlar yöneticinin bilgisayarında, depo klasöründe çalışır
([YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 2); `hoca@ornek.com` yerine ilgili adres yazılır.

## Her olayda

- Ne görüldüğünü, kimin fark ettiğini ve saatini not edin. Yapılan her adımı da saatiyle yazın.
- Panelde **İşlem kaydı**na, Cloudflare'de **Workers & Pages → kadirbasar-production → Logs**'a bakın (Workers Logs
  canlıda açıktır: bütün istekler kaydedilir).
- **Kişisel veri etkilendiyse (KVKK):** veri sorumlusu (Kadir Başar) ihlali öğrendikten sonra en kısa sürede ve en geç
  72 saat içinde Kişisel Verileri Koruma Kurulu'na bildirir (KVKK madde 12/5, Kurul'un 2019/10 sayılı kararı);
  etkilenen kişilere de en kısa sürede bildirilir. Bildirimde ne olduğu, hangi verilerin ve kaç kişinin etkilendiği ve
  alınan önlemler yazar. Sitenin tuttuğu kişisel veriler KVKK metninde ve [MIMARI.md](MIMARI.md) "Güvenlik ve kişisel
  veriler" bölümündedir. 72 saat dolmadan hukukçuya danışın.

## 1. Yöneticinin Google hesabı ele geçirilirse

Panel iki kapıyla korunur: Cloudflare Access (Google girişi) ve sitenin kendi iki adımlı doğrulaması. Yalnız Google
hesabını alan biri doğrulama kodu olmadan panele giremez.

1. Google hesabını geri alın: parolayı değiştirin, bütün oturumları kapatın (Google hesabı → Güvenlik → Cihazlarınız),
   Google'ın iki adımlı doğrulamasını açın ya da yenileyin.
2. Cloudflare Zero Trust'ta o kişinin Access oturumunu iptal edin (**My Team → Users → kişi → Revoke session**). Hesap
   geri alınana kadar adresi **Access → Applications → Yönetim paneli → Policies** kuralından çıkarın. Panele kimin
   girebileceğini ayrıca `ADMIN_EMAILS` gizli değeri belirler ([YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7).
3. Sitenin panel oturumlarını kapatın:

   ```bash
   npx wrangler d1 execute kadirbasar --remote --env production --command "DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE email = 'hoca@ornek.com');"
   ```

4. Doğrulama uygulamasının (telefon) ya da kurtarma kodlarının da ele geçtiği düşünülüyorsa doğrulamayı sıfırlayın
   ([YAYINA-ALMA.md](YAYINA-ALMA.md), "İki adımlı doğrulamayı sıfırlama"); hoca bir sonraki girişte baştan kurar.
5. **İşlem kaydı**nda o hesabın son işlemlerine bakın; değişen ya da silinen içerik varsa panelden düzeltin.

## 2. GitHub hesabı ele geçirilirse

`main` dalına giden her gönderim Workers Builds ile kendiliğinden canlıya çıkar: depoya yazabilen biri siteyi
değiştirebilir.

1. GitHub'da parolayı değiştirin, oturumları kapatın, iki adımlı doğrulamayı (tercihen geçiş anahtarı) yenileyin.
   **Settings → SSH and GPG keys**, **Developer settings → Personal access tokens** ve **Applications** sayfalarında
   tanımadığınız her şeyi silin.
2. Canlıya yeni gönderim çıkmasın: Cloudflare'de **Workers & Pages → kadirbasar-production → Settings → Build**
   bölümünden depo bağlantısını geçici olarak kesin.
3. Son değişikliklere bakın (`git fetch origin && git log origin/main`). Bilinmeyen bir değişiklik canlıya çıktıysa
   **Workers & Pages → kadirbasar-production → Deployments** sayfasından önceki sürüme dönün (**Rollback**), sonra
   depoda geri alın (`git revert`).
4. `migrations/` altında bilinmeyen bir göç varsa canlıya uygulanıp uygulanmadığına bakın:
   `npx wrangler d1 migrations list kadirbasar --remote --env production`. Uygulandıysa veritabanı 4. bölümdeki gibi
   geri alınır.
5. Depoda gizli değer tutulmaz; Cloudflare'deki gizli değerler GitHub'dan okunamaz. Depo bağlantısını ancak hesap
   güvenli olunca yeniden kurun.

## 3. `HASH_SECRET` sızarsa ya da silinirse

`HASH_SECRET` sitenin imza ve şifrelerinin ana anahtarıdır: yöneticilerin iki adımlı doğrulama sırları ve kurtarma
kodları, panelin güvenlik belirteçleri, giden e-posta kuyruğunun şifrelemesi, imzalı dosya adresleri, IP ve cihaz
özetleri, sohbet biletleri ve takip bağlantılarının üretimi. Değerin kopyası yoktur (depo sahibinin kararı;
[KURULUM-KAYDI.md](KURULUM-KAYDI.md)). Cloudflare değeri göstermez ama silinmedikçe saklar: kopyanın olmaması tek başına
bir olay değildir, değer değiştirilmez.

Değer başkasının eline geçtiyse ya da Cloudflare'den silindiyse yenisi girilir:

1. Yeni değeri üretip girin ([YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7.2):
   `npx wrangler secret put HASH_SECRET --env production`.
2. Bütün yöneticilerin iki adımlı doğrulamasını sıfırlayın ("İki adımlı doğrulamayı sıfırlama" komutu, her yönetici
   için): eski sırlar yeni değerle çözülemez. Yöneticiler bir sonraki girişte doğrulamayı baştan kurar.
3. Önceden bilinen, bir kez yaşanan bedel:
   - kuyrukta bekleyen e-postalar çözülemez ve gönderilmez (panelde **Giden posta**);
   - açık formlar (panelde ve sitede) bir kez hata verir, sayfa yenilenince düzelir;
   - canlı sohbetteki izleyiciler yeniden katılır;
   - cihazlar ve bağlantılar yeni özetle tanınır: günlük sınırlar o gün için sıfırlanmış olur, bir cihaz daha önce oy
     verdiği soruya yeniden oy verebilir;
   - önbellekteki sayfalarda imzalı görsel adresleri birkaç dakika açılmayabilir.

   Öğrencilerin takip bağlantıları, sorular, cevaplar, yorumlar ve oy sayıları etkilenmez.
4. Değerle birlikte veritabanı da sızdıysa e-posta kuyruğu çözülebilir ve IP özetlerinden IP adresleri bulunabilir:
   KVKK bildirimi değerlendirilir ("Her olayda").

## 4. Cloudflare hesabı ele geçirilirse

Hesapta site, veritabanı, dosyalar, alan adının DNS kayıtları, Access ve bildirim e-postası vardır.

1. Hesabın parolasını değiştirin, iki adımlı doğrulamayı yenileyin (kurtarma kodları kasada olmalı). Giremiyorsanız
   Cloudflare desteğine başvurun.
2. **Manage Account → Members** sayfasında tanımadığınız üyeleri, **My Profile → API Tokens** sayfasında bütün
   token'ları gözden geçirip silin.
3. Şunları denetleyin: DNS kayıtları (özellikle posta kayıtları: MX, SPF, DKIM, DMARC), Worker'ın gizli değerleri
   (**Settings → Variables and secrets**), **Deployments** (bilinmeyen sürüm varsa Rollback), Zero Trust → Access
   kuralları, R2 kovalarının herkese kapalı olması (r2.dev adresi ve özel alan adı yok), Email Routing (yalnız
   `bildirim.kadirbasar.com`), **Rules → Redirect Rules**.
4. Veritabanı bozulduysa D1 Time Travel ile önceki bir ana dönülür (ücretsiz planda son 7 gün):
   `npx wrangler d1 time-travel info kadirbasar --env production` ve `… time-travel restore`. Dönmeden önce o anki
   hâlin yer imini (bookmark) not edin.
5. Gizli değerler okunamaz (Cloudflare göstermez) ama değiştirilmiş olabilir: site çalışmıyorsa yeniden girin
   ([YAYINA-ALMA.md](YAYINA-ALMA.md) bölüm 7.2; `HASH_SECRET` için 3. bölüm).

## 5. Site kötüye kullanılıyorsa (yoğun istek, istenmeyen gönderim)

- Sitenin kendi sınırları vardır: soru, yorum, iletişim formu, oy, Kendini Dene ve canlı sohbet
  ([MIMARI.md](MIMARI.md)). Formlar panelden geçici olarak kapatılabilir: **Ayarlar → Soru alma** ("Soru formu
  açık"), **Ayarlar → Yorumlar** ("Yorum formu açık"), **Ayarlar → İletişim formu** ("İletişim formu açık").
- Cloudflare'de **Security → Settings → I'm Under Attack** modu geçici olarak açılabilir (ziyaretçiler kısa bir
  denetimden geçer). Ücretsiz plandaki tek hız sınırı kuralı (**Security → WAF → Rate limiting rules**) oy, takip
  durumu ve formlar için kullanılabilir; kural depo sahibinin kararıyla eklenir.
- Veritabanının günlük ücretsiz sınırları dolarsa site önbellekteki son sayfa kopyalarını sunmaya devam eder, yazma
  gerektiren işler (soru, yorum, panel) ertesi güne (UTC) kadar hata verir.
