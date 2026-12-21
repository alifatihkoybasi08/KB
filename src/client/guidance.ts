// Rehberlik betiği (Kendini Dene betiğinin parçası). İki yerde çalışır:
//
//   * Deneme sınavının sonucu (quiz-exam.ts): sunucunun çizdiği analizi sayfaya yerleştirir, soru numaralarını
//     öğrencinin gördüğü sıraya çevirir ve sınavın sayılarını (gizli kategori başına doğru, yanlış, boş) bu tarayıcıda
//     saklar.
//   * Toplam sayfası (/kendini-dene/rehberlik): saklanan bütün denemelerin sayılarını toplar, sunucuya gönderip analizi
//     alır ve hesaba katılan denemeleri listeler. Gönderilen sayılarda kimlik yoktur, çerez de gönderilmez; sunucu
//     hiçbir şey saklamaz. Öğrenci bilgilerini bu sayfadan siler.
//
// "Tamamladım" işaretleri de yalnız bu tarayıcıda durur. Satır içi stil kullanılmaz.
import {
  type ExamGuidance,
  GUIDANCE_DONE_KEY,
  GUIDANCE_STORE_KEY,
  type GuidanceExamRecord,
  guidanceDoneJson,
  guidanceRate,
  guidanceRecordsJson,
  isGuidanceTotalResponse,
  parseGuidanceDone,
  parseGuidanceRecords,
  sumGuidanceTallies,
  withGuidanceRecord,
} from "../shared/guidance.ts";
import { quizNumber, quizPath } from "../shared/quiz.ts";
import { $all, element, storage } from "./quiz-dom.ts";

function readRecords(store: Storage | null): GuidanceExamRecord[] {
  return parseGuidanceRecords(store?.getItem(GUIDANCE_STORE_KEY) ?? null);
}

function write(store: Storage | null, key: string, value: string | null): void {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, value);
  } catch {
    // Depo doluysa ya da kapalıysa: analiz bu sayfada görünür, toplam analizde birikmez.
  }
}

/** Denemenin sonucunu toplam analiz için saklar (aynı denemenin önceki sonucunun yerine geçer). */
export function saveGuidanceRecord(store: Storage | null, record: GuidanceExamRecord): void {
  if (record.tallies.length === 0) return;
  write(store, GUIDANCE_STORE_KEY, guidanceRecordsJson(withGuidanceRecord(readRecords(store), record)));
}

/** "Tamamladım" düğmeleri: işaret bu tarayıcıda saklanır; aynı içeriğin öteki düğmeleri de değişir. */
function initChecklist(container: HTMLElement, store: Storage | null): void {
  const buttons = $all<HTMLButtonElement>("[data-guidance-done]", container);
  const mark = (button: HTMLButtonElement, done: boolean) => {
    button.setAttribute("aria-pressed", String(done));
    button.closest("[data-guidance-item]")?.classList.toggle("guidance-item--done", done);
  };
  const saved = parseGuidanceDone(store?.getItem(GUIDANCE_DONE_KEY) ?? null);
  for (const button of buttons) {
    const key = button.dataset.guidanceDone ?? "";
    mark(button, saved.has(key));
    button.hidden = false;
    button.addEventListener("click", () => {
      // Başka sekmede değişmiş olabilir: işaretler yazılmadan hemen önce yeniden okunur.
      const done = parseGuidanceDone(store?.getItem(GUIDANCE_DONE_KEY) ?? null);
      const next = button.getAttribute("aria-pressed") !== "true";
      done.delete(key);
      if (next) done.add(key);
      write(store, GUIDANCE_DONE_KEY, guidanceDoneJson(done));
      for (const other of buttons) if (other.dataset.guidanceDone === key) mark(other, next);
    });
  }
}

/** Analizin HTML'ini sayfaya yerleştirir. HTML'i sitenin sunucusu üretir (src/views/public/guidance.tsx). */
export function renderGuidance(container: HTMLElement, html: string, store: Storage | null): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  container.replaceChildren(template.content);
  container.hidden = html === "";
  initChecklist(container, store);
}

/** Sınavın sonucundaki analiz: soru numaraları öğrencinin gördüğü sıraya çevrilir (order: soru kimlikleri). */
export function showExamGuidance(
  container: HTMLElement,
  guidance: ExamGuidance | null,
  order: readonly string[],
  store: Storage | null,
): void {
  renderGuidance(container, guidance?.html ?? "", store);
  for (const list of $all<HTMLElement>("[data-guidance-questions]", container)) {
    const links = $all<HTMLAnchorElement>("[data-guidance-question]", list)
      .map((link) => ({ link, index: order.indexOf(link.dataset.guidanceQuestion ?? "") }))
      .filter(({ index }) => index >= 0)
      .sort((a, b) => a.index - b.index);
    list.replaceChildren(
      ...links.flatMap(({ link, index }, position) => {
        link.textContent = quizNumber(index + 1);
        return position > 0 ? [document.createTextNode(", "), link] : [link];
      }),
    );
  }
}

