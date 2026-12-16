// Word masaüstünden kopyalanmış bir ders notunun panodaki hâli (Windows'ta Word'ün yazdığı biçim; yapı Word'ünkü gibi,
// metin bu test için yazıldı). Word panoya aynı içeriği birkaç biçimde koyar:
//
//   * HTML (WORD_HTML): biçimler stil sayfasında ve style özniteliklerinde; listeler mso-list stilli paragraflardır
//     (gerçek <ul>/<ol> değil); resmin adresi bilgisayardaki geçici bir dosyadır (file:///), tarayıcı onu okuyamaz.
//   * RTF (WORD_RTF): resmin kendisi burada onaltılık olarak durur. Word her resmi iki kez yazar: asıl resim
//     (\shppict, PNG) ve eski programlar için yedeği (\nonshppict, WMF).
//   * Düz metin (WORD_TEXT).
import { fromBase64, PNG_24x16 } from "./images.ts";

const LIST_MARKER_SPACE = "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ";

/** Word'ün liste paragrafı: im (madde imi ya da numara) ayrı bir span'dadır ve mso-list:Ignore ile işaretlidir. */
function listParagraph(
  position: "First" | "Middle" | "Last",
  list: string,
  level: number,
  marker: string,
  text: string,
) {
  const indent = level > 1 ? `margin-left:${36 * level}.0pt;mso-add-space:auto;` : "";
  const font = marker === "·" ? "font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:Symbol" : "";
  return (
    `<p class=MsoListParagraphCxSp${position} style='${indent}text-indent:-18.0pt;mso-list:${list} level${level} lfo1'>` +
    `<![if !supportLists]><span style='${font}'><span style='mso-list:Ignore'>${marker}` +
    `<span style='font:7.0pt "Times New Roman"'>${LIST_MARKER_SPACE}</span></span></span><![endif]>${text}<o:p></o:p></p>`
  );
}

const CELL = "width=302 valign=top style='width:226.55pt;border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt'";
const CELL_TEXT = "class=MsoNormal style='margin-bottom:0cm;line-height:normal'";
const TEMP = "file:///C:/Users/Kullanici/AppData/Local/Temp/msohtmlclip1/01";

