// Scores a stock against Warren Buffett's ideas as they're usually read from his
// letters: a business that earns a high return on its owners' money year after
// year, keeps wide margins, needs little capital, carries little debt, shrinks its
// share count, and is bought at a sensible price. The thresholds are this app's
// reading of those ideas, not rules Buffett published, and they all live in
// BUFFETT so they can be tuned in one place.
//
// Every figure comes from what the company reported. A factor whose figures
// weren't reported gets no score rather than a guess. Pure, so it can be tested
// without a page.

import { scale } from './miller.js';

export const BUFFETT = {
  // Each factor scores 0 at the first value and 10 at the second, in a straight line.
  roe: [0.05, 0.15],
  epsGrowth: [0, 0.12],
  netMargin: [0.05, 0.2],
  // Years of the latest profit it would take to pay off long-term debt.
  debtYears: [8, 3],
  // Capital spending as a share of profit.
  capexShare: [0.75, 0.25],
  // Change in diluted shares: a fall of a tenth scores 10, a rise of a tenth 0.
  shareChange: [0.1, -0.1],
  // Profit a share ÷ price, the inverse of the P/E.
  earningsYield: [0.03, 0.1],
  // ROE bands for the chart.
  roeGood: 0.15,
  roeFair: 0.1,
  longYears: 10,
  shortYears: 5,
  fewestYears: 3,
  fewestFactors: 5,
};

export const BUFFETT_FACTORS = [
  'roe', 'stability', 'epsGrowth', 'netMargin', 'debt', 'capex', 'buyback', 'price',
];

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const missing = (id) => ({ id, score: null });
const lastOf = (years, count) => years.slice(-count);

export function roeBand(roe) {
  if (!isNumber(roe)) return null;
  if (roe >= BUFFETT.roeGood) return 'safe';
  return roe >= BUFFETT.roeFair ? 'watch' : 'risky';
}

// Profit ÷ the owners' equity at the end of the same fiscal year.
export function roeSeries(years) {
  return years.filter((year) => isNumber(year.eps)).map((year) => {
    const roe = isNumber(year.netIncome) && isNumber(year.equity) && year.equity > 0
      ? year.netIncome / year.equity
      : null;
    const negativeEquity = isNumber(year.equity) && year.equity <= 0;
    return {
      end: year.end,
      eps: year.eps,
      roe,
      band: negativeEquity ? 'risky' : roeBand(roe),
      negativeEquity,
    };
  });
}

function roeFactor(years) {
  const rows = lastOf(years.filter((year) => isNumber(year.netIncome) && isNumber(year.equity)), BUFFETT.longYears);
  if (rows.length < BUFFETT.fewestYears) return missing('roe');
  const ratios = rows.map((year) => (year.equity > 0 ? year.netIncome / year.equity : null));
  // Negative equity makes the ratio meaningless, and the business owes more than it owns.
  if (ratios.some((ratio) => ratio === null)) {
    return { id: 'roe', score: 0, negativeEquity: true, years: rows.length };
  }
  const average = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length;
  return {
    id: 'roe',
    score: scale(average, BUFFETT.roe),
    value: average,
    lowest: Math.min(...ratios),
    years: rows.length,
    above: ratios.filter((ratio) => ratio >= BUFFETT.roeGood).length,
  };
}

// Of the last ten years, how many made a profit at least as large a share as the year before.
function stabilityFactor(years) {
  const rows = lastOf(years.filter((year) => isNumber(year.eps)), BUFFETT.longYears + 1);
  const compared = rows.slice(1).map((year, index) => ({
    loss: year.eps <= 0,
    fell: year.eps < rows[index].eps,
  }));
  if (compared.length < BUFFETT.fewestYears) return missing('stability');
  const good = compared.filter((year) => !year.loss && !year.fell).length;
  return {
    id: 'stability',
    score: (good / compared.length) * 10,
    good,
    years: compared.length,
    losses: compared.filter((year) => year.loss).length,
  };
}

