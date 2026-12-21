// Rehberlik, panel tarafı: hazır gelen gizli kategoriler ve listesi, toplu silme ve kapatma, öneriler (ekleme,
// düzenleme, sıralama, silme, sınırlar), içeriğin kendi kaydından öneri ekleme, deneme sorusunun yayın denetimleri,
// alıştırmayı denemeye çevirme, ortak metinler, soru girişinin kolaylıkları, genel bakış ve kurallar.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { LINK_MESSAGE } from "../../src/admin/resources.ts";
import { DEFAULT_SETTINGS } from "../../src/lib/settings.ts";
import { GUIDANCE_LIMITS, readExamGuidance } from "../../src/shared/guidance.ts";
import {
  asHtml,
  EXAM_SLUG,
  flashAfter,
  groupId,
  insert,
  insertExam,
  insertQuestion,
  insertVideo,
  saveSetting,
  submitPanel,
  topicId,
  visibleText,
} from "./guidance-support.ts";
import { Browser, freshDatabase, signedInAdmin } from "./helpers.ts";

beforeEach(freshDatabase);

const TOPICS = "/yonetim/icerik/gizli-kategoriler";
const GROUPS = "/yonetim/icerik/rehberlik-ana-konular";
const QUESTIONS = "/yonetim/icerik/kendini-dene";
const PASSAGES = "/yonetim/icerik/ortak-metinler";
const CATEGORIES = "/yonetim/icerik/kendini-dene-kategoriler";
const texts = DEFAULT_SETTINGS.guidance;

const count = async (table: string, where = "1"): Promise<number> =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? 0;

const auditActions = async (): Promise<string[]> =>
  (
    await env.DB.prepare("SELECT action FROM audit_log WHERE action NOT LIKE 'auth%' ORDER BY id").all<{
      action: string;
    }>()
  ).results.map((row) => row.action);

/** Yanıt 422 ve sayfada bu hata yazıyor. */
async function expectError(response: Response, message: string): Promise<void> {
  expect(response.status).toBe(422);
  expect(await response.text()).toContain(asHtml(message));
}

/** Yeni soru formu: şıklı, doğru şık B, yayında. */
const questionFields = (fields: Record<string, string> = {}): Record<string, string> => ({
  category_id: "",
  guidance_topic_id: "",
  passage_id: "",
  kind: "choice",
  image_alt: "",
  prompt: "Aşağıdakilerden hangisi doğrudur?",
  option_a: "Birinci şık",
  option_b: "İkinci şık",
  option_c: "",
  option_d: "",
  option_e: "",
  correct: "B",
  accepted: "",
  explanation_md: "Doğru cevap ikinci şıktır.",
  status: "published",
  sort_order: "",
  ...fields,
});

const categoryFields = (fields: Record<string, string> = {}): Record<string, string> => ({
  name: "Türkçe denemesi",
  slug: EXAM_SLUG,
  description: "",
  default_prompt: "",
  mode: "exam",
  time_limit_minutes: "",
  results_at: "",
  reveal: "answer",
  show_stats: "1",
  show_guidance: "1",
  sort_order: "0",
  is_active: "1",
  ...fields,
});

