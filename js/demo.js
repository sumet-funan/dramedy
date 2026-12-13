// Made-up data for ?demo, used to look at the app without signing in.
// None of this is real, and none of it is ever saved.

import { demoBars, demoIndex } from './demo-prices.js';

const row = (id, occurred_at, type, ticker, amount_usd, shares = null) => ({
  id: String(id), occurred_at, type, ticker, amount_usd, shares, note: null,
});

export const demoData = {
  statuses: { ALFA: 'sold', BRVO: 'sold' },
  holdings: {
    ECHO: {
      ticker: 'ECHO',
      shares: 12,
      total_cost_usd: 419.4,
      updated_at: '2026-09-02T00:00:00Z',
      current_price_usd: 41.5,
      price_updated_at: '2026-09-02T00:00:00Z',
    },
  },
  transactions: [
    row(1, '2026-03-02T02:00:00Z', 'deposit', '', 2000),
    row(2, '2026-03-03T14:00:00Z', 'buy', 'ALFA', -600),
    row(3, '2026-03-20T14:00:00Z', 'sell', 'ALFA', 648.25),
    row(4, '2026-03-21T00:20:00Z', 'fee_sec', '', -0.02),
    row(5, '2026-03-21T00:20:00Z', 'fee_taf', '', -0.03),
    row(6, '2026-04-06T14:00:00Z', 'buy', 'BRVO', -500),
    row(7, '2026-04-28T14:00:00Z', 'sell', 'BRVO', 462.4),
    row(8, '2026-05-04T14:00:00Z', 'buy', 'CHRL', -300, 10),
    row(9, '2026-05-18T14:00:00Z', 'sell', 'CHRL', 345.1, 5),
    row(10, '2026-06-01T14:00:00Z', 'buy', 'DLTA', -250),
    row(11, '2026-06-15T14:00:00Z', 'sell', 'DLTA', 120),
    row(12, '2026-07-06T14:00:00Z', 'buy', 'ECHO', -420),
    row(13, '2026-07-20T14:00:00Z', 'dividend', 'ECHO', 2.5),
    row(14, '2026-07-20T14:00:02Z', 'withholding', 'ECHO', -0.38),
    row(15, '2026-08-03T14:00:00Z', 'buy', 'FXTR', -150, 3),
    row(16, '2026-08-24T14:00:00Z', 'sell', 'FXTR', 171.3, 3),
    row(17, '2026-09-01T07:00:00Z', 'fx_out', '', -100),
  ],
};

// A made-up company for the analysis page. Any ticker of up to four letters gets
// figures; the rest are "not found", like a stock SEC has no filings for.
const DEMO_LISTED = /^[A-Z]{1,4}$/;

export function demoFundamentals(ticker) {
  if (!DEMO_LISTED.test(ticker)) return { ticker, found: false, price: null };
  const seed = [...ticker].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const years = Array.from({ length: 10 }, (_, index) => {
    const year = 2016 + index;
    const dps = Math.round((0.8 + index * (0.04 + (seed % 5) / 100)) * 100) / 100;
    const eps = Math.round((1.6 + index * 0.09 - (index === 4 ? 1.9 : 0)) * 100) / 100;
    return {
      end: `${year}-12-31`,
      dps: index === 4 && seed % 2 === 0 ? dps - 0.2 : dps,
      eps,
      netIncome: eps * 1e8,
      dividendsPaid: dps * 1e8,
      operatingCash: 2.6e8 + index * 1e7,
      capex: 0.9e8,
      revenue: 1.4e9 + index * 6e7,
      dilutedShares: 1e8 - index * 1.2e6,
      equity: 1.6e9 + index * 4e7,
      inventory: 2.1e8 + index * 1.1e7,
      sources: [],
    };
  });
  const quarters = Array.from({ length: 12 }, (_, index) => {
    const month = (index % 4) * 3 + 3;
    const year = 2023 + Math.floor(index / 4);
    return {
      end: `${year}-${String(month).padStart(2, '0')}-${month === 6 || month === 9 ? 30 : 31}`,
      eps: Math.round((0.4 + index * (0.03 + (seed % 3) / 100)) * 100) / 100,
      revenue: 3.5e8 + index * 2.4e7,
      sources: [],
    };
  });
  return {
    ticker,
    cik: null,
    found: true,
    name: `${ticker} Demo Company`,
    years,
    quarters,
    balance: {
      end: '2026-09-30', equity: 2e9, debt: 1.1e9 + (seed % 7) * 1e8, debtKind: 'total', cash: 4.2e8, sources: [],
    },
    price: { value: 28 + (seed % 20), at: new Date().toISOString() },
    fetchedAt: new Date().toISOString(),
  };
}

// Made-up weekly or daily bars for the chart-based analyses.
export function demoHistory(ticker, interval) {
  if (!DEMO_LISTED.test(ticker)) return { ticker, interval, found: false };
  const seed = [...ticker].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const bars = interval === 'weekly' ? demoBars(260, 7, seed) : demoBars(500, 1, seed);
  return {
    ticker, interval, found: true, name: `${ticker} Demo Company`, bars, index: demoIndex(bars), fetchedAt: new Date().toISOString(),
  };
}
