// Kendini Dene sayfalarının betiği (yalnız bu sayfalarda yüklenir). Sayfa betik olmadan da çalışır: bütün sorular
// alt alta listelenir, her cevap form olarak gönderilir ve sonuç ayrı bir sayfada gelir. Bu betik:
//
//   * Kategori sayfasında soruları tek tek gösterir ("Soru 3 / 12", önceki ve sonraki soru), cevabı sayfa
//     yenilenmeden gönderir ve sonucu kartın içinde açar. Sonucun yapısı sunucudaki QuizResultView ile aynıdır
//     (src/views/public/quiz.tsx).
//   * Ziyaretçinin cevaplarını bu tarayıcıda saklar (yalnız bu cihazda kalır, sunucuya gönderilmez): sayfaya
//     dönen ziyaretçi kaldığı sorudan devam eder; daha önce cevapladığı soruya dönünce sonucu yeniden alınır
//     (istatistiğe yeniden sayılmaz). Son sorudan sonra sonuç özeti gösterilir.
//   * Kategoriler sayfasında, yarıda bırakılan kategorinin düğmesini "Devam et", bitirileninkini "Sonucu gör" yapar.
//
// Doğru şık, açıklama ve sayılar sayfada yoktur; yalnız cevabın yanıtıyla gelir. Satır içi stil kullanılmaz.
import {
  isQuizClientTexts,
  isQuizLetter,
  isQuizResult,
  QUIZ_LETTERS,
  type QuizClientTexts,
  type QuizLetter,
  type QuizResult,
  quizNumber,
  quizTotalLine,
  quizVerdict,
  sharePercents,
} from "../shared/quiz.ts";

const STORE_PREFIX = "kb-kendini-dene:";
const SUMMARY_HASH = "#sonuc";
const QUESTION_HASH_RE = /^#soru-(\d{1,12})$/;

function $all<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Sitenin simge dosyasındaki bir simge (sunucudaki Icon bileşeniyle aynı yapı). */
function icon(sprite: string, name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `${sprite}#${name}`);
  svg.append(use);
  return svg;
}

// ---------------------------------------------------------------------------------------------------
// Tarayıcıda saklanan cevaplar: kategori başına { "<soru kimliği>": { c: şık, t: yazılan, ok: doğru mu } }

interface Saved {
  /** Seçilen şık (şıklı soru). */
  c: QuizLetter | null;
  /** Yazılan cevap (yazarak cevaplanan soru). */
  t: string | null;
  /** Doğru mu; değerlendirilmediyse ya da gösterilmiyorsa null. */
  ok: boolean | null;
}

type SavedAnswers = Record<string, Saved>;

