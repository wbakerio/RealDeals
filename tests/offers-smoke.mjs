import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import {
  formatOffer,
  findMatchingOfferIndex,
  getWorkbookOfferKinds,
  isEnvelopeFile,
  offerFromWorkbookValue,
  parseOfferFromPdfText,
  sameOffer,
} from '../src/offers.js';

const workbook = zipSync(Object.fromEntries(Object.entries({
  'xl/workbook.xml': '<workbook><sheet r:id="r1"/></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="9"/><xf numFmtId="7"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><c r="B2" s="0"/><c r="B3" s="1"/></worksheet>',
}).map(([name, xml]) => [name, strToU8(xml)])));
assert.deepEqual(await getWorkbookOfferKinds(workbook, 0, 1, 2), ['percent', 'dollar']);

assert.deepEqual(offerFromWorkbookValue(0.4, 'percent'), { kind: 'percent', value: 40 });
assert.deepEqual(offerFromWorkbookValue(100, 'dollar'), { kind: 'dollar', value: 100 });
assert.deepEqual(parseOfferFromPdfText('$100 SHOPPING SPREE TO REAL DEALS'), { kind: 'dollar', value: 100 });
assert.deepEqual(parseOfferFromPdfText('$10 OFF ENTIRE PURCHASE'), { kind: 'dollar', value: 10, scope: 'entire' });
assert.deepEqual(parseOfferFromPdfText('40% OFF ONE ITEM'), { kind: 'percent', value: 40, scope: 'one' });
assert.equal(sameOffer({ kind: 'dollar', value: 20 }, { kind: 'percent', value: 20 }), false);
assert.equal(sameOffer({ kind: 'dollar', value: 20 }, { kind: 'dollar', value: 20 }), true);
assert.equal(formatOffer({ kind: 'dollar', value: 25 }, true), '$25 OFF');
assert.equal(isEnvelopeFile({ name: 'No Peeking Envelopes.pdf' }), true);
assert.equal(isEnvelopeFile({ name: '602052 - Burley Env.pdf' }), true);
assert.equal(isEnvelopeFile({ name: 'No Peeking Coupons.pdf' }), false);

for (const amount of [15, 20, 25, 30, 12.5]) {
  for (const phrase of ['Entire', 'OFF ENTIRE PURCHASE', 'off your whole purchase', 'percent off total purchase']) {
    const label = phrase.startsWith('percent') ? `${amount} ${phrase}` : `${amount}% ${phrase}`;
    assert.deepEqual(offerFromWorkbookValue(label), { kind: 'percent', value: amount, scope: 'entire' });
  }
  for (const phrase of ['One', 'OFF ONE ITEM', 'off any single item', 'off 1 item', 'OFF\nSINGLE-ITEM']) {
    assert.deepEqual(offerFromWorkbookValue(`${amount}% ${phrase}`), { kind: 'percent', value: amount, scope: 'one' });
  }
}
assert.equal(offerFromWorkbookValue(null), null);
assert.equal(offerFromWorkbookValue('Total Coupons'), null);
const entire = offerFromWorkbookValue('20% Entire');
const one = offerFromWorkbookValue('20% One');
assert.equal(sameOffer(entire, one), false);
assert.equal(findMatchingOfferIndex([one, entire], entire), 1);
assert.equal(findMatchingOfferIndex([one, entire], one), 0);
assert.equal(findMatchingOfferIndex([one, entire], { kind: 'percent', value: 20 }), -1);
assert.equal(findMatchingOfferIndex([one], { kind: 'percent', value: 20 }), 0);
assert.equal(findMatchingOfferIndex([one, one], one), -1);
assert.equal(formatOffer(entire, true), '20% OFF Entire Purchase');

console.log('Offer parsing smoke test passed.');
