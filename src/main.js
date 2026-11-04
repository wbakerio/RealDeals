import './styles.css';
import { readSheet } from 'read-excel-file/browser';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  formatOffer,
  getWorkbookOfferKinds,
  isEnvelopeFile,
  offerFromWorkbookValue,
  parseOfferFromPdfText,
  sameOffer,
} from './offers.js';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const SAMPLE = {
  workbook: '600108 - RDs Stevens Point.xlsx',
  pdfs: [
    '13801_ Product-2__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-3__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-4__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-5__No Peeking Coupons _ Christmas (Stuffed).pdf',
  ],
};

const state = { workbook: null, pdfs: [], pdfOffers: [], ignoredPdfCount: 0, rows: [], outputUrl: null, outputMode: 'single' };
const SHEET_WIDTH = 17 * 72;
const SHEET_HEIGHT = 11 * 72;
const PIECE_WIDTH = 8.5 * 72;
const PIECE_HEIGHT = 3.66 * 72;
const PIECES_PER_SHEET = 6;

const $ = (id) => document.getElementById(id);
const ui = {
  sampleButton: $('sampleButton'), workbookInput: $('workbookInput'), pdfInput: $('pdfInput'),
  workbookPicker: $('workbookPicker'), pdfPicker: $('pdfPicker'),
  workbookLabel: $('workbookLabel'), pdfLabel: $('pdfLabel'), emptyState: $('emptyState'), plan: $('plan'),
  overprintInput: $('overprintInput'), runRows: $('runRows'), orderedTotal: $('orderedTotal'),
  extraTotal: $('extraTotal'), finalTotal: $('finalTotal'), buildButton: $('buildButton'),
  outputTotal: $('outputTotal'), outputTotalLabel: $('outputTotalLabel'), cutNote: $('cutNote'),
  buildLabel: $('buildLabel'), status: $('status'), progress: $('progress'), progressBar: $('progressBar'),
  downloadLink: $('downloadLink'),
};

function quantityValue(value) {
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : null;
}

async function parseWorkbook(file) {
  const sheet = await readSheet(file);
  const headerIndex = sheet.findIndex((row) => row.some((cell) => String(cell ?? '').trim().toLowerCase() === 'coupon'));
  if (headerIndex < 0) throw new Error('Could not find a “Coupon” header in the workbook.');
  const headers = sheet[headerIndex].map((cell) => String(cell ?? '').trim().toLowerCase());
  const couponColumn = headers.indexOf('coupon');
  const quantityColumn = headers.indexOf('quantity');
  if (couponColumn < 0 || quantityColumn < 0) throw new Error('The workbook needs Coupon and Quantity columns.');

  const dataRows = sheet.slice(headerIndex + 1);
  const offerKinds = await getWorkbookOfferKinds(file, headerIndex, couponColumn, dataRows.length);
  const rows = dataRows.map((row, index) => ({
    id: `${index}-${row[couponColumn]}`,
    sourceIndex: index,
    offer: offerFromWorkbookValue(row[couponColumn], offerKinds[index]),
    quantity: quantityValue(row[quantityColumn]),
    pdfIndex: -1,
  })).filter((row) => row.offer !== null && row.quantity !== null);

  if (!rows.length) throw new Error('No coupon quantities were found below the headers.');
  return rows;
}

function autoAssign() {
  state.rows.forEach((row) => {
    row.pdfIndex = state.pdfOffers.findIndex((offer) => sameOffer(offer, row.offer));
  });
}

async function detectCouponFromPdf(file) {
  const loadingTask = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await loadingTask.promise;
  let text = '';
  try {
    for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 3); pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      text += ` ${content.items.map((item) => item.str || '').join(' ')}`;
    }
  } finally {
    if (typeof pdf.destroy === 'function') await pdf.destroy();
    else if (typeof loadingTask.destroy === 'function') await loadingTask.destroy();
  }
  return parseOfferFromPdfText(text);
}

function productionQuantity(row) {
  const rate = Math.max(0, Number(ui.overprintInput.value) || 0) / 100;
  return Math.ceil(row.quantity * (1 + rate));
}

function orderedRows() {
  return [...state.rows].sort((left, right) => productionQuantity(left) - productionQuantity(right) || left.sourceIndex - right.sourceIndex);
}

function allReady() {
  return Boolean(state.workbook && state.rows.length && state.pdfs.length && state.rows.every((row) => row.pdfIndex >= 0));
}

