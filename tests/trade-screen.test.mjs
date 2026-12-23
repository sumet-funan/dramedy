import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  linesFromItems, readAmountLine, readDateLine, readMonth, readTradeRows, readType, settleAmount,
  settleDates,
} from '../js/trade-screen.js';

test('reads an amount line', () => {
  assert.deepEqual(readAmountLine('AAAA -12.34 USD'), {
    sign: '-', amount: 12.34, word: 'AAAA', label: 'AAAA', knownLabel: false, noComma: false,
  });
  assert.equal(readAmountLine('+2,345.00 USD').amount, 2345);
  assert.equal(readAmountLine('12.34 THB'), null);
});

test('strips stray letters from a known ticker', () => {
  const line = readAmountLine('O0AAAA -12.34 USD', ['AAA', 'AAAA']);
  assert.equal(line.label, 'AAAA');
  assert.equal(line.knownLabel, true);
});

test('fee names count as known', () => {
  assert.equal(readAmountLine('TAF -0.05 USD').label, 'TAF');
});

test('reads a date line, taking the Buddhist year', () => {
  assert.deepEqual(readDateLine('2 0.9.69 - 10:20:30', '2 มิ.ย. 69 - 10:20:30'), {
    day: 2, time: '10:20:30', year: 2026, unsure: false,
  });
});

test('leaves a day alone when it runs into the month', () => {
  assert.equal(readDateLine('30..69-10:20:30').day, null);
  assert.equal(readDateLine('30..69-10:20:30').time, '10:20:30');
});

test('a known ticker does not swallow a longer one that ends the same way', () => {
  const line = readAmountLine('0 AAZZ -12.34 USD', ['ZZ']);
  assert.equal(line.label, 'AAZZ');
  assert.equal(line.knownLabel, false);
});

test('stray letters with no digit suggest a known ticker but stay marked', () => {
  const line = readAmountLine('OOAAAA -12.34 USD', ['AAAA']);
  assert.equal(line.label, 'AAAA');
  assert.equal(line.knownLabel, false);
});

test('reads a ticker of one letter', () => {
  assert.equal(readAmountLine('0 Z -12.34 USD').label, 'Z');
});

test('reads months, preferring the longer match', () => {
  assert.equal(readMonth('มิ.ย. 69'), 5);
  assert.equal(readMonth('2 มี.ย. 69 - 10:20:30'), 5);
  assert.equal(readMonth('มี.ค. 69'), 2);
  assert.equal(readMonth('ม.ค. 69'), 0);
  assert.equal(readMonth('กข'), null);
});

test('a month with a doubled letter still reads', () => {
  assert.equal(readMonth('16 กก.ย. 69 - 10:20:30'), 8);
});

test('the Thai reading gives a day the digits lost', () => {
  const digits = '1.. 69 - 10:20:30';
  assert.deepEqual(readDateLine(digits, '11 พ.ค. 69 - 10:2 0'), {
    day: 11, time: '10:20:30', year: 2026, unsure: false,
  });
  assert.equal(readDateLine('1 .. 69 - 10:20:30', '11 พ.ค. 69 - 10:20:30').unsure, true);
  assert.equal(readDateLine('1.8.69 -10:20:30', '1เม.ย. 69 - 10:20:3 0').day, 1);
});

test('a time only the Thai reading found comes back unsure', () => {
  const date = readDateLine('', '5 พ.ค. 69 - 10:20:30');
  assert.equal(date.time, '10:20:30');
  assert.equal(date.unsure, true);
});

test('a time with a stray digit stuck to it does not count', () => {
  assert.equal(readDateLine('3..69-07:4152', '3 ก.ค. 69 - 017:41:152').time, null);
});

test('between two days of the same length the digits win, and it stays unsure', () => {
  const date = readDateLine('23 1.9. 69 - 10:20:30', '25ก.ย. 69 - 10:20:30');
  assert.equal(date.day, 23);
  assert.equal(date.unsure, true);
});

test('the digits give a day the Thai reading cut short, and it stays unsure', () => {
  const date = readDateLine('21 .. 69 - 10:20:30', '2 พ.ค. 69 - 10:20:30');
  assert.equal(date.day, 21);
  assert.equal(date.unsure, true);
});

