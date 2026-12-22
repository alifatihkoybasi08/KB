// Yönetim panelinden değiştirilebilen ayarlar ve sayfa metinleri. Değerler "settings" tablosunda JSON
// olarak durur; eksik ya da bozuk bir değer varsa koddaki varsayılan kullanılır (site hiçbir zaman
// ayar yüzünden açılmaz hale gelmez). Ayarların yapısı (hangi alanların olduğu) koddadır.
import { z } from "zod";
import { DEFAULT_KVKK_MD } from "../content/kvkk.ts";
import { CALENDAR_LIMITS } from "../shared/calendar.ts";
import { GUIDANCE_GROUP_ITEMS, GUIDANCE_ORDERS } from "../shared/guidance.ts";
import { LIMITS } from "../shared/limits.ts";
import { DEFAULT_THEME_ID, THEME_IDS } from "../shared/themes.ts";
import { MAX_CYCLE_MS } from "./animation.ts";

const text = (max: number) => z.string().max(max);

export const SETTINGS_SCHEMAS = {
  site: z.object({
    name: text(80).min(1),
    tagline: text(40),
    description: text(300),
    footerNote: text(300),
  }),
  home: z.object({
    heroTitle: text(120).min(1),
    heroBodyMd: text(4000),
    heroImageKey: text(200),
    heroImageAlt: text(200),
    booksTitle: text(80),
    booksIntro: text(400),
    quizBandTitle: text(80).min(1),
    quizBandText: text(400),
    quizBandButton: text(30).min(1),
    notesBandTitle: text(80).min(1),
    notesBandText: text(400),
    notesBandButton: text(30).min(1),
    videosBandTitle: text(80),
    videosBandText: text(600),
    questionsTitle: text(80),
  }),
  about: z.object({
    title: text(120).min(1),
    bodyMd: text(20_000),
    imageKey: text(200),
    imageAlt: text(200),
  }),
  ask: z.object({
    introMd: text(4000),
    afterSubmitMd: text(2000),
  }),
  contact: z.object({
    introMd: text(4000),
  }),
  kvkk: z.object({
    bodyMd: text(40_000),
    updatedOn: text(40),
  }),
  questions: z.object({
    open: z.boolean(),
    closedMessage: text(300),
    perDevicePerDay: z.number().int().min(1).max(50),
    perIpPerDay: z.number().int().min(1).max(500),
    /**
     * Ziyaretçi fotoğraflarına (soru ve yorum fotoğrafları birlikte) ayrılan depolama alanı ve bütün ziyaretçilerin bir
     * günde (UTC) yükleyebileceği fotoğraf (MB; src/lib/visitor-photos.ts). 0: fotoğraf alınmaz.
     */
    photoShareMb: z.number().int().min(0).max(8000),
    photoDailyMb: z.number().int().min(0).max(2000),
    notifyTeacher: z.boolean(),
    /** Soru kartlarında ve soru sayfasında sorunun sorulduğu gün görünsün mü (cevap tarihi her zaman görünür). */
    showAskedDate: z.boolean(),
  }),
  /** Cevaplara yorum (Soru-Cevap): formun açık olup olmadığı, günlük sınırlar ve hocaya e-posta. */
  comments: z.object({
    open: z.boolean(),
    closedMessage: text(300),
    perDevicePerDay: z.number().int().min(1).max(50),
    perIpPerDay: z.number().int().min(1).max(500),
    notifyTeacher: z.boolean(),
  }),
  contactForm: z.object({
    open: z.boolean(),
    perIpPerDay: z.number().int().min(1).max(100),
    notifyTeacher: z.boolean(),
  }),
  /** Canlı sohbetin çalışması (Ayarlar → Canlı sohbet). Yazıları "chat", modu yayının kaydındadır. */
  chatRoom: z.object({
    /** Aynı ağdan (IP) bir yayının sohbetine açılabilecek en çok bağlantı. */
    connectionsPerIp: z.number().int().min(LIMITS.chat.connectionsPerIpMin).max(LIMITS.chat.connectionsPerIpMax),
  }),
  moderation: z.object({
    /** Satır başına bir kelime; "+kök" ekli halleri de yakalar, "!kelime" yanlış alarmı düzeltir. */
    extraWords: z.array(text(60)).max(500),
  }),
  retention: z.object({
    unansweredQuestionDays: z.number().int().min(30).max(3650),
    contactMessageDays: z.number().int().min(30).max(3650),
  }),
  appearance: z.object({
    /** Sitenin renk teması (src/shared/themes.ts). Tanınmayan bir değer varsayılan temaya döner. */
    theme: z.enum(THEME_IDS),
    /** Üst bölümdeki logo: imza (src/assets/imza.svg) ya da site adı yazıyla. */
    signatureLogo: z.boolean(),
    /** Logonun solundaki animasyon görünsün mü. */
    mascot: z.boolean(),
    /** Panelden yüklenen animasyon (MEDIA anahtarı); boşsa sitenin kendi animasyonu (src/assets/maskot.webp). */
    mascotKey: text(200),
    /** Yüklenen animasyonun ilk karesi ("hareketi azalt" ayarı açık ziyaretçiler için); hareketsiz görselde boş. */
    mascotStillKey: text(200),
    /** Yüklenen animasyonun sayfa açılınca oynama süresi (ms; src/lib/animation.ts); hareketsiz görselde 0. */
    mascotPlayMs: z.number().int().min(0).max(MAX_CYCLE_MS),
    /** Sitenin bağlantısı paylaşılınca görünen görsel (MEDIA anahtarı); boşsa ana sayfadaki fotoğraf kullanılır. */
    shareImageKey: text(200),
  }),
  live: z.object({
    /** Yayın sayfasının üst başlığı; yayın yokken sayfanın başlığı. */
    title: text(60).min(1),
    countdownLabel: text(60).min(1),
    joinLabel: text(40).min(1),
    liveLabel: text(40).min(1),
    endedLabel: text(80).min(1),
    pageLinkLabel: text(60).min(1),
    introMd: text(2000),
    emptyMd: text(2000),
    pastLabel: text(80).min(1),
    /** Geçmiş yayınların kayıtlarının bulunduğu video serisi; 0: seri seçilmedi (Videolar sayfası). */
    pastSeriesId: z.number().int().min(0),
  }),
  chat: z.object({
    title: text(40).min(1),
    rulesTitle: text(60).min(1),
    rulesMd: text(2000),
    joinLabel: text(40).min(1),
    nicknameLabel: text(40).min(1),
    joinNoteMd: text(600),
    placeholder: text(60).min(1),
    sendLabel: text(30).min(1),
    emptyText: text(120).min(1),
    closedText: text(200).min(1),
    adminsText: text(200).min(1),
    approvalText: text(200).min(1),
    pendingLabel: text(40).min(1),
    rejectedLabel: text(60).min(1),
    blockedText: text(200).min(1),
    endedText: text(200).min(1),
    /** Yönetici mesajlarında görünen ad; izleyiciler bu adı ve benzerlerini takma ad olarak alamaz. */
    adminName: text(24).min(2),
    adminBadge: text(20).min(1),
  }),
  liveQuestion: z.object({
    /** Şıklı sorularda, sohbete katılmış izleyicilerin cevabı sohbette de görünsün (sohbetin moduna göre). */
    choicesInChat: z.boolean(),
    /** Soru kapanınca doğru şık izleyicilere gösterilsin (doğru şık belirtildiyse). */
    revealCorrect: z.boolean(),
    title: text(40).min(1),
    answeredText: text(120).min(1),
    closedText: text(120).min(1),
    correctLabel: text(30).min(1),
    mineLabel: text(30).min(1),
    totalLabel: text(40).min(1),
    /** Süreli soru setinde sorunun kapanmasına kalan sürenin yazısı (kartın başlığının yanında). */
    timerLabel: text(30).min(1),
    placeholder: text(60).min(1),
    sendLabel: text(30).min(1),
    joinText: text(200).min(1),
    privateText: text(200).min(1),
    chatLabel: text(30).min(1),
    hideLabel: text(20).min(1),
    showLabel: text(20).min(1),
  }),
  quiz: z.object({
    /** Kendini Dene sayfasının başlığı (menüdeki ad sitenin yapısıdır, değişmez). */
    title: text(60).min(1),
    introMd: text(2000),
    emptyText: text(200).min(1),
    questionCountLabel: text(30).min(1),
    startLabel: text(30).min(1),
    continueLabel: text(30).min(1),
    questionLabel: text(20).min(1),
    answerLabel: text(30).min(1),
    textPlaceholder: text(60).min(1),
    nextLabel: text(30).min(1),
    previousLabel: text(30).min(1),
    finishLabel: text(30).min(1),
    correctText: text(80).min(1),
    wrongText: text(80).min(1),
    receivedText: text(120).min(1),
    selfCheckText: text(200).min(1),
    correctLabel: text(30).min(1),
    mineLabel: text(30).min(1),
    totalLabel: text(40).min(1),
    correctRateLabel: text(40).min(1),
    explanationTitle: text(40).min(1),
    repeatText: text(200).min(1),
    // Sonuç (alıştırmanın ve deneme sınavının sonu)
    summaryTitle: text(60).min(1),
    correctCountLabel: text(20).min(1),
    wrongCountLabel: text(20).min(1),
    blankCountLabel: text(20).min(1),
    ungradedCountLabel: text(30).min(1),
    answeredLabel: text(60).min(1),
    unansweredLabel: text(40).min(1),
    restartLabel: text(30).min(1),
    allLabel: text(40).min(1),
    // Yalnız alıştırmanın sonunda: başarı yüzdesi, herkesin ortalaması ve yanlışların doğruları
    successLabel: text(40).min(1),
    averageLabel: text(40).min(1),
    averageNote: text(200),
    mistakesTitle: text(60).min(1),
    // Deneme sınavı
    examStartLabel: text(30).min(1),
    examIntroText: text(300),
    minutesLabel: text(20).min(1),
    penaltyText: text(120).min(1),
    timerLabel: text(30).min(1),
    finishExamLabel: text(30).min(1),
    clearLabel: text(30).min(1),
    confirmTitle: text(80).min(1),
    confirmText: text(200),
    blankWarningLabel: text(60).min(1),
    backLabel: text(30).min(1),
    timeUpText: text(120).min(1),
    answeredStateText: text(30).min(1),
    netLabel: text(20).min(1),
    reviewTitle: text(60).min(1),
    // Deneme sınavında sonucun zamanı
    resultsOnFinishText: text(120),
    resultsAtLabel: text(60).min(1),
    pendingTitle: text(60).min(1),
    pendingText: text(300),
    reopenText: text(200),
    resultLinkLabel: text(40).min(1),
    resultLinkNote: text(300),
    showResultLabel: text(30).min(1),
    /** Birkaç sorunun bağlı olduğu ortak metnin başlığı. */
    passageLabel: text(40).min(1),
  }),
  /** Rehberlik: deneme sınavından sonraki analiz ve bütün denemelerin toplamı (Rehberlik → Kurallar ve yazılar). */
  guidance: z.object({
    enabled: z.boolean(),
    // Kurallar
    focusCount: z.number().int().min(1).max(10),
    focusMin: z.number().int().min(1).max(20),
    order: z.enum(GUIDANCE_ORDERS),
    countBlank: z.boolean(),
    itemsPerTopic: z.number().int().min(1).max(20),
    groupItems: z.enum(GUIDANCE_GROUP_ITEMS),
    showQuestions: z.boolean(),
    showStrong: z.boolean(),
    showGroups: z.boolean(),
    checklist: z.boolean(),
    totalEnabled: z.boolean(),
    // Analizin yazıları
    /** Sınavın girişinde, sonunda analiz çıkacağını söyleyen cümle. */
    examNoteText: text(200),
    title: text(60).min(1),
    introText: text(300),
    weakestLabel: text(80).min(1),
    restTitle: text(60).min(1),
    strongTitle: text(60).min(1),
    groupsTitle: text(60).min(1),
    perfectText: text(200).min(1),
    noItemsText: text(300),
    sameItemsText: text(160).min(1),
    inQuestionsLabel: text(20).min(1),
    correctLabel: text(20).min(1),
    wrongLabel: text(20).min(1),
    blankLabel: text(20).min(1),
    questionsLabel: text(30).min(1),
    doneLabel: text(30).min(1),
    // Önerilerin türleri
    noteKindLabel: text(30).min(1),
    videoKindLabel: text(30).min(1),
    quizKindLabel: text(30).min(1),
    examKindLabel: text(30).min(1),
    bookKindLabel: text(30).min(1),
    linkKindLabel: text(30).min(1),
    // Toplam analiz
    totalLinkLabel: text(60).min(1),
    bandText: text(200),
    totalTitle: text(60).min(1),
    totalIntroMd: text(2000),
    focusTitle: text(60).min(1),
    examsTitle: text(60).min(1),
    emptyText: text(300).min(1),
    emptyButton: text(40).min(1),
    privacyText: text(300).min(1),
    clearLabel: text(40).min(1),
    clearConfirmText: text(200).min(1),
    cancelLabel: text(30).min(1),
    loadingText: text(100).min(1),
    errorText: text(200).min(1),
    retryLabel: text(30).min(1),
  }),
  /** Soru-Cevap kartlarındaki ve soru sayfasındaki yazılar. */
  qa: z.object({
    /** Kartta fotoğraflı sorunun etiketi. */
    photoLabel: text(30).min(1),
    /** Kartın cevap satırındaki cevap türleri. */
    answeredLabel: text(40).min(1),
    audioAnsweredLabel: text(40).min(1),
    videoAnsweredLabel: text(40).min(1),
    /** Soru sayfasında cevabın ses kaydının ve videosunun başlığı. */
    audioLabel: text(40).min(1),
    videoLabel: text(40).min(1),
    /** Soru sayfasındaki yorumlar bölümü (cevaplara yorum). */
    commentsTitle: text(60).min(1),
    commentsIntro: text(300),
    commentsEmpty: text(200).min(1),
    commentButton: text(30).min(1),
    replyButton: text(30).min(1),
    /** Yorum formunun üstündeki açıklama ve yorum gönderildikten sonraki mesaj. */
    commentFormMd: text(2000),
    commentAfterSubmitMd: text(2000),
  }),
  notes: z.object({
    /** Ders notları sayfasının başlığı (menüdeki ad sitenin yapısıdır, değişmez). */
    title: text(60).min(1),
    introMd: text(2000),
    contentsTitle: text(60).min(1),
    /** Açıkken İçindekiler'de her notun altında kısa açıklaması da görünür. */
    contentsSummaries: z.boolean(),
    emptyText: text(200).min(1),
    previousLabel: text(30).min(1),
    nextLabel: text(30).min(1),
    pageLabel: text(20).min(1),
    plainLabel: text(30).min(1),
    handLabel: text(30).min(1),
    printText: text(200).min(1),
    /** Kapalıyken ders notu sayfaları arama motorlarına kapalıdır ve site haritasında yer almaz. */
    indexable: z.boolean(),
  }),
  calendar: z.object({
    /** Takvim sayfasının başlığı, üstündeki yazı ve kayıt olmayan ayda (ve yılda) görünen yazı. */
    title: text(60).min(1),
    introMd: text(2000),
    emptyText: text(200).min(1),
    /** Ana sayfadaki bölüm: açık mı, yazıları ve listelenen kayıt sayısı. Bugünden sonra kayıt yokken hiç görünmez. */
    showOnHome: z.boolean(),
    homeTitle: text(60).min(1),
    homeText: text(300),
    homeCount: z.number().int().min(CALENDAR_LIMITS.homeItemsMin).max(CALENDAR_LIMITS.homeItemsMax),
  }),
} as const;

