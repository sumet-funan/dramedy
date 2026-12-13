// Mark Minervini's SEPA checks on daily bars: his 8-point trend template, a
// volatility contraction pattern (VCP) base, and a breakout above its pivot on
// heavy volume. Each trend template point is pass or fail and worth 1, the base 1
// and the breakout 1, out of 10. How a base, its contractions and its pivot are
// found is this app's reading of his books, and every threshold lives in MINERVINI
// so it can be tuned in one place. Pure, so it can be tested without a page.

import { alignIndex, rsLine, sma } from './indicators.js';

export const MINERVINI = {
  monthDays: 22,
  yearDays: 252,
  quarterDays: 63,
  aboveLow: 0.3,
  nearHigh: 0.25,
  // A base is looked for in the last six months, starting at its highest high.
  baseDays: 130,
  shortestBase: 10,
  // A swing counts once price turns this far from its last high or low.
  swing: 0.03,
  fewestContractions: 2,
  deepestFirst: 0.35,
  tightestLast: 0.12,
  // Volume in the last contraction against the 50-day average as the base began.
  dryVolume: 1,
  breakoutVolume: 1.5,
  breakoutDays: 5,
  buyRange: 0.05,
  // Minervini keeps a loss to 7–8% at most.
  maxLoss: 0.08,
  chartDays: 252,
};

const M = MINERVINI;
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function check(id, pass, values = {}) {
  return { id, pass, ...values };
}

export function trendTemplate(bars, index) {
  const closes = bars.map((bar) => bar.close);
  const ma50 = sma(closes, 50);
  const ma150 = sma(closes, 150);
  const ma200 = sma(closes, 200);
  const last = bars.length - 1;
  const close = closes[last];
  const at = (list, back = 0) => (last - back >= 0 ? list[last - back] : null);
  const has = (...values) => values.every(isNumber);

  const year = bars.slice(-M.yearDays);
  const low = year.length >= M.yearDays ? Math.min(...year.map((bar) => bar.low)) : null;
  const high = year.length >= M.yearDays ? Math.max(...year.map((bar) => bar.high)) : null;

  const rs = rsLine(bars, index);
  const indexCloses = alignIndex(bars, index);
  const rsNow = at(rs);
  const rsBefore = at(rs, M.quarterDays);
  const stockYear = last >= M.yearDays ? close / closes[last - M.yearDays] - 1 : null;
  const indexYear = last >= M.yearDays && indexCloses[last] && indexCloses[last - M.yearDays]
    ? indexCloses[last] / indexCloses[last - M.yearDays] - 1
    : null;

  const values = {
    close, ma50: at(ma50), ma150: at(ma150), ma200: at(ma200), ma200Before: at(ma200, M.monthDays),
  };
  return {
    averages: { ma50, ma150, ma200 },
    rs,
    checks: [
      check('tt1', has(values.ma150, values.ma200) ? close > values.ma150 && close > values.ma200 : null, values),
      check('tt2', has(values.ma150, values.ma200) ? values.ma150 > values.ma200 : null, values),
      check('tt3', has(values.ma200, values.ma200Before) ? values.ma200 > values.ma200Before : null, values),
      check('tt4', has(values.ma50, values.ma150, values.ma200)
        ? values.ma50 > values.ma150 && values.ma50 > values.ma200
        : null, values),
      check('tt5', has(values.ma50) ? close > values.ma50 : null, values),
      check('tt6', has(low) ? close >= low * (1 + M.aboveLow) : null, { close, low, above: has(low) ? close / low - 1 : null }),
      check('tt7', has(high) ? close >= high * (1 - M.nearHigh) : null, { close, high, below: has(high) ? 1 - close / high : null }),
      check('tt8', has(rsNow, rsBefore, stockYear, indexYear) ? rsNow > rsBefore && stockYear > indexYear : null, {
        rsRising: has(rsNow, rsBefore) ? rsNow > rsBefore : null, stockYear, indexYear,
      }),
    ],
  };
}

