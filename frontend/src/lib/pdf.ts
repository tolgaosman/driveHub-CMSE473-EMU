export interface PdfSection {
  heading: string;
  rows: { label: string; value: string }[];
}

export interface PdfDocumentInput {
  filename: string;
  title: string;
  subtitle: string;
  badge?: string;
  highlightLabel?: string;
  highlightValue?: string;
  sections: PdfSection[];
  footerLeft?: string;
  footerRight?: string;
}

/** Sanitize Unicode characters to clean WinAnsi / ASCII for Type1 Helvetica PDF streams */
function sanitizePdfText(input: string): string {
  const map: Record<string, string> = {
    ş: 's', Ş: 'S', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I',
    ö: 'o', Ö: 'O', ü: 'u', Ü: 'U', ç: 'c', Ç: 'C',
    '₺': 'TL ', '£': 'GBP ', '—': '-', '–': '-', '·': '-', '✓': 'OK', '’': "'", '‘': "'",
  };
  const replaced = input.replace(/[şŞğĞıİöÖüÜçÇ₺£—–·✓’‘]/g, (ch) => map[ch] ?? ch);
  return replaced
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/** Generate a valid, styled A4 PDF 1.4 binary and trigger browser download */
export function downloadSimplePdf(doc: PdfDocumentInput): void {
  const cmds: string[] = [];

  // A4: 595 x 842 pt
  // Dark header banner
  cmds.push('0.10 0.10 0.10 rg 0 752 595 90 re f');
  // Sky-blue accent bar under header
  cmds.push('0.05 0.65 0.91 rg 0 748 595 4 re f');

  // Brand + Title inside banner
  cmds.push(`BT /F2 20 Tf 1 1 1 rg 42 802 Td (DriveHub) Tj ET`);
  cmds.push(`BT /F2 13 Tf 0.22 0.74 0.97 rg 42 780 Td (${sanitizePdfText(doc.title)}) Tj ET`);
  cmds.push(`BT /F1 9 Tf 0.78 0.78 0.76 rg 42 764 Td (${sanitizePdfText(doc.subtitle)}) Tj ET`);

  if (doc.badge) {
    cmds.push(`BT /F2 9 Tf 0.90 0.90 0.88 rg 400 804 Td (${sanitizePdfText(doc.badge)}) Tj ET`);
  }

  let y = 716;

  // Optional highlight box (e.g., Final Settled Price)
  if (doc.highlightLabel && doc.highlightValue) {
    cmds.push(`0.96 0.96 0.95 rg 42 ${y - 44} 511 54 re f`);
    cmds.push(`0.05 0.65 0.91 rg 42 ${y - 44} 4 54 re f`);
    cmds.push(`BT /F1 9 Tf 0.42 0.42 0.40 rg 58 ${y - 8} Td (${sanitizePdfText(doc.highlightLabel)}) Tj ET`);
    cmds.push(`BT /F2 20 Tf 0.05 0.65 0.91 rg 58 ${y - 32} Td (${sanitizePdfText(doc.highlightValue)}) Tj ET`);
    y -= 72;
  }

  // Sections
  for (const section of doc.sections) {
    if (y < 110) break;
    cmds.push(`BT /F2 11 Tf 0.12 0.12 0.12 rg 42 ${y} Td (${sanitizePdfText(section.heading.toUpperCase())}) Tj ET`);
    cmds.push(`0.84 0.84 0.82 RG 0.8 w 42 ${y - 6} m 553 ${y - 6} l S`);
    y -= 24;

    for (const row of section.rows) {
      if (y < 85) break;
      cmds.push(`BT /F1 9.5 Tf 0.42 0.42 0.40 rg 46 ${y} Td (${sanitizePdfText(row.label)}) Tj ET`);
      cmds.push(`BT /F2 9.5 Tf 0.10 0.10 0.10 rg 220 ${y} Td (${sanitizePdfText(row.value)}) Tj ET`);
      cmds.push(`0.92 0.92 0.90 RG 0.4 w 46 ${y - 6} m 553 ${y - 6} l S`);
      y -= 20;
    }
    y -= 14;
  }

  // Footer
  cmds.push('0.84 0.84 0.82 RG 0.6 w 42 56 m 553 56 l S');
  if (doc.footerLeft) {
    cmds.push(`BT /F1 8 Tf 0.45 0.45 0.43 rg 42 40 Td (${sanitizePdfText(doc.footerLeft)}) Tj ET`);
  }
  if (doc.footerRight) {
    cmds.push(`BT /F1 8 Tf 0.45 0.45 0.43 rg 350 40 Td (${sanitizePdfText(doc.footerRight)}) Tj ET`);
  }

  const stream = cmds.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj',
    `6 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.filename.endsWith('.pdf') ? doc.filename : `${doc.filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

