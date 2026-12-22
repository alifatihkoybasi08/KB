// Herkese açık sayfalar ve formlar.

import type { Context } from "hono";
import { Hono } from "hono";
import { getCurrentStream } from "../data/live.ts";
import {
  getBook,
  getPublishedQuestion,
  getVideo,
  listBooks,
  listExams,
  listLatestVideos,
  listPublishedQuestions,
  listSeries,
  listTopics,
  listVideos,
} from "../data/public.ts";
import { pagination } from "../lib/db.ts";
import { deliverPendingEmails } from "../lib/email.ts";
import { isoDuration } from "../lib/format.ts";
import {
  deviceHash,
  ensureDeviceCookie,
  ensureDeviceHash,
  formChecked,
  formFiles,
  formText,
  freshForm,
  guardPublicForm,
  ipHash,
  readForm,
  readIdempotencyKey,
} from "../lib/forms.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { purgePages } from "../lib/page-cache.ts";
import { answerMediaPath } from "../lib/videos.ts";
import { loadHomeCalendar } from "../services/calendar.ts";
import {
  commentName,
  countComments,
  deleteCommentByToken,
  findCommentByToken,
  loadCommentTarget,
  publishedComments,
  submitComment,
} from "../services/comments.ts";
import { submitContact } from "../services/contact.ts";
import {
  deleteQuestionByToken,
  findQuestionByToken,
  parseTrackingInput,
  submitQuestion,
  type TrackedQuestion,
} from "../services/questions.ts";
import { castVote, parseVote } from "../services/votes.ts";
import { LIMITS } from "../shared/limits.ts";
import { excerpt, foldForSearch } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import {
  AskDonePage,
  type AskFormState,
  type AskFormValues,
  AskPage,
  EMPTY_ASK_VALUES,
  MyQuestionsPage,
  TrackDeletedPage,
  TrackFormPage,
  TrackResultPage,
} from "../views/public/ask.tsx";
import { BookPage, BooksPage } from "../views/public/books.tsx";
import {
  CommentDeletedPage,
  CommentDonePage,
  CommentFormPage,
  type CommentFormState,
  type CommentFormValues,
  CommentGonePage,
  CommentTrackFormPage,
  CommentTrackResultPage,
  commentFormPath,
  EMPTY_COMMENT_VALUES,
} from "../views/public/comments.tsx";
import { askerName, bookPath, questionCardMeta, questionPath, videoPath } from "../views/public/components.tsx";
import { HomePage } from "../views/public/home.tsx";
import { absoluteUrl, type Chrome } from "../views/public/layout.tsx";
import { LiveNote, LivePopup } from "../views/public/live.tsx";
import {
  AboutPage,
  type ContactFormState,
  type ContactFormValues,
  ContactPage,
  EMPTY_CONTACT_VALUES,
  KvkkPage,
} from "../views/public/pages.tsx";
import { QuestionPage, QuestionsPage, type ThreadData } from "../views/public/questions.tsx";
import { VideoPage, VideosPage } from "../views/public/videos.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

type Ctx = Context<AppEnv>;

const QUESTIONS_PER_PAGE = 12;
/** Üç fotoğraf ve metin alanları için gövde sınırı (tarayıcı fotoğrafları zaten küçültür). */
const ASK_BODY_LIMIT = LIMITS.question.imagesMax * LIMITS.question.imageMaxBytes + 256 * 1024;
/** Yorum: bir fotoğraf ve metin alanları. */
const COMMENT_BODY_LIMIT = LIMITS.comment.imagesMax * LIMITS.question.imageMaxBytes + 64 * 1024;
const CONTACT_BODY_LIMIT = 64 * 1024;
const TRACK_BODY_LIMIT = 8 * 1024;
/** Takip kutusu boş (ya da yalnız boşluk) gönderilince: aranacak bir şey yok, "bulamadım" denmez. */
const TRACK_EMPTY = "Takip bağlantını ya da kodunu yapıştır.";
const VOTE_BODY_LIMIT = 1024;

export const publicRoutes = new Hono<AppEnv>();

/** Sorgu parametresi: yalnız küçük harf, rakam ve tire (slug) kabul edilir. */
function slugParam(c: Ctx, name: string): string | undefined {
  const value = c.req.query(name);
  return value && /^[a-z0-9-]{1,80}$/.test(value) ? value : undefined;
}

function personJsonLd(chrome: Chrome) {
  const { config, settings, social } = chrome;
  return {
    "@type": "Person",
    "@id": `${config.origin}/#kisi`,
    name: settings.site.name,
    jobTitle: "Türkçe Öğretmeni",
    description: settings.site.description,
    url: `${config.origin}/hakkimda`,
    sameAs: social.map((link) => link.url),
  };
}

function breadcrumbJsonLd(chrome: Chrome, items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absoluteUrl(chrome.config, item.path),
    })),
  };
}

// ---------------------------------------------------------------------------------------------------
// Ana sayfa ve tanıtım sayfaları