test('a row with no time does not move the rows after it to another month', () => {
  const rows = settleDates([
    { day: 25, time: '10:00:00', year: 2026, month: 8 },
    { day: 9, time: null, year: null, month: null },
    { day: 17, time: '09:00:00', year: 2026, month: 8 },
  ]);
  assert.equal(rows[1].doubtful, true);
  assert.equal(rows[2].date, '2026-09-17T09:00:00');
});

const amountOf = (text) => readAmountLine(text);

test('an amount read the same way twice needs no checking', () => {
  assert.deepEqual(settleAmount(amountOf('AAAA -12.34 USD'), amountOf('-12.34 USD')), {
    sign: '-', amount: 12.34, checkAmount: false,
  });
});

test('the enlarged reading gives back a lost sign', () => {
  assert.deepEqual(settleAmount(amountOf('AAAA 12.34 USD'), amountOf('-12.34 USD')), {
    sign: '-', amount: 12.34, checkAmount: false,
  });
});

test('amounts that differ are marked and the enlarged one is used', () => {
  assert.deepEqual(settleAmount(amountOf('AAAA -1234.56 USD'), amountOf('-124.56 USD')), {
    sign: '-', amount: 124.56, checkAmount: true,
  });
});

test('readings with opposite signs are marked', () => {
  assert.equal(settleAmount(amountOf('AAAA -12.34 USD'), amountOf('+12.34 USD')).checkAmount, true);
});

test('a large amount without a comma is marked', () => {
  assert.equal(settleAmount(amountOf('AAAA -1234.56 USD'), null).checkAmount, true);
  assert.equal(settleAmount(amountOf('AAAA -1,234.56 USD'), null).checkAmount, false);
});

test('an amount with no sign at all is marked', () => {
  assert.equal(settleAmount(amountOf('AAAA 12.34 USD'), null).checkAmount, true);
});

test('a row whose first reading failed is kept and marked', () => {
  const [row] = readTradeRows([[{
    line: 'AAAA', again: '-12.34 USD', digits: 'x', month: 'x', thai: 'ซื้อ',
  }]], []);
  assert.equal(row.amount, 12.34);
  assert.equal(row.checkAmount, true);
});

test('a purchase with no sign read stays a purchase and is marked', () => {
  const [row] = readTradeRows([[{
    line: 'AAAA 12.34 USD', digits: 'x', month: 'x', thai: 'ซื้อAAAA',
  }]], ['AAAA']);
  assert.equal(row.type, 'buy');
  assert.equal(row.checkAmount, true);
});

const rowFrom = (text, thai, known = []) => readTradeRows([[{
  line: text, digits: '5 0.0. 69 - 10:00:00', month: 'มิ.ย.', thai,
}]], known)[0];

test('a stock named like a fee stays a trade', () => {
  const row = rowFrom('0 CAT -10.00 USD', 'ซื้อCAT');
  assert.equal(row.type, 'buy');
  assert.equal(row.ticker, 'CAT');
  assert.equal(row.checkTicker, true);
});

test('a fee named by its title stays a fee', () => {
  const row = rowFrom('0 CAT -0.01 USD', 'ค่าธรรมเนียม');
  assert.equal(row.type, 'fee_cat');
  assert.equal(row.checkAmount, false);
});

test('a fee label with an unreadable title is marked', () => {
  assert.equal(rowFrom('0 SEC -0.01 USD', 'xx').checkAmount, true);
});

test('a trade with no ticker read stays a trade and is marked', () => {
  const row = rowFrom('-10.00 USD', 'ซื้อ');
  assert.equal(row.type, 'buy');
  assert.equal(row.checkTicker, true);
});

test('a row with neither a ticker nor a title is marked', () => {
  const row = rowFrom('-10.00 USD', 'xx');
  assert.equal(row.type, 'withdrawal');
  assert.equal(row.checkAmount, true);
});

const tickerRow = (text, ticker, known = []) => readTradeRows([[{
  line: text, ticker, digits: '5 0.0. 69 - 10:00:00', month: 'มิ.ย.', thai: 'ซื้อ',
}]], known)[0];

test('two readings that agree need no known ticker', () => {
  const row = tickerRow('0 AAAA -10.00 USD', 'AAAA');
  assert.equal(row.ticker, 'AAAA');
  assert.equal(row.checkTicker, false);
});

test('a reading with a clipped first letter is not trusted', () => {
  const row = tickerRow('0AAAA -10.00 USD', 'AAA');
  assert.equal(row.ticker, '0AAAA');
  assert.equal(row.checkTicker, true);
});