function storage(): Storage | null {
  try {
    const store = window.localStorage;
    const probe = "__kb";
    store.setItem(probe, "1");
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

function isSaved(value: unknown): value is Saved {
  if (!value || typeof value !== "object") return false;
  const saved = value as Record<string, unknown>;
  return (
    (saved.c === null || isQuizLetter(saved.c)) &&
    (saved.t === null || (typeof saved.t === "string" && saved.t.length <= 200)) &&
    (saved.ok === null || typeof saved.ok === "boolean")
  );
}

function readAnswers(store: Storage | null, slug: string): SavedAnswers {
  const answers: SavedAnswers = {};
  try {
    const raw: unknown = JSON.parse(store?.getItem(STORE_PREFIX + slug) ?? "{}");
    if (raw && typeof raw === "object") {
      for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
        if (/^\d{1,12}$/.test(id) && isSaved(value)) answers[id] = value;
      }
    }
  } catch {
    // Bozuk kayıt: yok sayılır, ilk yazmada düzelir.
  }
  return answers;
}

function writeAnswers(store: Storage | null, slug: string, answers: SavedAnswers): void {
  try {
    if (Object.keys(answers).length === 0) store?.removeItem(STORE_PREFIX + slug);
    else store?.setItem(STORE_PREFIX + slug, JSON.stringify(answers));
  } catch {
    // Depo doluysa ya da kapalıysa cevaplar yalnız bu sayfa açıkken hatırlanır.
  }
}

// ---------------------------------------------------------------------------------------------------
// Cevabın sonucu (sunucudaki QuizResultView ile aynı yapı)

function renderResult(
  container: HTMLElement,
  texts: QuizClientTexts,
  sprite: string,
  options: string[],
  result: QuizResult,
  submittedText: string | null,
): HTMLElement {
  const verdict = quizVerdict(texts, result);
  const head = element("p", `quiz-verdict quiz-verdict--${verdict.tone}`);
  // Sonuç açılınca odak buraya taşınır: ekran okuyucu sonucu hemen okur.
  head.tabIndex = -1;
  if (verdict.tone !== "neutral") head.append(icon(sprite, verdict.tone === "correct" ? "check" : "close"));
  head.append(element("span", undefined, verdict.text));
  const parts: Node[] = [head];

  const stats = result.stats;
  if (result.kind === "choice") {
    const shares = stats ? sharePercents(stats.counts) : [];
    const list = element("ol", result.answer ? "quiz-results quiz-results--revealed" : "quiz-results");
    options.forEach((option, index) => {
      const letter = QUIZ_LETTERS[index] ?? "";
      const correct = letter === result.answer;
      const mine = letter === result.choice;
      const share = shares[index] ?? 0;
      const row = element("li", "quiz-result");
      if (correct) row.classList.add("quiz-result--correct");
      if (mine) row.classList.add("quiz-result--mine");
      if (!stats) row.classList.add("quiz-result--plain");
      const badge = element("span", "quiz-result__letter", letter);
      badge.setAttribute("aria-hidden", "true");
      const label = element("span", "quiz-result__label");
      const text = element("span", "quiz-result__option");
      text.append(element("span", "visually-hidden", `${letter}) `), option);
      label.append(text);
      if (correct || mine) {
        const tags = element("span", "quiz-result__tags");
        if (correct) tags.append(element("span", "quiz-result__tag quiz-result__tag--correct", texts.correctLabel));
        if (mine) tags.append(element("span", "quiz-result__tag", texts.mineLabel));
        label.append(tags);
      }
      row.append(badge, label);
      if (stats) {
        const bar = element("progress", "quiz-result__bar", `%${share}`);
        bar.max = 100;
        bar.value = share;
        bar.setAttribute("aria-hidden", "true");
        row.append(element("span", "quiz-result__share", `%${share}`), bar);
      }
      list.append(row);
    });
    parts.push(list);
  } else {
    const list = element("dl", "quiz-text-result");
    const pair = (term: string, value: string) => {
      const item = element("div");
      item.append(element("dt", undefined, term), element("dd", undefined, value));
      list.append(item);
    };
    if (submittedText) pair(texts.mineLabel, submittedText);
    if (result.answerText) pair(texts.correctLabel, result.answerText);
    parts.push(list);
  }
  if (stats) parts.push(element("p", "quiz-total", quizTotalLine(texts, stats)));
  if (result.repeat) parts.push(element("p", "quiz-note", texts.repeatText));
  if (result.explanation) {
    const box = element("div", "quiz-explanation");
    const prose = element("div", "prose");
    // Açıklama, sunucudaki güvenli Markdown işleyicisinden geçmiş HTML'dir (ham HTML kabul etmez); sunucudaki
    // sonuç sayfası da aynı HTML'i basar.
    const template = document.createElement("template");
    template.innerHTML = result.explanation;
    prose.append(template.content);
    box.append(element("h3", "quiz-explanation__title", texts.explanationTitle), prose);
    parts.push(box);
  }
  container.replaceChildren(...parts);
  return head;
}

// ---------------------------------------------------------------------------------------------------
// Kategori sayfası

interface Card {
  id: string;
  item: HTMLElement;
  heading: HTMLElement | null;
  form: HTMLFormElement;
  error: HTMLElement | null;
  result: HTMLElement;
  nav: HTMLElement;
  options: string[];
  /** Bu sayfa açıkken sonucu kartta gösterildi mi. */
  shown: boolean;
  busy: boolean;
}

function initQuiz(root: HTMLElement): void {
  const slug = root.dataset.quiz ?? "";
  let texts: unknown = null;
  try {
    texts = JSON.parse(root.dataset.quizTexts ?? "");
  } catch {
    texts = null;
  }
  if (!/^[a-z0-9-]{1,80}$/.test(slug) || !isQuizClientTexts(texts)) return;
  const t: QuizClientTexts = texts;
  const sprite = root.dataset.quizIcons ?? "";
  // Doğru mu yanlış mı gösterilmeyen kategoride özet yalnız cevaplanan soruları sayar.
  const graded = root.dataset.quizReveal !== "none";
  const summary = root.querySelector<HTMLElement>("[data-quiz-summary]");
  const score = root.querySelector<HTMLElement>("[data-quiz-score]");
  const marks = root.querySelector<HTMLElement>("[data-quiz-marks]");
  const restart = root.querySelector<HTMLButtonElement>("[data-quiz-restart]");
  const store = storage();

  const cards: Card[] = [];
  for (const item of $all<HTMLElement>("[data-quiz-question]", root)) {
    const form = item.querySelector<HTMLFormElement>("[data-quiz-form]");
    const result = item.querySelector<HTMLElement>("[data-quiz-result]");
    const nav = item.querySelector<HTMLElement>("[data-quiz-nav]");
    if (!form || !result || !nav) return;
    cards.push({
      id: item.dataset.quizQuestion ?? "",
      item,
      heading: item.querySelector<HTMLElement>(".quiz-card__count"),
      form,
      error: form.querySelector<HTMLElement>("[data-quiz-error]"),
      result,
      nav,
      options: $all<HTMLElement>(".quiz-option__text", form).map((node) => node.textContent ?? ""),
      shown: false,
      busy: false,
    });
  }
  if (cards.length === 0 || !summary || !score || !marks) return;
  const summaryBox: HTMLElement = summary;

  // Sayfada artık olmayan soruların (yayından kalkan ya da silinen) kayıtları atılır.
  const answers = readAnswers(store, slug);
  for (const id of Object.keys(answers)) if (!cards.some((card) => card.id === id)) delete answers[id];
  writeAnswers(store, slug, answers);

  let current = -1;

  const setError = (card: Card, message: string) => {
    if (!card.error) return;
    card.error.textContent = message;
    card.error.hidden = message === "";
  };

  const setBusy = (card: Card, busy: boolean) => {
    card.busy = busy;
    const button = card.form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!button) return;
    button.disabled = busy;
    if (busy) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  };

  /** Formu kayıtlı cevapla doldurur (ya da boşaltır). */
  const fill = (card: Card, saved: Saved | undefined) => {
    card.form.reset();
    if (!saved) return;
    if (saved.c) {
      const radio = card.form.querySelector<HTMLInputElement>(`input[name="secim"][value="${saved.c}"]`);
      if (radio) radio.checked = true;
    }
    const input = card.form.querySelector<HTMLInputElement>('input[name="cevap"]');
    if (input && saved.t) input.value = saved.t;
  };

  const updateNav = (card: Card, index: number) => {
    const buttons: HTMLButtonElement[] = [];
    if (index > 0) {
      const previous = element("button", "button button--outline button--small quiz-card__previous", t.previousLabel);
      previous.type = "button";
      previous.addEventListener("click", () => show(index - 1, true));
      buttons.push(previous);
    }
    const last = index === cards.length - 1;
    // Cevaplanmamış soruda "Sonraki soru" soruyu atlar (ikincil düğme); cevaptan sonra asıl düğmedir.
    const next = element(
      "button",
      card.shown ? "button quiz-card__next" : "button button--outline button--small quiz-card__next",
      last ? t.finishLabel : t.nextLabel,
    );
    next.type = "button";
    next.addEventListener("click", () => show(index + 1, true));
    buttons.push(next);
    card.nav.replaceChildren(...buttons);
    card.nav.hidden = false;
  };

  const renderSummary = () => {
    let correct = 0;
    let answered = 0;
    let evaluated = 0;
    const items = cards.map((card, index) => {
      const saved = answers[card.id];
      const state = !saved ? "none" : saved.ok === true ? "correct" : saved.ok === false ? "wrong" : "answered";
      if (saved) answered += 1;
      if (saved && saved.ok !== null) evaluated += 1;
      if (state === "correct") correct += 1;
      const label =
        state === "correct"
          ? t.correctText
          : state === "wrong"
            ? t.wrongText
            : state === "answered"
              ? t.receivedText
              : t.unansweredLabel;
      // Görünen: soru numarası ve (doğru ya da yanlışsa) simgesi; ekran okuyucu "Soru 3: Yanlış." okur.
      const link = element("a", `quiz-mark quiz-mark--${state}`);
      link.href = `#soru-${card.id}`;
      link.append(
        element("span", "visually-hidden", `${t.questionLabel} `),
        element("span", "quiz-mark__number", quizNumber(index + 1)),
      );
      if (state === "correct" || state === "wrong") link.append(icon(sprite, state === "correct" ? "check" : "close"));
      link.append(element("span", "visually-hidden", `: ${label}`));
      const item = element("li");
      item.append(link);
      return item;
    });
    marks.replaceChildren(...items);
    score.textContent =
      graded && evaluated > 0
        ? `${quizNumber(correct)} / ${quizNumber(cards.length)} ${t.scoreLabel}`
        : `${quizNumber(answered)} / ${quizNumber(cards.length)} ${t.answeredLabel}`;
  };

  const setHash = (hash: string) => {
    if (window.location.hash !== hash) history.replaceState(history.state, "", hash);
  };

  /** Soruyu (ya da index kartların sayısına eşitse sonuç özetini) gösterir. */
  function show(index: number, moveFocus: boolean): void {
    const target = Math.max(0, Math.min(index, cards.length));
    current = target;
    cards.forEach((card, position) => {
      card.item.classList.toggle("quiz__item--current", position === target);
    });
    let focusTarget: HTMLElement | null;
    if (target === cards.length) {
      renderSummary();
      summaryBox.hidden = false;
      setHash(SUMMARY_HASH);
      focusTarget = summaryBox.querySelector<HTMLElement>("h2");
    } else {
      summaryBox.hidden = true;
      const card = cards[target];
      if (!card) return;
      updateNav(card, target);
      setHash(`#soru-${card.id}`);
      focusTarget = card.heading;
      // Daha önce cevaplanan soruya dönüldü: sonucu sunucudan yeniden alınır (istatistiğe sayılmaz).
      // Kayıtlı cevap artık soruya uymuyorsa (ör. şık kaldırıldı) form boş kalır, ziyaretçi yeniden cevaplar.
      if (answers[card.id] && !card.shown && !card.busy && card.form.checkValidity()) void submit(card, target, false);
    }
    if (!moveFocus || !focusTarget) return;
    // Kartın başı ekranın üstünde kaldıysa sayfa kartın başına kayar; odak başlığa taşınır (ekran okuyucu yeni
    // soruyu okur).
    const box = (target === cards.length ? summaryBox : cards[target]?.item)?.getBoundingClientRect();
    if (box && box.top < 0) (target === cards.length ? summaryBox : cards[target]?.item)?.scrollIntoView();
    focusTarget.tabIndex = -1;
    focusTarget.focus({ preventScroll: true });
  }

  /** Cevabı gönderir. Kullanıcı göndermediyse (kayıtlı cevapla yeniden alınıyorsa) odak taşınmaz. */
  async function submit(card: Card, index: number, byUser: boolean): Promise<void> {
    if (card.busy) return;
    const data = new FormData(card.form);
    const choice = data.get("secim");
    const typed = data.get("cevap");
    setError(card, "");
    setBusy(card, true);
    try {
      const response = await fetch(card.form.action, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: data,
        credentials: "same-origin",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok || !isQuizResult(body)) {
        const detail = (body as { detail?: unknown } | null)?.detail;
        setError(
          card,
          typeof detail === "string" && detail ? detail : "Cevabın gönderilemedi. Lütfen biraz sonra tekrar dene.",
        );
        return;
      }
      const text = typeof typed === "string" ? typed.trim() : null;
      answers[card.id] = {
        c: isQuizLetter(choice) ? choice : null,
        t: text ? text.slice(0, 200) : null,
        ok: body.correct,
      };
      writeAnswers(store, slug, answers);
      const head = renderResult(card.result, t, sprite, card.options, body, text);
      card.form.hidden = true;
      card.result.hidden = false;
      card.shown = true;
      if (current === index) {
        updateNav(card, index);
        if (byUser) head.focus({ preventScroll: true });
      }
    } catch {
      setError(card, "Bağlantı kurulamadı. Lütfen tekrar dene.");
    } finally {
      setBusy(card, false);
    }
  }

  cards.forEach((card, index) => {
    fill(card, answers[card.id]);
    card.form.addEventListener("submit", (event) => {
      event.preventDefault();
      void submit(card, index, true);
    });
  });

  restart?.addEventListener("click", () => {
    for (const id of Object.keys(answers)) delete answers[id];
    writeAnswers(store, slug, answers);
    for (const card of cards) {
      fill(card, undefined);
      setError(card, "");
      card.result.replaceChildren();
      card.result.hidden = true;
      card.form.hidden = false;
      card.shown = false;
    }
    show(0, true);
  });

  const fromHash = (): number | null => {
    const hash = window.location.hash;
    if (hash === SUMMARY_HASH) return cards.length;
    const id = QUESTION_HASH_RE.exec(hash)?.[1];
    const index = id ? cards.findIndex((card) => card.id === id) : -1;
    return index >= 0 ? index : null;
  };

  window.addEventListener("hashchange", () => {
    const index = fromHash();
    if (index !== null && index !== current) show(index, true);
  });

  // Adreste soru ya da sonuç varsa oradan, yoksa ilk cevaplanmamış sorudan başlanır (hepsi cevaplandıysa özet).
  const firstOpen = cards.findIndex((card) => !answers[card.id]);
  root.classList.add("quiz--ready");
  show(fromHash() ?? (firstOpen >= 0 ? firstOpen : cards.length), false);
}

// ---------------------------------------------------------------------------------------------------
// Kategoriler sayfası: yarıda bırakılan kategori "Devam et", bitirilen "Sonucu gör"

function initIndex(list: HTMLElement): void {
  const store = storage();
  const continueLabel = list.dataset.continueLabel ?? "";
  const finishLabel = list.dataset.finishLabel ?? "";
  for (const card of $all<HTMLElement>("[data-quiz-category]", list)) {
    const slug = card.dataset.quizCategory ?? "";
    const count = Number(card.dataset.quizCount ?? "0");
    const button = card.querySelector<HTMLAnchorElement>("[data-quiz-category-start]");
    if (!button || !/^[a-z0-9-]{1,80}$/.test(slug)) continue;
    const answered = Object.keys(readAnswers(store, slug)).length;
    if (answered === 0) continue;
    if (answered >= count && finishLabel) {
      button.textContent = finishLabel;
      button.href = `${button.pathname}${SUMMARY_HASH}`;
    } else if (continueLabel) {
      button.textContent = continueLabel;
    }
  }
}

for (const root of $all<HTMLElement>("[data-quiz]")) initQuiz(root);
for (const list of $all<HTMLElement>("[data-quiz-index]")) initIndex(list);
