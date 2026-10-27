import './styles.css';
import { readSheet } from 'read-excel-file/browser';
import { PDFDocument } from 'pdf-lib';

const SAMPLE = {
  workbook: '600108 - RDs Stevens Point.xlsx',
  pdfs: [
    '13801_ Product-2__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-3__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-4__No Peeking Coupons _ Christmas (Stuffed).pdf',
    '13801_ Product-5__No Peeking Coupons _ Christmas (Stuffed).pdf',
  ],
};

const PRODUCT_COUPON_MAP = { 2: 25, 3: 20, 4: 30, 5: 15 };
const state = { workbook: null, pdfs: [], rows: [], outputUrl: null };

const $ = (id) => document.getElementById(id);
const ui = {
  sampleButton: $('sampleButton'), workbookInput: $('workbookInput'), pdfInput: $('pdfInput'),
  workbookLabel: $('workbookLabel'), pdfLabel: $('pdfLabel'), emptyState: $('emptyState'), plan: $('plan'),
  overprintInput: $('overprintInput'), runRows: $('runRows'), orderedTotal: $('orderedTotal'),
  extraTotal: $('extraTotal'), finalTotal: $('finalTotal'), buildButton: $('buildButton'),
  buildLabel: $('buildLabel'), status: $('status'), progress: $('progress'), progressBar: $('progressBar'),
  downloadLink: $('downloadLink'),
};

function percentValue(value) {
  if (typeof value === 'number') return Math.abs(value) <= 1 ? value * 100 : value;
  const parsed = Number(String(value ?? '').replace('%', '').trim());
  if (!Number.isFinite(parsed)) return null;
  return Math.abs(parsed) <= 1 && !String(value).includes('%') ? parsed * 100 : parsed;
}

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

  const rows = sheet.slice(headerIndex + 1).map((row, index) => ({
    id: `${index}-${row[couponColumn]}`,
    coupon: percentValue(row[couponColumn]),
    quantity: quantityValue(row[quantityColumn]),
    pdfIndex: -1,
  })).filter((row) => row.coupon !== null && row.quantity !== null);

  if (!rows.length) throw new Error('No coupon quantities were found below the headers.');
  return rows;
}

function inferCouponFromFilename(name) {
  const product = name.match(/product[-_ ]?(\d+)/i);
  if (product && PRODUCT_COUPON_MAP[Number(product[1])]) return PRODUCT_COUPON_MAP[Number(product[1])];
  const direct = name.match(/(?:^|\D)(\d{1,2})(?:\s*%|\s*percent)(?:\D|$)/i);
  return direct ? Number(direct[1]) : null;
}

function autoAssign() {
  state.rows.forEach((row) => {
    row.pdfIndex = state.pdfs.findIndex((file) => inferCouponFromFilename(file.name) === row.coupon);
  });
}

function productionQuantity(row) {
  const rate = Math.max(0, Number(ui.overprintInput.value) || 0) / 100;
  return Math.ceil(row.quantity * (1 + rate));
}