test('readings that disagree stay marked', () => {
  const row = tickerRow('0 AAAA -10.00 USD', 'BBBB');
  assert.equal(row.ticker, 'AAAA');
  assert.equal(row.checkTicker, true);
});

test('a reading that matches only the end of a longer word stays marked', () => {
  const row = tickerRow('0 AAZZ -10.00 USD', 'ZZ');
  assert.equal(row.ticker, 'AAZZ');
  assert.equal(row.checkTicker, true);
});

test('a sale with no sign read stays a sale and is marked', () => {
  const [row] = readTradeRows([[{
    line: 'AAAA 12.34 USD', digits: 'x', month: 'x', thai: 'ขายAAAA',
  }]], ['AAAA']);
  assert.equal(row.type, 'sell');
  assert.equal(row.checkAmount, true);
});

test('reads row types', () => {
  assert.equal(readType('', 'SEC', '-'), 'fee_sec');
  assert.equal(readType('เงินปินผลAAA', 'AAA', '+'), 'dividend');
  assert.equal(readType('ภาษีAAA', 'AAA', '-'), 'withholding');
  assert.equal(readType('แลกเงิน', '', '+'), 'fx_in');
  assert.equal(readType('แลกเงิน', '', '-'), 'fx_out');
  assert.equal(readType('โอนเงินอัตโนมัติ', 'AB', '+'), 'deposit');
  assert.equal(readType('', 'AAA', '+'), 'sell');
  assert.equal(readType('', 'AAA', '-'), 'buy');
});

const row = (day, time, month = null, year = 2026) => ({
  day, time, month, year,
});

test('a month read once settles the rows around it', () => {
  const dates = settleDates([row(5, '10:00:00', 5), row(4, '09:00:00'), row(3, '08:00:00')]);
  assert.deepEqual(dates.map((item) => item.date), [
    '2026-06-05T10:00:00', '2026-06-04T09:00:00', '2026-06-03T08:00:00',
  ]);
  assert.equal(dates.some((item) => item.doubtful), false);
});

test('a day that rises is the month before, across a new year too', () => {
  const dates = settleDates([row(2, '10:00:00', 0), row(30, '09:00:00')]);
  assert.equal(dates[1].date, '2025-12-30T09:00:00');
});

test('the most common month wins and the odd one is marked', () => {
  const dates = settleDates([row(5, '10:00:00', 5), row(4, '09:00:00', 5), row(3, '08:00:00', 7)]);
  assert.equal(dates[2].date, '2026-06-03T08:00:00');
  assert.equal(dates[2].doubtful, true);
  assert.equal(dates[0].doubtful, false);
});

test('a row out of time order is marked', () => {
  const dates = settleDates([row(5, '10:00:00', 5), row(5, '11:00:00', 5)]);
  assert.equal(dates[1].doubtful, true);
});

test('a guessed day is marked, and no month at all leaves the date blank', () => {
  const guessed = settleDates([row(5, '10:00:00', 5), row(null, '09:00:00')]);
  assert.equal(guessed[1].date, '2026-06-05T09:00:00');
  assert.equal(guessed[1].doubtful, true);
  assert.deepEqual(settleDates([row(5, '10:00:00')]), [{ date: null, doubtful: true }]);
});

const line = (text, digits, month, thai = '') => ({
  line: text, digits, month, thai,
});

test('turns screenshots into rows and drops overlaps', () => {
  const first = [
    line('AAAA -10.00 USD', '5 0.0. 69 - 10:00:00', 'มิ.ย.', 'ซื้อ'),
    line('TAF -0.05 USD', '5 0.0. 69 - 09:00:00', 'มิ.ย.', 'ค่าธรรมเนียม'),
  ];
  const rows = readTradeRows([first, first], ['AAAA']);
  assert.deepEqual(rows, [
    {
      type: 'buy',
      ticker: 'AAAA',
      amount: 10,
      date: '2026-06-05T10:00:00',
      checkAmount: false,
      checkDate: false,
      checkTicker: false,
    },
    {
      type: 'fee_taf',
      ticker: '',
      amount: 0.05,
      date: '2026-06-05T09:00:00',
      checkAmount: false,
      checkDate: false,
      checkTicker: false,
    },
  ]);
});