publicRoutes.get("/", async (c) => {
  const chrome = await loadChrome(c);
  const db = c.env.DB;
  const nowMs = Date.now();
  const calendarTexts = chrome.settings.calendar;
  const [books, videos, questions, series, live, calendar] = await Promise.all([
    // Yalnız panelde "Ana sayfada göster" işaretli kitaplar; bütün kitaplar Yayınlar sayfasındadır.
    listBooks(db, { featuredOnly: true, limit: 8 }),
    listLatestVideos(db, 4),
    listPublishedQuestions(db, { limit: 3 }),
    listSeries(db),
    getCurrentStream(db, nowMs, { homeOnly: true }),
    // Takvim bölümü yalnız gösterilecek kayıt varken okunur (Sayfa metinleri → Takvim, "Ana sayfada göster").
    chrome.calendarReady && calendarTexts.showOnHome ? loadHomeCalendar(db, nowMs, calendarTexts.homeCount) : null,
  ]);
  c.set("csp", { youtube: true });
  const { config, settings } = chrome;
  return renderPublic(
    c,
    chrome,
    {
      title: settings.site.name,
      path: "/",
      nav: "home",
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@graph": [
            personJsonLd(chrome),
            {
              "@type": "WebSite",
              "@id": `${config.origin}/#site`,
              name: settings.site.name,
              url: `${config.origin}/`,
              inLanguage: "tr-TR",
              publisher: { "@id": `${config.origin}/#kisi` },
            },
          ],
        },
      ],
    },
    <>
      {live ? <LiveNote stream={live} texts={settings.live} nowMs={nowMs} /> : null}
      <HomePage
        config={config}
        settings={settings}
        social={chrome.social}
        data={{ books, videos, questions: questions.items, series, calendar }}
        quizReady={chrome.quizReady === true}
        notesReady={chrome.notesReady === true}
      />
    </>,
    {
      cacheable: true,
      // Canlı ya da en yakın planlanmış yayının geri sayım penceresi yalnız ana sayfada çıkar.
      overlay: live ? <LivePopup stream={live} texts={settings.live} nowMs={nowMs} /> : null,
    },
  );
});

publicRoutes.get("/hakkimda", async (c) => {
  const chrome = await loadChrome(c);
  const about = chrome.settings.about;
  return renderPublic(
    c,
    chrome,
    {
      title: about.title,
      description: excerpt(markdownToText(about.bodyMd), 160),
      path: "/hakkimda",
      nav: "about",
      type: "article",
      image: mediaUrl(chrome.config, about.imageKey),
      jsonLd: [{ "@context": "https://schema.org", "@type": "ProfilePage", mainEntity: personJsonLd(chrome) }],
    },
    <AboutPage config={chrome.config} settings={chrome.settings} />,
    { cacheable: true },
  );
});

publicRoutes.get("/kvkk", async (c) => {
  const chrome = await loadChrome(c);
  return renderPublic(
    c,
    chrome,
    {
      title: "KVKK Aydınlatma Metni",
      path: "/kvkk",
      description: "Kişisel verilerin işlenmesine ilişkin aydınlatma metni.",
    },
    <KvkkPage settings={chrome.settings} />,
    { cacheable: true },
  );
});

// ---------------------------------------------------------------------------------------------------
// Yayınlar

publicRoutes.get("/yayinlar", async (c) => {
  const examSlug = slugParam(c, "sinav");
  const chrome = await loadChrome(c);
  const [books, exams] = await Promise.all([listBooks(c.env.DB, { examSlug }), listExams(c.env.DB)]);
  const exam = exams.find((item) => item.slug === examSlug);
  const title = exam ? `${exam.name} kitapları` : "Yayınlar";
  // Sınav seçiliyse sınavın kendi açıklaması (yönetim paneli > Sınavlar), yoksa genel kitap açıklaması.
  const intro = exam?.description.trim() || chrome.settings.home.booksIntro;
  return renderPublic(
    c,
    chrome,
    {
      title,
      description: intro || chrome.settings.site.description,
      path: exam ? `/yayinlar?sinav=${exam.slug}` : "/yayinlar",
      nav: "books",
      noindex: Boolean(examSlug && !exam),
    },
    <BooksPage config={chrome.config} title={title} intro={intro} books={books} exams={exams} examSlug={exam?.slug} />,
    { cacheable: true },
  );
});

publicRoutes.get("/yayinlar/:slug{[a-z0-9-]+}", async (c) => {
  const slug = c.req.param("slug");
  const db = c.env.DB;
  const [chrome, found] = await Promise.all([loadChrome(c), getBook(db, slug)]);
  if (!found) throw new HttpError(404);
  const { book, exams } = found;
  const [questions, allBooks] = await Promise.all([
    listPublishedQuestions(db, { bookId: book.id, limit: 3 }),
    listBooks(db, { limit: 12 }),
  ]);
  const others = allBooks.filter((other) => other.id !== book.id).slice(0, 4);
  const { config, settings } = chrome;
  const cover = mediaUrl(config, book.cover_key);
  return renderPublic(
    c,
    chrome,
    {
      title: book.title,
      description: excerpt(markdownToText(book.description_md) || book.subtitle || book.title, 160),
      path: bookPath(book.slug),
      nav: "books",
      type: "book",
      image: cover,
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "Book",
          name: book.title,
          ...(book.subtitle ? { alternativeHeadline: book.subtitle } : {}),
          author: { "@type": "Person", name: settings.site.name, url: `${config.origin}/hakkimda` },
          ...(book.publisher_name ? { publisher: { "@type": "Organization", name: book.publisher_name } } : {}),
          ...(book.isbn ? { isbn: book.isbn } : {}),
          ...(/^\d+$/.test(book.page_count) ? { numberOfPages: Number(book.page_count) } : {}),
          ...(book.edition_year ? { datePublished: String(book.edition_year) } : {}),
          ...(cover ? { image: absoluteUrl(config, cover) } : {}),
          inLanguage: "tr",
          url: absoluteUrl(config, bookPath(book.slug)),
          ...(book.buy_links.length > 0
            ? { offers: book.buy_links.map((link) => ({ "@type": "Offer", url: link.url })) }
            : {}),
        },
        breadcrumbJsonLd(chrome, [
          { name: "Ana sayfa", path: "/" },
          { name: "Yayınlar", path: "/yayinlar" },
          { name: book.title, path: bookPath(book.slug) },
        ]),
      ],
    },
    <BookPage
      config={config}
      cardMeta={questionCardMeta(settings)}
      book={book}
      exams={exams}
      questions={questions.items}
      others={others}
      authorName={settings.site.name}
    />,
    { cacheable: true },
  );
});

