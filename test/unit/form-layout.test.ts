// Panel formlarının iki sütunlu yerleşimi: yan yana düşen iki basit alan eşleşir (kutuları aynı çizgiye oturur).
import { describe, expect, it } from "vitest";
import { isFullWidth, type LayoutField, pairedFields } from "../../src/admin/form-layout.ts";
import { RESOURCES } from "../../src/admin/resources.ts";
import { PAGE_FORMS, SETTING_FORMS } from "../../src/admin/settings-forms.ts";

const field = (name: string, kind = "text", extra: Partial<LayoutField> = {}): LayoutField => ({
  name,
  kind,
  ...extra,
});

describe("pairedFields", () => {
  it("yarım alanlar sırayla sol ve sağ sütuna oturur; ikisi de basitse eşleşir", () => {
    expect([...pairedFields([field("a"), field("b", "select"), field("c", "int"), field("d", "slug")])]).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("bütün satırı kaplayan alan yeni satır başlatır; tek kalan alan eşleşmez", () => {
    const fields = [
      field("a"),
      field("tam", "text", { full: true }),
      field("b"),
      field("c"),
      field("kutu", "bool"),
      field("d"),
      field("gorsel", "image"),
      field("e"),
      field("f"),
    ];
    expect([...pairedFields(fields)]).toEqual(["b", "c", "e", "f"]);
  });

  it("şıklar bütün satırı kaplar; yanındaki basit olmayan alanla (ilişki listesi, çok satırlı metin) eşleşme olmaz", () => {
    const fields = [
      field("set_id", "select"),
      field("option_a", "text", { choice: "A" }),
      field("option_b", "text", { choice: "B" }),
      field("correct", "select"),
      field("sort_order", "int"),
      field("format"),
      field("exams", "relation"),
      field("notlar", "textarea"),
      field("ad"),
    ];
    expect([...pairedFields(fields)]).toEqual(["correct", "sort_order"]);
    expect(isFullWidth(field("option_a", "text", { choice: "A" }))).toBe(true);
    expect(isFullWidth(field("exams", "relation"))).toBe(false);
  });

  it("set sorusunda Set–Sorunun türü ve Doğru şık–Sıra eşleşir; şıklar eşleşmez", () => {
    const items = RESOURCES.find((resource) => resource.key === "set-sorulari");
    expect([...pairedFields(items?.fields ?? [])]).toEqual(["set_id", "kind", "correct", "sort_order"]);
  });

  it("panelin bütün formlarında eşleşen alanlar çift sayıdadır ve hepsi tek satırlık kutudur", () => {
    const forms = [
      ...RESOURCES.map((resource) => resource.fields),
      ...[...PAGE_FORMS, ...SETTING_FORMS].map((form) => form.fields),
    ];
    for (const fields of forms) {
      const paired = pairedFields(fields);
      expect(paired.size % 2).toBe(0);
      for (const name of paired) {
        const kind = fields.find((item) => item.name === name)?.kind;
        expect(["textarea", "markdown", "lines", "relation", "bool", "image", "links", "theme"]).not.toContain(kind);
      }
    }
  });
});
