// Scores a stock against Lowell Miller's dividend investing ideas: a high yield
// that's safe and keeps growing, from a company that isn't stretched. The
// thresholds are this app's reading of those ideas, not figures from the book,
// and they all live in MILLER so they can be tuned in one place.
//
// Every figure comes from what the company reported. A factor whose figures
// weren't reported gets no score rather than a guess, and the total is the average
// of the factors that could be scored. Pure, so it can be tested without a page.

export const MILLER = {
  // Each factor scores 0 at the first value and 10 at the second, in a straight line.
  yield: [0.01, 0.05],
  growth: [0, 0.1],
  yieldGrowth: [0.04, 0.12],
  // Payout scores fall as more of the profit or cash is paid out.
  payout: [0.9, 0.4],
  debtToEquity: [2, 0.5],
  // Payout bands for the chart and the safety wording.
  payoutSafe: 0.6,
  payoutRisky: 0.8,
  growthYears: 5,
  fewestGrowthYears: 3,
  consistencyYears: 10,
  fewestConsistencyYears: 3,
  fewestFactors: 4,
};

export const FACTORS = ['yield', 'growth', 'yieldGrowth', 'safety', 'debt', 'consistency'];

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

export function scale(value, [zeroAt, tenAt]) {
  const share = (value - zeroAt) / (tenAt - zeroAt);
  return Math.min(10, Math.max(0, share * 10));
}

export function payoutBand(ratio) {
  if (!isNumber(ratio)) return null;
  if (ratio < 0 || ratio > MILLER.payoutRisky) return 'risky';
  return ratio > MILLER.payoutSafe ? 'watch' : 'safe';
}

// Dividend per share against diluted earnings per share, year by year. A loss year
// has no meaningful ratio, so it's marked as a loss instead.
export function payoutSeries(years) {
  return years.filter((year) => isNumber(year.dps)).map((year) => {
    const loss = isNumber(year.eps) && year.eps <= 0;
    const ratio = isNumber(year.eps) && year.eps > 0 ? year.dps / year.eps : null;
    return {
      end: year.end, dps: year.dps, ratio, loss, band: loss ? 'risky' : payoutBand(ratio),
    };
  });
}

const missing = (id) => ({ id, score: null });

function yieldFactor(latest, price) {
  if (!latest || !isNumber(latest.dps) || !isNumber(price) || price <= 0) return missing('yield');
  const value = latest.dps / price;
  return {
    id: 'yield', score: scale(value, MILLER.yield), value, dps: latest.dps, end: latest.end,
  };
}

// Compound yearly growth of the dividend per share, over up to five fiscal years.
function growthFactor(paid) {
  const span = Math.min(MILLER.growthYears, paid.length - 1);
  if (span < MILLER.fewestGrowthYears) return missing('growth');
  const first = paid.at(-1 - span);
  const last = paid.at(-1);
  if (first.dps <= 0) return missing('growth');
  const value = (last.dps / first.dps) ** (1 / span) - 1;
  return {
    id: 'growth', score: scale(value, MILLER.growth), value, years: span,
    from: first.dps, to: last.dps,
  };
}

function yieldGrowthFactor(yieldResult, growthResult) {
  if (yieldResult.score === null || growthResult.score === null) return missing('yieldGrowth');
  const value = yieldResult.value + growthResult.value;
  return { id: 'yieldGrowth', score: scale(value, MILLER.yieldGrowth), value };
}

// The share of profit and of free cash flow paid out as dividends. The safer reading
// can't hide the riskier one, so the factor takes the lower score.
function safetyFactor(latest) {
  if (!latest) return missing('safety');
  const readings = [];
  if (isNumber(latest.dps) && isNumber(latest.eps)) {
    readings.push(latest.eps > 0
      ? { kind: 'earnings', ratio: latest.dps / latest.eps }
      : { kind: 'earnings', ratio: null, loss: true });
  }
  if (isNumber(latest.dividendsPaid) && isNumber(latest.operatingCash) && isNumber(latest.capex)) {
    const freeCash = latest.operatingCash - latest.capex;
    readings.push(freeCash > 0
      ? { kind: 'cash', ratio: latest.dividendsPaid / freeCash, freeCash }
      : { kind: 'cash', ratio: null, loss: true, freeCash });
  }
  if (readings.length === 0) return missing('safety');
  const scored = readings.map((reading) => ({
    ...reading,
    score: reading.loss ? 0 : scale(reading.ratio, MILLER.payout),
    band: reading.loss ? 'risky' : payoutBand(reading.ratio),
  }));
  const worst = scored.reduce((low, reading) => (reading.score < low.score ? reading : low));
  return {
    id: 'safety', score: worst.score, band: worst.band, readings: scored, end: latest.end,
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
    id: 'debt', score: scale(value, MILLER.debtToEquity), value, kind: balance.debtKind, end: balance.end,
  };
}

// Of the last ten fiscal years with a dividend on record, how many kept the dividend
// at least level with the year before and made a profit.
function consistencyFactor(years) {
  const paid = years.filter((year) => isNumber(year.dps)).slice(-(MILLER.consistencyYears + 1));
  const compared = paid.slice(1).map((year, index) => ({
    cut: year.dps < paid[index].dps,
    loss: isNumber(year.eps) ? year.eps < 0 : isNumber(year.netIncome) && year.netIncome < 0,
  }));
  if (compared.length < MILLER.fewestConsistencyYears) return missing('consistency');
  const good = compared.filter((year) => !year.cut && !year.loss).length;
  return {
    id: 'consistency',
    score: (good / compared.length) * 10,
    good,
    years: compared.length,
    cuts: compared.filter((year) => year.cut).length,
    losses: compared.filter((year) => year.loss).length,
  };
}

export function analyzeMiller({ price, years = [], balance = null }) {
  const paid = years.filter((year) => isNumber(year.dps));
  const latest = years.at(-1) ?? null;
  // Yield and growth need the latest year to have paid; a stopped dividend shows
  // as a cut in consistency and yields nothing.
  const latestPaid = latest && isNumber(latest.dps) ? latest : null;

  const yieldResult = yieldFactor(latestPaid, price);
  const growthResult = latestPaid ? growthFactor(paid) : missing('growth');
  const factors = [
    yieldResult,
    growthResult,
    yieldGrowthFactor(yieldResult, growthResult),
    safetyFactor(latestPaid),
    debtFactor(balance),
    consistencyFactor(years),
  ];

  const scored = factors.filter((factor) => factor.score !== null);
  const total = scored.length >= MILLER.fewestFactors
    ? scored.reduce((sum, factor) => sum + factor.score, 0) / scored.length
    : null;

  return {
    factors,
    total,
    used: scored.length,
    fewest: MILLER.fewestFactors,
    payout: payoutSeries(years),
    paysDividend: latestPaid !== null,
  };
}
