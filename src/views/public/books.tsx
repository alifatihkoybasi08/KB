import type { AppConfig } from "../../config.ts";
import type { BookDetail, BookSummary, Exam, QuestionSummary } from "../../data/public.ts";
import { Icon } from "../icon.tsx";
import {
  BookCard,
  BookCover,
  Breadcrumb,
  BuyLinks,
  EmptyState,
  ExternalLabel,
  FilterChips,
  Markdown,
  PageHead,
  QuestionCard,
  type QuestionCardMeta,
  SectionHead,
} from "./components.tsx";

export function BooksPage(props: {
  config: AppConfig;
  title: string;
  intro: string;
  books: BookSummary[];
  exams: Exam[];
  examSlug: string | undefined;
}) {
  const { config, books, exams, examSlug } = props;
  return (
    <>
      <PageHead title={props.title} lead={props.intro || undefined} />
      <section class="section section--tight">
        <div class="container">
          {exams.length > 1 ? (
            <FilterChips
              label="Sınava göre"
              items={[
                { href: "/yayinlar", label: "Hepsi", current: !examSlug },
                ...exams.map((exam) => ({
                  href: `/yayinlar?sinav=${exam.slug}`,
                  label: exam.name,
                  current: exam.slug === examSlug,
                })),
              ]}
            />
          ) : null}
          {books.length > 0 ? (
            <>
              {/* Kartların başlıkları h3: ekran okuyucunun başlık sırası atlamasın diye listenin görünmeyen başlığı. */}
              <h2 class="visually-hidden">Kitaplar</h2>
              <div class="book-grid">
                {books.map((book) => (
                  <BookCard config={config} book={book} />
                ))}
              </div>
            </>
          ) : (
            <EmptyState>
              <p>Bu seçimde henüz yayın yok.</p>
              <p>
                <a href="/yayinlar">Bütün yayınları göster</a>
              </p>
            </EmptyState>
          )}
        </div>
      </section>
    </>
  );
}

export function BookPage(props: {
  config: AppConfig;
  cardMeta: QuestionCardMeta;
  book: BookDetail;
  exams: Exam[];
  questions: QuestionSummary[];
  others: BookSummary[];
  authorName: string;
}) {
  const { config, book, exams } = props;
  const links = book.buy_links;
  const facts: [string, string][] = [];
  if (book.publisher_name) facts.push(["Yayınevi", book.publisher_name]);
  facts.push(["Yazar", book.co_authors ? `${props.authorName}, ${book.co_authors}` : props.authorName]);
  if (book.edition_year) facts.push(["Baskı yılı", String(book.edition_year)]);
  if (book.page_count) facts.push(["Sayfa", book.page_count]);
  if (book.format) facts.push(["Boyut", book.format]);
  if (book.isbn) facts.push(["ISBN", book.isbn]);
  if (exams.length > 0) facts.push(["Sınav", exams.map((exam) => exam.name).join(", ")]);

  return (
    <>
      <section class="section section--tight">
        <div class="container book-layout">
          <div class="book-layout__cover">
            <BookCover config={config} book={book} eager alt={`${book.title} kitabının kapağı`} />
          </div>
          <div>
            <Breadcrumb
              items={[
                { href: "/", label: "Ana sayfa" },
                { href: "/yayinlar", label: "Yayınlar" },
                { label: book.title },
              ]}
            />
            <h1>{book.title}</h1>
            {book.subtitle ? <p class="book-layout__subtitle">{book.subtitle}</p> : null}

            {links.length > 0 ? (
              <div class="buy" id="satin-al">
                <h2 class="buy__title">Satın al</h2>
                <BuyLinks links={links} />
              </div>
            ) : null}

            {book.description_md ? <Markdown source={book.description_md} top={2} /> : null}

            <h2 class="visually-hidden">Kitap bilgileri</h2>
            <dl class="facts">
              {facts.map(([term, value]) => (
                <>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </>
              ))}
            </dl>
            {book.publisher_url ? (
              <p>
                <a class="link-arrow" href={book.publisher_url} target="_blank" rel="noopener noreferrer">
                  Yayınevinin sayfası <Icon name="external" />
                  <ExternalLabel />
                </a>
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {props.questions.length > 0 ? (
        <section class="section section--tight" aria-labelledby="kitap-sorulari">
          <div class="container">
            <SectionHead id="kitap-sorulari" title="Bu kitaptan sorulanlar">
              <a class="link-arrow" href="/soru-sor">
                Sen de sor <Icon name="arrow-right" />
              </a>
            </SectionHead>
            <div class="qa-grid">
              {props.questions.map((question) => (
                <QuestionCard question={question} meta={props.cardMeta} />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {props.others.length > 0 ? (
        <section class="section" aria-labelledby="diger-kitaplar">
          <div class="container">
            <SectionHead id="diger-kitaplar" title="Diğer kitaplarım">
              <a class="link-arrow" href="/yayinlar">
                Bütün yayınlar <Icon name="arrow-right" />
              </a>
            </SectionHead>
            <div class="book-grid book-grid--compact">
              {props.others.map((other) => (
                <BookCard config={config} book={other} />
              ))}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