describe("gizli kategoriler", () => {
  it("Türkçenin konuları hazır gelir; liste süzülür ve aranır", async () => {
    const admin = await signedInAdmin();
    expect(await count("guidance_groups")).toBe(11);
    expect(await count("guidance_topics")).toBe(71);
    const main = await topicId("Ana düşünce");
    await insertQuestion(await insertExam(), { guidance_topic_id: main });
    await env.DB.prepare("UPDATE guidance_topics SET is_active = 0 WHERE name = 'Terim anlam'").run();

    const names = async (query = "") => {
      const html = await (await admin.get(`${TOPICS}${query}`)).text();
      return [...html.matchAll(/class="topic-row__name" href="[^"]*">([^<]*)</g)].map((match) =>
        visibleText(match[1] ?? ""),
      );
    };
    expect(await names()).toHaveLength(71);
    expect(await names("?goster=kullanilan")).toEqual(["Ana düşünce"]);
    expect(await names("?goster=kapali")).toEqual(["Terim anlam"]);
    expect(await names("?goster=kullanilmayan")).toHaveLength(70);
    expect(await names("?ara=ANA+DÜŞÜNCE")).toEqual(["Ana düşünce"]);
    // Tanınmayan süzgeç bütün listeyi gösterir; uyan yoksa boş durum yazılır.
    expect(await names("?goster=olmayan")).toHaveLength(71);
    expect(visibleText(await (await admin.get(`${TOPICS}?ara=zzz`)).text())).toContain(
      "Bu seçime uyan gizli kategori yok.",
    );
  });

  it("oturumu olmayan rehberlik sayfalarına giremez, işlem yapamaz", async () => {
    const visitor = new Browser();
    for (const path of ["/yonetim/rehberlik", TOPICS, GROUPS, "/yonetim/sayfalar/rehberlik"]) {
      expect((await visitor.get(path)).status, path).toBe(303);
    }
    const form = new FormData();
    form.set("islem", "sil");
    form.set("ana", String(await groupId("Paragraf")));
    expect((await visitor.post(`${TOPICS}/toplu`, form)).status).not.toBe(200);
    expect(await count("guidance_topics")).toBe(71);
  });

  it("seçilenler önerileriyle silinir; soruda kullanılan kategori ve ana konusu kalır", async () => {
    const admin = await signedInAdmin();
    const main = await topicId("Ana düşünce");
    const term = await topicId("Terim anlam");
    await insertQuestion(await insertExam(), { guidance_topic_id: main });
    const video = await insertVideo("terim", "Terim anlam");
    await insert("guidance_items", { topic_id: term, kind: "video", video_id: video });

    const empty = await flashAfter(admin, await submitPanel(admin, TOPICS, `${TOPICS}/toplu`, { islem: "sil" }));
    expect(empty.text).toBe("Önce listeden en az bir kutu işaretleyin.");

    // Ses Bilgisi ana konusu bütünüyle, Paragraf'tan yalnız bir kategori kullanımda.
    const sound = await groupId("Ses Bilgisi");
    const paragraph = await groupId("Paragraf");
    const soundTopics = await count("guidance_topics", `group_id = ${sound}`);
    const paragraphTopics = await count("guidance_topics", `group_id = ${paragraph}`);
    const deleted = await flashAfter(
      admin,
      await submitPanel(admin, TOPICS, `${TOPICS}/toplu`, {
        islem: "sil",
        kategori: [String(term)],
        ana: [String(sound), String(paragraph)],
      }),
    );
    expect(deleted.text).toBe(
      `${1 + soundTopics + paragraphTopics - 1} gizli kategori ve 1 ana konu silindi. Soruda kullanıldığı için silinmeyen: Ana düşünce. Önce sorularına başka bir gizli kategori seçin. Altında gizli kategori kalan ana konu silinmedi: Paragraf.`,
    );
    expect(await count("guidance_groups")).toBe(10);
    expect(await count("guidance_topics", `group_id = ${paragraph}`)).toBe(1);
    expect(await count("guidance_topics", `id = ${term}`)).toBe(0);
    // Silinen kategorinin önerisi de silinir; videonun kendisi kalır.
    expect(await count("guidance_items")).toBe(0);
    expect(await count("videos")).toBe(1);
    // Her silinen kayıt için bir işlem kaydı.
    expect((await auditActions()).filter((action) => action === "resource.delete")).toHaveLength(
      soundTopics + paragraphTopics + 1,
    );
    expect(await count("guidance_topics", `id = ${main}`)).toBe(1);
  });

  it("kapatılan kategori yeni soruda çıkmaz, onu kullanan soruda seçili kalır; yeniden açılır", async () => {
    const admin = await signedInAdmin();
    const main = await topicId("Ana düşünce");
    const question = await insertQuestion(await insertExam(), { guidance_topic_id: main });
    const bulk = async (islem: string) =>
      (
        await flashAfter(
          admin,
          await submitPanel(admin, TOPICS, `${TOPICS}/toplu`, { islem, kategori: [String(main)] }),
        )
      ).text;
    const option = `<option value="${main}"`;
    expect(await (await admin.get(`${QUESTIONS}/yeni`)).text()).toContain(option);

    expect(await bulk("kapat")).toBe(
      "1 gizli kategori soru eklerken artık çıkmayacak. Eski sorular ve analizleri değişmedi.",
    );
    expect(await (await admin.get(`${QUESTIONS}/yeni`)).text()).not.toContain(option);
    expect(await (await admin.get(`${QUESTIONS}/${question}`)).text()).toMatch(
      new RegExp(`<option value="${main}"[^>]*selected`),
    );
    expect(await bulk("kapat")).toBe("Seçtikleriniz zaten bu durumda; değişiklik yapılmadı.");
    expect(await bulk("ac")).toBe("1 gizli kategori soru eklerken yeniden çıkacak.");
    expect(await auditActions()).toEqual(["guidance.topic_close", "guidance.topic_open"]);
  });

  it("yeni kategori ana konusunun sonuna eklenir; aynı ad iki kez girilmez, kullanılan silinmez", async () => {
    const admin = await signedInAdmin();
    const paragraph = await groupId("Paragraf");
    const page = `${TOPICS}/yeni?ana=${paragraph}`;
    expect(await (await admin.get(page)).text()).toMatch(new RegExp(`<option value="${paragraph}"[^>]*selected`));
    const fields = {
      group_id: String(paragraph),
      name: "Yazarın tutumu",
      advice_md: "",
      sort_order: "",
      is_active: "1",
    };
    const saved = await submitPanel(admin, page, `${TOPICS}/yeni`, fields);
    expect((await flashAfter(admin, saved)).text).toBe("Gizli kategori eklendi.");
    const topic = await topicId("Yazarın tutumu");
    const row = await env.DB.prepare("SELECT sort_order FROM guidance_topics WHERE id = ?").bind(topic).first();
    expect(row).toEqual({ sort_order: 15 });
    await expectError(
      await submitPanel(admin, page, `${TOPICS}/yeni`, fields),
      "Bu ana konuda aynı adda bir gizli kategori var.",
    );

    await insertQuestion(await insertExam(), { guidance_topic_id: topic });
    const deleted = await submitPanel(admin, `${TOPICS}/${topic}`, `${TOPICS}/${topic}/sil`, {});
    expect((await flashAfter(admin, deleted)).text).toContain("Soruda kullanılan gizli kategori silinemez");
    expect(await count("guidance_topics", `id = ${topic}`)).toBe(1);
  });
});

