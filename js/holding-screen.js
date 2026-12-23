// Turns text read from the broker's assets screen into rows for the holdings form.
// Pure, so it can be tested without images. Each stock is two lines, its value above
// and its gain or loss in brackets below. Tapping one opens its shares, price, cost
// per share and total cost underneath, which the closed rows leave out.

import { costsAgree } from './csv.js';
import { SURE_SCORE, SURE_TICKER_SCORE, boxOf } from './trade-screen.js';

// The brackets tell a gain or loss here from an amount on the history screen.
const RESULT = /\(\s*([-+])?\s?([\d,]+\.\d{2})\s*USD|([-+])?\s?([\d,]+\.\d{2})\s*USD\s*\)/;
const PERCENT = /([-+])?\s?([\d,]+\.\d{2})\s*%/;
const NUMBER = /^[\d,]+\.\d+$/;
const TICKER_WORD = /(?<![A-Za-z])[A-Z][A-Za-z0-9.-]{0,9}(?![A-Za-z])/g;
const LISTED = /^(\d{1,3})\s*(?:สินทรัพย์|assets?)/i;

// Every figure on the screen is rounded to cents, so sums can be a cent or two off.
const CENTS_OFF = 0.021;

const middle = (box) => (box.y0 + box.y1) / 2;
const plain = (text) => text.replaceAll(',', '');
const placesOf = (text) => text.split('.')[1].length;
const signed = (sign, figure) => (sign === '-' ? -1 : 1) * Number(plain(figure));

function readTicker(box) {
  const word = box?.text.match(TICKER_WORD)?.at(-1) ?? '';
  const ticker = word.toUpperCase();
  // A small letter among a ticker's capitals is a capital misread.
  return { ticker, score: box?.score ?? 0, fixed: word !== ticker };
}

// Shares come with seven decimal places and the cost per share with four, both on the
// left. The price and the total cost are beside them.
function readDetail(boxes, edge) {
  const numbers = boxes.filter((box) => NUMBER.test(box.text));
  const left = numbers.filter((box) => box.x0 < edge * 0.3);
  const shares = left.find((box) => placesOf(box.text) > 4);
  const perShare = left.find((box) => placesOf(box.text) <= 4);
  const beside = (box) => box && numbers.find((other) => other.x0 > edge * 0.3
    && Math.abs(middle(other) - middle(box)) < box.y1 - box.y0);
  return { shares, perShare, total: beside(perShare), price: beside(shares) };
}

function readStock(result, boxes, end) {
  const height = result.y1 - result.y0;
  const edge = result.x1;
  const above = boxes.filter((box) => {
    const gap = middle(result) - middle(box);
    return gap > height * 0.8 && gap < height * 2.5;
  });
  const value = above.find((box) => NUMBER.test(box.text));
  const percent = above.find((box) => PERCENT.test(box.text));
  // A logo can hold letters too, and it's always further left than the ticker.
  const name = above
    .filter((box) => box !== value && box !== percent && box.x0 < edge * 0.45
      && box.text.match(TICKER_WORD))
    .sort((a, b) => b.x0 - a.x0)[0];

  const [, openSign, openFigure, closeSign, closeFigure] = result.text.match(RESULT);
  const [, percentSign, percentFigure] = percent?.text.match(PERCENT) ?? [];
  const sign = openSign ?? closeSign;
  const unrealized = signed(sign ?? percentSign, openFigure ?? closeFigure);

  const detail = readDetail(
    boxes.filter((box) => box.y0 > result.y1 && middle(box) < end),
    edge,
  );
  const text = (box) => (box ? plain(box.text) : '');
  const scores = Object.values(detail).filter(Boolean).map((box) => box.score);

  return {
    ...readTicker(name),
    value: value ? Number(plain(value.text)) : null,
    unrealized,
    shares: text(detail.shares),
    perShare: text(detail.perShare),
    total: text(detail.total),
    price: detail.price ? Number(plain(detail.price.text)) : null,
    percent: percentFigure ? signed(percentSign ?? sign, percentFigure) : null,
    doubtResult: result.score < SURE_SCORE
      || (unrealized !== 0 && !sign && !percentSign)
      || Boolean(sign && percentSign && sign !== percentSign),
    doubtFigures: scores.some((score) => score < SURE_SCORE),
  };
}

