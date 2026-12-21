// Kendini Dene: deneme sınavı (kategorinin türü "Deneme sınavı"). Sayfa betik olmadan da çalışır: sorular alt alta
// görünür, form "Sınavı bitir" ile gönderilir ve sonuç ayrı bir sayfada gelir. Bu betik:
//
//   * "Sınava başla" ile sınavı başlatır: soruların sırası her denemede karışır (şıklar değişmez), sorular tek tek
//     gelir. Ziyaretçi soru numaralarıyla istediği soruya gider, cevabını değiştirir ya da siler (boş bırakır).
//   * Süreli sınavda kalan süreyi gösterir; süre dolunca cevaplar kilitlenir ve kendiliğinden gönderilir. Süre,
//     sınavın başladığı andan hesaplanır: sayfa kapatılıp açılsa da işler.
//   * Sırayı, başlangıç anını ve cevapları bu tarayıcıda saklar (sunucuya yalnız sınav bitince cevaplar gider):
//     sayfaya dönen ziyaretçi sınava kaldığı sorudan devam eder.
//   * "Sınavı bitir"de bir pencereyle onay ister (boş soru varsa sayısını gösterir), cevapları birlikte gönderir ve
//     sonucu (doğru, yanlış, boş, net; soruların sonuçları sınavdaki sırayla) sayfada açar. Bitirilen sınavın
//     sayfasına dönülünce cevaplar yeniden gönderilip sonuç yeniden alınır; bu gönderim istatistiğe sayılmaz
//     (EXAM_LOOKUP_FIELD).
//   * Kategoride sonucun açılacağı zaman ileride ise sonuç yerine "Cevapların kaydedildi", sonucun zamanı ve sonuç
//     bağlantısı görünür. Sonuç bağlantısı sınav sayfasının adresidir, cevaplar # işaretinden sonradır (sunucuya
//     gitmez). Bağlantıyla açılan sayfa cevapları adresten okur ve sonucu (ya da zamanı) gösterir; bu tarayıcıda saklı
//     sınava dokunmaz.
//   * Sonuçla birlikte gelen rehberlik analizini sonucun altında gösterir ve sayılarını bütün denemelerin toplamı için
//     saklar (src/client/guidance.ts).
//
// Doğru şık ve açıklama sayfada yoktur; yalnız sınavın sonucuyla gelir. Satır içi stil kullanılmaz.
import { readExamGuidance } from "../shared/guidance.ts";
import {
  EXAM_LOOKUP_FIELD,
  examFieldName,
  examLinkHash,
  isQuizClientTexts,
  isQuizExamPending,
  isQuizExamResult,
  isQuizLetter,
  parseExamLinkHash,
  passageGroups,
  QUIZ_LIMITS,
  type QuizClientTexts,
  type QuizExamItem,
  type QuizExamPending,
  type QuizExamResult,
  type QuizExamScore,
  type QuizLetter,
  quizClock,
  quizExamAnsweredLine,
  quizExamScore,
  quizExamScoreItems,
  quizExamVerdict,
  quizMarkLabel,
  quizMarkState,
  quizNumber,
} from "../shared/quiz.ts";
import { saveGuidanceRecord, showExamGuidance } from "./guidance.ts";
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

const STORE_PREFIX = "kb-kendini-dene-sinav:";
const ID_RE = /^\d{1,12}$/;
/** Sürenin bitmesine bu kadar kala sayaç uyarı rengine döner. */
const LOW_TIME_MS = 60_000;

// ---------------------------------------------------------------------------------------------------
// Tarayıcıda saklanan sınav: kategori başına bir kayıt

interface ExamAnswer {
  /** Seçilen şık (şıklı soru). */
  c: QuizLetter | null;
  /** Yazılan cevap (yazarak cevaplanan soru). */
  t: string | null;
}

interface ExamState {
  /** Soruların bu denemedeki sırası (kimlikler). */
  order: string[];
  /** Sınavın başladığı an (ms, tarayıcının saati). */
  started: number;
  /** Gösterilen soru: order içindeki yeri. */
  at: number;
  answers: Record<string, ExamAnswer>;
  /** Süre doldu: cevaplar değiştirilemez; gönderilmeleri bekleniyor ya da gönderildi. */
  timeUp: boolean;
  /** Sınav bitirildi ve cevaplar gönderildi: sayfada sonuç gösterilir. */
  done: boolean;
  /**
   * Son yanıtta sonuç henüz açılmamıştı: sonucun açılacağı zaman (yazılmış hâliyle). Sayfa yeniden açılınca sonuç
   * yeniden sorulurken "Cevapların kaydedildi" bölümü hemen görünür.
   */
  pending?: string;
}