// Walks the base from its highest high, noting each fall from a swing high to the
// next swing low. A fall still going on at the last bar counts as the latest one.
export function contractions(bars, start) {
  const found = [];
  let highAt = start;
  let lowAt = null;
  for (let i = start + 1; i < bars.length; i += 1) {
    if (lowAt === null) {
      if (bars[i].high > bars[highAt].high) highAt = i;
      else if (bars[i].low <= bars[highAt].high * (1 - M.swing)) lowAt = i;
    } else if (bars[i].low < bars[lowAt].low) {
      lowAt = i;
    } else if (bars[i].high >= bars[lowAt].low * (1 + M.swing)) {
      found.push({ highAt, lowAt });
      highAt = i;
      lowAt = null;
    }
  }
  if (lowAt !== null) found.push({ highAt, lowAt });
  return found.map(({ highAt: h, lowAt: l }) => ({
    highAt: h,
    lowAt: l,
    high: bars[h].high,
    low: bars[l].low,
    depth: 1 - bars[l].low / bars[h].high,
  }));
}

export function findBase(bars) {
  if (bars.length < M.baseDays) return null;
  // The last few days are left out, so a breakout to a new high doesn't hide its own base.
  const from = bars.length - M.baseDays;
  let start = from;
  for (let i = from; i < bars.length - M.breakoutDays; i += 1) if (bars[i].high > bars[start].high) start = i;
  if (bars.length - 1 - start < M.shortestBase) return { start, tooShort: true, contractions: [] };

  const found = contractions(bars, start);
  const volumes = sma(bars.map((bar) => bar.volume), 50);
  const last = found.at(-1);
  const lastVolume = last
    ? bars.slice(last.highAt, last.lowAt + 1).reduce((sum, bar) => sum + bar.volume, 0) / (last.lowAt - last.highAt + 1)
    : null;
  // Volume in the last pullback against the 50-day average as the base began.
  const dryUp = last && volumes[start] ? lastVolume / volumes[start] : null;
  const tightening = found.every((item, i) => i === 0 || item.depth < found[i - 1].depth);
  const vcp = found.length >= M.fewestContractions
    && tightening
    && found[0].depth <= M.deepestFirst
    && last.depth <= M.tightestLast
    && dryUp !== null && dryUp < M.dryVolume;
  return {
    start, contractions: found, tightening, dryUp, vcp, pivot: last ? last.high : null, pivotAt: last ? last.highAt : null,
  };
}

// A close above the pivot in the last few days, on volume well above the 50 days before.
export function findBreakout(bars, base) {
  if (!base?.vcp) return null;
  const volumes = sma(bars.map((bar) => bar.volume), 50);
  for (let i = Math.max(base.pivotAt + 1, bars.length - M.breakoutDays); i < bars.length; i += 1) {
    const average = volumes[i - 1];
    if (bars[i].close > base.pivot && average && bars[i].volume >= average * M.breakoutVolume) {
      return { at: i, date: bars[i].date, volume: bars[i].volume / average };
    }
  }
  return null;
}

export function analyzeMinervini({ bars = [], index = [] }) {
  const template = trendTemplate(bars, index);
  const base = findBase(bars);
  const breakout = findBreakout(bars, base);
  const close = bars.at(-1)?.close ?? null;
  const volumes = sma(bars.map((bar) => bar.volume), 50);

  let buy = null;
  if (base?.vcp) {
    const lastLow = base.contractions.at(-1).low;
    const stop = Math.max(lastLow, base.pivot * (1 - M.maxLoss));
    buy = {
      pivot: base.pivot,
      upTo: base.pivot * (1 + M.buyRange),
      stop,
      risk: 1 - stop / base.pivot,
      neededVolume: volumes.at(-1) ? volumes.at(-1) * M.breakoutVolume : null,
      state: breakout
        ? (close <= base.pivot * (1 + M.buyRange) ? 'inRange' : 'extended')
        : 'waiting',
    };
  }

  const checks = [
    ...template.checks,
    {
      id: 'vcp',
      pass: bars.length < M.baseDays ? null : Boolean(base?.vcp),
      base,
    },
    {
      id: 'breakout',
      pass: bars.length < M.baseDays ? null : Boolean(breakout),
      breakout,
      pivot: base?.vcp ? base.pivot : null,
    },
  ];
  const known = checks.filter((item) => item.pass !== null);
  const passed = known.filter((item) => item.pass).length;
  return {
    checks,
    passed,
    known: known.length,
    total: known.length === checks.length ? passed : null,
    base,
    breakout,
    buy,
    waitFor: checks.filter((item) => item.pass === false).map((item) => item.id),
    asOf: bars.at(-1)?.date ?? null,
    chart: {
      from: Math.max(0, bars.length - M.chartDays),
      averages: [
        { id: 'ma50', values: template.averages.ma50 },
        { id: 'ma150', values: template.averages.ma150 },
        { id: 'ma200', values: template.averages.ma200 },
      ],
      rs: template.rs,
    },
  };
}
