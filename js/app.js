import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config.js';
import {
  BANGKOK_OFFSET_MS, holdingsTakenAt, monthOf, needsShareCount, summarize, toCents,
} from './calc.js';
import { CHECK_FIELDS, firstChecks, settleChecks } from './checks.js';
import {
  CURRENCIES, bahtText, rateNeedsCheck, rateText, saveCurrency, saveRate, savedCurrency, savedRate,
  usdText,
} from './currency.js';
import {
  costsAgree, isPositiveType, needsTicker, normalizeRow, parseBackup, readHoldings,
  toBackup, toCsv, usesShares,
} from './csv.js';
import { demoData } from './demo.js';
import { DUPLICATE_ROW, fillsShares, findDuplicates } from './duplicates.js';
import {
  LANGUAGES, applyLanguage, currentLanguage, plural, setLanguage, t,
} from './i18n.js';
import { icon, svg } from './icons.js';
import { analyzeBuffett, BUFFETT } from './buffett.js';
import { analyzeCanslim, CANSLIM } from './canslim.js';
import { analyzeLynch, LYNCH } from './lynch.js';
import { analyzeMiller, MILLER } from './miller.js';
import { analyzeMinervini } from './minervini.js';
import { analyzeWeinstein } from './weinstein.js';
import {
  closesFrom, dayChange, dayPercent, forgetCloses, saveCloses, savedCloses,
} from './day-change.js';
import { readHoldingRows, holdingsFromItems } from './holding-screen.js';
import { readImages } from './ocr.js';
import { rsLine, sma } from './indicators.js';
import { createDemoAccount, createSupabaseAccount } from './store.js';
import { newTickers, tickerLines } from './ticker-check.js';
import { matchesPeriod, periodOptions, settlePeriod } from './trade-filter.js';
import { linesFromItems, readTradeRows } from './trade-screen.js';

const TRADE_TYPES = [
  'buy', 'sell', 'dividend', 'withholding', 'fee_sec', 'fee_taf', 'fee_cat',
  'commission_refund', 'deposit', 'withdrawal', 'fx_in', 'fx_out',
];

const TYPE_GLYPHS = {
  fee_sec: '%',
  fee_taf: '%',
  fee_cat: '%',
  commission_refund: '↩',
  deposit: '+',
  withdrawal: '−',
  fx_in: '⇄',
  fx_out: '⇄',
};

// Add opens from the + button instead of the tab bar, which keeps to five tabs.
// js/theme.js runs before the page is drawn, so the colours never flash.
const theme = globalThis.dramedyTheme;

const VIEWS = [
  { id: 'overview', render: renderOverview },
  { id: 'stocks', render: renderStocks },
  { id: 'trades', render: renderTrades },
  { id: 'analyze', render: renderAnalyze },
  { id: 'more', render: renderMore },
  { id: 'add', render: renderAdd, hidden: true },
];

// Each way of judging a stock. More can be added here, each with its own scoring
// module, and the analysis page lets the viewer pick between them. A method reads
// either the company's filings or its weekly or daily prices.
const fromFilings = (data) => ({ price: data.price?.value ?? null, years: data.years, balance: data.balance });
const fromPrices = (data) => ({ bars: data.bars, index: data.index });
const ANALYSES = [
  {
    id: 'miller',
    source: 'filings',
    input: fromFilings,
    run: analyzeMiller,
    reason: millerReason,
    chart: millerChart,
    warning: (result) => !result.paysDividend && t('analysis.noDividend'),
  },
  {
    id: 'buffett', source: 'filings', input: fromFilings, run: analyzeBuffett, reason: buffettReason, chart: buffettChart,
  },
  {
    id: 'lynch',
    source: 'filings',
    input: fromFilings,
    run: analyzeLynch,
    reason: lynchReason,
    chart: lynchChart,
    summary: (result) => t(`analysis.category.${result.category ?? 'none'}`),
  },
  {
    id: 'weinstein',
    source: 'weekly',
    input: fromPrices,
    run: analyzeWeinstein,
    reason: weinsteinReason,
    chart: weinsteinChart,
    summary: weinsteinSummary,
  },
  {
    id: 'minervini',
    source: 'daily',
    input: fromPrices,
    run: analyzeMinervini,
    chart: minerviniChart,
    checklist: true,
    extra: (result) => section(t('analysis.buy.title'), buyPlan(result), t('analysis.buy.note')),
  },
  {
    id: 'canslim',
    sources: ['filings', 'daily'],
    input: (data) => ({ filings: data.filings, prices: data.daily }),
    run: analyzeCanslim,
    reason: canslimReason,
    chart: canslimChart,
  },
];
const sourcesOf = (method) => method.sources ?? [method.source];
// Filings change a few times a year, so they're kept for a day; prices for an hour.
const ANALYSIS_SOURCES = {
  filings: { kept: 24 * 3600 * 1000, fetch: (ticker) => state.store.fetchFundamentals(ticker) },
  weekly: { kept: 3600 * 1000, fetch: (ticker) => state.store.fetchHistory(ticker, 'weekly') },
  daily: { kept: 3600 * 1000, fetch: (ticker) => state.store.fetchHistory(ticker, 'daily') },
};
const ANALYSIS_TICKER = /^[A-Z0-9.-]{1,10}$/;
// The version changes whenever the server sends new figures, so older copies are refetched.
const FUNDAMENTALS_KEY = 'dramedy-analysis-5:';
const SOURCES_SHOWN = 6;
const CHART_YEARS = 10;

// How the list of held stocks can be ordered. A stock with no price goes last.
const HELD_SORTS = {
  value: (a, b) => (b.marketValue ?? -Infinity) - (a.marketValue ?? -Infinity),
  gain: (a, b) => (b.unrealized ?? -Infinity) - (a.unrealized ?? -Infinity),
  percent: (a, b) => (gainPercent(b) ?? -Infinity) - (gainPercent(a) ?? -Infinity),
  ticker: () => 0,
};
const STOCK_FILTERS = ['all', 'review', 'holding', 'sold'];
const HELP_TERMS = [
  'perShare', 'total', 'price', 'value', 'trades', 'unrealized', 'realized', 'baht', 'status',
];
const ADD_MODES = ['trade', 'holdings'];
// Pages with figures, which say what rate their baht comes from.
const RATE_NOTE_VIEWS = ['overview', 'stocks', 'trades'];
// A late rate only redraws pages with nothing to type in, so it can't take the focus.
const REDRAWN_FOR_RATE = ['overview', 'stocks'];

// Long enough for a browser to finish fetching a saved file.
const DOWNLOAD_WINDOW_MS = 60000;
const TYPING_PAUSE_MS = 200;

const root = document.getElementById('app');
const isDemo = new URLSearchParams(location.search).has('demo');

const state = {
  client: null,
  store: null,
  email: '',
  view: 'overview',
  stockFilter: 'all',
  stockHelpOpen: false,
  closes: isDemo ? {} : savedCloses(),
  heldSort: 'value',
  openStocks: new Set(),
  addMode: 'trade',
  holdingDraft: [],
  holdingNote: '',
  holdingAsOf: '',
  tradeDraft: [],
  tradeNote: '',
  manualTrade: null,
  // How far reading the picked images has come, while it's going on.
  reading: null,
  tradeSearch: '',
  tradeType: '',
  tradeYear: '',
  tradeMonth: '',
  tradeDay: '',
  openTrade: null,
  transactions: [],
  statuses: {},
  holdings: {},
  summary: null,
  notice: null,
  animate: true,
  account: null,
  portfolios: [],
  portfolioId: null,
  currency: savedCurrency(),
  rate: savedRate(),
  unknownTickers: new Set(),
  analysisMethod: 'miller',
  analysisTicker: '',
  analysis: null,
  analyzing: false,
};

// Builds elements with textContent only, so imported text can never become markup.
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) element.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined) {
      element.setAttribute(key, value);
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child);
  }
  return element;
}

const showingBaht = () => state.currency === 'THB';
// USD, for what must match Dime or a form. `shown` is for reading, in either currency.
const money = usdText;
const shown = (cents) => (showingBaht() ? bahtText(cents, state.rate.rate) : usdText(cents));
const shareText = (shares) => shares.toLocaleString('en-US', { maximumSignificantDigits: 15 });

// Shows every digit a figure has, with at least the two of a dollar amount.
function exactMoney(value) {
  const places = Math.max(2, String(value).split('.')[1]?.length ?? 0);
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  })}`;
}

const signedExact = (value) => {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${exactMoney(Math.abs(value))}`;
};
const signedMoney = (cents) => `${cents > 0 ? '+' : ''}${money(cents)}`;
const signedShown = (cents) => `${cents > 0 ? '+' : ''}${shown(cents)}`;
const toneOf = (cents) => (cents > 0 ? 'gain' : cents < 0 ? 'loss' : '');

// Rebuilt when the language changes, because they are slow to create per row.
function makeFormats() {
  const { locale } = currentLanguage();
  return {
    date: new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Bangkok',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
    month: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'short', year: 'numeric' }),
    longMonth: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }),
    yearOnly: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', year: 'numeric' }),
    monthOnly: new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'long' }),
    day: new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Bangkok',
      day: 'numeric',
      month: 'short',
    }),
  };
}

let formats = makeFormats();

// A price worked out from a result is a division that may never end.
const priceText = (price) => `$${price.toLocaleString('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
})}`;
const monthDate = (key) => new Date(`${key}-01T00:00:00Z`);
const monthLabel = (key) => formats.month.format(monthDate(key));
const typeLabel = (type) => t(`type.${type}`);

function bangkokNowForInput() {
  return new Date(Date.now() + BANGKOK_OFFSET_MS).toISOString().slice(0, 19);
}

const listErrors = (errors) => errors.slice(0, 3).join(t('error.join'));

function setNotice(kind, text) {
  state.notice = { kind, text };
}

function describeError(error) {
  const message = String(error?.message ?? error);
  if (error?.code === 'over_email_send_rate_limit') {
    return t('error.emailLimit');
  }
  if (/^Functions/.test(error?.name)) return t('sync.error');
  if (error?.code === 'invalid_credentials') {
    return t('error.credentials');
  }
  if (error?.code === DUPLICATE_ROW) return t('error.duplicate');
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return t('error.network');
  }
  return message;
}

// Nothing of one account may carry over to whoever signs in next.
function clearAccount() {
  Object.assign(state, {
    account: null,
    portfolios: [],
    portfolioId: null,
    store: null,
    email: '',
    view: 'overview',
    holdingDraft: [],
    holdingNote: '',
    holdingAsOf: '',
    tradeDraft: [],
    tradeNote: '',
    manualTrade: null,
    tradeSearch: '',
    tradeType: '',
    tradeYear: '',
    tradeMonth: '',
    tradeDay: '',
    openTrade: null,
    transactions: [],
    statuses: {},
    holdings: {},
    summary: null,
    notice: null,
    unknownTickers: new Set(),
  });
}

// A failed check leaves the saved rate, and the note shows how old that is.
async function checkRate() {
  if (!rateNeedsCheck(state.rate, Date.now())) return false;
  try {
    return rememberRate(await state.store.fetchRate());
  } catch {
    return false;
  }
}

// The demo's rate is made up, so it must never reach what real sign-ins read.
function rememberRate(rate) {
  if (!rate) return false;
  state.rate = { ...rate, checkedAt: new Date().toISOString() };
  if (!isDemo) saveRate(state.rate);
  return true;
}

async function freshenRate() {
  const { store } = state;
  const changed = await checkRate();
  if (changed && store === state.store && REDRAWN_FOR_RATE.includes(state.view)) render();
}

// Only a first switch has to wait, because after that a saved rate can show at once.
async function pickCurrency(currency) {
  if (currency === 'THB' && !state.rate) await checkRate();
  if (currency === 'THB' && !state.rate) {
    setNotice('bad', t('currency.noRate'));
    render();
    return;
  }

  state.currency = currency;
  saveCurrency(currency);
  render();
  if (showingBaht()) freshenRate();
}

const PORTFOLIO_NAME_LENGTH = 40;
const currentPortfolio = () => state.portfolios.find((item) => item.id === state.portfolioId);

// What is being looked at in one portfolio means nothing in another. Drafts stay,
// and the Add page says which portfolio they would be saved to.
function usePortfolio(id) {
  Object.assign(state, {
    portfolioId: id,
    store: state.account.storeFor(id),
    stockFilter: 'all',
    openStocks: new Set(),
    tradeSearch: '',
    tradeType: '',
    tradeYear: '',
    tradeMonth: '',
    tradeDay: '',
    openTrade: null,
    unknownTickers: new Set(),
  });
}

// Every account has a main portfolio, which opens first.
async function openAccount(account) {
  state.account = account;
  let list = await account.portfolios();
  if (!list.some((item) => item.is_main)) {
    await account.addPortfolio(t('portfolio.mainName'), true);
    list = await account.portfolios();
  }
  state.portfolios = list;
  usePortfolio(list.find((item) => item.is_main).id);
  await refresh();
}

function switchPortfolio(id) {
  usePortfolio(id);
  state.animate = true;
  run(async () => {}, t('portfolio.switched', { name: currentPortfolio().name }));
}

function askPortfolioName(current = '') {
  const typed = prompt(t('portfolio.namePrompt'), current);
  const name = typed?.trim() ?? '';
  if (!name) return null;
  if (name.length > PORTFOLIO_NAME_LENGTH) {
    setNotice('bad', t('portfolio.tooLong'));
    render();
    return null;
  }
  return name;
}

function addPortfolio() {
  const name = askPortfolioName();
  if (!name) return;
  run(async () => {
    const created = await state.account.addPortfolio(name);
    state.portfolios = await state.account.portfolios();
    usePortfolio(created.id);
  }, t('portfolio.added', { name }));
}

function renamePortfolio(portfolio) {
  const name = askPortfolioName(portfolio.name);
  if (!name || name === portfolio.name) return;
  run(async () => {
    await state.account.renamePortfolio(portfolio.id, name);
    state.portfolios = await state.account.portfolios();
  }, t('portfolio.renamed', { name }));
}

// Shown on every page, so it's always clear whose figures these are.
function portfolioSwitch() {
  return h('select', {
    class: 'pill-select portfolio-select',
    'aria-label': t('portfolio.label'),
    onChange: (event) => switchPortfolio(event.target.value),
  }, state.portfolios.map((item) => h('option', {
    value: item.id,
    selected: item.id === state.portfolioId,
  }, item.name)));
}

const saveTarget = () => h('p', { class: 'portfolio-target' },
  t('portfolio.saveTo', { name: currentPortfolio()?.name ?? '' }));

async function refresh() {
  const { transactions, statuses, holdings } = await state.store.load();
  state.transactions = transactions;
  state.statuses = statuses;
  state.holdings = holdings;
  state.summary = summarize(transactions, statuses, holdings);
}

async function run(action, success) {
  // Held still with a moving line on top, so nothing is sent twice while it saves.
  document.body.classList.add('busy');
  root.inert = true;
  try {
    const result = await action();
    await refresh();
    setNotice('good', typeof success === 'function' ? success(result) : success);
  } catch (error) {
    setNotice('bad', describeError(error));
  } finally {
    document.body.classList.remove('busy');
    root.inert = false;
  }
  render();
}

function goTo(viewId) {
  state.view = viewId;
  state.animate = true;
  render();
  window.scrollTo(0, 0);
}

function updateNavbar() {
  document.body.classList.toggle('scrolled', window.scrollY > 40);
}

function languageSwitch(show) {
  return h('div', { class: 'segmented language', role: 'group', 'aria-label': t('language') },
    LANGUAGES.map(({ id, short, name }) => h('button', {
      type: 'button',
      lang: id,
      'aria-label': name,
      'aria-pressed': id === currentLanguage().id ? 'true' : 'false',
      onClick: () => {
        setLanguage(id);
        formats = makeFormats();
        show();
      },
    }, short)));
}

