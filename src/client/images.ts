// Görselleri göndermeden önce tarayıcıda küçültme: sitedeki soru formu (öğrenci fotoğrafları) ve yönetim paneli
// (Kendini Dene görselleri) kullanır. Telefonla çekilen 3-5 MB'lık fotoğraf birkaç yüz KB'a iner; sunucu ayrıca her
// görselin üst verisini (konum vb.) siler.

/** Görseli uzun kenarı en çok maxEdge piksel olacak biçimde JPEG'e çevirir; küçülmüyorsa dosyanın kendisini döner. */
export async function shrinkImage(file: File, maxEdge: number): Promise<File> {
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
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = `${file.name.replace(/\.[^.]+$/, "") || "fotograf"}.jpg`;
    return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}
