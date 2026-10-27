import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSheet } from 'read-excel-file/node';
import { PDFDocument } from 'pdf-lib';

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
  .map((row) => ({ ...row, production: Math.ceil(row.quantity * 1.05), filename: mapping.get(row.coupon) }));

if (jobs.some((job) => !job.filename)) throw new Error('A workbook coupon is missing its PDF mapping.');
const output = await PDFDocument.create();

for (const job of jobs) {
  const source = await PDFDocument.load(await fs.readFile(path.join(sample, job.filename)));
  for (let index = 0; index < job.production; index += 1) {
    const pages = await output.copyPages(source, source.getPageIndices());
    pages.forEach((page) => output.addPage(page));
  }
}

await fs.mkdir(outputDir, { recursive: true });
const outputPath = path.join(outputDir, '600108 - RDs Stevens Point - combined coupons - 5% overprint.pdf');
await fs.writeFile(outputPath, await output.save({ useObjectStreams: true }));

const expected = jobs.reduce((sum, job) => sum + job.production, 0);
const reopened = await PDFDocument.load(await fs.readFile(outputPath));
if (expected !== 180 || reopened.getPageCount() !== expected) {
  throw new Error(`Expected 180 pages; found ${reopened.getPageCount()}.`);
}

console.log(JSON.stringify({ outputPath, pages: reopened.getPageCount(), jobs }, null, 2));
