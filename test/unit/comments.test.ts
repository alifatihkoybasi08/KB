// Yorumların saf kuralları: formun denetimi, sitede ve yazanın kendi görünümünde neyin göründüğü, dizinin kurulması,
// panelde düzenlemenin denetimi, yorumun sitedeki yeri ve KVKK varsayılan metni.
import { describe, expect, it } from "vitest";
import { DEFAULT_KVKK_MD } from "../../src/content/kvkk.ts";
import { newCommentEmail } from "../../src/lib/email-templates.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import {
  type AdminCommentRow,
  commentPublicPath,
  validateCommentEdits,
} from "../../src/services/comment-moderation.ts";
import {
  buildThreads,
  type CommentRow,
  countComments,
  toCommentView,
  validateComment,
} from "../../src/services/comments.ts";
import { LIMITS } from "../../src/shared/limits.ts";

function row(overrides: Partial<CommentRow> = {}): CommentRow {
  return {
    id: 1,
    question_id: 10,
    parent_id: null,
    status: "published",
    nickname: "",
    body: "Yazanın özgün metni",
    public_body: "Sitede görünen metin",
    created_at: "2026-12-13T08:00:00.000Z",
    published_at: "2026-12-14T09:00:00.000Z",
    reply_md: "",
    replied_at: null,
    image_id: null,
    image_width: null,
    image_height: null,
    image_public: null,
    video_id: null,
    video_width: null,
    video_height: null,
    video_poster: null,
    video_ready_at: null,
    audio_id: null,
    audio_ready_at: null,
    ...overrides,
  };
}

describe("yorum formunun denetimi", () => {
  const valid = { questionId: 1, parentId: null, body: "Çok açıklayıcı bir cevap olmuş.", nickname: "", consent: true };

  it("yorum sorunun yarısı kadar (1000 karakter) olabilir", () => {
    expect(LIMITS.comment.bodyMax).toBe(1000);
    expect(LIMITS.comment.imagesMax).toBe(1);
    expect(validateComment(valid, DEFAULT_SETTINGS)).toEqual({});
    expect(validateComment({ ...valid, body: "a".repeat(1000) }, DEFAULT_SETTINGS)).toEqual({});
    expect(validateComment({ ...valid, body: "a".repeat(1001) }, DEFAULT_SETTINGS).yorum).toBe(
      "Yorumun en çok 1000 karakter olabilir.",
    );
    expect(validateComment({ ...valid, body: "a" }, DEFAULT_SETTINGS).yorum).toBe("Yorumun en az 2 karakter olmalı.");
  });

  it("onay kutusu, takma ad ve içerik süzgeci denetlenir", () => {
    expect(validateComment({ ...valid, consent: false }, DEFAULT_SETTINGS).onay).toContain("onaylamalısın");
    expect(validateComment({ ...valid, nickname: "a".repeat(31) }, DEFAULT_SETTINGS).takma_ad).toBeDefined();
    expect(validateComment({ ...valid, body: "Sen bir salaksın!" }, DEFAULT_SETTINGS).yorum).toContain("uygunsuz");
  });
});

