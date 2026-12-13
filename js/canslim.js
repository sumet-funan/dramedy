// Scores a stock against William O'Neil's CAN SLIM from How to Make Money in Stocks:
// Current quarterly earnings, Annual earnings, New highs, Supply and demand,
// Leader or laggard, Institutional sponsorship and Market direction. Earnings come
// from the company's filings and the rest from daily prices of the stock and the
// S&P 500. The thresholds are this app's reading of the book, and they all live in
// CANSLIM so they can be tuned in one place. Pure, so it can be tested without a page.

import { alignIndex, sma } from './indicators.js';

export const CANSLIM = {
  // Growth scores: 0 at no growth, 7 at O'Neil's 25% floor, 10 at 50% or more.
  growth: [[0, 0], [0.25, 7], [0.5, 10]],
  annualYears: 3,
  roeFloor: 0.17,
  // A year of falling earnings caps the annual score here.
  fallCap: 5,
  // Distance below the 52-week high: 10 at the high, 5 at 15% under, 0 at 30%.
  nearHigh: [[0, 10], [0.15, 5], [0.3, 0]],
  // Up-day against down-day volume over 50 days.
  accumulation: [[0.8, 0], [1, 5], [1.5, 10]],
  // A year's return less the S&P 500's.
  leader: [[-0.1, 0], [0, 5], [0.3, 10]],
  sessions: 50,
  yearDays: 252,
  monthDays: 22,
  quarterGap: [350, 380],
  fewestFactors: 5,
  chartQuarters: 12,
};

const C = CANSLIM;
const DAY_MS = 86400000;
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// A straight line between each pair of points, flat beyond the ends.
export function ramp(value, points) {
  if (value <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x0, y0] = points[i - 1];
    if (value <= x1) return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points.at(-1)[1];
}

const growthOf = (now, before) => (isNumber(now) && isNumber(before) && before > 0 ? now / before - 1 : null);

// Each quarter against the same quarter a year earlier.
export function quarterGrowth(quarters) {
  return quarters.map((quarter) => {
    const ends = Date.parse(quarter.end);
    const before = quarters.find((item) => {
      const gap = (ends - Date.parse(item.end)) / DAY_MS;
      return gap >= C.quarterGap[0] && gap <= C.quarterGap[1];
    });
    return {
      end: quarter.end,
      eps: quarter.eps,
      epsGrowth: before ? growthOf(quarter.eps, before.eps) : null,
      turnedProfit: Boolean(before && isNumber(before.eps) && before.eps <= 0 && quarter.eps > 0),
      revenueGrowth: before ? growthOf(quarter.revenue, before.revenue) : null,
      before: before?.end ?? null,
    };
  });
}

function currentFactor(quarters) {
  const growth = quarterGrowth(quarters.filter((quarter) => isNumber(quarter.eps)));
  const latest = growth.at(-1);
  if (!latest || !latest.before) return { id: 'canC', score: null };
  if (latest.epsGrowth === null) {
    return {
      id: 'canC', score: latest.turnedProfit ? 7 : 0, ...latest, loss: latest.eps <= 0,
    };
  }
  const previous = growth.at(-2);
  return {
    id: 'canC',
    score: ramp(latest.epsGrowth, C.growth),
    ...latest,
    accelerating: previous?.epsGrowth != null ? latest.epsGrowth > previous.epsGrowth : null,
  };
}

function annualFactor(years) {
  const rows = years.filter((year) => isNumber(year.eps)).slice(-(C.annualYears + 1));
  if (rows.length < C.annualYears + 1) return { id: 'canA', score: null };
  const first = rows[0];
  const last = rows.at(-1);
  const latest = years.at(-1);
  const roe = isNumber(latest?.netIncome) && isNumber(latest?.equity) && latest.equity > 0
    ? latest.netIncome / latest.equity
    : null;
  if (first.eps <= 0 || last.eps <= 0) {
    return {
      id: 'canA', score: 0, loss: true, from: first.eps, to: last.eps, years: C.annualYears, roe,
    };
  }
  const value = (last.eps / first.eps) ** (1 / C.annualYears) - 1;
  const falls = rows.slice(1).filter((year, i) => year.eps < rows[i].eps).length;
  const score = ramp(value, C.growth);
  return {
    id: 'canA',
    score: falls > 0 ? Math.min(score, C.fallCap) : score,
    value,
    falls,
    from: first.eps,
    to: last.eps,
    years: C.annualYears,
    roe,
  };
}

