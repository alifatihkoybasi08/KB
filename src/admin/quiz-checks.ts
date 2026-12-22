// Kendini Dene kayıtlarının panelde kaydedilirken veritabanına bakan denetimleri (src/admin/resources.ts):
//
//   * Deneme sınavında yayınlanan sorunun açıklaması ve (sınavın sonunda rehberlik analizi çıkıyorsa) gizli kategorisi
//     olmalıdır; eksik soru taslak olarak kaydedilir. Alıştırmada ikisi de isteğe bağlıdır.
//   * Alıştırma deneme sınavına çevrilirken ya da sınavın analizi açılırken aynı kural yayındaki sorularına bakar.
//     Sonucu ziyaretçiye hiç gösterilmeyen sınavda (reveal = none) analiz de çıkmaz, gizli kategori aranmaz.
//   * Ortak metin ve soruları aynı kategoridedir: metnin kategorisi değişince soruları da taşınır (saveResource).
import { loadSettings } from "../lib/settings.ts";
import { GUIDANCE_SLUG } from "../shared/guidance.ts";

type Columns = Record<string, string | number | null>;
type Errors = Record<string, string>;

const columnText = (columns: Columns, name: string): string => {
  const value = columns[name];
  return typeof value === "string" ? value.trim() : "";
};

interface CategoryRow {
  name: string;
  default_prompt: string;
  mode: string;
  reveal: string;
  show_guidance: number;
}

function categoryRow(db: D1Database, id: string | number | null | undefined): Promise<CategoryRow | null> {
  return db
    .prepare("SELECT name, default_prompt, mode, reveal, show_guidance FROM quiz_categories WHERE id = ?")
    .bind(id ?? null)
    .first<CategoryRow>();
}

/** Kategorinin sonunda analiz çıkar mı (sitenin genel ayarı ayrıca açık olmalıdır). */
export function hasGuidance(category: { mode?: unknown; reveal?: unknown; show_guidance?: unknown }): boolean {
  return category.mode === "exam" && category.show_guidance === 1 && category.reveal !== "none";
}

/** Bu sınavın sorularında gizli kategori aranır mı: sınavda ve sitede rehberlik analizi açıksa. */
async function topicRequired(db: D1Database, category: Parameters<typeof hasGuidance>[0]): Promise<boolean> {
  return hasGuidance(category) && (await loadSettings(db)).guidance.enabled;
}