function logicalPageCount() {
  return 1 + state.rows.reduce((sum, row) => sum + productionQuantity(row), 0) + Math.max(0, state.rows.length - 1);
}

function downloadPageCount() {
  const logical = logicalPageCount();
  return state.outputMode === 'imposed' ? Math.ceil(logical / PIECES_PER_SHEET) : logical;
}

function revokeOutput() {
  if (state.outputUrl) URL.revokeObjectURL(state.outputUrl);
  state.outputUrl = null;
  ui.downloadLink.hidden = true;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

function render() {
  const hasPlan = state.rows.length > 0;
  ui.emptyState.hidden = hasPlan;
  ui.plan.hidden = !hasPlan;
  ui.workbookLabel.textContent = state.workbook?.name || 'Choose .xlsx file';
  ui.pdfLabel.textContent = state.pdfs.length
    ? `${state.pdfs.length} coupon PDF${state.pdfs.length === 1 ? '' : 's'} selected${state.ignoredPdfCount ? ` • ${state.ignoredPdfCount} envelope ignored` : ''}`
    : (state.ignoredPdfCount ? `${state.ignoredPdfCount} envelope PDF ignored` : 'Choose all PDF files');

  if (hasPlan) {
    ui.runRows.innerHTML = orderedRows().map((row) => {
      const file = row.pdfIndex >= 0 ? state.pdfs[row.pdfIndex] : null;
      const offerLabel = formatOffer(row.offer, true);
      return `<tr>
        <td><span class="coupon-badge">${formatOffer(row.offer)}</span></td>
        <td>${row.quantity.toLocaleString()}</td>
        <td><strong>${productionQuantity(row).toLocaleString()}</strong></td>
        <td>${file
          ? `<div class="detected-file"><span class="match-check">✓</span><span><strong>${escapeHtml(file.name)}</strong><small>Read from PDF: ${offerLabel}</small></span></div>`
          : `<div class="detected-file no-match"><span>!</span><span><strong>No matching PDF</strong><small>The app did not find “${offerLabel}” in the selected coupon files.</small></span></div>`}
        </td>
      </tr>`;
    }).join('');

    const ordered = state.rows.reduce((sum, row) => sum + row.quantity, 0);
    const final = state.rows.reduce((sum, row) => sum + productionQuantity(row), 0);
    ui.orderedTotal.textContent = ordered.toLocaleString();
    ui.extraTotal.textContent = `+${(final - ordered).toLocaleString()}`;
    ui.finalTotal.textContent = final.toLocaleString();
    ui.outputTotal.textContent = downloadPageCount().toLocaleString();
    ui.outputTotalLabel.textContent = state.outputMode === 'imposed' ? '11 × 17 sheets' : 'PDF pages';
  }

  document.querySelectorAll('.mode-button').forEach((button) => {
    const active = button.dataset.mode === state.outputMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  ui.cutNote.hidden = state.outputMode !== 'imposed';
  ui.buildLabel.textContent = state.outputMode === 'imposed' ? 'Generate 6-up PDF' : 'Generate combined PDF';
  ui.buildButton.disabled = !allReady();
  if (allReady()) ui.status.textContent = 'Ready to build. Review the assignments, then generate the file.';
}

async function setWorkbook(file) {
  state.workbook = file;
  state.rows = await parseWorkbook(file);
  autoAssign();
  revokeOutput();
  render();
}

async function setPdfs(files) {
  const selected = [...files];
  state.ignoredPdfCount = selected.filter(isEnvelopeFile).length;
  state.pdfs = selected.filter((file) => !isEnvelopeFile(file)).sort((a, b) => a.name.localeCompare(b.name));
  if (!state.pdfs.length) {
    state.pdfOffers = [];
    autoAssign();
    revokeOutput();
    render();
    ui.status.textContent = state.ignoredPdfCount
      ? 'Only envelope artwork was selected. Envelope PDFs are ignored; select the coupon PDFs.'
      : 'Select at least one coupon PDF.';
    return;
  }
  ui.status.textContent = `Reading coupon text from ${state.pdfs.length} PDF${state.pdfs.length === 1 ? '' : 's'}…`;
  state.pdfOffers = await Promise.all(state.pdfs.map(detectCouponFromPdf));
  autoAssign();
  revokeOutput();
  render();
  const unresolved = state.pdfOffers.filter((offer) => offer === null).length;
  const messages = [];
  if (state.ignoredPdfCount) messages.push(`${state.ignoredPdfCount} envelope PDF${state.ignoredPdfCount === 1 ? '' : 's'} ignored`);
  if (unresolved) messages.push(`${unresolved} coupon PDF${unresolved === 1 ? '' : 's'} did not contain a readable percent-off or dollar-off offer`);
  if (messages.length) ui.status.textContent = `${messages.join('. ')}.`;
}

async function fetchAsFile(path) {
  const response = await fetch(`${import.meta.env.BASE_URL}sample/${encodeURIComponent(path)}`);
  if (!response.ok) throw new Error(`Could not load ${path}.`);
  return new File([await response.blob()], path, { type: path.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function loadSample() {
  setBusy(true, 'Loading the Stevens Point files…');
  try {
    const [workbook, ...pdfs] = await Promise.all([fetchAsFile(SAMPLE.workbook), ...SAMPLE.pdfs.map(fetchAsFile)]);
    state.pdfs = pdfs;
    state.pdfOffers = await Promise.all(pdfs.map(detectCouponFromPdf));
    state.ignoredPdfCount = 0;
    state.workbook = workbook;
    state.rows = await parseWorkbook(workbook);
    autoAssign();
    revokeOutput();
    render();
    ui.status.textContent = 'Stevens Point order loaded: 1 overview + 180 coupon pages + 3 separators = 184 PDF pages.';
  } catch (error) {
    ui.status.textContent = error.message;
  } finally {
    setBusy(false);
  }
}

function setBusy(busy, label = '') {
  ui.sampleButton.disabled = busy;
  ui.buildButton.disabled = busy || !allReady();
  if (label) ui.status.textContent = label;
}

function setProgress(done, total) {
  ui.progress.hidden = false;
  ui.progressBar.style.width = `${Math.round((done / total) * 100)}%`;
}

function drawCenteredText(page, text, font, size, y, color = rgb(0, 0, 0)) {
  const width = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: (page.getWidth() - width) / 2, y, size, font, color });
}

function addRunOverview(output, rows, regularFont, boldFont) {
  const page = output.addPage([PIECE_WIDTH, PIECE_HEIGHT]);
  const margin = 24;
  const couponTotal = rows.reduce((sum, row) => sum + productionQuantity(row), 0);
  const separatorTotal = Math.max(0, rows.length - 1);

  page.drawRectangle({
    x: margin / 2,
    y: margin / 2,
    width: PIECE_WIDTH - margin,
    height: PIECE_HEIGHT - margin,
    borderColor: rgb(0.06, 0.09, 0.16),
    borderWidth: 2,
  });
  page.drawRectangle({
    x: margin / 2,
    y: PIECE_HEIGHT - 62,
    width: PIECE_WIDTH - margin,
    height: 50,
    color: rgb(0.06, 0.09, 0.16),
  });
  drawCenteredText(page, 'PRINT FILE OVERVIEW', boldFont, 18, PIECE_HEIGHT - 43, rgb(1, 1, 1));
  page.drawText(`${Math.max(0, Number(ui.overprintInput.value) || 0)}% OVERPRINT INCLUDED`, {
    x: margin + 6,
    y: PIECE_HEIGHT - 82,
    size: 8,
    font: boldFont,
    color: rgb(0.25, 0.3, 0.38),
  });
  page.drawText('COUPON TYPE', { x: margin + 6, y: PIECE_HEIGHT - 105, size: 8, font: boldFont });
  page.drawText('PRINT QTY', { x: PIECE_WIDTH - margin - 92, y: PIECE_HEIGHT - 105, size: 8, font: boldFont });
  page.drawLine({
    start: { x: margin + 6, y: PIECE_HEIGHT - 111 },
    end: { x: PIECE_WIDTH - margin - 6, y: PIECE_HEIGHT - 111 },
    thickness: 0.75,
    color: rgb(0.65, 0.68, 0.72),
  });

  const firstRowY = PIECE_HEIGHT - 132;
  const lastRowY = 58;
  const rowStep = rows.length > 1 ? Math.min(24, (firstRowY - lastRowY) / (rows.length - 1)) : 0;
  const rowFontSize = rows.length > 7 ? 9 : 11;
  rows.forEach((row, index) => {
    const y = firstRowY - index * rowStep;
    page.drawText(formatOffer(row.offer, true), { x: margin + 6, y, size: rowFontSize, font: boldFont });
    const quantity = productionQuantity(row).toLocaleString();
    const quantityWidth = boldFont.widthOfTextAtSize(quantity, rowFontSize);
    page.drawText(quantity, {
      x: PIECE_WIDTH - margin - 6 - quantityWidth,
      y,
      size: rowFontSize,
      font: boldFont,
    });
  });

  const summary = `Coupon pieces: ${couponTotal.toLocaleString()} | Separator pieces: ${separatorTotal.toLocaleString()} | Overview piece: 1`;
  drawCenteredText(page, summary, regularFont, 8, 27);
}

function addStackSeparator(output, nextRow, font) {
  const width = PIECE_WIDTH;
  const height = PIECE_HEIGHT;
  const page = output.addPage([width, height]);
  const border = 36;
  page.drawRectangle({ x: 0, y: 0, width, height: border, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: 0, y: height - border, width, height: border, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: 0, y: border, width: border, height: height - border * 2, color: rgb(0, 0, 0) });
  page.drawRectangle({ x: width - border, y: border, width: border, height: height - border * 2, color: rgb(0, 0, 0) });
  const center = height / 2;
  drawCenteredText(page, 'NEXT STACK', font, 14, center + 40);
  drawCenteredText(page, formatOffer(nextRow.offer, true), font, 34, center - 5);
  drawCenteredText(page, `${productionQuantity(nextRow).toLocaleString()} COUPONS`, font, 16, center - 38);
}

async function imposeCutStacks(logical) {
  // Serialize and reopen before embedding. PDF-lib can otherwise leave nested
  // cross-document page resources unresolved in browser-generated PDFs.
  const logicalBytes = await logical.save({ useObjectStreams: false });
  const serializedLogical = await PDFDocument.load(logicalBytes);
  const imposed = await PDFDocument.create();
  imposed.setTitle('Real Deals Coupon Run - 6-up Cut Stacks');
  imposed.setSubject('11 × 17 inch landscape, 2 columns × 3 rows, 8.5 × 3.66 inch pieces');
  imposed.setCreator('Coupon PDF Combiner');
  imposed.setProducer('Coupon PDF Combiner');
  const embeddedPages = await imposed.embedPages(serializedLogical.getPages());
  const sheetCount = Math.ceil(embeddedPages.length / PIECES_PER_SHEET);
  const verticalOffset = (SHEET_HEIGHT - PIECE_HEIGHT * 3) / 2;

  for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex += 1) {
    const sheet = imposed.addPage([SHEET_WIDTH, SHEET_HEIGHT]);
    for (let slot = 0; slot < PIECES_PER_SHEET; slot += 1) {
      const logicalIndex = slot * sheetCount + sheetIndex;
      if (logicalIndex >= embeddedPages.length) continue;
      const column = slot % 2;
      const row = Math.floor(slot / 2);
      sheet.drawPage(embeddedPages[logicalIndex], {
        x: column * PIECE_WIDTH,
        y: SHEET_HEIGHT - verticalOffset - (row + 1) * PIECE_HEIGHT,
        width: PIECE_WIDTH,
        height: PIECE_HEIGHT,
      });
    }
    if (sheetIndex % 4 === 0 || sheetIndex === sheetCount - 1) {
      ui.status.textContent = `Imposing sheet ${(sheetIndex + 1).toLocaleString()} of ${sheetCount.toLocaleString()}…`;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }
  return imposed;
}

async function generatePdf() {
  if (!allReady()) return;
  revokeOutput();
  setBusy(true, 'Preparing source PDFs…');
  ui.buildLabel.textContent = 'Building…';
  ui.progress.hidden = false;
  ui.progressBar.style.width = '0%';

  try {
    const logical = await PDFDocument.create();
    logical.setTitle('Real Deals Coupon Run');
    logical.setSubject(`${ui.overprintInput.value}% overprint from ${state.workbook.name}`);
    logical.setCreator('Coupon PDF Combiner');
    logical.setProducer('Coupon PDF Combiner');
    const overviewFont = await logical.embedFont(StandardFonts.Helvetica);
    const separatorFont = await logical.embedFont(StandardFonts.HelveticaBold);

    const sources = await Promise.all(state.pdfs.map(async (file) => PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false })));
    const embeddedSources = await Promise.all(sources.map((source) => logical.embedPages(source.getPages())));
    const total = state.rows.reduce((sum, row) => sum + productionQuantity(row), 0);
    let completed = 0;
    const runOrder = orderedRows();
    addRunOverview(logical, runOrder, overviewFont, separatorFont);

    for (let rowIndex = 0; rowIndex < runOrder.length; rowIndex += 1) {
      const row = runOrder[rowIndex];
      const sourcePages = embeddedSources[row.pdfIndex];
      if (rowIndex > 0) addStackSeparator(logical, row, separatorFont);
      for (let copy = 0; copy < productionQuantity(row); copy += 1) {
        sourcePages.forEach((embeddedPage) => {
          const page = logical.addPage([PIECE_WIDTH, PIECE_HEIGHT]);
          page.drawPage(embeddedPage, { x: 0, y: 0, width: PIECE_WIDTH, height: PIECE_HEIGHT });
        });
        completed += 1;
        if (completed % 8 === 0 || completed === total) {
          setProgress(completed, total);
          ui.status.textContent = `Adding coupon ${completed.toLocaleString()} of ${total.toLocaleString()}…`;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
    }

    ui.status.textContent = state.outputMode === 'imposed' ? 'Building 6-up cut-stack sheets…' : 'Finalizing the PDF…';
    const finalDocument = state.outputMode === 'imposed' ? await imposeCutStacks(logical) : logical;
    const bytes = await finalDocument.save({ useObjectStreams: state.outputMode !== 'imposed' });
    state.outputUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const baseName = state.workbook.name.replace(/\.xlsx$/i, '');
    ui.downloadLink.href = state.outputUrl;
    const modeSuffix = state.outputMode === 'imposed' ? '6-up cut stacks - 11x17' : 'single pages';
    ui.downloadLink.download = `${baseName} - ${modeSuffix} - ${ui.overprintInput.value}% overprint.pdf`;
    ui.downloadLink.hidden = false;
    ui.status.textContent = state.outputMode === 'imposed'
      ? `Complete: ${finalDocument.getPageCount().toLocaleString()} imposed 11 × 17 sheets, ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`
      : `Complete: ${finalDocument.getPageCount().toLocaleString()} single pages, ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`;
    ui.downloadLink.focus();
  } catch (error) {
    console.error(error);
    ui.status.textContent = `Could not build the PDF: ${error.message}`;
  } finally {
    ui.buildLabel.textContent = state.outputMode === 'imposed' ? 'Generate 6-up PDF' : 'Generate combined PDF';
    setBusy(false);
  }
}

async function loadWorkbookFiles(files) {
  const workbookFiles = [...files].filter((file) => /\.xlsx$/i.test(file.name));
  if (!workbookFiles.length) {
    ui.status.textContent = 'Drop an .xlsx quantity sheet on the Quantity sheet tile.';
    return;
  }
  setBusy(true, 'Reading the quantity sheet…');
  try {
    await setWorkbook(workbookFiles[0]);
    if (!state.pdfs.length) ui.status.textContent = 'Quantity sheet loaded. Select or drop the coupon PDFs.';
  } catch (error) {
    ui.status.textContent = error.message;
  } finally {
    setBusy(false);
  }
}

async function loadPdfFiles(files) {
  const pdfFiles = [...files].filter((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
  if (!pdfFiles.length) {
    ui.status.textContent = 'Drop one or more PDF files on the Coupon artwork tile.';
    return;
  }
  setBusy(true, 'Reading coupon text from the selected PDFs…');
  try {
    await setPdfs(pdfFiles);
    if (!state.workbook && state.pdfs.length) ui.status.textContent = 'Coupon PDFs loaded. Select or drop the quantity sheet.';
  } catch (error) {
    ui.status.textContent = `Could not read the PDFs: ${error.message}`;
  } finally {
    setBusy(false);
  }
}

function bindFileDrop(tile, onFiles) {
  const activate = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    tile.classList.add('drag-active');
  };
  tile.addEventListener('dragenter', activate);
  tile.addEventListener('dragover', activate);
  tile.addEventListener('dragleave', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!tile.contains(event.relatedTarget)) tile.classList.remove('drag-active');
  });
  tile.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    tile.classList.remove('drag-active');
    if (event.dataTransfer?.files?.length) void onFiles(event.dataTransfer.files);
  });
}

ui.sampleButton.addEventListener('click', loadSample);
ui.workbookInput.addEventListener('change', (event) => { void loadWorkbookFiles(event.target.files); });
ui.pdfInput.addEventListener('change', (event) => { void loadPdfFiles(event.target.files); });
bindFileDrop(ui.workbookPicker, loadWorkbookFiles);
bindFileDrop(ui.pdfPicker, loadPdfFiles);
ui.overprintInput.addEventListener('input', () => { revokeOutput(); render(); });
document.querySelectorAll('.mode-button').forEach((button) => button.addEventListener('click', () => {
  state.outputMode = button.dataset.mode;
  revokeOutput();
  render();
}));
ui.buildButton.addEventListener('click', generatePdf);

render();