test('rows with unread dates are all kept', () => {
  const rows = readTradeRows([[
    line('AAAA -10.00 USD', 'x', 'x'),
    line('AAAA -10.00 USD', 'x', 'x'),
  ]], ['AAAA']);
  assert.equal(rows.length, 2);
});

test('an unknown ticker is marked for checking', () => {
  const [row1] = readTradeRows([[line('NEWW +10.00 USD', '5 0 69 - 10:00:00', 'มิ.ย.')]], []);
  assert.equal(row1.checkTicker, true);
});

// A text box as PaddleOCR gives it: four corners, the text and how sure it is.
const box = (text, x0, y0, x1, y1, score = 0.99) => ({
  text, score, poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
});

test('groups text boxes into rows by where they sit', () => {
  const lines = linesFromItems([
    box('ประวัติรายการ', 400, 40, 760, 90),
    box('ซื้อ AAAA', 180, 200, 420, 240),
    box('-1,234.56 USD', 780, 200, 1130, 240),
    box('18 ธ.ค. 69 - 21:35:12 น.', 760, 255, 1130, 285),
    box('ค่าธรรมเนียม SEC', 180, 380, 560, 420),
    box('-0.03 USD', 900, 380, 1130, 420),
    box('18 ธ.ค. 69 - 21:35:12 น.', 760, 435, 1130, 465),
  ]);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], {
    line: 'AAAA -1,234.56 USD',
    again: '-1,234.56 USD',
    ticker: 'AAAA',
    digits: '18 ธ.ค. 69 - 21:35:12 น.',
    month: '18 ธ.ค. 69 - 21:35:12 น.',
    thai: 'ซื้อAAAA',
    doubtAmount: false,
    doubtDate: false,
    doubtTicker: false,
  });
  assert.equal(lines[1].thai, 'ค่าธรรมเนียมSEC');

  const rows = readTradeRows([lines], []);
  assert.deepEqual(rows.map((row) => [row.type, row.ticker, row.amount, row.date]), [
    ['buy', 'AAAA', 1234.56, '2026-12-18T21:35:12'],
    ['fee_sec', '', 0.03, '2026-12-18T21:35:12'],
  ]);
  assert.equal(rows.some((row) => row.checkAmount || row.checkDate || row.checkTicker), false);
});

test('joins a title that wraps and finds the date pushed down by it', () => {
  const [line] = linesFromItems([
    box('ภาษีหัก ณ ที่จ่าย', 180, 200, 560, 240),
    box('AAAA', 180, 250, 300, 290),
    box('-0.55 USD', 900, 200, 1130, 240),
    box('12 ธ.ค. 69 - 08:00:00 น.', 760, 300, 1130, 330),
  ]);
  assert.equal(line.thai, 'ภาษีหักณที่จ่ายAAAA');
  assert.equal(line.digits, '12 ธ.ค. 69 - 08:00:00 น.');
});

test('takes a title read in the same box as its amount', () => {
  const [line] = linesFromItems([box('ขาย AAAA +12.34 USD', 180, 200, 1130, 240)]);
  assert.equal(line.thai, 'ขายAAAA');
  assert.equal(line.line, 'AAAA +12.34 USD');
});

test('marks what the reader was unsure of', () => {
  const [line] = linesFromItems([
    box('ซื้อ AAAA', 180, 200, 420, 240, 0.9),
    box('-96.71 UรD', 900, 200, 1130, 240),
    box('7 พ.ย. 69 - 22:18:30 น.', 760, 255, 1130, 285, 0.6),
  ]);
  assert.equal(line.again, '-96.71 USD');
  assert.equal(line.doubtAmount, true);
  assert.equal(line.doubtDate, true);
  // Sure enough to keep, not sure enough to pass a ticker not already owned.
  assert.equal(line.ticker, '');
  assert.equal(line.doubtTicker, false);

  const [row] = readTradeRows([[line]], []);
  assert.equal(row.checkAmount, true);
  assert.equal(row.checkDate, true);
  assert.equal(row.checkTicker, true);
  assert.equal(readTradeRows([[line]], ['AAAA'])[0].checkTicker, false);
});

test('keeps a row cut off at the bottom, with its date to check', () => {
  const rows = readTradeRows([linesFromItems([
    box('ซื้อ AAAA', 180, 200, 420, 240),
    box('-1.00 USD', 900, 200, 1130, 240),
    box('9 ธ.ค. 69 - 23:12:05 น.', 760, 255, 1130, 285),
    box('ซื้อ BBBB', 180, 2480, 420, 2520),
    box('-2.00 USD', 900, 2480, 1130, 2520),
  ])], ['AAAA', 'BBBB']);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].ticker, 'BBBB');
  assert.equal(rows[1].checkDate, true);
});

