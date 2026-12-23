// Turns text read from the broker's history screen into rows. Pure, so it can be
// tested without images. The screen lists rows newest first, with amounts in
// English and dates in Thai such as "5 มิ.ย. 69 - 10:00:00 น.", or, with the app set
// to English, "5 Jun 2026 - 10:00:00 AM".

import { needsTicker } from './csv.js';

const MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];
// The short and long vowels look alike in this font, so they count as one.
const shapeOf = (text) => text.replace(/[^ก-๙]/g, '').replaceAll('ี', 'ิ');
const MONTH_SHAPES = MONTHS.map(shapeOf);
const ENGLISH_MONTHS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];
const FEE_TYPES = { SEC: 'fee_sec', TAF: 'fee_taf', CAT: 'fee_cat' };
const BUDDHIST_YEARS = 543;

// Thai words in front of a ticker read as these characters.
const STRAY_LETTERS = /^[\dOBDGU]{1,3}$/;
const LONE_TICKER = /[A-Z][A-Z0-9.-]{0,9}/;
const FEE_TITLE = /ค่า|ธรรม|เนียม/;
const TRADE_TITLE = /^[ซขบ]/;
const CASH_TITLE = /ป.{0,2}นผล|ภาษี|ถอน|คืน|แลก|โอน|ฝาก/;

const AMOUNT_LINE = /([-+])?\s?([\d,]+\.\d{2})\s*USD/;
const DAY = /^\D*(\d{1,2})\s/;
const WORDED_DAY = /^\D*?(\d{1,2})(?=\s|[ก-๙])/;
const TIME = /(?:^|\D)(\d{2}:\d{2}:\d{2})(?!\d)/;
const YEAR = /(\d{2})\s*-?\s*\d{2}:/;
const ENGLISH_DATE = /(\d{1,2})\D{1,8}(20\d{2})(?:\D+(\d{2}):(\d{2}:\d{2})(?!\d)\s*([AP]M)?)?/i;
// A Thai date has a two-digit year and no AM or PM.
const LOOKS_ENGLISH = /20\d{2}\s*-|[AP]M\s*$|[A-Za-z]{3}/i;

// A line such as "AAAA -12.34 USD", or null if it isn't a row. The Thai word in
// front of a ticker reads as stray letters, as in "O0AAAA", so a ticker already
// known is looked for at the end of the word. A longer real ticker can end the same
// way, so only a digit in front proves the letters are stray.
// Anything else is marked as a guess.
export function readAmountLine(text, knownTickers = []) {
  const match = text.match(AMOUNT_LINE);
  if (!match) return null;

  const words = text.slice(0, match.index).match(/[A-Z][A-Z0-9.-]*|\d[A-Z0-9.-]+/g) ?? [];
  const word = words.at(-1) ?? '';
  const strayBefore = (ticker) => word.slice(0, word.length - ticker.length);
  const known = [...knownTickers]
    .sort((a, b) => b.length - a.length)
    .find((ticker) => word === ticker
      || (word.endsWith(ticker) && STRAY_LETTERS.test(strayBefore(ticker))));

  return {
    sign: match[1] ?? null,
    amount: Number(match[2].replaceAll(',', '')),
    word,
    label: known ?? word,
    knownLabel: Boolean(known) && (word === known || /\d/.test(strayBefore(known))),
    noComma: /\d{4}/.test(match[2]),
  };
}

// The amount is read a second time, enlarged on its own, which catches a misread
// digit and finds a lost sign. The broker writes a comma from 1,000 up, so a large
// amount without one has picked up a digit. Whatever doesn't add up is left for
// checking, because a wrong amount gives no other sign of itself.
export function settleAmount(first, again) {
  const read = again ?? first;
  const sign = first?.sign ?? again?.sign ?? null;
  const differ = Boolean(first && again) && (
    first.amount !== again.amount || Boolean(first.sign && again.sign && first.sign !== again.sign)
  );
  return {
    sign,
    amount: read.amount,
    checkAmount: !first || !sign || differ || read.noComma,
  };
}

// The reader sees the O of Oct as a zero, even against the day, and the u of Jul as น.
const fixEnglishMonth = (text) => text.replace(/[0O]ct/gi, 'Oct').replace(/Jน(?=[ln])/g, 'Ju');

function readEnglishMonth(text) {
  const word = fixEnglishMonth(text).match(/[A-Za-z]{3,}/)?.[0].slice(0, 3).toLowerCase();
  const index = ENGLISH_MONTHS.indexOf(word);
  return index === -1 ? null : index;
}

