import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoBars, demoIndex } from '../js/demo-prices.js';
import { analyzeCanslim, quarterGrowth, ramp } from '../js/canslim.js';

const quarter = (end, eps, revenue = null) => ({ end, eps, revenue });
const quarters = [
  quarter('2024-03-31', 1, 100), quarter('2024-06-30', 1, 100),
  quarter('2025-03-31', 1.3, 130), quarter('2025-06-30', 1.5, 140),
];
const years = [
  { end: '2021-12-31', eps: 1 }, { end: '2022-12-31', eps: 1.3 },
  { end: '2023-12-31', eps: 1.7 }, { end: '2024-12-31', eps: 2.2, netIncome: 200, equity: 1000 },
];
const filings = { found: true, quarters, years };
const factor = (result, id) => result.factors.find((item) => item.id === id);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);

test('ramp joins its points with straight lines', () => {
  const points = [[0, 0], [0.25, 7], [0.5, 10]];
  assert.equal(ramp(-1, points), 0);
  near(ramp(0.125, points), 3.5);
  near(ramp(0.375, points), 8.5);
  assert.equal(ramp(2, points), 10);
});

test('quarters compare with the same quarter a year earlier', () => {
  const growth = quarterGrowth(quarters);
  assert.equal(growth[0].epsGrowth, null);
  near(growth[3].epsGrowth, 0.5);
  near(growth[3].revenueGrowth, 0.4);
  assert.equal(growth[3].before, '2024-06-30');
});

test('earnings factors use reported figures only', () => {
  const result = analyzeCanslim({ filings, prices: null });
  const current = factor(result, 'canC');
  near(current.epsGrowth, 0.5);
  assert.equal(current.score, 10);
  assert.equal(current.accelerating, true);
  const annual = factor(result, 'canA');
  near(annual.value, 2.2 ** (1 / 3) - 1);
  assert.equal(annual.falls, 0);
  near(annual.roe, 0.2);
  assert.equal(factor(result, 'canI').score, null);
  assert.equal(result.total, null);
});

test('a year of falling earnings caps the annual score', () => {
  const bumpy = years.map((year, i) => (i === 2 ? { ...year, eps: 1.2 } : year));
  const annual = factor(analyzeCanslim({ filings: { ...filings, years: bumpy }, prices: null }), 'canA');
  assert.equal(annual.falls, 1);
  assert.ok(annual.score <= 5);
});

test('a quarter turning from loss to profit has no growth figure but counts', () => {
  const turned = [quarter('2024-06-30', -0.2), quarter('2025-06-30', 0.3)];
  const current = factor(analyzeCanslim({ filings: { found: true, quarters: turned, years: [] } }), 'canC');
  assert.equal(current.epsGrowth, null);
  assert.equal(current.turnedProfit, true);
  assert.equal(current.score, 7);
});

test('price factors and the market come from daily bars', () => {
  const bars = demoBars(500, 1);
  const prices = { found: true, bars, index: demoIndex(bars) };
  const result = analyzeCanslim({ filings, prices });
  for (const id of ['canN', 'canS', 'canL', 'canM']) assert.notEqual(factor(result, id).score, null, id);
  assert.equal(factor(result, 'canM').state, 'up');
  assert.equal(result.used, 6);
  assert.ok(result.total > 0);
});

test('no filings and no prices give no score', () => {
  const result = analyzeCanslim({ filings: { found: false }, prices: { found: false } });
  assert.equal(result.used, 0);
  assert.equal(result.total, null);
});
