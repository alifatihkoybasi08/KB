// Ders notları sayfaları: İçindekiler ve bir notun kendisi. İkisi de spiral defterde okunur.
//
// Sunucu notu tek uzun bir kâğıt olarak çizer (betik kapalıyken böyle okunur). Betik (src/client/notebook.ts) bu
// kâğıdın içeriğini defterin sayfalarına böler: masaüstünde iki yana açılmış defter, dar ekranda tek sayfa. Asıl
// metin sayfada kalır (ekran okuyucular ve arama motorları onu okur); defterdeki sayfalar onun görüntüsüdür.
// Metin seçilemez, kopyalanamaz ve yazdırılamaz (src/styles/site.css, "Ders notları").
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { AppConfig } from "../../config.ts";
import type { NoteContentsCategory, NoteWithNeighbours } from "../../data/notes.ts";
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

/** Defter: araç çubuğu, notun kâğıdı ve sayfa çevirme düğmeleri. Düğmeler betik çalışınca görünür. */
function Notebook(props: { texts: NotesTexts; back?: boolean; label: string; children?: Child }) {
  const { texts } = props;
  return (
    <div
      class="notebook"
      data-notebook
      data-page-label={texts.pageLabel}
      data-plain-label={texts.plainLabel}
      data-hand-label={texts.handLabel}
    >
      <div class="notebook__tools">
        {props.back ? (
          <a class="notebook__back" href={NOTES_PATH}>
            <Icon name="arrow-left" />
            {texts.contentsTitle}
          </a>
        ) : null}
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

export function NotesIndexPage(props: { texts: NotesTexts; contents: NoteContentsCategory[] }) {
  const { texts, contents } = props;
  let number = 0;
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
            <Notebook texts={texts} label={texts.contentsTitle}>
              <h2 class="notebook__title">{texts.contentsTitle}</h2>
              {contents.map((category) => {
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
                          {note.summary ? <span class="notebook-contents__summary"> {note.summary}</span> : null}
                        </li>
                      ))}
                    </ol>
                  </section>
                );
              })}
            </Notebook>
          )}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Not

export function NotePage(props: { config: AppConfig; texts: NotesTexts; found: NoteWithNeighbours }) {
  const { config, texts, found } = props;
  const { note, next } = found;
  const crumbs: Crumb[] = [
    { href: "/", label: "Ana sayfa" },
    { href: NOTES_PATH, label: texts.title },
    { label: note.title },
  ];
  const body = noteHtmlForDisplay(note.body_html, (key) => mediaUrl(config, key));
  return (
    <>
      <div class="page-head page-head--slim">
        <div class="container">
          <Breadcrumb items={crumbs} />
        </div>
      </div>
      <section class="section section--notebook">
        <div class="container">
          <Notebook texts={texts} back label={note.title}>
            <p class="notebook__category">{note.category_name}</p>
            <h1 class="notebook__title">{note.title}</h1>
            {note.summary ? <p class="notebook__aside">{note.summary}</p> : null}
            <div class="notebook__body">{raw(body)}</div>
            <footer class="notebook__end">
              {next ? (
                <p>
                  <a href={notePath(next.slug)}>
                    {texts.nextNoteLabel}: {next.title}
                  </a>
                </p>
              ) : null}
              <p>
                <a href={NOTES_PATH}>{texts.contentsTitle}</a>
              </p>
            </footer>
          </Notebook>
        </div>
      </section>
    </>
  );
}