// An English date has a full year and a 12-hour clock. Without its AM or PM the time
// could be half a day out, so anything short of a whole date is left for checking.
function readEnglishDate(text) {
  const match = fixEnglishMonth(text).match(ENGLISH_DATE);
  if (!match) return { day: null, time: null, year: null, unsure: true };
  const [, dayText, year, hourText, rest, half] = match;
  const day = Number(dayText);
  const hour = Number(hourText);
  const hasTime = hour >= 1 && hour <= 12;
  const hour24 = (hour % 12) + (half?.toUpperCase() === 'PM' ? 12 : 0);
  return {
    day: day >= 1 && day <= 31 ? day : null,
    time: hasTime ? `${String(hour24).padStart(2, '0')}:${rest}` : null,
    year: Number(year),
    unsure: !hasTime || !half || readEnglishMonth(text) === null,
  };
}

// The Thai reading keeps the day apart from the month, while the digits alone give
// the cleanest time. When the day runs into the month's letters in the digits, which
// read as stray digits, it can't be trusted there and is left for checking. A digit
// gets lost far more often than one appears, so the longer day wins, and between
// two of the same length the digits do. Two days that differ or a time only the
// Thai reading found come back unsure.
export function readDateLine(digits, worded = '') {
  if (LOOKS_ENGLISH.test(digits)) return readEnglishDate(digits);

  const digitDay = digits.match(DAY)?.[1] ?? '';
  const wordedDay = worded.match(WORDED_DAY)?.[1] ?? '';
  const day = Number(wordedDay.length > digitDay.length ? wordedDay : digitDay);
  const digitTime = digits.match(TIME)?.[1];
  const year = Number(digits.match(YEAR)?.[1] ?? worded.match(YEAR)?.[1]);
  return {
    day: day >= 1 && day <= 31 ? day : null,
    time: digitTime ?? worded.match(TIME)?.[1] ?? null,
    year: year >= 60 && year <= 99 ? 2500 + year - BUDDHIST_YEARS : null,
    unsure: !digitTime || Boolean(digitDay && wordedDay && digitDay !== wordedDay),
  };
}

// The longest match wins, because มีค would otherwise pass as มค.
export function readMonth(text) {
  const english = readEnglishMonth(text);
  if (english !== null) return english;

  const letters = shapeOf(text);
  const matches = MONTH_SHAPES
    .map((shape, index) => ({ shape, index }))
    .filter(({ shape }) => letters.includes(shape))
    .sort((a, b) => b.shape.length - a.shape.length);
  return matches[0]?.index ?? null;
}

// The title decides, because a stock can share a name with a fee, as CAT does, and
// a ticker that wasn't read must not turn a trade into money moving.
export function readType(thai, label, sign) {
  if (FEE_TYPES[label] && !TRADE_TITLE.test(thai)) return FEE_TYPES[label];
  // Tax on a dividend is titled ภาษีหัก ณ ที่จ่ายเงินปันผล, so tax comes first.
  if (/ภาษี/.test(thai)) return 'withholding';
  if (/ป.{0,2}นผล/.test(thai)) return 'dividend';
  if (/ถอน/.test(thai)) return 'withdrawal';
  if (/คืน/.test(thai)) return 'commission_refund';
  if (/แลก/.test(thai)) return sign === '+' ? 'fx_in' : 'fx_out';
  if (/โอน|ฝาก/.test(thai) || (!label && !TRADE_TITLE.test(thai))) {
    return sign === '+' ? 'deposit' : 'withdrawal';
  }
  return sign === '+' ? 'sell' : 'buy';
}

// A fee without its title, or a row with neither a ticker nor a title to go on, is
// only a best guess at the type.
function typeIsGuess(thai, label) {
  if (FEE_TYPES[label]) return !FEE_TITLE.test(thai) && !TRADE_TITLE.test(thai);
  return !label && !TRADE_TITLE.test(thai) && !CASH_TITLE.test(thai);
}

const stamp = ({ monthCount, day, time }) => monthCount * 31 * 86400
  + day * 86400
  + Number(time.slice(0, 2)) * 3600
  + Number(time.slice(3, 5)) * 60
  + Number(time.slice(6, 8));