function epsGrowthFactor(years) {
  const rows = years.filter((year) => isNumber(year.eps));
  const span = Math.min(BUFFETT.longYears, rows.length - 1);
  if (span < BUFFETT.fewestYears) return missing('epsGrowth');
  const first = rows.at(-1 - span);
  const last = rows.at(-1);
  if (first.eps <= 0 || last.eps <= 0) {
    return {
      id: 'epsGrowth', score: 0, value: null, loss: true, from: first.eps, to: last.eps, years: span,
    };
  }
  const value = (last.eps / first.eps) ** (1 / span) - 1;
  return {
    id: 'epsGrowth', score: scale(value, BUFFETT.epsGrowth), value, from: first.eps, to: last.eps, years: span,
  };
}

// Profit over revenue, added up over the last five years so one odd year can't decide it.
function marginFactor(years) {
  const rows = lastOf(years.filter((year) => isNumber(year.netIncome) && isNumber(year.revenue) && year.revenue > 0), BUFFETT.shortYears);
  if (rows.length === 0) return missing('netMargin');
  const value = rows.reduce((sum, year) => sum + year.netIncome, 0)
    / rows.reduce((sum, year) => sum + year.revenue, 0);
  return { id: 'netMargin', score: scale(value, BUFFETT.netMargin), value, years: rows.length };
}

function debtFactor(years, balance) {
  const latest = years.filter((year) => isNumber(year.netIncome)).at(-1);
  if (!latest || !balance || !isNumber(balance.debt)) return missing('debt');
  if (balance.debt === 0) return { id: 'debt', score: 10, value: 0, kind: balance.debtKind, end: balance.end };
  if (latest.netIncome <= 0) {
    return { id: 'debt', score: 0, value: null, loss: true, kind: balance.debtKind, end: balance.end };
  }
  const value = balance.debt / latest.netIncome;
  return {
    id: 'debt', score: scale(value, BUFFETT.debtYears), value, kind: balance.debtKind, end: balance.end,
  };
}

function capexFactor(years) {
  const rows = lastOf(years.filter((year) => isNumber(year.capex) && isNumber(year.netIncome)), BUFFETT.shortYears);
  if (rows.length === 0) return missing('capex');
  const profit = rows.reduce((sum, year) => sum + year.netIncome, 0);
  const spent = rows.reduce((sum, year) => sum + year.capex, 0);
  if (profit <= 0) return { id: 'capex', score: 0, value: null, loss: true, years: rows.length };
  const value = spent / profit;
  return { id: 'capex', score: scale(value, BUFFETT.capexShare), value, years: rows.length };
}

function buybackFactor(years) {
  const rows = years.filter((year) => isNumber(year.dilutedShares) && year.dilutedShares > 0);
  const span = Math.min(BUFFETT.shortYears, rows.length - 1);
  if (span < BUFFETT.fewestYears) return missing('buyback');
  const first = rows.at(-1 - span);
  const last = rows.at(-1);
  const value = last.dilutedShares / first.dilutedShares - 1;
  return {
    id: 'buyback', score: scale(value, BUFFETT.shareChange), value, years: span,
  };
}

function priceFactor(years, price) {
  const latest = years.filter((year) => isNumber(year.eps)).at(-1);
  if (!latest || !isNumber(price) || price <= 0) return missing('price');
  if (latest.eps <= 0) return { id: 'price', score: 0, value: null, loss: true, end: latest.end };
  const value = latest.eps / price;
  return {
    id: 'price', score: scale(value, BUFFETT.earningsYield), value, eps: latest.eps, end: latest.end,
  };
}

export function analyzeBuffett({ price, years = [], balance = null }) {
  const factors = [
    roeFactor(years),
    stabilityFactor(years),
    epsGrowthFactor(years),
    marginFactor(years),
    debtFactor(years, balance),
    capexFactor(years),
    buybackFactor(years),
    priceFactor(years, price),
  ];
  const scored = factors.filter((factor) => factor.score !== null);
  const total = scored.length >= BUFFETT.fewestFactors
    ? scored.reduce((sum, factor) => sum + factor.score, 0) / scored.length
    : null;
  return {
    factors, total, used: scored.length, fewest: BUFFETT.fewestFactors, roe: roeSeries(years),
  };
}
