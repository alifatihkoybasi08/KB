// Yerel demo verisi ("npm run db:seed"). Yalnız bu bilgisayardaki yerel veritabanına ve yerel görsel deposuna
// (.wrangler/state) yazar; canlı ortama hiçbir zaman dokunmaz (uzak bağlantılar kapalıdır).
//
// Yüklenenler:
//   * sınavlar, konular, yayınevi ve kitaplar (seed/books.json; kapaklar seed/media/covers altında)
//   * video serileri ve videolar (seed/videos.json; kapak görselleri YouTube'dan indirilir, indirilemeyen
//     videolar için sitede yedek kapak görünür)
//   * sosyal medya bağlantıları ve bir duyuru
//   * bir canlı yayın (seed/canli-yayin.json): YER TUTUCU, herkese açık ve 7/24 süren bir YouTube yayını
//   * Kendini Dene: ÖRNEK kategoriler ve sorular (seed/kendini-dene.json). Görseller gerçek fotoğraf değildir, bu demo
//     için çizilmiş tabelalardır (seed/media/kendini-dene); cevap sayıları da örnektir
//   * Ders notları: ÖRNEK kategoriler ve notlar (seed/ders-notlari.json). Notlar bu demo için yazıldı, şema
//     (seed/media/ders-notlari) da demo için çizildi
//   * Rehberlik: gizli kategorilerin önerileri (seed/rehberlik.json: taslak); gizli kategorilerin kendisi göçle gelir
//   * Takvim: ÖRNEK kayıtlar (seed/takvim.json), günleri demonun kurulduğu güne göre; kayıt türleri göçle gelir
//   * ÖRNEK soru-cevaplar ve bir ÖRNEK iletişim mesajı: yalnız demo içindir, canlıya taşınmaz
//
// Veritabanında zaten içerik varsa hiçbir şey yapmaz. Baştan kurmak için: npm run db:reset
//
// Seçenekler (uçtan uca testler kullanır):
//   --persist-to <klasör>  .wrangler/state yerine bu klasördeki yerel veriye yazar ("wrangler dev --persist-to" ile aynı)
//   --offline              video kapaklarını indirmez (sitede yedek kapak görünür)
//
// Sitenin kendi TypeScript yardımcıları (görsel temizleme, kısa ad üretimi, takip anahtarı...) Node.js'in
// tip ayıklama özelliğiyle doğrudan kullanılır; böylece demo verisi sitenin ürettiğiyle birebir aynıdır.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { getPlatformProxy } from "wrangler";
import { encryptJson, randomBytes, randomToken, sha256Hex, toHex } from "../src/lib/crypto.ts";
import { fromIstanbulInput, toIstanbulDate } from "../src/lib/format.ts";
import { sanitizeImage } from "../src/lib/images.ts";
import { LIVE_SOURCE } from "../src/lib/live-source.ts";
import { markdownToText } from "../src/lib/markdown.ts";
import { putPublicImage } from "../src/lib/media.ts";
import { DEFAULT_SETTINGS, saveSettingStatement } from "../src/lib/settings.ts";
import { storeThumbnail } from "../src/lib/youtube.ts";
import { notifyAad, trackingToken } from "../src/services/tracking.ts";
import { CONSENT_VERSION } from "../src/shared/limits.ts";
import { NOTE_IMAGE_PREFIX, NOTE_LIMITS, sanitizeNoteHtml } from "../src/shared/notes.ts";
import { QUIZ_LETTERS, validateQuizQuestion } from "../src/shared/quiz.ts";
import { excerpt, foldForSearch, slugify } from "../src/shared/text.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const { values: options } = parseArgs({
  options: { "persist-to": { type: "string" }, offline: { type: "boolean", default: false } },
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const THUMBNAIL_CONCURRENCY = 6;
const DEMO_ADMIN = "hoca@demo.test";

class SeedError extends Error {}

// Açıklamalar, Yayınlar (sınav) ve Videolar (konu) sayfasında süzgeç seçilince başlığın altında görünür.
const EXAMS = [
  {
    slug: "ales",
    name: "ALES",
    description: "ALES'e hazırlananlar için Türkçe soru bankası ve video ders notları.",
  },
  {
    slug: "dgs",
    name: "DGS",
    description: "DGS'ye hazırlananlar için Türkçe soru bankası, video ders notları ve 6'lı deneme.",
  },
];

const TOPICS = [
  {
    slug: "sozcukte-anlam",
    name: "Sözcükte Anlam",
    description: "Sözcükte anlam konusunun anlatımı ve ALES, DGS tarzı soru çözümleri.",
  },
  {
    slug: "cumlede-anlam",
    name: "Cümlede Anlam",
    description: "Cümlede anlam: kesin yargı, anlam yorumu ve cümle oluşturma soruları çözümleriyle.",
  },
  {
    slug: "paragraf",
    name: "Paragraf",
    description: "Ana düşünceden paragraf oluşturmaya kadar paragraf soru tipleri: konu anlatımı ve soru çözümü.",
  },
  {
    slug: "sozel-mantik",
    name: "Sözel Mantık",
    description: "Sözel mantık konusunun anlatımı ve soru çözümleri: beş derslik seri.",
  },
];

