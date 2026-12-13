// Moving averages and relative strength over price bars. Pure, so they can be tested
// without a page. A value that can't be worked out yet is null, never filled in.

export function sma(values, length) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  values.forEach((value, index) => {
    if (value === null) {
      sum = 0;
      count = 0;
      return;
    }
    sum += value;
    count += 1;
    if (count > length) sum -= values[index - length];
    if (count >= length) out[index] = sum / length;
  });
  return out;
}

// The S&P 500 close on each bar's date. A date the index has no bar for stays null.
export function alignIndex(bars, index) {
  const byDate = new Map(index.map((item) => [item.date, item.close]));
  return bars.map((bar) => byDate.get(bar.date) ?? null);
}

// The stock's price divided by the index: a rising line is a stock beating the market.
export function rsLine(bars, index) {
  return alignIndex(bars, index).map((close, i) => (close ? bars[i].close / close : null));
}

// Weinstein's relative strength: the RS line against its own 52-week average, so
// above zero means stronger than usual against the market.
export function mansfield(rs, length = 52) {
  const average = sma(rs, length);
  return rs.map((value, i) => (value !== null && average[i] ? value / average[i] - 1 : null));
}
