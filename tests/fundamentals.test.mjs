import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cikFor, extractFundamentals } from '../supabase/functions/fundamentals/extract.js';

// Made-up filings in SEC's company facts shape.
const fy = (year, val, extra = {}) => ({
  start: `${year}-01-01`, end: `${year}-12-31`, val, form: '10-K', filed: `${year + 1}-02-15`, accn: `0000000000-${year}-000001`, ...extra,
});
const facts = {
  entityName: 'Made Up Corp',
  facts: {
    'us-gaap': {
      CommonStockDividendsPerShareDeclared: {
        units: {
          'USD/shares': [
            fy(2022, 1),
            fy(2023, 1.1),
            // A later filing restating 2023 after a split wins.
            fy(2023, 0.55, { filed: '2025-02-15', accn: 'later' }),
            // A quarter is never taken as a year.
            { start: '2024-01-01', end: '2024-03-31', val: 0.3, form: '10-Q', filed: '2024-05-01', accn: 'q' },
          ],
        },
      },
      EarningsPerShareDiluted: { units: { 'USD/shares': [fy(2023, 2)] } },
      EarningsPerShareBasic: { units: { 'USD/shares': [fy(2022, 1.9), fy(2023, 2.1)] } },
      StockholdersEquity: {
        units: {
          USD: [
            { end: '2023-12-31', val: 900, form: '10-K', filed: '2024-02-15', accn: 'a' },
            { end: '2024-06-30', val: 1000, form: '10-Q', filed: '2024-08-01', accn: 'b' },
          ],
        },
      },
      LongTermDebtNoncurrent: { units: { USD: [{ end: '2024-06-30', val: 300, form: '10-Q', filed: '2024-08-01', accn: 'b' }] } },
    },
  },
};

test('full years are taken, latest filing first, quarters never', () => {
  const found = extractFundamentals(facts);
  assert.equal(found.name, 'Made Up Corp');
  assert.deepEqual(found.years.map((year) => [year.end, year.dps]), [['2022-12-31', 1], ['2023-12-31', 0.55]]);
  assert.equal(found.years[1].sources[0].accn, 'later');
});

test('a preferred tag wins, and the next fills only years it lacks', () => {
  const found = extractFundamentals(facts);
  assert.deepEqual(found.years.map((year) => year.eps), [1.9, 2]);
});

test('figures not reported stay null', () => {
  const found = extractFundamentals(facts);
  assert.equal(found.years[0].dividendsPaid, null);
  assert.equal(found.years[0].capex, null);
});

test('balance sheet uses the latest date, and marks long-term-only debt', () => {
  const { balance } = extractFundamentals(facts);
  assert.equal(balance.end, '2024-06-30');
  assert.equal(balance.equity, 1000);
  assert.equal(balance.debt, 300);
  assert.equal(balance.debtKind, 'noncurrent');
});

test('debt adds the part due within a year when it is reported', () => {
  const withCurrent = structuredClone(facts);
  withCurrent.facts['us-gaap'].LongTermDebtCurrent = {
    units: { USD: [{ end: '2024-06-30', val: 50, form: '10-Q', filed: '2024-08-01', accn: 'b' }] },
  };
  const { balance } = extractFundamentals(withCurrent);
  assert.equal(balance.debt, 350);
  assert.equal(balance.debtKind, 'total');
});

test('no facts at all gives nothing', () => {
  const found = extractFundamentals({});
  assert.deepEqual(found.years, []);
  assert.equal(found.balance.debt, null);
});

test('tickers map to a padded company number', () => {
  const list = { 0: { cik_str: 1234, ticker: 'MUC' }, 1: { cik_str: 99, ticker: 'BRK-B' } };
  assert.equal(cikFor(list, 'muc'), '0000001234');
  assert.equal(cikFor(list, 'BRK.B'), '0000000099');
  assert.equal(cikFor(list, 'NOPE'), null);
});

test('each year takes the equity reported on its last day', () => {
  const found = extractFundamentals(facts);
  assert.deepEqual(found.years.map((year) => year.equity), [null, 900]);
});

test('revenue falls back through its tags year by year', () => {
  const withRevenue = structuredClone(facts);
  withRevenue.facts['us-gaap'].Revenues = { units: { USD: [fy(2022, 5000)] } };
  withRevenue.facts['us-gaap'].RevenueFromContractWithCustomerExcludingAssessedTax = {
    units: { USD: [fy(2022, 4999), fy(2023, 5500)] },
  };
  const found = extractFundamentals(withRevenue);
  assert.deepEqual(found.years.map((year) => year.revenue), [5000, 5500]);
});

test('cash comes from the same balance sheet as equity, inventory from each year end', () => {
  const withCash = structuredClone(facts);
  withCash.facts['us-gaap'].CashAndCashEquivalentsAtCarryingValue = {
    units: {
      USD: [
        { end: '2023-12-31', val: 70, form: '10-K', filed: '2024-02-15', accn: 'a' },
        { end: '2024-06-30', val: 80, form: '10-Q', filed: '2024-08-01', accn: 'b' },
      ],
    },
  };
  withCash.facts['us-gaap'].InventoryNet = {
    units: { USD: [{ end: '2023-12-31', val: 40, form: '10-K', filed: '2024-02-15', accn: 'a' }] },
  };
  const found = extractFundamentals(withCash);
  assert.equal(found.balance.cash, 80);
  assert.deepEqual(found.years.map((year) => year.inventory), [null, 40]);
  assert.equal(extractFundamentals(facts).balance.cash, null);
});

test('quarters are three-month figures only, from 10-Qs and 10-Ks', () => {
  const withQuarters = structuredClone(facts);
  withQuarters.facts['us-gaap'].EarningsPerShareDiluted.units['USD/shares'].push(
    { start: '2024-01-01', end: '2024-03-31', val: 0.5, form: '10-Q', filed: '2024-05-01', accn: 'q1' },
    { start: '2024-01-01', end: '2024-06-30', val: 1.1, form: '10-Q', filed: '2024-08-01', accn: 'h1' },
    { start: '2024-10-01', end: '2024-12-31', val: 0.7, form: '10-K', filed: '2025-02-15', accn: 'k' },
  );
  const { quarters } = extractFundamentals(withQuarters);
  assert.deepEqual(quarters.map((quarter) => [quarter.end, quarter.eps]), [['2024-03-31', 0.5], ['2024-12-31', 0.7]]);
  assert.equal(quarters[0].revenue, null);
});
