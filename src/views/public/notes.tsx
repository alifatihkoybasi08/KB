// Ders notları sayfaları. Bütün notlar tek bir kitaptır: spiral defterde önce İçindekiler, sonra ana konular ve
// altlarındaki notlar peş peşe okunur.
//
// Sunucu her adreste kitabın bir parçasını tek uzun bir kâğıt olarak çizer: /ders-notlari İçindekiler'i,
// /ders-notlari/<not> o notu (betik kapalıyken böyle okunur, arama motorları da bunu görür). Betik
// (src/client/notebook.ts) kitabın tamamını /api/ders-notlari/<sürüm> adresinden (BookText) alır, defterin
// sayfalarına böler ve adresteki konuda açar: masaüstünde iki yana açılmış defter, dar ekranda tek sayfa. Ekran
// okuyucular kâğıttaki asıl metni okur; defterdeki sayfalar onun görüntüsüdür.
// Metin seçilemez, kopyalanamaz ve yazdırılamaz (src/styles/site.css, "Ders notları").
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import type { BookNote, NoteContentsCategory, NoteDetail } from "../../data/notes.ts";
import { mediaUrl } from "../../lib/media.ts";
import type { Settings } from "../../lib/settings.ts";
import { NOTES_PATH, noteHtmlForDisplay, notePath } from "../../shared/notes.ts";
import { Icon } from "../icon.tsx";
import { Breadcrumb, type Crumb, EmptyState, Markdown, PageHead } from "./components.tsx";

export type NotesTexts = Settings["notes"];

/** Yazdırılınca sayfanın yerine görünen uyarı (PublicLayout'un overlay'i: sayfanın akışı dışında). */
export function NotesPrintNotice(props: { texts: NotesTexts }) {
  return (
    <p class="print-guard" aria-hidden="true">
      {props.texts.printText}
    </p>
  );
}

interface NotebookProps {
  texts: NotesTexts;
  /** Sitenin adı: sayfa çevrildikçe tarayıcı sekmesinin başlığı "<konu> | <site>" olur. */
  siteName: string;
  /** Kitabın metninin adresi (/api/ders-notlari/<sürüm>). */
  bookPath: string;
}

/**
 * Defter: araç çubuğu, sayfanın kâğıdı ve sayfa çevirme düğmeleri. Düğmeler betik çalışınca görünür. `topic` sayfadaki
 * notun kısa adıdır (İçindekiler'de boş).
 */
