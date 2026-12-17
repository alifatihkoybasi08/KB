import type { AppConfig } from "../../config.ts";
import type { Exam, QuestionDetail, QuestionSummary, Topic } from "../../data/public.ts";
import { formatClockFrom, formatDate, formatNumber } from "../../lib/format.ts";
import { excerpt } from "../../shared/text.ts";
import { Icon } from "../icon.tsx";
import { type CommentsData, CommentsSection } from "./comments.tsx";
import {
  Breadcrumb,
  bookPath,
  EmptyState,
  FilterChips,
  initial,
  Markdown,
  PageHead,
  Pagination,
  PlainText,
  Player,
  QuestionCard,
  type QuestionCardMeta,
  QuestionTags,
  QuestionVotes,
  SectionHead,
  teacherInitials,
} from "./components.tsx";

export interface ThreadImage {
  src: string;
  width: number;
  height: number;
}

export interface ThreadData {
  askerName: string;
  /** Sorulduğu gün; panelden gizlendiyse (Ayarlar → Soru alma) null. */
  askedAt: string | null;
  body: string;
  questionImages: ThreadImage[];
  book: { slug: string | null; title: string | null; page: string } | null;
  answer: {
    markdown: string;
    answeredAt: string | null;
    images: ThreadImage[];
    video: { youtubeId: string; title: string; thumbnailKey: string | null; start: number | null } | null;
    /** Hocanın panelden yüklediği video: sitenin içinde, tarayıcının kendi oynatıcısıyla. */
    upload: { src: string; poster: string | null; width: number; height: number } | null;
    /** Hocanın panelden yüklediği ses kaydı (bir soruda video ya da ses kaydından en çok biri olur). */
    audio: { src: string } | null;
  } | null;
  /** Videonun ve ses kaydının başlıkları (Sayfa metinleri → Soru-Cevap). */
  labels: { video: string; audio: string };
}

function ImageGrid(props: { images: ThreadImage[]; label: string }) {
  if (props.images.length === 0) return null;
  return (
    <div class="qa-images">
      {props.images.map((image, index) => (
        <a href={image.src} target="_blank" rel="noopener">
          <img
            src={image.src}
            alt={`${props.label} ${index + 1}`}
            width={image.width}
            height={image.height}
            loading="lazy"
            decoding="async"
          />
          <span class="visually-hidden"> (büyük hali yeni sekmede açılır)</span>
        </a>
      ))}
    </div>
  );
}