export type SettingsKey = keyof typeof SETTINGS_SCHEMAS;
export type Settings = { [K in SettingsKey]: z.infer<(typeof SETTINGS_SCHEMAS)[K]> };

/** Sohbet odasının okuduğu ayarlar (src/chat/room.ts). Panelde değişince açık odalar uyarılır, yenisini hemen okur. */
export const CHAT_ROOM_SETTINGS: readonly SettingsKey[] = ["moderation", "liveQuestion", "chatRoom"];

export const DEFAULT_SETTINGS: Settings = {
  site: {
    name: "Kadir Başar",
    tagline: "Türkçe · ALES · DGS",
    description:
      "Türkçe öğretmeni Kadir Başar'ın sitesi: ALES ve DGS Türkçe kitapları, ders videoları ve öğrencilerin sorularına verilen cevaplar.",
    footerNote: "Sorularınız ve önerileriniz için her zaman buradayım.",
  },
  home: {
    heroTitle: "Merhaba! Ben Kadir Başar",
    heroBodyMd: [
      "Türkçe öğretmeniyim. Yıllardır ALES ve DGS'ye hazırlanan öğrencilerle sözcükten paragrafa, sözel mantıktan soru çözümüne kadar Türkçenin her adımında birlikte çalışıyorum.",
      "Benim Hocam Yayınları'ndan çıkan kitaplarımda ve YouTube'daki ücretsiz ders serilerimde anlattığım her konuyu, sınavda karşınıza çıkacak soru tipleriyle birlikte ele alıyorum.",
      "Takıldığınız bir soru olursa buradan sorabilirsiniz; cevabını sizinle ve sizin gibi hazırlanan herkesle paylaşırım.",
    ].join("\n\n"),
    heroImageKey: "",
    heroImageAlt: "Kadir Başar",
    booksTitle: "Kitaplarım",
    booksIntro: "Konu anlatımı, soru bankası ve deneme: hepsi ÖSYM'nin soru tarzına göre hazırlandı.",
    quizBandTitle: "Yazım yanlışını bulabilir misin?",
    quizBandText:
      "Tabelalar, broşürler, ilanlar: günlük hayatta karşına çıkan yazım yanlışlarını yakala. Her sorudan sonra doğru cevabı ve açıklamasını gör.",
    quizBandButton: "Kendini Dene",
    notesBandTitle: "Ders notlarım",
    notesBandText:
      "Derste tuttuğum notları defterimden olduğu gibi paylaşıyorum: konu özetleri, tablolar ve örneklerle sayfa sayfa.",
    notesBandButton: "Ders Notları",
    videosBandTitle: "Derslerim",
    videosBandText:
      "ALES ve DGS Türkçe konularını baştan sona anlattığım ücretsiz ders serileri: sözcükte anlamdan sözel mantığa, her konu soru çözümüyle birlikte.",
    questionsTitle: "Son cevaplanan sorular",
  },
  about: {
    title: "Hakkımda",
    bodyMd: [
      "Türkçe öğretmeniyim ve uzun süredir lisansüstü ve dikey geçiş sınavlarına, özellikle **ALES** ve **DGS**'ye hazırlanan öğrencilere Türkçe dersi veriyorum.",
      "Derslerimde Türkçeyi ezberlenecek kurallar yığını olarak değil, okuduğunu doğru anlama becerisi olarak ele alıyorum: sözcükte ve cümlede anlam, paragraf ve sözel mantık konularını, ÖSYM'nin soru tarzını çözümleyerek anlatıyorum.",
      "## Kitaplarım",
      "Benim Hocam Yayınları'ndan çıkan ALES ve DGS Türkçe kitaplarımı; video ders notları, soru bankaları ve denemelerle konu anlatımından sınav provasına kadar her aşamada işinize yarayacak biçimde hazırladım.",
      "## Videolarım",
      "Benim Hocam YouTube kanalındaki ALES-DGS Türkçe serilerinde bütün konuları, konu anlatımı ve soru çözümüyle birlikte ücretsiz olarak izleyebilirsiniz.",
    ].join("\n\n"),
    imageKey: "",
    imageAlt: "Kadir Başar",
  },
  ask: {
    introMd:
      "Takıldığınız soruyu yazın, isterseniz fotoğrafını ekleyin. Üye olmanız gerekmez. Sorunuzu cevapladığımda, gönderdikten sonra size verilen takip bağlantısından cevabı görebilirsiniz.",
    afterSubmitMd:
      "Sorunuz bana ulaştı. Cevapladığımda aşağıdaki takip bağlantısından görebilirsiniz. Sorunuz herkese yararlı olacaksa, adınız olmadan sitede de yayınlayabilirim.",
  },
  contact: {
    introMd:
      "Kitaplar, dersler, iş birlikleri ya da aklınıza takılan herhangi bir konu için bana bu formdan yazabilirsiniz. Ders konusundaki sorularınız için [Soru-Cevap](/soru-sor) bölümünü kullanmanız, cevabın herkese yararlı olmasını sağlar.",
  },
  kvkk: {
    bodyMd: DEFAULT_KVKK_MD,
    updatedOn: "22 Aralık 2026",
  },
  questions: {
    open: true,
    closedMessage: "Soru alımına kısa bir ara verdim. Lütfen daha sonra tekrar deneyin.",
    perDevicePerDay: 3,
    perIpPerDay: 10,
    photoShareMb: 2000,
    photoDailyMb: 200,
    notifyTeacher: true,
    showAskedDate: true,
  },
  comments: {
    open: true,
    closedMessage: "Yorum alımına kısa bir ara verdim. Lütfen daha sonra tekrar deneyin.",
    perDevicePerDay: 5,
    perIpPerDay: 30,
    notifyTeacher: true,
  },
  contactForm: {
    open: true,
    perIpPerDay: 5,
    notifyTeacher: true,
  },
  chatRoom: {
    connectionsPerIp: LIMITS.chat.connectionsPerIp,
  },
  moderation: {
    extraWords: [],
  },
  retention: {
    unansweredQuestionDays: 365,
    contactMessageDays: 730,
  },
  appearance: {
    theme: DEFAULT_THEME_ID,
    signatureLogo: true,
    mascot: true,
    mascotKey: "",
    mascotStillKey: "",
    mascotPlayMs: 0,
    shareImageKey: "",
  },
  live: {
    title: "Canlı yayın",
    countdownLabel: "Yayına Kalan Süre",
    joinLabel: "Canlı Yayına Gir",
    liveLabel: "Şu an canlı",
    endedLabel: "Yayın sona erdi.",
    pageLinkLabel: "Yayın sayfasına git",
    introMd: "",
    emptyMd:
      "Şu an planlanmış bir canlı yayın yok. Yeni bir yayın planlandığında burada ve ana sayfada geri sayımla duyurulur.",
    pastLabel: "Geçmiş yayınların kayıtları",
    pastSeriesId: 0,
  },
  chat: {
    title: "Sohbet",
    rulesTitle: "Sohbet kuralları",
    rulesMd: [
      "- Saygılı ol; hakaret, küfür ve kişisel saldırı içeren mesajlar silinir.",
      "- Bağlantı, e-posta adresi ya da telefon numarası paylaşma.",
      "- Kendinle ya da başkalarıyla ilgili kişisel bilgi yazma.",
      "- Konu dışı mesajlarla sohbeti doldurma; sorularını derse dair tut.",
      "- Kurallara uymayanlar sohbetten engellenebilir.",
    ].join("\n"),
    joinLabel: "Sohbete katıl",
    nicknameLabel: "Takma ad",
    joinNoteMd:
      "Takma adın ve mesajların yalnız bu sohbet için kullanılır ve en çok 24 saat saklanır. Ayrıntılar [KVKK Aydınlatma Metni](/kvkk)'nde.",
    placeholder: "Mesajını yaz",
    sendLabel: "Gönder",
    emptyText: "Henüz mesaj yok.",
    closedText: "Sohbet şu an kapalı.",
    adminsText: "Sohbete şu an yalnız yönetici yazabilir.",
    approvalText: "Mesajlar, yönetici onayladıktan sonra herkese görünür.",
    pendingLabel: "Onay bekliyor",
    rejectedLabel: "Onaylanmadı",
    blockedText: "Bu sohbette mesaj yazman engellendi.",
    endedText: "Yayın sona erdi; sohbet kapandı.",
    adminName: "Kadir Hoca",
    adminBadge: "Yönetici",
  },
  liveQuestion: {
    choicesInChat: false,
    revealCorrect: true,
    title: "Canlı soru",
    answeredText: "Cevabın alındı.",
    closedText: "Soru kapandı.",
    correctLabel: "Doğru cevap",
    mineLabel: "Senin cevabın",
    totalLabel: "Toplam cevap",
    timerLabel: "Kalan süre",
    placeholder: "Cevabını yaz",
    sendLabel: "Cevabı gönder",
    joinText: "Cevabın sohbette takma adınla görünür. Cevap yazmak için önce aşağıdan sohbete katıl.",
    privateText: "Bu soruya yazdığın cevabı yalnız yönetici görür.",
    chatLabel: "Soruya cevap",
    hideLabel: "Gizle",
    showLabel: "Göster",
  },
  quiz: {
    title: "Kendini Dene",
    introMd:
      "Günlük hayattan tabelalar, broşürler ve ilanlar. Her soruda doğru yazımı bulmaya çalış; cevabından sonra doğrusunu ve açıklamasını gör.",
    emptyText: "Henüz soru eklenmedi. Yakında burada olacak.",
    questionCountLabel: "soru",
    startLabel: "Başla",
    continueLabel: "Devam et",
    questionLabel: "Soru",
    answerLabel: "Cevapla",
    textPlaceholder: "Cevabını yaz",
    nextLabel: "Sonraki soru",
    previousLabel: "Önceki soru",
    finishLabel: "Sonucu gör",
    correctText: "Doğru!",
    wrongText: "Yanlış.",
    receivedText: "Cevabın alındı.",
    selfCheckText: "Cevabını aşağıdaki açıklamayla karşılaştır.",
    correctLabel: "Doğru cevap",
    mineLabel: "Senin cevabın",
    totalLabel: "Toplam cevap",
    correctRateLabel: "Doğru cevap oranı",
    explanationTitle: "Açıklama",
    repeatText: "Bu soruyu daha önce cevaplamıştın; istatistiğe ilk cevabın sayıldı.",
    summaryTitle: "Sonucun",
    correctCountLabel: "Doğru",
    wrongCountLabel: "Yanlış",
    blankCountLabel: "Boş",
    ungradedCountLabel: "Değerlendirilmeyen",
    answeredLabel: "cevaplanan soru",
    unansweredLabel: "Cevaplanmadı",
    restartLabel: "Baştan çöz",
    allLabel: "Bütün kategoriler",
    successLabel: "Senin başarın",
    averageLabel: "Herkesin ortalaması",
    averageNote: "Ortalama, bu soruları çözen herkesin ilk cevaplarından hesaplanır.",
    mistakesTitle: "Yanlışlarının doğruları",
    examStartLabel: "Sınava başla",
    examIntroText: "Sorular karışık sırayla gelir. İstediğin soruya dönüp cevabını değiştirebilirsin.",
    minutesLabel: "dakika",
    penaltyText: "4 yanlış 1 doğruyu götürür.",
    timerLabel: "Kalan süre",
    finishExamLabel: "Sınavı bitir",
    clearLabel: "Cevabı sil",
    confirmTitle: "Sınavı bitirmek istiyor musun?",
    confirmText: "Sınavı bitirince cevaplarını değiştiremezsin.",
    blankWarningLabel: "Boş bıraktığın soru",
    backLabel: "Sınava dön",
    timeUpText: "Süre doldu; cevapların gönderildi.",
    answeredStateText: "Cevaplandı",
    netLabel: "Net",
    reviewTitle: "Cevapların",
    resultsOnFinishText: "Cevapların ve sonucun sınavı bitirince görünür.",
    resultsAtLabel: "Sonuçların açıklanacağı zaman",
    pendingTitle: "Cevapların kaydedildi",
    pendingText: "Sonucun ve doğru cevaplar aşağıdaki zamanda açıklanacak.",
    reopenText: "O zaman bu sayfayı bu tarayıcıda yeniden aç; sonucun kendiliğinden görünür.",
    resultLinkLabel: "Sonuç bağlantın",
    resultLinkNote:
      "Sonucuna başka bir cihazdan bakmak için bu bağlantıyı bir yere kaydet. Bağlantıda cevapların var: paylaşırsan başkaları da görür.",
    showResultLabel: "Sonucu göster",
    passageLabel: "Metin",
  },
  guidance: {
    enabled: true,
    focusCount: 3,
    focusMin: 1,
    order: "balanced",
    countBlank: true,
    itemsPerTopic: 5,
    groupItems: "empty",
    showQuestions: true,
    showStrong: true,
    showGroups: true,
    checklist: true,
    totalEnabled: true,
    examNoteText: "Sınavın sonunda hangi konulara çalışman gerektiğini de görürsün.",
    title: "Rehberlik analizi",
    introText: "Önce bu konulara çalış. En çok zorlandığın konu en üstte.",
    weakestLabel: "En çok zorlandığın ana konu",
    restTitle: "Öteki konular",
    strongTitle: "İyi olduğun konular",
    groupsTitle: "Ana konulara göre",
    perfectText: "Hiçbir konuda eksiğin yok. Böyle devam et.",
    noItemsText: "Yanlışlarının açıklamalarını oku, sonra bu konuyu kaynak kitabından tekrar et.",
    sameItemsText: "Bu konunun önerileri yukarıda, aynı ana konunun altında.",
    inQuestionsLabel: "soruda",
    correctLabel: "doğru",
    wrongLabel: "yanlış",
    blankLabel: "boş",
    questionsLabel: "Sorular",
    doneLabel: "Tamamladım",
    noteKindLabel: "Ders notu",
    videoKindLabel: "Video",
    quizKindLabel: "Alıştırma",
    examKindLabel: "Deneme",
    bookKindLabel: "Kitap",
    linkKindLabel: "Bağlantı",
    totalLinkLabel: "Bütün denemelerinin analizi",
    bandText: "Çözdüğün denemelerde hangi konularda zorlandığını ve önce neye çalışman gerektiğini gör.",
    totalTitle: "Rehberlik",
    totalIntroMd:
      "Çözdüğün bütün denemelerin toplamı: hangi konularda zorlanıyorsun, önce neye çalışmalısın? Yeni bir deneme çözdükçe burası da değişir.",
    focusTitle: "En çok zorlandığın konular",
    examsTitle: "Hesaba katılan denemeler",
    emptyText: "Bu tarayıcıda bitirdiğin bir deneme yok. Bir deneme sınavını bitirince analizin burada toplanır.",
    emptyButton: "Denemelere git",
    privacyText:
      "Bu bilgiler yalnız bu tarayıcıda durur; sitede saklanmaz. Başka bir cihazda ya da tarayıcıda görünmez.",
    clearLabel: "Analiz bilgilerimi sil",
    clearConfirmText: "Bu tarayıcıdaki bütün analiz bilgilerin silinsin mi? Geri alınamaz.",
    cancelLabel: "Vazgeç",
    loadingText: "Analizin hazırlanıyor…",
    errorText: "Analizin şu an hazırlanamadı. Bağlantını denetleyip yeniden dene.",
    retryLabel: "Yeniden dene",
  },
  qa: {
    photoLabel: "Fotoğraflı",
    answeredLabel: "Cevaplandı",
    audioAnsweredLabel: "Sesli Cevaplandı",
    videoAnsweredLabel: "Videolu Cevaplandı",
    audioLabel: "Sesli anlatım",
    videoLabel: "Videolu anlatım",
    commentsTitle: "Yorumlar",
    commentsIntro: "Cevapla ilgili düşünceni ya da takıldığın yeri yazabilirsin. Yorumlar onaylandıktan sonra görünür.",
    commentsEmpty: "Henüz yorum yok.",
    commentButton: "Yorum yaz",
    replyButton: "Cevap yaz",
    commentFormMd:
      "Onayladığımda soru sayfasında görünür. Kendini ya da başkalarını tanıtan bilgiler (ad soyad, telefon, adres) yazma.",
    commentAfterSubmitMd:
      "Onayladığımda soru sayfasında görünecek. Durumunu ve sana yazılan cevapları aşağıdaki takip bağlantısından görebilirsin.",
  },
  notes: {
    title: "Ders Notları",
    introMd: "",
    contentsTitle: "İçindekiler",
    contentsSummaries: false,
    emptyText: "Henüz not eklenmedi. Yakında burada olacak.",
    previousLabel: "Önceki sayfa",
    nextLabel: "Sonraki sayfa",
    pageLabel: "Sayfa",
    plainLabel: "Düz yazı",
    handLabel: "El yazısı",
    printText: "Ders notları yazdırılamaz. Notları sitede okuyabilirsiniz.",
    indexable: true,
  },
  calendar: {
    title: "Takvim",
    introMd: "Denemeleri, canlı yayınları ve ders notlarını paylaşacağım günler.",
    emptyText: "Bu tarihler için planlanmış bir şey yok.",
    showOnHome: true,
    homeTitle: "Takvim",
    homeText: "Hangi gün deneme, canlı yayın ya da ders notu var? Planım burada.",
    homeCount: 4,
  },
};

