import { describe, expect, it } from "vitest";
import { canonicalPath, decodePathPart } from "../../src/lib/http.ts";

describe("canonicalPath", () => {
  it("sondaki eğik çizgileri atar, baştakileri teke indirir", () => {
    expect(canonicalPath("/yayinlar/")).toBe("/yayinlar");
    expect(canonicalPath("/sorular/12-ana-dusunce//")).toBe("/sorular/12-ana-dusunce");
    expect(canonicalPath("//")).toBe("/");
    expect(canonicalPath("//example.com/")).toBe("/example.com");
    expect(canonicalPath("////example.com/yol/")).toBe("/example.com/yol");
  });

  it("sonuç hiçbir zaman başka siteye giden adres olmaz", () => {
    for (const path of ["//a.example/", "///a.example/", "/a//b/", "//", "/"]) {
      const result = canonicalPath(path);
      expect(result.startsWith("/"), path).toBe(true);
      expect(result.startsWith("//"), path).toBe(false);
      expect(new URL(result, "https://kadirbasar.com").host, path).toBe("kadirbasar.com");
    }
  });
});

describe("decodePathPart", () => {
  it("geçerli kodlamayı çözer, bozuk kodlamada null döner", () => {
    expect(decodePathPart("kapaklar/a%20b.jpg")).toBe("kapaklar/a b.jpg");
    expect(decodePathPart("%C3%A7")).toBe("ç");
    expect(decodePathPart("%FF")).toBeNull();
    expect(decodePathPart("a%C3")).toBeNull();
    expect(decodePathPart("%")).toBeNull();
  });
});