// ---------------------------------------------------------------------------------------------------
// Videolar

publicRoutes.get("/videolar", async (c) => {
  const topicSlug = slugParam(c, "konu");
  const db = c.env.DB;
  const [chrome, series, videos, topics] = await Promise.all([
    loadChrome(c),
    listSeries(db),
    listVideos(db, { topicSlug }),
    listTopics(db),
  ]);
  const topic = topics.find((item) => item.slug === topicSlug);
  const title = topic ? `${topic.name} videoları` : "Videolar";
  // Konu seçiliyse konunun kendi açıklaması (yönetim paneli > Konular), yoksa genel video açıklaması.
  const intro = topic?.description.trim() || chrome.settings.home.videosBandText;
  return renderPublic(
    c,
    chrome,
    {
      title,
      description: intro || chrome.settings.site.description,
      path: topic ? `/videolar?konu=${topic.slug}` : "/videolar",
      nav: "videos",
      noindex: Boolean(topicSlug && !topic),
    },
    <VideosPage
      config={chrome.config}
      title={title}
      intro={intro}
      series={series}
      videos={videos}
      topics={topics}
      topicSlug={topic?.slug}
    />,
    { cacheable: true },
  );
});

publicRoutes.get("/videolar/:slug{[a-z0-9-]+}", async (c) => {
  const [chrome, found] = await Promise.all([loadChrome(c), getVideo(c.env.DB, c.req.param("slug"))]);
  if (!found) throw new HttpError(404);
  const { video } = found;
  const { config } = chrome;
  const thumb = mediaUrl(config, video.thumbnail_key);
  // Aynı ders birkaç yılın serisinde olabilir ("Cümlede Anlam 1"): sekme başlığı ve arama sonuçları seriyle ayrılır.
  const fullName = video.series_name ? `${video.title} · ${video.series_name}` : video.title;
  c.set("csp", { youtube: true });
  return renderPublic(
    c,
    chrome,
    {
      title: fullName,
      description: excerpt(
        markdownToText(video.description_md) || `${video.series_name ?? "Ders videosu"}: ${video.title}`,
        160,
      ),
      path: videoPath(video.slug),
      nav: "videos",
      type: "video.other",
      image: thumb,
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "VideoObject",
          name: fullName,
          description: markdownToText(video.description_md) || video.youtube_title || video.title,
          ...(thumb ? { thumbnailUrl: [absoluteUrl(config, thumb)] } : {}),
          ...(video.published_at ? { uploadDate: video.published_at } : {}),
          ...(isoDuration(video.duration_seconds) ? { duration: isoDuration(video.duration_seconds) } : {}),
          embedUrl: `https://www.youtube-nocookie.com/embed/${video.youtube_id}`,
          url: absoluteUrl(config, videoPath(video.slug)),
          inLanguage: "tr",
        },
        breadcrumbJsonLd(chrome, [
          { name: "Ana sayfa", path: "/" },
          { name: "Videolar", path: "/videolar" },
          { name: video.title, path: videoPath(video.slug) },
        ]),
      ],
    },
    <VideoPage config={config} video={video} playlist={found.playlist} topics={found.topics} exams={found.exams} />,
    { cacheable: true },
  );
});

// ---------------------------------------------------------------------------------------------------
// Soru-Cevap (yayındaki sorular)

publicRoutes.get("/sorular", async (c) => {
  const exam = slugParam(c, "sinav");
  const topic = slugParam(c, "konu");
  const rawSearch = (c.req.query("ara") ?? "").trim().slice(0, 100);
  const search = rawSearch.length >= 2 ? rawSearch : undefined;
  const { page, limit, offset } = pagination(c.req.query("sayfa"), QUESTIONS_PER_PAGE, 500);
  const db = c.env.DB;
  const [chrome, result, exams, topics] = await Promise.all([
    loadChrome(c),
    listPublishedQuestions(db, {
      examSlug: exam,
      topicSlug: topic,
      search: search ? foldForSearch(search) : undefined,
      limit,
      offset,
    }),
    listExams(db),
    listTopics(db),
  ]);
  const totalPages = Math.max(1, Math.ceil(result.total / QUESTIONS_PER_PAGE));
  if (page > totalPages && result.total > 0) throw new HttpError(404);
  const filters = { exam, topic, search };
  return renderPublic(
    c,
    chrome,
    {
      title: page > 1 ? `Soru-Cevap (sayfa ${page})` : "Soru-Cevap",
      description: "Öğrencilerin ALES ve DGS Türkçe sorularına verdiğim cevaplar.",
      path: page > 1 ? `/sorular?sayfa=${page}` : "/sorular",
      nav: "questions",
      // Arama ve süzgeç sonuçları dizinlenmez; yalnız ana liste ve sayfaları dizinlenir.
      noindex: Boolean(search || exam || topic),
    },
    <QuestionsPage
      cardMeta={questionCardMeta(chrome.settings)}
      questions={result.items}
      total={result.total}
      page={page}
      totalPages={totalPages}
      exams={exams}
      topics={topics}
      filters={filters}
    />,
    { cacheable: true },
  );
});

/** Soru sayfasında videonun ve ses kaydının başlıkları (Sayfa metinleri → Soru-Cevap). */
function threadLabels(settings: Chrome["settings"]): ThreadData["labels"] {
  return { video: settings.qa.videoLabel, audio: settings.qa.audioLabel };
}