export const SETTINGS_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingsKey[];

/** Bütün ayarları tek sorguda okur; her anahtar ayrı ayrı doğrulanır ve varsayılanla birleştirilir. */
export async function loadSettings(db: D1Database): Promise<Settings> {
  const rows = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  return settingsFromRows(rows.results);
}

export function settingsFromRows(rows: readonly { key: string; value: string }[]): Settings {
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const settings = structuredClone(DEFAULT_SETTINGS);
  for (const key of SETTINGS_KEYS) {
    const raw = stored.get(key);
    if (raw === undefined) continue;
    try {
      const merged = { ...DEFAULT_SETTINGS[key], ...JSON.parse(raw) };
      const parsed = SETTINGS_SCHEMAS[key].safeParse(merged);
      if (parsed.success) (settings as Record<SettingsKey, unknown>)[key] = parsed.data;
      else console.error(JSON.stringify({ msg: "settings_invalid", key, issues: parsed.error.issues.length }));
    } catch {
      console.error(JSON.stringify({ msg: "settings_unparseable", key }));
    }
  }
  return settings;
}

/**
 * Ayarı yazan sorgu. expectedUpdatedAt verilirse iyimser eşzamanlılık uygulanır: kayıt, form açıldıktan
 * sonra başka bir oturumda değiştirildiyse (ya da ilk kez oluşturulduysa) hiçbir satır değişmez
 * (meta.changes = 0). Boş dize "henüz hiç kaydedilmemiş" demektir.
 */
export function saveSettingStatement(
  db: D1Database,
  key: SettingsKey,
  value: unknown,
  actor: string,
  expectedUpdatedAt?: string,
  now: string = new Date().toISOString(),
): D1PreparedStatement {
  const parsed = SETTINGS_SCHEMAS[key].parse(value);
  const guard = expectedUpdatedAt === undefined ? "" : " WHERE settings.updated_at = ?";
  const statement = db.prepare(
    `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by${guard}`,
  );
  const params = [key, JSON.stringify(parsed), now, actor];
  return expectedUpdatedAt === undefined ? statement.bind(...params) : statement.bind(...params, expectedUpdatedAt);
}
