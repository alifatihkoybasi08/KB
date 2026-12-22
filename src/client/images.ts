// Görselleri göndermeden önce tarayıcıda küçültme: sitedeki soru formu (öğrenci fotoğrafları) ve yönetim paneli
// (Kendini Dene görselleri, kapaklar, sayfa fotoğrafları) kullanır. Telefonla çekilen 3-5 MB'lık fotoğraf birkaç yüz
// KB'a iner; sunucu ayrıca her görselin üst verisini (konum vb.) siler.

/** Görselde saydam yer var mı? Küçük bir kopyasına bakılır: kenarlardaki tek tük yarı saydam piksel sayılmaz. */
function hasTransparency(bitmap: ImageBitmap): boolean {
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return true;
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let clear = 0;
  for (let index = 3; index < data.length; index += 4) if ((data[index] ?? 255) < 128) clear += 1;
  return clear > (width * height) / 200;
}

/**
 * Görseli uzun kenarı en çok maxEdge piksel olacak biçimde JPEG'e çevirir; küçülmüyorsa dosyanın kendisini döner.
 * keepAlpha: arka planı saydam görsel (ör. kesilmiş portre) saydam kalır; WebP'ye, onu yazamayan tarayıcıda PNG'ye
 * çevrilir. Verilmezse saydam yerler beyaz olur.
 */
export async function shrinkImage(file: File, maxEdge: number, options: { keepAlpha?: boolean } = {}): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    // Zaten küçük bir JPEG ise yeniden kodlanmaz (kalite kaybı olmasın).
    if (scale === 1 && file.type === "image/jpeg" && file.size < 1.5 * 1024 * 1024) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    const transparent = options.keepAlpha === true && file.type !== "image/jpeg" && hasTransparency(bitmap);
    if (!transparent) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(bitmap, 0, 0, width, height);
    const wanted = transparent ? "image/webp" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, wanted, 0.85));
    if (!blob || blob.size >= file.size) return file;
    const extension = { "image/jpeg": "jpg", "image/webp": "webp" }[blob.type] ?? "png";
    const name = `${file.name.replace(/\.[^.]+$/, "") || "fotograf"}.${extension}`;
    return new File([blob], name, { type: blob.type, lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}
