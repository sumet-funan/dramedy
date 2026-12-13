import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeBuffett, roeBand, roeSeries } from '../js/buffett.js';

// Made-up company: profit 100 rising 10 a year, equity 500, revenue 1000.
const years = Array.from({ length: 11 }, (_, index) => ({
  end: `${2015 + index}-12-31`,
  eps: 2 + index * 0.2,
  netIncome: 100 + index * 10,
  equity: 500,
  revenue: 1000,
  capex: 30,
  dilutedShares: 100 - index,
}));
const balance = { end: '2025-12-31', equity: 500, debt: 400, debtKind: 'total' };
const factor = (result, id) => result.factors.find((item) => item.id === id);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);

test('every factor is scored from reported figures', () => {
  const result = analyzeBuffett({ price: 40, years, balance });
  assert.equal(result.used, 8);
  assert.equal(result.fewest, 5);
  const roe = factor(result, 'roe');
  assert.equal(roe.years, 10);
  near(roe.value, years.slice(-10).reduce((sum, year) => sum + year.netIncome / 500, 0) / 10);
  assert.equal(factor(result, 'stability').score, 10);
  near(factor(result, 'epsGrowth').value, (4 / 2) ** (1 / 10) - 1);
  near(factor(result, 'netMargin').value, (160 + 170 + 180 + 190 + 200) / 5000);
  near(factor(result, 'debt').value, 400 / 200);
  assert.equal(factor(result, 'debt').score, 10);
  near(factor(result, 'capex').value, 150 / 900);
  near(factor(result, 'buyback').value, 90 / 95 - 1);
  near(factor(result, 'price').value, 4 / 40);
  near(result.total, result.factors.reduce((sum, item) => sum + item.score, 0) / 8);
});

test('missing figures are never guessed', () => {
  const bare = years.map(({ end, eps }) => ({ end, eps }));
  const result = analyzeBuffett({ price: null, years: bare, balance: null });
  for (const id of ['roe', 'netMargin', 'debt', 'capex', 'buyback', 'price']) {
    assert.equal(factor(result, id).score, null, id);
  }
  assert.equal(result.used, 2);
  assert.equal(result.total, null);
});

test('losses score 0 instead of a ratio', () => {
  const lossy = [...years.slice(0, -1), { ...years.at(-1), eps: -1, netIncome: -50 }];
  const result = analyzeBuffett({ price: 40, years: lossy, balance });
  assert.equal(factor(result, 'debt').score, 0);
  assert.equal(factor(result, 'price').score, 0);
  assert.equal(factor(result, 'epsGrowth').score, 0);
  assert.equal(factor(result, 'stability').losses, 1);
});

test('negative equity scores ROE 0', () => {
  const owing = years.map((year, index) => (index === 10 ? { ...year, equity: -10 } : year));
  const roe = factor(analyzeBuffett({ price: 40, years: owing, balance }), 'roe');
  assert.equal(roe.score, 0);
  assert.equal(roe.negativeEquity, true);
});

test('no debt at all scores 10', () => {
  const debt = factor(analyzeBuffett({ price: 40, years, balance: { ...balance, debt: 0 } }), 'debt');
  assert.equal(debt.score, 10);
});

test('ROE bands and series', () => {
  assert.equal(roeBand(0.2), 'safe');
  assert.equal(roeBand(0.12), 'watch');
  assert.equal(roeBand(0.05), 'risky');
  const series = roeSeries([{ end: '2025-12-31', eps: 1, netIncome: 10, equity: -5 }]);
  assert.deepEqual(series, [{ end: '2025-12-31', eps: 1, roe: null, band: 'risky', negativeEquity: true }]);
});
