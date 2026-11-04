import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSheet } from 'read-excel-file/node';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const sample = path.join(root, 'public', 'sample');
const outputDir = path.resolve(root, '..', 'output', 'pdf');
const workbookPath = path.join(sample, '600108 - RDs Stevens Point.xlsx');
const mapping = new Map([
  [30, '13801_ Product-4__No Peeking Coupons _ Christmas (Stuffed).pdf'],
  [25, '13801_ Product-2__No Peeking Coupons _ Christmas (Stuffed).pdf'],
  [20, '13801_ Product-3__No Peeking Coupons _ Christmas (Stuffed).pdf'],
  [15, '13801_ Product-5__No Peeking Coupons _ Christmas (Stuffed).pdf'],
]);

const rows = await readSheet(workbookPath);
const jobs = rows.slice(1)
  .map((row) => ({ coupon: Number(row[1]) * 100, quantity: Number(row[2]) }))
  .filter((row) => Number.isFinite(row.coupon) && Number.isFinite(row.quantity) && row.quantity > 0)
  .map((row, sourceIndex) => ({ ...row, sourceIndex, production: Math.ceil(row.quantity * 1.05), filename: mapping.get(row.coupon) }))
  .sort((left, right) => left.production - right.production || left.sourceIndex - right.sourceIndex);

if (jobs.some((job) => !job.filename)) throw new Error('A workbook coupon is missing its PDF mapping.');
const output = await PDFDocument.create();
const overviewFont = await output.embedFont(StandardFonts.Helvetica);
const separatorFont = await output.embedFont(StandardFonts.HelveticaBold);
const pieceWidth = 8.5 * 72;
const pieceHeight = 3.66 * 72;

function centered(page, text, size, y) {
  const width = separatorFont.widthOfTextAtSize(text, size);
  page.drawText(text, { x: (page.getWidth() - width) / 2, y, size, font: separatorFont, color: rgb(0, 0, 0) });
}

function addSeparator(job) {
  const width = pieceWidth;
  const height = pieceHeight;
  const page = output.addPage([width, height]);
  const border = 36;
  page.drawRectangle({ x: 0, y: 0, width, height: border, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: 0, y: height - border, width, height: border, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: 0, y: border, width: border, height: height - border * 2, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: width - border, y: border, width: border, height: height - border * 2, color: rgb(0, 0, 0) });
  centered(page, 'NEXT STACK', 14, height / 2 + 40);
  centered(page, `${job.coupon}% OFF`, 34, height / 2 - 5);
  centered(page, `${job.production} COUPONS`, 16, height / 2 - 38);
}

function addOverview() {
  const page = output.addPage([pieceWidth, pieceHeight]);
  const margin = 24;
  const couponTotal = jobs.reduce((sum, job) => sum + job.production, 0);
  page.drawRectangle({ x: margin / 2, y: margin / 2, width: pieceWidth - margin, height: pieceHeight - margin, borderColor: rgb(0.06, 0.09, 0.16), borderWidth: 2 });
  page.drawRectangle({ x: margin / 2, y: pieceHeight - 62, width: pieceWidth - margin, height: 50, color: rgb(0.06, 0.09, 0.16) });
  const title = 'PRINT FILE OVERVIEW';
  page.drawText(title, { x: (pieceWidth - separatorFont.widthOfTextAtSize(title, 18)) / 2, y: pieceHeight - 43, size: 18, font: separatorFont, color: rgb(1, 1, 1) });
  page.drawText('5% OVERPRINT INCLUDED', { x: margin + 6, y: pieceHeight - 82, size: 8, font: separatorFont, color: rgb(0.25, 0.3, 0.38) });
  page.drawText('COUPON TYPE', { x: margin + 6, y: pieceHeight - 105, size: 8, font: separatorFont });
  page.drawText('PRINT QTY', { x: pieceWidth - margin - 92, y: pieceHeight - 105, size: 8, font: separatorFont });
  page.drawLine({ start: { x: margin + 6, y: pieceHeight - 111 }, end: { x: pieceWidth - margin - 6, y: pieceHeight - 111 }, thickness: 0.75, color: rgb(0.65, 0.68, 0.72) });
  const firstRowY = pieceHeight - 132;
  const rowStep = Math.min(24, (firstRowY - 58) / Math.max(1, jobs.length - 1));
  jobs.forEach((job, index) => {
    const y = firstRowY - index * rowStep;
    page.drawText(`${job.coupon}% OFF`, { x: margin + 6, y, size: 11, font: separatorFont });
    const quantity = job.production.toLocaleString();
    page.drawText(quantity, { x: pieceWidth - margin - 6 - separatorFont.widthOfTextAtSize(quantity, 11), y, size: 11, font: separatorFont });
  });
  const summary = `Coupon pieces: ${couponTotal} | Separator pieces: ${jobs.length - 1} | Overview piece: 1`;
  page.drawText(summary, { x: (pieceWidth - overviewFont.widthOfTextAtSize(summary, 8)) / 2, y: 27, size: 8, font: overviewFont });
}

