// Canlı sohbet ekranındaki "Canlı soru" kartı (görünüm: src/views/admin/live-questions.tsx → ChatQuestionCard).
// Kart, yönetici bağlantısından gelen çerçevelerle güncellenir (moderation.ts yönlendirir): güncel soru (q), canlı
// sonuç (qres; en sık saniyede bir), yalnız yöneticiye gelen açık uçlu cevaplar (qanswers, qanswer). Yayınla ve
// Soruyu kapat formları moderation.ts'deki ortak gönderimle gider; başarıdan sonra kart burada hemen güncellenir.
// Sunucudan gelen metinler yalnız textContent ile yazılır.
import {
  lettersOnly,
  OPTION_LETTERS,
  QUESTION_KIND_LABELS,
  QUESTION_STATUS_LABELS,
  type QuestionAnswer,
  type QuestionTally,
  type QuestionView,
  sharePercents,
} from "../shared/live-question.ts";

/** Ekranda en çok bu kadar açık uçlu cevap tutulur (sunucunun gönderdiği sınırla aynı). */
const MAX_ANSWERS = 200;

const timeFormat = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  hour: "2-digit",
  minute: "2-digit",
});

export interface QuestionCard {
  setQuestion(view: QuestionView | null): void;
  setTally(id: number, tally: QuestionTally): void;
  setAnswers(id: number, answers: readonly QuestionAnswer[]): void;
  addAnswer(id: number, answer: QuestionAnswer): void;
  /** Kartın bir formu başarıyla gönderildi ("yayinla" ya da "kapat"). */
  afterAction(action: string, form: HTMLFormElement): void;
}