function currencySwitch() {
  return h('div', { class: 'segmented language', role: 'group', 'aria-label': t('currency') },
    CURRENCIES.map((id) => h('button', {
      type: 'button',
      'aria-label': t(`currency.${id}`),
      'aria-pressed': id === state.currency ? 'true' : 'false',
      onClick: () => pickCurrency(id),
    }, id)));
}

function rateNote() {
  return h('p', { class: 'rate-note' }, t('currency.note', {
    rate: rateText(state.rate.rate),
    date: formats.date.format(new Date(state.rate.at)),
  }));
}

function tabBar() {
  return h('nav', { class: 'tabbar', 'aria-label': t('sections') },
    VIEWS.filter((item) => !item.hidden).map((item) => h('button', {
      type: 'button',
      class: 'tab',
      'aria-current': item.id === state.view ? 'page' : null,
      onClick: () => goTo(item.id),
    }, icon(item.id), h('span', {}, t(`tab.${item.id}`)))));
}

// The splash in index.html stays up until the first screen is drawn, then fades.
function hideSplash() {
  const splash = document.getElementById('splash');
  if (!splash || splash.classList.contains('leaving')) return;
  splash.classList.add('leaving');
  splash.addEventListener('transitionend', () => splash.remove(), { once: true });
  // Reduced motion turns transitions off, so transitionend never comes.
  setTimeout(() => splash.remove(), 700);
}

function render() {
  hideSplash();
  const view = VIEWS.find((item) => item.id === state.view);
  const title = t(`title.${view.id}`);
  const notice = state.notice;
  state.notice = null;

  const main = h('main', { class: `content${state.animate ? ' enter' : ''}` },
    h('div', { class: 'title-row' },
      h('h1', { class: 'large-title' }, title),
      isDemo && h('span', { class: 'badge' }, t('demo')),
      h('div', { class: 'title-switches' }, currencySwitch(), languageSwitch(render))),
    state.portfolios.length > 0 && portfolioSwitch(),
    showingBaht() && RATE_NOTE_VIEWS.includes(view.id) && rateNote(),
    view.render());
  state.animate = false;

  root.replaceChildren(...[
    h('header', { class: 'navbar' }, h('span', { class: 'navbar-title' }, title)),
    notice && h('p', {
      class: `toast ${notice.kind}`,
      role: notice.kind === 'bad' ? 'alert' : 'status',
    }, icon(notice.kind === 'bad' ? 'alert' : 'check'), h('span', {}, notice.text)),
    main,
    view.id !== 'add' && h('button', {
      class: 'fab',
      type: 'button',
      'aria-label': t('tab.add'),
      onClick: () => goTo('add'),
    }, icon('plus')),
    tabBar(),
  ].filter(Boolean));
  root.querySelectorAll('[data-scroll-end]').forEach((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  updateNavbar();
}

function segmented(label, options, current, labelOf, pick) {
  return h('div', { class: 'segmented', role: 'group', 'aria-label': label },
    options.map((option) => h('button', {
      type: 'button',
      'aria-pressed': current === option ? 'true' : 'false',
      onClick: () => {
        pick(option);
        render();
      },
    }, labelOf(option))));
}

function section(title, content, footer) {
  return h('section', { class: 'section' },
    title && h('h2', { class: 'section-title' }, title),
    content,
    footer && h('p', { class: 'section-footer' }, footer));
}

function monogram(text) {
  const label = text.slice(0, 2);
  const mark = h('span', { class: 'monogram', 'aria-hidden': 'true' }, label);
  const hash = [...text].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  mark.dataset.tint = String(hash % 5);
  return mark;
}

function tile(label, value, hint, variant = '') {
  return h('div', { class: `tile ${variant}` },
    h('div', { class: 'tile-label' }, label),
    h('div', { class: 'tile-value' }, value),
    hint && h('div', { class: 'tile-hint' }, hint));
}

// Diverging bars around a zero line. Each row prints its own signed value, so
// the sign never depends on colour, and the rows double as the table view.
function monthlyChart(monthly) {
  const largest = Math.max(...monthly.map((item) => Math.abs(item.cents)), 1);

  return h('ul', { class: 'card bars' }, monthly.map((item) => {
    const bar = h('span', { class: `bar ${item.cents < 0 ? 'loss' : 'gain'}` });
    bar.style.width = `${(Math.abs(item.cents) / largest) * 50}%`;
    return h('li', { class: 'bar-row' },
      h('span', { class: 'bar-month' }, monthLabel(item.month)),
      h('span', { class: 'bar-track' }, bar),
      h('span', { class: 'bar-value' }, signedShown(item.cents)));
  }));
}

function emptyState() {
  return h('section', { class: 'empty' },
    h('div', { class: 'orb', 'aria-hidden': 'true' }),
    h('h2', {}, t('empty.title')),
    h('p', {}, t('empty.text')),
    h('button', { class: 'capsule', type: 'button', onClick: () => goTo('add') }, t('empty.action')));
}

function pricedHint(s) {
  return s.pricedCount === s.heldCount
    ? t('priced.all')
    : t('priced.some', { priced: s.pricedCount, held: s.heldCount });
}

function overallHint(s) {
  if (s.pricedCount < s.heldCount) {
    const incomplete = t('overall.incomplete', { priced: pricedHint(s).toLowerCase() });
    return `${t('overall.formula')} · ${incomplete}`;
  }
  if (s.moneyAdded <= 0) return t('overall.formula');
  const percent = ((s.overall / s.moneyAdded) * 100).toFixed(1);
  return `${t('overall.formula')} · ${t('overall.share', { percent })}`;
}

function renderOverview() {
  const s = state.summary;
  if (state.transactions.length === 0 && s.heldCount === 0) return emptyState();

  return h('div', { class: 'stack' },
    h('section', { class: 'hero' },
      h('div', { class: 'hero-label' }, icon('overview'), t('hero.label')),
      h('div', { class: 'hero-value' }, signedShown(s.totalProfit)),
      h('div', { class: 'hero-hint' }, t('hero.hint'))),

    s.needsReview > 0 && h('button', {
      class: 'card row row-button review',
      type: 'button',
      onClick: () => {
        state.stockFilter = 'review';
        goTo('stocks');
      },
    },
    h('span', { class: 'row-icon warn' }, icon('alert')),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, plural('review.title', s.needsReview)),
      h('span', { class: 'row-subtitle' }, t('review.hint'))),
    icon('chevron')),

    h('section', { class: 'tiles' },
      s.heldCount > 0 && tile(t('overall.label'), signedShown(s.overall), overallHint(s), 'wide'),
      tile(t('tile.realized'), signedShown(s.realized), t('tile.realizedHint')),
      s.heldCount > 0 && tile(
        t('tile.unrealized'),
        s.pricedCount > 0 ? signedShown(s.unrealized) : '—',
        pricedHint(s),
      ),
      s.heldCount > 0 && tile(
        t('tile.marketValue'),
        s.pricedCount > 0 ? shown(s.marketValue) : '—',
        pricedHint(s),
      ),
      tile(t('tile.invested'), shown(s.stillInvested), t('tile.investedHint')),
      tile(t('tile.cash'), shown(s.cash), t('tile.cashHint')),
      tile(t('tile.moneyAdded'), shown(s.moneyAdded), t('tile.moneyAddedHint')),
      tile(t('tile.dividends'), signedShown(s.dividends + s.tax), t('tile.dividendsHint')),
      tile(t('tile.fees'), shown(Math.abs(s.fees + s.refunds)), t('tile.feesHint'))),

    section(
      t('chart.title'),
      s.monthly.length > 0
        ? monthlyChart(s.monthly)
        : h('div', { class: 'card card-note' }, t('chart.empty')),
      s.monthly.length > 0
        && t('chart.footer'),
    ));
}

// Marking a held stock as sold deletes its saved shares, cost and price.
function confirmSold(stock) {
  return confirm(t('status.confirmSold', {
    ticker: stock.ticker,
    shares: shareText(stock.sharesHeld),
    cost: exactMoney(stock.totalCost),
  }));
}

function statusPicker(stock) {
  return h('select', {
    class: 'pill-select',
    'aria-label': t('status.label', { ticker: stock.ticker }),
    onChange: (event) => {
      const status = event.target.value;
      if (status === 'sold' && stock.fromHolding && !confirmSold(stock)) {
        event.target.value = stock.status;
        return;
      }
      run(
        () => state.store.setStatus(stock.ticker, status),
        t('status.updated', { ticker: stock.ticker }),
      );
    },
  },
  stock.status === 'review' && h('option', {
    value: 'review', selected: true, disabled: true, hidden: true,
  }, t('status.review')),
  h('option', { value: 'holding', selected: stock.status === 'holding' }, t('status.holding')),
  h('option', { value: 'sold', selected: stock.status === 'sold' }, t('status.sold')));
}

// With no cost per share given, the broker's four decimal places are the nearest
// a division can come.
const costPerShare = (stock) => stock.perShare
  ?? Number((stock.totalCost / stock.sharesHeld).toFixed(4));

// How far the holding is above or below its cost, as Dime shows it.
function gainPercent(stock) {
  return stock.unrealizedUsd === null || !(stock.totalCost > 0)
    ? null
    : (stock.unrealizedUsd / stock.totalCost) * 100;
}

const gainText = (value) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

// The currency not chosen, for the smaller line. Baht needs a rate to be known.
function otherCurrency(cents) {
  if (showingBaht()) return `≈ ${usdText(cents)}`;
  return state.rate ? `≈ ${bahtText(cents, state.rate.rate)}` : null;
}

const heldFigure = (label, value, ...notes) => h('div', {},
  h('dt', {}, label),
  h('dd', {}, value, notes.filter(Boolean).map((note) => h('span', { class: 'row-subtitle' }, note))));

function heldSummary(stock, weight) {
  const percent = gainPercent(stock);
  const tone = toneOf(stock.unrealized);
  const warned = stock.outdated || stock.oversold || state.unknownTickers.has(stock.ticker);
  const other = stock.marketValue === null ? null : otherCurrency(stock.marketValue);

  return h('summary', {}, h('div', { class: 'held-row' },
    monogram(stock.ticker),
    h('span', { class: 'held-name' },
      h('span', { class: 'row-title' }, stock.ticker, warned && icon('alert')),
      weight !== null && h('span', { class: 'row-subtitle' }, `${weight.toFixed(2)}%`)),
    h('span', { class: 'held-figure' },
      h('span', { class: 'row-amount' }, stock.marketValue === null ? '—' : shown(stock.marketValue)),
      other && h('span', { class: 'row-subtitle' }, other)),
    h('span', { class: `held-figure ${tone}` },
      h('span', { class: 'row-amount' },
        tone && icon(tone === 'gain' ? 'up' : 'down'),
        percent === null ? '—' : gainText(percent)),
      stock.unrealized !== null && h('span', { class: 'held-gain' }, `(${signedShown(stock.unrealized)})`))));
}

// The figures stay in USD, exact, because they are what Dime lists.
function heldDetail(stock) {
  const day = dayPercent(stock, state.closes);
  const priced = stock.priceUpdatedAt
    && t('held.priceOn', { day: formats.day.format(new Date(stock.priceUpdatedAt)) });

  return h('div', { class: 'held-detail' },
    h('dl', {},
      heldFigure(t('held.shares'), shareText(stock.sharesHeld)),
      heldFigure(t('held.price'), stock.price === null ? '—' : priceText(stock.price),
        day !== null && h('span', { class: toneOf(day) }, t('held.day', { percent: gainText(day) })),
        stock.price === null ? t('stock.noPrice') : priced),
      heldFigure(t('held.perShare'), exactMoney(costPerShare(stock))),
      heldFigure(t('held.total'), exactMoney(stock.totalCost),
        showingBaht() && `≈ ${shown(stock.costLeft)}`),
      stock.realized !== null && heldFigure(t('stock.realized'),
        h('span', { class: toneOf(stock.realized) }, signedShown(stock.realized))),
      h('div', { class: 'wide' },
        h('dt', {}, t('held.trades')),
        h('dd', {}, t('stock.trades', { bought: shown(stock.bought), sold: shown(stock.sold) })))),
    stock.oversold && h('p', { class: 'row-warning' }, icon('alert'), t('stock.oversold')),
    stock.outdated && h('p', { class: 'row-warning' }, icon('alert'), t('stock.outdated')),
    stock.estimated && h('p', { class: 'row-subtitle' }, t('stock.estimated')),
    state.unknownTickers.has(stock.ticker) && h('p', { class: 'row-warning' },
      icon('alert'), t('stock.unknown')),
    h('div', { class: 'held-actions' }, statusPicker(stock), analysisButton(stock)));
}

// Laid out as Dime lists what's held: value and result on the row, the rest inside.
function heldList(stocks) {
  const priced = stocks.every((stock) => stock.marketValue !== null);
  const total = stocks.reduce((sum, stock) => sum + stock.marketValue, 0);
  const byTicker = [...stocks].sort((a, b) => a.ticker.localeCompare(b.ticker));

  return h('section', { class: 'section' },
    h('select', {
      class: 'pill-select held-sort',
      'aria-label': t('held.sort'),
      onChange: (event) => {
        state.heldSort = event.target.value;
        render();
      },
    }, Object.keys(HELD_SORTS).map((id) => h('option', {
      value: id, selected: id === state.heldSort,
    }, t('held.sortBy', { order: t(`held.sort.${id}`) })))),
    h('div', { class: 'card' },
      h('div', { class: 'held-row held-head' },
        h('span', {}, plural('held.count', stocks.length)),
        h('span', {}, t('held.value', { currency: state.currency })),
        h('span', {}, t('held.gain'))),
      byTicker.sort(HELD_SORTS[state.heldSort]).map((stock) => h('details', {
        class: 'held',
        open: state.openStocks.has(stock.ticker),
        onToggle: (event) => {
          if (event.target.open) state.openStocks.add(stock.ticker);
          else state.openStocks.delete(stock.ticker);
        },
      },
      heldSummary(stock, priced && total > 0 ? (stock.marketValue / total) * 100 : null),
      heldDetail(stock)))),
    !showingBaht() && state.rate && rateNote());
}

const analysisButton = (stock) => h('button', {
  class: 'link-button',
  type: 'button',
  onClick: () => openAnalysis(stock.ticker),
}, icon('analyze'), t('analysis.open'));

function stockAmounts(stock) {
  const hasProfit = stock.realized !== null;
  return [
    h('span', { class: `row-amount ${hasProfit ? toneOf(stock.realized) : ''}` },
      hasProfit ? signedShown(stock.realized) : shown(stock.costLeft)),
    h('span', { class: 'row-subtitle' }, t(hasProfit ? 'stock.profit' : 'stock.invested')),
  ];
}

function stockRow(stock) {
  const trades = t('stock.trades', { bought: shown(stock.bought), sold: shown(stock.sold) });
  const usesTradeShares = stock.exact;

  return h('li', { class: 'row stock-row' },
    monogram(stock.ticker),
    h('div', { class: 'row-main' },
      h('span', { class: 'row-title' }, stock.ticker),
      h('span', { class: 'row-subtitle' }, trades),
      usesTradeShares && stock.sharesHeld > 0 && h('span', { class: 'row-subtitle' },
        t('stock.sharesHeld', { shares: shareText(stock.sharesHeld) })),
      stock.oversold && h('span', { class: 'row-warning' },
        icon('alert'), t('stock.oversold')),
      usesTradeShares
        ? h('span', { class: 'row-subtitle' }, t('stock.fromShares'))
        : statusPicker(stock),
      analysisButton(stock)),
    h('div', { class: 'row-end' }, stockAmounts(stock)));
}