export function holdingsFromItems(items) {
  const all = items.map(boxOf)
    .map((box) => ({ ...box, text: box.text.replace(/[−–—]/g, '-') }))
    .filter((box) => box.text);
  // The heading over the list counts its stocks. The summary above it has a gain or
  // loss in brackets too, but for everything at once.
  const heading = all.find((box) => LISTED.test(box.text));
  const boxes = heading ? all.filter((box) => box.y0 > heading.y0) : all;
  const results = boxes.filter((box) => RESULT.test(box.text)).sort((a, b) => a.y0 - b.y0);

  return {
    listed: heading ? Number(heading.text.match(LISTED)[1]) : 0,
    stocks: results.map((result, index) => {
      const next = results[index + 1];
      const end = next ? middle(next) - (next.y1 - next.y0) * 2.5 : Infinity;
      return readStock(result, boxes, end);
      // Scrolled halfway off the top, a row has only the column headings above it.
    }).filter((stock) => stock.ticker && (stock.value !== null || stock.percent !== null)),
  };
}

const isOpen = (stock) => stock.shares !== '' && stock.total !== '';

// The figures have to fit each other, which catches a misread digit in any of them.
function checksOf(stock, known) {
  const total = Number(stock.total);
  const { value, unrealized, percent } = stock;
  const sumOff = value === null || Math.abs(total + unrealized - value) > CENTS_OFF;
  const costOff = stock.perShare !== '' && !costsAgree({
    shares: Number(stock.shares), perShare: Number(stock.perShare), total,
  });
  // The price is rounded to cents, which adds up over many shares.
  const priceOff = stock.price !== null && value !== null
    && Math.abs(Number(stock.shares) * stock.price - value)
      > Number(stock.shares) * 0.0051 + CENTS_OFF;
  const percentOff = percent !== null && total > 0
    && Math.abs((unrealized / total) * 100 - percent) > 0.011 + 1 / total;

  return [
    tickerDoubt(stock, known) && 'ticker',
    (stock.doubtFigures || sumOff || costOff || priceOff) && 'figures',
    (stock.doubtResult || sumOff || percentOff) && 'result',
  ].filter(Boolean);
}

const tickerDoubt = ({ ticker, score, fixed }, known) => fixed || score < SURE_SCORE
  || (score < SURE_TICKER_SCORE && !known.has(ticker));

// Returns rows for the form, and the stocks seen without their shares. A closed row
// has no share count, so it's only enough when the cost behind it is the one already
// saved, and then it just brings a new result.
export function readHoldingRows(images, saved, knownTickers = []) {
  const known = new Set([...knownTickers, ...Object.keys(saved)]);
  const stocks = new Map();
  for (const stock of images.flatMap((image) => image.stocks)) {
    const before = stocks.get(stock.ticker);
    if (!before || isOpen(stock) || !isOpen(before)) stocks.set(stock.ticker, stock);
  }

  const entries = [];
  const closed = [];
  for (const stock of stocks.values()) {
    const { ticker } = stock;
    const held = saved[ticker];
    const unrealized = String(stock.unrealized);
    if (isOpen(stock)) {
      entries.push({
        ticker,
        shares: stock.shares,
        perShare: stock.perShare,
        total: stock.total,
        unrealized,
        checks: checksOf(stock, known),
      });
    } else if (held && !held.outdated && stock.value !== null
      && Math.abs(stock.value - stock.unrealized - held.total) <= CENTS_OFF) {
      entries.push({
        ticker,
        shares: '',
        perShare: '',
        total: '',
        unrealized,
        checks: [
          tickerDoubt(stock, known) && 'ticker',
          stock.doubtResult && 'result',
        ].filter(Boolean),
      });
    } else {
      closed.push(ticker);
    }
  }

  const listed = Math.max(0, ...images.map((image) => image.listed));
  return { entries, closed, unseen: Math.max(0, listed - stocks.size) };
}