function must<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Soru kartında ${selector} bulunamadı`);
  return element;
}

function cloneItem(template: HTMLTemplateElement): HTMLLIElement {
  const item = template.content.firstElementChild?.cloneNode(true);
  if (!(item instanceof HTMLLIElement)) throw new Error("Soru kartının şablonu bozuk");
  return item;
}

function setText(root: Element, selector: string, text: string): void {
  const target = root.querySelector(selector);
  if (target) target.textContent = text;
}

export function initQuestionCard(card: HTMLElement): QuestionCard {
  const box = must<HTMLElement>(card, "[data-mod-q]");
  const empty = must<HTMLElement>(card, "[data-mod-q-empty]");
  const statusBox = must<HTMLElement>(card, "[data-mod-q-status]");
  const kindLine = must<HTMLElement>(card, "[data-mod-q-kind]");
  const body = must<HTMLElement>(card, "[data-mod-q-body]");
  const optionsBox = must<HTMLElement>(card, "[data-mod-q-options]");
  const total = must<HTMLElement>(card, "[data-mod-q-total]");
  const closeForm = must<HTMLFormElement>(card, "[data-mod-q-close]");
  const answersBox = must<HTMLElement>(card, "[data-mod-q-answers]");
  const answerList = must<HTMLOListElement>(card, "[data-mod-q-answer-list]");
  const answersEmpty = must<HTMLElement>(card, "[data-mod-q-answers-empty]");
  const drafts = must<HTMLUListElement>(card, "[data-mod-drafts]");
  const draftsEmpty = must<HTMLElement>(card, "[data-mod-drafts-empty]");
  const optionTemplate = must<HTMLTemplateElement>(card, "template[data-mod-template=option]");
  const answerTemplate = must<HTMLTemplateElement>(card, "template[data-mod-template=answer]");
  const base = card.dataset.modQuestionBase ?? "";
  const replaceConfirm = card.dataset.modReplaceConfirm ?? "";

  const initialId = Number(card.dataset.modQuestionId);
  /** Ekrandaki soru (ilk çizimden sonra yalnız bağlantıdan gelen hâliyle). */
  let current: QuestionView | null = null;
  let currentId: number | null = Number.isSafeInteger(initialId) && initialId > 0 ? initialId : null;

  function badge(status: "open" | "closed"): HTMLSpanElement {
    const element = document.createElement("span");
    element.className = `badge badge--${status === "open" ? "live" : "ended"}`;
    element.textContent = QUESTION_STATUS_LABELS[status];
    return element;
  }

  function optionList(): HTMLOListElement {
    let list = optionsBox.querySelector<HTMLOListElement>("ol.q-results");
    if (!list) {
      list = document.createElement("ol");
      list.className = "q-results";
      optionsBox.replaceChildren(list);
    }
    return list;
  }

  function buildOptions(view: QuestionView): void {
    if (view.k !== "choice") {
      optionsBox.replaceChildren();
      return;
    }
    const list = optionList();
    const showText = !lettersOnly(view.o);
    list.replaceChildren(
      ...view.o.map((text, index) => {
        const item = cloneItem(optionTemplate);
        item.dataset.index = String(index);
        setText(item, "[data-q-letter]", OPTION_LETTERS[index] ?? "");
        setText(item, "[data-q-text]", text);
        item.querySelector("[data-q-text]")?.toggleAttribute("hidden", !showText);
        return item;
      }),
    );
  }

  function applyResult(view: QuestionView): void {
    total.textContent = String(view.r?.n ?? 0);
    if (view.k !== "choice") return;
    const rows = Array.from(optionsBox.querySelectorAll<HTMLLIElement>("li.q-result"));
    const counts = rows.map((_, index) => view.r?.c[index] ?? 0);
    const percents = sharePercents(counts);
    rows.forEach((row, index) => {
      const percent = percents[index] ?? 0;
      row.querySelector("[data-q-count]")?.toggleAttribute("hidden", !view.r);
      setText(row, "[data-q-percent]", `%${percent}`);
      setText(row, "[data-q-number]", `(${counts[index] ?? 0})`);
      const bar = row.querySelector<HTMLProgressElement>("[data-q-bar]");
      if (bar) bar.value = view.r ? percent : 0;
      const correct = view.x === index;
      row.classList.toggle("q-result--correct", correct);
      row.querySelector("[data-q-mark]")?.toggleAttribute("hidden", !correct);
    });
  }

  function updateDrafts(open: boolean): void {
    const items = Array.from(drafts.querySelectorAll<HTMLLIElement>("li[data-id]"));
    for (const item of items) {
      const form = item.querySelector<HTMLFormElement>("form");
      if (!form) continue;
      if (open && replaceConfirm) form.dataset.confirm = replaceConfirm;
      else delete form.dataset.confirm;
    }
    draftsEmpty.hidden = items.length > 0;
  }

  function removeDraft(id: number): void {
    drafts.querySelector(`li[data-id="${id}"]`)?.remove();
  }

  function answerItem(answer: QuestionAnswer): HTMLLIElement {
    const item = cloneItem(answerTemplate);
    setText(item, "[data-mod-nick]", answer.n ?? "Takma adsız izleyici");
    setText(item, "[data-mod-time]", Number.isFinite(answer.at) ? timeFormat.format(new Date(answer.at)) : "");
    setText(item, "[data-mod-text]", answer.b);
    return item;
  }

  function updateAnswers(): void {
    answersEmpty.hidden = answerList.childElementCount > 0;
  }

  function setQuestion(view: QuestionView | null): void {
    if (!view) {
      current = null;
      currentId = null;
      box.hidden = true;
      empty.hidden = false;
      closeForm.hidden = true;
      updateDrafts(false);
      return;
    }
    const changed = view.id !== currentId || !current || current.o.length !== view.o.length;
    // Yayınlanan soru başka bir ekrandan yayınlandıysa taslaklardan kalkar.
    removeDraft(view.id);
    if (view.id !== currentId) {
      answerList.replaceChildren();
      updateAnswers();
    }
    current = { ...view };
    currentId = view.id;
    box.hidden = false;
    empty.hidden = true;
    statusBox.replaceChildren(badge(view.st));
    kindLine.textContent = QUESTION_KIND_LABELS[view.k];
    body.textContent = view.b;
    if (changed) buildOptions(view);
    applyResult(view);
    closeForm.hidden = view.st !== "open";
    closeForm.action = `${base}/${view.id}/kapat`;
    answersBox.hidden = view.k !== "open";
    updateDrafts(view.st === "open");
  }

  function setTally(id: number, tally: QuestionTally): void {
    if (!current || current.id !== id) return;
    current.r = tally;
    applyResult(current);
  }

  function setAnswers(id: number, answers: readonly QuestionAnswer[]): void {
    if (currentId !== id) return;
    answerList.replaceChildren(...answers.slice(0, MAX_ANSWERS).map(answerItem));
    updateAnswers();
  }

  function addAnswer(id: number, answer: QuestionAnswer): void {
    if (currentId !== id) return;
    answerList.prepend(answerItem(answer));
    while (answerList.childElementCount > MAX_ANSWERS) answerList.lastElementChild?.remove();
    updateAnswers();
  }

  function afterAction(action: string, form: HTMLFormElement): void {
    if (action === "yayinla") {
      form.closest("li")?.remove();
      updateDrafts(true);
      return;
    }
    if (action === "kapat" && current && form === closeForm) {
      // Kesin sonuç bağlantıdan gelir; o gelene kadar kart "Kapandı" görünür.
      setQuestion({ ...current, st: "closed" });
    }
  }

  updateDrafts(closeForm.hidden === false);
  return { setQuestion, setTally, setAnswers, addAnswer, afterAction };
}
