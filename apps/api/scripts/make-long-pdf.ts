// Generates a long, table-heavy PDF for testing large uploads: 260 pages of tables
// with a scanned-looking chart image every 2 pages, so the file is well over 4 MB.
// The company and every figure are made up. Run: npm --prefix apps/api run samples:long
// Output: samples/long/harbor-logistics-statistical-report.pdf (git-ignored).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";

const out = path.resolve(import.meta.dirname, "../../../samples/long");
const PAGES = 260;

// Deterministic numbers, so the same file comes out every run.
let seed = 20251211;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const inr = (n: number) => {
  const s = Math.round(n).toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return rest ? `${rest},${last3}` : last3;
};

/** A greyscale PNG of a noisy bar chart, which compresses about as badly as a scan does. */
function chartPng(width: number, height: number): Buffer {
  const bars = Array.from({ length: 12 }, () => 0.2 + rand() * 0.75);
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const bar = bars[Math.floor((x / width) * bars.length)];
      const inBar = x % Math.floor(width / bars.length) > 6 && y > height * (1 - bar);
      const base = inBar ? 90 : 235;
      raw[y * (width + 1) + 1 + x] = Math.max(0, Math.min(255, base + Math.floor((rand() - 0.5) * 40)));
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const REGIONS = ["Pune", "Chennai", "Kolkata", "Ahmedabad", "Jaipur", "Kochi", "Indore", "Nagpur", "Lucknow", "Surat", "Vizag", "Mysuru"];
const LINES = ["Linehaul", "Last mile", "Cold chain", "Warehousing", "Returns", "Cross-dock"];

const pdf = await PDFDocument.create();
pdf.setTitle("Harbor Logistics Statistical Report 2025");
const font = await pdf.embedFont(StandardFonts.Helvetica);
const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

for (let n = 1; n <= PAGES; n++) {
  const page = pdf.addPage([595, 842]);
  page.drawText("Harbor Logistics Statistical Report 2025", { x: 50, y: 805, size: 8, font });
  page.drawText(`Page ${n} of ${PAGES}`, { x: 480, y: 805, size: 8, font });
  const region = REGIONS[(n - 1) % REGIONS.length];
  const line = LINES[Math.floor((n - 1) / REGIONS.length) % LINES.length];
  page.drawText(`Table ${n}: ${line} volumes and revenue, ${region} region`, { x: 50, y: 770, size: 13, font: bold });
  const header = ["Month", "Shipments", "Tonnes", "Revenue (INR)", "On-time %"];
  const widths = [90, 90, 80, 140, 80];
  let y = 740;
  const drawRow = (cells: string[], f = font) => {
    let x = 50;
    cells.forEach((c, i) => {
      page.drawText(c, { x, y, size: 9.5, font: f });
      x += widths[i];
    });
    y -= 15;
  };
  drawRow(header, bold);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let total = 0;
  for (const m of months) {
    const shipments = Math.floor(800 + rand() * 9000);
    const revenue = shipments * (900 + Math.floor(rand() * 2500));
    total += revenue;
    drawRow([`${m} 2025`, inr(shipments), inr(shipments * (0.4 + rand() * 2)), inr(revenue), `${(88 + rand() * 11).toFixed(1)}%`]);
  }
  drawRow(["Total", "", "", inr(total), ""], bold);
  y -= 10;
  // Facts that only appear deep in the file, for checking answers cite late pages.
  if (n === 231) {
    page.drawText("Note 231.1: The Pune Chakan warehouse lease runs until 31 March 2031 at an annual rent of INR 3,84,50,000.", { x: 50, y, size: 9.5, font });
    y -= 15;
  }
  if (n === 247) {
    page.drawText("Note 247.1: Cold chain spoilage write-offs for the year were INR 61,20,400, against a budget of INR 45,00,000.", { x: 50, y, size: 9.5, font });
    y -= 15;
  }
  page.drawText("Figures are unaudited management estimates. Revenue excludes GST.", { x: 50, y, size: 8, font });
  if (n % 2 === 1) {
    const img = await pdf.embedPng(chartPng(420, 220));
    page.drawImage(img, { x: 50, y: 120, width: 420, height: 220 });
    page.drawText(`Figure ${Math.ceil(n / 2)}: monthly shipments, ${region}`, { x: 50, y: 105, size: 8, font });
  }
}

fs.mkdirSync(out, { recursive: true });
const file = path.join(out, "harbor-logistics-statistical-report.pdf");
const bytes = await pdf.save({ useObjectStreams: false });
fs.writeFileSync(file, bytes);
console.log(`Wrote ${file}: ${PAGES} pages, ${(bytes.length / 1024 / 1024).toFixed(1)} MB`);
