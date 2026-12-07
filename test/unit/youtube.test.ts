import { describe, expect, it } from "vitest";
import { embedUrl, parseYouTubeId, parseYouTubeStart, watchUrl } from "../../src/lib/youtube.ts";

describe("YouTube bağlantıları", () => {
  it("bilinen bütün bağlantı biçimlerinden video kimliğini çıkarır", () => {
    const id = "rvXsxW7CtYk";
    for (const input of [
      id,
      `https://www.youtube.com/watch?v=${id}&list=PL5kIOunpmSBOsvV7FIl5BILxoinDrOAxL&index=12`,
      `https://youtube.com/watch?v=${id}`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}?t=90`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}?start=5`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/live/${id}`,
      `  https://music.youtube.com/watch?v=${id}  `,
    ]) {
      expect(parseYouTubeId(input), input).toBe(id);
    }
  });

  it("YouTube dışı ve bozuk bağlantıları reddeder", () => {
    for (const input of [
      "https://evil.example/watch?v=rvXsxW7CtYk",
      "https://www.youtube.com.evil.example/watch?v=rvXsxW7CtYk",
      "https://www.youtube.com/watch?v=kisa",
      "https://www.youtube.com/@BenimHocam",
      "javascript:alert(1)",
      "",
    ]) {
      expect(parseYouTubeId(input), input).toBeNull();
    }
  });

  it("başlangıç zamanını saniyeye çevirir", () => {
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk?t=90")).toBe(90);
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk?t=90s")).toBe(90);
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk?t=1m30s")).toBe(90);
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk?t=1h2m3s")).toBe(3723);
    expect(parseYouTubeStart("https://www.youtube.com/embed/rvXsxW7CtYk?start=42")).toBe(42);
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk")).toBeNull();
    expect(parseYouTubeStart("https://youtu.be/rvXsxW7CtYk?t=abc")).toBeNull();
  });

  it("izleme ve gömme adreslerini üretir", () => {
    expect(watchUrl("rvXsxW7CtYk", 90)).toBe("https://www.youtube.com/watch?v=rvXsxW7CtYk&t=90s");
    expect(embedUrl("rvXsxW7CtYk", 90)).toBe(
      "https://www.youtube-nocookie.com/embed/rvXsxW7CtYk?autoplay=1&rel=0&modestbranding=1&start=90",
    );
  });
});
