import type { AppConfig } from "../../config.ts";
import type { BookSummary, QuestionSummary, Series, SocialLink, VideoSummary } from "../../data/public.ts";
import { formatDuration } from "../../lib/format.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import type { HomeCalendar } from "../../services/calendar.ts";
import { NOTES_PATH } from "../../shared/notes.ts";
import { QUIZ_PATH } from "../../shared/quiz.ts";
import { Icon } from "../icon.tsx";
import { HomeCalendarSection } from "./calendar.tsx";
import {
  BookCard,
  ExternalLabel,
  Markdown,
  Player,
  QuestionCard,
  questionCardMeta,
  SectionHead,
  VideoCard,
} from "./components.tsx";

export interface HomeData {
  books: BookSummary[];
  videos: VideoSummary[];
  questions: QuestionSummary[];
  series: Series[];
  /** Takvim bölümü; sıradaki kayıt yokken ya da panelden kapalıyken null. */
  calendar: HomeCalendar | null;
}

/** Vurgulu şeridin bir yarısı (Kendini Dene ya da Ders notları). */
interface BandHalf {
  id: string;
  title: string;
  text: string;
  button: string;
  href: string;
}

function BookStack(props: { config: AppConfig; books: BookSummary[]; badge: string }) {
  const covers = props.books.filter((book) => book.cover_key).slice(0, 3);
  return (
    <div class="book-stack">
      {covers.map((book) => (
        <span class="book-stack__item">
          <img
            src={mediaUrl(props.config, book.cover_key) ?? ""}
            alt={`${book.title} kitabının kapağı`}
            width={book.cover_width ?? 720}
            height={book.cover_height ?? 990}
            decoding="async"
          />
        </span>
      ))}
      {props.badge ? <span class="book-stack__badge">{props.badge}</span> : null}
    </div>
  );
}

export function HomePage(props: {
  config: AppConfig;
  settings: Settings;
  social: SocialLink[];
  data: HomeData;
  /** Kendini Dene'de yayında soru var: vurgulu şerit görünür (soru yokken şerit boş bir sayfaya götürmesin diye yoktur). */
  quizReady: boolean;
  /** Yayında ders notu var: şeridin öbür yarısı görünür. İkisi birden varken şerit dikey olarak ikiye bölünür. */
  notesReady: boolean;
}) {
  const { config, settings, data } = props;
  const home = settings.home;
  const heroImage = mediaUrl(config, home.heroImageKey);
  const youtube = props.social.find((link) => link.platform === "youtube");
  const [featured, ...others] = data.videos;
  const cardMeta = questionCardMeta(settings);
  const halves: BandHalf[] = [];
  if (props.quizReady) {
    halves.push({
      id: "kendini-dene-bandi-baslik",
      title: home.quizBandTitle,
      text: home.quizBandText,
      button: home.quizBandButton,
      href: QUIZ_PATH,
    });
  }
  if (props.notesReady) {
    halves.push({
      id: "ders-notlari-bandi-baslik",
      title: home.notesBandTitle,
      text: home.notesBandText,
      button: home.notesBandButton,
      href: NOTES_PATH,
    });
  }
  return (
    <>
      <section class="hero" aria-labelledby="giris-baslik">
        <div class="container hero__grid">
          <div>
            <h1 class="hero__title" id="giris-baslik">
              {home.heroTitle}
            </h1>
            <Markdown source={home.heroBodyMd} top={2} class="hero__body" />
          </div>
          {heroImage ? (
            <div class="hero__media">
              <img src={heroImage} alt={home.heroImageAlt} width={920} height={1058} fetchpriority="high" />
            </div>
          ) : (
            <BookStack config={config} books={data.books} badge={settings.site.tagline} />
          )}
        </div>
      </section>

      {data.books.length > 0 ? (
        <section class="section" aria-labelledby="kitaplar-baslik">
          <div class="container">
            <SectionHead id="kitaplar-baslik" title={home.booksTitle} lead={home.booksIntro}>
              <a class="link-arrow" href="/yayinlar">
                Bütün yayınlar <Icon name="arrow-right" />
              </a>
            </SectionHead>
            <div class="book-grid">
              {data.books.map((book) => (
                <BookCard config={config} book={book} />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {halves.length > 0 ? (
        <div class="band band--highlight">
          <div class={`container band__split${halves.length > 1 ? " band__split--two" : ""}`}>
            {halves.map((half) => (
              <section class="band__center band__half" aria-labelledby={half.id}>
                <h2 id={half.id}>{half.title}</h2>
                {half.text ? <p>{half.text}</p> : null}
                <a class="button button--ink" href={half.href}>
                  {half.button}
                </a>
              </section>
            ))}
          </div>
        </div>
      ) : null}

      {data.calendar ? <HomeCalendarSection texts={settings.calendar} calendar={data.calendar} /> : null}

      {featured ? (
        <section class="band band--ink" aria-labelledby="videolar-baslik">
          <div class="container">
            <div class="youtube-band">
              <div class="youtube-band__text">
                <h2 id="videolar-baslik">{home.videosBandTitle}</h2>
                {home.videosBandText ? <p>{home.videosBandText}</p> : null}
                <div class="button-row">
                  <a class="button" href="/videolar">
                    Bütün dersler
                  </a>
                  {youtube ? (
                    <a class="link-arrow" href={youtube.url} target="_blank" rel="noopener noreferrer">
                      <Icon name="youtube" /> YouTube kanalı
                      <ExternalLabel />
                    </a>
                  ) : null}
                </div>
                {data.series.length > 0 ? (
                  <ul class="youtube-band__list">
                    {data.series.map((series) => (
                      <li>
                        <a class="link-arrow" href={`/videolar#${series.slug}`}>
                          {series.name} <Icon name="arrow-right" />
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <div>
                <Player
                  config={config}
                  youtubeId={featured.youtube_id}
                  title={featured.title}
                  thumbnailKey={featured.thumbnail_key}
                />
                <p class="video-card__meta">
                  <a href={`/videolar/${featured.slug}`}>{featured.title}</a>
                  {featured.series_name ? ` · ${featured.series_name}` : ""}
                </p>
              </div>
            </div>
            {others.length > 0 ? (
              <div class="video-grid youtube-band__more">
                {others.map((video) => (
                  <VideoCard
                    config={config}
                    video={video}
                    meta={[video.series_name, formatDuration(video.duration_seconds)].filter(Boolean).join(" · ")}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {data.questions.length > 0 ? (
        <section class="section" aria-labelledby="sorular-baslik">
          <div class="container">
            <SectionHead id="sorular-baslik" title={home.questionsTitle}>
              <a class="link-arrow" href="/sorular">
                Bütün sorular <Icon name="arrow-right" />
              </a>
            </SectionHead>
            <div class="qa-grid">
              {data.questions.map((question) => (
                <QuestionCard question={question} meta={cardMeta} />
              ))}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