// Örnek sorular. Metinler ve oy sayıları demo için yazıldı; gerçek öğrenci soruları değildir.
const DEMO_QUESTIONS = [
  {
    status: "published",
    likes: 24,
    dislikes: 1,
    exam: "ales",
    topic: "paragraf",
    nickname: "Elif",
    daysAgo: 19,
    answerVideo: "rvXsxW7CtYk",
    body:
      "Hocam merhaba, paragraf sorularında ana düşünce ile yardımcı düşünceyi sürekli karıştırıyorum. " +
      "Özellikle iki seçenek de paragrafta geçiyormuş gibi geldiğinde hangisini işaretleyeceğime karar " +
      "veremiyorum. Ayırt etmek için neye bakmalıyım?",
    answer: `Bu karışıklığı yaşayan çok öğrenci var, iyi ki sordun.

**Ana düşünce** paragrafın tamamını kapsar: “Yazar bu paragrafı neden yazdı?” sorusunun cevabıdır. **Yardımcı düşünceler** ise ana düşünceyi açıklamak, örneklemek ya da desteklemek için kullanılan ve paragrafın yalnız bir bölümünü karşılayan yargılardır.

Seçenekleri ayırırken şu üç adımı uygula:

1. Seçeneği okuduktan sonra kendine sor: “Paragraftaki bütün cümleler bu yargıya hizmet ediyor mu?” Cevap evetse ana düşünceye adaydır.
2. Paragrafta yalnız bir iki cümlede geçen, örnek ya da ayrıntı niteliğindeki yargılar yardımcı düşüncedir.
3. Ana düşünce çoğunlukla giriş ya da sonuç cümlesinde toplanır; yine de seçeneği mutlaka paragrafın bütünüyle karşılaştırarak doğrula.

Videoda bu adımları ÖSYM tarzı sorular üzerinde uyguluyorum.`,
  },
  {
    status: "published",
    likes: 17,
    dislikes: 0,
    exam: "dgs",
    topic: "sozcukte-anlam",
    nickname: "",
    daysAgo: 14,
    body:
      "“Çekmecenin üst gözünde eski fotoğraflar duruyordu.” cümlesindeki “göz” sözcüğü mecaz anlamda mı, " +
      "yan anlamda mı kullanılmış? Test kitabında yan anlam yazıyordu ama ben mecaz sanıyordum.",
    answer: `Burada **yan anlam** var; kitabın cevabı doğru.

Yan anlam, sözcüğün temel anlamıyla **biçim ya da işlev benzerliği** kurularak yeni bir somut varlığı karşılamasıdır. Çekmecenin “gözü” de gerçekten var olan, elle tutulur bir bölmedir: sözcük temel anlamından kopmamış, ona benzetilerek yeni bir nesnenin adı olmuştur.

Mecaz anlamda ise sözcük somut anlamından uzaklaşır, çoğu zaman soyut bir kavrama geçer: “Bu işte gözü yok.” (isteği yok) gibi.

Kısa bir kontrol yolu: Sözcüğün karşıladığı şey **somut bir varlık mı ve temel anlamla benzerlik taşıyor mu?** İkisi de evetse yan anlam düşün.

- masanın **ayağı**, şişenin **boğazı**, dolabın **gözü** → yan anlam
- **gözü** dönmek, **ağzı** sıkı olmak → mecaz (deyim)`,
  },
  {
    status: "published",
    likes: 11,
    dislikes: 2,
    exam: "ales",
    topic: "sozel-mantik",
    nickname: "Mert",
    daysAgo: 9,
    body:
      "Sözel mantık sorularında tablo çizmeye çalışıyorum ama koşullar çoğalınca tablo karmaşıklaşıyor ve " +
      "süre yetmiyor. Hangi sırayla ilerlemeliyim?",
    answer: `Süre sorununun çoğu, tabloyu koşulları okurken değil **hepsini okuduktan sonra** kurmaya çalışmaktan kaynaklanır. Şu sırayı dene:

1. **Önce kesin bilgileri yerleştir.** “A üçüncü sıradadır” gibi bilgiler tabloya hemen girer.
2. **Sonra yasakları işaretle.** “B, C'nin hemen önünde değildir” gibi olumsuz koşulları tabloda küçük bir çarpıyla göster.
3. **Bağlı koşulları sona bırak.** “D, E'den sonra gelir” türündeki koşullar ancak boşluklar azalınca işe yarar.
4. Tablo **tek bir duruma inmiyorsa** iki satır açıp iki durumu yan yana çalış; soruların çoğu bu iki durumdan birini eler.

Soru kökünü de atlama: “kesinlikle doğrudur” ile “doğru olabilir” aynı tablodan farklı cevaplar çıkarır.`,
  },
  {
    status: "published",
    likes: 9,
    dislikes: 1,
    exam: "dgs",
    topic: "cumlede-anlam",
    nickname: "",
    daysAgo: 5,
    body:
      "“Türkiye'nin en çok okunan romanı budur.” cümlesi öznel mi, nesnel mi? Bence nesnel ama arkadaşım " +
      "“en” sözcüğü olduğu için öznel diyor.",
    answer: `Sen haklısın: cümle **nesnel**.

Bir yargının öznel ya da nesnel olduğunu “en” gibi sözcükler değil, yargının **kanıtlanıp kanıtlanamayacağı** belirler. Satış ya da okunma sayıları ölçülebilir; “en çok okunan” ifadesinin doğru olup olmadığı verilerle gösterilebilir.

Karşılaştır:

- “Türkiye'nin **en çok okunan** romanı budur.” → ölçülebilir → **nesnel**
- “Türkiye'nin **en güzel** romanı budur.” → kişiden kişiye değişir → **öznel**

Yani “en” sözcüğü tek başına ölçüt değildir; ardından gelen niteleme kişisel bir değerlendirme mi, doğrulanabilir bir bilgi mi, ona bak.`,
  },
  {
    status: "pending",
    exam: "ales",
    book: "2027-ales-turkce-soru-bankasi",
    bookPage: "Paragraf testi 4, 6. soru",
    nickname: "Zeynep",
    email: "ogrenci@demo.test",
    hoursAgo: 26,
    body:
      "Hocam, akışı bozan cümle sorularında genelde iki cümle arasında kalıyorum. İkisi de konuyla ilgili " +
      "görünüyor. Bu tür sorularda ilk neye bakmam gerekiyor?",
  },
  {
    status: "pending",
    exam: "dgs",
    nickname: "",
    hoursAgo: 3,
    body:
      "DGS'de sözel mantık sorularına ne kadar süre ayırmalıyım? Genelde en sona bırakıyorum ama bu sefer de " +
      "yetişemiyorum.",
  },
];

