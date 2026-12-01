import { strFromU8, unzipSync } from 'fflate';

function decodeXml(value = '') {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function tagAttributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((match) => [match[1], decodeXml(match[2])]),
  );
}

function firstSheetPath(files) {
  const workbook = strFromU8(files['xl/workbook.xml']);
  const relationships = strFromU8(files['xl/_rels/workbook.xml.rels']);
  const sheetTag = workbook.match(/<(?:\w+:)?sheet\b[^>]*>/i)?.[0];
  if (!sheetTag) return 'xl/worksheets/sheet1.xml';
  const relationId = tagAttributes(sheetTag)['r:id'];
  const relationshipTag = [...relationships.matchAll(/<(?:\w+:)?Relationship\b[^>]*\/?\s*>/gi)]
    .map((match) => match[0])
    .find((tag) => tagAttributes(tag).Id === relationId);
  const target = relationshipTag ? tagAttributes(relationshipTag).Target : 'worksheets/sheet1.xml';
  const normalized = target.replace(/\\/g, '/').replace(/^\//, '');
  return normalized.startsWith('xl/') ? normalized : `xl/${normalized}`;
}

function columnName(index) {
  let value = index + 1;
  let name = '';
  while (value > 0) {
    value -= 1;
    name = String.fromCharCode(65 + (value % 26)) + name;
    value = Math.floor(value / 26);
  }
  return name;
}

function numberFormatKinds(stylesXml) {
  const customFormats = new Map();
  for (const match of stylesXml.matchAll(/<(?:\w+:)?numFmt\b[^>]*\/?\s*>/gi)) {
    const attrs = tagAttributes(match[0]);
    customFormats.set(Number(attrs.numFmtId), attrs.formatCode || '');
  }

  const cellXfs = stylesXml.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/i)?.[1] || '';
  return [...cellXfs.matchAll(/<(?:\w+:)?xf\b[^>]*\/?\s*>/gi)].map((match) => {
    const numFmtId = Number(tagAttributes(match[0]).numFmtId || 0);
    const code = customFormats.get(numFmtId) || '';
    if (/\$|\[\$/.test(code) || [5, 6, 7, 8, 44].includes(numFmtId)) return 'dollar';
    if (/%/.test(code) || [9, 10].includes(numFmtId)) return 'percent';
    return null;
  });
}

async function bytesFrom(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
  throw new Error('Unsupported workbook input.');
}

export async function getWorkbookOfferKinds(input, headerIndex, couponColumn, rowCount) {
  const files = unzipSync(await bytesFrom(input));
  const sheetPath = firstSheetPath(files);
  const sheetXml = strFromU8(files[sheetPath]);
  const stylesXml = files['xl/styles.xml'] ? strFromU8(files['xl/styles.xml']) : '';
  const styles = numberFormatKinds(stylesXml);
  const cellStyles = new Map();

  for (const match of sheetXml.matchAll(/<(?:\w+:)?c\b[^>]*>/gi)) {
    const attrs = tagAttributes(match[0]);
    if (attrs.r) cellStyles.set(attrs.r, Number(attrs.s || 0));
  }

  const column = columnName(couponColumn);
  return Array.from({ length: rowCount }, (_, index) => {
    const excelRow = headerIndex + index + 2;
    return styles[cellStyles.get(`${column}${excelRow}`)] || null;
  });
}

function numericValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Number(String(value ?? '').replace(/[$,%\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

export function offerFromWorkbookValue(value, formatKind = null) {
  const text = String(value ?? '').trim();
  const describedOffer = parseOfferFromPdfText(text);
  if (describedOffer) return describedOffer;
  const number = numericValue(value);
  if (number === null) return null;
  if (formatKind === 'dollar' || text.includes('$')) return { kind: 'dollar', value: number };
  const percent = formatKind === 'percent' || text.includes('%') || Math.abs(number) <= 1
    ? (Math.abs(number) <= 1 && !text.includes('%') ? number * 100 : number)
    : number;
  return { kind: 'percent', value: percent };
}

export function parseOfferFromPdfText(text) {
  const normalized = String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const percent = /\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b)/i.exec(normalized);
  const dollar = /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/i.exec(normalized);
  if (!percent && !dollar) return null;
  const isDollar = dollar && (!percent || dollar.index < percent.index);
  const match = isDollar ? dollar : percent;
  const offer = { kind: isDollar ? 'dollar' : 'percent', value: Number(match[1].replace(/,/g, '')) };
  // Read only the words immediately following the amount, not terms in the fine print.
  const description = normalized.slice(match.index + match[0].length)
    .replace(/^[\s,:-]*(?:off\b\s*)?(?:(?:of|on)\b\s*)?(?:your\b\s*)?/i, '');
  if (/^(?:entire|whole|total)\b|^(?:all\s+items|everything)\b/i.test(description)) offer.scope = 'entire';
  else if (/^(?:any\s+)?(?:one|single|1)(?:[\s-]+(?:item|purchase))?\b/i.test(description)) offer.scope = 'one';
  return offer;
}

export function sameOffer(left, right) {
  return Boolean(left && right && left.kind === right.kind && Math.abs(left.value - right.value) < 0.0001
    && (!left.scope || !right.scope || left.scope === right.scope));
}

export function findMatchingOfferIndex(offers, requested) {
  const candidates = offers.map((offer, index) => ({ offer, index }))
    .filter(({ offer }) => sameOffer(offer, requested));
  const exact = requested?.scope ? candidates.filter(({ offer }) => offer.scope === requested.scope) : [];
  const matches = exact.length ? exact : candidates;
  // Never silently choose the first file when multiple designs fit the row.
  return matches.length === 1 ? matches[0].index : -1;
}

export function formatOffer(offer, includeOff = false) {
  if (!offer) return '';
  const value = Number.isInteger(offer.value) ? String(offer.value) : String(Number(offer.value.toFixed(2)));
  const label = offer.kind === 'dollar' ? `$${value}` : `${value}%`;
  const scope = offer.scope === 'entire' ? ' Entire Purchase' : offer.scope === 'one' ? ' One Item' : '';
  return `${label}${includeOff ? ' OFF' : ''}${scope}`;
}

export function isEnvelopeFile(file) {
  return /\b(?:env|envelopes?)\b/i.test(file?.name || '');
}
