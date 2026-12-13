// Made-up price bars for the demo and the tests: a long climb, then a base whose
// pullbacks shrink, then a breakout on heavy volume. None of it is real.

const DAY_MS = 86400000;

export function demoPath(length, seed = 1) {
  const climb = Math.floor(length * 0.76);
  const top = 61;
  return Array.from({ length }, (_, i) => {
    if (i < climb) return 20 + i * ((top - 21) / climb) + Math.sin(i / 5 + seed) * 0.8;
    if (i === length - 1) return top * 1.03;
    const t = (i - climb) / (length - 1 - climb);
    // Three pullbacks, each shallower: 18%, 9%, 4%, then a tight finish.
    const dip = t < 0.35 ? Math.sin((t / 0.35) * Math.PI) * 0.18
      : t < 0.65 ? Math.sin(((t - 0.35) / 0.3) * Math.PI) * 0.09
        : t < 0.92 ? Math.sin(((t - 0.65) / 0.27) * Math.PI) * 0.04 : 0.01;
    return top * (1 - dip);
  });
}

export function demoBars(length, stepDays, seed = 1) {
  const closes = demoPath(length, seed);
  const start = Date.now() - (length - 1) * stepDays * DAY_MS;
  return closes.map((close, i) => {
    const open = i === 0 ? close : closes[i - 1];
    const late = i > length * 0.7 && i < length - 3;
    return {
      date: new Date(start + i * stepDays * DAY_MS).toISOString().slice(0, 10),
      open,
      high: Math.max(open, close) * 1.006,
      low: Math.min(open, close) * 0.994,
      close,
      volume: i === length - 1 ? 3e6 : late ? 6e5 : 1e6 + (i % 7) * 5e4,
    };
  });
}

export function demoIndex(bars) {
  return bars.map((bar, i) => ({ date: bar.date, close: 4000 + i * 2 }));
}