describe("yorumun görünümü", () => {
  it("sitede yayındaki metin, takma ad yoksa “Bir öğrenci”, tarih olarak yayınlandığı gün görünür", async () => {
    const view = await toCommentView(row(), { kind: "public" });
    expect(view).toMatchObject({
      id: 1,
      name: "Bir öğrenci",
      text: "Sitede görünen metin",
      date: "2026-12-14T09:00:00.000Z",
      image: null,
      reply: null,
      replies: [],
    });
  });

  it("yazan kendi özgün metnini, yazdığı günü ve “Sen” adını görür", async () => {
    const view = await toCommentView(row({ status: "pending", published_at: null }), { kind: "public" }, true);
    expect(view).toMatchObject({ name: "Sen", text: "Yazanın özgün metni", date: "2026-12-13T08:00:00.000Z" });
    const named = await toCommentView(row({ nickname: "Deniz" }), { kind: "public" }, true);
    expect(named.name).toBe("Deniz");
  });

  it("yayında gösterilmeyen fotoğrafı yalnız yazan görür; yayındaki metin boşsa özgün metne dönülmez", async () => {
    const hidden = row({ image_id: 7, image_width: 24, image_height: 16, image_public: 0, public_body: "" });
    expect((await toCommentView(hidden, { kind: "public" })).image).toBeNull();
    expect((await toCommentView(hidden, { kind: "public" })).text).toBe("");
    expect((await toCommentView(hidden, { kind: "public" }, true)).image).toEqual({
      src: "/yorum-gorseli/7",
      width: 24,
      height: 16,
    });
    const shown = { ...hidden, image_public: 1 };
    expect((await toCommentView(shown, { kind: "public" })).image?.src).toBe("/yorum-gorseli/7");
  });

  it("hocanın cevabı: yazı ve dosya; günü hocanın ilk cevap verdiği an", async () => {
    const withAudio = row({
      reply_md: "Rica ederim.",
      replied_at: "2026-12-15T10:00:00.000Z",
      audio_id: 3,
      audio_ready_at: "2026-12-14T12:00:00.000Z",
    });
    expect((await toCommentView(withAudio, { kind: "public" })).reply).toEqual({
      markdown: "Rica ederim.",
      date: "2026-12-14T12:00:00.000Z",
      upload: null,
      audio: { src: "/ses/3" },
    });
    const onlyVideo = row({
      video_id: 4,
      video_width: 720,
      video_height: 1280,
      video_poster: 1,
      video_ready_at: "2026-12-16T10:00:00.000Z",
    });
    expect((await toCommentView(onlyVideo, { kind: "public" })).reply).toEqual({
      markdown: "",
      date: "2026-12-16T10:00:00.000Z",
      upload: { src: "/video/4", poster: "/video/4/kapak", width: 720, height: 1280 },
      audio: null,
    });
    expect((await toCommentView(row({ reply_md: "   " }), { kind: "public" })).reply).toBeNull();
  });

  it("dizi: cevaplar yorumlarının altında, yazıldıkları sırayla; sayıya cevaplar da girer", async () => {
    const rows = [
      row({ id: 1 }),
      row({ id: 2 }),
      row({ id: 3, parent_id: 1 }),
      row({ id: 4, parent_id: 2 }),
      row({ id: 5, parent_id: 1 }),
      // Bağlı olduğu yorum listede yoksa (ör. sınır aşıldı) cevap gösterilmez.
      row({ id: 6, parent_id: 99 }),
    ];
    const threads = await buildThreads(rows, { kind: "public" });
    expect(threads.map((thread) => [thread.id, thread.replies.map((reply) => reply.id)])).toEqual([
      [1, [3, 5]],
      [2, [4]],
    ]);
    expect(countComments(threads)).toBe(5);
    expect(countComments([])).toBe(0);
  });
});

describe("panelde yorum", () => {
  const edits = { publicBody: "Metin", nickname: "", imagePublic: true, replyMd: "" };

  it("yayınlanacak metin boş olamaz; sınırlar formdakiyle aynı", () => {
    expect(validateCommentEdits(edits, "yayinla")).toEqual({});
    expect(validateCommentEdits({ ...edits, publicBody: "  " }, "yayinla").public_body).toBe(
      "Yayınlanacak yorum metni boş olamaz.",
    );
    // Yayınlamadan kaydederken ya da yayınlamazken boş olabilir.
    expect(validateCommentEdits({ ...edits, publicBody: "" }, "kaydet")).toEqual({});
    expect(validateCommentEdits({ ...edits, publicBody: "" }, "reddet")).toEqual({});
    expect(validateCommentEdits({ ...edits, publicBody: "a".repeat(1001) }, "kaydet").public_body).toBeDefined();
    expect(validateCommentEdits({ ...edits, nickname: "a".repeat(31) }, "kaydet").nickname).toBeDefined();
    expect(validateCommentEdits({ ...edits, replyMd: "a".repeat(10_001) }, "kaydet").reply_md).toBeDefined();
  });

  it("yorumun sitedeki yeri yalnız soru, yorum ve bağlı olduğu yorum yayındaysa vardır", () => {
    const base: AdminCommentRow = {
      id: 5,
      question_id: 10,
      parent_id: null,
      status: "published",
      nickname: "",
      body: "",
      public_body: "",
      reply_md: "",
      replied_at: null,
      replied_by: "",
      created_at: "",
      updated_at: "",
      published_at: null,
      question_status: "published",
      question_slug: "ana-dusunce",
      question_text: "",
      parent_status: null,
      parent_nickname: null,
      parent_text: null,
    };
    expect(commentPublicPath(base)).toBe("/sorular/10-ana-dusunce#yorum-5");
    expect(commentPublicPath({ ...base, status: "pending" })).toBeNull();
    expect(commentPublicPath({ ...base, question_status: "private" })).toBeNull();
    expect(commentPublicPath({ ...base, parent_id: 4, parent_status: "rejected" })).toBeNull();
    expect(commentPublicPath({ ...base, parent_id: 4, parent_status: "published" })).toBe(
      "/sorular/10-ana-dusunce#yorum-5",
    );
  });
});