// ---------------------------------------------------------------------------------------------------
// Toplam sayfası

const dateFormat = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" });

export function initGuidanceTotal(root: HTMLElement): void {
  const find = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const empty = find<HTMLElement>("[data-guidance-empty]");
  const status = find<HTMLElement>("[data-guidance-status]");
  const error = find<HTMLElement>("[data-guidance-error]");
  const report = find<HTMLElement>("[data-guidance-report]");
  const exams = find<HTMLElement>("[data-guidance-exams]");
  const list = find<HTMLElement>("[data-guidance-exam-list]");
  const clear = find<HTMLButtonElement>("[data-guidance-clear]");
  const dialog = find<HTMLDialogElement>("[data-guidance-confirm]");
  if (!empty || !status || !error || !report || !exams || !list) return;
  const path = root.dataset.guidanceTotal ?? "";
  const correctLabel = root.dataset.guidanceCorrect ?? "";
  const store = storage();

  /** Hesaba katılan denemeler: adı (sitede duruyorsa sonucuna bağlantı), günü ve doğru oranı. */
  const renderExams = (records: GuidanceExamRecord[], names: Record<string, string>) => {
    list.replaceChildren(
      ...records.map((record) => {
        const item = element("li", "guidance-exam");
        const current = names[record.slug];
        if (current) {
          const link = element("a", "guidance-exam__name", current);
          link.href = quizPath(record.slug);
          item.append(link);
        } else {
          item.append(element("span", "guidance-exam__name", record.name));
        }
        item.append(element("span", "guidance-exam__date", dateFormat.format(record.at)));
        const [, correct, wrong, blank] = record.tallies.reduce(
          (sum, tally) => [0, sum[1] + tally[1], sum[2] + tally[2], sum[3] + tally[3]] as const,
          [0, 0, 0, 0] as readonly [number, number, number, number],
        );
        const rate = guidanceRate({ correct, wrong, blank }) ?? 0;
        const bar = element("progress", "quiz-result__bar guidance-exam__bar", `%${rate}`);
        bar.max = 100;
        bar.value = rate;
        bar.setAttribute("aria-hidden", "true");
        item.append(element("span", "guidance-exam__rate", `%${quizNumber(rate)} ${correctLabel}`), bar);
        return item;
      }),
    );
    exams.hidden = records.length === 0;
  };

  let request = 0;
  const load = async (): Promise<void> => {
    const turn = ++request;
    const records = readRecords(store);
    error.hidden = true;
    empty.hidden = records.length > 0;
    status.hidden = records.length === 0;
    if (records.length === 0) {
      renderGuidance(report, "", store);
      renderExams([], {});
      return;
    }
    let body: unknown = null;
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          exams: records.map((record) => record.slug),
          tallies: sumGuidanceTallies(records.map((record) => record.tallies)),
        }),
        // Öğrenciyi tanıtabilecek hiçbir şey gönderilmez.
        credentials: "omit",
      });
      body = response.ok ? await response.json() : null;
    } catch {
      body = null;
    }
    // Yanıt beklenirken bilgiler silindiyse ya da yeniden istendiyse eski yanıt gösterilmez.
    if (turn !== request) return;
    status.hidden = true;
    if (!isGuidanceTotalResponse(body)) {
      error.hidden = false;
      renderExams(records, {});
      return;
    }
    renderGuidance(report, body.html, store);
    renderExams(records, body.exams);
  };

  find<HTMLButtonElement>("[data-guidance-retry]")?.addEventListener("click", () => void load());

  const clearAll = () => {
    write(store, GUIDANCE_STORE_KEY, null);
    write(store, GUIDANCE_DONE_KEY, null);
    void load();
    // Düğme gizlendi: odak boş durumdaki bağlantıya geçer.
    empty.querySelector<HTMLElement>("a")?.focus();
  };
  clear?.addEventListener("click", () => {
    if (dialog && typeof dialog.showModal === "function") dialog.showModal();
    else if (window.confirm(clear.textContent ?? "")) clearAll();
  });
  find<HTMLButtonElement>("[data-guidance-confirm-back]")?.addEventListener("click", () => dialog?.close());
  find<HTMLButtonElement>("[data-guidance-confirm-clear]")?.addEventListener("click", () => {
    dialog?.close();
    clearAll();
  });

  // Sayfa açıkken başka sekmede bir deneme bitirildiyse ya da geri düğmesiyle eski hâli geldiyse yenilenir.
  window.addEventListener("storage", (event) => {
    if (event.key === GUIDANCE_STORE_KEY) void load();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void load();
  });
  void load();
}