describe("öneriler", () => {
  it("içerik ve bağlantı eklenir, düzenlenir, sıralanır, silinir; her biri işlem kaydına yazılır", async () => {
    const admin = await signedInAdmin();
    const topic = await topicId("Ana düşünce");
    const video = await insertVideo("ana-dusunce", "Ana düşünce videosu");
    const page = `${TOPICS}/${topic}`;
    const act = async (path: string, fields: Record<string, string>) =>
      flashAfter(admin, await submitPanel(admin, page, `${page}/oneriler${path}`, fields));
    const order = async () =>
      (
        await env.DB.prepare(
          `SELECT COALESCE(v.title, i.title) AS title, i.note FROM guidance_items i
             LEFT JOIN videos v ON v.id = i.video_id WHERE i.topic_id = ? ORDER BY i.sort_order, i.id`,
        )
          .bind(topic)
          .all<{ title: string; note: string }>()
      ).results.map((row) => (row.note ? `${row.title} (${row.note})` : row.title));

    // Başarılı işlemden sonra öneriler bölümüne dönülür.
    const added = await act("", { tur: "icerik", icerik: `video:${video}`, not: "  Önce   bunu izle. " });
    expect(added).toEqual({ location: `${page}#oneriler`, text: "Öneri eklendi." });
    expect(
      (await act("", { tur: "baglanti", baslik: "TDK Sözlük", adres: "https://sozluk.gov.tr/", not: "" })).text,
    ).toBe("Öneri eklendi.");
    expect((await act("", { tur: "baglanti", baslik: "Sorular", adres: "/sorular", not: "" })).text).toBe(
      "Öneri eklendi.",
    );
    expect(await order()).toEqual(["Ana düşünce videosu (Önce bunu izle.)", "TDK Sözlük", "Sorular"]);

    // Yapılamayan işlemde sayfa baştan açılır: nedeni orada yazar.
    expect(await act("", { tur: "icerik", icerik: `video:${video}`, not: "" })).toEqual({
      location: page,
      text: "Bu öneri zaten listede.",
    });
    expect((await act("", { tur: "icerik", icerik: "video:999", not: "" })).text).toBe("Listeden bir içerik seçin.");
    expect((await act("", { tur: "icerik", icerik: "", not: "" })).text).toBe("Listeden bir içerik seçin.");
    expect((await act("", { tur: "baglanti", baslik: "", adres: "https://ornek.com/", not: "" })).text).toBe(
      "Bağlantının başlığını yazın.",
    );
    for (const adres of ["javascript:alert(1)", "http://ornek.com/", "//ornek.com/", "ornek.com", ""]) {
      expect((await act("", { tur: "baglanti", baslik: "Kötü", adres, not: "" })).text, adres).toBe(LINK_MESSAGE);
    }

    const [first, second, third] = (
      await env.DB.prepare("SELECT id FROM guidance_items ORDER BY sort_order, id").all<{ id: number }>()
    ).results.map((row) => row.id);
    expect((await act(`/${third}/tasi`, { yon: "yukari" })).text).toBe("Önerilerin sırası değişti.");
    expect(await order()).toEqual(["Ana düşünce videosu (Önce bunu izle.)", "Sorular", "TDK Sözlük"]);
    // İlk öneri daha yukarı alınamaz: sıra değişmez.
    await act(`/${first}/tasi`, { yon: "yukari" });
    expect((await order())[0]).toBe("Ana düşünce videosu (Önce bunu izle.)");

    expect(
      (await act(`/${second}`, { baslik: "Güncel Türkçe Sözlük", adres: "https://sozluk.gov.tr/", not: "" })).text,
    ).toBe("Öneri kaydedildi.");
    expect((await act(`/${second}`, { baslik: "X", adres: "http://ornek.com", not: "" })).text).toBe(LINK_MESSAGE);
    // Sitedeki içeriğin başlığı içerikten gelir: yalnız notu değişir.
    expect((await act(`/${first}`, { baslik: "Başka ad", adres: "https://ornek.com/", not: "" })).text).toBe(
      "Öneri kaydedildi.",
    );
    expect(await order()).toEqual(["Ana düşünce videosu", "Sorular", "Güncel Türkçe Sözlük"]);

    expect((await act(`/${first}/sil`, {})).text).toBe("“Ana düşünce videosu” önerilerden çıkarıldı.");
    expect((await act(`/${first}/sil`, {})).text).toBe("Bu öneri zaten silinmiş.");
    expect(await order()).toEqual(["Sorular", "Güncel Türkçe Sözlük"]);
    // Başka bir kaydın adresinden bu konunun önerisine dokunulamaz.
    const other = `${TOPICS}/${await topicId("Deyimler")}`;
    expect((await flashAfter(admin, await submitPanel(admin, other, `${other}/oneriler/${second}/sil`, {}))).text).toBe(
      "Bu öneri zaten silinmiş.",
    );
    expect(await count("guidance_items")).toBe(2);

    expect(await auditActions()).toEqual([
      "guidance.item_add",
      "guidance.item_add",
      "guidance.item_add",
      "guidance.item_move",
      "guidance.item_update",
      "guidance.item_update",
      "guidance.item_delete",
    ]);
  });

  it("bir konuya en çok 30 öneri eklenir", async () => {
    const admin = await signedInAdmin();
    const group = await groupId("Paragraf");
    for (let index = 0; index < GUIDANCE_LIMITS.itemsPerOwner; index++) {
      await insert("guidance_items", {
        group_id: group,
        kind: "link",
        url: `https://ornek.com/${index}`,
        title: `Bağlantı ${index}`,
      });
    }
    const page = `${GROUPS}/${group}`;
    const html = await (await admin.get(page)).text();
    expect(html).toContain("En çok 30 öneri eklenebilir.");
    expect(html).not.toContain("Siteden öneri ekle");
    const full = await submitPanel(admin, page, `${page}/oneriler`, {
      tur: "baglanti",
      baslik: "Bir tane daha",
      adres: "https://ornek.com/yeni",
      not: "",
    });
    expect((await flashAfter(admin, full)).text).toBe("En çok 30 öneri eklenebilir. Yenisi için önce birini silin.");
    expect(await count("guidance_items")).toBe(30);
  });

  it("silinmiş konuya öneri eklenmez", async () => {
    const admin = await signedInAdmin();
    const page = `${TOPICS}/${await topicId("Deyimler")}`;
    const response = await submitPanel(admin, page, `${TOPICS}/999999/oneriler`, {
      tur: "baglanti",
      baslik: "X",
      adres: "https://ornek.com/",
      not: "",
    });
    expect((await flashAfter(admin, response)).text).toBe("Kayıt bulunamadı; başka bir oturumda silinmiş olabilir.");
  });

  it("içeriğin kendi kaydından konuya eklenir ve çıkarılır; içerik silinince önerileri de silinir", async () => {
    const admin = await signedInAdmin();
    const topic = await topicId("Ana düşünce");
    const group = await groupId("Paragraf");
    const video = await insertVideo("ana-dusunce", "Ana düşünce videosu");
    const page = `/yonetim/icerik/videolar/${video}`;
    const act = async (path: string, fields: Record<string, string>) =>
      flashAfter(
        admin,
        await submitPanel(admin, page, `/yonetim/icerik/rehberlik-onerisi${path}`, {
          icerik: `video:${video}`,
          ...fields,
        }),
      );
    expect(visibleText(await (await admin.get(page)).text())).toContain("Rehberlikte önerildiği konular");
    expect(await act("", { yer: `t:${topic}`, not: "Kısa özet." })).toEqual({
      location: `${page}#rehberlik`,
      text: "“Ana düşünce” konusunun önerilerine eklendi.",
    });
    expect((await act("", { yer: `g:${group}`, not: "" })).text).toBe("“Paragraf” konusunun önerilerine eklendi.");
    expect((await act("", { yer: `t:${topic}`, not: "" })).text).toBe("Bu öneri zaten listede.");
    expect((await act("", { yer: "t:999999", not: "" })).text).toBe("Listeden bir konu seçin.");
    expect((await act("", { yer: "", not: "" })).text).toBe("Listeden bir konu seçin.");

    // Zaten önerildiği konular listede çıkmaz.
    const html = await (await admin.get(page)).text();
    expect(html).not.toContain(`<option value="t:${topic}"`);
    expect(html).not.toContain(`<option value="g:${group}"`);

    const item = await env.DB.prepare("SELECT id FROM guidance_items WHERE topic_id = ?")
      .bind(topic)
      .first<{ id: number }>();
    expect((await act(`/${item?.id}/sil`, {})).text).toBe("“Ana düşünce” konusunun önerilerinden çıkarıldı.");
    expect((await act(`/${item?.id}/sil`, {})).text).toBe("Bu öneri zaten silinmiş.");
    expect(await count("guidance_items")).toBe(1);

    expect((await submitPanel(admin, page, `${page}/sil`, {})).status).toBe(303);
    expect(await count("videos")).toBe(0);
    expect(await count("guidance_items")).toBe(0);
  });
});