function publicThread(
  config: Chrome["config"],
  settings: Chrome["settings"],
  question: Awaited<ReturnType<typeof getPublishedQuestion>>,
): ThreadData {
  if (!question) throw new Error("unreachable");
  const { question: q, images } = question;
  const toImage = (image: (typeof images)[number]) => ({
    src: mediaUrl(config, image.media_key) ?? "",
    width: image.width,
    height: image.height,
  });
  return {
    askerName: askerName(q),
    // Sorulduğu gün; hoca panelden gizleyebilir (Ayarlar → Soru alma).
    askedAt: settings.questions.showAskedDate ? q.created_at : null,
    body: q.public_body,
    questionImages: images.filter((image) => image.kind === "question").map(toImage),
    book: q.book_title ? { slug: q.book_slug, title: q.book_title, page: q.book_page } : null,
    answer: {
      markdown: q.answer_md,
      answeredAt: q.answered_at,
      images: images.filter((image) => image.kind === "answer").map(toImage),
      video: q.answer_youtube_id
        ? {
            youtubeId: q.answer_youtube_id,
            title: q.answer_video_title ?? settings.qa.videoLabel,
            thumbnailKey: q.answer_video_thumb,
            start: q.answer_video_start,
          }
        : null,
      upload:
        q.upload_video_id !== null
          ? {
              src: answerMediaPath(q.upload_video_id, "video"),
              poster: q.upload_video_poster ? answerMediaPath(q.upload_video_id, "poster") : null,
              width: q.upload_video_width ?? 1280,
              height: q.upload_video_height ?? 720,
            }
          : null,
      audio: q.upload_audio_id !== null ? { src: answerMediaPath(q.upload_audio_id, "audio") } : null,
    },
    labels: threadLabels(settings),
  };
}

publicRoutes.get("/sorular/:ref{[0-9]+(?:-[a-z0-9-]+)?}", async (c) => {
  const ref = c.req.param("ref");
  const id = Number.parseInt(ref, 10);
  if (!Number.isSafeInteger(id)) throw new HttpError(404);
  const [chrome, found] = await Promise.all([loadChrome(c), getPublishedQuestion(c.env.DB, id)]);
  if (!found) throw new HttpError(404);
  const { question } = found;
  const canonical = questionPath(question);
  // Eski ya da eksik kısa adla gelinirse kalıcı olarak doğru adrese yönlendirilir.
  if (`/sorular/${ref}` !== canonical) return c.redirect(canonical, 301);
  const [related, threads] = await Promise.all([
    listPublishedQuestions(c.env.DB, {
      topicSlug: question.topic_slug ?? undefined,
      examSlug: question.topic_slug ? undefined : (question.exam_slug ?? undefined),
      excludeId: question.id,
      limit: 3,
    }),
    publishedComments(c.env.DB, question.id),
  ]);
  const { config, settings } = chrome;
  if (question.answer_youtube_id) c.set("csp", { youtube: true });
  const answerText = markdownToText(question.answer_md);
  return renderPublic(
    c,
    chrome,
    {
      title: excerpt(question.public_body, 70),
      description: excerpt(answerText || question.public_body, 160),
      path: canonical,
      nav: "questions",
      type: "article",
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "QAPage",
          mainEntity: {
            "@type": "Question",
            name: excerpt(question.public_body, 110),
            text: question.public_body,
            answerCount: 1,
            ...(question.published_at ? { datePublished: question.published_at } : {}),
            author: { "@type": "Person", name: askerName(question) },
            acceptedAnswer: {
              "@type": "Answer",
              text: answerText,
              ...(question.answered_at ? { datePublished: question.answered_at } : {}),
              url: absoluteUrl(config, canonical),
              author: { "@type": "Person", name: settings.site.name, url: `${config.origin}/hakkimda` },
            },
          },
        },
      ],
    },
    <QuestionPage
      config={config}
      teacherName={settings.site.name}
      cardMeta={questionCardMeta(settings)}
      question={question}
      thread={publicThread(config, settings, found)}
      comments={{
        questionId: question.id,
        threads,
        count: countComments(threads),
        open: settings.comments.open,
        closedMessage: settings.comments.closedMessage,
        texts: {
          title: settings.qa.commentsTitle,
          intro: settings.qa.commentsIntro,
          empty: settings.qa.commentsEmpty,
          commentButton: settings.qa.commentButton,
          replyButton: settings.qa.replyButton,
        },
        labels: threadLabels(settings),
      }}
      related={related.items}
    />,
    { cacheable: true },
  );
});

// Soruyu beğenme / beğenmeme. Betik çalışıyorsa sayfa yenilenmeden (JSON yanıt), çalışmıyorsa form gönderilip
// soru sayfasına dönülür. Ziyaretçi cihaz çereziyle tanınır; aynı cihaz bir soruya tek oy verir.
publicRoutes.post("/sorular/:id{[0-9]{1,12}}/oy", async (c) => {
  const id = Number(c.req.param("id"));
  const form = await readForm(c, VOTE_BODY_LIMIT);
  const value = parseVote(form.get("oy"));
  if (value === null) throw new HttpError(422, "Oy anlaşılamadı. Lütfen sayfayı yenileyip tekrar dene.");
  const result = await castVote(c.env.DB, {
    questionId: id,
    voterHash: await ensureDeviceHash(c),
    ipHash: await ipHash(c),
    value,
  });
  if (!result) throw new HttpError(404, "Bu soru yayından kaldırılmış olabilir.");
  if (result.changed) {
    // Yalnız sorunun sayfası önbellekten silinir: betiksiz tarayıcı oydan sonra oraya döner. Listelerdeki (soru
    // kartları, ana sayfa) sayılar en geç PUBLIC_CACHE_SECONDS sonra tazelenir; oy veren kendi oyunu ve güncel
    // sayıları tarayıcısındaki kayıttan görür (src/client/site.ts). Silme sayısını oy sayaçları sınırlar
    // (src/services/votes.ts).
    c.executionCtx.waitUntil(purgePages(c.var.config.origin, [result.path]).catch(() => undefined));
  }
  if ((c.req.header("Accept") ?? "").includes("application/json")) {
    c.header("Cache-Control", "no-store");
    return c.json({ mine: result.mine, likes: result.likes, dislikes: result.dislikes, at: Date.now() });
  }
  return c.redirect(`${result.path}#oylar`, 303);
});

