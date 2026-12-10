// Ders notları: İçindekiler (/ders-notlari) ve notların sayfaları (/ders-notlari/<not>).
//
// Sayfalar herkese aynıdır ve önbelleğe alınır. "Google'da görünsün" ayarı kapalıyken (Sayfa metinleri → Ders
// notları) sayfalar arama motorlarına kapalıdır ve site haritasında yer almaz (src/routes/site.ts).
import { Hono } from "hono";
import { getNote, listNoteContents } from "../data/notes.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { NOTES_PATH, noteHtmlToText, noteImageKeys, notePath } from "../shared/notes.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { NotePage, NotesIndexPage, NotesPrintNotice } from "../views/public/notes.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

export const notesRoutes = new Hono<AppEnv>();

notesRoutes.get(NOTES_PATH, async (c) => {
  const [chrome, contents] = await Promise.all([loadChrome(c), listNoteContents(c.env.DB)]);
  const texts = chrome.settings.notes;
  return renderPublic(
    c,
    chrome,
    {
      title: texts.title,
      description: excerpt(markdownToText(texts.introMd), 160) || undefined,
      path: NOTES_PATH,
      nav: "notes",
      notebook: true,
      // Not yokken sayfa arama motorlarına kapalıdır (boş sayfa dizine girmesin).
      noindex: contents.length === 0 || !texts.indexable,
    },
    <NotesIndexPage texts={texts} contents={contents} />,
    { cacheable: true, overlay: <NotesPrintNotice texts={texts} /> },
  );
});

notesRoutes.get(`${NOTES_PATH}/:slug{[a-z0-9-]{1,80}}`, async (c) => {
  const [chrome, found] = await Promise.all([loadChrome(c), getNote(c.env.DB, c.req.param("slug"))]);
  if (!found) throw new HttpError(404);
  const texts = chrome.settings.notes;
  const { note } = found;
  const image = noteImageKeys(note.body_html)[0];
  return renderPublic(
    c,
    chrome,
    {
      title: note.title,
      description: note.summary || excerpt(noteHtmlToText(note.body_html), 160) || undefined,
      path: notePath(note.slug),
      image: image ? mediaUrl(chrome.config, image) : null,
      type: "article",
      nav: "notes",
      notebook: true,
      noindex: !texts.indexable,
    },
    <NotePage config={chrome.config} texts={texts} found={found} />,
    { cacheable: true, overlay: <NotesPrintNotice texts={texts} /> },
  );
});
