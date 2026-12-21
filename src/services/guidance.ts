// Rehberlik analizi: sayılar (gizli kategori başına doğru, yanlış, boş) -> öğrenciye gösterilecek rapor. Sınavın
// sonucunda (tek deneme) ve toplam sayfasında (bütün denemeler) aynı kurallar çalışır. Hiçbir şey yazılmaz ve
// saklanmaz.
//
// Önerilerin kuralı (Rehberlik → Kurallar ve yazılar, "Ana konunun notu ve önerileri"):
//   * empty: gizli kategorinin kendi notu yoksa ana konunun notu, kendi önerisi yoksa ana konunun önerileri kullanılır.
//   * always: kategorinin kendi notundan ve önerilerinden sonra ana konununkiler de gelir.
//   * never: yalnız kategorinin kendi notu ve önerileri.
// Ana konunun notu ve önerileri raporda bir kez, onları kullanan ilk konuda yazar; aynı ana konunun sonraki konularında
// "yukarıda" denir. Öneriler önce öne çıkan konulara dağıtılır, sonra ötekilere.
import { type GuidanceData, type GuidanceItemRow, type GuidanceTopicRow, loadGuidance } from "../data/guidance.ts";
import { formatDuration } from "../lib/format.ts";
import { type Settings, settingsFromRows } from "../lib/settings.ts";
import {
  type GuidanceGroupRow,
  type GuidanceKind,
  type GuidanceRow,
  type GuidanceState,
  type GuidanceTally,
  type GuidanceTopicRef,
  guidanceItemKey,
  rankGuidance,
  tallyQuestions,
} from "../shared/guidance.ts";
import { notePath } from "../shared/notes.ts";
import { bookPath, videoPath } from "../shared/paths.ts";
import { type QuizMode, quizPath } from "../shared/quiz.ts";

export type GuidanceSettings = Settings["guidance"];

export interface GuidanceRecommendation {
  /** "Tamamladım" işaretinin adı (guidanceItemKey). */
  key: string;
  kind: GuidanceKind;
  /** Alıştırma mı deneme sınavı mı (yalnız kind = quiz). */
  mode: QuizMode | null;
  title: string;
  href: string;
  /** Site dışındaki adres: yeni sekmede açılır. */
  external: boolean;
  /** Videonun süresi ("34 dk"); öteki türlerde boş. */
  detail: string;
  /** Hocanın öneriye yazdığı kısa not. */
  note: string;
}

/** Sınavda eksik yapılan bir soru: numarası sınavdaki sırasıdır. */
export interface GuidanceQuestion {
  id: number;
  number: number;
}

export interface GuidanceEntry extends GuidanceRow {
  /** Notlar (Markdown): kategorinin ve kurala göre ana konunun notu. */
  advice: string[];
  items: GuidanceRecommendation[];
  /** Ana konunun önerileri raporda daha önce, aynı ana konunun başka bir konusunda yazıldı. */
  above: boolean;
  /** Bu kategoride yanlış yapılan ve (kurala göre) boş bırakılan sorular; toplam analizde boş. */
  questions: GuidanceQuestion[];
}

export interface GuidanceReport {
  focus: GuidanceEntry[];
  rest: GuidanceEntry[];
  strong: GuidanceRow[];
  groups: GuidanceGroupRow[];
  weakest: GuidanceGroupRow | null;
}

/** Sınavdaki bir soru: gizli kategorisi (yoksa null) ve cevabın durumu (değerlendirilmeyen soruda null). */
export interface GuidanceExamQuestion {
  id: number;
  topicId: number | null;
  state: GuidanceState | null;
}

function itemHref(item: GuidanceItemRow): string {
  switch (item.kind) {
    case "note":
      return notePath(item.slug);
    case "video":
      return videoPath(item.slug);
    case "book":
      return bookPath(item.slug);
    case "quiz":
      return quizPath(item.slug);
    case "link":
      return item.url;
  }
}

export function recommendation(item: GuidanceItemRow): GuidanceRecommendation {
  const href = itemHref(item);
  return {
    key: guidanceItemKey(item.kind, item.target_id),
    kind: item.kind,
    mode: item.quiz_mode,
    title: item.title,
    href,
    external: !href.startsWith("/"),
    detail: item.kind === "video" ? formatDuration(item.duration_seconds) : "",
    note: item.note,
  };
}

function topicRefs(rows: readonly GuidanceTopicRow[]): Map<number, GuidanceTopicRef> {
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        sort: row.sort_order,
        group: { id: row.group_id, name: row.group_name, sort: row.group_sort },
      },
    ]),
  );
}