describe("deneme sorusunun yayın denetimleri", () => {
  it("gizli kategorisi ve açıklaması olmayan deneme sorusu yayınlanmaz, taslak olarak kaydedilir", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const topic = String(await topicId("Deyimler"));
    const page = `${QUESTIONS}/yeni`;
    const save = (fields: Record<string, string>) =>
      submitPanel(admin, page, page, questionFields({ category_id: String(exam), ...fields }));

    await expectError(await save({}), "Deneme sınavındaki soru gizli kategorisi olmadan yayınlanmaz");
    await expectError(
      await save({ guidance_topic_id: topic, explanation_md: "  " }),
      "Deneme sınavındaki soru açıklaması olmadan yayınlanmaz.",
    );
    expect(await count("quiz_questions")).toBe(0);
    expect((await save({ status: "draft", explanation_md: "" })).status).toBe(303);
    expect((await save({ guidance_topic_id: topic })).status).toBe(303);
    expect(await count("quiz_questions", "status = 'published'")).toBe(1);

    // Türkçe dışındaki denemede (analiz kapalı) ve bölüm kapalıyken gizli kategori aranmaz; açıklama yine zorunludur.
    await env.DB.prepare("UPDATE quiz_categories SET show_guidance = 0 WHERE id = ?").bind(exam).run();
    expect((await save({})).status).toBe(303);
    await expectError(await save({ explanation_md: "" }), "Deneme sınavındaki soru açıklaması olmadan yayınlanmaz.");
    await env.DB.prepare("UPDATE quiz_categories SET show_guidance = 1 WHERE id = ?").bind(exam).run();
    await saveSetting("guidance", { ...texts, enabled: false });
    expect((await save({})).status).toBe(303);
  });

  it("alıştırmada ikisi de isteğe bağlıdır", async () => {
    const admin = await signedInAdmin();
    const practice = await insertExam({ slug: "alistirma", name: "Alıştırma", mode: "practice" });
    const page = `${QUESTIONS}/yeni`;
    const saved = await submitPanel(
      admin,
      page,
      page,
      questionFields({ category_id: String(practice), explanation_md: "" }),
    );
    expect(saved.status).toBe(303);
  });

  it("eksik sorusu olan alıştırma denemeye çevrilmez; analiz eksik soruyla yeniden açılmaz", async () => {
    const admin = await signedInAdmin();
    const category = await insertExam({ mode: "practice" });
    const question = await insertQuestion(category, { explanation_md: "" });
    const page = `${CATEGORIES}/${category}`;
    const save = (fields: Record<string, string>) => submitPanel(admin, page, page, categoryFields(fields));

    await expectError(
      await save({}),
      "Kategori deneme sınavına çevrilemedi: yayındaki 1 sorunun gizli kategorisi, 1 sorunun açıklaması eksik. Önce bu soruları tamamlayın ya da taslak yapın.",
    );
    await env.DB.prepare("UPDATE quiz_questions SET explanation_md = 'Açıklama.' WHERE id = ?").bind(question).run();
    // Analizsiz deneme gizli kategori istemez.
    const { show_guidance: _off, ...without } = categoryFields();
    expect((await submitPanel(admin, page, page, without)).status).toBe(303);
    expect(await count("quiz_categories", "mode = 'exam' AND show_guidance = 0")).toBe(1);
    await expectError(await save({}), "Analiz açılamadı: yayındaki 1 sorunun gizli kategorisi eksik.");

    await env.DB.prepare("UPDATE quiz_questions SET guidance_topic_id = ? WHERE id = ?")
      .bind(await topicId("Deyimler"), question)
      .run();
    expect((await save({})).status).toBe(303);
    expect(await count("quiz_categories", "show_guidance = 1")).toBe(1);
    // Toplam analizin adresi bir kategoriye verilmez.
    await expectError(await save({ slug: "rehberlik" }), "Başka bir kısa ad yazın.");
  });
});

