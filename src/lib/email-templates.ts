// E-posta metinleri. Her e-posta düz metin ve basit HTML olarak iki biçimde gönderilir.
import { escapeHtml } from "./markdown.ts";

interface Rendered {
  subject: string;
  text: string;
  html: string;
}

function layout(title: string, paragraphs: string[], action?: { label: string; url: string }): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.55">${p}</p>`).join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#ba4a33;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;display:inline-block;font-weight:600">${escapeHtml(action.label)}</a></p>`
    : "";
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f7f5ef;color:#003f72;font-family:Arial,Helvetica,sans-serif;font-size:16px">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<p style="margin:0 0 24px;font-size:20px;font-weight:700;color:#ba4a33">Kadir Başar</p>
${body}${button}
<p style="margin:32px 0 0;font-size:13px;color:#4a6a8a">Bu e-posta kadirbasar.com tarafından otomatik olarak gönderildi.</p>
</div></body></html>`;
}

export function questionAnsweredEmail(input: {
  trackingUrl: string;
  publicUrl: string | null;
  nickname: string;
}): Rendered {
  const greeting = input.nickname ? `Merhaba ${input.nickname},` : "Merhaba,";
  const lines = [
    greeting,
    "Sorduğunuz soru cevaplandı. Cevabı aşağıdaki bağlantıdan görebilirsiniz.",
    ...(input.publicUrl ? [`Sorunuz ve cevabı sitede de yayınlandı: ${input.publicUrl}`] : []),
  ];
  const footer =
    "Bu e-postayı, soru gönderirken cevaplandığında haber verilmesini istediğiniz için aldınız. E-posta adresiniz bu bildirimden sonra silindi.";
  return {
    subject: "Sorunuz cevaplandı",
    text: `${lines.join("\n\n")}\n\nCevabı görmek için: ${input.trackingUrl}\n\n${footer}\n\nKadir Başar\n`,
    html: layout(
      "Sorunuz cevaplandı",
      [
        escapeHtml(greeting),
        escapeHtml(lines[1] ?? ""),
        ...(input.publicUrl
          ? [
              `Sorunuz ve cevabı sitede de yayınlandı: <a href="${escapeHtml(input.publicUrl)}">${escapeHtml(input.publicUrl)}</a>`,
            ]
          : []),
        `<span style="font-size:13px;color:#4a6a8a">${escapeHtml(footer)}</span>`,
      ],
      { label: "Cevabı gör", url: input.trackingUrl },
    ),
  };
}

export function questionRejectedEmail(input: { trackingUrl: string; reason: string; nickname: string }): Rendered {
  const greeting = input.nickname ? `Merhaba ${input.nickname},` : "Merhaba,";
  const message = "Gönderdiğiniz soruyu bu kez cevaplayamadım.";
  const reason = input.reason ? `Açıklama: ${input.reason}` : "";
  const footer = "E-posta adresiniz bu bildirimden sonra silindi.";
  return {
    subject: "Sorunuz hakkında",
    text: [greeting, message, reason, `Ayrıntı: ${input.trackingUrl}`, footer, "Kadir Başar"]
      .filter(Boolean)
      .join("\n\n"),
    html: layout(
      "Sorunuz hakkında",
      [escapeHtml(greeting), escapeHtml(message), ...(reason ? [escapeHtml(reason)] : []), escapeHtml(footer)],
      { label: "Ayrıntıyı gör", url: input.trackingUrl },
    ),
  };
}

export function newQuestionEmail(input: {
  adminUrl: string;
  exam: string;
  excerpt: string;
  imageCount: number;
}): Rendered {
  const meta = [input.exam, input.imageCount > 0 ? `${input.imageCount} fotoğraf` : ""].filter(Boolean).join(" · ");
  return {
    subject: `Yeni soru${input.exam ? ` (${input.exam})` : ""}`,
    text: `Sitede yeni bir soru var.\n\n${meta}\n\n"${input.excerpt}"\n\nCevaplamak için: ${input.adminUrl}\n`,
    html: layout(
      "Yeni soru",
      ["Sitede yeni bir soru var.", escapeHtml(meta), `<em>“${escapeHtml(input.excerpt)}”</em>`],
      { label: "Soruyu aç", url: input.adminUrl },
    ),
  };
}

/** Yeni yorum ya da bir yoruma cevap (yönetici onayı bekliyor). Metinler yalnız alıntıdır; tamamı panelde. */
export function newCommentEmail(input: {
  adminUrl: string;
  question: string;
  excerpt: string;
  isReply: boolean;
  hasImage: boolean;
}): Rendered {
  const what = input.isReply ? "Bir yoruma cevap yazıldı" : "Bir soruya yorum yazıldı";
  const meta = [`Soru: “${input.question}”`, input.hasImage ? "1 fotoğraf" : ""].filter(Boolean).join(" · ");
  return {
    subject: input.isReply ? "Yeni cevap (onay bekliyor)" : "Yeni yorum (onay bekliyor)",
    text: `${what}; onayınızı bekliyor.\n\n${meta}\n\n“${input.excerpt}”\n\nOnaylamak ya da cevaplamak için: ${input.adminUrl}\n`,
    html: layout(
      input.isReply ? "Yeni cevap" : "Yeni yorum",
      [`${escapeHtml(what)}; onayınızı bekliyor.`, escapeHtml(meta), `<em>“${escapeHtml(input.excerpt)}”</em>`],
      { label: "Yorumu aç", url: input.adminUrl },
    ),
  };
}

export function contactMessageEmail(input: {
  adminUrl: string;
  name: string;
  email: string;
  phone: string;
  message: string;
}): Rendered {
  const lines = [
    `Ad Soyad: ${input.name}`,
    `E-posta: ${input.email}`,
    ...(input.phone ? [`Telefon: ${input.phone}`] : []),
  ];
  return {
    subject: `Yeni mesaj: ${input.name}`,
    text: `${lines.join("\n")}\n\n${input.message}\n\nBu e-postayı yanıtlarsanız yanıtınız doğrudan gönderene gider.\nPanelde: ${input.adminUrl}\n`,
    html: layout(
      "Yeni mesaj",
      [
        lines.map(escapeHtml).join("<br>"),
        escapeHtml(input.message).replace(/\n/g, "<br>"),
        '<span style="font-size:13px;color:#4a6a8a">Bu e-postayı yanıtlarsanız yanıtınız doğrudan gönderene gider.</span>',
      ],
      { label: "Panelde aç", url: input.adminUrl },
    ),
  };
}
