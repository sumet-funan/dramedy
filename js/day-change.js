// How far today's prices are from the close before them. A close is kept beside the
// price it came with, and only counts while that is still the saved price, because a
// price from a screenshot or another device can belong to a different day.

const CLOSES_KEY = 'dramedy.previousCloses';

const isPositive = (value) => typeof value === 'number' && value > 0 && Number.isFinite(value);

// What a browser kept can be old or edited, so anything odd is dropped.
export function parseCloses(text) {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(text) ?? {})
      .filter(([, close]) => isPositive(close?.price) && isPositive(close?.previous))
      .map(([ticker, { price, previous }]) => [ticker, { price, previous }]));
  } catch {
    return {};
  }
}

export function closesFrom(prices, previous = {}) {
  return Object.fromEntries(Object.entries(prices)
    .filter(([ticker, price]) => isPositive(price) && isPositive(previous[ticker]))
    .map(([ticker, price]) => [ticker, { price, previous: previous[ticker] }]));
}

function previousClose(stock, closes) {
  const close = Object.hasOwn(closes, stock.ticker) ? closes[stock.ticker] : null;
  return close && close.price === stock.price ? close.previous : null;
}

export function dayPercent(stock, closes) {
  const previous = previousClose(stock, closes);
  return previous === null ? null : (stock.price / previous - 1) * 100;
}

// Weighed by what each holding was worth at the last close. `counted` says how many
// of the stocks had one.
export function dayChange(stocks, closes) {
  const known = stocks.filter((stock) => previousClose(stock, closes) !== null);
  const sum = (priceOf) => known.reduce((all, stock) => all + stock.sharesHeld * priceOf(stock), 0);
  const before = sum((stock) => previousClose(stock, closes));
  return {
    counted: known.length,
    percent: before > 0 ? (sum((stock) => stock.price) / before - 1) * 100 : null,
  };
}

export function savedCloses() {
  try {
    return parseCloses(localStorage.getItem(CLOSES_KEY));
  } catch {
    return {};
  }
}

export function saveCloses(closes) {
  try {
    localStorage.setItem(CLOSES_KEY, JSON.stringify(closes));
  } catch {
    // They still last until the page closes.
  }
}

export function forgetCloses() {
  try {
    localStorage.removeItem(CLOSES_KEY);
  } catch {
    // Nothing was kept.
  }
}
