// A small, self-contained WordprocessingML document. All user content goes
// into escaped text nodes. No macros, external links or remote resources.
import { strToU8, zipSync } from "fflate";

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const navy = "15364B";
const teal = "086E69";

function escapeText(value: string) {
  return value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const styles = {
  title: [36, navy, true, 30, 110],
  label: [18, teal, true, 0, 80],
  heading: [25, teal, true, 220, 85],
  text: [21, navy, false, 60, 80],
  note: [18, "465F70", false, 80, 60],
  warning: [19, "A04815", true, 50, 90],
  header: [18, "FFFFFF", true, 60, 60],
  cell: [19, navy, false, 55, 55],
  sequence: [17, navy, false, 55, 55],
} as const;

export function paragraph(text: string, style: keyof typeof styles = "text", right = false, newPage = false) {
  const [size, color, bold, before, after] = styles[style];
  const font = style === "sequence" ? "Courier New" : "Arial";
  return `<w:p><w:pPr>${bold ? "<w:keepNext/>" : ""}${newPage ? "<w:pageBreakBefore/>" : ""}
    <w:spacing w:before="${before}" w:after="${after}" w:line="267" w:lineRule="auto"/>
    <w:jc w:val="${right ? "right" : "left"}"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/>${bold ? "<w:b/>" : ""}
    <w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr>
    <w:t xml:space="preserve">${escapeText(text)}</w:t></w:r></w:p>`;
}

// Widths in twentieths of a point. A4 with 1,000-twip side margins.
export function table(widths: number[], rows: string[][], numericFrom = Infinity, sequences: number[] = []) {
  const grid = widths.map(w => `<w:gridCol w:w="${w}"/>`).join("");
  const body = rows.map((row, i) => {
    const fill = i === 0 ? navy : i % 2 ? "EAF4F4" : "F4F7FA";
    const cells = row.map((value, j) => {
      const style = i === 0 ? "header" : sequences.includes(j) ? "sequence" : "cell";
      return `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${widths[j]}"/>
        <w:shd w:val="clear" w:fill="${fill}"/><w:vAlign w:val="center"/></w:tcPr>
        ${paragraph(value, style, j >= numericFrom)}</w:tc>`;
    }).join("");
    return `<w:tr><w:trPr><w:cantSplit/>${i === 0 ? "<w:tblHeader/>" : ""}</w:trPr>${cells}</w:tr>`;
  }).join("");
  return `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="9900"/><w:tblLayout w:type="fixed"/>
    <w:tblCellMar><w:left w:type="dxa" w:w="85"/><w:right w:type="dxa" w:w="85"/></w:tblCellMar>
    </w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`;
}

export function wordDocument(parts: string[]): Blob {
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/word/document.xml" ContentType="${mime}.main+xml"/></Types>`),
    "_rels/.rels": strToU8(xml + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    "word/document.xml": strToU8(xml + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>${parts.join("")}<w:sectPr><w:pgSz w:w="11900" w:h="16838"/>
      <w:pgMar w:top="1080" w:bottom="1080" w:left="1000" w:right="1000" w:header="540" w:footer="540" w:gutter="0"/>
      </w:sectPr></w:body></w:document>`),
  });
  return new Blob([new Uint8Array(bytes)], { type: mime });
}
