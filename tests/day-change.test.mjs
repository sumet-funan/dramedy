import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closesFrom, dayChange, dayPercent, parseCloses } from '../js/day-change.js';

const stock = (ticker, sharesHeld, price) => ({ ticker, sharesHeld, price });
const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 1e-9, `${value} is not ${wanted}`);

test('the change is weighed by what each holding was worth', () => {
  const closes = closesFrom({ AAAA: 110, BBBB: 45 }, { AAAA: 100, BBBB: 50 });
  // 100 + 400 at the last close, 110 + 360 now.
  const change = dayChange([stock('AAAA', 1, 110), stock('BBBB', 8, 45)], closes);
  near(change.percent, -6);
  assert.equal(change.counted, 2);
  near(dayPercent(stock('AAAA', 1, 110), closes), 10);
});

test('a close only counts beside the price it came with', () => {
  const closes = closesFrom({ AAAA: 110 }, { AAAA: 100 });
  assert.equal(dayPercent(stock('AAAA', 1, 112), closes), null);
  assert.deepEqual(dayChange([stock('AAAA', 1, 112)], closes), { counted: 0, percent: null });
});

test('stocks without a close are left out and not counted', () => {
  const closes = closesFrom({ AAAA: 110, BBBB: 45 }, { AAAA: 100 });
  const change = dayChange([stock('AAAA', 1, 110), stock('BBBB', 8, 45)], closes);
  near(change.percent, 10);
  assert.equal(change.counted, 1);
});

test('an answer without closes gives none', () => {
  assert.deepEqual(closesFrom({ AAAA: 110 }), {});
});

test('odd saved text is dropped', () => {
  assert.deepEqual(parseCloses(null), {});
  assert.deepEqual(parseCloses('{'), {});
  assert.deepEqual(
    parseCloses('{"AAAA":{"price":2,"previous":1},"BBBB":{"price":"2","previous":0},"CCCC":null}'),
    { AAAA: { price: 2, previous: 1 } },
  );
});