describe("ortak metinler", () => {
  it("metin yazılır, sorularda seçilir; başka kategorinin metni seçilemez, sorusu olan metin silinmez", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const other = await insertExam({ slug: "ikinci", name: "İkinci deneme" });
    const page = `${PASSAGES}/yeni?kategori=${exam}`;
    const fields = { category_id: String(exam), title: "Kitap okumak (1–2)", body_md: "Okumak…", image_alt: "" };
    await expectError(
      await submitPanel(admin, page, `${PASSAGES}/yeni`, { ...fields, body_md: " " }),
      "Metni yazın ya da bir görsel yükleyin.",
    );
    expect((await submitPanel(admin, page, `${PASSAGES}/yeni`, fields)).status).toBe(303);
    const passage = await env.DB.prepare("SELECT id FROM quiz_passages").first<{ id: number }>();
    const passageId = String(passage?.id);

    const topic = String(await topicId("Ana düşünce"));
    const add = (category: number) =>
      submitPanel(
        admin,
        `${QUESTIONS}/yeni`,
        `${QUESTIONS}/yeni`,
        questionFields({ category_id: String(category), guidance_topic_id: topic, passage_id: passageId }),
      );
    await expectError(await add(other), "Bu metin “Türkçe denemesi” kategorisinde.");
    expect((await add(exam)).status).toBe(303);

    await submitPanel(admin, `${PASSAGES}/${passageId}`, `${PASSAGES}/${passageId}/sil`, {});
    expect(await count("quiz_passages")).toBe(1);
    await submitPanel(admin, `${CATEGORIES}/${other}`, `${CATEGORIES}/${other}/sil`, {});
    expect(await count("quiz_categories")).toBe(1);

    // Metnin kaydında soruları, denemenin kaydında metnin adıyla öbeği görünür.
    expect(visibleText(await (await admin.get(`${PASSAGES}/${passageId}`)).text())).toContain("1 soru, hepsi yayında.");
    expect(visibleText(await (await admin.get(`${CATEGORIES}/${exam}`)).text())).toContain(
      "Ortak metin: Kitap okumak (1–2)",
    );
  });

  it("metnin kategorisi değişince soruları da taşınır; eksik sorularla denemeye taşınmaz", async () => {
    const admin = await signedInAdmin();
    const practice = await insertExam({ slug: "alistirma", name: "Alıştırma", mode: "practice" });
    const exam = await insertExam();
    const passage = await insert("quiz_passages", { category_id: practice, title: "Metin", body_md: "Okumak…" });
    const question = await insertQuestion(practice, { passage_id: passage });
    const alone = await insertQuestion(practice);
    const page = `${PASSAGES}/${passage}`;
    const move = () =>
      submitPanel(admin, page, page, { category_id: String(exam), title: "Metin", body_md: "Okumak…", image_alt: "" });
    await expectError(await move(), "Metin sorularıyla birlikte “Türkçe denemesi” denemesine taşınamadı:");
    expect(await count("quiz_questions", `category_id = ${exam}`)).toBe(0);

    await env.DB.prepare("UPDATE quiz_questions SET guidance_topic_id = ? WHERE id = ?")
      .bind(await topicId("Ana düşünce"), question)
      .run();
    expect((await move()).status).toBe(303);
    expect((await env.DB.prepare("SELECT id, category_id FROM quiz_questions ORDER BY id").all()).results).toEqual([
      { id: question, category_id: exam },
      { id: alone, category_id: practice },
    ]);
  });

  it("metin değişince önbellekteki sınav sayfası silinir", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const passage = await insert("quiz_passages", { category_id: exam, title: "Metin", body_md: "Eski metin." });
    await insertQuestion(exam, { passage_id: passage, guidance_topic_id: await topicId("Ana düşünce") });
    const visitor = new Browser();
    visitor.envOverride = { PUBLIC_CACHE_SECONDS: "120" };
    admin.envOverride = { PUBLIC_CACHE_SECONDS: "120" };
    const path = `/kendini-dene/${EXAM_SLUG}`;
    await (await visitor.get(path)).text();
    expect((await visitor.get(path)).headers.get("X-Cache")).toBe("HIT");
    const page = `${PASSAGES}/${passage}`;
    const saved = await submitPanel(admin, page, page, {
      category_id: String(exam),
      title: "Metin",
      body_md: "Yeni metin.",
      image_alt: "",
    });
    expect(saved.status).toBe(303);
    const fresh = await visitor.get(path);
    expect(fresh.headers.get("X-Cache")).toBe("MISS");
    expect(await fresh.text()).toContain("Yeni metin.");
  });
});

