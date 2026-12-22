// Form alanı sınırları. Sunucu doğrulaması ve tarayıcıdaki maxlength/uyarılar aynı değerleri kullanır.

/** Bir sorunun en uzun metni (karakter). Yorumun sınırı bundan türetilir. */
const QUESTION_BODY_MAX = 2000;

export const LIMITS = {
  question: {
    bodyMin: 10,
    bodyMax: QUESTION_BODY_MAX,
    nicknameMin: 2,
    nicknameMax: 30,
    bookPageMax: 60,
    imagesMax: 3,
    /** Tek bir fotoğrafın sunucuya gelebileceği en büyük boyut (tarayıcı küçültmeden gönderirse). */
    imageMaxBytes: 10 * 1024 * 1024,
    /** Tarayıcıda yeniden kodlanan fotoğrafın uzun kenarı (piksel). */
    clientMaxEdge: 2000,
  },
  /**
   * Panelden yüklenen fotoğraf ve kapakların uzun kenarı (piksel): görsel yüklenmeden önce tarayıcıda küçültülür. Ana
   * sayfadaki fotoğraf en çok 402 piksel yüksekliğinde (telefon, 3 kat yoğunluk: 1206) ya da 529 (bilgisayar, 2 kat: 1058)
   * çizilir.
   */
  panelImageMaxEdge: 1400,
  answer: {
    bodyMax: 10_000,
    imagesMax: 3,
    rejectionMax: 500,
  },
  /**
   * Cevaplara yorum ve yorumlara cevap. Depo sahibinin kararları (13 Aralık 2026): bir yorum en çok sorunun yarısı
   * kadar uzun olabilir ve en çok bir fotoğraf eklenir. Göç 0010'daki CHECK ile aynı (1000 karakter).
   */
  comment: {
    bodyMin: 2,
    bodyMax: QUESTION_BODY_MAX / 2,
    nicknameMin: 2,
    nicknameMax: 30,
    imagesMax: 1,
    /** Onay bekleyen (gönderildiği günden) ve yayınlanmayan (karardan) yorumlar bu kadar gün sonra silinir; KVKK metni bölüm 6. */
    retentionDays: 90,
  },
  contact: {
    nameMin: 2,
    nameMax: 100,
    phoneMax: 30,
    messageMin: 10,
    messageMax: 5000,
  },
  /**
   * Soru oyları (src/services/votes.ts). perIp…: aynı ağdan (IP) 24 saatte verilebilecek en çok yeni oy. actions…: bir
   * günde (UTC) yapılabilecek en çok oy işlemi (oy vermek, değiştirmek, geri almak); her işlem birkaç satır yazar,
   * site sınırı veritabanının günlük yazma hakkını sitenin geri kalanına bırakır. Okul ve yurt gibi ortak ağlar
   * düşünülerek geniş tutuldu.
   */
  votes: {
    perIpPerQuestionPerDay: 20,
    perIpPerDay: 300,
    actionsPerDevicePerDay: 100,
    actionsPerIpPerDay: 600,
    actionsPerDay: 3000,
  },
  /**
   * Canlı sohbet (src/chat/room.ts). Cihaz: rastgele cihaz çerezinin özeti (bir tarayıcı); bağlantı: tek bir
   * WebSocket (bir sekme). Yavaş mod bunlardan ayrıdır ve her yayın için panelden ayarlanır.
   */
  chat: {
    nicknameMin: 2,
    nicknameMax: 24,
    messageMax: 300,
    /** Bir cihazın bir dakikada gönderebileceği en çok mesaj (yavaş mod kapalı olsa da). */
    perDevicePerMinute: 6,
    /** Bir cihazın aynı yayının sohbetine açabileceği en çok bağlantı (sekme). */
    connectionsPerDevice: 5,
    /**
     * Aynı ağdan (IP) bir yayının sohbetine açılabilecek en çok bağlantı: ilk değer ve panelde yazılabilecek en az ve en
     * çok (Ayarlar → Canlı sohbet). Okul, yurt ve mobil operatör ağları paylaşımlı olduğu için geniş tutuldu; yalnız tek
     * bir makineden açılan bağlantı selini durdurur.
     */
    connectionsPerIp: 100,
    connectionsPerIpMin: 20,
    connectionsPerIpMax: 500,
    /** Bir bağlantıdan 10 saniyede gelebilecek en çok çerçeve; aşılırsa bağlantı kapatılır. */
    framesPer10s: 20,
    /** Tarayıcıdan gelen bir çerçevenin en büyük boyutu (karakter). */
    frameMax: 4096,
    /** Bağlanınca gönderilen son mesaj sayısı (bağlantı kopup geri gelince kaçırılanlar da bunlardan gelir). */
    history: 50,
    /** Onay kuyruğunda bekleyebilecek en çok mesaj; kuyruk doluyken yeni mesaj kabul edilmez. */
    queueMax: 300,
    /** Bir cihazın onay kuyruğunda aynı anda bekleyebilecek en çok mesajı: tek kişi kuyruğu dolduramaz. */
    pendingPerDevice: 3,
    /** Sohbet biletinin geçerlilik süresi: Turnstile doğrulamasından sonra bu süre içinde kullanılmalı. */
    ticketMs: 5 * 60 * 1000,
    /**
     * Sohbet odası bir çağrıda en çok bu kadar bağlantıya gönderir; fazlası odanın kendine yaptığı sonraki
     * çağrılarla gider. Böylece çağrı başına işlemci süresi izleyici sayısıyla büyümez (ücretsiz planda çağrı
     * başına sınır 10 ms'dir; yük testinde 1000 bağlantıya gönderim yerelde yaklaşık 7 ms sürdü).
     */
    fanoutPerCall: 400,
  },
  emailMax: 254,
  /** Bir formun doldurulması için tanınan en kısa ve en uzun süre (saniye). */
  formMinSeconds: 3,
  formMaxSeconds: 6 * 60 * 60,
} as const;

/** KVKK aydınlatma metni sürümü: metin değiştiğinde artırılır ve her kayıtta saklanır. */
export const CONSENT_VERSION = "2026-12-22";
