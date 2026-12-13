// Picks the figures an analysis needs out of SEC EDGAR's "company facts", which
// holds every number a company has tagged in its 10-K and 10-Q filings. Only
// figures the company itself reported are taken: nothing is filled in, summed
// from quarters or guessed, so a figure that isn't there stays null and the page
// says "not found". Plain JavaScript with no imports, so the Edge Function and
// the tests both load it.

const DAY_MS = 86400000;
// A fiscal year runs 52 or 53 weeks, or a calendar year.
const YEAR_DAYS = [350, 380];
const ANNUAL_FORMS = new Set(['10-K', '10-K/A']);
const BALANCE_FORMS = new Set(['10-K', '10-K/A', '10-Q', '10-Q/A']);
export const YEARS_KEPT = 12;
// A quarter runs 13 weeks, give or take, and 12 of them cover three years.
const QUARTER_DAYS = [80, 100];
const QUARTER_FORMS = new Set(['10-Q', '10-Q/A', '10-K', '10-K/A']);
export const QUARTERS_KEPT = 12;
const QUARTER_TAGS = { eps: 'eps', revenue: 'revenue' };

// In order of preference. The first tag with a figure for a year gives that year's.
export const TAGS = {
  dps: [
    ['CommonStockDividendsPerShareDeclared', 'USD/shares'],
    ['CommonStockDividendsPerShareCashPaid', 'USD/shares'],
  ],
  eps: [
    ['EarningsPerShareDiluted', 'USD/shares'],
    ['EarningsPerShareBasic', 'USD/shares'],
  ],
  netIncome: [['NetIncomeLoss', 'USD']],
  dividendsPaid: [
    ['PaymentsOfDividendsCommonStock', 'USD'],
    ['PaymentsOfDividends', 'USD'],
  ],
  operatingCash: [['NetCashProvidedByUsedInOperatingActivities', 'USD']],
  capex: [['PaymentsToAcquirePropertyPlantAndEquipment', 'USD']],
  revenue: [
    ['Revenues', 'USD'],
    ['RevenueFromContractWithCustomerExcludingAssessedTax', 'USD'],
    ['RevenueFromContractWithCustomerIncludingAssessedTax', 'USD'],
    ['SalesRevenueNet', 'USD'],
  ],
  dilutedShares: [['WeightedAverageNumberOfDilutedSharesOutstanding', 'shares']],
};

const DEBT_TOTAL = ['LongTermDebt', 'USD'];
const DEBT_NONCURRENT = ['LongTermDebtNoncurrent', 'USD'];
const DEBT_CURRENT = ['LongTermDebtCurrent', 'USD'];
const CASH = [
  ['CashAndCashEquivalentsAtCarryingValue', 'USD'],
  ['CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'USD'],
];
const INVENTORY = ['InventoryNet', 'USD'];
const EQUITY = [
  ['StockholdersEquity', 'USD'],
  ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'USD'],
];

const entriesOf = (facts, [tag, unit]) => facts?.facts?.['us-gaap']?.[tag]?.units?.[unit] ?? [];
const days = (start, end) => (Date.parse(end) - Date.parse(start)) / DAY_MS;
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

const source = (entry, tag) => ({
  tag, form: entry.form, end: entry.end, filed: entry.filed, accn: entry.accn,
});

// A later filing restates earlier years, for example after a stock split, so the
// latest filed figure for a period is the one kept.
function latestByEnd(entries) {
  const byEnd = new Map();
  for (const entry of entries) {
    const kept = byEnd.get(entry.end);
    if (!kept || entry.filed > kept.filed) byEnd.set(entry.end, entry);
  }
  return byEnd;
}

// Full-year figures from annual reports, by the date the fiscal year ended.
export function annualSeries(facts, choices) {
  const found = new Map();
  for (const choice of choices) {
    const yearly = entriesOf(facts, choice).filter((entry) => ANNUAL_FORMS.has(entry.form)
      && entry.start && isNumber(entry.val)
      && days(entry.start, entry.end) >= YEAR_DAYS[0] && days(entry.start, entry.end) <= YEAR_DAYS[1]);
    for (const [end, entry] of latestByEnd(yearly)) {
      if (!found.has(end)) found.set(end, { value: entry.val, source: source(entry, choice[0]) });
    }
  }
  return found;
}

// Three-month figures as reported, from 10-Qs and from 10-Ks that tag the last
// quarter on its own. A fourth quarter never worked out from the year minus three.
export function quarterlySeries(facts, choices) {
  const found = new Map();
  for (const choice of choices) {
    const quarterly = entriesOf(facts, choice).filter((entry) => QUARTER_FORMS.has(entry.form)
      && entry.start && isNumber(entry.val)
      && days(entry.start, entry.end) >= QUARTER_DAYS[0] && days(entry.start, entry.end) <= QUARTER_DAYS[1]);
    for (const [end, entry] of latestByEnd(quarterly)) {
      if (!found.has(end)) found.set(end, { value: entry.val, source: source(entry, choice[0]) });
    }
  }
  return found;
}