test('tax on a dividend is tax, not a dividend', () => {
  assert.equal(readType('ภาษีหักณที่จ่ายเงินปันผลAAAA', 'AAAA', '-'), 'withholding');
  assert.equal(readType('เงินปันผลAAAA', 'AAAA', '+'), 'dividend');
});

test('two months read apart move back even when the day does not rise', () => {
  const dates = settleDates([
    { day: 9, time: '10:00:00', year: 2026, month: 8 },
    { day: 4, time: '09:00:00', year: 2026, month: 8 },
    { day: 4, time: '11:00:00', year: 2026, month: 7 },
    { day: 30, time: '12:00:00', year: 2026, month: 6 },
  ]);
  assert.deepEqual(dates.map((date) => date.date), [
    '2026-09-09T10:00:00', '2026-09-04T09:00:00', '2026-08-04T11:00:00', '2026-07-30T12:00:00',
  ]);
  assert.equal(dates.some((date) => date.doubtful), false);
});

test('leaves the word under a title, month headings and icons out of the title', () => {
  const lines = linesFromItems([
    box('เงินปันผล AAAA', 260, 760, 600, 805),
    box('+1.23 USD', 900, 760, 1135, 805),
    box('S', 132, 790, 173, 835, 0.43),
    box('$', 138, 800, 168, 838),
    box('รับเงิน', 260, 835, 370, 876),
    box('12 ก.ย. 69 - 10:11:12 น.', 720, 836, 1136, 873),
    box('สิงหาคม 2569', 68, 1000, 352, 1046),
    box('ซื้อ AAAA', 258, 1130, 480, 1195),
    box('-12.34 USD', 900, 1140, 1135, 1188),
    box('ตัดเงิน', 260, 1216, 371, 1261),
    box('3 ส.ค. 69 - 09:08:07 น.', 770, 1219, 1137, 1259),
  ]);
  assert.deepEqual(lines.map((line) => line.thai), ['เงินปันผลAAAA', 'ซื้อAAAA']);
});

test('reads an English date with its 12-hour clock', () => {
  const timeOf = (text) => readDateLine(text, text).time;
  assert.deepEqual(readDateLine('5 Jun 2026 - 01:02:03 PM'), {
    day: 5, time: '13:02:03', year: 2026, unsure: false,
  });
  assert.equal(timeOf('5 Jun 2026 - 12:02:03 AM'), '00:02:03');
  assert.equal(timeOf('5 Jun 2026 - 12:02:03 PM'), '12:02:03');
  assert.equal(timeOf('5Jun2026-01:02:03AM'), '01:02:03');
  assert.equal(readDateLine('5 Jun 2026 - 01:02:03').unsure, true);
  assert.equal(readDateLine('5 Jun 2026').time, null);
  assert.equal(readMonth('5 Jun 2026 - 01:02:03 PM'), 5);

  // Oct and Jul as the reader gets them.
  assert.equal(timeOf('5 0ct 2026 - 01:02:03 PM'), '13:02:03');
  assert.equal(readDateLine('250ct 2026 - 01:02:03 PM').day, 25);
  assert.equal(readMonth('250ct 2026 - 01:02:03 PM'), 9);
  assert.equal(timeOf('5 Jนl 2026 - 01:02:03 PM'), '13:02:03');
  assert.equal(readMonth('5 Jนl 2026 - 01:02:03 PM'), 6);

  // A 12-hour time must never pass as a sure 24-hour one.
  for (const text of ['5 Xyz 2026 - 01:02:03 PM', '5 Jun 202 - 01:02:03 PM', '01:02:03 PM']) {
    assert.equal(readDateLine(text, text).unsure, true, text);
  }
});

