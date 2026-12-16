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

/**
 * Yorumların (Soru-Cevap'ta cevaplara yorum ve yorumlara cevap) durumları. Yorum yönetici onayından sonra yayınlanır.
 * Ziyaretçiye gösterilen adlar takip sayfasında ve "Sorularım"da, kısa adlar panelde kullanılır.
 */
export type CommentStatus = "pending" | "published" | "rejected";

export const COMMENT_STATUSES: readonly CommentStatus[] = ["pending", "published", "rejected"];

export const COMMENT_STATUS_LABELS: Record<CommentStatus, string> = {
  pending: "Onay bekliyor",
  published: "Yayında",
  rejected: "Yayınlanmadı",
};

export const COMMENT_ADMIN_LABELS: Record<CommentStatus, string> = {
  pending: "Bekliyor",
  published: "Yayında",
  rejected: "Yayınlanmadı",
};

export function isCommentStatus(value: unknown): value is CommentStatus {
  return typeof value === "string" && (COMMENT_STATUSES as readonly string[]).includes(value);
}