describe("soru girişi", () => {
  it("“Kaydet ve yeni soru ekle” kategori, metin, tür ve durumla yeni form açar; sıra sona eklenir", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const passage = await insert("quiz_passages", { category_id: exam, title: "Metin", body_md: "Okumak…" });
    const topic = String(await topicId("Ana düşünce"));
    await insertQuestion(exam, { sort_order: 4, guidance_topic_id: Number(topic) });
    const page = `${QUESTIONS}/yeni`;
    const saved = await submitPanel(admin, page, page, {
      ...questionFields({ category_id: String(exam), passage_id: String(passage), guidance_topic_id: topic }),
      sonra: "yeni",
    });
    const next = await flashAfter(admin, saved);
    expect(next.location).toBe(`${page}?kategori=${exam}&tur=choice&metin=${passage}&durum=published`);
    expect(next.text).toBe(
      "Soru eklendi. Sıradaki soruyu yazabilirsiniz: kategori, ortak metin, tür ve durum aynı kaldı.",
    );
    const html = await (await admin.get(next.location)).text();
    for (const value of [String(exam), String(passage), "choice", "published"]) {
      expect(html, value).toMatch(new RegExp(`<option value="${value}"[^>]*selected`));
    }
    // Gizli kategori her soruda yeniden seçilir: önceki sorununki taşınmaz.
    expect(html).not.toMatch(new RegExp(`<option value="${topic}"[^>]*selected[^>]*>Ana düşünce`));
    expect(await env.DB.prepare("SELECT sort_order FROM quiz_questions ORDER BY id DESC LIMIT 1").first()).toEqual({
      sort_order: 5,
    });
  });

  it("sorular gizli kategoriye göre süzülür; kategorisi girilmemiş olanlar da bulunur", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const other = await insertExam({ slug: "ikinci", name: "İkinci deneme" });
    const topic = await topicId("Deyimler");
    await insertQuestion(exam, { prompt: "Deyim sorusu bir", guidance_topic_id: topic });
    await insertQuestion(other, { prompt: "Deyim sorusu iki", guidance_topic_id: topic });
    await insertQuestion(exam, { prompt: "Kategorisiz ++altı çizili++ soru" });
    const list = async (query: string) => visibleText(await (await admin.get(`${QUESTIONS}${query}`)).text());
    const both = await list(`?gizli=${topic}`);
    expect(both).toContain("Deyim sorusu bir");
    expect(both).toContain("Deyim sorusu iki");
    expect(both).not.toContain("Kategorisiz");
    const one = await list(`?gizli=${topic}&kategori=${other}`);
    expect(one).not.toContain("Deyim sorusu bir");
    expect(one).toContain("Deyim sorusu iki");
    const none = await list("?gizli=yok");
    // Listede biçim işaretleri yazmaz.
    expect(none).toContain("Kategorisiz altı çizili soru");
    expect(none).not.toContain("Deyim sorusu");
  });
});

