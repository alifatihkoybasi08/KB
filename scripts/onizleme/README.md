# Önizleme kopyası

Site Cloudflare'de yayına alınana kadar, son hâlini göstermek için sitenin statik bir kopyası kullanılır. Bu
kopya alifatihkoybasi.com deposunda (GitHub Pages) gizli bir alt klasörde durur. Kopya yalnızca göstermek
içindir:

- Arama motorlarına kapalıdır (her sayfada `noindex`).
- Formlar gönderilmez. Gönder düğmesine basılınca bunun bir önizleme olduğunu anlatan bir pencere açılır.
- Soru oyları ve renk teması yalnızca ziyaretçinin tarayıcısında canlandırılır; sunucuya bir şey gitmez.
- Canlı yayın sayacı sunucunun saati yerine cihazın saatiyle işler. Demo yayının saati geçtiyse yayın her hafta
  aynı saatte yapılıyormuş gibi bir sonraki haftaya alınır; böylece ana sayfadaki geri sayım penceresi kopya her
  açıldığında görünür.
- Canlı sohbet sunucuyla canlı bağlantı (WebSocket) gerektirdiği için kopyada çalışmaz. Yayın sayfasında sohbetin
  başlığı ve kuralları görünür; mesaj penceresi ve formların yerinde bunu anlatan bir not vardır. Paneldeki
  **Canlı sohbet** ekranı da canlı akış olmadan, durum satırındaki bir notla görünür.
- Herkese açık sayfaların yanında yönetim paneli de vardır. Panel, deneme hesabıyla (`hoca@demo.test`) girilmiş
  hâliyle taranır. Giriş, doğrulama, çıkış ve API adresleri kopyaya alınmaz.

Bu klasördeki betikler:

| Betik          | Ne yapar                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `generate.mjs` | Her şeyi baştan yapar: temiz demo verisi, yerel sunucu, tarama, denetim. Normalde yalnız bu çalıştırılır.                             |
| `crawl.mjs`    | Çalışan yerel sunucuyu tarar ve kopyayı yazar (bağlantıları `/<önek>/...` biçimine çevirir).                                          |
| `verify.mjs`   | Kopyayı GitHub Pages gibi sunar ve denetler (bağlantılar, konsol hataları, formlar, oynatıcı, tema, oylar, canlı yayın, sohbet notu). |

## Gerekenler

- Node.js 22.18 veya üstü, projede `npm install` yapılmış olmalı.
- Playwright'ın tarayıcısı, bir kez indirilir:

  ```bash
  npx playwright install chromium
  ```

- YouTube video kapakları için `i.ytimg.com` adresine internet erişimi.
- 8787 portu boş olmalı. `npm run dev` açıksa önce durdurun.

Betikler `npm run` ile değil doğrudan `node` ile çalışır. Bu yüzden npm 10 kurulu olsa bile çalışırlar; npm 10
yalnızca `npm run ...` komutlarını durdurur (`EBADDEVENGINES`).

## Üretme

Komut proje klasöründe çalıştırılır:

```bash
node scripts/onizleme/generate.mjs /tmp/onizleme <önek>
```

- `<önek>`: alifatihkoybasi.com deposunun kökünde, `kb-onizleme-` ile başlayan klasörün adı. Bu depo herkese
  açık olduğu için tam ad buraya bilerek yazılmadı; site deposunun kökünde görülür. Aynı adı kullanın, yoksa
  önizlemenin adresi değişir.
- Çıktı `/tmp/onizleme/<önek>/` klasörüne yazılır. Çıktı klasörü proje klasörünün dışında olmalıdır.
- Adımlar:
  1. `.wrangler/onizleme` sıfırdan kurulur: derleme, veritabanı göçleri, örnek içerik. Geliştirme verisine
     (`.wrangler/state`) ve test verisine (`.wrangler/e2e`) dokunulmaz.
  2. Kapağı indirilemeyen video olursa iş durur, çünkü önizlemede yedek kapak görünmemeli. Bunu bilerek kabul
     ediyorsanız komutun sonuna `--kapaksiz` ekleyin.
  3. Yerel sunucu açılır ve site taranır.
  4. Kopya denetlenir.
  5. Sunucu kapatılır.
