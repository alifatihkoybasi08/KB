// Herkese açık sayfalarda tekrar eden parçalar. Öğrencinin yazdığı metinler her zaman düz metin olarak
// (kaçırılarak) basılır; yalnız yöneticinin yazdığı Markdown, güvenli işleyiciden geçip HTML olur.

import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import type { AnswerKind, BookLink, BookSummary, QuestionSummary, VideoSummary } from "../../data/public.ts";
import { formatClock, formatDate, formatNumber } from "../../lib/format.ts";
import { type HeadingTop, markdownToText, renderMarkdown, renderPlainText } from "../../lib/markdown.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import { watchUrl } from "../../lib/youtube.ts";
import { bookPath, videoPath } from "../../shared/paths.ts";
import { excerpt } from "../../shared/text.ts";
import { Icon } from "../icon.tsx";

export { bookPath, videoPath };

export interface Crumb {
  href?: string;
  label: string;
}

export function Prose(props: { html: string; class?: string }) {
  return <div class={props.class ? `prose ${props.class}` : "prose"}>{raw(props.html)}</div>;
}

/**
 * Yöneticinin yazdığı Markdown metni. `top`, metnin en üst başlıklarının düzeyidir: sayfa başlığının (h1) hemen
 * altındaki metin 2, bir bölüm başlığının (h2) altındaki 3 (src/lib/markdown.ts).
 */
export function Markdown(props: { source: string; top: HeadingTop; class?: string }) {
  return <Prose html={renderMarkdown(props.source, props.top)} class={props.class} />;
}

/** Öğrencinin yazdığı metin: hiçbir biçimlendirme yorumlanmaz. */
export function PlainText(props: { text: string; class?: string }) {
  return <Prose html={renderPlainText(props.text)} class={props.class} />;
}

