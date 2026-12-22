// Kendini Dene betiklerinin ortak parçaları (alıştırma: quiz.ts, deneme sınavı: quiz-exam.ts): öğe kurma, simge,
// tarayıcı deposu, cevabın sonucu ve sonuç özetinin sayılarıyla soru numaraları. Yapıları sunucudaki sonuç
// sayfalarıyla aynıdır (QuizResultView: src/views/public/quiz.tsx; ExamScore: src/views/public/quiz-exam.tsx).
// Satır içi stil kullanılmaz.
import {
  QUIZ_LETTERS,
  type QuizClientTexts,
  type QuizResult,
  type QuizScore,
  type QuizVerdictTone,
  quizAnsweredLine,
  quizMarkLabel,
  quizMarkState,
  quizNumber,
  quizScoreItems,
  quizTotalLine,
  quizVerdict,
  sharePercents,
} from "../shared/quiz.ts";

export function $all<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function element<K extends keyof HTMLElementTagNameMap>(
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
export function icon(sprite: string, name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `${sprite}#${name}`);
  svg.append(use);
  return svg;
}

/** Tarayıcının deposu; kapalıysa (ör. gizli pencerede dolu ya da yasak) null: cevaplar yalnız sayfa açıkken kalır. */
export function storage(): Storage | null {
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

/** Kategorinin kısa adı (adresteki biçim). */
export const SLUG_RE = /^[a-z0-9-]{1,80}$/;

/** Kategori sayfasının adresindeki sonuç bölümü. */
export const SUMMARY_HASH = "#sonuc";

/** Adres çubuğundaki sayfa içi bağlantıyı geçmişe yeni kayıt eklemeden değiştirir (boşsa kaldırır). */
export function setHash(hash: string): void {
  if (window.location.hash === hash) return;
  history.replaceState(history.state, "", hash || window.location.pathname + window.location.search);
}

export interface ResultOptions {
  /** Sonucun ilk satırı (deneme sınavında boş bırakılan soruda "Cevaplanmadı"); yoksa quizVerdict. */
  verdict?: { tone: QuizVerdictTone; text: string };
  /** "İstatistiğe ilk cevabın sayıldı" notu gösterilmesin (deneme sınavında her soruda tekrarlanırdı). */
  hideRepeat?: boolean;
}

/**
 * Cevabın sonucunu kurar (sunucudaki QuizResultView ile aynı yapı) ve ilk satırını (odak için) döndürür. options: soru
 * kartındaki şıkların yazıları; sonuca kopyalanır (altı çizili parçalar korunur).
 */
export function renderResult(
  container: HTMLElement,
  texts: QuizClientTexts,
  sprite: string,
  options: readonly HTMLElement[],
  result: QuizResult,
  submittedText: string | null,
  extra: ResultOptions = {},
): HTMLElement {
  const verdict = extra.verdict ?? quizVerdict(texts, result);
  const head = element("p", `quiz-verdict quiz-verdict--${verdict.tone}`);
  // Sonuç açılınca odak buraya taşınabilir: ekran okuyucu sonucu hemen okur.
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
      text.append(
        element("span", "visually-hidden", `${letter}) `),
        ...Array.from(option.childNodes, (node) => node.cloneNode(true)),
      );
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
    // Boş bırakılan ve doğru cevabı gösterilmeyen açık uçlu soruda liste boş kalır: hiç eklenmez.
    if (list.childElementCount > 0) parts.push(list);
  }
  if (stats) parts.push(element("p", "quiz-total", quizTotalLine(texts, stats)));
  if (result.repeat && !extra.hideRepeat) parts.push(element("p", "quiz-note", texts.repeatText));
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

/** Sonucun sayıları: doğru, yanlış, boş (ve varsa ötekiler); sonuç gösterilmeyen kategoride cevaplanan soru sayısı. */
export function renderScore(container: HTMLElement, texts: QuizClientTexts, score: QuizScore): void {
  if (!score.graded) {
    container.replaceChildren(element("p", "quiz-summary__score", quizAnsweredLine(texts, score)));
    return;
  }
  const list = element("dl", "quiz-score");
  for (const item of quizScoreItems(texts, score)) {
    const row = element("div", `quiz-score__item quiz-score__item--${item.key}`);
    row.append(element("dt", undefined, item.label), element("dd", undefined, item.value));
    list.append(row);
  }
  container.replaceChildren(list);
}

/** Sonuç özetinde bir sorunun numarası: soruya götürür. */
export interface QuizMark {
  /** Sorunun kimliği. */
  id: number | string;
  answered: boolean;
  correct: boolean | null;
}

/**
 * Sorunun numarası (doğru, yanlış, cevaplandı ya da cevaplanmadı). Görünen: numara ve doğru ya da yanlışsa simgesi;
 * ekran okuyucu "Soru 3: Yanlış." okur. index: sorunun yeri (0'dan).
 */
function markLink(texts: QuizClientTexts, sprite: string, mark: QuizMark, index: number): HTMLAnchorElement {
  const state = quizMarkState(mark.answered, mark.correct);
  const link = element("a", `quiz-mark quiz-mark--${state}`);
  link.href = `#soru-${mark.id}`;
  link.append(
    element("span", "visually-hidden", `${texts.questionLabel} `),
    element("span", "quiz-mark__number", quizNumber(index + 1)),
  );
  if (state === "correct" || state === "wrong") link.append(icon(sprite, state === "correct" ? "check" : "close"));
  link.append(element("span", "visually-hidden", `: ${quizMarkLabel(texts, state)}`));
  return link;
}

/** Sonuç özetindeki soru numaraları, soruların sırasıyla. */
export function renderMarks(
  container: HTMLElement,
  texts: QuizClientTexts,
  sprite: string,
  marks: readonly QuizMark[],
): void {
  container.replaceChildren(
    ...marks.map((mark, index) => {
      const row = element("li");
      row.append(markLink(texts, sprite, mark, index));
      return row;
    }),
  );
}

/** Ortak metinlerin kutuları: sorular tek tek gösterilirken açık, alt alta sonuçlarda kapalı durur. */
export function openPassages(root: ParentNode, open: boolean): void {
  for (const box of $all<HTMLDetailsElement>("[data-quiz-passage-box]", root)) box.open = open;
}
