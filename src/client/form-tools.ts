// Panel formlarının yardımcıları: metin kutularının üstündeki biçim düğmeleri (kalın, italik, altı çizili), başka bir
// alana bağlı seçim listesi (sorunun kategorisindeki ortak metinler) ve listede toplu seçim. Hepsi betiksiz de çalışan
// formların üstüne eklenir: işaretler elle yazılabilir, liste bütün metinleri gösterir, kutular tek tek işaretlenir.
import { type Mark, toggleMark } from "./mark-rules.ts";

function $all<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

// ---------------------------------------------------------------------------------------------------
// Biçim düğmeleri

interface Tool {
  mark: Mark;
  label: string;
  /** Düğmenin harfi, not düzenleyicisindeki gibi: K(alın), T (italik), A(ltı çizili). */
  letter: string;
  modifier: "bold" | "italic" | "underline";
  key: string;
}

const UNDERLINE: Tool = { mark: "++", label: "Altı çizili", letter: "A", modifier: "underline", key: "u" };
const TOOLS: Record<string, Tool[]> = {
  markdown: [
    { mark: "**", label: "Kalın", letter: "K", modifier: "bold", key: "b" },
    { mark: "*", label: "İtalik", letter: "T", modifier: "italic", key: "i" },
    UNDERLINE,
  ],
  underline: [UNDERLINE],
};
const KEY_NAME = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

type TextControl = HTMLTextAreaElement | HTMLInputElement;

function applyMark(control: TextControl, mark: Mark): void {
  const start = control.selectionStart ?? control.value.length;
  const edit = toggleMark(control.value, start, control.selectionEnd ?? start, mark);
  if (!edit) return;
  const length = control.value.length - (edit.end - edit.start) + edit.text.length;
  if (control.maxLength > 0 && length > control.maxLength) return;
  control.focus();
  control.setSelectionRange(edit.start, edit.end);
  // execCommand eski bir yoldur ama tarayıcının geri alma geçmişine (Ctrl+Z) yazan tek yoldur. Çalışmazsa metin
  // doğrudan değiştirilir.
  const done = document.execCommand(edit.text ? "insertText" : "delete", false, edit.text);
  if (!done || control.value.length !== length) {
    control.setRangeText(edit.text, edit.start, control.value.length - (length - edit.start - edit.text.length), "end");
    control.dispatchEvent(new Event("input", { bubbles: true }));
  }
  control.setSelectionRange(edit.selectStart, edit.selectEnd);
}

function toolButton(tool: Tool, run: () => void, withText: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = withText ? "note-tool mark-tools__wide" : "note-tool";
  button.title = `${tool.label} (${KEY_NAME}${tool.key.toUpperCase()})`;
  const glyph = document.createElement("span");
  glyph.className = `note-tool__glyph note-tool__glyph--${tool.modifier}`;
  glyph.textContent = tool.letter;
  if (withText) {
    glyph.ariaHidden = "true";
    button.append(glyph, tool.label);
  } else {
    button.setAttribute("aria-label", tool.label);
    button.append(glyph);
  }
  // Düğmeye basınca metin kutusundaki seçim kaybolmasın.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", run);
  return button;
}

/** Kısayol (Ctrl+B, Ctrl+I, Ctrl+U; Mac'te ⌘). Türkçe klavyede AltGr, Ctrl+Alt sayılır: Alt basılıyken çalışmaz. */
function shortcut(event: KeyboardEvent, tools: readonly Tool[]): Tool | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return undefined;
  return tools.find((tool) => tool.key === event.key.toLocaleLowerCase("en"));
}

/**
 * data-mark-tools bir metin kutusundaysa düğmeler kutunun üstüne, bir alan kümesindeyse (şıklar) kümenin başına gelir;
 * kümede düğme en son yazılan kutuda çalışır.
 */