// The latest balance sheet figure, from a 10-K or a 10-Q.
function latestInstant(facts, choice) {
  const instants = entriesOf(facts, choice).filter((entry) => BALANCE_FORMS.has(entry.form)
    && !entry.start && isNumber(entry.val));
  if (instants.length === 0) return null;
  const byEnd = latestByEnd(instants);
  const end = [...byEnd.keys()].sort().at(-1);
  const entry = byEnd.get(end);
  return { value: entry.val, end, source: source(entry, choice[0]) };
}

function instantOn(facts, choice, end) {
  const entry = latestByEnd(entriesOf(facts, choice)
    .filter((item) => !item.start && isNumber(item.val))).get(end);
  return entry ? { value: entry.val, source: source(entry, choice[0]) } : null;
}

// Debt is the total long-term debt when the company tags it. Otherwise it's the
// long-term part plus the part due within a year, both from the same balance sheet.
// With only the long-term part, that part is used and marked as such.
function debtAndEquity(facts) {
  let equity = null;
  for (const choice of EQUITY) {
    equity = latestInstant(facts, choice);
    if (equity) break;
  }
  if (!equity) return { equity: null, debt: null };

  const total = instantOn(facts, DEBT_TOTAL, equity.end);
  if (total) return { equity, debt: { ...total, kind: 'total' } };
  const noncurrent = instantOn(facts, DEBT_NONCURRENT, equity.end);
  if (!noncurrent) return { equity, debt: null };
  const current = instantOn(facts, DEBT_CURRENT, equity.end);
  return current
    ? {
      equity,
      debt: { value: noncurrent.value + current.value, source: noncurrent.source, kind: 'total' },
    }
    : { equity, debt: { ...noncurrent, kind: 'noncurrent' } };
}

export function extractFundamentals(facts) {
  const series = Object.fromEntries(
    Object.entries(TAGS).map(([name, choices]) => [name, annualSeries(facts, choices)]),
  );
  const ends = [...new Set(Object.values(series).flatMap((byEnd) => [...byEnd.keys()]))]
    .sort().slice(-YEARS_KEPT);

  const years = ends.map((end) => {
    const year = { end };
    const sources = [];
    for (const name of Object.keys(TAGS)) {
      const found = series[name].get(end);
      year[name] = found ? found.value : null;
      if (found) sources.push(found.source);
    }
    // The owners' equity on the day the fiscal year ended, for return on equity.
    year.equity = null;
    for (const choice of EQUITY) {
      const found = instantOn(facts, choice, end);
      if (found) {
        year.equity = found.value;
        sources.push(found.source);
        break;
      }
    }
    const inventory = instantOn(facts, INVENTORY, end);
    year.inventory = inventory ? inventory.value : null;
    if (inventory) sources.push(inventory.source);
    year.sources = sources;
    return year;
  });

  const quarterly = Object.fromEntries(Object.entries(QUARTER_TAGS)
    .map(([name, tagsOf]) => [name, quarterlySeries(facts, TAGS[tagsOf])]));
  const quarterEnds = [...new Set(Object.values(quarterly).flatMap((byEnd) => [...byEnd.keys()]))]
    .sort().slice(-QUARTERS_KEPT);
  const quarters = quarterEnds.map((end) => {
    const quarter = { end, sources: [] };
    for (const name of Object.keys(QUARTER_TAGS)) {
      const found = quarterly[name].get(end);
      quarter[name] = found ? found.value : null;
      if (found) quarter.sources.push(found.source);
    }
    return quarter;
  });

  const { debt, equity } = debtAndEquity(facts);
  // Cash from the same balance sheet as the debt and equity, or none.
  let cash = null;
  for (const choice of CASH) {
    cash = equity ? instantOn(facts, choice, equity.end) : null;
    if (cash) break;
  }
  return {
    name: facts?.entityName ?? null,
    years,
    quarters,
    balance: {
      end: equity?.end ?? null,
      equity: equity?.value ?? null,
      debt: debt?.value ?? null,
      debtKind: debt?.kind ?? null,
      cash: cash?.value ?? null,
      sources: [equity?.source, debt?.source, cash?.source].filter(Boolean),
    },
  };
}

// SEC lists every ticker with its company number (CIK). Share classes are written
// with a dash there, as in BRK-B.
export function cikFor(tickerList, ticker) {
  const wanted = ticker.toUpperCase().replaceAll('.', '-');
  const row = Object.values(tickerList ?? {}).find((item) => String(item.ticker).toUpperCase() === wanted);
  return row ? String(row.cik_str).padStart(10, '0') : null;
}