describe("KVKK varsayılan metni", () => {
  /** Metnin numaralı bölümü (## 2. … bir sonraki başlığa kadar). */
  const section = (number: number) =>
    DEFAULT_KVKK_MD.split(/\n## /).find((part) => part.startsWith(`${number}. `)) ?? "";

  it("yorumları, amaçlarını, saklama sürelerini, tarayıcıdaki kaydı ve başvuruyu anlatır", () => {
    expect(DEFAULT_KVKK_MD.split("\n")[0]).toContain("soru-cevaplara yorum yazan");
    expect(section(2)).toContain("**Soru-cevaplara yorum yazarken**");
    expect(section(2)).toMatch(/yorumunuzun fotoğrafı[^\n]*EXIF[^\n]*kaydedilmeden önce silinir/);
    expect(section(2)).toMatch(/Adınız, soyadınız, e-posta adresiniz veya telefon numaranız istenmez/);
    expect(section(3)).toMatch(/Yorumunuzu almak[^\n]*meşru menfaati/);
    expect(section(3)).toMatch(/Yorumunuzun, onaylanması hâlinde[^\n]*açık rızanız/);
    expect(section(3)).toContain("kişi başına soru ve yorum sınırlarının uygulanması");
    expect(section(4)).toContain("soru, yorum ve iletişim formlarını");
    expect(section(6)).toMatch(/Onay bekleyen yorumlar[^\n]*en geç 90 gün sonra silinir/);
    expect(section(6)).toContain(
      "Bir yorum silindiğinde ona yazılan cevaplar, bir soru silindiğinde ona yazılan yorumlar da silinir.",
    );
    expect(section(7)).toContain("soru ya da yorum gönderdiğinizde");
    expect(section(7)).toContain('"Sorularım" sayfasında listelenebilmesi için yalnız tarayıcınızda saklanır');
    expect(section(8)).toContain("sorunuz ya da yorumunuz yayından kaldırılır ve silinir");
    expect(section(9)).toContain("bir sorunuzla ya da yorumunuzla ilgili başvurularda");
  });

  it("saklama süresi koddaki temizlikle aynı: onay bekleyen ve yayınlanmayan yorumlar 90 gün", () => {
    expect(section(6)).toContain("90 gün");
    expect(LIMITS.comment.retentionDays).toBe(90);
  });
});

describe("yeni yorum e-postası", () => {
  const base = {
    adminUrl: "https://kadirbasar.com/yonetim/yorumlar",
    question: "Ana düşünce nasıl bulunur?",
    excerpt: "Teşekkürler <hocam>",
    isReply: false,
    hasImage: true,
  };

  it("yorumda ve cevapta konusu ayrı; alıntılar aynı tırnakla, HTML'de kaçışlı", () => {
    const comment = newCommentEmail(base);
    expect(comment.subject).toBe("Yeni yorum (onay bekliyor)");
    expect(comment.text).toContain("Bir soruya yorum yazıldı; onayınızı bekliyor.");
    expect(comment.text).toContain("Soru: “Ana düşünce nasıl bulunur?” · 1 fotoğraf");
    expect(comment.text).toContain("“Teşekkürler <hocam>”");
    expect(comment.text).toContain("Onaylamak ya da cevaplamak için: https://kadirbasar.com/yonetim/yorumlar");
    expect(comment.html).toContain("“Teşekkürler &lt;hocam&gt;”");
    expect(comment.html).not.toContain("<hocam>");

    const reply = newCommentEmail({ ...base, isReply: true, hasImage: false });
    expect(reply.subject).toBe("Yeni cevap (onay bekliyor)");
    expect(reply.text).toContain("Bir yoruma cevap yazıldı; onayınızı bekliyor.");
    expect(reply.text).not.toContain("fotoğraf");
  });
});