function newHighFactor(bars) {
  const year = bars.slice(-C.yearDays);
  if (year.length < C.yearDays) return { id: 'canN', score: null };
  const high = Math.max(...year.map((bar) => bar.high));
  const close = bars.at(-1).close;
  const below = 1 - close / high;
  return {
    id: 'canN', score: ramp(below, C.nearHigh), below, high, close,
  };
}

function supplyFactor(bars) {
  const recent = bars.slice(-(C.sessions + 1));
  if (recent.length < C.sessions + 1) return { id: 'canS', score: null };
  const days = recent.slice(1).map((bar, i) => ({ up: bar.close > recent[i].close, volume: bar.volume }));
  const up = days.filter((day) => day.up);
  const down = days.filter((day) => !day.up);
  if (up.length === 0 || down.length === 0) return { id: 'canS', score: null };
  const mean = (list) => list.reduce((sum, day) => sum + day.volume, 0) / list.length;
  const value = mean(up) / mean(down);
  return {
    id: 'canS', score: ramp(value, C.accumulation), value, upDays: up.length, downDays: down.length,
  };
}

function leaderFactor(bars, index) {
  const closes = alignIndex(bars, index);
  const last = bars.length - 1;
  if (last < C.yearDays || !closes[last] || !closes[last - C.yearDays]) return { id: 'canL', score: null };
  const stock = bars[last].close / bars[last - C.yearDays].close - 1;
  const market = closes[last] / closes[last - C.yearDays] - 1;
  return {
    id: 'canL', score: ramp(stock - market, C.leader), value: stock - market, stock, market,
  };
}

// The S&P 500 against its 50- and 200-day averages, and whether the 200-day is rising.
function marketFactor(index) {
  const closes = index.map((item) => item.close);
  const ma50 = sma(closes, 50);
  const ma200 = sma(closes, 200);
  const last = closes.length - 1;
  if (last < 0 || ma200[last] === null || ma200[last - C.monthDays] == null) return { id: 'canM', score: null };
  const close = closes[last];
  const rising = ma200[last] > ma200[last - C.monthDays];
  const above50 = close > ma50[last];
  const above200 = close > ma200[last];
  let state = 'down';
  if (above200 && above50 && rising) state = 'up';
  else if (above200) state = 'pressure';
  return {
    id: 'canM',
    score: state === 'up' ? 10 : state === 'pressure' ? 5 : 0,
    state,
    close,
    ma50: ma50[last],
    ma200: ma200[last],
    date: index.at(-1).date,
  };
}

export function analyzeCanslim({ filings = null, prices = null }) {
  const quarters = filings?.found ? filings.quarters ?? [] : [];
  const years = filings?.found ? filings.years ?? [] : [];
  const bars = prices?.found ? prices.bars : [];
  const index = prices?.found ? prices.index : [];
  const factors = [
    currentFactor(quarters),
    annualFactor(years),
    newHighFactor(bars),
    supplyFactor(bars),
    leaderFactor(bars, index),
    // Institutional holdings come from funds' 13F filings, which this app doesn't read.
    { id: 'canI', score: null },
    marketFactor(index),
  ];
  const scored = factors.filter((factor) => factor.score !== null);
  const total = scored.length >= C.fewestFactors
    ? scored.reduce((sum, factor) => sum + factor.score, 0) / scored.length
    : null;
  return {
    factors,
    total,
    used: scored.length,
    fewest: C.fewestFactors,
    quarters: quarterGrowth(quarters.filter((quarter) => isNumber(quarter.eps))).slice(-C.chartQuarters),
    asOf: bars.at(-1)?.date ?? null,
  };
}