// Prices come from the server, because market sites don't answer browsers directly.
function syncPrices(event) {
  const button = event.currentTarget;
  button.disabled = true;
  button.querySelector('.row-subtitle').textContent = t('sync.running');

  return run(async () => {
    // A stock closed by later trades keeps its saved row, but has no price to show.
    const held = new Set(
      state.summary.stocks.filter((stock) => stock.fromHolding).map((stock) => stock.ticker),
    );
    const {
      prices, previous, failed, missing = [], usdThb,
    } = await state.store.fetchPrices();
    rememberRate(usdThb);
    // Kept until the page closes, because a ticker's name isn't saved anywhere.
    state.unknownTickers = new Set(missing.filter((ticker) => held.has(ticker)));
    // Prices come for every portfolio of the account, and each saved price updates
    // the stock wherever it's held.
    const changes = Object.entries(prices).map(([ticker, price]) => ({ ticker, price }));
    if (changes.length === 0) throw new Error(t('sync.none'));
    await state.store.setPrices(changes);
    state.closes = closesFrom(prices, previous);
    if (!isDemo) saveCloses(state.closes);
    return { updated: changes.length, failed };
  }, ({ updated, failed }) => [
    plural('sync.done', updated),
    failed.length > 0 && t('sync.missed', { tickers: failed.join(', ') }),
  ].filter(Boolean).join(' '));
}

function syncButton() {
  const dates = state.summary.stocks.map((stock) => stock.priceUpdatedAt).filter(Boolean).sort();

  return h('button', { class: 'card row row-button', type: 'button', onClick: syncPrices },
    h('span', { class: 'row-icon' }, icon('sync')),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, t('sync.title')),
      h('span', { class: 'row-subtitle' }, dates.length > 0
        ? t('sync.last', { date: formats.date.format(new Date(dates.at(-1))) })
        : t('sync.never'))));
}

// One note for the whole list, because a card has no room to explain itself and a
// touch screen has no hover.
function stockHelp() {
  return h('details', {
    class: 'card help',
    open: state.stockHelpOpen,
    onToggle: (event) => {
      state.stockHelpOpen = event.target.open;
    },
  },
  h('summary', {}, icon('info'), t('help.title')),
  h('dl', {}, HELP_TERMS.map((term) => h('div', {},
    h('dt', {}, t(`help.${term}.term`)),
    h('dd', {}, t(`help.${term}.text`))))),
  h('p', { class: 'help-sum' }, t('help.sum')));
}

const summaryLine = (label, tone, value) => h('div', { class: 'assets-line' },
  h('span', {}, label),
  h('span', { class: `assets-result ${tone}` },
    tone && icon(tone === 'gain' ? 'up' : 'down'), value));

// What everything held is worth, laid out as at the top of Dime's own list. It
// covers the whole portfolio, whichever filter the list below is on.
function assetSummary() {
  const s = state.summary;
  const held = s.stocks.filter((stock) => stock.fromHolding);
  const priced = held.filter((stock) => stock.marketValue !== null);
  if (priced.length === 0) return null;

  const cost = priced.reduce((sum, stock) => sum + stock.totalCost, 0);
  const latest = priced.map((stock) => stock.priceUpdatedAt).filter(Boolean).sort().at(-1);
  const other = otherCurrency(s.marketValue);
  const day = dayChange(priced, state.closes);
  const gain = [
    cost > 0 && gainText((s.unrealized / 100 / cost) * 100),
    `(${signedShown(s.unrealized)})`,
  ].filter(Boolean).join(' ');

  return h('section', { class: 'card assets' },
    h('div', { class: 'assets-label' },
      h('h2', {}, t('assets.title')),
      latest && h('span', {}, `(${formats.date.format(new Date(latest))})`)),
    h('div', { class: 'assets-value' }, shown(s.marketValue)),
    h('div', { class: 'assets-line quiet' },
      h('span', {}, other ?? ''),
      state.rate && h('span', {}, t('assets.rate', { rate: rateText(state.rate.rate) }))),
    h('div', { class: 'assets-line quiet' },
      h('span', {}, t('assets.cost', { cost: shown(Math.round(cost * 100)) }))),
    h('div', { class: 'assets-results' },
      day.percent === null
        ? summaryLine(t('assets.day'), '', '—')
        : summaryLine(t('assets.day'), toneOf(day.percent), gainText(day.percent)),
      summaryLine(t('assets.gain'), toneOf(s.unrealized), gain)),
    day.percent === null && h('p', { class: 'row-subtitle' }, t('assets.dayNeedsSync')),
    day.percent !== null && day.counted < priced.length && h('p', { class: 'row-subtitle' },
      t('assets.dayPartly', { count: day.counted, total: priced.length })),
    priced.length < held.length && h('p', { class: 'row-warning' }, icon('alert'),
      t('assets.unpriced', {
        tickers: held.filter((stock) => !priced.includes(stock)).map((stock) => stock.ticker).join(', '),
      })));
}

function renderStocks() {
  const stocks = state.summary.stocks.filter(
    (stock) => state.stockFilter === 'all' || stock.status === state.stockFilter,
  );
  const held = stocks.filter((stock) => stock.fromHolding);
  const others = stocks.filter((stock) => !stock.fromHolding);

  return h('div', { class: 'stack' },
    assetSummary(),
    state.summary.heldCount > 0 && syncButton(),
    segmented(t('filter.label'), STOCK_FILTERS, state.stockFilter, (filter) => t(`filter.${filter}`), (filter) => {
      state.stockFilter = filter;
    }),
    state.summary.heldCount > 0 && stockHelp(),
    held.length > 0 && heldList(held),
    others.length > 0 && h('ul', { class: 'card' }, others.map(stockRow)),
    stocks.length === 0 && h('div', { class: 'card card-note' }, t('filter.empty')));
}

const tradePeriod = () => ({
  year: state.tradeYear, month: state.tradeMonth, day: state.tradeDay,
});

function matchesTradeFilters(tx) {
  const search = state.tradeSearch.trim().toUpperCase();
  return (!search || tx.ticker.includes(search))
    && (!state.tradeType || tx.type === state.tradeType)
    && matchesPeriod(tx, tradePeriod());
}

// What the latest holdings figures say is held, so a sale of everything can be
// filled in without looking it up.
const heldShares = (ticker) => state.summary.stocks
  .find((stock) => stock.ticker === ticker && stock.fromHolding)?.sharesHeld ?? null;

function sellAllButton(ticker, input) {
  const shares = heldShares(ticker);
  if (!shares) return null;
  return h('button', {
    class: 'text-button sell-all',
    type: 'button',
    onClick: () => {
      input.value = String(shares);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  }, t('trade.sellAll', { shares: shareText(shares) }));
}

// A saved trade without a share count can be given one, which lets holdings figures
// carry on past it.
function sharesEditor(tx) {
  const input = h('input', {
    class: 'shares-input',
    type: 'number',
    step: 'any',
    min: '0',
    inputmode: 'decimal',
    required: true,
    placeholder: t('form.shares'),
    'aria-label': t('form.shares'),
  });

  const save = (event) => {
    event.preventDefault();
    const shares = Number(input.value);
    if (!(shares > 0 && Number.isFinite(shares))) {
      setNotice('bad', t('csv.invalidShares', { value: input.value }));
      render();
      return;
    }
    run(() => state.store.setShares(tx.id, shares), t('trade.sharesSaved'));
  };

  const needed = needsShareCount(tx, state.holdings[tx.ticker]);
  return h('form', { class: 'shares-edit', onSubmit: save },
    h('p', {}, t(needed ? 'trade.needsShares' : 'trade.addShares')),
    h('div', { class: 'shares-row' },
      input,
      h('button', { class: 'text-button', type: 'submit' }, t('trade.saveShares'))),
    tx.type === 'sell' && needed && sellAllButton(tx.ticker, input));
}

function tradeRow(tx, rerender) {
  const label = [typeLabel(tx.type), tx.ticker].filter(Boolean).join(' ');
  const cents = toCents(tx.amount_usd);
  const isOpen = state.openTrade === tx.id;

  return h('li', { class: 'trade' },
    h('button', {
      class: 'row row-button',
      type: 'button',
      'aria-expanded': isOpen ? 'true' : 'false',
      onClick: () => {
        state.openTrade = isOpen ? null : tx.id;
        rerender();
      },
    },
    tx.ticker
      ? monogram(tx.ticker)
      : h('span', { class: 'monogram quiet', 'aria-hidden': 'true' }, TYPE_GLYPHS[tx.type] ?? '·'),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, label),
      h('span', { class: 'row-subtitle' }, formats.date.format(new Date(tx.occurred_at)))),
    h('span', { class: `row-amount ${cents > 0 ? 'gain' : ''}` }, signedShown(cents))),
    isOpen && h('div', { class: 'trade-detail' },
      showingBaht() && h('p', {}, t('trade.usdAmount', { amount: signedMoney(cents) })),
      tx.shares && h('p', {}, t('trade.shares', { shares: shareText(Number(tx.shares)) })),
      !tx.shares && usesShares(tx.type) && sharesEditor(tx),
      tx.note && h('p', {}, tx.note),
      h('button', {
        class: 'text-button destructive',
        type: 'button',
        onClick: () => {
          if (confirm(t('trade.confirmDelete', { label, amount: signedMoney(cents) }))) {
            run(() => state.store.remove(tx.id), t('trade.deleted'));
          }
        },
      }, t('trade.delete'))));
}

function renderTradeList(container) {
  const groups = new Map();
  const matching = state.transactions.filter(matchesTradeFilters);
  for (const tx of matching) {
    const month = monthOf(tx.occurred_at);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(tx);
  }

  if (groups.size === 0) {
    container.replaceChildren(h('div', { class: 'card card-note' }, t('trade.noMatch')));
    return;
  }

  const rerender = () => renderTradeList(container);
  container.replaceChildren(
    h('p', { class: 'trade-count', role: 'status' }, plural('trade.count', matching.length)),
    ...[...groups].map(([month, rows]) => section(
      formats.longMonth.format(monthDate(month)),
      h('ul', { class: 'card' }, rows.map((tx) => tradeRow(tx, rerender))),
    )),
  );
}

function periodSelect(label, allLabel, options, current, labelOf, pick) {
  return h('select', {
    class: 'pill-select',
    'aria-label': label,
    disabled: options.length === 0,
    onChange: (event) => pick(event.target.value),
  },
  h('option', { value: '' }, allLabel),
  options.map((value) => h('option', {
    value,
    selected: value === current,
  }, labelOf(value))));
}

function tradeDateFilters(results) {
  const filters = h('div', { class: 'date-filters' });

  const pick = (changes) => {
    Object.assign(state, changes);
    show();
    renderTradeList(results);
  };

  const show = () => {
    const { year, month, day } = settlePeriod(tradePeriod(), state.transactions);
    Object.assign(state, { tradeYear: year, tradeMonth: month, tradeDay: day });
    const { years, months, days } = periodOptions(state.transactions, tradePeriod());

    filters.replaceChildren(...[
      periodSelect(
        t('trade.filterYear'),
        t('trade.allYears'),
        years,
        year,
        (value) => formats.yearOnly.format(new Date(Date.UTC(Number(value), 0, 1))),
        (value) => pick({ tradeYear: value }),
      ),
      periodSelect(
        t('trade.filterMonth'),
        t('trade.allMonths'),
        months,
        month,
        (value) => formats.monthOnly.format(new Date(Date.UTC(2000, Number(value) - 1, 1))),
        (value) => pick({ tradeMonth: value }),
      ),
      periodSelect(
        t('trade.filterDay'),
        t('trade.allDays'),
        days,
        day,
        (value) => String(Number(value)),
        (value) => pick({ tradeDay: value }),
      ),
      (year || month) && h('button', {
        class: 'text-button date-clear',
        type: 'button',
        onClick: () => pick({ tradeYear: '', tradeMonth: '', tradeDay: '' }),
      }, t('trade.clearDates')),
    ].filter(Boolean));
  };

  show();
  return filters;
}

function renderTrades() {
  const results = h('div', { class: 'stack' });
  const dateFilters = tradeDateFilters(results);
  renderTradeList(results);

  return h('div', { class: 'stack' },
    h('div', { class: 'search-row' },
      h('label', { class: 'search' },
        icon('search'),
        h('input', {
          type: 'search',
          placeholder: t('trade.search'),
          'aria-label': t('trade.search'),
          value: state.tradeSearch,
          autocapitalize: 'characters',
          autocomplete: 'off',
          onInput: (event) => {
            state.tradeSearch = event.target.value;
            renderTradeList(results);
          },
        })),
      h('select', {
        class: 'pill-select',
        'aria-label': t('trade.filterType'),
        onChange: (event) => {
          state.tradeType = event.target.value;
          renderTradeList(results);
        },
      },
      h('option', { value: '' }, t('trade.allTypes')),
      TRADE_TYPES.map((value) => h('option', {
        value,
        selected: value === state.tradeType,
      }, typeLabel(value))))),
    dateFilters,
    results);
}

const SIMILAR_SHOWN = 5;

// Two rows can honestly match, such as equal fees on one day, so the viewer decides.
function confirmSimilar(rows) {
  const similar = findDuplicates(rows, state.transactions)
    .filter((found) => found?.kind === 'similar');
  if (similar.length === 0) return true;

  const lines = similar.slice(0, SIMILAR_SHOWN).map(({ match }) => [
    typeLabel(match.type),
    match.ticker,
    money(toCents(match.amount_usd)),
    formats.date.format(new Date(match.occurred_at)),
  ].filter(Boolean).join(' · '));
  const more = similar.length > SIMILAR_SHOWN
    ? [t('error.more', { count: similar.length - SIMILAR_SHOWN }).trim()]
    : [];
  return confirm(`${plural('data.confirmSimilar', similar.length)}\n\n${[...lines, ...more].join('\n')}`);
}

const knownTickers = () => new Set(state.summary.stocks.map((stock) => stock.ticker));

// When the market can't be asked, saving goes on, and the tickers say so.
async function lookUpNewTickers(rows) {
  const tickers = newTickers(rows, knownTickers());
  if (tickers.length === 0) return [];
  try {
    return tickerLines(await state.store.lookupTickers(tickers), tickers);
  } catch {
    return tickerLines({}, tickers);
  }
}

const tickerText = ({ kind, name }) => (kind === 'found' ? name : t(`tickers.${kind}`));

// A real but wrong ticker passes every other check, so each new one is shown with
// its company name and needs a yes every time.
function confirmTickers(lines) {
  if (lines.length === 0) return true;
  const list = lines.map((line) => `${line.ticker} · ${tickerText(line)}`);
  return confirm(`${t('tickers.confirm')}\n\n${list.join('\n')}`);
}

// Turned back, the rows with those tickers show what was found, to be put right.
function markTickers(items, lines) {
  for (const item of items) {
    // A trade row keeps a hidden ticker when its type takes none.
    const type = fieldOf(item, 'type');
    const line = (!type || needsTicker(type.value))
      && lines.find(({ ticker }) => ticker === tickerOf(item));
    if (line) markRow(item, `${t('tickers.row')} ${tickerText(line)}`);
  }
  items.find((item) => item.classList.contains('bad'))?.scrollIntoView({ block: 'center' });
}

// Asking the market takes a moment, so the button says so and can't be pressed twice.
async function whileChecking(button, task) {
  const label = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = t('tickers.checking');
  }
  try {
    return await task();
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = label;
    }
  }
}

const importedText = ({ added, filled }, total) => [
  t('data.imported', { added, skipped: total - added }),
  filled > 0 && t('data.filled', { count: filled }),
].filter(Boolean).join(' ');