const DEMO_MESSAGE = {
  name: "Deniz Yılmaz",
  email: "deniz@demo.test",
  phone: "",
  hoursAgo: 30,
  message:
    "Merhaba Kadir Hocam, okulumuzdaki son sınıf öğrencilerine DGS hazırlığı üzerine bir söyleşi düzenlemek " +
    "istiyoruz. Uygun olduğunuz tarihleri öğrenebilir miyiz?",
};

function iso(ms) {
  return new Date(ms).toISOString();
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function idsBySlug(db, table) {
  const { results } = await db.prepare(`SELECT id, slug FROM ${table}`).all();
  return new Map(results.map((row) => [row.slug, row.id]));
}

function required(map, key, what) {
  const value = map.get(key);
  if (value === undefined) throw new SeedError(`${what} bulunamadı: ${key}`);
  return value;
}

async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function ensureEmptyDatabase(db) {
  let row;
  try {
    row = await db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM exams) + (SELECT COUNT(*) FROM books) + (SELECT COUNT(*) FROM videos) AS n",
      )
      .first();
  } catch (error) {
    if (String(error).includes("no such table")) {
      throw new SeedError('Veritabanı tabloları yok. Önce "npm run db:migrate" komutunu çalıştırın.');
    }
    throw error;
  }
  return (row?.n ?? 0) === 0;
}

