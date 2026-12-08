// Form alanı sınırları. Sunucu doğrulaması ve tarayıcıdaki maxlength/uyarılar aynı değerleri kullanır.
export const LIMITS = {
  question: {
    bodyMin: 10,
    bodyMax: 2000,
    nicknameMin: 2,
    nicknameMax: 30,
    bookPageMax: 60,
    imagesMax: 3,
    /** Tek bir fotoğrafın sunucuya gelebileceği en büyük boyut (tarayıcı küçültmeden gönderirse). */
    imageMaxBytes: 10 * 1024 * 1024,
    /** Tarayıcıda yeniden kodlanan fotoğrafın uzun kenarı (piksel). */
    clientMaxEdge: 2000,
  },
  answer: {
    bodyMax: 10_000,
    imagesMax: 3,
    rejectionMax: 500,
  },
  contact: {
    nameMin: 2,
    nameMax: 100,
    phoneMax: 30,
    messageMin: 10,
    messageMax: 5000,
  },
  /** Soru oyları: aynı ağdan (IP) 24 saatte verilebilecek en çok oy. Okul ve yurt gibi ortak ağlar düşünülerek geniş tutuldu. */
  votes: {
    perIpPerQuestionPerDay: 20,
    perIpPerDay: 300,
  },
  emailMax: 254,
  /** Bir formun doldurulması için tanınan en kısa ve en uzun süre (saniye). */
  formMinSeconds: 3,
  formMaxSeconds: 6 * 60 * 60,
} as const;

/** KVKK aydınlatma metni sürümü: metin değiştiğinde artırılır ve her kayıtta saklanır. */
export const CONSENT_VERSION = "2026-12-08";