function mostCommon(values) {
  const counts = new Map();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// A month is the hardest thing to read, so one reading doesn't decide it. Rows run
// newest first, so a day that rises means the month before, and each month read
// on the screen votes for where the list starts. Rows that don't fit the vote or
// the time order, or whose day had to be guessed, come back marked for checking.
export function settleDates(rows) {
  let monthsBack = 0;
  let lastDay = null;
  let lastMonth = null;
  const placed = rows.map((row) => {
    // With no time the whole line was misread, so its day says nothing about the rest.
    const day = row.time === null ? null : row.day;
    const read = row.month !== null && row.year !== null ? row.year * 12 + row.month : null;
    // Two months read one or two apart say how far back the list went, even when
    // the day doesn't rise, as from the 4th of one month to the 4th of the last.
    // A bigger gap is more likely a misread, so then the days decide.
    const gap = read !== null && lastMonth !== null ? lastMonth - read : null;
    if (gap === 1 || gap === 2) monthsBack += gap;
    else if (gap !== 0 && day !== null && lastDay !== null && day > lastDay) monthsBack += 1;
    if (day !== null) lastDay = day;
    if (read !== null) lastMonth = read;
    return { ...row, monthsBack, usedDay: row.day ?? lastDay };
  });

  const start = mostCommon(placed
    .filter((row) => row.month !== null && row.year !== null)
    .map((row) => row.year * 12 + row.month + row.monthsBack));

  let newest = null;
  return placed.map((row) => {
    if (start === null || row.usedDay === null || row.time === null) {
      return { date: null, doubtful: true };
    }

    const monthCount = start - row.monthsBack;
    const year = Math.floor(monthCount / 12);
    const month = monthCount % 12;
    const seconds = stamp({ monthCount, day: row.usedDay, time: row.time });
    const outOfOrder = newest !== null && seconds > newest;
    const doubtful = outOfOrder || row.day === null || Boolean(row.unsure)
      || (row.month !== null && row.month !== month);
    if (!doubtful) newest = seconds;

    const pad = (value) => String(value).padStart(2, '0');
    return {
      date: `${year}-${pad(month + 1)}-${pad(row.usedDay)}T${row.time}`,
      doubtful,
    };
  });
}

// With no sign read at all, the title's first letter tells a sale from a purchase.
const SALE_TITLE = /^[ขบ]/;

// The ticker is read a second time from its own crop, clear of the Thai word in
// front of it. That crop can clip a first letter, so only two readings of the whole
// same word count, and then the ticker doesn't need to be known already.
function settleTicker(read, tickerText = '') {
  return tickerText.match(LONE_TICKER)?.[0] === read.word
    ? { ...read, label: read.word, knownLabel: true }
    : read;
}

function readRow(line, knownTickers) {
  const first = readAmountLine(line.line, knownTickers);
  const again = readAmountLine(line.again ?? '');
  if (!first && !again) return null;

  const { label, knownLabel } = settleTicker(first ?? again, line.ticker);
  return {
    ...line, ...settleAmount(first, again), label, knownLabel: Boolean(first) && knownLabel,
  };
}

// Turns what was read from each screenshot into rows to check. Overlapping
// screenshots repeat rows, so each one is kept once.
export function readTradeRows(images, knownTickers) {
  const rows = images.flatMap((lines) => {
    const parsed = lines.map((line) => readRow(line, knownTickers)).filter(Boolean);
    const dates = settleDates(parsed.map((line) => ({
      ...readDateLine(line.digits, line.month),
      month: readMonth(line.month),
    })));

    return parsed.map((line, index) => {
      const sign = line.sign ?? (SALE_TITLE.test(line.thai) ? '+' : '-');
      const type = readType(line.thai, line.label, sign);
      const hasTicker = needsTicker(type);
      return {
        type,
        ticker: hasTicker ? line.label : '',
        amount: line.amount,
        date: dates[index].date ?? '',
        checkAmount: line.checkAmount || typeIsGuess(line.thai, line.label) || Boolean(line.doubtAmount),
        checkDate: dates[index].doubtful || Boolean(line.doubtDate),
        checkTicker: hasTicker && (!line.knownLabel || Boolean(line.doubtTicker)),
      };
    });
  });

  return [...new Map(rows.map((row, index) => [
    [row.type, row.ticker, row.amount, row.date || index].join('|'),
    row,
  ])).values()];
}

// The reader's own confidence in a piece of text, from 0 to 1. Below this the field
// is marked for checking even when it parses.
export const SURE_SCORE = 0.85;
// A ticker the reader is this sure of passes as read twice. Below it, a ticker not
// already owned is marked for checking.
export const SURE_TICKER_SCORE = 0.95;

const READ_AMOUNT = /([-+]?\s?[\d,]+\.\d{2})\s*(U\S{0,2}D?)\s*$/;
const MONTH_WORD = /[ก-๙]\.\s?[ก-๙]\./;
const ENGLISH_MONTH_WORD = new RegExp(`\\d\\s?(?:${ENGLISH_MONTHS.join('|')}|0ct)`, 'i');
const LATIN_WORD = /[A-Z][A-Z0-9.-]*/g;

// English titles are put into the Thai words the rest of this file goes by. The case
// matters, since tickers are all capitals. The last entry is the word under a title.
const ENGLISH_TITLES = [
  [/Withholding|Tax/g, ' ภาษี '],
  [/Dividend/g, ' เงินปันผล '],
  [/Buy/g, ' ซื้อ '],
  [/Sell/g, ' ขาย '],
  [/Exchange/g, ' แลกเงิน '],
  [/Fee/g, ' ค่าธรรมเนียม '],
  [/U[Ss] Stocks|Commission/g, ' '],
  [/Rebate/g, ' คืนค่าคอมมิชชัน '],
  [/Auto-Transfer/g, ' โอนเงินอัตโนมัติ '],
  [/Deduct|Receive|Auto Transfer (?:In|Out)|Transfer-(?:in|out)/g, ' '],
];
const MIXED_TICKER = /(?<![A-Za-z])[A-Z]+[a-z][A-Z]+(?![A-Za-z])/g;
const toThaiTitle = (title) => ENGLISH_TITLES
  .reduce((text, [english, thai]) => text.replace(english, thai), title);

export function boxOf({ poly, text, score }) {
  const xs = poly.map((point) => point[0]);
  const ys = poly.map((point) => point[1]);
  return {
    text: text.trim(),
    score: score ?? 0,
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  };
}

const isDate = (text) => TIME.test(text) || MONTH_WORD.test(text)
  || ENGLISH_MONTH_WORD.test(text) || /\d{1,2}:\d{2}/.test(text);

// Groups the text boxes the reader found into the broker's rows. Each row hangs off
// its amount, on the right: the title is to its left, starting on the same line and
// sometimes wrapping to a second, and the date is under the amount. A row cut off at the
// bottom keeps what was read, so its missing date is marked for checking.
export function linesFromItems(items) {
  const boxes = items.map(boxOf).filter((box) => box.text);
  const amounts = boxes
    .filter((box) => READ_AMOUNT.test(box.text))
    .sort((a, b) => a.y0 - b.y0);
  const rest = boxes.filter((box) => !amounts.includes(box));

  return amounts.map((amount, index) => {
    const height = amount.y1 - amount.y0;
    const next = amounts[index + 1]?.y0 ?? Infinity;
    const [whole, figure, unit] = amount.text.match(READ_AMOUNT);
    // A title read in the same box as its amount sits in front of it.
    const before = amount.text.slice(0, amount.text.length - whole.length).trim();

    const date = rest
      .filter((box) => box.x1 >= amount.x0 && isDate(box.text)
        && box.y0 >= amount.y1 - height * 0.3 && box.y0 < next - height * 0.3)
      .sort((a, b) => a.y0 - b.y0)[0];
    // The title ends above the date's line, which also holds a word such as
    // ตัดเงิน under the title, and a month heading can follow below. An icon reads
    // as a lone symbol or letter, usually with a low score.
    const titleEnd = date ? date.y0 : amount.y1 + height * 1.5;
    const titles = rest
      .filter((box) => box.x1 <= amount.x0 + height && !isDate(box.text)
        && /[A-Zก-๙]/.test(box.text) && box.text.replace(/\s/g, '').length > 1
        && box.score >= 0.5
        && box.y0 >= amount.y0 - height * 0.8 && (box.y0 + box.y1) / 2 < titleEnd)
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

    const readTitle = toThaiTitle([before, ...titles.map((box) => box.text)].filter(Boolean).join(' '));
    // One small letter among a ticker's capitals, as in AoAA, is a capital misread.
    const title = readTitle.replace(MIXED_TICKER, (word) => word.toUpperCase());
    // Small letters left over are an English title not seen before, or a misread one.
    const oddTitle = /[a-z]/.test(title);
    const titleScore = Math.min(before ? amount.score : 1, ...titles.map((box) => box.score));
    const ticker = title.match(LATIN_WORD)?.at(-1) ?? '';
    const amountText = `${figure.replace(/\s/g, '')} USD`;
    const dateText = date?.text ?? '';

    return {
      line: `${ticker} ${amountText}`.trim(),
      again: amountText,
      ticker: titleScore >= SURE_TICKER_SCORE ? ticker : '',
      digits: dateText,
      month: dateText,
      thai: title.replace(/\s/g, ''),
      doubtAmount: amount.score < SURE_SCORE || unit !== 'USD' || oddTitle,
      doubtDate: Boolean(date) && date.score < SURE_SCORE,
      doubtTicker: Boolean(ticker) && (titleScore < SURE_SCORE || oddTitle || title !== readTitle),
    };
  });
}