// ---------------------------------------------------------------------------------------------------
// Cevaplara yorum (src/services/comments.ts): form, gönderim ve takip. Form ayrı bir sayfadadır; soru sayfası
// önbellekte kalabilsin diye formun damgası ve anahtarı soru sayfasına girmez.

/** ?cevap=<id> ya da formdaki "cevap": cevap yazılan yorum. Yoksa null, biçimi bozuksa undefined. */
function parentParam(value: string | undefined): number | null | undefined {
  if (value === undefined || value === "") return null;
  return /^[0-9]{1,12}$/.test(value) ? Number(value) : undefined;
}

type LoadedTarget = NonNullable<Awaited<ReturnType<typeof loadCommentTarget>>>;

async function renderCommentForm(
  c: Ctx,
  chrome: Chrome,
  target: LoadedTarget,
  state: CommentFormState,
  status: 200 | 400 | 422 | 429 | 503 = 200,
) {
  // Günlük sınır için: gönderimle çerez gelmediyse yanıtta da yazılır (src/lib/submission-log.ts).
  ensureDeviceCookie(c);
  const { settings } = chrome;
  const { question, parent } = target;
  const title = parent ? settings.qa.replyButton : settings.qa.commentButton;
  return renderPublic(
    c,
    chrome,
    {
      title,
      path: commentFormPath(question.id, parent?.id),
      nav: "questions",
      noindex: true,
      turnstile: true,
    },
    <CommentFormPage
      config={chrome.config}
      title={title}
      question={{ id: question.id, path: questionPath(question), text: question.public_body }}
      parent={parent ? { id: parent.id, name: commentName(parent), text: parent.public_body } : null}
      formMd={settings.qa.commentFormMd}
      open={settings.comments.open}
      closedMessage={settings.comments.closedMessage}
      perDay={settings.comments.perDevicePerDay}
      state={state}
    />,
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/** Soru ya da cevap yazılan yorum yayında değil: soru hâlâ yayındaysa ona dönülür. */
async function renderCommentGone(c: Ctx, chrome: Chrome, questionId: number) {
  const question = await c.env.DB.prepare("SELECT id, slug FROM questions WHERE id = ? AND status = 'published'")
    .bind(questionId)
    .first<{ id: number; slug: string }>();
  return renderPublic(
    c,
    chrome,
    { title: "Bu soruya yorum yazılamıyor", path: commentFormPath(questionId), nav: "questions", noindex: true },
    <CommentGonePage questionPath={question ? questionPath(question) : null} />,
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

publicRoutes.get("/sorular/:id{[0-9]{1,12}}/yorum", async (c) => {
  const questionId = Number(c.req.param("id"));
  const parentId = parentParam(c.req.query("cevap"));
  if (parentId === undefined) throw new HttpError(404);
  const [chrome, target] = await Promise.all([loadChrome(c), loadCommentTarget(c.env.DB, questionId, parentId)]);
  if (!target) return renderCommentGone(c, chrome, questionId);
  const fresh = await freshForm(c, "yorum");
  return renderCommentForm(c, chrome, target, { values: { ...EMPTY_COMMENT_VALUES }, errors: {}, ...fresh });
});

publicRoutes.post("/sorular/:id{[0-9]{1,12}}/yorum", async (c) => {
  const questionId = Number(c.req.param("id"));
  const form = await readForm(c, COMMENT_BODY_LIMIT);
  const parentId = parentParam(formText(form, "cevap"));
  if (parentId === undefined)
    throw new HttpError(400, "Form bozuk görünüyor. Lütfen sayfayı yenileyip tekrar deneyin.");
  const [chrome, target] = await Promise.all([loadChrome(c), loadCommentTarget(c.env.DB, questionId, parentId)]);
  const values: CommentFormValues = {
    body: formText(form, "yorum"),
    nickname: formText(form, "takma_ad"),
    consent: formChecked(form, "onay"),
  };
  const files = formFiles(form, "fotograf");
  const photoNote = files.length > 0 ? " Fotoğrafı yeniden seçmen gerekiyor." : "";
  const retry = async (
    status: 400 | 422 | 429 | 503,
    errors: Record<string, string>,
    problem?: { title: string; message: string },
  ) => {
    // Soru ya da cevap yazılan yorum bu arada yayından kalktıysa form yerine bilgi sayfası.
    if (!target) return renderCommentGone(c, chrome, questionId);
    const fresh = await freshForm(c, "yorum");
    const withNote = problem ? { ...problem, message: problem.message + photoNote } : undefined;
    if (!problem && photoNote && Object.keys(errors).length > 0 && !errors.fotograf) {
      errors.fotograf = `Güvenlik nedeniyle fotoğraf formda tutulmaz.${photoNote}`;
    }
    return renderCommentForm(c, chrome, target, { values, errors, problem: withNote, ...fresh }, status);
  };

  const idempotencyKey = readIdempotencyKey(form);
  if (!idempotencyKey) {
    return retry(400, {}, { title: "Form bozuk görünüyor", message: "Lütfen sayfayı yenileyip tekrar deneyin." });
  }
  const guard = await guardPublicForm(c, form, "yorum");
  if (guard?.kind === "problem")
    return retry(guard.status as 400 | 503, {}, { title: guard.title, message: guard.message });
  if (guard?.kind === "field") return retry(400, { [guard.field]: guard.message });

  const result = await submitComment(
    { questionId, parentId, body: values.body, nickname: values.nickname, consent: values.consent },
    {
      env: c.env,
      config: c.var.config,
      settings: chrome.settings,
      idempotencyKey,
      ipHash: await ipHash(c),
      deviceHash: await deviceHash(c),
      files,
    },
  );

  switch (result.kind) {
    case "closed":
      return retry(503, {}, { title: "Yorum alımı şu an kapalı", message: chrome.settings.comments.closedMessage });
    case "gone":
      return renderCommentGone(c, chrome, questionId);
    case "invalid":
      return retry(422, result.errors);
    case "limited":
      return retry(429, {}, { title: "Günlük yorum sınırına ulaştın", message: result.message });
    case "created":
    case "repeated": {
      if (result.kind === "created" && result.notify) {
        c.executionCtx.waitUntil(deliverPendingEmails(c.env, c.var.config, 3).catch(() => undefined));
      }
      const isReply = parentId !== null;
      return renderPublic(
        c,
        chrome,
        {
          title: isReply ? "Cevabın bana ulaştı" : "Yorumun bana ulaştı",
          path: commentFormPath(questionId),
          nav: "questions",
          noindex: true,
        },
        <CommentDonePage
          config={c.var.config}
          afterSubmitMd={chrome.settings.qa.commentAfterSubmitMd}
          token={result.token}
          excerpt={result.excerpt}
          createdAt={result.createdAt}
          isReply={isReply}
          questionPath={target ? questionPath(target.question) : null}
          repeated={result.kind === "repeated"}
        />,
        { status: result.kind === "created" ? 201 : 200, headers: TRACK_HEADERS },
      );
    }
  }
});

publicRoutes.get("/yorum-takip", async (c) => {
  const chrome = await loadChrome(c);
  return renderPublic(
    c,
    chrome,
    { title: "Yorum takibi", path: "/yorum-takip", noindex: true },
    <CommentTrackFormPage />,
    { headers: TRACK_HEADERS },
  );
});

publicRoutes.post("/yorum-takip", async (c) => {
  const form = await readForm(c, TRACK_BODY_LIMIT);
  const raw = formText(form, "takip");
  const chrome = await loadChrome(c);
  const token = parseTrackingInput(raw);
  const tracked = token ? await findCommentByToken(c.env, c.var.config, token) : null;
  if (!token || !tracked) {
    return renderPublic(
      c,
      chrome,
      { title: "Yorum takibi", path: "/yorum-takip", noindex: true },
      <CommentTrackFormPage
        value={raw.slice(0, 300)}
        error={
          raw === ""
            ? TRACK_EMPTY
            : raw.includes("/soru-takip")
              ? "Bu bir soru takip bağlantısı. Sorunu soru takibi sayfasından açabilirsin."
              : "Bu bağlantıyla eşleşen bir yorum bulamadım. Bağlantıyı eksiksiz kopyaladığından emin ol; yorum silinmiş de olabilir."
        }
      />,
      { status: raw === "" ? 400 : 404, headers: TRACK_HEADERS },
    );
  }
  return renderPublic(
    c,
    chrome,
    { title: tracked.isReply ? "Cevabının durumu" : "Yorumunun durumu", path: "/yorum-takip", noindex: true },
    <CommentTrackResultPage
      teacherName={chrome.settings.site.name}
      labels={threadLabels(chrome.settings)}
      token={token}
      tracked={tracked}
    />,
    { headers: TRACK_HEADERS },
  );
});

publicRoutes.post("/yorum-takip/sil", async (c) => {
  const form = await readForm(c, TRACK_BODY_LIMIT);
  const token = parseTrackingInput(formText(form, "takip"));
  if (!token) throw new HttpError(400, "Takip bağlantısı geçersiz.");
  if (!formChecked(form, "silme_onayi")) throw new HttpError(400, "Silmek için onay kutusunu işaretlemelisin.");
  const result = await deleteCommentByToken(c.env, token);
  if (!result.deleted)
    throw new HttpError(404, "Bu bağlantıyla eşleşen bir yorum bulunamadı; daha önce silinmiş olabilir.");
  if (result.path) {
    c.executionCtx.waitUntil(purgePages(c.var.config.origin, [result.path]).catch(() => undefined));
  }
  const chrome = await loadChrome(c);
  return renderPublic(
    c,
    chrome,
    { title: result.isReply ? "Cevabın silindi" : "Yorumun silindi", path: "/yorum-takip", noindex: true },
    <CommentDeletedPage token={token} isReply={result.isReply} />,
    { headers: TRACK_HEADERS },
  );
});

// ---------------------------------------------------------------------------------------------------
// Soru sor

// Takip bağlantısını gösteren ve takip edilen sayfaların başlıkları: önbelleğe alınmaz. Referrer-Policy same-origin:
// dış sitelere hiçbir adres bilgisi gitmez, ama tarayıcı bu sayfalardaki formlarda kökeni (Origin) gizlemez
// (no-referrer, aynı siteye gönderilen formlarda "Origin: null" gönderilmesine yol açar).
const TRACK_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "same-origin" };

async function askBooks(db: D1Database) {
  const result = await db
    .prepare("SELECT slug, title FROM books WHERE status = 'published' ORDER BY sort_order, edition_year DESC, id")
    .all<{ slug: string; title: string }>();
  return result.results;
}

async function renderAsk(c: Ctx, chrome: Chrome, state: AskFormState, status: 200 | 400 | 422 | 429 | 503 = 200) {
  // Günlük sınır için: gönderimle çerez gelmediyse yanıtta da yazılır (src/lib/submission-log.ts).
  ensureDeviceCookie(c);
  const [exams, books] = await Promise.all([listExams(c.env.DB), askBooks(c.env.DB)]);
  const { settings } = chrome;
  return renderPublic(
    c,
    chrome,
    {
      title: "Soru sor",
      description: "ALES ve DGS Türkçe sorunu üye olmadan sor, fotoğrafını ekle.",
      path: "/soru-sor",
      nav: "ask",
      turnstile: true,
    },
    <AskPage
      config={chrome.config}
      introMd={settings.ask.introMd}
      open={settings.questions.open}
      closedMessage={settings.questions.closedMessage}
      perDay={settings.questions.perDevicePerDay}
      exams={exams}
      books={books}
      state={state}
    />,
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

publicRoutes.get("/soru-sor", async (c) => {
  const chrome = await loadChrome(c);
  const fresh = await freshForm(c, "soru");
  return renderAsk(c, chrome, { values: { ...EMPTY_ASK_VALUES }, errors: {}, ...fresh });
});

publicRoutes.post("/soru-sor", async (c) => {
  const form = await readForm(c, ASK_BODY_LIMIT);
  const chrome = await loadChrome(c);
  const values: AskFormValues = {
    exam: formText(form, "sinav"),
    body: formText(form, "soru"),
    book: formText(form, "kitap"),
    bookPage: formText(form, "sayfa"),
    nickname: formText(form, "takma_ad"),
    // Öğrenci e-postaları kapalıyken alan formda yoktur; elle gönderilen bir adres de saklanmaz.
    email: c.var.config.email.students ? formText(form, "eposta") : "",
    consent: formChecked(form, "onay"),
  };
  const files = formFiles(form, "fotograf");
  const photoNote = files.length > 0 ? " Fotoğrafları yeniden seçmen gerekiyor." : "";
  const retry = async (
    status: 400 | 422 | 429 | 503,
    errors: Record<string, string>,
    problem?: { title: string; message: string },
  ) => {
    const fresh = await freshForm(c, "soru");
    const withNote = problem ? { ...problem, message: problem.message + photoNote } : undefined;
    if (!problem && photoNote && Object.keys(errors).length > 0 && !errors.fotograf) {
      errors.fotograf = `Güvenlik nedeniyle fotoğraflar formda tutulmaz.${photoNote}`;
    }
    return renderAsk(c, chrome, { values, errors, problem: withNote, ...fresh }, status);
  };

  const idempotencyKey = readIdempotencyKey(form);
  if (!idempotencyKey) {
    return retry(400, {}, { title: "Form bozuk görünüyor", message: "Lütfen sayfayı yenileyip tekrar deneyin." });
  }
  const guard = await guardPublicForm(c, form, "soru");
  if (guard?.kind === "problem")
    return retry(guard.status as 400 | 503, {}, { title: guard.title, message: guard.message });
  if (guard?.kind === "field") return retry(400, { [guard.field]: guard.message });

  const result = await submitQuestion(
    {
      examSlug: values.exam,
      body: values.body,
      bookSlug: values.book,
      bookPage: values.bookPage,
      nickname: values.nickname,
      email: values.email,
      consent: values.consent,
    },
    {
      env: c.env,
      config: c.var.config,
      settings: chrome.settings,
      idempotencyKey,
      ipHash: await ipHash(c),
      deviceHash: await deviceHash(c),
      files,
    },
  );

  switch (result.kind) {
    case "closed":
      return retry(503, {}, { title: "Soru alımı şu an kapalı", message: chrome.settings.questions.closedMessage });
    case "invalid":
      return retry(422, result.errors);
    case "limited":
      return retry(429, {}, { title: "Günlük soru sınırına ulaştın", message: result.message });
    case "created":
    case "repeated": {
      if (result.kind === "created" && result.notify) {
        c.executionCtx.waitUntil(deliverPendingEmails(c.env, c.var.config, 3).catch(() => undefined));
      }
      return renderPublic(
        c,
        chrome,
        { title: "Sorun bana ulaştı", path: "/soru-sor", nav: "ask", noindex: true },
        <AskDonePage
          config={c.var.config}
          afterSubmitMd={chrome.settings.ask.afterSubmitMd}
          token={result.token}
          excerpt={result.excerpt}
          createdAt={result.createdAt}
          email={result.kind === "created" ? values.email : ""}
          repeated={result.kind === "repeated"}
        />,
        {
          status: result.kind === "created" ? 201 : 200,
          headers: TRACK_HEADERS,
        },
      );
    }
  }
});

// ---------------------------------------------------------------------------------------------------
// Soru takibi ve Sorularım

publicRoutes.get("/soru-takip", async (c) => {
  const chrome = await loadChrome(c);
  return renderPublic(c, chrome, { title: "Soru takibi", path: "/soru-takip", noindex: true }, <TrackFormPage />, {
    headers: TRACK_HEADERS,
  });
});

function trackThread(question: TrackedQuestion, settings: Chrome["settings"]): ThreadData {
  const toImage = (image: TrackedQuestion["images"][number]) => ({
    src: image.src,
    width: image.width,
    height: image.height,
  });
  const answered = question.status === "published" || question.status === "private";
  return {
    askerName: question.nickname || "Sen",
    askedAt: question.created_at,
    body: question.body,
    questionImages: question.images.filter((image) => image.kind === "question").map(toImage),
    book: question.book_title
      ? { slug: question.book_slug, title: question.book_title, page: question.book_page }
      : null,
    answer: answered
      ? {
          markdown: question.answer_md,
          answeredAt: question.answered_at,
          images: question.images.filter((image) => image.kind === "answer").map(toImage),
          video: question.video_youtube_id
            ? {
                youtubeId: question.video_youtube_id,
                title: question.video_title ?? settings.qa.videoLabel,
                thumbnailKey: question.video_thumb,
                start: question.answer_video_start,
              }
            : null,
          upload: question.upload,
          audio: question.audio,
        }
      : null,
    labels: threadLabels(settings),
  };
}

publicRoutes.post("/soru-takip", async (c) => {
  const form = await readForm(c, TRACK_BODY_LIMIT);
  const raw = formText(form, "takip");
  const chrome = await loadChrome(c);
  const token = parseTrackingInput(raw);
  const question = token ? await findQuestionByToken(c.env, c.var.config, token) : null;
  if (!token || !question) {
    return renderPublic(
      c,
      chrome,
      { title: "Soru takibi", path: "/soru-takip", noindex: true },
      <TrackFormPage
        value={raw.slice(0, 300)}
        error={
          raw === ""
            ? TRACK_EMPTY
            : raw.includes("/yorum-takip")
              ? "Bu bir yorum takip bağlantısı. Yorumunu yorum takibi sayfasından açabilirsin."
              : "Bu bağlantıyla eşleşen bir soru bulamadım. Bağlantıyı eksiksiz kopyaladığından emin ol; soru silinmiş de olabilir."
        }
      />,
      { status: raw === "" ? 400 : 404, headers: TRACK_HEADERS },
    );
  }
  if (question.video_youtube_id) c.set("csp", { youtube: true });
  return renderPublic(
    c,
    chrome,
    { title: "Sorunun durumu", path: "/soru-takip", noindex: true },
    <TrackResultPage
      config={c.var.config}
      teacherName={chrome.settings.site.name}
      token={token}
      status={question.status}
      createdAt={question.created_at}
      rejectionReason={question.rejection_reason}
      publicPath={question.status === "published" ? questionPath(question) : null}
      thread={trackThread(question, chrome.settings)}
    />,
    { headers: TRACK_HEADERS },
  );
});

publicRoutes.post("/soru-takip/sil", async (c) => {
  const form = await readForm(c, TRACK_BODY_LIMIT);
  const token = parseTrackingInput(formText(form, "takip"));
  if (!token) throw new HttpError(400, "Takip bağlantısı geçersiz.");
  if (!formChecked(form, "silme_onayi")) throw new HttpError(400, "Silmek için onay kutusunu işaretlemelisin.");
  const result = await deleteQuestionByToken(c.env, token);
  if (!result.deleted)
    throw new HttpError(404, "Bu bağlantıyla eşleşen bir soru bulunamadı; daha önce silinmiş olabilir.");
  if (result.path) {
    c.executionCtx.waitUntil(purgePages(c.var.config.origin, [result.path, "/sorular", "/"]).catch(() => undefined));
  }
  const chrome = await loadChrome(c);
  return renderPublic(
    c,
    chrome,
    { title: "Sorun silindi", path: "/soru-takip", noindex: true },
    <TrackDeletedPage token={token} />,
    { headers: TRACK_HEADERS },
  );
});

publicRoutes.get("/sorularim", async (c) => {
  const chrome = await loadChrome(c);
  return renderPublic(
    c,
    chrome,
    { title: "Sorularım", path: "/sorularim", nav: "questions", noindex: true },
    <MyQuestionsPage />,
    { headers: { "Cache-Control": "no-store" } },
  );
});

// ---------------------------------------------------------------------------------------------------
// İletişim

async function renderContact(
  c: Ctx,
  chrome: Chrome,
  state: ContactFormState,
  sent: boolean,
  status: 200 | 400 | 422 | 429 | 503 = 200,
) {
  return renderPublic(
    c,
    chrome,
    {
      title: "İletişim",
      description: "Kadir Başar'a kitaplar, dersler ve iş birlikleri için ulaşın.",
      path: "/iletisim",
      nav: "contact",
      turnstile: !sent,
    },
    <ContactPage config={chrome.config} settings={chrome.settings} sent={sent} state={state} />,
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

publicRoutes.get("/iletisim", async (c) => {
  const chrome = await loadChrome(c);
  const sent = c.req.query("durum") === "gonderildi";
  if (sent) c.set("noindex", true);
  const fresh = await freshForm(c, "iletisim");
  return renderContact(c, chrome, { values: { ...EMPTY_CONTACT_VALUES }, errors: {}, ...fresh }, sent);
});

publicRoutes.post("/iletisim", async (c) => {
  const form = await readForm(c, CONTACT_BODY_LIMIT);
  const chrome = await loadChrome(c);
  const values: ContactFormValues = {
    name: formText(form, "ad"),
    email: formText(form, "eposta"),
    phone: formText(form, "telefon"),
    message: formText(form, "mesaj"),
    consent: formChecked(form, "onay"),
  };
  const retry = async (
    status: 400 | 422 | 429 | 503,
    errors: Record<string, string>,
    problem?: { title: string; message: string },
  ) => renderContact(c, chrome, { values, errors, problem, ...(await freshForm(c, "iletisim")) }, false, status);

  const idempotencyKey = readIdempotencyKey(form);
  if (!idempotencyKey) {
    return retry(400, {}, { title: "Form bozuk görünüyor", message: "Lütfen sayfayı yenileyip tekrar deneyin." });
  }
  const guard = await guardPublicForm(c, form, "iletisim");
  if (guard?.kind === "problem")
    return retry(guard.status as 400 | 503, {}, { title: guard.title, message: guard.message });
  if (guard?.kind === "field") return retry(400, { [guard.field]: guard.message });

  const result = await submitContact(values, {
    env: c.env,
    config: c.var.config,
    settings: chrome.settings,
    idempotencyKey,
    ipHash: await ipHash(c),
  });
  switch (result.kind) {
    case "closed":
      return retry(503, {}, { title: "İletişim formu şu an kapalı", message: "Lütfen e-posta ile ulaşın." });
    case "invalid":
      return retry(422, result.errors);
    case "limited":
      return retry(429, {}, { title: "Çok fazla mesaj", message: result.message });
    case "sent":
      if (result.notify) c.executionCtx.waitUntil(deliverPendingEmails(c.env, c.var.config, 3).catch(() => undefined));
      return c.redirect("/iletisim?durum=gonderildi", 303);
  }
});