- Son satır `✔ Önizleme hazır ve denetlendi` ise kopya yayınlanabilir. `✖` ile bitiyorsa yayınlamayın: hata
  mesajı ve yerel sunucunun günlüğü (`.wrangler/onizleme/sunucu.log`) nedeni gösterir.

Aynı koddan iki kez üretilen kopyalar arasında yalnızca şunlar farklıdır: güvenlik jetonları, kitap
kapaklarının rastgele klasör adları ve örnek içeriğin "N gün önce" gibi zamana bağlı tarihleri.

## Yayınlama

Kod `main` dalına her teslim edildiğinde önizleme de güncellenir. Site deposunda **yalnızca `<önek>/` klasörü**
değişir; sitenin geri kalanına dokunulmaz.

Site deposu bilgisayarda yoksa önce klonlayın:

```bash
git clone https://github.com/alifatihkoybasi08/alifatihkoybasi.com.git /tmp/site
```

Sonra eski kopyayı yenisiyle değiştirin. `cd`, `git pull`, `git rm` ve `cp` adımları:

```bash
cd /tmp/site
git pull
git rm -r -q <önek>
cp -a /tmp/onizleme/<önek> <önek>
git add -A <önek>
```

Commit etmeden önce değişen dosyaları denetleyin:

```bash
git status --porcelain | cut -c4- | grep -v '^<önek>/'
```

Bu komut hiçbir şey yazdırmamalı. Bir satır yazdırırsa önizleme klasörünün dışında bir dosya değişmiş demektir:
commit etmeyin, nedenini bulun.

Ardından commit edip gönderin:

```bash
git commit -m "Geçici önizleme: <ne değişti> (<önek>)"
git push origin main
```

GitHub Pages yayını bir iki dakika sürer. Durumunu şu komutla izleyin:

```bash
gh run list -R alifatihkoybasi08/alifatihkoybasi.com --limit 2 --json headSha,status,conclusion
```

Gönderdiğiniz commit'in satırında `completed` ve `success` görünmeli. Sonra `https://alifatihkoybasi.com/<önek>/`
adresini açıp önbelleği atlayarak yenileyin. Claude Code'un bulut oturumlarında bu alan adına erişim kapalı
olabilir; o durumda yayını `gh` ile ve depodaki dosyayla doğrulayın:

```bash
gh api "repos/alifatihkoybasi08/alifatihkoybasi.com/contents/<önek>/index.html?ref=main" --jq .sha
```

## Sorun giderme

| Durum                                                     | Ne yapılır                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `8787 portunda çalışan bir sunucu var`                    | `npm run dev` ya da başka bir yerel sunucu açık. Durdurup yeniden çalıştırın.                                                                    |
| `… videonun kapak görseli YouTube'dan indirilemedi`       | `i.ytimg.com` erişimi yok. Claude Code bulut oturumunda ortamın ağ ayarlarına bu adres eklenmeli. Kapaksız yayın bilerek istenirse `--kapaksiz`. |
| `Deneme hesabında doğrulama zaten kurulu`                 | `crawl.mjs` kullanılmış veriyle doğrudan çalıştırılmış. `generate.mjs` her seferinde temiz veriyle başlar; onu kullanın.                         |
| `… boş değil ve önceki bir önizleme kopyasına benzemiyor` | Çıktı klasöründe önizleme olmayan dosyalar var. Güvenlik için silinmez; boş bir klasör verin.                                                    |
| Tarayıcı bulunamadı                                       | `npx playwright install chromium`                                                                                                                |
| Denetim sorun bildirdi                                    | Kopyayı yayınlamayın. Sorunu kodda düzeltin, testleri çalıştırın, sonra yeniden üretin.                                                          |

`verify.mjs` yalnızca tek bir uyarıyı bilerek yok sayar: Chromium'un YouTube oynatıcısının izin listesindeki
`web-share` için verdiği `Unrecognized feature: 'web-share'.` uyarısı. Bu uyarı zararsızdır, gerçek sitede de
görülür.

## Kaldırma

Site Cloudflare'de yayına alınınca bu geçici kopyanın işi biter. Site deposundan yalnızca **depo sahibinin
onayıyla** kaldırılır: `git rm -r <önek>`, sonra commit ve `git push origin main`.
