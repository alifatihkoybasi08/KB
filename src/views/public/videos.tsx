import type { AppConfig } from "../../config.ts";
import type { Exam, Series, SocialLink, Topic, VideoDetail, VideoSummary } from "../../data/public.ts";
import { formatClock, formatDate, formatDuration } from "../../lib/format.ts";
import { watchUrl } from "../../lib/youtube.ts";
import { Icon } from "../icon.tsx";
import {
  Breadcrumb,
  EmptyState,
  ExternalLabel,
  FilterChips,
  Markdown,
  PageHead,
  Player,
  VideoCard,
  videoPath,
} from "./components.tsx";

function totalDuration(videos: VideoSummary[]): string {
  return formatDuration(videos.reduce((sum, video) => sum + (video.duration_seconds ?? 0), 0));
}

function lessonMeta(video: VideoSummary): string {
  return [video.series_position ? `${video.series_position}. ders` : "", formatDuration(video.duration_seconds)]
    .filter(Boolean)
    .join(" · ");
}

export function VideosPage(props: {
  config: AppConfig;
  intro: string;
  series: Series[];
  videos: VideoSummary[];
  topics: Topic[];
  topicSlug: string | undefined;
  youtube: SocialLink | undefined;
}) {
  const { config, series, videos, topics, topicSlug } = props;
  const activeTopic = topics.find((topic) => topic.slug === topicSlug);
  const grouped = series
    .map((item) => ({ series: item, videos: videos.filter((video) => video.series_id === item.id) }))
    .filter((group) => group.videos.length > 0);
  const loose = videos.filter((video) => video.series_id === null || !series.some((s) => s.id === video.series_id));

  return (
    <>
      <PageHead title="Videolar" lead={props.intro || undefined}>
        {props.youtube ? (
          <p>
            <a class="link-arrow" href={props.youtube.url} target="_blank" rel="noopener noreferrer">
              <Icon name="youtube" /> YouTube kanalına git
              <ExternalLabel />
            </a>
          </p>
        ) : null}
      </PageHead>
      <section class="section section--tight">
        <div class="container">
          {topics.length > 0 ? (
            <FilterChips
              label="Konuya göre"
              items={[
                { href: "/videolar", label: "Hepsi", current: !topicSlug },
                ...topics.map((topic) => ({
                  href: `/videolar?konu=${topic.slug}`,
                  label: topic.name,
                  current: topic.slug === topicSlug,
                })),
              ]}
            />
          ) : null}

          {videos.length === 0 ? (
            <EmptyState>
              <p>Bu konuda henüz video yok.</p>
              <p>
                <a href="/videolar">Bütün videoları göster</a>
              </p>
            </EmptyState>
          ) : activeTopic ? (
            <>
              <h2 class="visually-hidden">{activeTopic.name} videoları</h2>
              <div class="video-grid">
                {videos.map((video) => (
                  <VideoCard
                    config={config}
                    video={video}
                    meta={[series.find((s) => s.id === video.series_id)?.name, formatDuration(video.duration_seconds)]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                ))}
              </div>
            </>
          ) : (
            <>
              {grouped.map((group) => (
                <section class="series" id={group.series.slug} aria-labelledby={`seri-${group.series.slug}`}>
                  <div class="series__head">
                    <div>
                      <h2 id={`seri-${group.series.slug}`}>{group.series.name}</h2>
                      <p class="series__meta">
                        {group.videos.length} ders · toplam {totalDuration(group.videos)}
                      </p>
                    </div>
                    {group.series.youtube_playlist_id ? (
                      <a
                        class="link-arrow"
                        href={`https://www.youtube.com/playlist?list=${encodeURIComponent(group.series.youtube_playlist_id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        YouTube'da oynatma listesi <Icon name="external" />
                        <ExternalLabel />
                      </a>
                    ) : null}
                  </div>
                  {group.series.description_md ? <Markdown source={group.series.description_md} /> : null}
                  <div class="video-grid">
                    {group.videos.map((video) => (
                      <VideoCard config={config} video={video} meta={lessonMeta(video)} />
                    ))}
                  </div>
                </section>
              ))}
              {loose.length > 0 ? (
                <section class="series" aria-labelledby="seri-diger">
                  <div class="series__head">
                    <h2 id="seri-diger">Diğer videolar</h2>
                  </div>
                  <div class="video-grid">
                    {loose.map((video) => (
                      <VideoCard config={config} video={video} meta={formatDuration(video.duration_seconds)} />
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      </section>
    </>
  );
}

export function VideoPage(props: {
  config: AppConfig;
  video: VideoDetail;
  playlist: VideoSummary[];
  topics: Topic[];
  exams: Exam[];
}) {
  const { config, video, playlist, topics, exams } = props;
  const index = playlist.findIndex((item) => item.id === video.id);
  const previous = index > 0 ? playlist[index - 1] : undefined;
  const next = index >= 0 && index < playlist.length - 1 ? playlist[index + 1] : undefined;
  const inSeries = video.series_id !== null && playlist.length > 1;

  return (
    <section class="section section--tight">
      <div class="container">
        <Breadcrumb
          items={[
            { href: "/", label: "Ana sayfa" },
            { href: "/videolar", label: "Videolar" },
            ...(video.series_slug && video.series_name
              ? [{ href: `/videolar#${video.series_slug}`, label: video.series_name }]
              : []),
            { label: video.title },
          ]}
        />
        <div class="video-layout">
          <div>
            <Player
              config={config}
              youtubeId={video.youtube_id}
              title={video.title}
              thumbnailKey={video.thumbnail_key}
              eager
            />
            <h1 class="video-layout__title">{video.title}</h1>
            <p class="video-meta">
              {video.series_name ? (
                <span>
                  {video.series_name}
                  {video.series_position ? `, ${video.series_position}. ders` : ""}
                </span>
              ) : null}
              {video.duration_seconds ? <span>{formatDuration(video.duration_seconds)}</span> : null}
              {video.published_at ? (
                <span>
                  <time datetime={video.published_at}>{formatDate(video.published_at)}</time>
                </span>
              ) : null}
            </p>
            {topics.length + exams.length > 0 ? (
              <ul class="tags">
                {exams.map((exam) => (
                  <li>
                    <span class="tag">{exam.name}</span>
                  </li>
                ))}
                {topics.map((topic) => (
                  <li>
                    <a class="tag tag--soft" href={`/videolar?konu=${topic.slug}`}>
                      {topic.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {video.description_md ? <Markdown source={video.description_md} /> : null}
            <p>
              <a class="link-arrow" href={watchUrl(video.youtube_id)} target="_blank" rel="noopener noreferrer">
                <Icon name="youtube" /> YouTube'da izle, yorum yap
                <ExternalLabel />
              </a>
            </p>
            {previous || next ? (
              <nav class="pager" aria-label="Serideki diğer dersler">
                {previous ? (
                  <a href={videoPath(previous.slug)} rel="prev">
                    <span class="pager__dir">← Önceki ders</span>
                    <span class="pager__title">{previous.title}</span>
                  </a>
                ) : null}
                {next ? (
                  <a href={videoPath(next.slug)} rel="next">
                    <span class="pager__dir">Sonraki ders →</span>
                    <span class="pager__title">{next.title}</span>
                  </a>
                ) : null}
              </nav>
            ) : null}
          </div>
          {inSeries ? (
            <aside class="playlist" aria-labelledby="seri-listesi">
              <div class="playlist__head">
                <h2 id="seri-listesi">{video.series_name}</h2>
                <p>
                  {playlist.length} ders · toplam {totalDuration(playlist)}
                </p>
              </div>
              <ol class="playlist__list">
                {playlist.map((item, position) => (
                  <li class="playlist__item">
                    <a href={videoPath(item.slug)} aria-current={item.id === video.id ? "page" : undefined}>
                      <span class="playlist__no">{item.series_position ?? position + 1}</span>
                      <span>{item.title}</span>
                      <span class="playlist__time">{formatClock(item.duration_seconds)}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </aside>
          ) : null}
        </div>
      </div>
    </section>
  );
}