function Notebook(props: NotebookProps & { topic: string; label: string; children?: Child }) {
  const { texts, topic } = props;
  return (
    <div
      class={texts.contentsSummaries ? "notebook" : "notebook notebook--brief"}
      data-notebook
      data-book={props.bookPath}
      data-topic={topic}
      data-title={texts.title}
      data-site={props.siteName}
      data-contents-label={texts.contentsTitle}
      data-page-label={texts.pageLabel}
      data-plain-label={texts.plainLabel}
      data-hand-label={texts.handLabel}
    >
      <div class="notebook__tools">
        <a class="notebook__back" href={NOTES_PATH} data-notebook-contents hidden={topic === ""}>
          <Icon name="arrow-left" />
          {texts.contentsTitle}
        </a>
        <button class="button button--small button--outline notebook__font" type="button" data-notebook-font hidden>
          {texts.plainLabel}
        </button>
      </div>
      <article class="notebook__sheet notebook__paper" data-notebook-source aria-label={props.label}>
        <div class="notebook__text">{props.children}</div>
      </article>
      <div class="notebook__pager" data-notebook-pager hidden>
        <button class="button button--small button--outline notebook__turn" type="button" data-notebook-prev>
          <Icon name="arrow-left" />
          <span class="notebook__turn-label">{texts.previousLabel}</span>
        </button>
        <p class="notebook__status" data-notebook-status aria-live="polite" />
        <button class="button button--small button--outline notebook__turn" type="button" data-notebook-next>
          <span class="notebook__turn-label">{texts.nextLabel}</span>
          <Icon name="arrow-right" />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// İçindekiler

/**
 * Ana konular ve altlarındaki notlar. Notun sayfa numarasını (data-page-of) betik, sayfaları bölünce yazar. Kısa
 * açıklamalar panelden kapatılmışsa CSS gizler (notebook--brief): kitabın metni ayarlara bağlı değildir.
 */
function ContentsList(props: { contents: NoteContentsCategory[] }) {
  let number = 0;
  return (
    <>
      {props.contents.map((category) => {
        const start = number + 1;
        number += category.notes.length;
        return (
          <section class="notebook-contents">
            <h3>{category.name}</h3>
            {category.description ? <p class="notebook__aside">{category.description}</p> : null}
            <ol class="notebook-contents__list" start={start}>
              {category.notes.map((note) => (
                <li>
                  <a href={notePath(note.slug)}>{note.title}</a>
                  <span class="notebook-contents__page" data-page-of={note.slug} />
                  {note.summary ? <span class="notebook-contents__summary"> {note.summary}</span> : null}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </>
  );
}

export function NotesIndexPage(props: NotebookProps & { contents: NoteContentsCategory[] }) {
  const { texts, contents } = props;
  return (
    <>
      <PageHead title={texts.title} breadcrumb={[{ href: "/", label: "Ana sayfa" }, { label: texts.title }]}>
        {texts.introMd ? <Markdown source={texts.introMd} top={2} class="notes-intro" /> : null}
      </PageHead>
      <section class="section section--notebook">
        <div class="container">
          {contents.length === 0 ? (
            <EmptyState>
              <p>{texts.emptyText}</p>
            </EmptyState>
          ) : (
            <Notebook
              texts={texts}
              siteName={props.siteName}
              bookPath={props.bookPath}
              topic=""
              label={texts.contentsTitle}
            >
              <h2 class="notebook__title">{texts.contentsTitle}</h2>
              <ContentsList contents={contents} />
            </Notebook>
          )}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Not

const noteHtml = (config: AppConfig, html: string) => raw(noteHtmlForDisplay(html, (key) => mediaUrl(config, key)));

export function NotePage(props: NotebookProps & { config: AppConfig; note: NoteDetail }) {
  const { texts, note } = props;
  const crumbs: Crumb[] = [
    { href: "/", label: "Ana sayfa" },
    { href: NOTES_PATH, label: texts.title },
    { label: note.title },
  ];
  return (
    <>
      <div class="page-head page-head--slim">
        <div class="container">
          <Breadcrumb items={crumbs} />
        </div>
      </div>
      <section class="section section--notebook">
        <div class="container">
          <Notebook
            texts={texts}
            siteName={props.siteName}
            bookPath={props.bookPath}
            topic={note.slug}
            label={note.title}
          >
            <p class="notebook__category">{note.category_name}</p>
            <h1 class="notebook__title">{note.title}</h1>
            {noteHtml(props.config, note.body_html)}
          </Notebook>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Kitap

/**
 * Kitabın metni: ilk bölüm İçindekiler, ardından her ana konu bir bölüm (adı data-name'de), içinde notları (kısa adı
 * data-topic'te). Defter bölümleri peş peşe sayfalara böler; ana konu yeni sayfadan başlar, notları birbirinin ardından
 * sürer. Buradaki biçim değişirse src/routes/notes.tsx'teki BOOK_FORMAT artırılır: eski biçim önbellekte kalmasın.
 */
export function BookText(props: { config: AppConfig; book: NoteContentsCategory<BookNote>[] }) {
  return (
    <>
      <section>
        <ContentsList contents={props.book} />
      </section>
      {props.book.map((category) => (
        <section data-name={category.name}>
          <h2 class="notebook__chapter">
            <span>{category.name}</span>
          </h2>
          {category.notes.map((note) => (
            <article class="notebook__topic" data-topic={note.slug}>
              <h3 class="notebook__title">{note.title}</h3>
              {noteHtml(props.config, note.body_html)}
            </article>
          ))}
        </section>
      ))}
    </>
  );
}