export const WORD_HTML = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Word.Document>
<meta name=Generator content="Microsoft Word 15">
<link rel=File-List href="${TEMP}/clip_filelist.xml">
<style>
<!--
 /* Font Definitions */
 @font-face {font-family:Calibri; panose-1:2 15 5 2 2 2 4 3 2 4;}
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal {margin-top:0cm; margin-bottom:8.0pt; line-height:107%;
   font-size:11.0pt; font-family:"Calibri",sans-serif;}
 h1 {mso-style-link:"Başlık 1 Char"; margin-top:12.0pt; font-size:16.0pt; color:#2F5496; font-weight:normal;}
 h2 {mso-style-link:"Başlık 2 Char"; font-size:13.0pt; color:#2F5496; font-weight:normal;}
 p.MsoQuote, li.MsoQuote, div.MsoQuote {margin-top:10.0pt; text-align:center; font-style:italic; color:#404040;}
 span.Vurgu {mso-style-name:Vurgu; color:#C00000; font-weight:bold;}
 @list l0:level1 {mso-level-number-format:bullet; mso-level-text:\\F0B7; font-family:Symbol;}
 @list l1:level1 {mso-level-tab-stop:none; mso-level-number-position:left; text-indent:-18.0pt;}
-->
</style>
</head>
<body lang=TR style='tab-interval:35.4pt;word-wrap:break-word'>
<!--StartFragment-->
<h1>Paragrafın Yapısı<o:p></o:p></h1>
<p class=MsoNormal>Paragrafın <b>ana düşüncesi</b> çoğu zaman <span style='color:#C00000'>giriş cümlesinde</span>
verilir. <span style='background:yellow;mso-highlight:yellow'>Bu cümleyi bulun.</span><o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<h2>Cümlelerin görevleri<o:p></o:p></h2>
${listParagraph("First", "l0", 1, "·", "Giriş cümlesi")}
${listParagraph("Middle", "l0", 2, "o", "Konuyu tanıtır")}
${listParagraph("Last", "l0", 1, "·", "Gelişme cümleleri")}
${listParagraph("First", "l1", 1, "1.", "Konuyu bulun.")}
${listParagraph("Last", "l1", 1, "2.", "Ana düşünceyi yazın.")}
<p class=MsoQuote>Okumak, düşünmenin yarısıdır.<o:p></o:p></p>
<p class=MsoNormal align=center style='text-align:center'><i>Ortalanmış not</i><o:p></o:p></p>
<p class=MsoNormal>H<sub>2</sub>O ve x<sup>2</sup>; <u>altı çizili</u>, <s>üstü çizili</s>,
<span style='color:#7F7F7F'>gri yazı</span>, <span class=Vurgu>Word'ün vurgusu</span> ve
<a href="https://ornek.test/kaynak">bağlantı</a>.<o:p></o:p></p>
<p class=MsoNormal style='mso-hide:all'>Gizli yazı<o:p></o:p></p>
<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0
 style='border-collapse:collapse;border:none;mso-border-alt:solid windowtext .5pt;mso-yfti-tbllook:1184'>
 <tr style='mso-yfti-irow:0;mso-yfti-firstrow:yes'>
  <td ${CELL}><p ${CELL_TEXT}><b>Cümle<o:p></o:p></b></p></td>
  <td ${CELL}><p ${CELL_TEXT}><b>Görevi<o:p></o:p></b></p></td>
 </tr>
 <tr style='mso-yfti-irow:1;mso-yfti-lastrow:yes'>
  <td ${CELL}><p ${CELL_TEXT}>Giriş<o:p></o:p></p></td>
  <td ${CELL}><p ${CELL_TEXT}>Konuyu tanıtır<o:p></o:p></p></td>
 </tr>
</table>
<p class=MsoNormal><span style='mso-no-proof:yes'><!--[if gte vml 1]><v:shape id="Resim_x0020_1"
 o:spid="_x0000_i1025" type="#_x0000_t75" style='width:18pt;height:12pt;visibility:visible'>
 <v:imagedata src="${TEMP}/clip_image001.png" o:title=""/></v:shape><![endif]--><![if !vml]><img width=24
height=16 src="${TEMP}/clip_image002.png" v:shapes="Resim_x0020_1"><![endif]></span><o:p></o:p></p>
<span style='font-size:11.0pt;line-height:107%'><br clear=all style='mso-special-character:line-break;
page-break-before:always'></span>
<p class=MsoNormal>Son satır.<o:p></o:p></p>
<!--EndFragment-->
</body>
</html>`;

const PNG_HEX = Array.from(fromBase64(PNG_24x16), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Word onaltılık veriyi 128 karakterlik satırlara böler. */
function wrapHex(hex: string): string {
  return hex.replace(/(.{128})/g, "$1\r\n");
}

// Word'ün eski programlar için yazdığı WMF yedeğinin başı (tarayıcı gösteremez; yedek atlanmalı).
const WMF_HEX = "010009000003a20000000000".repeat(4);

export const WORD_RTF = [
  "{\\rtf1\\adeflang1025\\ansi\\ansicpg1254\\uc1\\adeff31507\\deff0{\\fonttbl{\\f0\\fbidi \\froman\\fcharset162 Times New Roman;}}",
  "{\\*\\generator Microsoft Word 15;}\\pard\\plain Paragraf\\'fdn Yap\\'fds\\'fd\\par",
  // İçinde kaçışlı ayraç olan bir alan: grup sayımı şaşmamalı.
  '{\\field{\\*\\fldinst HYPERLINK "https://ornek.test/kaynak" \\\\o "\\{ayraç\\}"}{\\fldrslt bağlantı}}\\par',
  "{\\*\\shppict{\\pict{\\*\\picprop\\shplid1025{\\sp{\\sn shapeType}{\\sv 75}}{\\sp{\\sn fFlipH}{\\sv 0}}}",
  "\\picscalex100\\picscaley100\\piccropl0\\piccropr0\\piccropt0\\piccropb0\\picw635\\pich423\\picwgoal360\\pichgoal240",
  `\\pngblip\\bliptag-1234567890{\\*\\blipuid b669d52a0a1b2c3d4e5f60718293a4b5}${wrapHex(PNG_HEX)}}}`,
  "{\\nonshppict{\\pict\\picscalex100\\picscaley100\\piccropl0\\piccropr0\\piccropt0\\piccropb0\\picw635\\pich423",
  `\\picwgoal360\\pichgoal240\\wmetafile8\\bliptag-1234567890\\blipupi96 ${WMF_HEX}}}`,
  "\\par Son sat\\'fdr.\\par}",
].join("\r\n");

export const WORD_TEXT =
  "Paragrafın Yapısı\nParagrafın ana düşüncesi çoğu zaman giriş cümlesinde verilir. Bu cümleyi bulun.\nSon satır.";

/**
 * WORD_HTML yapıştırılıp resmi yüklenince notun metni (kaydedilen HTML). Resmin anahtarı yüklemede rastgele üretilir:
 * yerinde ANAHTAR yazar.
 */
export const WORD_EXPECTED_HTML = [
  "<h2>Paragrafın Yapısı</h2>",
  '<p>Paragrafın <strong>ana düşüncesi</strong> çoğu zaman <span class="vurgu">giriş cümlesinde</span> verilir. <mark>Bu cümleyi bulun.</mark></p>',
  "<p></p>",
  "<h3>Cümlelerin görevleri</h3>",
  "<ul><li><p>Giriş cümlesi</p><ul><li><p>Konuyu tanıtır</p></li></ul></li><li><p>Gelişme cümleleri</p></li></ul>",
  "<ol><li><p>Konuyu bulun.</p></li><li><p>Ana düşünceyi yazın.</p></li></ol>",
  '<blockquote><p class="orta"><em>Okumak, düşünmenin yarısıdır.</em></p></blockquote>',
  '<p class="orta"><em>Ortalanmış not</em></p>',
  '<p>H<sub>2</sub>O ve x<sup>2</sup>; <u>altı çizili</u>, <s>üstü çizili</s>, gri yazı, <strong><span class="vurgu">Word\'ün vurgusu</span></strong> ve bağlantı.</p>',
  "<table><tbody><tr><th><p>Cümle</p></th><th><p>Görevi</p></th></tr><tr><td><p>Giriş</p></td><td><p>Konuyu tanıtır</p></td></tr></tbody></table>",
  '<p><img data-gorsel="ANAHTAR" width="24" height="16" alt=""></p>',
  "<p>Son satır.</p>",
].join("");
