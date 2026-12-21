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
//   * Deneme sınavı kategorisinin sayfasını src/client/quiz-exam.ts, bütün denemelerin toplam analizini (Rehberlik)
//     src/client/guidance.ts yönetir.
//
// Doğru şık, açıklama ve sayılar sayfada yoktur; yalnız cevabın yanıtıyla gelir. Satır içi stil kullanılmaz.
import {
  isQuizClientTexts,
  isQuizLetter,
  isQuizResult,
  type QuizClientTexts,
  type QuizLetter,
  quizMarkLabel,
  quizMarkState,
  quizNumber,
} from "../shared/quiz.ts";
import { initGuidanceTotal } from "./guidance.ts";
import {
  $all,
  element,
  icon,
  openPassages,
  renderResult,
  SLUG_RE,
  SUMMARY_HASH,
  setHash,
  storage,
} from "./quiz-dom.ts";
import { initExam, readExamProgress } from "./quiz-exam.ts";

const STORE_PREFIX = "kb-kendini-dene:";
const QUESTION_HASH_RE = /^#soru-(\d{1,12})$/;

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
// Kategori sayfası

interface Card {
  id: string;
  item: HTMLElement;
  heading: HTMLElement | null;
  form: HTMLFormElement;
  error: HTMLElement | null;
  result: HTMLElement;
  nav: HTMLElement;
  /** Şıkların yazıları (sonuca kopyalanır). */
  options: HTMLElement[];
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
  if (!SLUG_RE.test(slug) || !isQuizClientTexts(texts)) return;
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
      options: $all<HTMLElement>(".quiz-option__text", form),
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
      const state = quizMarkState(saved !== undefined, saved?.ok ?? null);
      if (saved) answered += 1;
      if (saved && saved.ok !== null) evaluated += 1;
      if (state === "correct") correct += 1;
      const label = quizMarkLabel(t, state);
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
  openPassages(root, true);
  show(fromHash() ?? (firstOpen >= 0 ? firstOpen : cards.length), false);
}

// ---------------------------------------------------------------------------------------------------
// Kategoriler sayfası: yarıda bırakılan kategori (ya da deneme sınavı) "Devam et", bitirilen "Sonucu gör"

function initIndex(list: HTMLElement): void {
  const store = storage();
  const continueLabel = list.dataset.continueLabel ?? "";
  const finishLabel = list.dataset.finishLabel ?? "";
  for (const card of $all<HTMLElement>("[data-quiz-category]", list)) {
    const slug = card.dataset.quizCategory ?? "";
    const count = Number(card.dataset.quizCount ?? "0");
    const button = card.querySelector<HTMLAnchorElement>("[data-quiz-category-start]");
    if (!button || !SLUG_RE.test(slug)) continue;
    let progress: "none" | "started" | "finished";
    if (card.dataset.quizMode === "exam") {
      progress = readExamProgress(store, slug);
    } else {
      const answered = Object.keys(readAnswers(store, slug)).length;
      progress = answered === 0 ? "none" : answered >= count ? "finished" : "started";
    }
    if (progress === "finished" && finishLabel) {
      button.textContent = finishLabel;
      button.href = `${button.pathname}${SUMMARY_HASH}`;
    } else if (progress === "started" && continueLabel) {
      button.textContent = continueLabel;
    }
  }
}

for (const root of $all<HTMLElement>("[data-quiz]")) initQuiz(root);
for (const root of $all<HTMLElement>("[data-quiz-exam]")) initExam(root);
for (const list of $all<HTMLElement>("[data-quiz-index]")) initIndex(list);
for (const root of $all<HTMLElement>("[data-guidance-total]")) initGuidanceTotal(root);