export interface GuidanceReportOptions {
  /** Sınavın soruları, sınavdaki sırayla (soru numaraları için). */
  questions?: readonly GuidanceExamQuestion[];
  /** Çözülen denemenin kısa adı: aynı deneme kendisine öneri olarak yazılmaz. */
  examSlug?: string;
}

/** Sayılardan rapor; sayıların hiçbiri sitedeki bir gizli kategoriye ait değilse null. */
export function guidanceReport(
  settings: GuidanceSettings,
  data: Pick<GuidanceData, "topics" | "items">,
  tallies: readonly GuidanceTally[],
  options: GuidanceReportOptions = {},
): GuidanceReport | null {
  const ranking = rankGuidance(tallies, topicRefs(data.topics), settings);
  if (ranking.groups.length === 0) return null;

  const topicRows = new Map(data.topics.map((row) => [row.id, row]));
  const usable = data.items.filter(
    (item) => item.visible === 1 && !(item.kind === "quiz" && item.slug === options.examSlug),
  );
  const missing = new Map<number, GuidanceQuestion[]>();
  for (const [index, question] of (options.questions ?? []).entries()) {
    const counts = question.state === "wrong" || (question.state === "blank" && settings.countBlank);
    if (question.topicId === null || !counts) continue;
    const list = missing.get(question.topicId) ?? [];
    list.push({ id: question.id, number: index + 1 });
    missing.set(question.topicId, list);
  }

  // Ana konunun notu ve önerileri raporda bir kez yazar.
  const shown = new Set<number>();
  const entry = (row: GuidanceRow): GuidanceEntry => {
    const topic = topicRows.get(row.topic.id);
    const group = row.topic.group.id;
    const ownItems = usable.filter((item) => item.topic_id === row.topic.id).map(recommendation);
    const ownAdvice = topic?.advice_md.trim() ?? "";
    const groupItems = usable.filter((item) => item.group_id === group).map(recommendation);
    const groupAdvice = topic?.group_advice_md.trim() ?? "";

    const always = settings.groupItems === "always";
    const useItems = groupItems.length > 0 && (always || (settings.groupItems === "empty" && ownItems.length === 0));
    const useAdvice = groupAdvice !== "" && (always || (settings.groupItems === "empty" && ownAdvice === ""));
    const repeated = shown.has(group);
    if (useItems || useAdvice) shown.add(group);

    const seen = new Set<string>();
    const items = [...ownItems, ...(useItems && !repeated ? groupItems : [])]
      .filter((item) => !seen.has(item.key) && seen.add(item.key))
      .slice(0, settings.itemsPerTopic);
    const advice = [ownAdvice, useAdvice && !repeated ? groupAdvice : ""].filter(Boolean);
    return {
      ...row,
      advice,
      items,
      above: repeated && (useItems || useAdvice) && items.length === 0 && advice.length === 0,
      questions: missing.get(row.topic.id) ?? [],
    };
  };

  return {
    focus: ranking.focus.map(entry),
    rest: ranking.rest.map(entry),
    strong: ranking.strong,
    groups: ranking.groups,
    weakest: ranking.weakest,
  };
}

export interface GuidanceAnalysis {
  settings: GuidanceSettings;
  report: GuidanceReport;
  /** Rapordaki sayılar: öğrencinin tarayıcısı toplam analiz için saklar. */
  tallies: GuidanceTally[];
}

/** Sayıların analizi; modül kapalıysa ya da sayılar sitedeki hiçbir gizli kategoriye ait değilse rapor null. */
export async function analyze(
  db: D1Database,
  tallies: readonly GuidanceTally[],
  options: GuidanceReportOptions = {},
): Promise<{ settings: GuidanceSettings; report: GuidanceReport | null }> {
  const data = await loadGuidance(
    db,
    tallies.map(([topic]) => topic),
  );
  const settings = settingsFromRows(data.settingsRows).guidance;
  return { settings, report: settings.enabled ? guidanceReport(settings, data, tallies, options) : null };
}

/**
 * Bitirilen sınavın analizi; analiz yoksa (sınavda ya da sitede kapalı, hiçbir sorunun gizli kategorisi yok) null.
 * Analiz kurulamazsa (veritabanı hatası) da null döner: öğrenci sınavının sonucunu her durumda görür.
 */
export async function analyzeExam(
  db: D1Database,
  examSlug: string,
  questions: readonly GuidanceExamQuestion[] | null,
): Promise<GuidanceAnalysis | null> {
  const tallies = tallyQuestions(questions ?? []);
  if (!questions || tallies.length === 0) return null;
  try {
    const { settings, report } = await analyze(db, tallies, { questions, examSlug });
    return report ? { settings, report, tallies } : null;
  } catch (error) {
    console.error(JSON.stringify({ msg: "guidance_failed", slug: examSlug, error: String(error) }));
    return null;
  }
}
