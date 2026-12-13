import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeLynch, category, earningsGrowth, growthSeries,
} from '../js/lynch.js';

// Made-up company: earnings a share 1.00 growing 20% a year.
const years = Array.from({ length: 6 }, (_, index) => ({
  end: `${2020 + index}-12-31`,
  eps: 1.2 ** index,
  dps: 0.5,
  revenue: 1000 * 1.1 ** index,
  inventory: 100 * 1.05 ** index,
  dilutedShares: 100 - index,
}));
const balance = {
  end: '2025-12-31', equity: 1000, debt: 250, debtKind: 'total', cash: 745,
};
const factor = (result, id) => result.factors.find((item) => item.id === id);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);

test('every factor is scored from reported figures', () => {
  const result = analyzeLynch({ price: 30, years, balance });
  assert.equal(result.used, 6);
  assert.equal(result.category, 'fast');
  const eps = 1.2 ** 5;
  const value = factor(result, 'lynchValue');
  near(value.pe, 30 / eps);
  near(value.dividendYield, 0.5 / 30);
  near(value.value, (20 + (0.5 / 30) * 100) / (30 / eps));
  near(factor(result, 'lynchGrowth').value, 0.2);
  near(factor(result, 'lynchGrowth').score, 10);
  assert.equal(factor(result, 'debt').score, 10);
  near(factor(result, 'netCash').perShare, (745 - 250) / 95);
  near(factor(result, 'inventory').value, 0.05 - 0.1);
  assert.equal(factor(result, 'inventory').score, 10);
  near(factor(result, 'buyback').value, 95 / 100 - 1);
});

test('without a reported dividend the yield is left out, not set to zero by guess', () => {
  const noDividend = years.map(({ dps, ...year }) => year);
  const value = factor(analyzeLynch({ price: 30, years: noDividend, balance }), 'lynchValue');
  assert.equal(value.dividendYield, null);
  near(value.value, 20 / (30 / 1.2 ** 5));
});

test('growth too fast to last is capped', () => {
  const rocket = years.map((year, index) => ({ ...year, eps: 2 ** index }));
  const growth = factor(analyzeLynch({ price: 30, years: rocket, balance }), 'lynchGrowth');
  assert.equal(growth.tooFast, true);
  assert.equal(growth.score, 6);
});

test('a loss at either end scores growth and value 0 and leaves the group unclear', () => {
  const lossy = [...years.slice(0, -1), { ...years.at(-1), eps: -1 }];
  const result = analyzeLynch({ price: 30, years: lossy, balance });
  assert.equal(factor(result, 'lynchGrowth').score, 0);
  assert.equal(factor(result, 'lynchValue').score, 0);
  assert.equal(result.category, 'unclear');
});

test('missing figures are never guessed', () => {
  const bare = years.map(({ end, eps }) => ({ end, eps }));
  const result = analyzeLynch({ price: null, years: bare, balance: null });
  for (const id of ['lynchValue', 'debt', 'netCash', 'inventory', 'buyback']) {
    assert.equal(factor(result, id).score, null, id);
  }
  assert.equal(result.total, null);
});

test('groups follow yearly earnings growth', () => {
  assert.equal(category({ value: 0.02 }), 'slow');
  assert.equal(category({ value: 0.1 }), 'stalwart');
  assert.equal(category({ value: 0.3 }), 'fast');
  assert.equal(category(null), null);
  assert.equal(earningsGrowth(years.slice(0, 3)), null);
});

test('growth series has no figure across a loss', () => {
  const series = growthSeries([{ end: 'a', eps: 1 }, { end: 'b', eps: -1 }, { end: 'c', eps: 2 }]);
  assert.deepEqual(series.map((item) => item.growth), [null, null, null]);
  assert.equal(series[1].band, 'risky');
});

test('growth too fast to last counts only up to the cap in the value test', () => {
  const rocket = years.map((year, index) => ({ ...year, eps: 2 ** index, dps: undefined }));
  const value = factor(analyzeLynch({ price: 30, years: rocket, balance }), 'lynchValue');
  assert.equal(value.capped, true);
  near(value.value, 50 / (30 / 32));
});
