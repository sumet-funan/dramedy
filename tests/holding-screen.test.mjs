import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holdingsFromItems, readHoldingRows } from '../js/holding-screen.js';

const box = (text, x0, y0, x1, height = 50, score = 0.99) => ({
  text, score, poly: [[x0, y0], [x1, y0], [x1, y0 + height], [x0, y0 + height]],
});

// Placed as on the broker's screen. Every stock and figure is made up.
const stock = (y, ticker, value, percent, result) => [
  box(ticker, 185, y, 300),
  box(value, 640, y, 797),
  box(percent, 925, y, 1138),
  box('C 20.00%', 188, y + 85, 363, 45),
  box('≈ 3,400.00 THB', 555, y + 90, 794, 38),
  box(result, 916, y + 83, 1136, 53),
];
const detail = (y, shares, price, perShare, total) => [
  box('จำนวนหุ้นคงเหลือ', 70, y, 354),
  box('ราคา (USD) และ % เปลี่ยน 1 วัน', 500, y, 1020),
  box(shares, 67, y + 75, 294),
  box(price, 501, y + 77, 658),
  box('-1.25%', 505, y + 142, 676, 43),
  box('ต้นทุนต่อหุ้น (USD)', 66, y + 242, 394, 62),
  box('ต้นทุนรวม (USD)', 498, y + 242, 794, 62),
  box('ซื้อ-ขาย', 962, y + 285, 1100),
  box(perShare, 67, y + 329, 280),
  box(total, 499, y + 329, 652),
];
const open = (y) => [
  ...stock(y, 'AAAA', '110.00', '+10.00%', '(+10.00 USD)'),
  ...detail(y + 236, '2.5000000', '44.00', '40.0000', '100.00'),
];
const read = (items, saved = {}, known = []) => readHoldingRows([holdingsFromItems(items)], saved, known);

test('an open stock gives every figure, just as it was read', () => {
  const { entries, closed } = read(open(800));
  assert.deepEqual(entries, [{
    ticker: 'AAAA', shares: '2.5000000', perShare: '40.0000', total: '100.00', unrealized: '10', checks: [],
  }]);
  assert.deepEqual(closed, []);
});

test('the figures under an open stock are not taken by the next one', () => {
  const { entries, closed } = read([
    ...open(800), ...stock(1560, 'BBBB', '1,150.00', '-8.00%', '(-100.00 USD)'),
  ]);
  assert.equal(entries.length, 1);
  assert.deepEqual(closed, ['BBBB']);
});

test('a closed stock brings a new result when its cost is the one saved', () => {
  const items = stock(800, 'BBBB', '1,150.00', '-8.00%', '(-100.00 USD)');
  assert.deepEqual(read(items, { BBBB: { total: 1250 } }).entries, [{
    ticker: 'BBBB', shares: '', perShare: '', total: '', unrealized: '-100', checks: [],
  }]);
  // Bought more since, or a trade without a share count: the shares have to be seen.
  assert.deepEqual(read(items, { BBBB: { total: 900 } }).closed, ['BBBB']);
  assert.deepEqual(read(items, { BBBB: { total: 1250, outdated: true } }).closed, ['BBBB']);
});

test('a misread digit is marked for checking', () => {
  const misread = (from, to) => read(open(800).map((item) => (
    item.text === from ? { ...item, text: to } : item))).entries[0].checks;
  assert.deepEqual(misread('2.5000000', '2.6000000'), ['figures']);
  assert.deepEqual(misread('40.0000', '46.0000'), ['figures']);
  assert.deepEqual(misread('100.00', '160.00'), ['figures', 'result']);
  assert.deepEqual(misread('(+10.00 USD)', '(+16.00 USD)'), ['figures', 'result']);
});

test('a lost minus sign is taken from the percentage, and a clash is marked', () => {
  const lost = read(stock(800, 'BBBB', '1,150.00', '-8.00%', '(100.00 USD)'), { BBBB: { total: 1250 } });
  assert.equal(lost.entries[0].unrealized, '-100');
  const clash = holdingsFromItems(stock(800, 'BBBB', '1,150.00', '+8.00%', '(-100.00 USD)'));
  assert.equal(clash.stocks[0].doubtResult, true);
});

test('letters in a logo are not the ticker', () => {
  const { stocks } = holdingsFromItems([box('B', 80, 810, 110), ...stock(800, 'BBBB', '1.00', '0.00%', '(0.00 USD)')]);
  assert.equal(stocks[0].ticker, 'BBBB');
});

test('an unsure or repaired ticker is marked unless it is already owned', () => {
  const unsure = open(800).map((item) => (item.text === 'AAAA' ? { ...item, score: 0.9 } : item));
  assert.deepEqual(read(unsure).entries[0].checks, ['ticker']);
  assert.deepEqual(read(unsure, {}, ['AAAA']).entries[0].checks, []);
  const small = open(800).map((item) => (item.text === 'AAAA' ? { ...item, text: 'AoAA' } : item));
  const { ticker, checks } = read(small).entries[0];
  assert.deepEqual([ticker, checks], ['AOAA', ['ticker']]);
});

test('screenshots of one list are put together', () => {
  const closed = [box('3 สินทรัพย์', 66, 740, 229, 38), ...stock(800, 'AAAA', '110.00', '+10.00%', '(+10.00 USD)')];
  const both = readHoldingRows([closed, open(800), closed].map(holdingsFromItems), {});
  assert.equal(both.entries.length, 1);
  assert.equal(both.entries[0].shares, '2.5000000');
  assert.deepEqual(both.closed, []);
  assert.equal(both.unseen, 2);
});

test('the history screen is not taken for holdings', () => {
  assert.deepEqual(holdingsFromItems([box('ซื้อ AAAA', 280, 800, 480), box('-20.00 USD', 950, 800, 1136)]).stocks, []);
});

test('a row scrolled halfway off the top does not take its name from the headings', () => {
  const image = holdingsFromItems([
    box('3 สินทรัพย์', 66, 700, 229, 38),
    box('(บSD)', 495, 700, 797, 44),
    box('% กำไรและมูลค่า', 905, 700, 1138, 44),
    box('C 20.00%', 188, 788, 363, 45),
    box('(-30.00 USD)', 916, 785, 1136, 53),
    ...stock(960, 'BBBB', '1,150.00', '-8.00%', '(-100.00 USD)'),
  ]);
  assert.deepEqual(image.stocks.map(({ ticker }) => ticker), ['BBBB']);
});

test('the summary above the list is not taken for a stock', () => {
  const image = holdingsFromItems([
    box('1-Day Change', 118, 890, 370, 44),
    box('-1.50%', 905, 890, 1052, 44),
    box('Unrealized P/L', 118, 957, 366, 44),
    box('4.00% (-50.00 USD)', 600, 955, 1060, 48),
    box('2 assets', 70, 1230, 195, 38),
    box('Holding Value (USD)', 488, 1230, 775, 38),
    ...stock(1330, 'BBBB', '1,150.00', '-8.00%', '(-100.00 USD)'),
  ]);
  assert.equal(image.listed, 2);
  assert.deepEqual(image.stocks.map(({ ticker }) => ticker), ['BBBB']);
});