async function submitTrade(event) {
  event.preventDefault();
  const form = new FormData(event.target);
  const type = form.get('type');
  const amount = Math.abs(Number(form.get('amount')));

  const { row, error } = normalizeRow({
    type,
    occurred_at: `${form.get('occurred_at')}+07:00`,
    ticker: form.get('ticker'),
    amount_usd: isPositiveType(type) ? amount : -amount,
    shares: form.get('shares'),
    note: form.get('note'),
  });

  if (error) {
    setNotice('bad', error);
    render();
    return;
  }

  const [found] = findDuplicates([row], state.transactions);
  if (fillsShares(row, found)) {
    run(() => state.store.importRows([row]), (saved) => {
      state.manualTrade = null;
      return importedText(saved, 1);
    });
    return;
  }
  if (found?.kind === 'same') {
    setNotice('bad', t('error.duplicate'));
    render();
    return;
  }
  const lines = await whileChecking(event.submitter, () => lookUpNewTickers([row]));
  if (!confirmTickers(lines)) return;
  if (confirmSimilar([row])) {
    run(() => state.store.add(row), () => {
      state.manualTrade = null;
      return t('trade.added');
    });
  }
}

function formRow(label, control) {
  return h('label', { class: 'form-row' }, h('span', {}, label), control);
}

function renderAdd() {
  return h('div', { class: 'stack' },
    saveTarget(),
    segmented(t('add.label'), ADD_MODES, state.addMode, (mode) => t(`add.${mode}`), (mode) => {
      state.addMode = mode;
    }),
    state.addMode === 'holdings' && holdingsForm(),
    state.addMode === 'trade' && state.tradeDraft.length > 0 && tradeReview(),
    state.addMode === 'trade' && state.tradeDraft.length === 0 && tradeImport(),
    state.addMode === 'trade' && state.tradeDraft.length === 0 && tradeForm());
}

// Used until one image has been read and its time is known.
const FIRST_IMAGE_MS = 8000;
// The reader can't say how far it is within an image, so the bar creeps towards the
// end of it at the usual pace and waits just short.
const IMAGE_CREEP = 0.9;

const imageTime = ({ done, startedAt, imageAt }) => (
  done > 0 ? (imageAt - startedAt) / done : FIRST_IMAGE_MS);

function timeLeftText(reading) {
  if (reading.done === 0) return '';
  const seconds = (imageTime(reading) * (reading.total - reading.done)) / 1000;
  return seconds <= 55
    ? t('image.secondsLeft', { seconds: Math.max(5, Math.ceil(seconds / 5) * 5) })
    : t('image.minutesLeft', { minutes: Math.ceil(seconds / 60) });
}

function readingText(reading) {
  const { stage, loaded, done, total } = reading;
  if (stage === 'loading') return t('image.loading', { percent: loaded });
  if (stage === 'sorting') return t('image.sorting');
  return [t('image.reading', { current: done + 1, total }), timeLeftText(reading)]
    .filter(Boolean).join(' · ');
}

function drawReading(element) {
  const { reading } = state;
  const text = element.querySelector('.reading-text');
  const track = element.querySelector('.reading-track');
  const fill = track.firstElementChild;
  const fillTo = (part) => {
    fill.style.transform = `scaleX(${part})`;
  };
  text.textContent = readingText(reading);

  if (reading.stage !== 'reading') {
    const percent = reading.stage === 'loading' ? reading.loaded : 100;
    track.setAttribute('aria-valuenow', percent);
    fill.style.transitionDuration = '';
    fillTo(percent / 100);
    return;
  }

  // Worked out from the clock, so it carries on after the page is drawn again.
  const { done, total, imageAt } = reading;
  const pace = imageTime(reading);
  const spent = Math.min(1, (Date.now() - imageAt) / pace);
  track.setAttribute('aria-valuenow', Math.round((done / total) * 100));
  fill.style.transitionDuration = '0s';
  fillTo((done + spent * IMAGE_CREEP) / total);
  fill.getBoundingClientRect();
  fill.style.transitionDuration = `${pace * (1 - spent)}ms`;
  fillTo((done + IMAGE_CREEP) / total);
}

function readingProgress() {
  const element = h('div', { class: 'reading' },
    h('span', { class: 'spinner', 'aria-hidden': 'true' }),
    h('span', { class: 'reading-text', role: 'status' }),
    h('span', {
      class: 'reading-track',
      role: 'progressbar',
      'aria-label': t('image.progress'),
      'aria-valuemin': '0',
      'aria-valuemax': '100',
    }, h('span', {})));
  // The bar can only move once it's on the page.
  requestAnimationFrame(() => {
    if (state.reading && element.isConnected) drawReading(element);
  });
  element.querySelector('.reading-text').textContent = readingText(state.reading);
  return element;
}

// Looked up each time, because the page may have been drawn again since.
function updateReading(change) {
  Object.assign(state.reading, change);
  const element = document.querySelector('.reading');
  if (element) drawReading(element);
}

function followReading(news) {
  if (news.loaded !== undefined) {
    updateReading({ loaded: news.loaded });
    return;
  }
  const now = Date.now();
  updateReading({
    stage: 'reading',
    done: news.reading,
    imageAt: now,
    startedAt: state.reading.startedAt ?? now,
  });
}

// Lets the page show its last change before work that holds it up.
const nextPaint = () => new Promise((resolve) => {
  setTimeout(resolve, 50);
});

// Reads the picked images, then hands their text to `use`, which returns what to say.
function imagePicker(show, use) {
  const read = async (event) => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length === 0) return;

    show('');
    state.reading = { stage: 'loading', loaded: 0, done: 0, total: files.length };
    render();
    try {
      const images = await readImages(files, followReading);
      updateReading({ stage: 'sorting' });
      await nextPaint();
      show(use(images));
    } catch (error) {
      show(`${t('image.failed')} ${describeError(error)}`);
    } finally {
      state.reading = null;
      render();
    }
  };

  if (state.reading) return readingProgress();
  return h('label', { class: 'row row-button action' }, t('image.import'), h('input', {
    class: 'file-input',
    type: 'file',
    accept: 'image/*',
    multiple: true,
    'aria-label': t('image.import'),
    onChange: read,
  }));
}

function useTradeImages(images) {
  const known = state.summary.stocks.map((stock) => stock.ticker);
  const rows = readTradeRows(images.map(linesFromItems), known);
  if (rows.length === 0) return t('tradeImage.none');

  const ready = rows.map((entry) => reviewedRow(entry).row).filter(Boolean);
  const saved = findDuplicates(ready, state.transactions)
    .filter((found) => found?.kind === 'same').length;
  if (saved === rows.length) return t('tradeImage.allSaved', { count: saved });

  state.tradeDraft = rows;
  return plural('tradeImage.read', rows.length);
}

function tradeImport() {
  const note = h('p', {
    class: 'row-warning holding-note',
    role: 'status',
    hidden: !state.tradeNote,
  }, state.tradeNote);

  const show = (text) => {
    state.tradeNote = text;
    note.textContent = text;
    note.hidden = !text;
  };

  return section(null, h('div', { class: 'card' }, note, imagePicker(show, useTradeImages)),
    t('tradeImage.overlap'));
}

const HOLDING_FIELDS = ['ticker', 'shares', 'perShare', 'total', 'unrealized'];

// Rows join what's already in the form, so a second set of images can complete the
// first. The same stock read again takes the newer figures.
function useHoldingImages(images) {
  const known = state.summary.stocks.map((stock) => stock.ticker);
  const { entries, closed, unseen } = readHoldingRows(
    images.map(holdingsFromItems),
    savedHoldings(),
    known,
  );
  if (entries.length === 0 && closed.length === 0) return t('holdingImage.none');

  const read = new Set(entries.map((entry) => entry.ticker));
  const kept = state.holdingDraft.filter((entry) => HOLDING_FIELDS.some((field) => entry[field])
    && !read.has(entry.ticker.toUpperCase()));
  state.holdingDraft = [...kept, ...entries];
  const inForm = new Set(kept.map((entry) => entry.ticker.toUpperCase()));
  const waiting = closed.filter((ticker) => !inForm.has(ticker));

  return [
    plural('holdingImage.read', entries.length),
    waiting.length > 0 && t('holdingImage.closed', { tickers: waiting.join(', ') }),
    unseen > 0 && plural('holdingImage.unseen', unseen),
  ].filter(Boolean).join(' ');
}

const CHECK_TEXT = {
  amount: () => t('tradeImage.checkAmount'),
  date: () => t('tradeImage.checkDate'),
  ticker: () => t('tradeImage.checkTicker'),
  figures: () => t('holdings.checkFigures'),
  result: () => t('holdings.checkResult'),
};

const checksOf = (row) => (row.dataset.checks || '').split(' ').filter(Boolean);
const unsettled = (row, field) => settleChecks(checksOf(row), field);

function showChecks(row, checks) {
  row.dataset.checks = checks.join(' ');
  row.classList.toggle('bad', checks.length > 0);
  row.querySelector('.holding-checked').hidden = checks.length === 0;
  if (checks.length > 0) {
    const hint = row.querySelector('.holding-hint');
    hint.textContent = checks.map((check) => CHECK_TEXT[check]()).join(' · ');
    hint.hidden = false;
  }
}

const checkedButton = (onClick) => h('button', {
  class: 'text-button holding-checked',
  type: 'button',
  hidden: true,
  onClick,
}, t('check.done'));

// A row already saved is skipped, so nothing in it needs checking.
const waitingRows = (list) => [...list.children]
  .filter((row) => row.dataset.skipped !== 'true' && checksOf(row).length > 0);

// The button stays pressable while rows wait, so it can lead to the next one.
function showWaiting(list, button, label) {
  const count = waitingRows(list).length;
  button.textContent = count > 0 ? plural('check.waiting', count) : label;
  button.classList.toggle('waiting', count > 0);
}

function readyToSave(list) {
  const [next] = waitingRows(list);
  next?.scrollIntoView({ block: 'center' });
  return !next;
}

function settleRow(row, field) {
  row.querySelector('.holding-hint').hidden = true;
  showChecks(row, unsettled(row, field));
}

function markRow(row, message) {
  row.classList.add('bad');
  const hint = row.querySelector('.holding-hint');
  hint.textContent = message;
  hint.hidden = false;
}

const tickerInput = (value) => h('input', {
  class: 'holding-ticker',
  name: 'ticker',
  value: value ?? '',
  placeholder: t('form.ticker'),
  'aria-label': t('form.ticker'),
  autocapitalize: 'characters',
  autocomplete: 'off',
  maxlength: 10,
});

const removeButton = (onClick) => h('button', {
  class: 'holding-remove',
  type: 'button',
  'aria-label': t('holdings.remove'),
  onClick,
}, icon('close'));

// Read from the row as it stands, because the type, ticker and date can all change.
// A row that will be skipped changes nothing, so it needs no count.
const rowNeedsShares = (row) => {
  if (row.dataset.skipped === 'true') return false;
  const type = fieldOf(row, 'type').value;
  const date = fieldOf(row, 'date').value;
  return Boolean(date) && needsShareCount(
    { type, occurred_at: `${date}+07:00` },
    state.holdings[tickerOf(row)],
  );
};

// Saving goes ahead without these counts, because typing the stock's figures again on
// the Holdings page covers the trade too. Until then its figures are out of date.
const withoutShares = (list) => [...new Set([...list.children]
  .filter((row) => rowNeedsShares(row) && !fieldOf(row, 'shares').value.trim())
  .map(tickerOf))].sort().join(', ');

function showSharesNeed(row) {
  const shares = fieldOf(row, 'shares');
  const needed = rowNeedsShares(row);
  row.querySelector('.sell-all-slot').replaceChildren(...[
    needed && fieldOf(row, 'type').value === 'sell' && sellAllButton(tickerOf(row), shares),
  ].filter(Boolean));
}

function reviewRow(entry, onRemove, onChecked) {
  const hint = h('p', { class: 'holding-hint', hidden: true });
  const match = h('p', { class: 'holding-match', hidden: true });
  const settle = (field) => settleRow(row, field);

  const refresh = () => {
    const type = fieldOf(row, 'type').value;
    fieldOf(row, 'ticker').hidden = !needsTicker(type);
    fieldOf(row, 'shares').closest('label').hidden = !usesShares(type);
    if (!needsTicker(type)) settle('ticker');
    showSharesNeed(row);
  };

  const row = h('li', {
    class: 'holding',
    'data-checks': firstChecks(entry).join(' '),
    onInput: (event) => settle(event.target.name),
    onChange: refresh,
  },
  h('div', { class: 'holding-head' },
    h('select', { class: 'pill-select', name: 'type', 'aria-label': t('form.type') },
      TRADE_TYPES.map((value) => h('option', {
        value,
        selected: value === entry.type,
      }, typeLabel(value)))),
    tickerInput(entry.ticker),
    removeButton(() => onRemove(row))),
  hint,
  checkedButton(() => {
    const ticker = checksOf(row).includes('ticker') ? tickerOf(row) : '';
    row.dataset.checks = '';
    settle('');
    onChecked(ticker);
  }),
  match,
  h('div', { class: 'holding-fields review' },
    holdingField('date', t('form.date'), {
      type: 'datetime-local', step: '1', required: true, value: entry.date ?? '',
    }),
    holdingField('amount', t('form.amount'), {
      min: '0.01', step: '0.01', inputmode: 'decimal', required: true, value: entry.amount ?? '',
    }),
    holdingField('shares', t('form.shares'), {
      min: '0', inputmode: 'decimal', placeholder: t('form.optional'), value: entry.shares ?? '',
    })),
  h('div', { class: 'sell-all-slot' }));

  settle('');
  refresh();
  return row;
}

const reviewEntry = (row) => ({
  ...Object.fromEntries(
    [...row.querySelectorAll('input, select')].map((field) => [field.name, field.value.trim()]),
  ),
  checks: checksOf(row),
});

function reviewedRow(entry) {
  const amount = Math.abs(Number(entry.amount));
  return normalizeRow({
    type: entry.type,
    occurred_at: `${entry.date}+07:00`,
    ticker: entry.ticker,
    amount_usd: isPositiveType(entry.type) ? amount : -amount,
    shares: entry.shares,
    note: '',
  });
}

function matchText(row, found) {
  if (found?.kind === 'similar') {
    return t('tradeImage.similar', { time: formats.date.format(new Date(found.match.occurred_at)) });
  }
  const fills = fillsShares(row, found);
  return found ? t(fills ? 'tradeImage.fill' : 'tradeImage.same') : '';
}