export function Breadcrumb(props: { items: Crumb[] }) {
  return (
    <nav aria-label="Bulunduğunuz yer">
      <ol class="breadcrumb">
        {props.items.map((item) => (
          <li>{item.href ? <a href={item.href}>{item.label}</a> : <span aria-current="page">{item.label}</span>}</li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHead(props: {
  title: string;
  lead?: Child;
  breadcrumb?: Crumb[];
  /** Sayfanın içeriği dar sütundaysa başlık da o sütunun içinde durur. */
  narrow?: boolean;
  /** Başlık (ve varsa giriş yazısı) yatayda ortalanır. */
  center?: boolean;
  children?: Child;
}) {
  return (
    <div class={props.center ? "page-head page-head--center" : "page-head"}>
      <div class={props.narrow ? "container container--narrow" : "container"}>
        {props.breadcrumb ? <Breadcrumb items={props.breadcrumb} /> : null}
        <h1>{props.title}</h1>
        {props.lead ? <p class="page-head__lead">{props.lead}</p> : null}
        {props.children}
      </div>
    </div>
  );
}

export function SectionHead(props: { title: string; lead?: string; id?: string; center?: boolean; children?: Child }) {
  return (
    <div class={props.center ? "section__head section__head--center" : "section__head"}>
      <div>
        <h2 id={props.id}>{props.title}</h2>
        {props.lead ? <p class="section__lead">{props.lead}</p> : null}
      </div>
      {props.children}
    </div>
  );
}

export function ExternalLabel() {
  return <span class="visually-hidden"> (yeni sekmede açılır)</span>;
}

export function questionPath(question: { id: number; slug: string }): string {
  return question.slug ? `/sorular/${question.id}-${question.slug}` : `/sorular/${question.id}`;
}

export function BookCover(props: {
  config: AppConfig;
  book: Pick<BookSummary, "title" | "cover_key" | "cover_width" | "cover_height">;
  eager?: boolean;
  alt?: string;
}) {
  const src = mediaUrl(props.config, props.book.cover_key);
  if (!src) return <span class="cover-placeholder">{props.book.title}</span>;
  return (
    <img
      src={src}
      alt={props.alt ?? ""}
      width={props.book.cover_width ?? 720}
      height={props.book.cover_height ?? 990}
      loading={props.eager ? "eager" : "lazy"}
      decoding="async"
    />
  );
}

/** Kitabın satın alma bağlantıları: ilki öne çıkar. Kitap sayfasında ve seçim penceresinde aynı görünür. */
export function BuyLinks(props: { links: BookLink[] }) {
  return (
    <ul class="buy-links">
      {props.links.map((link, index) => (
        <li>
          <a
            class={index === 0 ? "button" : "button button--ink"}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {link.label}
            <Icon name="external" />
            <ExternalLabel />
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Birden fazla mağazada satılan kitabın "Satın al" düğmesi: ziyaretçiye mağaza seçtiren bir pencere açar
 * (src/client/site.ts, initBuyDialogs). Betik çalışmazsa bağlantı, kitap sayfasındaki satın alma bölümüne
 * gider; aynı seçenekler orada da vardır. Bir sayfada her kitabın en çok bir kartı olduğundan kimlikler tekildir.
 */
function BuyChooser(props: { book: BookSummary; href: string }) {
  const { book } = props;
  const id = `satin-al-${book.id}`;
  return (
    <>
      <a class="button button--small" href={`${props.href}#satin-al`} data-buy-open={id} aria-haspopup="dialog">
        Satın al<span class="visually-hidden">: {book.title}</span>
      </a>
      <dialog class="buy-dialog" id={id} aria-labelledby={`${id}-baslik`}>
        <div class="buy-dialog__box">
          <button type="button" class="buy-dialog__close" data-buy-close>
            <Icon name="close" />
            <span class="visually-hidden">Kapat</span>
          </button>
          <p class="buy-dialog__eyebrow">Satın al</p>
          <h2 class="buy-dialog__title" id={`${id}-baslik`}>
            {book.title}
          </h2>
          <BuyLinks links={book.buy_links} />
        </div>
      </dialog>
    </>
  );
}

export function BookCard(props: { config: AppConfig; book: BookSummary }) {
  const { book } = props;
  const href = bookPath(book.slug);
  const subtitle = book.subtitle || book.exam_names || "";
  const [only] = book.buy_links;
  return (
    <article class="book-card">
      <div class="book-card__cover">
        <BookCover config={props.config} book={book} />
      </div>
      <h3 class="book-card__title">
        <a href={href}>{book.title}</a>
      </h3>
      {subtitle ? <p class="book-card__subtitle">{subtitle}</p> : null}
      <div class="book-card__actions">
        {book.buy_links.length > 1 ? (
          <BuyChooser book={book} href={href} />
        ) : only ? (
          <a class="button button--small" href={only.url} target="_blank" rel="noopener noreferrer">
            Satın al
            <span class="visually-hidden">
              : {book.title}, {only.label}
            </span>
            <ExternalLabel />
          </a>
        ) : (
          <a class="button button--small button--outline" href={href}>
            İncele<span class="visually-hidden">: {book.title}</span>
          </a>
        )}
      </div>
    </article>
  );
}

export function VideoThumb(props: { config: AppConfig; thumbnailKey: string | null; eager?: boolean }) {
  const src = mediaUrl(props.config, props.thumbnailKey);
  if (!src) {
    return (
      <span class="video-card__placeholder">
        <Icon name="play" />
      </span>
    );
  }
  return <img src={src} alt="" width={480} height={270} loading={props.eager ? "eager" : "lazy"} decoding="async" />;
}

export function VideoCard(props: { config: AppConfig; video: VideoSummary; meta?: string; eager?: boolean }) {
  const { video } = props;
  const href = videoPath(video.slug);
  const clock = formatClock(video.duration_seconds);
  return (
    <article class="video-card">
      <div class="video-card__thumb">
        <VideoThumb config={props.config} thumbnailKey={video.thumbnail_key} eager={props.eager} />
        {clock ? <span class="video-card__duration">{clock}</span> : null}
      </div>
      <h3 class="video-card__title">
        <a href={href}>{video.title}</a>
      </h3>
      {props.meta ? <p class="video-card__meta">{props.meta}</p> : null}
    </article>
  );
}

/** Soran kişinin görünen adı: takma ad yoksa ya da gizlenmişse "Bir öğrenci". */
/** Öğrencinin (soran, yorum yazan) baş harfi: avatarda. */
export function initial(name: string): string {
  return name.trim().charAt(0).toLocaleUpperCase("tr") || "?";
}

/** Hocanın adının baş harfleri (en çok iki): avatarda. */
export function teacherInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2)
    .toLocaleUpperCase("tr");
}

export function askerName(question: { nickname: string; show_nickname: number }): string {
  return question.show_nickname === 1 && question.nickname ? question.nickname : "Bir öğrenci";
}

export function QuestionTags(props: {
  question: {
    exam_name: string | null;
    exam_slug: string | null;
    topic_name: string | null;
    topic_slug: string | null;
  };
  linked?: boolean;
}) {
  const { question } = props;
  const items: { href: string; label: string; soft: boolean }[] = [];
  if (question.exam_name && question.exam_slug) {
    items.push({ href: `/sorular?sinav=${question.exam_slug}`, label: question.exam_name, soft: false });
  }
  if (question.topic_name && question.topic_slug) {
    items.push({ href: `/sorular?konu=${question.topic_slug}`, label: question.topic_name, soft: true });
  }
  if (items.length === 0) return null;
  return (
    <ul class="tags">
      {items.map((item) => (
        <li>
          {props.linked ? (
            <a class={item.soft ? "tag tag--soft" : "tag"} href={item.href}>
              {item.label}
            </a>
          ) : (
            <span class={item.soft ? "tag tag--soft" : "tag"}>{item.label}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Soru kartlarının alt satırları: Ayarlar → Soru alma (sorulduğu gün) ve Sayfa metinleri → Soru-Cevap (etiketler). */
export interface QuestionCardMeta {
  showAskedDate: boolean;
  /** Cevabı verenin adı: sitenin adı (Genel bilgiler). */
  answerer: string;
  labels: Settings["qa"];
}

export function questionCardMeta(settings: Settings): QuestionCardMeta {
  return { showAskedDate: settings.questions.showAskedDate, answerer: settings.site.name, labels: settings.qa };
}

/** Kartta cevabın türü: "Cevaplandı", "Sesli Cevaplandı" ya da "Videolu Cevaplandı" (panelden değişir). */
export function answerKindLabel(kind: AnswerKind, labels: Settings["qa"]): string {
  if (kind === "video") return labels.videoAnsweredLabel;
  if (kind === "audio") return labels.audioAnsweredLabel;
  return labels.answeredLabel;
}

/**
 * Soru kartı. Alttaki ilk satır soru (soran, sorduğu gün, fotoğraf), ikinci satır cevaptır (cevaplayan, cevabın
 * yayınlandığı gün, cevabın türü). Sorulduğu gün panelden gizlenebilir.
 */
export function QuestionCard(props: { question: QuestionSummary; meta: QuestionCardMeta }) {
  const { question, meta } = props;
  const href = questionPath(question);
  const asked = [
    askerName(question),
    meta.showAskedDate ? formatDate(question.created_at) : "",
    question.image_count > 0 ? meta.labels.photoLabel : "",
  ].filter(Boolean);
  return (
    <article class="qa-card">
      <QuestionTags question={question} />
      <h3 class="qa-card__question">
        <a href={href}>{excerpt(question.public_body, 260)}</a>
      </h3>
      <p class="qa-card__answer">{excerpt(markdownToText(question.answer_md), 220)}</p>
      <div class="qa-card__footer">
        <p class="qa-card__meta">
          <span>{asked.join(" · ")}</span>
          <span>
            {meta.answerer} · {formatDate(question.published_at)} · {answerKindLabel(question.answer_kind, meta.labels)}
          </span>
        </p>
        <a class="link-arrow" href={href}>
          Cevap
          <span class="visually-hidden">: {excerpt(question.public_body, 60)}</span>
          <Icon name="arrow-right" />
        </a>
      </div>
      <QuestionVotes question={question} compact />
    </article>
  );
}

/** Oy sayısı: sıfırsa boş (düğmede yalnız simge görünür). */
export function voteCount(count: number): string {
  return count > 0 ? formatNumber(count) : "";
}

/**
 * Oy düğmesinin ekran okuyucudaki adı: "Beğendim (17 oy)"; oy yoksa yalnız "Beğendim". Simge ile sayı yan
 * yana durduğu için ad, içerikten değil buradan gelir. Tarayıcı betiği sayı değişince aynısını kurar.
 */
export function voteLabel(label: string, count: number): string {
  return count > 0 ? `${label} (${formatNumber(count)} oy)` : label;
}

/** "Beğenme oranı %92 · 13 oy"; henüz oy yoksa boş. Tarayıcı betiği aynı biçimi üretir (src/client/site.ts). */
export function voteSummary(likes: number, dislikes: number): string {
  const total = likes + dislikes;
  if (total <= 0) return "";
  return `Beğenme oranı %${Math.round((likes / total) * 100)} · ${formatNumber(total)} oy`;
}

/**
 * Soruyu beğenme / beğenmeme düğmeleri ve sayıları. Betik çalışmıyorsa form gönderilir ve soru sayfasına
 * dönülür; betik çalışıyorsa oy sayfa yenilenmeden verilir, düğmenin basılı hâli ve sayılar güncellenir.
 * Ziyaretçinin kendi oyu önbellekteki sayfaya yazılamaz: basılı hâli betik, tarayıcıda saklanan oydan kurar.
 * data-votes-at, sayıların okunduğu an (sunucu saati): tarayıcıdaki kayıt bundan yeniyse sayılar kayıttan gelir.
 */
export function QuestionVotes(props: {
  question: { id: number; like_count: number; dislike_count: number };
  /** Soru kartındaki küçük hâli: soru cümlesi ve oran yazısı yok. */
  compact?: boolean;
}) {
  const { question, compact } = props;
  const summary = voteSummary(question.like_count, question.dislike_count);
  return (
    <form
      class={compact ? "votes votes--compact" : "votes"}
      method="post"
      action={`/sorular/${question.id}/oy`}
      data-votes={String(question.id)}
      data-votes-at={String(Date.now())}
      id={compact ? undefined : "oylar"}
    >
      {compact ? null : <p class="votes__prompt">Bu soru-cevap işine yaradı mı?</p>}
      {/* Düğmeler ve oran birlikte kayar: dar ekranda soru cümlesinin altına bütün olarak iner. */}
      <div class="votes__row">
        <button
          class="vote"
          type="submit"
          name="oy"
          value="1"
          title="Beğendim"
          aria-label={voteLabel("Beğendim", question.like_count)}
        >
          <Icon name="thumb-up" />
          <span class="vote__count" data-vote-count>
            {voteCount(question.like_count)}
          </span>
        </button>
        <button
          class="vote"
          type="submit"
          name="oy"
          value="-1"
          title="Beğenmedim"
          aria-label={voteLabel("Beğenmedim", question.dislike_count)}
        >
          <Icon name="thumb-down" />
          <span class="vote__count" data-vote-count>
            {voteCount(question.dislike_count)}
          </span>
        </button>
        {compact ? null : (
          <span class="votes__summary" data-vote-summary>
            {summary}
          </span>
        )}
      </div>
      <span class="votes__status" role="status" data-vote-status />
    </form>
  );
}

/**
 * YouTube oynatıcısı. Sayfa açıldığında YouTube'dan hiçbir şey yüklenmez (ziyaretçinin bilgisi Google'a
 * gitmez); kapak görseli bizim sunucumuzdan gelir. Oynat düğmesine basılınca src/client/site.ts gömülü
 * oynatıcıyı (youtube-nocookie.com) yerleştirir. JavaScript kapalıysa düğme videoyu YouTube'da açar.
 */
export function Player(props: {
  config: AppConfig;
  youtubeId: string;
  title: string;
  thumbnailKey: string | null;
  start?: number | null;
  eager?: boolean;
  /** Hazır oynatıcı adresi ve izleme bağlantısı (canlı yayın; adresleri src/lib/live-source.ts üretir). */
  embed?: { src: string; watch: string };
}) {
  const href = props.embed?.watch ?? watchUrl(props.youtubeId, props.start);
  return (
    <div
      class="player"
      data-player={props.youtubeId}
      data-embed={props.embed?.src}
      data-start={props.start ? String(props.start) : undefined}
      data-title={props.title}
    >
      <span class="player__poster">
        <VideoThumb config={props.config} thumbnailKey={props.thumbnailKey} eager={props.eager} />
      </span>
      <a class="player__button" href={href} target="_blank" rel="noopener noreferrer" data-player-button>
        <Icon name="play" />
        <span class="visually-hidden">Videoyu oynat: {props.title}</span>
      </a>
    </div>
  );
}

export function Notice(props: {
  kind?: "success" | "error" | "warning";
  title?: string;
  role?: "alert" | "status";
  id?: string;
  children?: Child;
}) {
  return (
    <div
      class={props.kind ? `notice notice--${props.kind}` : "notice"}
      role={props.role}
      id={props.id}
      tabindex={props.role === "alert" ? -1 : undefined}
    >
      {props.title ? <strong class="notice__title">{props.title}</strong> : null}
      {props.children}
    </div>
  );
}

export function EmptyState(props: { children?: Child }) {
  return <div class="empty">{props.children}</div>;
}

export function Pagination(props: { page: number; totalPages: number; href: (page: number) => string }) {
  if (props.totalPages <= 1) return null;
  const { page, totalPages } = props;
  return (
    <nav class="pagination" aria-label="Sayfalar">
      {page > 1 ? (
        <a class="button button--outline button--small" href={props.href(page - 1)} rel="prev">
          <Icon name="arrow-left" /> Önceki
        </a>
      ) : null}
      <span>
        Sayfa {page} / {totalPages}
      </span>
      {page < totalPages ? (
        <a class="button button--outline button--small" href={props.href(page + 1)} rel="next">
          Sonraki <Icon name="arrow-right" />
        </a>
      ) : null}
    </nav>
  );
}

/** Filtre bağlantıları (sınav, konu). Seçili olan aria-current ile işaretlenir. */
export function FilterChips(props: { label: string; items: { href: string; label: string; current: boolean }[] }) {
  return (
    <nav aria-label={props.label}>
      <ul class="filters">
        <li class="filters__label" aria-hidden="true">
          {props.label}
        </li>
        {props.items.map((item) => (
          <li>
            <a class="chip" href={item.href} aria-current={item.current ? "true" : undefined}>
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---------- Form alanları ----------

interface FieldBase {
  name: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  optional?: boolean;
  full?: boolean | undefined;
  /** Panelde yan yana duran iki basit alandan biri: kutular aynı çizgiye oturur (src/admin/form-layout.ts). */
  paired?: boolean | undefined;
  /** Aynı sayfada aynı adlı alanlar varsa kimliğin ön eki (ayarlar sayfasında formun adı); bkz. fieldId. */
  idPrefix?: string | undefined;
}

/**
 * Alanın kimliği: "alan-<ad>". Bir sayfada aynı adlı alanlı birden çok form varsa (panelin Ayarlar sayfası) formun adı
 * araya girer: "alan-<form>-<ad>". Aksi hâlde bir etikete tıklamak başka formun kutusunu değiştirir.
 */
export function fieldId(name: string, prefix?: string): string {
  return prefix ? `alan-${prefix}-${name}` : `alan-${name}`;
}

function fieldIds(name: string, hint?: string, error?: string, prefix?: string) {
  const id = fieldId(name, prefix);
  const hintId = hint ? `${id}-ipucu` : undefined;
  const errorId = error ? `${id}-hata` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return { id, hintId, errorId, describedBy };
}

function FieldFrame(props: FieldBase & { ids: ReturnType<typeof fieldIds>; children: Child }) {
  return (
    <div class={props.full ? "field field--full" : props.paired ? "field field--paired" : "field"}>
      <label class="field__label" for={props.ids.id}>
        {props.label}
        {props.optional ? <span class="field__optional">(isteğe bağlı)</span> : null}
      </label>
      {props.hint ? (
        <p class="field__hint" id={props.ids.hintId}>
          {props.hint}
        </p>
      ) : null}
      {props.children}
      {props.error ? (
        <p class="field__error" id={props.ids.errorId}>
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Ek veri öznitelikleri: { slugFrom: "…" } → data-slug-from="…" (betikteki dataset.slugFrom). Öznitelik adları büyük
 * harf taşımaz; adı olduğu gibi yazmak data-slugfrom üretir ve betik alanı bulamaz.
 */
export function dataAttributes(data: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(data ?? {}).map(([key, value]) => [
      `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
      value,
    ]),
  );
}

export function TextField(
  props: FieldBase & {
    type?: "text" | "email" | "tel" | "search" | "url" | "number" | "date" | "time" | "datetime-local";
    value?: string | undefined;
    required?: boolean;
    minLength?: number;
    maxLength?: number;
    /** En küçük ve en büyük değer: sayıda sayı, günde "2027-01-05". */
    min?: number | string;
    max?: number | string;
    autocomplete?: string;
    inputmode?: "text" | "email" | "tel" | "numeric" | "url" | "search";
    placeholder?: string;
    pattern?: string;
    /** Kalıba (pattern) uymayan yazıda tarayıcının uyarısına eklenen açıklama. */
    title?: string;
    /** İstemci betiği için ek veri öznitelikleri (ör. kısa ad üretimi). */
    data?: Record<string, string>;
  },
) {
  const ids = fieldIds(props.name, props.hint, props.error, props.idPrefix);
  return (
    <FieldFrame {...props} ids={ids}>
      <input
        class="input"
        id={ids.id}
        name={props.name}
        type={props.type ?? "text"}
        value={props.value ?? ""}
        required={props.required}
        minlength={props.minLength}
        maxlength={props.maxLength}
        min={props.min}
        max={props.max}
        autocomplete={props.autocomplete}
        inputmode={props.inputmode}
        placeholder={props.placeholder}
        pattern={props.pattern}
        title={props.title}
        spellcheck={props.type === "email" || props.type === "url" ? false : undefined}
        {...dataAttributes(props.data)}
        aria-invalid={props.error ? "true" : undefined}
        aria-describedby={ids.describedBy}
      />
    </FieldFrame>
  );
}

export function TextAreaField(
  props: FieldBase & {
    value?: string | undefined;
    required?: boolean;
    minLength?: number;
    maxLength: number;
    rows?: number;
    inputClass?: string;
    /** Panelde kutunun üstünde biçim düğmeleri (src/client/admin.ts). */
    tools?: string | undefined;
  },
) {
  const ids = fieldIds(props.name, props.hint, props.error, props.idPrefix);
  return (
    <FieldFrame {...props} ids={ids}>
      <textarea
        class={props.inputClass ? `textarea ${props.inputClass}` : "textarea"}
        id={ids.id}
        name={props.name}
        rows={props.rows ?? 7}
        required={props.required}
        minlength={props.minLength}
        maxlength={props.maxLength}
        data-counter
        data-mark-tools={props.tools}
        aria-invalid={props.error ? "true" : undefined}
        aria-describedby={ids.describedBy}
      >
        {props.value ?? ""}
      </textarea>
    </FieldFrame>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  /** Bu başlığın altında toplanır (art arda gelen aynı başlıklar tek <optgroup> olur). */
  group?: string | undefined;
}

/** Açılır listenin seçenekleri; başlığı olanlar <optgroup> içinde. */
export function SelectOptions(props: { options: readonly SelectOption[]; value?: string | undefined }) {
  const groups: { label: string | undefined; options: SelectOption[] }[] = [];
  for (const option of props.options) {
    const last = groups.at(-1);
    if (last && last.label === option.group) last.options.push(option);
    else groups.push({ label: option.group, options: [option] });
  }
  const list = (options: SelectOption[]) =>
    options.map((option) => (
      <option value={option.value} selected={option.value === props.value}>
        {option.label}
      </option>
    ));
  return (
    <>
      {groups.map((group) =>
        group.label === undefined ? (
          list(group.options)
        ) : (
          <optgroup label={group.label}>{list(group.options)}</optgroup>
        ),
      )}
    </>
  );
}

export function SelectField(
  props: FieldBase & {
    options: readonly SelectOption[];
    value?: string | undefined;
    required?: boolean;
    placeholder?: string;
    /** Listede yalnız bu alanda seçili olanın öbeği kalır (panel betiği, src/client/form-tools.ts). */
    optionsFrom?: string | undefined;
  },
) {
  const ids = fieldIds(props.name, props.hint, props.error, props.idPrefix);
  return (
    <FieldFrame {...props} ids={ids}>
      <select
        class="select"
        id={ids.id}
        name={props.name}
        required={props.required}
        data-options-from={props.optionsFrom}
        aria-invalid={props.error ? "true" : undefined}
        aria-describedby={ids.describedBy}
      >
        {props.placeholder !== undefined ? <option value="">{props.placeholder}</option> : null}
        <SelectOptions options={props.options} value={props.value} />
      </select>
    </FieldFrame>
  );
}

export function CheckField(props: {
  name: string;
  label: Child;
  checked?: boolean;
  required?: boolean;
  /** Kutunun altında, etiketin hizasında görünen açıklama. */
  hint?: string | undefined;
  error?: string | undefined;
  /** Bkz. FieldBase.idPrefix. */
  idPrefix?: string | undefined;
}) {
  const { id, hintId, errorId, describedBy } = fieldIds(props.name, props.hint, props.error, props.idPrefix);
  return (
    <div class="field field--full">
      <label class="check" for={id}>
        <input
          type="checkbox"
          id={id}
          name={props.name}
          value="1"
          checked={props.checked}
          required={props.required}
          aria-invalid={props.error ? "true" : undefined}
          aria-describedby={describedBy}
        />
        <span>{props.label}</span>
      </label>
      {props.hint ? (
        <p class="field__hint field__hint--check" id={hintId}>
          {props.hint}
        </p>
      ) : null}
      {props.error ? (
        <p class="field__error" id={errorId}>
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Botların doldurduğu, insanların görmediği tuzak alanı. */
export function Honeypot() {
  return (
    <div class="honeypot" aria-hidden="true">
      <label for="alan-web-sitesi">Web siteniz (boş bırakın)</label>
      <input type="text" id="alan-web-sitesi" name="web_sitesi" value="" tabindex={-1} autocomplete="off" />
    </div>
  );
}

export function TurnstileWidget(props: { config: AppConfig; action: string; error?: string | undefined }) {
  if (props.config.turnstile.mode === "off") return null;
  return (
    <div class="field field--full">
      <div
        class="cf-turnstile"
        data-sitekey={props.config.turnstile.siteKey}
        data-action={props.action}
        data-language="tr"
        data-theme="light"
        data-size="flexible"
      />
      {props.error ? <p class="field__error">{props.error}</p> : null}
    </div>
  );
}

/** Form hatalarının özeti: sayfa yenilendiğinde ilk okunan yer burasıdır. */
export function ErrorSummary(props: { errors: Record<string, string>; labels: Record<string, string> }) {
  const entries = Object.entries(props.errors);
  if (entries.length === 0) return null;
  return (
    <Notice kind="error" title="Formda düzeltilmesi gereken yerler var" role="alert" id="form-hatalari">
      <ul>
        {entries.map(([name, message]) => (
          <li>
            {props.labels[name] ? (
              <a href={`#alan-${name}`}>
                {props.labels[name]}: {message}
              </a>
            ) : (
              message
            )}
          </li>
        ))}
      </ul>
    </Notice>
  );
}
