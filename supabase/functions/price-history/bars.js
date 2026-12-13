// Turns Yahoo Finance's chart answer into price bars. A bar missing any of its
// open, high, low, close or volume is left out rather than filled in. Plain
// JavaScript with no imports, so the Edge Function and the tests both load it.

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// Weekly bars cover about five years, so a 30-week average and the trend before it
// can be worked out for two years of chart. Daily bars cover two years, so a 200-day
// average can be worked out for one year of chart.
export const INTERVALS = {
  weekly: { interval: '1wk', range: '5y' },
  daily: { interval: '1d', range: '2y' },
};

export function priceBars(chart) {
  const result = chart?.chart?.result?.[0];
  const times = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const bars = [];
  times.forEach((seconds, index) => {
    const bar = {
      date: new Date(seconds * 1000).toISOString().slice(0, 10),
      open: quote.open?.[index],
      high: quote.high?.[index],
      low: quote.low?.[index],
      close: quote.close?.[index],
      volume: quote.volume?.[index],
    };
    if ([bar.open, bar.high, bar.low, bar.close, bar.volume].every(isNumber) && bar.close > 0) {
      bars.push(bar);
    }
  });
  return {
    currency: result?.meta?.currency ?? null,
    name: result?.meta?.longName ?? result?.meta?.shortName ?? null,
    bars,
  };
}