function tradeReview() {
  let typing = null;
  let finished = false;

  const finish = () => {
    finished = true;
    clearTimeout(typing);
    state.tradeDraft = [];
    state.tradeNote = '';
  };

  const saveDraft = () => {
    state.tradeDraft = [...list.children].map(reviewEntry);
  };

  const note = h('p', { class: 'row-warning holding-note', role: 'status' }, state.tradeNote);
  const matches = h('p', { class: 'row-warning holding-note', role: 'status', hidden: true });

  // Pairing runs across the list, so one row's edit can change another's match.
  // Rows already saved start out of sight. They stay in the list, because switching
  // portfolio can make them new, and a row that becomes one while typing stays shown.
  let first = true;
  const showMatches = () => {
    const items = [...list.children].map((item) => ({ item, ...reviewedRow(reviewEntry(item)) }));
    const ready = items.filter(({ row }) => row);
    const found = findDuplicates(ready.map(({ row }) => row), state.transactions);
    const text = new Map(ready.map(({ item, row }, index) => [item, matchText(row, found[index])]));
    const kind = new Map(ready.map(({ item }, index) => [item, found[index]?.kind]));

    for (const { item } of items) {
      const line = item.querySelector('.holding-match');
      line.textContent = text.get(item) ?? '';
      line.hidden = !line.textContent;
      item.classList.toggle('similar', kind.get(item) === 'similar');
      const skipped = kind.get(item) === 'same';
      item.dataset.skipped = String(skipped);
      item.hidden = skipped && (first || item.hidden);
      showSharesNeed(item);
    }
    first = false;

    const count = (wanted) => found.filter((match) => match?.kind === wanted).length;
    const waiting = waitingRows(list).length;
    const uncounted = withoutShares(list);
    matches.textContent = [
      waiting > 0 && t('tradeImage.doubtful', { count: waiting }),
      uncounted && t('tradeImage.updateHoldings', { tickers: uncounted }),
      count('same') > 0 && t('tradeImage.sameCount', { count: count('same') }),
      count('similar') > 0 && t('tradeImage.similarCount', { count: count('similar') }),
    ].filter(Boolean).join(' ');
    matches.hidden = !matches.textContent;
  };

  const removeRow = (row) => {
    row.remove();
    saveDraft();
    if (state.tradeDraft.length === 0) {
      finish();
      render();
    } else {
      showProgress();
    }
  };

  const update = () => {
    clearTimeout(typing);
    // Taking a focused field off the page fires its change event, which must not
    // bring back rows that were just saved.
    if (finished || !list.isConnected) return;
    saveDraft();
    showProgress();
  };

  // Each update rereads every row, so typing waits for a pause.
  const typed = () => {
    clearTimeout(typing);
    typing = setTimeout(update, TYPING_PAUSE_MS);
  };

  // Checking a ticker once vouches for it on every row that reads the same.
  const confirmTicker = (ticker) => {
    [...list.children]
      .filter((row) => ticker && tickerOf(row) === ticker)
      .forEach((row) => settleRow(row, 'ticker'));
    update();
  };

  const list = h('ul', {}, state.tradeDraft.map((entry) => (
    reviewRow(entry, removeRow, confirmTicker)
  )));
  const save = h('button', { class: 'capsule wide', type: 'submit' });

  const showProgress = () => {
    showMatches();
    showWaiting(list, save, t('tradeImage.save'));
  };

  const cancel = () => {
    if (confirm(t('tradeImage.confirmCancel'))) {
      finish();
      render();
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!readyToSave(list)) return;

    const items = [...list.children];
    const results = items.map(reviewEntry).map(reviewedRow);

    const problems = results
      .map(({ error }, index) => ({
        // An amount with too many decimals would otherwise be rounded unseen.
        error: items[index].querySelector('input:invalid')?.validationMessage
          || error,
        index,
      }))
      .filter(({ error }) => error);
    if (problems.length > 0) {
      problems.forEach(({ error, index }) => markRow(items[index], error));
      items[problems[0].index].scrollIntoView({ block: 'center' });
      return;
    }

    const rows = results.map(({ row }) => row);
    const uncounted = withoutShares(list);
    const lines = await whileChecking(save, () => lookUpNewTickers(rows));
    showProgress();
    if (!confirmTickers(lines)) {
      markTickers(items, lines);
      return;
    }
    if (!confirmSimilar(rows)) return;

    run(() => state.store.importRows(rows), (saved) => {
      finish();
      return [
        importedText(saved, rows.length),
        uncounted && t('tradeImage.updateHoldings', { tickers: uncounted }),
      ].filter(Boolean).join(' ');
    });
  };

  showProgress();

  // The page marks what's missing itself, because a phone's own bubble is easy to
  // miss in a long list.
  return h('form', {
    class: 'stack', novalidate: true, onSubmit: submit, onInput: typed, onChange: update,
  },
    section(null, h('div', { class: 'card' }, note, matches, list), t('tradeImage.footer')),
    save,
    h('button', { class: 'text-button', type: 'button', onClick: cancel }, t('tradeImage.cancel')));
}

function tradeForm() {
  const draft = state.manualTrade ?? {};

  const ticker = formRow(t('form.ticker'), h('input', {
    name: 'ticker',
    value: draft.ticker,
    placeholder: t('form.required'),
    autocapitalize: 'characters',
    autocomplete: 'off',
    maxlength: 10,
  }));
  const shares = formRow(t('form.shares'), h('input', {
    name: 'shares',
    value: draft.shares,
    type: 'number',
    step: 'any',
    min: '0',
    inputmode: 'decimal',
    placeholder: t('form.required'),
  }));

  const syncFields = (type) => {
    ticker.hidden = !needsTicker(type);
    ticker.querySelector('input').required = needsTicker(type);
    // Holdings carry on from each trade, which takes a share count.
    shares.hidden = !usesShares(type);
    shares.querySelector('input').required = !shares.hidden;
  };
  syncFields(draft.type ?? 'buy');

  // Rendering rebuilds the form, so what's typed has to live outside it.
  const keepDraft = (event) => {
    state.manualTrade = Object.fromEntries(new FormData(event.currentTarget));
  };

  return h('form', { class: 'stack', onSubmit: submitTrade, onInput: keepDraft },
    section(null, h('div', { class: 'card' },
      formRow(t('form.type'), h('select', {
        name: 'type',
        onChange: (event) => syncFields(event.target.value),
      }, TRADE_TYPES.map((value) => h('option', {
        value,
        selected: value === draft.type,
      }, typeLabel(value))))),
      ticker,
      formRow(t('form.amount'), h('input', {
        name: 'amount',
        value: draft.amount,
        type: 'number',
        step: '0.01',
        min: '0.01',
        inputmode: 'decimal',
        placeholder: '0.00',
        required: true,
      })),
      shares), t('form.amountHint')),
    section(null, h('div', { class: 'card' },
      formRow(t('form.date'), h('input', {
        name: 'occurred_at',
        type: 'datetime-local',
        step: '1',
        value: draft.occurred_at ?? bangkokNowForInput(),
        required: true,
      })),
      formRow(t('form.note'), h('input', {
        name: 'note', value: draft.note, maxlength: 500, placeholder: t('form.optional'),
      }))),
    t('form.timezone')),
    h('button', { class: 'capsule wide', type: 'submit' }, t('form.save')));
}

// Safari starts fetching after the click returns, so the address has to outlive it.
function saveFile(prefix, extension, text, type) {
  const link = h('a', {
    href: URL.createObjectURL(new Blob([text], { type })),
    download: `${prefix}-${new Date().toISOString().slice(0, 10)}.${extension}`,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_WINDOW_MS);
}

// File names can't hold some characters, and a portfolio name can.
const fileName = (prefix) => `${prefix}-${(currentPortfolio()?.name ?? '').replace(/[\\/:*?"<>|\s]+/g, '-')}`;

function downloadExport() {
  saveFile(fileName('dramedy-trades'), 'csv', toCsv(state.transactions), 'text/csv');
  setNotice('good', t('data.exported', { count: state.transactions.length }));
  render();
}

function downloadBackup() {
  const backup = toBackup(state, new Date().toISOString());
  saveFile(fileName('dramedy-backup'), 'json', backup, 'application/json');
  setNotice('good', t('data.backedUp', {
    trades: state.transactions.length,
    holdings: Object.keys(state.holdings).length,
  }));
  render();
}

function restoreFile(text) {
  const backup = parseBackup(text);
  const { rows, holdings, statuses, errors, exportedAt } = backup;
  if (errors.length > 0) {
    const more = errors.length > 3 ? t('error.more', { count: errors.length - 3 }) : '';
    setNotice('bad', t('data.importFailed', { errors: listErrors(errors), more }));
    render();
    return undefined;
  }

  const counts = { holdings: holdings.length, statuses: statuses.length };
  const date = formats.date.format(new Date(exportedAt));
  if (!confirm(t('data.confirmRestore', { ...counts, date, trades: rows.length }))) return undefined;

  return run(
    () => state.store.restoreBackup(backup),
    (saved) => `${importedText(saved, rows.length)} ${t('data.restored', counts)}`,
  );
}

async function pickBackup(event) {
  const [file] = event.target.files;
  event.target.value = '';
  if (file) await restoreFile(await file.text());
}

// A dropped minus sign still saves, so the total goes in front of the viewer to
// compare with the broker's own figure before anything is saved.
function unrealizedCheck(entries) {
  const filled = entries.filter((entry) => entry.unrealized !== '');
  if (filled.length === 0) return '';

  const cents = filled.reduce((sum, entry) => sum + toCents(entry.unrealized), 0);
  return `\n\n${t('holdings.check', { amount: signedMoney(cents) })}`;
}

function holdingField(name, label, props = {}) {
  return h('label', { class: 'holding-field' },
    h('span', {}, label),
    h('input', {
      name, type: 'number', step: 'any', ...props,
    }));
}

const fieldOf = (row, name) => row.querySelector(`[name=${name}]`);
const tickerOf = (row) => fieldOf(row, 'ticker').value.trim().toUpperCase();

const holdingEntry = (row) => ({
  ...Object.fromEntries(
    [...row.querySelectorAll('input')].map((input) => [input.name, input.value.trim()]),
  ),
  checks: checksOf(row),
});

// Shares, cost per share and total cost have to fit each other, so a mistyped one
// shows as soon as it's entered.
function figuresOff(row) {
  const { shares, perShare, total } = holdingEntry(row);
  return shares !== '' && perShare !== '' && total !== '' && !costsAgree({
    shares: Number(shares), perShare: Number(perShare), total: Number(total),
  });
}

function holdingRow(saved, entry, onRemove, onChecked) {
  const hint = h('p', { class: 'holding-hint', hidden: true });

  // A held stock shows its saved figures as placeholders, because leaving a
  // field blank keeps exactly that figure.
  const refresh = (event) => {
    const ticker = tickerOf(row);
    const held = saved[ticker];
    hint.hidden = ticker === '';
    hint.textContent = held
      ? t('holdings.heldHint', { shares: shareText(held.shares) })
      : t('holdings.newHint');
    fieldOf(row, 'shares').placeholder = held?.shares ?? t('form.required');
    fieldOf(row, 'perShare').placeholder = held?.perShare ?? t('form.optional');
    fieldOf(row, 'total').placeholder = held?.total ?? t('form.required');
    fieldOf(row, 'unrealized').placeholder = held?.unrealized ?? t('form.optional');

    const field = event?.target.name;
    const checks = unsettled(row, field);
    const recheck = CHECK_FIELDS.figures.includes(field) && figuresOff(row);
    showChecks(row, recheck ? [...checks, 'figures'] : checks);
  };

  const row = h('li', {
    class: 'holding',
    'data-checks': (entry.checks ?? []).join(' '),
    onInput: refresh,
  },
    h('div', { class: 'holding-head' },
      tickerInput(entry.ticker),
      removeButton(() => onRemove(row))),
    hint,
    checkedButton(() => {
      row.dataset.checks = '';
      refresh();
      onChecked();
    }),
    h('div', { class: 'holding-fields' },
      holdingField('shares', t('holdings.shares'), {
        min: '0', inputmode: 'decimal', value: entry.shares ?? '',
      }),
      holdingField('perShare', t('holdings.perShare'), {
        min: '0', inputmode: 'decimal', value: entry.perShare ?? '',
      }),
      holdingField('total', t('holdings.total'), {
        min: '0', inputmode: 'decimal', value: entry.total ?? '',
      }),
      // No inputmode here, because the decimal keypad on iPhones has no minus key.
      holdingField('unrealized', t('holdings.amount'), { value: entry.unrealized ?? '' })));
  refresh();
  return row;
}

function savedHoldings() {
  const held = state.summary.stocks.filter((stock) => stock.fromHolding);
  return Object.fromEntries(held.map((stock) => [
    stock.ticker,
    {
      shares: stock.sharesHeld,
      total: stock.totalCost,
      price: stock.price,
      outdated: stock.outdated,
      perShare: costPerShare(stock),
      unrealized: stock.unrealizedUsd ?? undefined,
    },
  ]));
}

// One line per stock, so the viewer can see what a save replaces before it does.
function changeLine(row, held) {
  const {
    ticker, shares, total_cost_usd: total, current_price_usd: price,
  } = row;
  if (!held) {
    return t('holdings.newLine', {
      ticker, shares: shareText(shares), cost: exactMoney(total),
    });
  }

  const current = price ?? held.price;
  const result = current === null ? undefined : Number((current * shares - total).toFixed(10));
  const resultText = (value) => (value === undefined ? '—' : signedExact(value));
  const changes = [
    shares !== held.shares && t('holdings.sharesChange', { from: held.shares, to: shares }),
    total !== held.total && t('holdings.costChange', {
      from: exactMoney(held.total), to: exactMoney(total),
    }),
    result !== held.unrealized && t('holdings.resultChange', {
      from: resultText(held.unrealized), to: resultText(result),
    }),
  ].filter(Boolean);

  return `${ticker}: ${changes.join(' · ') || t('holdings.noChange')}`;
}

function holdingsForm() {
  const saved = savedHoldings();

  const saveDraft = () => {
    state.holdingDraft = [...list.children].map(holdingEntry);
    showWaiting(list, save, t('holdings.save'));
  };

  const note = h('p', {
    class: 'row-warning holding-note',
    role: 'status',
    hidden: !state.holdingNote,
  }, state.holdingNote);

  const show = (text) => {
    state.holdingNote = text;
    note.textContent = text;
    note.hidden = !text;
  };

  const removeRow = (row) => {
    row.remove();
    if (list.children.length === 0) list.append(newRow({}));
    show('');
    saveDraft();
  };

  const newRow = (entry) => holdingRow(saved, entry, removeRow, saveDraft);
  const start = state.holdingDraft.length > 0 ? state.holdingDraft : [{}];
  const list = h('ul', {}, start.map(newRow));
  const save = h('button', { class: 'capsule wide', type: 'submit' });

  const addRow = () => {
    const row = newRow({});
    list.append(row);
    row.querySelector('input').focus();
    saveDraft();
  };

  const markProblems = (problems) => {
    const rows = [...list.children];
    problems.forEach(({ index, message }) => markRow(rows[index], message));
    if (problems.length > 0) rows[problems[0].index].scrollIntoView({ block: 'center' });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!readyToSave(list)) return;

    const entries = [...list.children].map(holdingEntry);
    const { rows, errors, problems } = readHoldings(entries, saved);

    // Shown in place, because rendering again would throw away what was typed.
    if (errors.length > 0) {
      show(t('holdings.failed', { errors: listErrors(errors) }));
      markProblems(problems);
      return;
    }
    // Left alone, the figures are as of the moment they're saved.
    const takenAt = state.holdingAsOf
      ? holdingsTakenAt(state.holdingAsOf, Date.now())
      : new Date().toISOString();
    if (Date.parse(takenAt) > Date.now()) {
      show(t('holdings.failed', { errors: t('holdings.futureAsOf') }));
      return;
    }
    show('');

    const found = await whileChecking(save, () => lookUpNewTickers(rows));
    showWaiting(list, save, t('holdings.save'));
    if (!confirmTickers(found)) {
      markTickers([...list.children], found);
      return;
    }

    const lines = rows.map((row) => changeLine(row, saved[row.ticker]));
    if (confirm(`${t('holdings.confirm')}\n\n${lines.join('\n')}${unrealizedCheck(entries)}`)) {
      run(() => state.store.saveHoldings(rows, takenAt), () => {
        state.holdingDraft = [];
        state.holdingAsOf = '';
        return t('holdings.saved', { count: rows.length });
      });
    }
  };

  showWaiting(list, save, t('holdings.save'));

  return h('form', { class: 'stack', onSubmit: submit, onInput: saveDraft },
    section(null, h('div', { class: 'card' }, imagePicker(show, useHoldingImages)),
      t('holdingImage.hint')),
    section(null, h('div', { class: 'card' },
      note,
      list,
      h('button', { class: 'row row-button action', type: 'button', onClick: addRow }, t('holdings.add'))),
    t('holdings.footer')),
    section(null, h('div', { class: 'card' },
      formRow(t('holdings.asOf'), h('input', {
        type: 'datetime-local',
        step: '1',
        value: state.holdingAsOf || bangkokNowForInput(),
        onInput: (event) => {
          state.holdingAsOf = event.target.value;
        },
      }))), t('holdings.asOfHint')),
    save);
}

