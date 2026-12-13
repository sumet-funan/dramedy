// Scores a stock against Peter Lynch's ideas from One Up on Wall Street: earnings
// growth bought at a fair price (his growth-plus-yield over P/E), growth that isn't
// too fast to last, little debt, cash in hand, inventories that don't pile up
// faster than sales, and a company buying back its own shares. It also sorts the
// stock into his growth groups. The thresholds are this app's reading of those
// ideas, and they all live in LYNCH so they can be tuned in one place.
//
// Every figure comes from what the company reported. A factor whose figures
// weren't reported gets no score rather than a guess. Pure, so it can be tested
// without a page.

import { scale } from './miller.js';

export const LYNCH = {
  // (Earnings growth % + dividend yield %) ÷ P/E. Lynch called under 1 poor and
  // 2 or more very good.
  value: [0.5, 2],
  growth: [0, 0.2],
  // Growth faster than this rarely lasts, so the growth score stops at tooFastScore.
  tooFast: 0.5,
  tooFastScore: 6,
  debtToEquity: [1, 0.25],
  // Cash less long-term debt, a share, as a share of the price.
  netCash: [-0.5, 0.2],
  // Inventory growth minus sales growth over the latest year.
  inventoryGap: [0.2, 0],
  shareChange: [0.1, -0.1],
  // Growth groups by yearly earnings growth.
  slowBelow: 0.05,
  fastFrom: 0.15,
  growthYears: 5,
  fewestYears: 3,
  fewestFactors: 4,
};

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const missing = (id) => ({ id, score: null });

export function growthBand(growth) {
  if (!isNumber(growth)) return null;
  if (growth >= LYNCH.fastFrom) return 'safe';
  return growth >= LYNCH.slowBelow ? 'watch' : 'risky';
}

// Each year's earnings a share against the year before. A move from or to a loss
// has no meaningful growth figure.
export function growthSeries(years) {
  const rows = years.filter((year) => isNumber(year.eps));
  return rows.map((year, index) => {
    const before = rows[index - 1];
    const growth = before && before.eps > 0 && year.eps > 0 ? year.eps / before.eps - 1 : null;
    return {
      end: year.end, eps: year.eps, growth, band: year.eps <= 0 ? 'risky' : growthBand(growth),
    };
  });
}

// Compound yearly growth of earnings a share over up to five years.
export function earningsGrowth(years) {
  const rows = years.filter((year) => isNumber(year.eps));
  const span = Math.min(LYNCH.growthYears, rows.length - 1);
  if (span < LYNCH.fewestYears) return null;
  const first = rows.at(-1 - span);
  const last = rows.at(-1);
  if (first.eps <= 0 || last.eps <= 0) return { loss: true, from: first.eps, to: last.eps, years: span };
  return {
    value: (last.eps / first.eps) ** (1 / span) - 1, from: first.eps, to: last.eps, years: span,
  };
}

export function category(growth) {
  if (!growth) return null;
  if (growth.loss) return 'unclear';
  if (growth.value >= LYNCH.fastFrom) return 'fast';
  return growth.value >= LYNCH.slowBelow ? 'stalwart' : 'slow';
}

function growthFactor(growth) {
  if (!growth) return missing('lynchGrowth');
  if (growth.loss) return { id: 'lynchGrowth', score: 0, ...growth };
  const score = growth.value > LYNCH.tooFast
    ? LYNCH.tooFastScore
    : scale(growth.value, LYNCH.growth);
  return {
    id: 'lynchGrowth', score, ...growth, tooFast: growth.value > LYNCH.tooFast,
  };
}

// Lynch's own test: earnings growth plus dividend yield, both in percent, over the P/E.
// Without a reported dividend the yield is left out and the page says so.
function valueFactor(years, growth, price) {
  const latest = years.filter((year) => isNumber(year.eps)).at(-1);
  if (!latest || !growth || !isNumber(price) || price <= 0) return missing('lynchValue');
  if (growth.loss || latest.eps <= 0) return { id: 'lynchValue', score: 0, loss: true };
  const pe = price / latest.eps;
  const paid = isNumber(latest.dps) ? latest.dps / price : null;
  // Growth too fast to last isn't paid for in full.
  const counted = Math.min(growth.value, LYNCH.tooFast);
  const value = (counted * 100 + (paid ?? 0) * 100) / pe;
  return {
    id: 'lynchValue',
    score: scale(value, LYNCH.value),
    value,
    pe,
    growth: counted,
    capped: counted < growth.value,
    dividendYield: paid,
  };
}

function debtFactor(balance) {
  if (!balance || !isNumber(balance.equity) || !isNumber(balance.debt)) return missing('debt');
  if (balance.equity <= 0) {
    return {
      id: 'debt', score: 0, value: null, negativeEquity: true, kind: balance.debtKind, end: balance.end,
    };
  }
  const value = balance.debt / balance.equity;
  return {
    id: 'debt', score: scale(value, LYNCH.debtToEquity), value, kind: balance.debtKind, end: balance.end,
  };
}

// Cash less long-term debt, divided over the diluted shares, against the price.
function netCashFactor(years, balance, price) {
  const shares = years.filter((year) => isNumber(year.dilutedShares) && year.dilutedShares > 0).at(-1);
  if (!balance || !isNumber(balance.cash) || !isNumber(balance.debt) || !shares
    || !isNumber(price) || price <= 0) {
    return missing('netCash');
  }
  const perShare = (balance.cash - balance.debt) / shares.dilutedShares;
  const value = perShare / price;
  return {
    id: 'netCash', score: scale(value, LYNCH.netCash), value, perShare, end: balance.end, kind: balance.debtKind,
  };
}

// Inventory piling up faster than sales is one of Lynch's warning signs.
function inventoryFactor(years) {
  const rows = years.filter((year) => isNumber(year.inventory) && isNumber(year.revenue)
    && year.inventory > 0 && year.revenue > 0);
  if (rows.length < 2) return missing('inventory');
  const [before, latest] = rows.slice(-2);
  const inventoryGrowth = latest.inventory / before.inventory - 1;
  const salesGrowth = latest.revenue / before.revenue - 1;
  const value = inventoryGrowth - salesGrowth;
  return {
    id: 'inventory', score: scale(value, LYNCH.inventoryGap), value, inventoryGrowth, salesGrowth, end: latest.end,
  };
}

function buybackFactor(years) {
  const rows = years.filter((year) => isNumber(year.dilutedShares) && year.dilutedShares > 0);
  const span = Math.min(LYNCH.growthYears, rows.length - 1);
  if (span < LYNCH.fewestYears) return missing('buyback');
  const value = rows.at(-1).dilutedShares / rows.at(-1 - span).dilutedShares - 1;
  return { id: 'buyback', score: scale(value, LYNCH.shareChange), value, years: span };
}

export function analyzeLynch({ price, years = [], balance = null }) {
  const growth = earningsGrowth(years);
  const factors = [
    valueFactor(years, growth, price),
    growthFactor(growth),
    debtFactor(balance),
    netCashFactor(years, balance, price),
    inventoryFactor(years),
    buybackFactor(years),
  ];
  const scored = factors.filter((factor) => factor.score !== null);
  const total = scored.length >= LYNCH.fewestFactors
    ? scored.reduce((sum, factor) => sum + factor.score, 0) / scored.length
    : null;
  return {
    factors,
    total,
    used: scored.length,
    fewest: LYNCH.fewestFactors,
    category: category(growth),
    growth: growthSeries(years),
  };
}
