// Logonun solundaki animasyon (src/views/public/layout.tsx). Sayfa açılınca dosyadaki tur sayısı kadar oynar ve son
// karede durur; tur sayısını sunucu dosyaya yazar (src/lib/animation.ts), bunun için betik gerekmez. Bu betik
// animasyonu üstüne gelince ya da dokununca baştan oynatır. Tarayıcılar aynı adresteki bitmiş bir animasyonu yeniden
// başlatmaz: dosya bir kez (tarayıcı önbelleğinden) okunur ve her oynatmada ondan yeni bir blob: adresi üretilir.
// "Hareketi azalt" ayarı açıksa sayfa ilk kareyi gösterir ve animasyon yeniden oynatılmaz.

export function initMascot(): void {
  const image = document.querySelector<HTMLImageElement>("img[data-mascot]");
  // Sayfa açılınca oynama süresi (ms); hareketsiz görselde 0.
  const playMs = Number(image?.dataset.mascot ?? "0");
  if (!image || !(playMs > 0) || typeof URL.createObjectURL !== "function") return;
  const address = image.src;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let file: Promise<Blob> | null = null;
  let shown = "";
  // Animasyon oynarken yeniden başlatılmaz (fare üstünde gidip gelince titremesin).
  let busyUntil = performance.now() + playMs;
  if (!image.complete) {
    image.addEventListener(
      "load",
      () => {
        busyUntil = performance.now() + playMs;
      },
      { once: true },
    );
  }

  const replay = (): void => {
    const now = performance.now();
    if (reduce.matches || now < busyUntil) return;
    busyUntil = now + playMs;
    file ??= fetch(address).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.blob();
    });
    file
      .then((blob) => {
        const next = URL.createObjectURL(blob);
        const listening = new AbortController();
        const settle = (loaded: boolean) => {
          listening.abort();
          if (loaded) {
            if (shown) URL.revokeObjectURL(shown);
            shown = next;
            busyUntil = performance.now() + playMs;
          } else {
            URL.revokeObjectURL(next);
            image.src = shown || address;
          }
        };
        image.addEventListener("load", () => settle(true), { signal: listening.signal });
        image.addEventListener("error", () => settle(false), { signal: listening.signal });
        image.src = next;
      })
      .catch(() => {
        // Dosya okunamadıysa (bağlantı koptu) sonraki denemede yeniden istenir.
        file = null;
        busyUntil = 0;
      });
  };
  image.addEventListener("mouseenter", replay);
  image.addEventListener("click", replay);
}