export function initMarkTools(): void {
  for (const host of $all<HTMLElement>("[data-mark-tools]")) {
    const tools = TOOLS[host.dataset.markTools ?? ""];
    if (!tools) continue;
    const single = host instanceof HTMLTextAreaElement;
    const controls = single ? [host] : $all<HTMLInputElement>("input.input", host);
    let current: TextControl | undefined = controls[0];
    if (!current) continue;
    for (const control of controls) {
      control.addEventListener("focus", () => {
        current = control;
      });
      control.addEventListener("keydown", (event) => {
        const tool = shortcut(event as KeyboardEvent, tools);
        if (!tool) return;
        event.preventDefault();
        applyMark(control, tool.mark);
      });
    }
    const bar = document.createElement("div");
    bar.className = "mark-tools";
    bar.setAttribute("role", "group");
    const name = single
      ? document.querySelector(`label[for="${host.id}"]`)?.firstChild?.textContent
      : host.querySelector("legend")?.textContent;
    bar.setAttribute("aria-label", `${name?.trim() || "Yazı"}: biçim`);
    bar.append(...tools.map((tool) => toolButton(tool, () => current && applyMark(current, tool.mark), !single)));
    if (single) host.before(bar);
    else (host.querySelector("legend + .field__hint") ?? host.querySelector("legend"))?.after(bar);
  }
}

// ---------------------------------------------------------------------------------------------------
// Başka bir seçime bağlı liste

/**
 * data-options-from="category_id": listede yalnız o alanda seçili olanın öbeği (optgroup) kalır. Başka kategoriye
 * geçilince eski seçim boşalır, geri dönülünce yerine gelir.
 */
export function initLinkedOptions(): void {
  for (const select of $all<HTMLSelectElement>("select[data-options-from]")) {
    const source = select.form?.elements.namedItem(select.dataset.optionsFrom ?? "");
    if (!(source instanceof HTMLSelectElement)) continue;
    const groups = $all<HTMLOptGroupElement>("optgroup", select);
    let wanted = select.value;
    const sync = () => {
      const name = source.selectedOptions[0]?.textContent ?? "";
      for (const group of groups) {
        if (group.label === name) select.append(group);
        else group.remove();
      }
      select.value = wanted;
      if (select.selectedIndex === -1) select.value = "";
    };
    select.addEventListener("change", () => {
      wanted = select.value;
    });
    source.addEventListener("change", sync);
    sync();
  }
}

// ---------------------------------------------------------------------------------------------------
// Listede toplu seçim

/**
 * Listenin altındaki düğmeler seçim yokken kapalıdır; kaç kaydın seçildiği yazar. Ana konunun kutusu altındakilerin
 * hepsini işaretler. Altındakiler tek tek işaretlenince ana konu kendiliğinden seçilmez: ana konunun kendisini silmek
 * ayrı bir karardır.
 */
export function initBulkSelect(): void {
  for (const form of $all<HTMLFormElement>("form[data-bulk]")) {
    const count = form.querySelector<HTMLElement>("[data-bulk-count]");
    const empty = count?.textContent ?? "";
    const actions = $all<HTMLButtonElement>("[data-bulk-action]", form);
    const bar = count?.closest(".bulk-bar");
    const groups = $all("[data-bulk-group]", form).map((section) => ({
      all: section.querySelector<HTMLInputElement>("[data-bulk-all]"),
      items: $all<HTMLInputElement>("[data-bulk-item]", section),
    }));
    const sync = () => {
      let topics = 0;
      let parents = 0;
      for (const { all, items } of groups) {
        const checked = items.filter((item) => item.checked).length;
        topics += checked;
        if (!all) continue;
        all.hidden = false;
        // Süzülmüş listede (name yok) kutu yalnız "görünenlerin hepsi" demektir.
        if (!all.name) all.checked = items.length > 0 && checked === items.length;
        else if (checked < items.length) all.checked = false;
        all.indeterminate = checked > 0 && !all.checked;
        if (all.name && all.checked) parents += 1;
      }
      const parts = [topics > 0 ? `${topics} gizli kategori` : "", parents > 0 ? `${parents} ana konu` : ""];
      if (count) count.textContent = topics + parents > 0 ? `${parts.filter(Boolean).join(" ve ")} seçildi.` : empty;
      for (const button of actions) button.disabled = topics + parents === 0;
      bar?.classList.toggle("bulk-bar--active", topics + parents > 0);
    };
    for (const { all, items } of groups) {
      all?.addEventListener("change", () => {
        for (const item of items) item.checked = all.checked;
        sync();
      });
      for (const item of items) item.addEventListener("change", sync);
    }
    // Geri düğmesiyle dönülünce tarayıcı kutuları eski hâline getirir.
    window.addEventListener("pageshow", sync);
    sync();
  }
}