function isExamAnswer(value: unknown): value is ExamAnswer {
  if (!value || typeof value !== "object") return false;
  const answer = value as Record<string, unknown>;
  return (
    (answer.c === null || isQuizLetter(answer.c)) &&
    (answer.t === null || (typeof answer.t === "string" && answer.t.length <= QUIZ_LIMITS.textAnswerMax))
  );
}

function readExam(store: Storage | null, slug: string): ExamState | null {
  try {
    const raw: unknown = JSON.parse(store?.getItem(STORE_PREFIX + slug) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const saved = raw as Record<string, unknown>;
    const order = saved.order;
    if (
      !Array.isArray(order) ||
      order.length > 5000 ||
      !order.every((id): id is string => typeof id === "string" && ID_RE.test(id)) ||
      typeof saved.started !== "number" ||
      !Number.isFinite(saved.started) ||
      typeof saved.at !== "number" ||
      !Number.isInteger(saved.at) ||
      saved.at < 0 ||
      typeof saved.timeUp !== "boolean" ||
      typeof saved.done !== "boolean" ||
      !saved.answers ||
      typeof saved.answers !== "object"
    ) {
      return null;
    }
    const answers: Record<string, ExamAnswer> = {};
    for (const [id, value] of Object.entries(saved.answers as Record<string, unknown>)) {
      if (ID_RE.test(id) && isExamAnswer(value)) answers[id] = { c: value.c, t: value.t };
    }
    const pending = typeof saved.pending === "string" && saved.pending.length <= 120 ? saved.pending : undefined;
    return { order, started: saved.started, at: saved.at, answers, timeUp: saved.timeUp, done: saved.done, pending };
  } catch {
    // Bozuk kayıt: yok sayılır (sınav baştan başlar).
    return null;
  }
}

function writeExam(store: Storage | null, slug: string, state: ExamState | null): void {
  try {
    if (state) store?.setItem(STORE_PREFIX + slug, JSON.stringify(state));
    else store?.removeItem(STORE_PREFIX + slug);
  } catch {
    // Depo doluysa ya da kapalıysa sınav yalnız bu sayfa açıkken hatırlanır.
  }
}

/** Kategoriler sayfası için: bu tarayıcıda sınav hiç başlamadı, sürüyor ya da bitti. */
export function readExamProgress(store: Storage | null, slug: string): "none" | "started" | "finished" {
  const state = readExam(store, slug);
  if (!state) return "none";
  return state.done ? "finished" : "started";
}

/** Karışık sıra (Fisher–Yates). */
function shuffled<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    const held = copy[index] as T;
    copy[index] = copy[other] as T;
    copy[other] = held;
  }
  return copy;
}

// ---------------------------------------------------------------------------------------------------
// Sınav sayfası

interface Card {
  id: string;
  kind: "choice" | "text";
  item: HTMLElement;
  heading: HTMLElement | null;
  /** Cevap alanının görünmeyen etiketi ("Soru 3 / 12"): numara sınavdaki sıraya göre yeniden yazılır. */
  label: HTMLElement | null;
  radios: HTMLInputElement[];
  input: HTMLInputElement | null;
  clearRow: HTMLElement | null;
  clear: HTMLButtonElement | null;
  result: HTMLElement;
  nav: HTMLElement;
  /** Şıkların yazıları (sonuca kopyalanır). */
  options: HTMLElement[];
  /** Sorunun bağlı olduğu ortak metin (kimliği); yoksa boş. Aynı metnin soruları karışık sırada da art arda gelir. */
  passage: string;
  /** Soru numaraları arasındaki düğmesi ve düğmenin ekran okuyucuya söylenen durumu. */
  mark: HTMLButtonElement | null;
  markState: HTMLElement | null;
}

