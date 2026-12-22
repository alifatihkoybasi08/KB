// Ders notları: İçindekiler (/ders-notlari), notların sayfaları (/ders-notlari/<not>) ve defterin okuduğu kitap metni
// (/api/ders-notlari/<sürüm>).
//
// Sayfalar herkese aynıdır ve önbelleğe alınır. "Google'da görünsün" ayarı kapalıyken (Sayfa metinleri → Ders
// notları) sayfalar arama motorlarına kapalıdır ve site haritasında yer almaz (src/routes/site.ts).
import { Hono } from "hono";
import { getNote, getNotesVersion, listBook, listNoteContents, type NotesVersion } from "../data/notes.ts";
import { ASSETS } from "../generated/assets.ts";
import { HttpError } from "../lib/http.ts";
import { markdownToText } from "../lib/markdown.ts";
import { mediaUrl } from "../lib/media.ts";
import { NOTES_BOOK_API } from "../shared/note-book.ts";
import { NOTES_PATH, noteHtmlToText, noteImageKeys, notePath } from "../shared/notes.ts";
import { excerpt } from "../shared/text.ts";
import type { AppEnv } from "../types.ts";
import { BookText, NotePage, NotesIndexPage, NotesPrintNotice } from "../views/public/notes.tsx";
import { loadChrome, renderPublic } from "../views/render.tsx";

export const notesRoutes = new Hono<AppEnv>();

/** Kitap metninin biçimi (BookText, src/views/public/notes.tsx); biçim değişince artırılır. */
const BOOK_FORMAT = 1;

/** Kitabın tarayıcıda ve kenar önbelleğinde kaldığı süre: yayından kalkan not en geç bir günde hiçbir yerde kalmaz. */
const BOOK_CACHE_SECONDS = 24 * 60 * 60;

/** Kitabın metninin adresi. Notlardan biri değişince adres de değişir; bu yüzden yanıt uzun süre saklanabilir. */
function bookPath(version: NotesVersion): string {
  const changed = Date.parse(version.updated_at ?? "") || 0;
  return `${NOTES_BOOK_API}/${BOOK_FORMAT}-${ASSETS.build}-${version.count}-${changed.toString(36)}`;
}

notesRoutes.get(NOTES_PATH, async (c) => {
  const [chrome, { contents, version }] = await Promise.all([loadChrome(c), listNoteContents(c.env.DB)]);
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
    <NotesIndexPage
      texts={texts}
      siteName={chrome.settings.site.name}
      bookPath={bookPath(version)}
      contents={contents}
    />,
    { cacheable: true, overlay: <NotesPrintNotice texts={texts} /> },
  );
});

notesRoutes.get(`${NOTES_PATH}/:slug{[a-z0-9-]{1,80}}`, async (c) => {
  const [chrome, found] = await Promise.all([loadChrome(c), getNote(c.env.DB, c.req.param("slug"))]);
  if (!found) throw new HttpError(404);
  const texts = chrome.settings.notes;
  const { note, version } = found;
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
    <NotePage
      config={chrome.config}
      texts={texts}
      siteName={chrome.settings.site.name}
      bookPath={bookPath(version)}
      note={note}
    />,
    { cacheable: true, overlay: <NotesPrintNotice texts={texts} /> },
  );
});

/**
 * Kitabın tamamı: defter betiği notları peş peşe göstermek için bunu okur. Bir kez üretilir, sonra kenar önbelleğinden
 * sunulur (veritabanına gidilmez). Eski bir sürüm istenirse (önbellekteki bir sayfadan) güncel adrese yönlendirilir.
 * /api/ adresleri robots.txt'de kapalıdır: arama motoru defteri kuramaz, her adreste yalnız o notun metnini görür.
 */
notesRoutes.get(`${NOTES_BOOK_API}/:version{[a-z0-9-]{1,80}}`, async (c) => {
  // Adres çubuğuna yazılınca defterin ham metni değil, İçindekiler açılır.
  if (c.req.header("Sec-Fetch-Dest") === "document") return c.redirect(NOTES_PATH, 302);
  c.set("noindex", true);
  const cache = c.var.config.publicCacheSeconds > 0 ? caches.default : null;
  const key = new Request(`${new URL(c.req.url).origin}${c.req.path}`);
  const stored = await cache?.match(key);
  if (stored) return stored;

  const version = await getNotesVersion(c.env.DB);
  if (version.count === 0) throw new HttpError(404);
  const current = bookPath(version);
  if (c.req.path !== current) {
    c.header("Cache-Control", "no-store");
    return c.redirect(current, 302);
  }

  const book = await listBook(c.env.DB);
  const response = await c.html(<BookText config={c.var.config} book={book} />, 200, {
    "Cache-Control": `public, max-age=${BOOK_CACHE_SECONDS}, immutable`,
  });
  if (cache) c.executionCtx.waitUntil(cache.put(key, response.clone()));
  return response;
});
