import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoBars, demoIndex } from '../js/demo-prices.js';
import { mansfield, sma } from '../js/indicators.js';
import { analyzeMinervini, contractions } from '../js/minervini.js';
import { analyzeWeinstein, stages } from '../js/weinstein.js';
import { priceBars } from '../supabase/functions/price-history/bars.js';

const line = (closes) => closes.map((close, i) => ({
  date: `d${String(i).padStart(4, '0')}`, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1000,
}));

test('a moving average waits for enough values', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 3), [null, null, 2, 3]);
  assert.deepEqual(sma([1, null, 3, 4], 2), [null, null, null, 3.5]);
});

test('mansfield RS is the line against its own average', () => {
  const rs = mansfield([1, 1, 2], 2);
  assert.equal(rs[1], 0);
  assert.ok(Math.abs(rs[2] - (2 / 1.5 - 1)) < 1e-12);
});

test('a steady climb is stage 2 and a steady fall stage 4', () => {
  const up = stages(line(Array.from({ length: 80 }, (_, i) => 10 + i)));
  assert.equal(up.at(-1).stage, 2);
  assert.equal(up.at(-1).sub, 'B');
  const down = stages(line(Array.from({ length: 80 }, (_, i) => 100 - i)));
  assert.equal(down.at(-1).stage, 4);
});

test('a flat average after a climb is a top, after a fall a base', () => {
  const top = stages(line([...Array.from({ length: 60 }, (_, i) => 10 + i), ...Array(40).fill(69)]));
  assert.equal(top.at(-1).stage, 3);
  const base = stages(line([...Array.from({ length: 60 }, (_, i) => 100 - i), ...Array(40).fill(41)]));
  assert.equal(base.at(-1).stage, 1);
});

test('too few weeks give no stage and no score', () => {
  const result = analyzeWeinstein({ bars: line([1, 2, 3]), index: [] });
  assert.equal(result.current, null);
  assert.equal(result.total, null);
});

test('weinstein scores stage, price, volume and RS', () => {
  const bars = demoBars(260, 7);
  const result = analyzeWeinstein({ bars, index: demoIndex(bars) });
  assert.equal(result.used, 4);
  assert.ok(result.total >= 0 && result.total <= 10);
  assert.equal(result.asOf, bars.at(-1).date);
});

test('contractions follow each swing high to the next low', () => {
  const closes = [100, 95, 90, 96, 99, 97, 94, 98, 100];
  const found = contractions(line(closes), 0);
  assert.equal(found.length, 2);
  assert.equal(found[0].low, 90 * 0.99);
  assert.ok(found[1].depth < found[0].depth);
});

test('a climb, a tightening base and a heavy breakout pass SEPA', () => {
  const bars = demoBars(500, 1);
  const result = analyzeMinervini({ bars, index: demoIndex(bars) });
  const passed = Object.fromEntries(result.checks.map((item) => [item.id, item.pass]));
  assert.equal(passed.tt1, true);
  assert.equal(passed.tt2, true);
  assert.equal(passed.tt6, true);
  assert.equal(passed.vcp, true, JSON.stringify(result.base?.contractions.map((c) => c.depth)));
  assert.equal(passed.breakout, true);
  assert.equal(result.buy.state, 'inRange');
  assert.ok(result.buy.stop < result.buy.pivot);
  assert.ok(result.buy.risk <= 0.08 + 1e-12);
  assert.equal(result.total, result.passed);
});

test('a short history leaves the long checks unknown and no total', () => {
  const bars = demoBars(120, 1);
  const result = analyzeMinervini({ bars, index: demoIndex(bars) });
  assert.equal(result.checks.find((item) => item.id === 'tt3').pass, null);
  assert.equal(result.total, null);
});

test('without the index the RS check is unknown, never guessed', () => {
  const bars = demoBars(500, 1);
  const result = analyzeMinervini({ bars, index: [] });
  assert.equal(result.checks.find((item) => item.id === 'tt8').pass, null);
});

test('chart answers become bars, skipping incomplete ones', () => {
  const chart = {
    chart: {
      result: [{
        meta: { currency: 'USD', longName: 'Made Up Inc.' },
        timestamp: [1704067200, 1704672000],
        indicators: {
          quote: [{
            open: [1, 2], high: [2, 3], low: [0.5, null], close: [1.5, 2.5], volume: [10, 20],
          }],
        },
      }],
    },
  };
  const found = priceBars(chart);
  assert.equal(found.name, 'Made Up Inc.');
  assert.deepEqual(found.bars, [{
    date: '2024-01-01', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10,
  }]);
});
