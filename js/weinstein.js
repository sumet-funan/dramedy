// Stan Weinstein's stage analysis from Secrets for Profiting in Bull and Bear
// Markets, on weekly bars: the 30-week average, the price against it, volume and
// relative strength against the S&P 500. The rules that turn those into stages and
// scores are this app's reading of the book, and they all live in WEINSTEIN so
// they can be tuned in one place. Pure, so it can be tested without a page.

import { scale } from './miller.js';
import { mansfield, rsLine, sma } from './indicators.js';

export const WEINSTEIN = {
  average: 30,
  // The 30-week average counts as rising or falling once it moves this much in 4 weeks.
  slopeWeeks: 4,
  slopeFlat: 0.005,
  // The trend before a flat average tells a base (stage 1) from a top (stage 3).
  trendWeeks: 26,
  // A stage changes only after the new one shows two weeks running.
  confirmWeeks: 2,
  earlyWeeks: 8,
  extended: 0.25,
  chartWeeks: 104,
  volumeWeeks: 13,
  stageScore: {
    '1A': 4, '1B': 7, '2A': 10, '2B': 6, '3A': 2, '3B': 1, '4A': 0, '4B': 1,
  },
  // Price against the 30-week average: 10 from on it to this far above.
  bestAbove: 0.15,
  belowZero: -0.1,
  tooFar: 0.4,
  tooFarScore: 4,
  upDownVolume: [0.7, 1.5],
  rs: [-0.1, 0.15],
  fewestFactors: 3,
};

const W = WEINSTEIN;

function rawStage(close, average, slope, trend, before) {
  const direction = slope >= W.slopeFlat ? 'up' : slope <= -W.slopeFlat ? 'down' : 'flat';
  const above = close > average;
  const fromBelow = before === 4 || before === 1;
  if (direction === 'up' && above) return 2;
  if (direction === 'down' && !above) return 4;
  if (direction === 'flat') {
    if (trend === null) return fromBelow || before === null ? 1 : 3;
    return trend > 0 ? 3 : 1;
  }
  // Breaking below a rising average is a top forming, unless a base just failed.
  if (direction === 'up') return before === 1 ? 1 : 3;
  // Climbing above a falling average is a base forming, unless a top is still breaking.
  return before === 2 || before === 3 ? 3 : 1;
}

function substage(stage, weeks, distance) {
  if (stage === 2) return weeks <= W.earlyWeeks && distance <= W.extended ? 'A' : 'B';
  if (stage === 4) return weeks <= W.earlyWeeks ? 'A' : 'B';
  if (stage === 1) return distance > 0 ? 'B' : 'A';
  return distance > 0 ? 'A' : 'B';
}

export function stages(bars) {
  const closes = bars.map((bar) => bar.close);
  const average = sma(closes, W.average);
  let current = null;
  let candidate = null;
  let candidateWeeks = 0;
  let weeks = 0;
  return bars.map((bar, i) => {
    if (average[i] === null || average[i - W.slopeWeeks] == null) return null;
    const slope = average[i] / average[i - W.slopeWeeks] - 1;
    const trend = average[i - W.trendWeeks] ? average[i] / average[i - W.trendWeeks] - 1 : null;
    const found = rawStage(bar.close, average[i], slope, trend, current);
    if (current === null) {
      current = found;
      weeks = 0;
    } else if (found !== current) {
      candidateWeeks = found === candidate ? candidateWeeks + 1 : 1;
      candidate = found;
      if (candidateWeeks >= W.confirmWeeks) {
        current = found;
        weeks = candidateWeeks - 1;
        candidate = null;
        candidateWeeks = 0;
      }
    } else {
      candidate = null;
      candidateWeeks = 0;
    }
    weeks += 1;
    const distance = bar.close / average[i] - 1;
    return {
      stage: current, sub: substage(current, weeks, distance), weeks, slope, distance, average: average[i],
    };
  });
}

function priceScore(distance) {
  if (distance < 0) return scale(distance, [W.belowZero, 0]);
  if (distance <= W.bestAbove) return 10;
  return 10 - (scale(distance, [W.bestAbove, W.tooFar]) / 10) * (10 - W.tooFarScore);
}

function volumeFactor(bars) {
  const recent = bars.slice(-(W.volumeWeeks + 1));
  const moves = recent.slice(1).map((bar, i) => ({ up: bar.close > recent[i].close, volume: bar.volume }));
  const up = moves.filter((move) => move.up);
  const down = moves.filter((move) => !move.up);
  if (moves.length < W.volumeWeeks || up.length === 0 || down.length === 0) {
    return { id: 'stageVolume', score: null };
  }
  const mean = (list) => list.reduce((sum, move) => sum + move.volume, 0) / list.length;
  const value = mean(up) / mean(down);
  const latest = bars.at(-1).volume / mean(moves.slice(0, -1));
  return {
    id: 'stageVolume', score: scale(value, W.upDownVolume), value, upWeeks: up.length, downWeeks: down.length, latest,
  };
}

export function analyzeWeinstein({ bars = [], index = [] }) {
  const found = stages(bars);
  const latest = found.at(-1) ?? null;
  const rs = mansfield(rsLine(bars, index));
  const rsNow = rs.at(-1);
  const rsBefore = rs.at(-1 - W.slopeWeeks);

  const factors = [
    latest
      ? {
        id: 'stage', score: W.stageScore[`${latest.stage}${latest.sub}`], stage: latest.stage, sub: latest.sub, weeks: latest.weeks, slope: latest.slope,
      }
      : { id: 'stage', score: null },
    latest
      ? {
        id: 'stagePrice', score: priceScore(latest.distance), value: latest.distance, average: latest.average, close: bars.at(-1).close,
      }
      : { id: 'stagePrice', score: null },
    bars.length > 0 ? volumeFactor(bars) : { id: 'stageVolume', score: null },
    rsNow !== null && rsNow !== undefined
      ? {
        id: 'stageRs', score: scale(rsNow, W.rs), value: rsNow, rising: rsBefore != null ? rsNow > rsBefore : null,
      }
      : { id: 'stageRs', score: null },
  ];
  const scored = factors.filter((factor) => factor.score !== null);
  const total = scored.length >= W.fewestFactors
    ? scored.reduce((sum, factor) => sum + factor.score, 0) / scored.length
    : null;
  return {
    factors,
    total,
    used: scored.length,
    fewest: W.fewestFactors,
    current: latest,
    asOf: bars.at(-1)?.date ?? null,
    chart: {
      from: Math.max(0, bars.length - W.chartWeeks),
      averages: [{ id: 'ma30', values: sma(bars.map((bar) => bar.close), W.average) }],
      stages: found,
      rs,
    },
  };
}