/** Soru ve cevabı konuşma balonları olarak gösterir (yayındaki soru sayfası ve takip sayfası ortak). */
export function QaThread(props: { config: AppConfig; teacherName: string; thread: ThreadData }) {
  const { thread } = props;
  const answer = thread.answer;
  return (
    <div class="qa-thread">
      <article class="qa-bubble" aria-label="Soru">
        <div class="qa-bubble__who">
          <span class="avatar avatar--student" aria-hidden="true">
            {initial(thread.askerName)}
          </span>
          <div>
            <strong>{thread.askerName}</strong>
            {thread.askedAt ? <span>{formatDate(thread.askedAt)}</span> : null}
          </div>
        </div>
        <PlainText text={thread.body} class="qa-bubble__text" />
        {thread.book?.title ? (
          <p>
            Kitap: {thread.book.slug ? <a href={bookPath(thread.book.slug)}>{thread.book.title}</a> : thread.book.title}
            {thread.book.page ? `, ${thread.book.page}` : ""}
          </p>
        ) : null}
        <ImageGrid images={thread.questionImages} label="Sorunun fotoğrafı" />
      </article>
      {answer ? (
        <article class="qa-bubble qa-bubble--answer" aria-label="Cevap">
          <div class="qa-bubble__who">
            <span class="avatar" aria-hidden="true">
              {teacherInitials(props.teacherName)}
            </span>
            <div>
              <strong>{props.teacherName}</strong>
              {answer.answeredAt ? <span>{formatDate(answer.answeredAt)}</span> : null}
            </div>
          </div>
          {answer.markdown ? <Markdown source={answer.markdown} top={2} class="qa-bubble__text" /> : null}
          <ImageGrid images={answer.images} label="Çözüm fotoğrafı" />
          {answer.upload ? (
            <div class="qa-video">
              <p class="qa-video__label">{thread.labels.video}</p>
              {/* Kapak varsa video oynatılana kadar indirilmez; yoksa ilk karesi için yalnız başı istenir. */}
              {/* biome-ignore lint/a11y/useMediaCaption: Hocanın yüklediği videoların altyazı dosyası yok; cevabın metni sayfada. */}
              <video
                class="qa-video__file"
                src={answer.upload.src}
                poster={answer.upload.poster ?? undefined}
                width={answer.upload.width}
                height={answer.upload.height}
                preload={answer.upload.poster ? "none" : "metadata"}
                controls
                playsinline
                aria-label={thread.labels.video}
              />
            </div>
          ) : null}
          {answer.audio ? (
            <div class="qa-video qa-audio">
              <p class="qa-video__label">{thread.labels.audio}</p>
              {/* Oynatılana kadar yalnız başı (süresi) indirilir. */}
              {/* biome-ignore lint/a11y/useMediaCaption: Hocanın ses kayıtlarının yazıya dökümü yok; cevabın metni sayfada. */}
              <audio
                class="qa-audio__file"
                src={answer.audio.src}
                preload="metadata"
                controls
                aria-label={thread.labels.audio}
              />
            </div>
          ) : null}
          {answer.video ? (
            <div class="qa-video">
              <p class="qa-video__label">
                {/* Cevaba ayrıca video yüklendiyse iki aynı başlık olmasın: YouTube videosu kendi adıyla anılır. */}
                {answer.upload ? answer.video.title : thread.labels.video}
                {answer.video.start ? ` (${formatClockFrom(answer.video.start)} itibaren)` : ""}
              </p>
              <Player
                config={props.config}
                youtubeId={answer.video.youtubeId}
                title={answer.video.title}
                thumbnailKey={answer.video.thumbnailKey}
                start={answer.video.start}
              />
            </div>
          ) : null}
        </article>
      ) : null}
    </div>
  );
}

export interface QuestionFilters {
  exam: string | undefined;
  topic: string | undefined;
  search: string | undefined;
}

export function questionsHref(filters: QuestionFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.exam) params.set("sinav", filters.exam);
  if (filters.topic) params.set("konu", filters.topic);
  if (filters.search) params.set("ara", filters.search);
  if (page > 1) params.set("sayfa", String(page));
  const query = params.toString();
  return query ? `/sorular?${query}` : "/sorular";
}