describe("genel bakış ve kurallar", () => {
  it("öğrencilerin zorlandığı konular ve tamamlanacaklar görünür", async () => {
    const admin = await signedInAdmin();
    const exam = await insertExam();
    const main = await topicId("Ana düşünce");
    const idioms = await topicId("Deyimler");
    await insertQuestion(exam, { guidance_topic_id: main, answer_count: 10, correct_count: 3, count_a: 7, count_b: 3 });
    await insertQuestion(exam, {
      guidance_topic_id: idioms,
      answer_count: 10,
      correct_count: 9,
      count_a: 1,
      count_b: 9,
    });
    await insertQuestion(exam, { explanation_md: "" });
    const draft = await insertVideo("taslak", "Taslak video", { status: "draft" });
    await insert("guidance_items", { topic_id: idioms, kind: "video", video_id: draft });

    const text = visibleText(await (await admin.get("/yonetim/rehberlik")).text());
    expect(text.indexOf("Ana düşünce Paragraf")).toBeGreaterThan(-1);
    // Doğru oranı düşük olan önce.
    expect(text).toMatch(/Ana düşünce Paragraf.*%30.*Deyimler Sözcükte Anlam.*%90/);
    expect(text).toContain("Türkçe denemesi : 1 sorunun gizli kategorisi, 1 sorunun açıklaması yok.");
    expect(text).toContain("“Taslak video” sitede görünmediği için önerilmiyor.");
    const groups = visibleText(await (await admin.get(`/yonetim/rehberlik?gorunum=ana&deneme=${exam}`)).text());
    expect(groups).toMatch(/Paragraf.*%30.*Sözcükte Anlam.*%90/);
  });

  it("kurallar panelden değişir ve öğrencinin analizine yansır", async () => {
    const admin = await signedInAdmin();
    const page = "/yonetim/sayfalar/rehberlik";
    const html = await (await admin.get(page)).text();
    // Formun bugünkü değerleri: metin ve seçim alanları, işaretli kutular.
    const current: Record<string, string> = {};
    for (const [name, value] of Object.entries(texts)) {
      expect(html, name).toContain(`name="${name}"`);
      if (typeof value === "boolean") {
        if (value) current[name] = "1";
      } else {
        current[name] = String(value);
      }
    }
    const { countBlank: _blank, ...form } = current;
    const saved = await submitPanel(admin, page, page, { ...form, focusCount: "1", restTitle: "Sonra bunlar" });
    expect(saved.status, await saved.clone().text()).toBe(303);

    const exam = await insertExam();
    const questions: number[] = [];
    for (const name of ["Ana düşünce", "Deyimler", "Terim anlam"]) {
      questions.push(await insertQuestion(exam, { guidance_topic_id: await topicId(name) }));
    }
    const answers = new FormData();
    answers.set(`secim-${questions[0]}`, "A");
    answers.set(`secim-${questions[1]}`, "A");
    const response = await new Browser().fetch(`/kendini-dene/${EXAM_SLUG}/sinav`, {
      method: "POST",
      body: answers,
      headers: { Accept: "application/json" },
    });
    const text = visibleText(readExamGuidance(await response.json())?.html ?? "");
    expect(text).toMatch(/1\. .* Sonra bunlar/);
    expect(text).not.toContain("2. ");
    // Boş bırakılan soru artık eksik sayılmaz.
    expect(text).not.toMatch(/Terim anlam Sözcükte Anlam 1 soruda 1 boş/);

    await expectError(await submitPanel(admin, page, page, { ...form, focusCount: "11" }), "1 ile 10 arasında");
  });
});
