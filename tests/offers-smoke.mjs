import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatOffer,
  getWorkbookOfferKinds,
  isEnvelopeFile,
  offerFromWorkbookValue,
  parseOfferFromPdfText,
  sameOffer,
} from '../src/offers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sampleWorkbook = await fs.readFile(path.join(here, '..', 'public', 'sample', '600108 - RDs Stevens Point.xlsx'));
const sampleKinds = await getWorkbookOfferKinds(sampleWorkbook, 0, 1, 13);

assert.deepEqual(sampleKinds.slice(0, 4), ['percent', 'percent', 'percent', 'percent']);
assert.deepEqual(offerFromWorkbookValue(0.4, 'percent'), { kind: 'percent', value: 40 });
assert.deepEqual(offerFromWorkbookValue(100, 'dollar'), { kind: 'dollar', value: 100 });
assert.deepEqual(parseOfferFromPdfText('$100 SHOPPING SPREE TO REAL DEALS'), { kind: 'dollar', value: 100 });
assert.deepEqual(parseOfferFromPdfText('$10 OFF ENTIRE PURCHASE'), { kind: 'dollar', value: 10 });
assert.deepEqual(parseOfferFromPdfText('40% OFF ONE ITEM'), { kind: 'percent', value: 40 });
assert.equal(sameOffer({ kind: 'dollar', value: 20 }, { kind: 'percent', value: 20 }), false);
assert.equal(sameOffer({ kind: 'dollar', value: 20 }, { kind: 'dollar', value: 20 }), true);
assert.equal(formatOffer({ kind: 'dollar', value: 25 }, true), '$25 OFF');
assert.equal(isEnvelopeFile({ name: 'No Peeking Envelopes.pdf' }), true);
assert.equal(isEnvelopeFile({ name: '602052 - Burley Env.pdf' }), true);
assert.equal(isEnvelopeFile({ name: 'No Peeking Coupons.pdf' }), false);

console.log('Offer parsing smoke test passed.');