function allReady() {
  return Boolean(state.workbook && state.rows.length && state.pdfs.length && state.rows.every((row) => row.pdfIndex >= 0));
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
  ui.pdfLabel.textContent = state.pdfs.length ? `${state.pdfs.length} PDF${state.pdfs.length === 1 ? '' : 's'} selected` : 'Choose all PDF files';

  if (hasPlan) {
    ui.runRows.innerHTML = state.rows.map((row, rowIndex) => {
      const options = ['<option value="-1">Select a PDF…</option>', ...state.pdfs.map((file, fileIndex) =>
        `<option value="${fileIndex}" ${fileIndex === row.pdfIndex ? 'selected' : ''}>${escapeHtml(file.name)}</option>`
      )].join('');
      return `<tr>
        <td><span class="coupon-badge">${row.coupon}%</span></td>
        <td>${row.quantity.toLocaleString()}</td>
        <td><strong>${productionQuantity(row).toLocaleString()}</strong></td>
        <td><select data-row="${rowIndex}" aria-label="PDF for ${row.coupon}% coupon">${options}</select></td>
      </tr>`;
    }).join('');

    const ordered = state.rows.reduce((sum, row) => sum + row.quantity, 0);
    const final = state.rows.reduce((sum, row) => sum + productionQuantity(row), 0);
    ui.orderedTotal.textContent = ordered.toLocaleString();
    ui.extraTotal.textContent = `+${(final - ordered).toLocaleString()}`;
    ui.finalTotal.textContent = final.toLocaleString();
  }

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

function setPdfs(files) {
  state.pdfs = [...files].sort((a, b) => a.name.localeCompare(b.name));
  autoAssign();
  revokeOutput();
  render();
}

async function fetchAsFile(path) {
  const response = await fetch(`/sample/${encodeURIComponent(path)}`);
  if (!response.ok) throw new Error(`Could not load ${path}.`);
  return new File([await response.blob()], path, { type: path.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function loadSample() {
  setBusy(true, 'Loading the Stevens Point files…');
  try {
    const [workbook, ...pdfs] = await Promise.all([fetchAsFile(SAMPLE.workbook), ...SAMPLE.pdfs.map(fetchAsFile)]);
    state.pdfs = pdfs;
    state.workbook = workbook;
    state.rows = await parseWorkbook(workbook);
    autoAssign();
    revokeOutput();
    render();
    ui.status.textContent = 'Stevens Point order loaded: 170 ordered, 180 pages with 5% overprint.';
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

async function generatePdf() {
  if (!allReady()) return;
  revokeOutput();
  setBusy(true, 'Preparing source PDFs…');
  ui.buildLabel.textContent = 'Building…';
  ui.progress.hidden = false;
  ui.progressBar.style.width = '0%';

  try {
    const output = await PDFDocument.create();
    output.setTitle('Real Deals Coupon Run');
    output.setSubject(`${ui.overprintInput.value}% overprint from ${state.workbook.name}`);
    output.setCreator('Coupon PDF Combiner');
    output.setProducer('Coupon PDF Combiner');

    const sources = await Promise.all(state.pdfs.map(async (file) => PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false })));
    const total = state.rows.reduce((sum, row) => sum + productionQuantity(row), 0);
    let completed = 0;

    for (const row of state.rows) {
      const source = sources[row.pdfIndex];
      const pageIndices = source.getPageIndices();
      for (let copy = 0; copy < productionQuantity(row); copy += 1) {
        const pages = await output.copyPages(source, pageIndices);
        pages.forEach((page) => output.addPage(page));
        completed += 1;
        if (completed % 8 === 0 || completed === total) {
          setProgress(completed, total);
          ui.status.textContent = `Adding coupon ${completed.toLocaleString()} of ${total.toLocaleString()}…`;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
    }

    ui.status.textContent = 'Finalizing the PDF…';
    const bytes = await output.save({ useObjectStreams: true });
    state.outputUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const baseName = state.workbook.name.replace(/\.(xlsx|xls)$/i, '');
    ui.downloadLink.href = state.outputUrl;
    ui.downloadLink.download = `${baseName} - combined coupons - ${ui.overprintInput.value}% overprint.pdf`;
    ui.downloadLink.hidden = false;
    ui.status.textContent = `Complete: ${output.getPageCount().toLocaleString()} pages, ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`;
    ui.downloadLink.focus();
  } catch (error) {
    console.error(error);
    ui.status.textContent = `Could not build the PDF: ${error.message}`;
  } finally {
    ui.buildLabel.textContent = 'Generate combined PDF';
    setBusy(false);
  }
}

ui.sampleButton.addEventListener('click', loadSample);
ui.workbookInput.addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try { await setWorkbook(file); } catch (error) { ui.status.textContent = error.message; }
});
ui.pdfInput.addEventListener('change', (event) => setPdfs(event.target.files));
ui.overprintInput.addEventListener('input', () => { revokeOutput(); render(); });
ui.runRows.addEventListener('change', (event) => {
  if (!event.target.matches('select[data-row]')) return;
  state.rows[Number(event.target.dataset.row)].pdfIndex = Number(event.target.value);
  revokeOutput();
  render();
});
ui.buildButton.addEventListener('click', generatePdf);

render();
