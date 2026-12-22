// Kendini Dene sayfalarının betiği (yalnız bu sayfalarda yüklenir). Sayfa betik olmadan da çalışır: bütün sorular
// alt alta listelenir, her cevap form olarak gönderilir ve sonuç ayrı bir sayfada gelir. Bu betik:
//
//   * Kategori sayfasında soruları tek tek gösterir ("Soru 3 / 12", önceki ve sonraki soru), cevabı sayfa
//     yenilenmeden gönderir ve sonucu kartın içinde açar. Sonucun yapısı sunucudaki QuizResultView ile aynıdır
//     (src/views/public/quiz.tsx).
//   * Ziyaretçinin cevaplarını bu tarayıcıda saklar (sunucuda saklanmaz): sayfaya dönen ziyaretçi kaldığı sorudan
//     devam eder; daha önce cevapladığı soruya dönünce sonucu yeniden alınır (istatistiğe yeniden sayılmaz).
//   * Son sorudan sonra sonucu gösterir: doğru, yanlış ve boş sayısı, başarı yüzdesi, soruların numaraları; kategorinin
//     ayarına göre herkesin ortalaması ve yanlışların doğruları. Son ikisi sunucudan gelir (saklanan cevaplar
//     yeniden değerlendirilir, hiçbir şey yazılmaz); beklerken sayfa kaymaz. Alınamazsa sonucun geri kalanı durur.
//   * Sonraki sorunun görselini, ziyaretçi bu soruyu çözerken indirir.
//   * Kategoriler sayfasında, yarıda bırakılan kategorinin düğmesini "Devam et", bitirileninkini "Sonucu gör" yapar.
//   * Deneme sınavı kategorisinin sayfasını src/client/quiz-exam.ts, bütün denemelerin toplam analizini (Rehberlik)
//     src/client/guidance.ts yönetir.
//
// Doğru şık, açıklama ve sayılar sayfada yoktur; yalnız cevabın yanıtıyla gelir. Satır içi stil kullanılmaz.
import {
  examFieldName,
  isQuizClientTexts,
  isQuizLetter,
  isQuizResult,
  isQuizReveal,
  isQuizSummary,
  practiceSummaryPath,
  QUIZ_LETTERS,
  type QuizClientTexts,
  type QuizLetter,
  type QuizReveal,
  type QuizSummary,
  quizNumber,
  quizScore,
  quizSuccess,
} from "../shared/quiz.ts";
import { initGuidanceTotal } from "./guidance.ts";
import {
  $all,
  element,
  openPassages,
  renderMarks,
  renderResult,
  renderScore,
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

/** Sonucun sunucudan gelen bölümü (herkesin ortalaması ve yanlışların doğruları). */
interface RemoteSummary {
  /** Hangi cevaplarla istendi (alanların JSON'u). */
  key: string;
  status: "loading" | "ready" | "failed";
  data: QuizSummary | null;
}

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
  // Doğru mu yanlış mı gösterilmeyen kategoride (none) özet yalnız cevaplanan soruları sayar.
  const setting = root.dataset.quizReveal;
  const reveal: QuizReveal = isQuizReveal(setting) ? setting : "none";
  const summary = root.querySelector<HTMLElement>("[data-quiz-summary]");
  const score = root.querySelector<HTMLElement>("[data-quiz-score]");
  const marks = root.querySelector<HTMLElement>("[data-quiz-marks]");
  const restart = root.querySelector<HTMLButtonElement>("[data-quiz-restart]");
  // Kategorinin ayarına göre sayfada olmayabilir: başarı yüzdesi, herkesin ortalaması, yanlışların doğruları.
  const compare = root.querySelector<HTMLElement>("[data-quiz-compare]");
  const success = root.querySelector<HTMLElement>("[data-quiz-success]");
  const averages = $all<HTMLElement>("[data-quiz-average]", root);
  const summaryError = root.querySelector<HTMLElement>("[data-quiz-summary-error]");
  const mistakes = root.querySelector<HTMLElement>("[data-quiz-mistakes]");
  const mistakesList = root.querySelector<HTMLElement>("[data-quiz-mistakes-list]");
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

  /** Saklanan cevaplar, form alanlarının adlarıyla: sonucun sunucudan gelen bölümü bunlarla istenir. */
  const savedFields = (): [string, string][] => {
    const fields: [string, string][] = [];
    for (const card of cards) {
      const saved = answers[card.id];
      if (saved?.c) fields.push([examFieldName("choice", card.id), saved.c]);
      else if (saved?.t) fields.push([examFieldName("text", card.id), saved.t]);
    }
    return fields;
  };

  let remote: RemoteSummary | null = null;
  const remoteKey = () => JSON.stringify(savedFields());

  /** Yüzdeyi satırına yazar (sayı ve çubuk); yanıt beklenirken sayının yerinde üç nokta durur. */
  const setShare = (row: HTMLElement | null, value: number | null) => {
    const number = row?.querySelector<HTMLElement>("[data-quiz-share]");
    const bar = row?.querySelector<HTMLProgressElement>("progress");
    if (number) number.textContent = value === null ? "…" : `%${value}`;
    if (bar) bar.value = value ?? 0;
  };

  /** Cevabın yazısı: şıklı soruda şıkkın kendisi (altı çizili parçalarıyla), yazarak cevaplı soruda yazılan metin. */
  const answerNodes = (card: Card, letter: QuizLetter | null, text: string | null): Node[] => {
    const option = letter ? card.options[QUIZ_LETTERS.indexOf(letter)] : undefined;
    if (option) return Array.from(option.childNodes, (node) => node.cloneNode(true));
    return text ? [document.createTextNode(text)] : [];
  };

  /** Yanlış cevaplanan soruların doğruları: soru numarası (soruya götürür), doğru cevap ve ziyaretçinin cevabı. */
  const renderMistakes = (data: QuizSummary | null) => {
    if (!mistakes || !mistakesList) return;
    const rows: HTMLElement[] = [];
    cards.forEach((card, index) => {
      const saved = answers[card.id];
      const item = data?.items.find((entry) => String(entry.id) === card.id);
      if (!saved || item?.correct !== false) return;
      const right = answerNodes(card, item.answer, item.answerText);
      if (right.length === 0) return;
      const number = element("a", "quiz-mark quiz-mistake__number");
      number.href = `#soru-${card.id}`;
      number.append(element("span", "visually-hidden", `${t.questionLabel} `), quizNumber(index + 1));
      const correct = element("p", "quiz-mistake__correct");
      correct.append(element("span", "visually-hidden", `${t.correctLabel}: `), ...right);
      const lines = element("div", "quiz-mistake__lines");
      lines.append(correct);
      const given = answerNodes(card, saved.c, saved.t);
      if (given.length > 0) {
        const mine = element("p", "quiz-mistake__mine", `${t.mineLabel}: `);
        mine.append(...given);
        lines.append(mine);
      }
      const row = element("li", "quiz-mistake");
      row.append(number, lines);
      rows.push(row);
    });
    mistakesList.replaceChildren(...rows);
    mistakes.hidden = rows.length === 0;
  };

  const renderSummary = () => {
    const items = cards.map((card) => {
      const saved = answers[card.id];
      return { id: card.id, answered: saved !== undefined, correct: saved?.ok ?? null };
    });
    const result = quizScore({
      penalty: false,
      items: items.map(({ answered, correct }) => ({ answered, result: { correct, reveal } })),
    });
    renderScore(score, t, result);
    renderMarks(marks, t, sprite, items);

    const loaded = remote?.key === remoteKey() ? remote : null;
    const average = loaded?.data?.average ?? null;
    if (compare) compare.hidden = result.correct + result.wrong === 0;
    setShare(success, quizSuccess(result));
    // Ortalama beklenirken satırı yerindedir: gelince sayfa kaymaz. Kategoride ortalama yoksa satır gizlenir.
    for (const part of averages) {
      part.hidden = average === null && loaded?.status !== "loading";
      setShare(part, average);
    }
    if (summaryError) summaryError.hidden = loaded?.status !== "failed";
    renderMistakes(loaded?.data ?? null);
  };

  /**
   * Sonucun sunucudan gelen bölümünü ister: herkesin ortalaması ve yanlışların doğruları. Aynı cevaplarla bir kez
   * istenir (alınamadıysa özet yeniden açılınca yine denenir). Özet bu bölüm beklenmeden görünür.
   */
  const loadSummary = async (): Promise<void> => {
    const fields = savedFields();
    if (fields.length === 0 || (averages.length === 0 && !mistakes)) return;
    const key = remoteKey();
    if (remote?.key === key && remote.status !== "failed") return;
    const request: RemoteSummary = { key, status: "loading", data: null };
    remote = request;
    const body = new FormData();
    for (const [name, value] of fields) body.set(name, value);
    let message = "Sonucun bir bölümü alınamadı. Lütfen biraz sonra sayfayı yenile.";
    try {
      const response = await fetch(practiceSummaryPath(slug), {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
        credentials: "same-origin",
      });
      const data: unknown = await response.json().catch(() => null);
      if (response.ok && isQuizSummary(data)) request.data = data;
      else {
        const detail = (data as { detail?: unknown } | null)?.detail;
        if (typeof detail === "string" && detail) message = detail;
      }
    } catch {
      // Bağlantı yok: ileti gösterilir, sonucun geri kalanı durur.
    }
    // Yanıt gelene kadar baştan başlandıysa ya da başka bir soru cevaplandıysa eski yanıt kullanılmaz.
    if (remote !== request) return;
    request.status = request.data ? "ready" : "failed";
    if (summaryError && !request.data) summaryError.textContent = message;
    // Hoca sorunun doğru cevabını sonradan düzelttiyse saklanan sonuç da düzelir.
    for (const item of request.data?.items ?? []) {
      const saved = answers[String(item.id)];
      if (saved) saved.ok = item.correct;
    }
    writeAnswers(store, slug, answers);
    renderSummary();
  };

  /** Sonraki sorunun görselini, ekrandaki sorununki indikten sonra indirir: soru değişince görsel beklenmez. */
  const preloadNext = (index: number) => {
    const card = cards[index];
    const next = cards[index + 1];
    if (!card || !next) return;
    const start = () => {
      for (const image of $all<HTMLImageElement>('img[loading="lazy"]', next.item)) image.loading = "eager";
    };
    const waiting = $all<HTMLImageElement>("img", card.item).find(
      (image) => !image.complete || image.naturalWidth === 0,
    );
    if (waiting) waiting.addEventListener("load", start, { once: true });
    else start();
  };

  /**
   * Soruyu (ya da index kartların sayısına eşitse sonuç özetini) gösterir. Adres yalnız ziyaretçi ilerleyince değişir:
   * sayfa açılırken adrese eklenen #soru-… tarayıcıyı o soruya kaydırır, başlık ve açıklama görünmez.
   */
  function show(index: number, moveFocus: boolean): void {
    const target = Math.max(0, Math.min(index, cards.length));
    current = target;
    cards.forEach((card, position) => {
      card.item.classList.toggle("quiz__item--current", position === target);
    });
    let focusTarget: HTMLElement | null;
    if (target === cards.length) {
      void loadSummary();
      renderSummary();
      summaryBox.hidden = false;
      if (moveFocus) setHash(SUMMARY_HASH);
      focusTarget = summaryBox.querySelector<HTMLElement>("h2");
    } else {
      summaryBox.hidden = true;
      const card = cards[target];
      if (!card) return;
      updateNav(card, target);
      if (moveFocus) setHash(`#soru-${card.id}`);
      preloadNext(target);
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
        if (byUser) {
          // Açıklamadaki bir bağlantıdan geri dönünce bu soru yeniden görünür.
          setHash(`#soru-${card.id}`);
          head.focus({ preventScroll: true });
        }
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
    remote = null;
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