/** Yayındaki sorulardan kaçının açıklaması, kaçının gizli kategorisi yok. */
async function examGaps(
  db: D1Database,
  column: "category_id" | "passage_id",
  id: number,
): Promise<{ explanation: number; topic: number }> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(trim(explanation_md) = ''), 0) AS explanation,
              COALESCE(SUM(guidance_topic_id IS NULL), 0) AS topic
         FROM quiz_questions WHERE status = 'published' AND ${column} = ?`,
    )
    .bind(id)
    .first<{ explanation: number; topic: number }>();
  return { explanation: Number(row?.explanation ?? 0), topic: Number(row?.topic ?? 0) };
}

/** "yayındaki 3 sorunun gizli kategorisi, 2 sorunun açıklaması eksik"; eksik yoksa boş. */
function gapText(gaps: { explanation: number; topic: number }, topic: boolean): string {
  const parts: string[] = [];
  if (topic && gaps.topic > 0) parts.push(`${gaps.topic} sorunun gizli kategorisi`);
  if (gaps.explanation > 0) parts.push(`${gaps.explanation} sorunun açıklaması`);
  return parts.length > 0 ? `yayındaki ${parts.join(", ")} eksik. Önce bu soruları tamamlayın ya da taslak yapın.` : "";
}

export async function checkQuizQuestion(db: D1Database, columns: Columns): Promise<Errors> {
  const errors: Errors = {};
  const category = await categoryRow(db, columns.category_id);
  if (!category) return errors;
  // Soru metni boşsa kategorinin varsayılan soru metni görünür; o da boşsa ziyaretçi soruyu göremez.
  if (!columnText(columns, "prompt") && !category.default_prompt.trim()) {
    errors.prompt =
      "Bu kategorinin varsayılan soru metni boş. Soru metnini yazın ya da kategoriye bir varsayılan soru metni girin.";
  }
  if (typeof columns.passage_id === "number") {
    const passage = await db
      .prepare(
        "SELECT p.category_id, c.name FROM quiz_passages p JOIN quiz_categories c ON c.id = p.category_id WHERE p.id = ?",
      )
      .bind(columns.passage_id)
      .first<{ category_id: number; name: string }>();
    if (passage && passage.category_id !== columns.category_id) {
      errors.passage_id = `Bu metin “${passage.name}” kategorisinde. Sorunun kategorisindeki bir metni seçin ya da Ortak metinler bölümünde metnin kategorisini değiştirin (soruları da birlikte taşınır).`;
    }
  }
  if (category.mode === "exam" && columns.status === "published") {
    if (!columnText(columns, "explanation_md")) {
      errors.explanation_md =
        "Deneme sınavındaki soru açıklaması olmadan yayınlanmaz. Açıklamayı yazın ya da soruyu taslak olarak kaydedin.";
    }
    if (typeof columns.guidance_topic_id !== "number" && (await topicRequired(db, category))) {
      errors.guidance_topic_id =
        "Deneme sınavındaki soru gizli kategorisi olmadan yayınlanmaz: öğrencinin analizi buna göre çıkar. Bir kategori seçin ya da soruyu taslak olarak kaydedin.";
    }
  }
  return errors;
}

export async function checkQuizCategory(db: D1Database, columns: Columns, id: number | null): Promise<Errors> {
  const errors: Errors = {};
  if (columns.slug === GUIDANCE_SLUG) {
    errors.slug = `“${GUIDANCE_SLUG}” adresi öğrencinin toplam analiz sayfasınındır. Başka bir kısa ad yazın.`;
  }
  const before = id === null || columns.mode !== "exam" ? null : await categoryRow(db, id);
  if (id === null || !before) return errors;
  // Yalnız kuralı yeni getiren değişiklikte bakılır: kategorinin başka bir alanını düzeltmek engellenmez.
  const becomesExam = before.mode !== "exam";
  const opensGuidance = hasGuidance(columns) && !hasGuidance(before);
  if (!becomesExam && !opensGuidance) return errors;
  const topic = await topicRequired(db, columns);
  const gaps = await examGaps(db, "category_id", id);
  const text = gapText({ topic: gaps.topic, explanation: becomesExam ? gaps.explanation : 0 }, topic);
  if (text && becomesExam) errors.mode = `Kategori deneme sınavına çevrilemedi: ${text}`;
  // Analizi açan, işaret kutusu ya da sonucun yeniden gösterilmesi olabilir: hata değişen alanın altında yazar.
  else if (text) errors[before.show_guidance === 1 ? "reveal" : "show_guidance"] = `Analiz açılamadı: ${text}`;
  return errors;
}

export async function checkQuizPassage(
  db: D1Database,
  columns: Columns,
  image: { file: File | null; remove: boolean } | null,
  id: number | null,
): Promise<Errors> {
  const errors: Errors = {};
  const before =
    id === null
      ? null
      : await db
          .prepare("SELECT category_id, image_key FROM quiz_passages WHERE id = ?")
          .bind(id)
          .first<{ category_id: number; image_key: string | null }>();
  const hasImage = Boolean(image?.file) || (Boolean(before?.image_key) && !image?.remove);
  if (!columnText(columns, "body_md") && !hasImage) errors.body_md = "Metni yazın ya da bir görsel yükleyin.";

  if (id !== null && before && typeof columns.category_id === "number" && before.category_id !== columns.category_id) {
    const target = await categoryRow(db, columns.category_id);
    if (target?.mode === "exam") {
      const text = gapText(await examGaps(db, "passage_id", id), await topicRequired(db, target));
      if (text) errors.category_id = `Metin sorularıyla birlikte “${target.name}” denemesine taşınamadı: ${text}`;
    }
  }
  return errors;
}

/**
 * Boş bırakılan sıra numarası: sona eklenir. Kayıtlara hiç sıra verilmemişse (hepsi 0) 0 kalır: eklendikleri sırayla
 * dizilirler. scope: sıranın geçerli olduğu sütun (ör. sorunun kategorisi).
 */
export async function fillSortOrder(
  db: D1Database,
  columns: Columns,
  id: number | null,
  table: "quiz_questions" | "guidance_topics" | "guidance_groups" | "calendar_types",
  scope?: "category_id" | "group_id",
): Promise<void> {
  if (columns.sort_order !== null && columns.sort_order !== undefined) return;
  const row = await db
    .prepare(
      `SELECT MIN(sort_order) AS low, MAX(sort_order) AS high FROM ${table} WHERE id <> ?1${scope ? ` AND ${scope} = ?2` : ""}`,
    )
    .bind(id ?? 0, ...(scope ? [columns[scope] ?? null] : []))
    .first<{ low: number | null; high: number | null }>();
  const low = row?.low ?? 0;
  const high = row?.high ?? 0;
  columns.sort_order = low === 0 && high === 0 ? 0 : Math.min(high + 1, 1000);
}
