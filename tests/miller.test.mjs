import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeMiller, payoutBand, payoutSeries, scale,
} from '../js/miller.js';

// Made-up company: dividend 1.00 rising 0.10 a year, earnings 2.50 each year.
const years = Array.from({ length: 7 }, (_, index) => ({
  end: `${2018 + index}-12-31`,
  dps: 1 + index / 10,
  eps: 2.5,
  netIncome: 500,
  dividendsPaid: 100,
  operatingCash: 400,
  capex: 150,
}));
const balance = { end: '2024-12-31', equity: 1000, debt: 500, debtKind: 'total' };

const factor = (result, id) => result.factors.find((item) => item.id === id);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);

test('scale is a clamped straight line, either way round', () => {
  near(scale(0.03, [0.01, 0.05]), 5);
  assert.equal(scale(0.2, [0.01, 0.05]), 10);
  assert.equal(scale(-1, [0.01, 0.05]), 0);
  near(scale(0.65, [0.9, 0.4]), 5);
});

test('payout bands', () => {
  assert.equal(payoutBand(0.5), 'safe');
  assert.equal(payoutBand(0.7), 'watch');
  assert.equal(payoutBand(0.95), 'risky');
  assert.equal(payoutBand(null), null);
});

test('every factor is scored from reported figures', () => {
  const result = analyzeMiller({ price: 40, years, balance });
  assert.equal(result.used, 6);
  near(factor(result, 'yield').value, 1.6 / 40);
  near(factor(result, 'growth').value, (1.6 / 1.1) ** (1 / 5) - 1);
  assert.equal(factor(result, 'growth').years, 5);
  near(factor(result, 'yieldGrowth').value, factor(result, 'yield').value + factor(result, 'growth').value);
  near(factor(result, 'debt').value, 0.5);
  assert.equal(factor(result, 'debt').score, 10);
  assert.equal(factor(result, 'consistency').score, 10);
  assert.equal(factor(result, 'consistency').years, 6);
  const mean = result.factors.reduce((sum, item) => sum + item.score, 0) / 6;
  near(result.total, mean);
});

test('safety takes the riskier of profit and cash payout', () => {
  const result = analyzeMiller({ price: 40, years, balance });
  const safety = factor(result, 'safety');
  near(safety.readings[0].ratio, 1.6 / 2.5);
  near(safety.readings[1].ratio, 100 / 250);
  assert.equal(safety.score, Math.min(...safety.readings.map((item) => item.score)));
  assert.equal(safety.band, 'watch');
});

test('a loss or negative free cash flow scores safety 0', () => {
  const lossYears = [...years.slice(0, -1), { ...years.at(-1), eps: -0.5, operatingCash: 100, capex: 200 }];
  const safety = factor(analyzeMiller({ price: 40, years: lossYears, balance }), 'safety');
  assert.equal(safety.score, 0);
  assert.equal(safety.band, 'risky');
  assert.ok(safety.readings.every((item) => item.loss));
});

test('missing figures are never guessed', () => {
  const bare = years.map(({ end, dps }) => ({ end, dps, eps: null, netIncome: null }));
  const result = analyzeMiller({ price: null, years: bare, balance: null });
  assert.equal(factor(result, 'yield').score, null);
  assert.equal(factor(result, 'yieldGrowth').score, null);
  assert.equal(factor(result, 'safety').score, null);
  assert.equal(factor(result, 'debt').score, null);
  assert.notEqual(factor(result, 'growth').score, null);
  assert.equal(result.used, 2);
  assert.equal(result.total, null);
});

test('too short a dividend history gives no growth or consistency', () => {
  const result = analyzeMiller({ price: 40, years: years.slice(-3), balance });
  assert.equal(factor(result, 'growth').score, null);
  assert.equal(factor(result, 'consistency').score, null);
});

test('no dividend in the latest year leaves yield and growth unscored', () => {
  const stopped = [...years, { end: '2025-12-31', dps: null, eps: 1 }];
  const result = analyzeMiller({ price: 40, years: stopped, balance });
  assert.equal(result.paysDividend, false);
  assert.equal(factor(result, 'yield').score, null);
  assert.equal(factor(result, 'growth').score, null);
});

test('cuts and losses lower consistency', () => {
  const rough = years.map((year, index) => (index === 3 ? { ...year, dps: 0.5 } : index === 5 ? { ...year, eps: -1 } : year));
  const consistency = factor(analyzeMiller({ price: 40, years: rough, balance }), 'consistency');
  assert.equal(consistency.cuts, 1);
  assert.equal(consistency.losses, 1);
  assert.equal(consistency.good, 4);
});

test('negative equity scores debt 0 without a ratio', () => {
  const debt = factor(analyzeMiller({ price: 40, years, balance: { ...balance, equity: -5 } }), 'debt');
  assert.equal(debt.score, 0);
  assert.equal(debt.negativeEquity, true);
});

test('payout series marks loss years', () => {
  const series = payoutSeries([{ end: '2024-12-31', dps: 1, eps: -2 }, { end: '2023-12-31', dps: null, eps: 1 }]);
  assert.deepEqual(series, [{ end: '2024-12-31', dps: 1, ratio: null, loss: true, band: 'risky' }]);
});
