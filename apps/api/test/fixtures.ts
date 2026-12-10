import { PDFDocument, StandardFonts } from "pdf-lib";

/** Builds a small PDF with a heading, a paragraph and a 3-column table on page 2. */
export async function makeTablePdf(opts: { price?: string } = {}): Promise<Buffer> {
  const price = opts.price ?? "1,200";
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  const p1 = pdf.addPage([595, 842]);
  p1.drawText("Acme Service Agreement", { x: 50, y: 780, size: 18, font });
  p1.drawText("Either party may terminate this agreement with thirty days written notice.", { x: 50, y: 740, size: 11, font });

  const p2 = pdf.addPage([595, 842]);
  p2.drawText("Pricing schedule", { x: 50, y: 780, size: 14, font });
  const rows = [
    ["Plan", "Monthly fee", "Support hours"],
    ["Basic", "INR 499", "Email only"],
    ["Premium", `INR ${price}`, "24x7 phone"],
  ];
  rows.forEach((row, i) => {
    const y = 740 - i * 20;
    row.forEach((cell, j) => p2.drawText(cell, { x: 50 + j * 170, y, size: 11, font }));
  });
  return Buffer.from(await pdf.save());
}