addOverview();

for (let jobIndex = 0; jobIndex < jobs.length; jobIndex += 1) {
  const job = jobs[jobIndex];
  const source = await PDFDocument.load(await fs.readFile(path.join(sample, job.filename)));
  const sourcePages = await output.embedPages(source.getPages());
  if (jobIndex > 0) addSeparator(job);
  for (let index = 0; index < job.production; index += 1) {
    sourcePages.forEach((embeddedPage) => {
      const page = output.addPage([pieceWidth, pieceHeight]);
      page.drawPage(embeddedPage, { x: 0, y: 0, width: pieceWidth, height: pieceHeight });
    });
  }
}

await fs.mkdir(outputDir, { recursive: true });
const outputPath = path.join(outputDir, '600108 - RDs Stevens Point - combined coupons - 5% overprint.pdf');
await fs.writeFile(outputPath, await output.save({ useObjectStreams: true }));

const sheetWidth = 17 * 72;
const sheetHeight = 11 * 72;
const imposed = await PDFDocument.create();
const serializedOutput = await PDFDocument.load(await output.save({ useObjectStreams: false }));
const embeddedPages = await imposed.embedPages(serializedOutput.getPages());
const sheetCount = Math.ceil(embeddedPages.length / 6);
const verticalOffset = (sheetHeight - pieceHeight * 3) / 2;
for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex += 1) {
  const sheet = imposed.addPage([sheetWidth, sheetHeight]);
  for (let slot = 0; slot < 6; slot += 1) {
    const logicalIndex = slot * sheetCount + sheetIndex;
    if (logicalIndex >= embeddedPages.length) continue;
    const column = slot % 2;
    const row = Math.floor(slot / 2);
    sheet.drawPage(embeddedPages[logicalIndex], {
      x: column * pieceWidth,
      y: sheetHeight - verticalOffset - (row + 1) * pieceHeight,
      width: pieceWidth,
      height: pieceHeight,
    });
  }
}
const imposedPath = path.join(outputDir, '600108 - RDs Stevens Point - 6-up cut stacks - 11x17 - 5% overprint.pdf');
await fs.writeFile(imposedPath, await imposed.save({ useObjectStreams: false }));

const expectedCoupons = jobs.reduce((sum, job) => sum + job.production, 0);
const expected = 1 + expectedCoupons + jobs.length - 1;
const reopened = await PDFDocument.load(await fs.readFile(outputPath));
if (expectedCoupons !== 180 || expected !== 184 || reopened.getPageCount() !== expected) {
  throw new Error(`Expected 1 overview, 180 coupon pages, and 3 separators; found ${reopened.getPageCount()} total pages.`);
}
const reopenedImposed = await PDFDocument.load(await fs.readFile(imposedPath));
const firstSheet = reopenedImposed.getPage(0).getSize();
if (reopenedImposed.getPageCount() !== 31 || firstSheet.width !== sheetWidth || firstSheet.height !== sheetHeight) {
  throw new Error(`Expected 31 imposed 11 × 17 sheets; found ${reopenedImposed.getPageCount()} at ${firstSheet.width} × ${firstSheet.height} points.`);
}

console.log(JSON.stringify({ outputPath, pages: reopened.getPageCount(), imposedPath, imposedSheets: reopenedImposed.getPageCount(), jobs }, null, 2));