async function seedTaxonomy(db, stamp) {
  await db.batch([
    ...EXAMS.map((exam, index) =>
      db
        .prepare(
          "INSERT INTO exams (slug, name, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(exam.slug, exam.name, exam.description, index + 1, stamp, stamp),
    ),
    ...TOPICS.map((topic, index) =>
      db
        .prepare(
          "INSERT INTO topics (slug, name, description, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(topic.slug, topic.name, topic.description, index + 1, stamp, stamp),
    ),
  ]);
  return { exams: await idsBySlug(db, "exams"), topics: await idsBySlug(db, "topics") };
}

async function seedBooks(env, examIds, stamp) {
  const db = env.DB;
  const data = await readJson("seed/books.json");
  await db.batch(
    data.publishers.map((publisher, index) =>
      db
        .prepare(
          "INSERT INTO publishers (slug, name, website_url, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(publisher.slug, publisher.name, publisher.websiteUrl, index, stamp, stamp),
    ),
  );
  const publisherIds = await idsBySlug(db, "publishers");

  const bookRef = "(SELECT id FROM books WHERE slug = ?)";
  for (const [index, book] of data.books.entries()) {
    const image = sanitizeImage(new Uint8Array(await readFile(`seed/media/covers/${book.cover}`)));
    // Yönetim panelindeki yüklemelerle aynı düzen: kapaklar/<rastgele klasör>/<içerik özeti>.jpg
    const coverKey = await putPublicImage(env.MEDIA, `kapaklar/${toHex(randomBytes(6))}`, image);
    await db.batch([
      db
        .prepare(
          `INSERT INTO books (slug, title, subtitle, publisher_id, co_authors, isbn, page_count, format, edition_year,
                              description_md, cover_key, cover_width, cover_height, status, is_featured, sort_order,
                              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)`,
        )
        .bind(
          book.slug,
          book.title,
          book.subtitle,
          required(publisherIds, book.publisher, "Yayınevi"),
          book.coAuthors,
          book.isbn,
          book.pageCount,
          book.format,
          book.editionYear,
          book.description,
          coverKey,
          image.width,
          image.height,
          book.featured ? 1 : 0,
          index,
          stamp,
          stamp,
        ),
      ...book.links.map((link, linkIndex) =>
        db
          .prepare(`INSERT INTO book_links (book_id, label, url, sort_order) VALUES (${bookRef}, ?, ?, ?)`)
          .bind(book.slug, link.label, link.url, linkIndex),
      ),
      ...book.exams.map((exam) =>
        db
          .prepare(`INSERT INTO book_exams (book_id, exam_id) VALUES (${bookRef}, ?)`)
          .bind(book.slug, required(examIds, exam, "Sınav")),
      ),
    ]);
  }
  return { count: data.books.length, publisher: data.publishers[0] };
}

async function seedVideos(env, topicIds, stamp) {
  const db = env.DB;
  const data = await readJson("seed/videos.json");
  await db.batch(
    data.series.map((series, index) =>
      db
        .prepare(
          `INSERT INTO video_series (slug, name, description_md, youtube_playlist_id, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(series.slug, series.name, series.description, series.playlistId, index, stamp, stamp),
    ),
  );
  const seriesIds = await idsBySlug(db, "video_series");
  const seriesByPlaylist = new Map(
    data.series.map((series) => {
      const year = /^(\d{4})-/.exec(series.slug)?.[1];
      if (!year) throw new SeedError(`Seri kısa adı yılla başlamalı: ${series.slug}`);
      return [series.playlistId, { id: required(seriesIds, series.slug, "Seri"), year }];
    }),
  );

  // Ana sayfada en yeni serinin her konusundan ilk video öne çıkar.
  const newest = data.series[0]?.playlistId;
  const featured = new Set();
  const seenTopics = new Set(["tanitim"]);
  for (const video of [...data.videos].sort((a, b) => a.position - b.position)) {
    if (video.playlistId !== newest || seenTopics.has(video.topic)) continue;
    seenTopics.add(video.topic);
    featured.add(video.youtubeId);
  }

  if (!options.offline) console.log(`… ${data.videos.length} videonun kapak görseli YouTube'dan indiriliyor`);
  const thumbnails = options.offline
    ? []
    : await mapLimit(data.videos, THUMBNAIL_CONCURRENCY, (video) => storeThumbnail(env.MEDIA, video.youtubeId));

  const statements = [];
  for (const [index, video] of data.videos.entries()) {
    const series = seriesByPlaylist.get(video.playlistId);
    if (!series) throw new SeedError(`Videonun serisi bulunamadı: ${video.youtubeId}`);
    statements.push(
      db
        .prepare(
          `INSERT INTO videos (youtube_id, slug, title, youtube_title, series_id, series_position, duration_seconds,
                               published_at, thumbnail_key, status, is_featured, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?)`,
        )
        .bind(
          video.youtubeId,
          `${slugify(video.cleanTitle, 80)}-${series.year}`,
          video.cleanTitle,
          video.title,
          series.id,
          video.position,
          video.durationSeconds ?? null,
          video.publishedAt ?? null,
          thumbnails[index] ?? null,
          featured.has(video.youtubeId) ? 1 : 0,
          stamp,
          stamp,
        ),
      // Videolar iki sınavın Türkçe konularını birlikte anlatıyor.
      db
        .prepare(
          "INSERT INTO video_exams (video_id, exam_id) SELECT v.id, e.id FROM videos v, exams e WHERE v.youtube_id = ?",
        )
        .bind(video.youtubeId),
    );
    if (video.topic !== "tanitim") {
      statements.push(
        db
          .prepare(
            "INSERT INTO video_topics (video_id, topic_id) VALUES ((SELECT id FROM videos WHERE youtube_id = ?), ?)",
          )
          .bind(video.youtubeId, required(topicIds, video.topic, "Konu")),
      );
    }
  }
  await db.batch(statements);
  return {
    series: data.series.length,
    videos: data.videos.length,
    thumbnails: thumbnails.filter(Boolean).length,
    channelUrl: data.channel.url,
  };
}

async function seedChrome(db, channelUrl, publisher, stamp) {
  await db.batch([
    db
      .prepare(
        "INSERT INTO social_links (platform, label, url, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind("youtube", "YouTube: Benim Hocam", channelUrl, 0, stamp, stamp),
    db
      .prepare(
        "INSERT INTO social_links (platform, label, url, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind("website", publisher.name, publisher.websiteUrl, 1, stamp, stamp),
    db
      .prepare(
        `INSERT INTO announcements (message, link_url, link_label, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?)`,
      )
      .bind(
        "2027 ALES Türkçe Soru Bankası çıktı.",
        "/yayinlar/2027-ales-turkce-soru-bankasi",
        "Kitabı incele",
        stamp,
        stamp,
      ),
  ]);
}

// Canlı yayın: başlangıcı bugünden birkaç gün sonra, Türkiye saatiyle verilen saatte. Geçmiş yayınlar
// bağlantısı (Sayfa metinleri > Canlı yayın) dosyada adı geçen seriye gider.
async function seedLive(db, now, stamp) {
  const data = await readJson("seed/canli-yayin.json");
  const statements = data.streams.map((stream) => {
    const sourceId = LIVE_SOURCE.parse(stream.url);
    if (!sourceId) throw new SeedError(`Canlı yayın bağlantısı tanınmadı: ${stream.url}`);
    const startsAt = fromIstanbulInput(`${toIstanbulDate(iso(now + stream.startsInDays * DAY))}T${stream.startsAt}`);
    if (!startsAt) throw new SeedError(`Canlı yayının saati geçersiz: ${stream.startsAt}`);
    return db
      .prepare(
        `INSERT INTO live_streams (title, description_md, source_id, starts_at, show_on_home, chat_mode,
           slow_mode_seconds, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        stream.title,
        stream.description,
        sourceId,
        startsAt,
        stream.showOnHome ? 1 : 0,
        stream.chatMode,
        stream.slowModeSeconds,
        stamp,
        stamp,
      );
  });
  const seriesIds = await idsBySlug(db, "video_series");
  const pastSeriesId = required(seriesIds, data.pastSeries, "Geçmiş yayınlar serisi");
  statements.push(
    saveSettingStatement(db, "live", { ...DEFAULT_SETTINGS.live, pastSeriesId }, DEMO_ADMIN, undefined, stamp),
  );
  await db.batch(statements);
  return { count: data.streams.length };
}

// Kendini Dene: ÖRNEK kategoriler ve sorular. Her soru paneldeki kurallarla denetlenir; görseller paneldeki yüklemelerle
// aynı düzende (kendini-dene/<rastgele klasör>/<içerik özeti>.jpg) yazılır. Sayılar örnektir: şıklı soruda toplam ve
// doğru cevap sayısı şık sayılarından hesaplanır.
async function seedQuiz(env, stamp) {
  const db = env.DB;
  const data = await readJson("seed/kendini-dene.json");
  const topics = await guidanceIds(db, "guidance_topics");
  let questions = 0;
  for (const [categoryIndex, category] of data.categories.entries()) {
    const statements = [
      db
        .prepare(
          `INSERT INTO quiz_categories (slug, name, description, default_prompt, mode, time_limit_minutes,
             wrong_penalty, reveal, show_stats, sort_order, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
          category.slug,
          category.name,
          category.description,
          category.defaultPrompt,
          category.mode ?? "practice",
          category.timeLimitMinutes ?? null,
          category.wrongPenalty ? 1 : 0,
          category.reveal,
          category.showStats ? 1 : 0,
          categoryIndex,
          stamp,
          stamp,
        ),
      ...(category.passages ?? []).map((passage) =>
        db
          .prepare(
            `INSERT INTO quiz_passages (category_id, title, body_md, created_at, updated_at)
             VALUES ((SELECT id FROM quiz_categories WHERE slug = ?), ?, ?, ?, ?)`,
          )
          .bind(category.slug, passage.title, passage.body, stamp, stamp),
      ),
    ];
    const passageTitles = new Map((category.passages ?? []).map((passage) => [passage.key, passage.title]));
    for (const [index, question] of category.questions.entries()) {
      const options = QUIZ_LETTERS.map((_, i) => question.options?.[i] ?? "");
      const accepted = (question.accepted ?? []).join("\n");
      const errors = validateQuizQuestion({
        kind: question.kind,
        options,
        correct: question.correct ?? "",
        accepted,
        explanation: question.explanation ?? "",
      });
      if (!question.prompt && !category.defaultPrompt) errors.prompt = "Soru metni boş.";
      if (Object.keys(errors).length > 0) {
        throw new SeedError(
          `Kendini Dene sorusu geçersiz (${category.slug}, ${index + 1}): ${Object.values(errors)[0]}`,
        );
      }
      let image = null;
      let imageKey = null;
      if (question.image) {
        image = sanitizeImage(new Uint8Array(await readFile(`seed/media/kendini-dene/${question.image}`)));
        imageKey = await putPublicImage(env.MEDIA, `kendini-dene/${toHex(randomBytes(6))}`, image);
      }
      const counts = QUIZ_LETTERS.map((_, i) => question.counts?.[i] ?? 0);
      const choice = question.kind === "choice";
      const answerCount = choice ? counts.reduce((sum, count) => sum + count, 0) : (question.answerCount ?? 0);
      const correctCount = choice
        ? (counts[QUIZ_LETTERS.indexOf(question.correct)] ?? 0)
        : (question.correctCount ?? 0);
      statements.push(
        db
          .prepare(
            `INSERT INTO quiz_questions (category_id, guidance_topic_id, passage_id, kind, prompt, image_key,
               image_width, image_height, image_alt, option_a, option_b, option_c, option_d, option_e, correct,
               accepted, explanation_md, status, sort_order, answer_count, correct_count, count_a, count_b, count_c,
               count_d, count_e, created_at, updated_at)
             VALUES ((SELECT id FROM quiz_categories WHERE slug = ?1), ?2,
               (SELECT p.id FROM quiz_passages p JOIN quiz_categories c ON c.id = p.category_id
                 WHERE c.slug = ?1 AND p.title = ?3),
               ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 'published', ?18, ?19, ?20, ?21, ?22,
               ?23, ?24, ?25, ?26, ?27)`,
          )
          .bind(
            category.slug,
            question.guidance ? required(topics, question.guidance, "Gizli kategori") : null,
            question.passage ? required(passageTitles, question.passage, "Ortak metin") : null,
            question.kind,
            question.prompt ?? "",
            imageKey,
            image?.width ?? null,
            image?.height ?? null,
            question.imageAlt ?? "",
            ...options,
            choice ? question.correct : null,
            accepted,
            question.explanation ?? "",
            index,
            answerCount,
            correctCount,
            ...counts,
            stamp,
            stamp,
          ),
      );
      questions++;
    }
    await db.batch(statements);
  }
  return { categories: data.categories.length, questions };
}

// Ders notları: ÖRNEK kategoriler ve notlar. Notun metni panelde kaydedilen metinle aynı temizleyiciden geçer.
// Metindeki <img src="dosya.png"> görseli, paneldeki yüklemeyle aynı düzende (ders-notlari/<içerik özeti>.png)
// yazılır ve metinde anahtarıyla anılır.
async function seedNotes(env, stamp) {
  const db = env.DB;
  const data = await readJson("seed/ders-notlari.json");
  const uploaded = new Map();
  const statements = [];
  let notes = 0;
  for (const [categoryIndex, category] of data.categories.entries()) {
    statements.push(
      db
        .prepare(
          `INSERT INTO note_categories (slug, name, description, sort_order, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(category.slug, category.name, category.description, categoryIndex, stamp, stamp),
    );
    for (const [index, note] of category.notes.entries()) {
      let body = note.body;
      for (const match of body.matchAll(/<img src="([^"]+)"/g)) {
        const file = match[1];
        if (uploaded.has(file)) continue;
        const image = sanitizeImage(new Uint8Array(await readFile(`seed/media/ders-notlari/${file}`)));
        const key = await putPublicImage(env.MEDIA, NOTE_IMAGE_PREFIX, image);
        uploaded.set(file, `data-gorsel="${key}" width="${image.width}" height="${image.height}"`);
      }
      body = body.replace(/<img src="([^"]+)"/g, (_whole, file) => `<img ${uploaded.get(file)}`);
      const clean = sanitizeNoteHtml(body);
      if (clean.html.length > NOTE_LIMITS.bodyMax) throw new SeedError(`Ders notu çok uzun: ${note.slug}`);
      if (clean.images.length !== (body.match(/<img /g) ?? []).length) {
        throw new SeedError(`Ders notunun görseli temizleyiciden geçmedi: ${note.slug}`);
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO notes (category_id, slug, title, summary, body_html, status, sort_order, created_at,
               updated_at)
             VALUES ((SELECT id FROM note_categories WHERE slug = ?), ?, ?, ?, ?, 'published', ?, ?, ?)`,
          )
          .bind(category.slug, note.slug, note.title, note.summary, clean.html, index, stamp, stamp),
      );
      notes++;
    }
  }
  await db.batch(statements);
  return { categories: data.categories.length, notes };
}

/** Gizli kategorilerin ya da ana konuların kimlikleri, ada göre (hazır konular göçle gelir, adları birbirinden farklıdır). */
async function guidanceIds(db, table) {
  const { results } = await db.prepare(`SELECT id, name FROM ${table}`).all();
  return new Map(results.map((row) => [row.name, row.id]));
}

// Rehberliğin önerileri: ana konulara ve gizli kategorilere bağlı ders notları, videolar ve alıştırmalar.
async function seedGuidance(env, stamp) {
  const db = env.DB;
  const data = await readJson("seed/rehberlik.json");
  const targets = {
    note: await idsBySlug(db, "notes"),
    video: await idsBySlug(db, "videos"),
    quiz: await idsBySlug(db, "quiz_categories"),
    book: await idsBySlug(db, "books"),
  };
  const statements = [];
  let items = 0;
  for (const [table, column, owners] of [
    ["guidance_groups", "group_id", data.groups],
    ["guidance_topics", "topic_id", data.topics],
  ]) {
    const ids = await guidanceIds(db, table);
    for (const owner of owners) {
      const id = required(ids, owner.name, "Rehberlik konusu");
      if (owner.advice) {
        statements.push(db.prepare(`UPDATE ${table} SET advice_md = ? WHERE id = ?`).bind(owner.advice, id));
      }
      for (const [index, item] of owner.items.entries()) {
        const { kind, slug, note = "" } = item;
        const targetId = required(targets[kind] ?? new Map(), slug, "Önerilen içerik");
        statements.push(
          db
            .prepare(
              `INSERT INTO guidance_items (${column}, kind, ${kind}_id, note, sort_order, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(id, kind, targetId, note, index, stamp, stamp),
        );
        items++;
      }
    }
  }
  await db.batch(statements);
  return { items };
}

// Takvim: ÖRNEK kayıtlar. Kayıt türleri göçle gelir, adıyla bulunur.
async function seedCalendar(db, now, stamp) {
  const data = await readJson("seed/takvim.json");
  const { results } = await db.prepare("SELECT id, name FROM calendar_types").all();
  const types = new Map(results.map((row) => [row.name, row.id]));
  const quizzes = await idsBySlug(db, "quiz_categories");
  const notes = await idsBySlug(db, "notes");
  await db.batch(
    data.entries.map((entry) =>
      db
        .prepare(
          `INSERT INTO calendar_entries (type_id, day, start_time, title, description, quiz_id, note_id, link_url,
             status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)`,
        )
        .bind(
          required(types, entry.type, "Takvim türü"),
          toIstanbulDate(iso(now + entry.inDays * DAY)),
          entry.time ?? "",
          entry.title,
          entry.description ?? "",
          entry.quiz ? required(quizzes, entry.quiz, "Kendini Dene kategorisi") : null,
          entry.note ? required(notes, entry.note, "Ders notu") : null,
          entry.link ?? "",
          stamp,
          stamp,
        ),
    ),
  );
  return { entries: data.entries.length };
}

async function seedQuestions(env, ids, now) {
  const db = env.DB;
  const hashSecret = env.HASH_SECRET;
  const bookIds = await idsBySlug(db, "books");
  const statements = [];
  const pendingLinks = [];

  for (const question of DEMO_QUESTIONS) {
    const idempotencyKey = randomToken(18);
    const token = await trackingToken({ hashSecret }, idempotencyKey);
    const trackingHash = await sha256Hex(token);
    const notifyEnc = question.email
      ? await encryptJson(hashSecret, { email: question.email }, notifyAad(trackingHash))
      : null;
    const createdMs = now - (question.daysAgo ?? 0) * DAY - (question.hoursAgo ?? 0) * HOUR;
    const createdAt = iso(createdMs);
    const examId = required(ids.exams, question.exam, "Sınav");
    const bookId = question.book ? required(bookIds, question.book, "Kitap") : null;

    if (question.status === "published") {
      const answeredAt = iso(createdMs + 20 * HOUR);
      statements.push(
        db
          .prepare(
            `INSERT INTO questions (status, exam_id, topic_id, book_id, book_page, nickname, show_nickname, body,
                                    public_body, slug, answer_md, answer_video_id, tracking_hash, idempotency_key,
                                    notify_enc, consent_version, search_text, answered_by, created_at, updated_at,
                                    answered_at, published_at, like_count, dislike_count)
             VALUES ('published', ?, ?, ?, '', ?, 1, ?, ?, ?, ?, (SELECT id FROM videos WHERE youtube_id = ?), ?, ?,
                     NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            examId,
            required(ids.topics, question.topic, "Konu"),
            bookId,
            question.nickname,
            question.body,
            question.body,
            slugify(excerpt(question.body, 70), 70),
            question.answer,
            question.answerVideo ?? "",
            trackingHash,
            idempotencyKey,
            CONSENT_VERSION,
            foldForSearch(`${question.body} ${markdownToText(question.answer)}`),
            DEMO_ADMIN,
            createdAt,
            answeredAt,
            answeredAt,
            answeredAt,
            question.likes ?? 0,
            question.dislikes ?? 0,
          ),
      );
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO questions (status, exam_id, book_id, book_page, nickname, show_nickname, body, public_body,
                                    tracking_hash, idempotency_key, notify_enc, consent_version, created_at, updated_at)
             VALUES ('pending', ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            examId,
            bookId,
            question.bookPage ?? "",
            question.nickname,
            question.body,
            question.body,
            trackingHash,
            idempotencyKey,
            notifyEnc,
            CONSENT_VERSION,
            createdAt,
            createdAt,
          ),
      );
      pendingLinks.push(`${env.SITE_URL}/soru-takip#${token}`);
    }
  }

  const messageAt = iso(now - DEMO_MESSAGE.hoursAgo * HOUR);
  statements.push(
    db
      .prepare(
        `INSERT INTO contact_messages (name, email, phone, message, status, consent_version, idempotency_key,
                                       created_at, updated_at)
         VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
      )
      .bind(
        DEMO_MESSAGE.name,
        DEMO_MESSAGE.email,
        DEMO_MESSAGE.phone,
        DEMO_MESSAGE.message,
        CONSENT_VERSION,
        randomToken(18),
        messageAt,
        messageAt,
      ),
  );
  await db.batch(statements);
  return {
    published: DEMO_QUESTIONS.filter((question) => question.status === "published").length,
    pending: pendingLinks.length,
    pendingLinks,
  };
}

async function main(env) {
  if (!env.HASH_SECRET || env.HASH_SECRET.length < 32) {
    throw new SeedError('HASH_SECRET tanımlı değil. Önce "npm run setup" komutunu çalıştırın.');
  }
  if (!(await ensureEmptyDatabase(env.DB))) {
    console.log("Veritabanında zaten içerik var; örnek veriler yeniden yüklenmedi.");
    console.log('Her şeyi silip baştan kurmak için: "npm run db:reset"');
    return;
  }

  const now = Date.now();
  const stamp = iso(now);
  const ids = await seedTaxonomy(env.DB, stamp);
  const books = await seedBooks(env, ids.exams, stamp);
  const videos = await seedVideos(env, ids.topics, stamp);
  await seedChrome(env.DB, videos.channelUrl, books.publisher, stamp);
  const live = await seedLive(env.DB, now, stamp);
  const quiz = await seedQuiz(env, stamp);
  const notes = await seedNotes(env, stamp);
  const guidance = await seedGuidance(env, stamp);
  const calendar = await seedCalendar(env.DB, now, stamp);
  const questions = await seedQuestions(env, ids, now);

  console.log("✔ Örnek veriler yüklendi:");
  console.log(`  ${EXAMS.length} sınav, ${TOPICS.length} konu, ${books.count} kitap`);
  console.log(`  ${videos.series} video serisi, ${videos.videos} video (${videos.thumbnails} kapak görseli indirildi)`);
  if (videos.thumbnails < videos.videos && !options.offline) {
    console.log("  İndirilemeyen kapakların yerinde sitede yedek kapak görünür; internet bağlantısını denetleyin.");
  }
  console.log(`  ${live.count} planlanmış canlı yayın (yer tutucu: herkese açık, 7/24 süren bir YouTube yayını)`);
  console.log(
    `  Kendini Dene: ${quiz.categories} kategori, ${quiz.questions} örnek soru (görseller demo için çizildi)`,
  );
  console.log(`  Ders notları: ${notes.categories} kategori, ${notes.notes} örnek not (şema demo için çizildi)`);
  console.log(`  Rehberlik: ${guidance.items} öneri (taslak)`);
  console.log(`  Takvim: ${calendar.entries} örnek kayıt (günleri bugüne göre)`);
  console.log(`  ${questions.published} yayında ve ${questions.pending} bekleyen örnek soru, 1 örnek iletişim mesajı`);
  console.log("  Bekleyen örnek soruların takip bağlantıları (öğrencinin göreceği sayfa):");
  for (const link of questions.pendingLinks) console.log(`    ${link}`);
}

// remoteBindings: false: betik hiçbir koşulda Cloudflare'deki gerçek kaynaklara bağlanmaz.
// "wrangler dev --persist-to <klasör>" veriyi <klasör>/v3 altında tutar; getPlatformProxy ise yolu olduğu gibi alır.
const persistTo = options["persist-to"];
const { env, dispose } = await getPlatformProxy({
  persist: persistTo ? { path: join(persistTo, "v3") } : true,
  remoteBindings: false,
});
try {
  await main(env);
} catch (error) {
  if (error instanceof SeedError) console.error(`✖ ${error.message}`);
  else console.error("✖ Örnek veriler yüklenemedi:", error);
  console.error('  Yarım kalan veriyi temizleyip yeniden denemek için: "npm run db:reset"');
  process.exitCode = 1;
} finally {
  await dispose();
}