test('reads rows from the English screen', () => {
  const row = (y, title, amount, date, under = 'Deduct') => [
    box(title, 256, y, 480, y + 55),
    box(`${amount} USD`, 900, y, 1138, y + 52),
    box(under, 258, y + 76, 401, y + 122),
    box(date, 707, y + 76, 1140, y + 118),
  ];
  const lines = linesFromItems([
    box('This month', 67, 819, 314, 868),
    ...row(960, 'Buy AAAA', '-12.34', '9 Jun 2026 - 10:11:12 PM'),
    ...row(1200, 'Sell CAT', '+1,234.56', '8 Jun 2026 - 12:11:12 AM', 'Receive'),
    ...row(1400, 'SEC Fee', '-0.01', '7 Jun 2026 - 07:08:09 AM'),
    ...row(1600, 'Dividend BBBB', '+1.23', '6 Jun 2026 - 07:08:09 AM', 'Receive'),
    box('Dividend Withholding', 257, 1800, 728, 1868),
    box('-0.12 USD', 920, 1805, 1140, 1860),
    box('Tax BBBB', 261, 1872, 491, 1925),
    box('Deduct', 259, 1945, 401, 1991),
    box('6 Jun 2026 - 07:08:01 AM', 706, 1943, 1140, 1992),
    box('May 2026', 67, 2040, 314, 2090),
    ...row(2150, 'Exchange', '-10.00', '6 May 2026 - 01:02:03 PM', 'Transfer-out'),
    ...row(2350, 'Exchange', '+20.00', '5 May 2026 - 01:02:03 PM', 'Transfer-in'),
  ]);
  const rows = readTradeRows([lines], []);
  assert.deepEqual(rows.map((r) => [r.type, r.ticker, r.amount, r.date]), [
    ['buy', 'AAAA', 12.34, '2026-06-09T22:11:12'],
    ['sell', 'CAT', 1234.56, '2026-06-08T00:11:12'],
    ['fee_sec', '', 0.01, '2026-06-07T07:08:09'],
    ['dividend', 'BBBB', 1.23, '2026-06-06T07:08:09'],
    ['withholding', 'BBBB', 0.12, '2026-06-06T07:08:01'],
    ['fx_out', '', 10, '2026-05-06T13:02:03'],
    ['fx_in', '', 20, '2026-05-05T13:02:03'],
  ]);
  assert.equal(rows.some((r) => r.checkAmount || r.checkDate || r.checkTicker), false);
});

test('marks an English title it does not know', () => {
  const [line] = linesFromItems([
    box('Something AAAA', 256, 960, 560, 1015),
    box('+1.23 USD', 900, 960, 1138, 1012),
    box('5 Jun 2026 - 01:02:03 PM', 707, 1036, 1140, 1078),
  ]);
  assert.equal(line.doubtAmount, true);
});

test('reads an English rebate and automatic transfers', () => {
  const lines = linesFromItems([
    box('Us Stocks Commission', 257, 960, 750, 1015),
    box('+0.12 USD', 920, 960, 1140, 1012),
    box('Rebate', 257, 1025, 420, 1080),
    box('Receive', 257, 1100, 401, 1146),
    box('9 Jun 2026 - 09:08:07 AM', 706, 1098, 1140, 1144),
    box('Auto-Transfer', 257, 1300, 560, 1355),
    box('+12.34 USD', 900, 1300, 1140, 1352),
    box('Auto Transfer In', 257, 1376, 540, 1422),
    box('8 Jun 2026 - 09:08:07 PM', 706, 1376, 1140, 1420),
    box('Auto-Transfer', 257, 1500, 560, 1555),
    box('-23.45 USD', 900, 1500, 1140, 1552),
    box('Auto Transfer Out', 257, 1576, 560, 1622),
    box('7 Jun 2026 - 09:08:07 PM', 706, 1576, 1140, 1620),
  ]);
  const rows = readTradeRows([lines], []);
  assert.deepEqual(rows.map((r) => [r.type, r.ticker, r.amount]), [
    ['commission_refund', '', 0.12], ['deposit', '', 12.34], ['withdrawal', '', 23.45],
  ]);
  assert.equal(rows.some((r) => r.checkAmount || r.checkDate || r.checkTicker), false);
});

test('mends a small letter inside a ticker but marks it', () => {
  const [line] = linesFromItems([
    box('Buy AAoAA', 256, 960, 560, 1015),
    box('-1.23 USD', 900, 960, 1138, 1012),
    box('5 Jun 2026 - 01:02:03 PM', 707, 1036, 1140, 1078),
  ]);
  const [row] = readTradeRows([[line]], []);
  assert.deepEqual([row.type, row.ticker], ['buy', 'AAOAA']);
  assert.deepEqual([row.checkTicker, row.checkAmount], [true, false]);
});
