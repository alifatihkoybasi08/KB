// Soru durumlarının öğrenciye gösterilen adları. Sunucu (takip sayfası) ve tarayıcı (Sorularım) ortak kullanır.
export type QuestionStatus = "pending" | "published" | "private" | "rejected" | "spam";

export const QUESTION_STATUSES: readonly QuestionStatus[] = ["pending", "published", "private", "rejected", "spam"];

export const STATUS_LABELS: Record<QuestionStatus, string> = {
  pending: "Cevap bekliyor",
  published: "Cevaplandı · sitede yayında",
  private: "Cevaplandı · yalnız sana",
  rejected: "Cevaplanmadı",
  spam: "Kaldırıldı",
};

/** Yönetim panelindeki kısa adlar. */
export const STATUS_ADMIN_LABELS: Record<QuestionStatus, string> = {
  pending: "Bekliyor",
  published: "Yayında",
  private: "Özel cevap",
  rejected: "Reddedildi",
  spam: "İstenmeyen",
};

export function isQuestionStatus(value: unknown): value is QuestionStatus {
  return typeof value === "string" && (QUESTION_STATUSES as readonly string[]).includes(value);
}