export function QuestionsPage(props: {
  cardMeta: QuestionCardMeta;
  questions: QuestionSummary[];
  total: number;
  page: number;
  totalPages: number;
  exams: Exam[];
  topics: Topic[];
  filters: QuestionFilters;
}) {
  const { filters } = props;
  const filtered = Boolean(filters.exam || filters.topic || filters.search);
  return (
    <>
      <PageHead title="Soru-Cevap">
        <div class="button-row hero__actions">
          <a class="button" href="/soru-sor">
            Soru sor
          </a>
          <a class="button button--outline" href="/sorularim">
            Sorularım
          </a>
        </div>
      </PageHead>
      <section class="section section--tight">
        <div class="container">
          {/* biome-ignore lint/a11y/useSemanticElements: <search> öğesi eski tarayıcılarda yer işareti olarak tanınmıyor. */}
          <form class="search" role="search" method="get" action="/sorular">
            {filters.exam ? <input type="hidden" name="sinav" value={filters.exam} /> : null}
            {filters.topic ? <input type="hidden" name="konu" value={filters.topic} /> : null}
            <label class="visually-hidden" for="soru-arama">
              Sorularda ara
            </label>
            <input
              class="input"
              id="soru-arama"
              type="search"
              name="ara"
              value={filters.search ?? ""}
              maxlength={100}
              placeholder="Sorularda ara: paragraf, sözel mantık…"
            />
            <button class="button button--ink" type="submit">
              <Icon name="search" /> Ara
            </button>
          </form>
          {props.exams.length > 1 ? (
            <FilterChips
              label="Sınav"
              items={[
                { href: questionsHref({ ...filters, exam: undefined }), label: "Hepsi", current: !filters.exam },
                ...props.exams.map((exam) => ({
                  href: questionsHref({ ...filters, exam: exam.slug }),
                  label: exam.name,
                  current: exam.slug === filters.exam,
                })),
              ]}
            />
          ) : null}
          {props.topics.length > 0 ? (
            <FilterChips
              label="Konu"
              items={[
                { href: questionsHref({ ...filters, topic: undefined }), label: "Hepsi", current: !filters.topic },
                ...props.topics.map((topic) => ({
                  href: questionsHref({ ...filters, topic: topic.slug }),
                  label: topic.name,
                  current: topic.slug === filters.topic,
                })),
              ]}
            />
          ) : null}
          {filtered ? (
            <p role="status">
              {formatNumber(props.total)} soru bulundu. <a href="/sorular">Süzgeçleri temizle</a>
            </p>
          ) : null}
          {props.questions.length > 0 ? (
            <>
              {/* Kartların başlıkları h3: ekran okuyucunun başlık sırası atlamasın diye listenin görünmeyen başlığı. */}
              <h2 class="visually-hidden">Sorular</h2>
              <div class="qa-grid">
                {props.questions.map((question) => (
                  <QuestionCard question={question} meta={props.cardMeta} />
                ))}
              </div>
            </>
          ) : (
            <EmptyState>
              <p>{filtered ? "Bu aramaya uyan bir soru bulamadım." : "Henüz yayınlanmış soru yok."}</p>
              <p>
                <a class="button" href="/soru-sor">
                  İlk soruyu sen sor
                </a>
              </p>
            </EmptyState>
          )}
          <Pagination page={props.page} totalPages={props.totalPages} href={(page) => questionsHref(filters, page)} />
        </div>
      </section>
    </>
  );
}

export function QuestionPage(props: {
  config: AppConfig;
  teacherName: string;
  cardMeta: QuestionCardMeta;
  question: QuestionDetail;
  thread: ThreadData;
  /** Cevabın altındaki yorumlar. */
  comments: CommentsData;
  related: QuestionSummary[];
}) {
  const { question } = props;
  return (
    <>
      <section class="section section--tight">
        <div class="container container--narrow">
          <Breadcrumb
            items={[
              { href: "/", label: "Ana sayfa" },
              { href: "/sorular", label: "Soru-Cevap" },
              { label: excerpt(question.public_body, 40) },
            ]}
          />
          <h1 class="visually-hidden">Soru: {excerpt(question.public_body, 120)}</h1>
          <div class="question-head">
            <QuestionTags question={question} linked />
          </div>
          <QaThread config={props.config} teacherName={props.teacherName} thread={props.thread} />
          <QuestionVotes question={question} />
          <CommentsSection teacherName={props.teacherName} data={props.comments} />
          <div class="band__center question-cta">
            <p>Senin de takıldığın bir soru mu var?</p>
            <a class="button" href="/soru-sor">
              Soru sor
            </a>
          </div>
        </div>
      </section>
      {props.related.length > 0 ? (
        <section class="section section--tight" aria-labelledby="benzer-sorular">
          <div class="container">
            <SectionHead id="benzer-sorular" title="Benzer sorular">
              <a class="link-arrow" href="/sorular">
                Bütün sorular <Icon name="arrow-right" />
              </a>
            </SectionHead>
            <div class="qa-grid">
              {props.related.map((item) => (
                <QuestionCard question={item} meta={props.cardMeta} />
              ))}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