function passwordForm() {
  const submit = async (event) => {
    event.preventDefault();
    const password = new FormData(event.target).get('password');
    const { error } = await state.client.auth.updateUser({ password });
    if (error) setNotice('bad', describeError(error));
    else setNotice('good', t('password.saved'));
    render();
  };

  return section(t('password.title'), h('form', { class: 'card', onSubmit: submit },
    formRow(t('password.new'), h('input', {
      name: 'password',
      type: 'password',
      autocomplete: 'new-password',
      minlength: 12,
      required: true,
      placeholder: t('password.hint'),
    })),
    h('button', { class: 'row row-button action', type: 'submit' }, t('password.save'))));
}

function portfolioList() {
  return section(t('portfolio.title'), h('div', { class: 'card' },
    state.portfolios.map((item) => h('div', { class: 'row' },
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title' }, item.name),
        h('span', { class: 'row-subtitle' }, [
          item.is_main && t('portfolio.main'),
          item.id === state.portfolioId && t('portfolio.showing'),
        ].filter(Boolean).join(' · '))),
      h('button', {
        class: 'text-button',
        type: 'button',
        onClick: () => renamePortfolio(item),
      }, t('portfolio.rename')))),
    h('button', { class: 'row row-button action', type: 'button', onClick: addPortfolio },
      t('portfolio.add'))),
  t('portfolio.footer'));
}

// Analysis. Figures come from the company's own filings through the server, and a
// figure that wasn't reported shows as not found instead of being guessed.

const currentAnalysis = () => ANALYSES.find((item) => item.id === state.analysisMethod);

function keptData(source, ticker) {
  if (isDemo) return null;
  try {
    const kept = JSON.parse(localStorage.getItem(`${FUNDAMENTALS_KEY}${source}:${ticker}`));
    return kept && Date.now() - Date.parse(kept.data.fetchedAt) < ANALYSIS_SOURCES[source].kept ? kept.data : null;
  } catch {
    return null;
  }
}

function keepData(source, ticker, data) {
  if (isDemo || !data.fetchedAt) return;
  try {
    localStorage.setItem(`${FUNDAMENTALS_KEY}${source}:${ticker}`, JSON.stringify({ data }));
  } catch {
    // A full or blocked storage only means asking the server again next time.
  }
}

// Fetches what the chosen method reads, keeping what's already here for the same stock
// so switching methods doesn't ask again.
async function startAnalysis(typed, fresh = false) {
  const ticker = typed.trim().toUpperCase();
  state.analysisTicker = ticker;
  if (!ANALYSIS_TICKER.test(ticker)) {
    setNotice('bad', t('analysis.badTicker'));
    render();
    return;
  }
  const known = state.analysis?.ticker === ticker && !fresh ? state.analysis.data : {};
  const analysis = { ticker, data: { ...known } };
  const wanted = sourcesOf(currentAnalysis()).filter((source) => !analysis.data[source]);
  state.analysis = analysis;
  state.analyzing = true;
  render();
  await Promise.all(wanted.map(async (source) => {
    try {
      const data = (!fresh && keptData(source, ticker)) || await ANALYSIS_SOURCES[source].fetch(ticker);
      if (data?.error) throw new Error(data.error);
      keepData(source, ticker, data);
      analysis.data[source] = data;
    } catch (error) {
      analysis.error = describeError(error);
    }
  }));
  if (state.analysis !== analysis) return;
  state.analyzing = false;
  if (state.view === 'analyze') render();
}

function openAnalysis(ticker) {
  goTo('analyze');
  startAnalysis(ticker);
}

// Prices worked out from bars, such as averages, need no more than cents.
const barPrice = (value) => `$${value.toFixed(2)}`;
const percentText = (value) => `${(value * 100).toFixed(1)}%`;
// Reported per-share figures are shown with every digit they came with.
const perShareText = (value) => `$${value.toLocaleString('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
})}`;
const yearOf = (end) => end.slice(0, 4);
const scoreText = (score) => score.toFixed(1);
const scoreTone = (score) => (score >= 7 ? 'good' : score >= 4 ? 'fair' : 'poor');

function analysisForm() {
  const input = h('input', {
    name: 'ticker',
    value: state.analysisTicker,
    placeholder: 'KO',
    autocapitalize: 'characters',
    autocomplete: 'off',
    spellcheck: 'false',
    enterkeyhint: 'go',
    onInput: (event) => {
      state.analysisTicker = event.target.value;
    },
  });
  const held = state.summary.stocks
    .filter((stock) => stock.status === 'holding')
    .map((stock) => stock.ticker);

  return h('form', {
    class: 'stack analysis-form',
    onSubmit: (event) => {
      event.preventDefault();
      startAnalysis(input.value);
    },
  },
  h('div', { class: 'card' }, formRow(t('analysis.ticker'), input)),
  held.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('analysis.held') },
    held.map((ticker) => h('button', {
      class: 'chip',
      type: 'button',
      'aria-pressed': ticker === state.analysis?.ticker ? 'true' : 'false',
      onClick: () => startAnalysis(ticker),
    }, ticker))),
  h('button', { class: 'capsule wide', type: 'submit', disabled: state.analyzing },
    state.analyzing ? t('analysis.loading') : t('analysis.run')));
}

function scoreRing(total) {
  const radius = 42;
  const length = 2 * Math.PI * radius;
  const filled = total === null ? 0 : (total / 10) * length;
  return svg('svg', {
    class: `score-ring ${total === null ? 'none' : scoreTone(total)}`,
    viewBox: '0 0 100 100',
    'aria-hidden': 'true',
  },
  svg('circle', { class: 'ring-track', cx: 50, cy: 50, r: radius }),
  svg('circle', {
    class: 'ring-fill',
    cx: 50,
    cy: 50,
    r: radius,
    'stroke-dasharray': `${filled} ${length}`,
    transform: 'rotate(-90 50 50)',
  }),
  svg('text', { class: 'ring-score', x: 50, y: 52 }, total === null ? '–' : scoreText(total)),
  svg('text', { class: 'ring-out-of', x: 50, y: 70 }, '/10'));
}

function scoreCard(result) {
  const { total } = result;
  const checklist = Boolean(result.checks);
  const all = checklist ? result.checks.length : result.factors.length;
  const used = checklist ? result.known : result.used;
  const tooFew = checklist
    ? t('analysis.checksMissing', { passed: result.passed, known: used, all })
    : t('analysis.tooFew', { used, all, fewest: result.fewest });
  const verdict = total === null ? tooFew : t(`analysis.verdict.${state.analysisMethod}.${scoreTone(total)}`);
  return h('div', { class: 'card score-card' },
    scoreRing(total),
    h('div', { class: 'score-text' },
      h('span', { class: 'tile-label' }, t('analysis.total')),
      h('span', { class: 'score-verdict' }, verdict),
      h('span', { class: 'row-subtitle' }, checklist
        ? t('analysis.passed', { passed: result.passed, known: used })
        : t('analysis.used', { used, all }))));
}

function safetyReason(factor) {
  const parts = factor.readings.map((reading) => {
    if (reading.loss) return t(`analysis.safety.${reading.kind}Loss`);
    return t(`analysis.safety.${reading.kind}`, { percent: percentText(reading.ratio) });
  });
  return `${parts.join(' · ')} → ${t(`analysis.band.${factor.band}`)}`;
}

function millerReason(factor, price) {
  switch (factor.id) {
    case 'yield':
      return t('analysis.yield.reason', {
        dps: perShareText(factor.dps), year: yearOf(factor.end), price: priceText(price), percent: percentText(factor.value),
      });
    case 'growth':
      return t('analysis.growth.reason', {
        from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years, percent: percentText(factor.value),
      });
    case 'yieldGrowth':
      return t('analysis.yieldGrowth.reason', {
        percent: percentText(factor.value), target: percentText(MILLER.yieldGrowth[1]),
      });
    case 'safety':
      return safetyReason(factor);
    case 'debt':
      if (factor.negativeEquity) return t('analysis.debt.negative');
      return t(factor.kind === 'noncurrent' ? 'analysis.debt.noncurrent' : 'analysis.debt.reason', {
        ratio: factor.value.toFixed(2), date: factor.end,
      });
    case 'consistency':
      return t('analysis.consistency.reason', {
        good: factor.good, years: factor.years, cuts: factor.cuts, losses: factor.losses,
      });
    default:
      return '';
  }
}

function buffettReason(factor, price) {
  switch (factor.id) {
    case 'roe':
      if (factor.negativeEquity) return t('analysis.debt.negative');
      return t('analysis.roe.reason', {
        percent: percentText(factor.value), years: factor.years, above: factor.above,
        lowest: percentText(factor.lowest), target: percentText(BUFFETT.roeGood),
      });
    case 'stability':
      return t('analysis.stability.reason', { good: factor.good, years: factor.years, losses: factor.losses });
    case 'epsGrowth':
      if (factor.loss) {
        return t('analysis.epsGrowth.loss', { from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years });
      }
      return t('analysis.epsGrowth.reason', {
        from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years, percent: percentText(factor.value),
      });
    case 'netMargin':
      return t('analysis.netMargin.reason', { percent: percentText(factor.value), years: factor.years });
    case 'debt':
      if (factor.loss) return t('analysis.debtYears.loss');
      return t(factor.kind === 'noncurrent' ? 'analysis.debtYears.noncurrent' : 'analysis.debtYears.reason', {
        years: factor.value.toFixed(1), date: factor.end,
      });
    case 'capex':
      if (factor.loss) return t('analysis.capex.loss', { years: factor.years });
      return t('analysis.capex.reason', { percent: percentText(factor.value), years: factor.years });
    case 'buyback':
      return t(factor.value <= 0 ? 'analysis.buyback.fell' : 'analysis.buyback.rose', {
        percent: percentText(Math.abs(factor.value)), years: factor.years,
      });
    case 'price':
      if (factor.loss) return t('analysis.price.loss');
      return t('analysis.price.reason', {
        eps: perShareText(factor.eps), price: priceText(price), percent: percentText(factor.value),
        pe: (1 / factor.value).toFixed(1),
      });
    default:
      return '';
  }
}

function factorRow(method, factor, price) {
  const meter = h('span', { class: `meter-fill ${factor.score === null ? '' : scoreTone(factor.score)}` });
  meter.style.width = `${((factor.score ?? 0) / 10) * 100}%`;
  return h('li', { class: 'row factor-row' },
    h('div', { class: 'row-main' },
      h('span', { class: 'row-title' }, t(`analysis.factor.${factor.id}`)),
      h('span', { class: 'meter', 'aria-hidden': 'true' }, meter),
      h('span', { class: `row-subtitle${factor.score === null ? ' missing' : ''}` },
        factor.score === null ? t('analysis.notFound') : method.reason(factor, price))),
    h('span', { class: 'row-amount factor-score' },
      factor.score === null ? '–' : scoreText(factor.score), h('small', {}, '/10')));
}

// Bars of a per-share figure each fiscal year, with a ratio written under each bar
// in the colour of its band. A negative figure hangs below the zero line.
function barChart({
  items, label, note, legend, title = t(`analysis.chart.${state.analysisMethod}.title`),
}) {
  const shown = items.slice(-CHART_YEARS);
  if (shown.length === 0) return h('div', { class: 'card card-note' }, t('analysis.notFound'));

  const width = 360;
  const height = 230;
  const top = 26;
  const bottom = 158;
  const slot = width / shown.length;
  const barWidth = Math.min(28, slot * 0.6);
  const highest = Math.max(...shown.map((item) => item.value), 0);
  const lowest = Math.min(...shown.map((item) => item.value), 0);
  const span = Math.max(highest - lowest, 0.0001);
  const yOf = (value) => top + ((highest - value) / span) * (bottom - top);
  const zero = yOf(0);

  const chart = svg('svg', {
    class: 'dividend-chart',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': shown.map((item) => `${yearOf(item.end)}: ${item.value}, ${item.note}`).join('; '),
  },
  svg('line', { class: 'chart-base', x1: 0, x2: width, y1: zero, y2: zero }),
  shown.map((item, index) => {
    const x = slot * index + slot / 2;
    const y = yOf(item.value);
    const barTop = Math.min(y, zero);
    return svg('g', {},
      svg('rect', {
        class: `chart-bar ${item.band ?? 'unknown'}`,
        x: x - barWidth / 2,
        y: barTop,
        width: barWidth,
        height: Math.max(Math.abs(zero - y), 1),
        rx: 4,
      }),
      svg('text', { class: 'chart-value', x, y: item.value >= 0 ? y - 6 : y + 12 }, item.value.toFixed(2)),
      svg('text', { class: 'chart-year', x, y: bottom + 28 }, item.tag ?? `'${yearOf(item.end).slice(2)}`),
      svg('text', { class: `chart-payout ${item.band ?? 'unknown'}`, x, y: bottom + 46 }, item.short));
  }),
  svg('text', { class: 'chart-axis', x: 0, y: height - 6 }, label));

  return section(title, h('div', { class: 'card chart-card' },
    chart,
    h('ul', { class: 'legend' }, legend.map(({ band, text }) => h('li', {},
      h('span', { class: `swatch ${band}`, 'aria-hidden': 'true' }), text)))), note);
}

function lynchReason(factor, price) {
  switch (factor.id) {
    case 'lynchValue':
      if (factor.loss) return t('analysis.lynchValue.loss');
      return [
        t(factor.dividendYield === null ? 'analysis.lynchValue.noDividend' : 'analysis.lynchValue.reason', {
          growth: percentText(factor.growth),
          yield: factor.dividendYield === null ? '' : percentText(factor.dividendYield),
          pe: factor.pe.toFixed(1),
          value: factor.value.toFixed(2),
        }),
        factor.capped && t('analysis.lynchValue.capped', { limit: percentText(LYNCH.tooFast) }),
      ].filter(Boolean).join(' · ');
    case 'lynchGrowth':
      if (factor.loss) {
        return t('analysis.epsGrowth.loss', { from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years });
      }
      return [
        t('analysis.epsGrowth.reason', {
          from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years, percent: percentText(factor.value),
        }),
        factor.tooFast && t('analysis.lynchGrowth.tooFast', { limit: percentText(LYNCH.tooFast) }),
      ].filter(Boolean).join(' · ');
    case 'debt':
      return millerReason(factor, price);
    case 'netCash':
      return t('analysis.netCash.reason', {
        perShare: `$${Math.abs(factor.perShare).toFixed(2)}`,
        sign: factor.perShare < 0 ? '−' : '',
        percent: percentText(factor.value),
        date: factor.end,
      });
    case 'inventory':
      return t('analysis.inventory.reason', {
        inventory: percentText(factor.inventoryGrowth), sales: percentText(factor.salesGrowth), year: yearOf(factor.end),
      });
    case 'buyback':
      return buffettReason(factor, price);
    default:
      return '';
  }
}

function lynchChart(result) {
  const bands = { fast: percentText(LYNCH.fastFrom), slow: percentText(LYNCH.slowBelow) };
  return barChart({
    items: result.growth.map((item) => ({
      end: item.end,
      value: item.eps,
      band: item.band,
      short: item.growth === null ? '–' : `${item.growth > 0 ? '+' : ''}${Math.round(item.growth * 100)}%`,
      note: item.growth === null ? t('analysis.notFound') : percentText(item.growth),
    })),
    label: t('analysis.chart.growthAxis'),
    note: t('analysis.chart.growthNote'),
    legend: ['safe', 'watch', 'risky', 'unknown'].map((band) => ({ band, text: t(`analysis.growthLegend.${band}`, bands) })),
  });
}