export function initExam(root: HTMLElement): void {
  const slug = root.dataset.quizExam ?? "";
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(root.dataset.quizTexts ?? "");
  } catch {
    parsed = null;
  }
  if (!SLUG_RE.test(slug) || !isQuizClientTexts(parsed)) return;
  const t: QuizClientTexts = parsed;
  const sprite = root.dataset.quizIcons ?? "";
  const minutes = Number(root.dataset.quizMinutes ?? "");
  const limitMs = Number.isInteger(minutes) && minutes > 0 ? minutes * 60_000 : null;

  const find = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const start = find<HTMLElement>("[data-exam-start]");
  const begin = find<HTMLAnchorElement>("[data-exam-begin]");
  const summary = find<HTMLElement>("[data-exam-summary]");
  const guidanceBox = find<HTMLElement>("[data-exam-guidance]");
  const scoreBox = find<HTMLElement>("[data-exam-score]");
  const marks = find<HTMLElement>("[data-quiz-marks]");
  const form = find<HTMLFormElement>("[data-exam-form]");
  const list = find<HTMLElement>("[data-exam-list]");
  const foot = find<HTMLElement>("[data-exam-foot]");
  const map = find<HTMLElement>("[data-exam-map]");
  const finish = find<HTMLButtonElement>("[data-exam-finish]");
  const pendingBox = find<HTMLElement>("[data-exam-pending]");
  if (
    !start ||
    !begin ||
    !summary ||
    !scoreBox ||
    !marks ||
    !form ||
    !list ||
    !foot ||
    !map ||
    !finish ||
    !pendingBox
  ) {
    return;
  }
  const pendingWhen = pendingBox.querySelector<HTMLElement>("[data-exam-results-at]");
  const pendingLink = pendingBox.querySelector<HTMLElement>("[data-exam-link]");
  const timeUpNote = find<HTMLElement>("[data-exam-timeup]");
  const summaryError = find<HTMLElement>("[data-exam-summary-error]");
  const restart = find<HTMLButtonElement>("[data-quiz-restart]");
  const timer = find<HTMLElement>("[data-exam-timer]");
  const clock = find<HTMLElement>("[data-exam-clock]");
  const review = find<HTMLElement>("[data-exam-review]");
  const error = find<HTMLElement>("[data-exam-error]");
  const dialog = find<HTMLDialogElement>("[data-exam-confirm]");
  const blank = find<HTMLElement>("[data-exam-blank]");
  const blankCount = find<HTMLElement>("[data-exam-blank-count]");
  const confirmFinish = find<HTMLButtonElement>("[data-exam-confirm-finish]");
  const confirmBack = find<HTMLButtonElement>("[data-exam-confirm-back]");

  const cards: Card[] = [];
  for (const item of $all<HTMLElement>("[data-quiz-question]", list)) {
    const field = item.querySelector<HTMLElement>("[data-quiz-field]");
    const result = item.querySelector<HTMLElement>("[data-quiz-result]");
    const nav = item.querySelector<HTMLElement>("[data-quiz-nav]");
    const kind = item.dataset.quizKind;
    const id = item.dataset.quizQuestion ?? "";
    if (!field || !result || !nav || (kind !== "choice" && kind !== "text") || !ID_RE.test(id)) return;
    cards.push({
      id,
      kind,
      item,
      heading: item.querySelector<HTMLElement>(".quiz-card__count"),
      label: field.querySelector<HTMLElement>(":scope > legend, :scope > label"),
      radios: $all<HTMLInputElement>('input[type="radio"]', field),
      input: field.querySelector<HTMLInputElement>('input[type="text"]'),
      clearRow: item.querySelector<HTMLElement>("[data-exam-clear-row]"),
      clear: item.querySelector<HTMLButtonElement>("[data-exam-clear]"),
      result,
      nav,
      options: $all<HTMLElement>(".quiz-option__text", field),
      passage: item.dataset.quizPassage ?? "",
      mark: null,
      markState: null,
    });
  }
  if (cards.length === 0) return;
  const byId = new Map(cards.map((card) => [card.id, card]));
  const store = storage();

  // Sonuç bağlantısıyla açılan sayfa: cevaplar adresten okunur, bu tarayıcıda saklanmaz (saklı sınava dokunulmaz).
  const linked = parseExamLinkHash(window.location.hash);
  let state: ExamState | null = linked
    ? { order: linked.order, started: 0, at: 0, answers: linked.answers, timeUp: false, done: true }
    : readExam(store, slug);
  /** Kartlar, bu denemedeki sırayla. */
  let order: Card[] = [];
  let current = 0;
  let busy = false;
  let tick: number | undefined;

  const save = () => {
    if (!linked) writeExam(store, slug, state);
  };

  const isAnswered = (card: Card): boolean => {
    const answer = state?.answers[card.id];
    return card.kind === "choice" ? Boolean(answer?.c) : Boolean(answer?.t?.trim());
  };

  const setError = (message: string) => {
    if (!error) return;
    error.textContent = message;
    error.hidden = message === "";
  };

  /** Kartların başlıklarını ve görünmeyen etiketlerini sınavdaki sıraya göre numaralar. */
  const renumber = () => {
    order.forEach((card, index) => {
      const label = `${t.questionLabel} ${quizNumber(index + 1)} / ${quizNumber(order.length)}`;
      if (card.heading) card.heading.textContent = label;
      if (card.label) card.label.textContent = label;
    });
  };

  const updateMark = (card: Card) => {
    const answered = isAnswered(card);
    card.mark?.classList.toggle("quiz-exam__mark--answered", answered);
    if (card.markState) card.markState.textContent = `: ${answered ? t.answeredStateText : t.unansweredLabel}`;
    if (card.clearRow) card.clearRow.hidden = !answered || Boolean(state?.timeUp);
  };

  /** Soru numaraları: her biri o soruya götürür; cevaplananlar dolu görünür. */
  const buildMap = () => {
    const items = order.map((card, index) => {
      const button = element("button", "quiz-mark quiz-exam__mark");
      button.type = "button";
      const stateText = element("span", "visually-hidden");
      button.append(
        element("span", "visually-hidden", `${t.questionLabel} `),
        element("span", "quiz-mark__number", quizNumber(index + 1)),
        stateText,
      );
      button.addEventListener("click", () => show(index, true));
      card.mark = button;
      card.markState = stateText;
      const item = element("li");
      item.append(button);
      return item;
    });
    map.replaceChildren(...items);
  };

  /**
   * Kartları denemenin sırasına dizer. Sayfada artık olmayan soruların kayıtları atılır; sınav başladıktan sonra
   * eklenen sorular sona gelir.
   */
  const arrange = () => {
    if (!state) return;
    const known = state.order.filter((id) => byId.has(id));
    const added = cards.filter((card) => !known.includes(card.id)).map((card) => card.id);
    for (const id of Object.keys(state.answers)) if (!byId.has(id)) delete state.answers[id];
    // Sınav başladıktan sonra bir metne bağlanan sorular da metnin öteki sorularının yanına gelir.
    const cardsInOrder = [...known, ...added].flatMap((id) => byId.get(id) ?? []);
    order = passageGroups(cardsInOrder, (card) => card.passage).flat();
    state.order = order.map((card) => card.id);
    for (const card of order) list.append(card.item);
    renumber();
    buildMap();
  };

  /** Formu kayıtlı cevaplarla doldurur. */
  const fill = (card: Card) => {
    const answer = state?.answers[card.id];
    for (const radio of card.radios) radio.checked = radio.value === answer?.c;
    if (card.input) card.input.value = answer?.t ?? "";
    updateMark(card);
  };

  /** Süre dolunca cevaplar değiştirilemez. */
  const lock = (locked: boolean) => {
    for (const card of cards) {
      for (const radio of card.radios) radio.disabled = locked;
      if (card.input) card.input.disabled = locked;
      if (card.clearRow) card.clearRow.hidden = locked || !isAnswered(card);
    }
  };

  const updateNav = (card: Card, index: number) => {
    const buttons: HTMLButtonElement[] = [];
    if (index > 0) {
      const previous = element("button", "button button--outline button--small quiz-card__previous", t.previousLabel);
      previous.type = "button";
      previous.addEventListener("click", () => show(index - 1, true));
      buttons.push(previous);
    }
    if (index < order.length - 1) {
      const next = element("button", "button button--small quiz-card__next", t.nextLabel);
      next.type = "button";
      next.addEventListener("click", () => show(index + 1, true));
      buttons.push(next);
    }
    card.nav.replaceChildren(...buttons);
    card.nav.hidden = buttons.length === 0;
  };

  /** Soruyu gösterir. */
  const show = (index: number, moveFocus: boolean): void => {
    if (!state) return;
    current = Math.max(0, Math.min(index, order.length - 1));
    state.at = current;
    save();
    order.forEach((card, position) => {
      const isCurrent = position === current;
      card.item.classList.toggle("quiz__item--current", isCurrent);
      if (isCurrent) card.mark?.setAttribute("aria-current", "step");
      else card.mark?.removeAttribute("aria-current");
    });
    // Son soruda "Sınavı bitir" asıl düğmedir; öteki sorularda ikincil.
    finish.classList.toggle("button--outline", current < order.length - 1);
    const card = order[current];
    if (!card) return;
    updateNav(card, current);
    if (!moveFocus) return;
    // Kartın başı ekranın üstünde (ya da üste yapışmış kalan süre şeridinin altında) kaldıysa sayfa kartın başına
    // kayar; odak başlığa taşınır (ekran okuyucu yeni soruyu okur).
    const covered = timer && !timer.hidden ? timer.getBoundingClientRect().bottom : 0;
    if (card.item.getBoundingClientRect().top < covered) card.item.scrollIntoView();
    if (card.heading) {
      card.heading.tabIndex = -1;
      card.heading.focus({ preventScroll: true });
    }
  };

  const stopTimer = () => {
    if (tick !== undefined) window.clearInterval(tick);
    tick = undefined;
  };

  /** Süre doldu: cevaplar kilitlenir ve gönderilir. */
  const timeIsUp = () => {
    if (!state || state.done) return;
    stopTimer();
    state.timeUp = true;
    save();
    if (clock) clock.textContent = quizClock(0);
    timer?.classList.add("quiz-timer--low");
    lock(true);
    if (dialog?.open) dialog.close();
    void submit();
  };

  const startTimer = () => {
    stopTimer();
    if (!timer) return;
    if (limitMs === null || !state || state.done) {
      timer.hidden = true;
      return;
    }
    timer.hidden = false;
    const update = (): boolean => {
      if (!state) return false;
      const left = state.started + limitMs - Date.now();
      if (clock) clock.textContent = quizClock(left);
      timer.classList.toggle("quiz-timer--low", left <= LOW_TIME_MS);
      if (left > 0) return true;
      if (!state.timeUp) timeIsUp();
      return false;
    };
    if (update()) {
      tick = window.setInterval(() => {
        if (!update()) stopTimer();
      }, 500);
    }
  };

  const hideGuidance = () => {
    if (!guidanceBox) return;
    guidanceBox.hidden = true;
    guidanceBox.replaceChildren();
  };

  /**
   * Rehberlik analizi: sonuçla birlikte geldiyse gösterilir ve sayıları toplam analiz için saklanır. Sonuç bağlantısıyla
   * açılan sayfada saklanmaz: bağlantı başkasının olabilir.
   */
  const showGuidance = (result: QuizExamResult) => {
    const guidance = readExamGuidance(result);
    if (guidanceBox) {
      showExamGuidance(
        guidanceBox,
        guidance,
        order.map((card) => card.id),
        store,
      );
    }
    if (!guidance || linked || !state) return;
    saveGuidanceRecord(store, {
      slug,
      name: root.dataset.quizName ?? "",
      at: state.started,
      tallies: guidance.tallies,
    });
  };

  /** Sınavın girişi (sınav başlamadan önce ya da baştan çözerken). */
  const showIntro = () => {
    root.classList.remove("quiz-exam--running", "quiz-exam--done");
    start.hidden = false;
    summary.hidden = true;
    hideGuidance();
    pendingBox.hidden = true;
    form.hidden = true;
    if (timer) timer.hidden = true;
  };

  /** Sınav sürüyor: tek soru, soru numaraları ve "Sınavı bitir". */
  const showRunning = () => {
    root.classList.remove("quiz-exam--done");
    root.classList.add("quiz-exam--running");
    start.hidden = true;
    summary.hidden = true;
    hideGuidance();
    pendingBox.hidden = true;
    form.hidden = false;
    openPassages(form, true);
    if (review) review.hidden = true;
    foot.hidden = false;
    map.hidden = false;
    lock(Boolean(state?.timeUp));
    startTimer();
  };

  const renderScore = (score: QuizExamScore) => {
    if (!score.graded) {
      scoreBox.replaceChildren(element("p", "quiz-summary__score", quizExamAnsweredLine(t, score)));
      return;
    }
    const list = element("dl", "quiz-score");
    for (const item of quizExamScoreItems(t, score)) {
      const row = element("div", `quiz-score__item quiz-score__item--${item.key}`);
      row.append(element("dt", undefined, item.label), element("dd", undefined, item.value));
      list.append(row);
    }
    scoreBox.replaceChildren(list);
  };

  /** Sonuçtaki soru numaraları (sunucudaki sonuç sayfasıyla aynı yapı): doğru, yanlış, cevaplandı, boş. */
  const renderMarks = (items: QuizExamItem[]) => {
    marks.replaceChildren(
      ...items.map((item, index) => {
        const mark = quizMarkState(item.answered, item.result.correct);
        const link = element("a", `quiz-mark quiz-mark--${mark}`);
        link.href = `#soru-${item.id}`;
        link.append(
          element("span", "visually-hidden", `${t.questionLabel} `),
          element("span", "quiz-mark__number", quizNumber(index + 1)),
        );
        if (mark === "correct" || mark === "wrong") link.append(icon(sprite, mark === "correct" ? "check" : "close"));
        link.append(element("span", "visually-hidden", `: ${quizMarkLabel(t, mark)}`));
        const row = element("li");
        row.append(link);
        return row;
      }),
    );
  };

  /** Sınavın sonucu: özet ve soruların sonuçları (sınavdaki sırayla). */
  const showDone = (result: QuizExamResult, moveFocus: boolean) => {
    if (!state) return;
    const results = new Map(result.items.map((item) => [String(item.id), item]));
    // Sonucu gelmeyen soru (sınav sırasında yayından kalktı) gösterilmez; numaralar yeniden yazılır.
    for (const card of order) card.item.hidden = !results.has(card.id);
    order = order.filter((card) => results.has(card.id));
    renumber();
    const shown: QuizExamItem[] = [];
    for (const card of order) {
      const item = results.get(card.id);
      if (!item) continue;
      shown.push(item);
      const typed = card.kind === "text" ? state.answers[card.id]?.t?.trim() || null : null;
      renderResult(card.result, t, sprite, card.options, item.result, typed, {
        verdict: quizExamVerdict(t, item),
        hideRepeat: true,
      });
      card.result.hidden = false;
      card.nav.hidden = true;
      card.item.classList.remove("quiz__item--current");
    }
    renderScore(quizExamScore({ penalty: result.penalty, items: shown }));
    renderMarks(shown);
    showGuidance(result);
    openPassages(form, false);
    if (summaryError) summaryError.hidden = true;
    if (timeUpNote) timeUpNote.hidden = !state.timeUp;
    stopTimer();
    root.classList.remove("quiz-exam--running");
    root.classList.add("quiz-exam--done");
    start.hidden = true;
    pendingBox.hidden = true;
    summary.hidden = false;
    form.hidden = false;
    if (review) review.hidden = false;
    foot.hidden = true;
    if (timer) timer.hidden = true;
    // Sonuç bağlantısıyla açılan sayfada adres değişmez: bağlantı adres çubuğunda kalır.
    if (!linked) setHash(SUMMARY_HASH);
    if (!moveFocus) return;
    const heading = summary.querySelector<HTMLElement>("h2");
    if (summary.getBoundingClientRect().top < 0) summary.scrollIntoView();
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  /** Sonuç henüz açılmadı: "Cevapların kaydedildi", sonucun açılacağı zaman ve sonuç bağlantısı. */
  const showPending = (resultsAtText: string, moveFocus: boolean) => {
    if (!state) return;
    stopTimer();
    if (pendingWhen) pendingWhen.textContent = resultsAtText;
    if (pendingLink) {
      const entries = order.map((card) => ({
        id: card.id,
        kind: card.kind,
        choice: state?.answers[card.id]?.c ?? null,
        text: state?.answers[card.id]?.t ?? null,
      }));
      pendingLink.textContent = `${window.location.origin}${window.location.pathname}${examLinkHash(entries)}`;
    }
    root.classList.remove("quiz-exam--running");
    root.classList.add("quiz-exam--done");
    start.hidden = true;
    summary.hidden = true;
    hideGuidance();
    form.hidden = true;
    if (timer) timer.hidden = true;
    pendingBox.hidden = false;
    if (!moveFocus) return;
    const heading = pendingBox.querySelector<HTMLElement>("h2");
    if (pendingBox.getBoundingClientRect().top < 0) pendingBox.scrollIntoView();
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  /** Gelen yanıtı gösterir: sonuç ya da (sonuç henüz açılmadıysa) "Cevapların kaydedildi". */
  const showOutcome = (outcome: QuizExamResult | QuizExamPending, moveFocus: boolean) => {
    if (!state) return;
    state.pending = isQuizExamPending(outcome) ? outcome.resultsAtText : undefined;
    save();
    if (isQuizExamPending(outcome)) showPending(outcome.resultsAtText, moveFocus);
    else showDone(outcome, moveFocus);
  };

  /**
   * Cevapları gönderir; sonucu, "sonuç henüz açılmadı" yanıtını ya da gösterilecek hata iletisini döndürür. lookup:
   * sınav daha önce bitirilmişti, cevaplar yalnız sonuca bakmak için gönderiliyor (istatistiğe sayılmaz).
   */
  const send = async (lookup: boolean): Promise<QuizExamResult | QuizExamPending | string> => {
    const body = new FormData();
    if (lookup) body.set(EXAM_LOOKUP_FIELD, "1");
    for (const card of order) {
      const answer = state?.answers[card.id];
      if (card.kind === "choice" && answer?.c) body.set(examFieldName("choice", card.id), answer.c);
      const typed = answer?.t?.trim();
      if (card.kind === "text" && typed) body.set(examFieldName("text", card.id), typed);
    }
    try {
      const response = await fetch(form.action, {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
        credentials: "same-origin",
      });
      const data: unknown = await response.json().catch(() => null);
      if (response.ok && (isQuizExamResult(data) || isQuizExamPending(data))) return data;
      const detail = (data as { detail?: unknown } | null)?.detail;
      return typeof detail === "string" && detail
        ? detail
        : "Cevapların gönderilemedi. Lütfen biraz sonra tekrar dene.";
    } catch {
      return "Bağlantı kurulamadı. Lütfen tekrar dene.";
    }
  };

  /** Sınavı bitirir: cevaplar gönderilir, sonuç açılır. Gönderilemezse "Sınavı bitir" yeniden denemeyi sağlar. */
  const submit = async (): Promise<void> => {
    const sent = state;
    if (!sent || sent.done || busy) return;
    busy = true;
    setError("");
    finish.disabled = true;
    finish.setAttribute("aria-busy", "true");
    const outcome = await send(false);
    busy = false;
    finish.disabled = false;
    finish.removeAttribute("aria-busy");
    // Cevaplar giderken sınav baştan başlatıldıysa eski sonuç gösterilmez.
    if (state !== sent) return;
    if (typeof outcome === "string") {
      setError(outcome);
      return;
    }
    sent.done = true;
    showOutcome(outcome, true);
  };

  begin.addEventListener("click", (event) => {
    event.preventDefault();
    state = {
      // Aynı ortak metne bağlı sorular tek parça gibi karışır: art arda ve kendi sıralarıyla gelir.
      order: shuffled(passageGroups(cards, (card) => card.passage)).flatMap((group) => group.map((card) => card.id)),
      started: Date.now(),
      at: 0,
      answers: {},
      timeUp: false,
      done: false,
    };
    save();
    arrange();
    for (const card of cards) fill(card);
    setError("");
    showRunning();
    show(0, true);
  });

  const onAnswer = (target: EventTarget | null) => {
    if (!state || state.done || state.timeUp || !(target instanceof HTMLInputElement)) return;
    const card = order.find((candidate) => candidate.item.contains(target));
    if (!card) return;
    if (card.kind === "choice") {
      if (target.type !== "radio" || !target.checked || !isQuizLetter(target.value)) return;
      state.answers[card.id] = { c: target.value, t: null };
    } else {
      const value = target.value.slice(0, QUIZ_LIMITS.textAnswerMax);
      if (value.trim()) state.answers[card.id] = { c: null, t: value };
      else delete state.answers[card.id];
    }
    save();
    updateMark(card);
  };
  form.addEventListener("change", (event) => onAnswer(event.target));
  form.addEventListener("input", (event) => onAnswer(event.target));
  // Yazarak cevaplanan soruda Enter sıradaki soruya geçer (formu göndermez); son soruda "Sınavı bitir" gibidir.
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || !state || state.done) return;
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== "text") return;
    if (current >= order.length - 1) return;
    event.preventDefault();
    show(current + 1, true);
  });

  for (const card of cards) {
    card.clear?.addEventListener("click", () => {
      if (!state || state.done || state.timeUp) return;
      delete state.answers[card.id];
      save();
      fill(card);
      // Düğme gizlendi: odak sorunun başlığına döner.
      if (card.heading) {
        card.heading.tabIndex = -1;
        card.heading.focus({ preventScroll: true });
      }
    });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state || state.done || busy) return;
    // Süre dolduysa (ve cevaplar gönderilemediyse) yeniden denenir; sorulacak bir şey yok.
    if (state.timeUp) {
      void submit();
      return;
    }
    const blanks = order.filter((card) => !isAnswered(card)).length;
    if (blank) blank.hidden = blanks === 0;
    if (blankCount) blankCount.textContent = quizNumber(blanks);
    if (dialog && typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else if (window.confirm(dialog?.querySelector("h2")?.textContent ?? "")) {
      void submit();
    }
  });

  if (dialog) {
    const outside = (event: MouseEvent) => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return (
        event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
      );
    };
    let pressedOutside = false;
    confirmFinish?.addEventListener("click", () => {
      void submit();
      dialog.close();
    });
    confirmBack?.addEventListener("click", () => dialog.close());
    // Karartılmış arka plana tıklayınca kapanır (satın alma penceresindeki gibi): pencerede başlayıp dışarıda biten
    // bir sürükleme pencereyi kapatmaz.
    dialog.addEventListener("pointerdown", (event) => {
      pressedOutside = outside(event);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog && pressedOutside && outside(event)) dialog.close();
    });
    dialog.addEventListener("close", () => {
      pressedOutside = false;
      if (!busy && !state?.done) finish.focus({ preventScroll: true });
    });
  }

  restart?.addEventListener("click", () => {
    // Sonuç bağlantısıyla açılan sayfa: sınav, bu tarayıcıdaki kendi kaydıyla baştan yüklenir.
    if (linked) {
      window.location.assign(window.location.pathname);
      return;
    }
    stopTimer();
    state = null;
    save();
    form.reset();
    for (const card of cards) {
      card.item.hidden = false;
      card.item.classList.remove("quiz__item--current");
      card.result.replaceChildren();
      card.result.hidden = true;
      card.nav.hidden = true;
      if (card.clearRow) card.clearRow.hidden = true;
    }
    lock(false);
    if (timeUpNote) timeUpNote.hidden = true;
    if (summaryError) summaryError.hidden = true;
    setError("");
    setHash("");
    showIntro();
    begin.focus();
  });

  // Açık sayfanın adres çubuğuna bir sonuç bağlantısı yapıştırılırsa yalnız # sonrası değişir: sayfa yeniden yüklenir.
  window.addEventListener("hashchange", () => {
    if (parseExamLinkHash(window.location.hash)) window.location.reload();
  });

  root.classList.add("quiz-exam--ready");
  if (!state) {
    showIntro();
    return;
  }
  arrange();
  for (const card of cards) fill(card);
  if (state.done) {
    // Bitirilen sınav (ya da sonuç bağlantısı): cevaplar yeniden gönderilir ve sonuç yeniden alınır (istatistiğe
    // sayılmaz). Sonuç son bakışta henüz açılmamışsa "Cevapların kaydedildi" bölümü hemen görünür.
    root.classList.add("quiz-exam--done");
    start.hidden = true;
    form.hidden = true;
    if (state.pending) showPending(state.pending, false);
    else summary.hidden = false;
    void send(true).then((outcome) => {
      if (typeof outcome !== "string") {
        showOutcome(outcome, false);
      } else if (summaryError && !state?.pending) {
        summaryError.textContent = "Sonucun alınamadı. Bağlantını denetleyip sayfayı yenile.";
        summaryError.hidden = false;
      }
    });
    return;
  }
  save();
  showRunning();
  show(state.at, false);
  // Süre dolmuş ama cevaplar gönderilememişti: yeniden gönderilir.
  if (state.timeUp) void submit();
}