// A candlestick chart of price bars with moving averages, a volume panel and a
// relative strength panel. Stages can shade the price panel, and levels, boxes and
// markers can be drawn on it. Each panel prints its own scale, so nothing depends
// on colour alone.
function candleChart({
  bars, from, averages = [], stages = null, rs, rsZero = false, levels = [], boxes = [], markers = [],
}) {
  const shown = bars.slice(from);
  if (shown.length === 0) return h('div', { class: 'card card-note' }, t('analysis.notFound'));
  const width = 720;
  const right = 52;
  const priceTop = 18;
  const priceBottom = 300;
  const volumeTop = 312;
  const volumeBottom = 372;
  const rsTop = 384;
  const rsBottom = 444;
  const height = 468;
  const slot = (width - right) / shown.length;
  const xOf = (i) => (i - from) * slot + slot / 2;
  const at = (values) => values.slice(from);

  const prices = [
    ...shown.flatMap((bar) => [bar.high, bar.low]),
    ...averages.flatMap((line) => at(line.values).filter((value) => value !== null)),
    ...levels.map((level) => level.price),
  ];
  const top = Math.max(...prices);
  const bottom = Math.min(...prices);
  const pad = (top - bottom) * 0.04 || 1;
  const yOf = (price) => priceTop + ((top + pad - price) / (top - bottom + 2 * pad)) * (priceBottom - priceTop);
  const topVolume = Math.max(...shown.map((bar) => bar.volume), 1);
  const rsShown = at(rs);
  const rsKnown = rsShown.filter((value) => value !== null);
  const rsHigh = Math.max(...rsKnown, rsZero ? 0 : -Infinity);
  const rsLow = Math.min(...rsKnown, rsZero ? 0 : Infinity);
  const rsY = (value) => rsTop + ((rsHigh - value) / ((rsHigh - rsLow) || 1)) * (rsBottom - rsTop);
  const path = (values, yFn) => values.map((value, i) => (value === null ? null : [xOf(i + from), yFn(value)]))
    .reduce((text, point, i, all) => {
      if (!point) return text;
      return `${text}${all[i - 1] ? 'L' : 'M'}${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
    }, '');

  const shading = [];
  if (stages) {
    let run = null;
    at(stages).forEach((item, i) => {
      const stage = item?.stage ?? null;
      if (!run || run.stage !== stage) {
        run = { stage, start: i, end: i, sub: item?.sub };
        shading.push(run);
      } else {
        run.end = i;
      }
    });
  }

  const months = [];
  shown.forEach((bar, i) => {
    const month = bar.date.slice(0, 7);
    if (i > 0 && month !== shown[i - 1].date.slice(0, 7) && Number(month.slice(5)) % 3 === 1) {
      months.push({ i, label: formats.month.format(new Date(`${month}-01T00:00:00Z`)) });
    }
  });
  const priceTicks = [0, 0.25, 0.5, 0.75, 1].map((share) => bottom + (top - bottom) * share);

  const chart = svg('svg', {
    class: 'candle-chart',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': t('analysis.candles.label', {
      from: shown[0].date, to: shown.at(-1).date, close: priceText(shown.at(-1).close),
    }),
  },
  shading.filter((run) => run.stage).map((run) => svg('g', {},
    svg('rect', {
      class: `stage-shade stage-${run.stage}`,
      x: run.start * slot,
      y: priceTop,
      width: (run.end - run.start + 1) * slot,
      height: priceBottom - priceTop,
    }),
    (run.end - run.start) * slot > 26 && svg('text', {
      class: `stage-label stage-${run.stage}`, x: run.start * slot + 4, y: priceTop + 12,
    }, t('analysis.stageShort', { stage: run.stage })))),
  priceTicks.map((price) => svg('g', {},
    svg('line', { class: 'grid', x1: 0, x2: width - right, y1: yOf(price), y2: yOf(price) }),
    svg('text', { class: 'axis-label', x: width - right + 4, y: yOf(price) + 3 }, price.toFixed(2)))),
  boxes.map((box) => svg('g', {},
    svg('rect', {
      class: 'vcp-box',
      x: xOf(box.from) - slot / 2,
      y: yOf(box.high),
      width: (box.to - box.from + 1) * slot,
      height: Math.max(yOf(box.low) - yOf(box.high), 1),
    }),
    svg('text', { class: 'vcp-label', x: xOf(box.from), y: yOf(box.low) + 11 }, box.label))),
  shown.map((bar, i) => {
    const x = xOf(i + from);
    const rising = bar.close >= bar.open;
    return svg('g', { class: rising ? 'candle up' : 'candle down' },
      svg('line', { x1: x, x2: x, y1: yOf(bar.high), y2: yOf(bar.low) }),
      svg('rect', {
        x: x - Math.max(slot * 0.35, 0.4),
        y: yOf(Math.max(bar.open, bar.close)),
        width: Math.max(slot * 0.7, 0.8),
        height: Math.max(Math.abs(yOf(bar.open) - yOf(bar.close)), 0.6),
      }));
  }),
  averages.map((line) => svg('path', { class: `average ${line.id}`, d: path(at(line.values), yOf) })),
  levels.map((level) => svg('g', {},
    svg('line', {
      class: `level ${level.kind}`, x1: 0, x2: width - right, y1: yOf(level.price), y2: yOf(level.price),
    }),
    svg('text', {
      class: `level-label ${level.kind}`, x: width - right - 4, y: yOf(level.price) - 3, 'text-anchor': 'end',
    }, level.label))),
  markers.map((marker) => svg('g', {},
    svg('path', {
      class: `marker ${marker.kind}`,
      d: `M${xOf(marker.at)} ${yOf(marker.price) + 6}l-6 10h12z`,
    }),
    svg('text', { class: `marker-label ${marker.kind}`, x: xOf(marker.at), y: yOf(marker.price) + 28 }, marker.label))),
  svg('text', { class: 'panel-label', x: 4, y: volumeTop + 10 }, t('analysis.candles.volume')),
  shown.map((bar, i) => {
    const barHeight = (bar.volume / topVolume) * (volumeBottom - volumeTop - 12);
    return svg('rect', {
      class: `volume ${bar.close >= bar.open ? 'up' : 'down'}`,
      x: xOf(i + from) - Math.max(slot * 0.35, 0.4),
      y: volumeBottom - barHeight,
      width: Math.max(slot * 0.7, 0.8),
      height: barHeight,
    });
  }),
  svg('text', { class: 'panel-label', x: 4, y: rsTop + 10 }, t(rsZero ? 'analysis.candles.mansfield' : 'analysis.candles.rs')),
  rsZero && rsKnown.length > 0 && svg('line', {
    class: 'grid zero', x1: 0, x2: width - right, y1: rsY(0), y2: rsY(0),
  }),
  rsKnown.length > 0
    ? svg('path', { class: 'rs-line', d: path(rsShown, rsY) })
    : svg('text', { class: 'axis-label', x: (width - right) / 2, y: (rsTop + rsBottom) / 2 }, t('analysis.notFound')),
  months.map(({ i, label }) => svg('g', {},
    svg('line', { class: 'grid', x1: i * slot, x2: i * slot, y1: priceTop, y2: rsBottom }),
    svg('text', { class: 'axis-label month', x: i * slot + 2, y: height - 8 }, label))),
  svg('text', { class: 'axis-label last', x: width - right + 4, y: yOf(shown.at(-1).close) + 3 },
    shown.at(-1).close.toFixed(2)));
  // Wider than a phone, so it scrolls sideways and opens on the latest bars.
  return h('div', { class: 'chart-scroll', 'data-scroll-end': 'true' }, chart);
}

function chartLegend(items) {
  return h('ul', { class: 'legend' }, items.map(({ kind, text }) => h('li', {},
    h('span', { class: `swatch ${kind}`, 'aria-hidden': 'true' }), text)));
}

function weinsteinReason(factor) {
  switch (factor.id) {
    case 'stage':
      return t(`analysis.stage.${factor.stage}${factor.sub}`, { weeks: factor.weeks, slope: percentText(factor.slope) });
    case 'stagePrice':
      return t(factor.value >= 0 ? 'analysis.stagePrice.above' : 'analysis.stagePrice.below', {
        close: barPrice(factor.close), average: barPrice(factor.average), percent: percentText(Math.abs(factor.value)),
      });
    case 'stageVolume':
      return t('analysis.stageVolume.reason', {
        ratio: factor.value.toFixed(2), up: factor.upWeeks, down: factor.downWeeks, latest: factor.latest.toFixed(1),
      });
    case 'stageRs':
      return t(factor.value >= 0 ? 'analysis.stageRs.strong' : 'analysis.stageRs.weak', {
        value: percentText(factor.value),
        trend: factor.rising === null ? '' : t(factor.rising ? 'analysis.stageRs.rising' : 'analysis.stageRs.falling'),
      });
    default:
      return '';
  }
}

function weinsteinSummary(result) {
  if (!result.current) return t('analysis.stageNow.none');
  return t('analysis.stageNow', { stage: `${result.current.stage}${result.current.sub}` });
}

function weinsteinChart(result, data) {
  return section(t('analysis.chart.weinstein.title'), h('div', { class: 'card chart-card' },
    candleChart({
      bars: data.bars,
      from: result.chart.from,
      averages: result.chart.averages,
      stages: result.chart.stages,
      rs: result.chart.rs,
      rsZero: true,
    }),
    chartLegend([
      { kind: 'ma30', text: t('analysis.legend.ma30') },
      ...[1, 2, 3, 4].map((stage) => ({ kind: `stage-${stage}`, text: t(`analysis.stageName.${stage}`) })),
    ])), t('analysis.chart.weinstein.note'));
}

function minerviniReason(check) {
  const v = check;
  switch (check.id) {
    case 'tt1':
      return t('analysis.tt1.reason', { close: barPrice(v.close), ma150: barPrice(v.ma150), ma200: barPrice(v.ma200) });
    case 'tt2':
      return t('analysis.tt2.reason', { ma150: barPrice(v.ma150), ma200: barPrice(v.ma200) });
    case 'tt3':
      return t('analysis.tt3.reason', { now: barPrice(v.ma200), before: barPrice(v.ma200Before) });
    case 'tt4':
      return t('analysis.tt4.reason', { ma50: barPrice(v.ma50), ma150: barPrice(v.ma150), ma200: barPrice(v.ma200) });
    case 'tt5':
      return t('analysis.tt5.reason', { close: barPrice(v.close), ma50: barPrice(v.ma50) });
    case 'tt6':
      return t('analysis.tt6.reason', { low: barPrice(v.low), percent: percentText(v.above) });
    case 'tt7':
      return t('analysis.tt7.reason', { high: barPrice(v.high), percent: percentText(v.below) });
    case 'tt8':
      return t('analysis.tt8.reason', {
        trend: t(v.rsRising ? 'analysis.stageRs.rising' : 'analysis.stageRs.falling'),
        stock: percentText(v.stockYear),
        index: percentText(v.indexYear),
      });
    case 'vcp': {
      const base = v.base;
      if (!base || base.tooShort) return t('analysis.vcp.noBase');
      if (base.contractions.length === 0) return t('analysis.vcp.noPullback');
      const depths = base.contractions.map((item) => percentText(item.depth)).join(' → ');
      return t(v.pass ? 'analysis.vcp.pass' : 'analysis.vcp.fail', {
        depths,
        count: base.contractions.length,
        dry: base.dryUp === null ? '–' : percentText(base.dryUp),
      });
    }
    case 'breakout':
      if (v.pivot === null) return t('analysis.breakout.noPivot');
      if (!v.breakout) return t('analysis.breakout.waiting', { pivot: barPrice(v.pivot) });
      return t('analysis.breakout.pass', { date: v.breakout.date, volume: v.breakout.volume.toFixed(1) });
    default:
      return '';
  }
}

function checkRow(check) {
  const mark = check.pass === null ? '–' : check.pass ? '✓' : '✗';
  return h('li', { class: 'row factor-row' },
    h('span', {
      class: `check-mark ${check.pass === null ? 'unknown' : check.pass ? 'good' : 'poor'}`,
      'aria-label': t(check.pass === null ? 'analysis.notFound' : check.pass ? 'analysis.check.pass' : 'analysis.check.fail'),
    }, mark),
    h('div', { class: 'row-main' },
      h('span', { class: 'row-title' }, t(`analysis.check.${check.id}`)),
      h('span', { class: `row-subtitle${check.pass === null ? ' missing' : ''}` },
        check.pass === null ? t('analysis.notFound') : minerviniReason(check))),
    h('span', { class: 'row-amount factor-score' }, check.pass ? '1' : '0', h('small', {}, '/1')));
}

function buyPlan(result) {
  const { buy } = result;
  if (!buy) {
    return h('div', { class: 'card card-note' },
      h('strong', {}, t('analysis.buy.none')),
      h('ul', { class: 'wait-list' }, result.waitFor.map((id) => h('li', {}, t(`analysis.wait.${id}`)))));
  }
  const rows = [
    [t('analysis.buy.pivot'), barPrice(buy.pivot)],
    [t('analysis.buy.range'), `${barPrice(buy.pivot)} – ${barPrice(buy.upTo)}`],
    [t('analysis.buy.stop'), `${barPrice(buy.stop)} (${t('analysis.buy.risk', { percent: percentText(buy.risk) })})`],
  ];
  return h('div', { class: 'card' },
    h('p', { class: `buy-state ${buy.state}` }, t(`analysis.buy.${buy.state}`, {
      volume: buy.neededVolume === null ? '–' : Math.round(buy.neededVolume).toLocaleString('en-US'),
      pivot: barPrice(buy.pivot),
    })),
    rows.map(([label, value]) => h('div', { class: 'row' },
      h('span', { class: 'row-main' }, label), h('span', { class: 'row-amount' }, value))),
    result.waitFor.length > 0 && h('div', { class: 'card-note' },
      h('strong', {}, t('analysis.buy.alsoWait')),
      h('ul', { class: 'wait-list' }, result.waitFor.map((id) => h('li', {}, t(`analysis.wait.${id}`))))));
}

function minerviniChart(result, data) {
  const { base, buy, breakout } = result;
  const contractionsShown = base?.contractions ?? [];
  return section(t('analysis.chart.minervini.title'), h('div', { class: 'card chart-card' },
    candleChart({
      bars: data.bars,
      from: result.chart.from,
      averages: result.chart.averages,
      rs: result.chart.rs,
      boxes: contractionsShown.map((item) => ({
        from: item.highAt, to: item.lowAt, high: item.high, low: item.low, label: `−${Math.round(item.depth * 100)}%`,
      })),
      levels: [
        base?.pivot && { price: base.pivot, kind: 'pivot', label: t('analysis.level.pivot', { price: barPrice(base.pivot) }) },
        buy && { price: buy.stop, kind: 'stop', label: t('analysis.level.stop', { price: barPrice(buy.stop) }) },
      ].filter(Boolean),
      markers: breakout ? [{
        at: breakout.at, price: data.bars[breakout.at].low, kind: 'buy', label: t('analysis.level.buy'),
      }] : [],
    }),
    chartLegend([
      { kind: 'ma50', text: t('analysis.legend.ma50') },
      { kind: 'ma150', text: t('analysis.legend.ma150') },
      { kind: 'ma200', text: t('analysis.legend.ma200') },
      { kind: 'vcp', text: t('analysis.legend.vcp') },
      { kind: 'pivot', text: t('analysis.legend.pivot') },
      { kind: 'stop', text: t('analysis.legend.stop') },
    ])), t('analysis.chart.minervini.note'));
}

function canslimReason(factor) {
  switch (factor.id) {
    case 'canC': {
      if (factor.epsGrowth === null) {
        return t(factor.turnedProfit ? 'analysis.canC.turned' : 'analysis.canC.loss', {
          eps: perShareText(factor.eps), end: factor.end,
        });
      }
      return [
        t('analysis.canC.reason', {
          eps: perShareText(factor.eps), end: factor.end, percent: percentText(factor.epsGrowth),
        }),
        factor.revenueGrowth !== null && t('analysis.canC.sales', { percent: percentText(factor.revenueGrowth) }),
        factor.accelerating !== null && t(factor.accelerating ? 'analysis.canC.faster' : 'analysis.canC.slower'),
      ].filter(Boolean).join(' · ');
    }
    case 'canA':
      return [
        factor.loss
          ? t('analysis.epsGrowth.loss', { from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years })
          : t('analysis.epsGrowth.reason', {
            from: perShareText(factor.from), to: perShareText(factor.to), years: factor.years, percent: percentText(factor.value),
          }),
        factor.falls > 0 && t('analysis.canA.falls', { falls: factor.falls }),
        t(factor.roe === null ? 'analysis.canA.noRoe' : 'analysis.canA.roe', {
          roe: factor.roe === null ? '' : percentText(factor.roe), floor: percentText(CANSLIM.roeFloor),
        }),
      ].filter(Boolean).join(' · ');
    case 'canN':
      return t('analysis.canN.reason', { close: barPrice(factor.close), high: barPrice(factor.high), percent: percentText(factor.below) });
    case 'canS':
      return t('analysis.canS.reason', { ratio: factor.value.toFixed(2), up: factor.upDays, down: factor.downDays });
    case 'canL':
      return t('analysis.canL.reason', { stock: percentText(factor.stock), market: percentText(factor.market) });
    case 'canM':
      return t(`analysis.canM.${factor.state}`, {
        close: factor.close.toFixed(2), ma50: factor.ma50.toFixed(2), ma200: factor.ma200.toFixed(2), date: factor.date,
      });
    default:
      return '';
  }
}

function canslimChart(result, data) {
  const bands = { fast: '25%' };
  const quarterly = barChart({
    items: result.quarters.map((item) => ({
      end: item.end,
      tag: `${item.end.slice(2, 4)}/${item.end.slice(5, 7)}`,
      value: item.eps,
      band: item.epsGrowth === null ? (item.turnedProfit ? 'safe' : item.eps <= 0 ? 'risky' : 'unknown')
        : item.epsGrowth >= 0.25 ? 'safe' : item.epsGrowth >= 0 ? 'watch' : 'risky',
      short: item.epsGrowth === null ? '–' : `${item.epsGrowth > 0 ? '+' : ''}${Math.round(item.epsGrowth * 100)}%`,
      note: item.epsGrowth === null ? t('analysis.notFound') : percentText(item.epsGrowth),
    })),
    title: t('analysis.chart.quarters.title'),
    label: t('analysis.chart.quarterAxis'),
    note: t('analysis.chart.quarterNote'),
    legend: ['safe', 'watch', 'risky', 'unknown'].map((band) => ({ band, text: t(`analysis.quarterLegend.${band}`, bands) })),
  });
  const daily = data.daily;
  if (!daily?.found) return quarterly;
  const closes = daily.bars.map((bar) => bar.close);
  const from = Math.max(0, daily.bars.length - CANSLIM.yearDays);
  return h('div', { class: 'stack' },
    quarterly,
    section(t('analysis.chart.canslim.title'), h('div', { class: 'card chart-card' },
      candleChart({
        bars: daily.bars,
        from,
        averages: [{ id: 'ma50', values: sma(closes, 50) }, { id: 'ma200', values: sma(closes, 200) }],
        rs: rsLine(daily.bars, daily.index),
      }),
      chartLegend([
        { kind: 'ma50', text: t('analysis.legend.ma50') },
        { kind: 'ma200', text: t('analysis.legend.ma200') },
      ])), t('analysis.chart.canslim.note')));
}

function payoutText(item) {
  if (item.loss) return t('analysis.chart.loss');
  return item.ratio === null ? '–' : `${Math.round(item.ratio * 100)}%`;
}

function millerChart(result) {
  const bands = { safe: percentText(MILLER.payoutSafe), risky: percentText(MILLER.payoutRisky) };
  return barChart({
    items: result.payout.map((item) => ({
      end: item.end, value: item.dps, band: item.band, short: payoutText(item), note: payoutText(item),
    })),
    label: t('analysis.chart.axis'),
    note: t('analysis.chart.note'),
    legend: ['safe', 'watch', 'risky', 'unknown'].map((band) => ({ band, text: t(`analysis.legend.${band}`, bands) })),
  });
}

function buffettChart(result) {
  const bands = { good: percentText(BUFFETT.roeGood), fair: percentText(BUFFETT.roeFair) };
  return barChart({
    items: result.roe.map((item) => ({
      end: item.end,
      value: item.eps,
      band: item.band,
      short: item.roe === null ? '–' : `${Math.round(item.roe * 100)}%`,
      note: item.roe === null ? t('analysis.notFound') : `ROE ${percentText(item.roe)}`,
    })),
    label: t('analysis.chart.roeAxis'),
    note: t('analysis.chart.roeNote'),
    legend: ['safe', 'watch', 'risky', 'unknown'].map((band) => ({ band, text: t(`analysis.roeLegend.${band}`, bands) })),
  });
}

function sourceList(data) {
  const filings = new Map();
  [...data.years.flatMap((year) => year.sources ?? []), ...(data.balance?.sources ?? [])]
    .forEach((source) => {
      if (!filings.has(source.accn)) filings.set(source.accn, source);
    });
  const latest = [...filings.values()].sort((a, b) => b.end.localeCompare(a.end)).slice(0, SOURCES_SHOWN);
  const cik = data.cik ? Number(data.cik) : null;

  return h('div', { class: 'card' },
    latest.map((source) => h('a', {
      class: 'row row-button source-row',
      href: `https://www.sec.gov/Archives/edgar/data/${cik}/${source.accn.replaceAll('-', '')}/`,
      target: '_blank',
      rel: 'noopener noreferrer',
    }, h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, t('analysis.source', { form: source.form, end: source.end })),
      h('span', { class: 'row-subtitle' }, t('analysis.filed', { date: source.filed }))),
    icon('chevron'))),
    cik && h('a', {
      class: 'row row-button source-row',
      href: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${data.cik}&type=10-K`,
      target: '_blank',
      rel: 'noopener noreferrer',
    }, h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, t('analysis.allFilings'))), icon('chevron')),
    latest.length === 0 && h('p', { class: 'card-note' }, t('analysis.demoSources')));
}

function stockHeader(ticker, source, data, method) {
  const filings = source === 'filings';
  const price = filings ? data.price?.value ?? null : data.bars.at(-1)?.close ?? null;
  const latestYear = filings ? data.years.at(-1)?.end : null;
  return h('div', { class: 'card' },
    h('div', { class: 'row' },
      monogram(ticker),
      h('div', { class: 'row-main' },
        h('span', { class: 'row-title' }, data.name ?? ticker),
        filings && h('span', { class: 'row-subtitle' }, price === null
          ? t('analysis.noPrice')
          : t('analysis.price', {
            price: priceText(price),
            date: data.price.at ? formats.date.format(new Date(data.price.at)) : '',
          })),
        filings && h('span', { class: 'row-subtitle' }, latestYear
          ? t('analysis.latestYear', { date: latestYear })
          : t('analysis.notFound')),
        !filings && h('span', { class: 'row-subtitle' }, price === null
          ? t('analysis.noPrice')
          : t(`analysis.asOf.${source}`, { price: priceText(price), date: data.bars.at(-1).date })),
        !filings && method.id === 'weinstein' && h('span', { class: 'row-subtitle' }, t('analysis.asOf.openWeek')))));
}

function analysisResult({ ticker, data: all }) {
  const method = currentAnalysis();
  const sources = sourcesOf(method);
  if (sources.some((source) => !all[source])) return null;
  const found = sources.filter((source) => all[source].found);
  if (found.length === 0) {
    const filings = sources[0] === 'filings' && sources.length === 1;
    return h('div', { class: 'card card-note' },
      h('strong', {}, t(filings ? 'analysis.noFilings' : 'analysis.noPrices', { ticker })),
      h('br'),
      t(filings ? 'analysis.noFilingsHint' : 'analysis.noPricesHint'));
  }
  // A method that reads more than one source gets them all, by name.
  const data = sources.length === 1 ? all[sources[0]] : all;
  const result = method.run(method.input(data));
  const shownSource = found.includes('daily') ? 'daily' : found[0];
  const price = sources.length === 1 && sources[0] === 'filings' ? data.price?.value ?? null : null;

  return h('div', { class: 'stack' },
    stockHeader(ticker, shownSource, all[shownSource], method),
    found.length < sources.length && h('p', { class: 'row-warning' }, icon('alert'),
      t(found.includes('filings') ? 'analysis.someMissing.prices' : 'analysis.someMissing.filings')),
    method.warning?.(result) && h('p', { class: 'row-warning' }, icon('alert'), method.warning(result)),
    scoreCard(result),
    method.summary && h('p', { class: 'card card-note category-note' }, method.summary(result)),
    section(t(method.checklist ? 'analysis.checks' : 'analysis.factors'), h('ul', { class: 'card' }, method.checklist
      ? result.checks.map(checkRow)
      : result.factors.map((factor) => factorRow(method, factor, price))),
    t(`analysis.factorsNote.${method.id}`)),
    method.extra?.(result),
    method.chart(result, data),
    section(t('analysis.sources'), h('div', { class: 'stack tight' },
      found.includes('filings') && sourceList(all.filings),
      found.filter((source) => source !== 'filings').map((source) => h('p', { class: 'card card-note' },
        t('analysis.priceSource', { date: all[source].bars.at(-1).date })))),
    t('analysis.disclaimer')),
    h('button', {
      class: 'capsule waiting wide',
      type: 'button',
      onClick: () => startAnalysis(ticker, true),
    }, t(sources.includes('filings') ? 'analysis.refresh' : 'analysis.refreshPrices')));
}

function methodPicker() {
  const select = h('select', {
    name: 'method',
    onChange: (event) => {
      state.analysisMethod = event.target.value;
      const { analysis } = state;
      const missing = sourcesOf(currentAnalysis()).some((source) => !analysis?.data[source]);
      if (analysis && missing && !state.analyzing) startAnalysis(analysis.ticker);
      else render();
    },
  }, ANALYSES.map((item) => h('option', {
    value: item.id, selected: item.id === state.analysisMethod,
  }, t(`analysis.method.${item.id}`))));
  return h('div', { class: 'card' }, formRow(t('analysis.method'), select));
}

function renderAnalyze() {
  const { analysis } = state;
  return h('div', { class: 'stack' },
    methodPicker(),
    analysisForm(),
    analysis?.error && h('p', { class: 'card card-note', role: 'alert' }, analysis.error),
    analysis && analysisResult(analysis),
    !analysis && !state.analyzing && h('p', { class: 'section-footer' }, t('analysis.intro')));
}

// The colours change in place, so the page is not drawn again.
function pickAppearance(event, set, value) {
  set(value);
  for (const button of event.currentTarget.parentElement.children) {
    button.setAttribute('aria-pressed', button === event.currentTarget ? 'true' : 'false');
  }
}

function appearance() {
  return section(t('theme.title'), h('div', { class: 'card appearance' },
    h('div', { class: 'palettes', role: 'group', 'aria-label': t('theme.title') },
      theme.palettes.map((id) => h('button', {
        type: 'button',
        class: 'palette',
        'aria-pressed': id === theme.palette ? 'true' : 'false',
        onClick: (event) => pickAppearance(event, theme.setPalette, id),
      },
      h('span', { class: 'palette-view', 'data-palette': id, 'aria-hidden': 'true' },
        h('span', { class: 'palette-card' }),
        h('span', { class: 'palette-dot' })),
      h('span', {}, t(`theme.${id}`))))),
    h('div', { class: 'segmented', role: 'group', 'aria-label': t('theme.mode') },
      theme.modes.map((id) => h('button', {
        type: 'button',
        'aria-pressed': id === theme.mode ? 'true' : 'false',
        onClick: (event) => pickAppearance(event, theme.setMode, id),
      }, t(`theme.${id}`))))),
  t('theme.footer'));
}

function renderMore() {
  return h('div', { class: 'stack' },
    portfolioList(),
    appearance(),
    saveTarget(),
    section(t('data.title'), h('div', { class: 'card' },
      h('label', { class: 'row row-button' },
        h('span', { class: 'row-icon' }, icon('import')),
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, t('data.import'))),
        icon('chevron'),
        h('input', {
          class: 'file-input',
          type: 'file',
          accept: '.json,application/json',
          'aria-label': t('data.import'),
          onChange: pickBackup,
        })),
      h('button', { class: 'row row-button', type: 'button', onClick: downloadBackup },
        h('span', { class: 'row-icon' }, icon('export')),
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, t('data.backup'))),
        icon('chevron')),
      h('button', { class: 'row row-button', type: 'button', onClick: downloadExport },
        h('span', { class: 'row-icon' }, icon('export')),
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, t('data.export'))),
        icon('chevron'))),
    t('data.footer')),
    !isDemo && passwordForm(),
    !isDemo && section(t('account.title'), h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('span', { class: 'row-main' },
          h('span', { class: 'row-subtitle' }, t('account.signedIn')),
          h('span', { class: 'row-title' }, state.email))),
      h('button', {
        class: 'row row-button action destructive',
        type: 'button',
        onClick: () => {
          state.closes = {};
          forgetCloses();
          state.client.auth.signOut();
        },
      }, t('account.signOut')))));
}

function renderLogin(message, typedEmail = '') {
  hideSplash();
  const status = h('p', { class: 'login-status', role: 'status' }, message ?? '');
  const email = h('input', {
    name: 'email',
    type: 'email',
    autocomplete: 'username',
    placeholder: 'you@example.com',
    value: typedEmail,
    required: true,
  });
  const password = h('input', {
    name: 'password',
    type: 'password',
    autocomplete: 'current-password',
    placeholder: t('form.required'),
    required: true,
  });

  const submit = async (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button[type=submit]');
    button.disabled = true;
    status.textContent = t('login.signingIn');

    const { error } = await state.client.auth.signInWithPassword({
      email: email.value,
      password: password.value,
    });
    button.disabled = false;
    status.textContent = error ? describeError(error) : '';
  };

  const sendLink = async () => {
    if (!email.reportValidity()) return;
    status.textContent = t('login.sending');

    const { error } = await state.client.auth.signInWithOtp({
      email: email.value,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${location.origin}${location.pathname}`,
      },
    });
    status.textContent = error
      ? describeError(error)
      : t('login.checkEmail');
  };

  document.body.classList.remove('scrolled');
  root.replaceChildren(h('main', { class: 'login enter' },
    h('div', { class: 'orb', 'aria-hidden': 'true' }),
    h('h1', {}, 'Dramedy'),
    h('p', { class: 'login-tagline' }, t('login.tagline')),
    h('form', { class: 'login-form', onSubmit: submit },
      h('div', { class: 'card' }, formRow(t('login.email'), email), formRow(t('login.password'), password)),
      h('button', { class: 'capsule wide', type: 'submit' }, t('login.signIn')),
      h('button', { class: 'text-button', type: 'button', onClick: sendLink }, t('login.link'))),
    status,
    languageSwitch(() => renderLogin('', email.value))));
}

async function openApp(session) {
  state.email = session.user.email;
  try {
    await openAccount(createSupabaseAccount(state.client, session.user.id));
    state.animate = true;
    render();
    freshenRate();
    return true;
  } catch (error) {
    renderLogin(describeError(error));
    return false;
  }
}

async function start() {
  applyLanguage();
  document.querySelector('#splash .loading').textContent = t('loading');
  window.addEventListener('scroll', updateNavbar, { passive: true });

  if (isDemo) {
    await openAccount(createDemoAccount(demoData));
    render();
    freshenRate();
    return;
  }

  state.client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  let openedFor = null;

  // Supabase calls can't run inside this callback, so they wait for the next tick.
  state.client.auth.onAuthStateChange((event, session) => {
    setTimeout(() => {
      if (!session) {
        openedFor = null;
        clearAccount();
        renderLogin();
      } else if (openedFor !== session.user.id) {
        openedFor = session.user.id;
        // A failed load leaves the sign-in form up, and signing in again must retry.
        openApp(session).then((opened) => {
          if (!opened) openedFor = null;
        });
      }
    });
  });
}

start();
