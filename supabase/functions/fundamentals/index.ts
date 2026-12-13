// Returns the reported figures an analysis needs for one US stock: yearly dividends,
// earnings and cash flow from its 10-K filings, its latest debt and equity, and its
// latest market price. Figures come from SEC EDGAR's company facts, which are the
// numbers tagged in the filings themselves. Only a signed-in owner can ask, one
// ticker at a time, and only in the shape of a ticker, so this isn't an open proxy.
//
// SEC asks every automated client to say who it is in the User-Agent header. That
// text is kept in the SEC_USER_AGENT secret, never in this public repository.

import { cikFor, extractFundamentals } from './extract.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SEC_USER_AGENT = Deno.env.get('SEC_USER_AGENT') ?? '';

const ALLOWED_ORIGINS = ['https://sumet-funan.github.io', 'http://localhost:4173'];
const TIMEOUT_MS = 20000;
const TICKER_PATTERN = /^[A-Z0-9.-]{1,10}$/;
const TICKER_LIST_URL = 'https://www.sec.gov/files/company_tickers.json';
// SEC's list changes when companies list or rename, so a day-old copy is close enough.
const TICKER_LIST_MS = 24 * 3600 * 1000;

let tickerList: { at: number; list: unknown } | null = null;

function corsHeaders(request: Request) {
  const origin = request.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    Vary: 'Origin',
  };
}

async function signedIn(authorization: string) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: authorization },
  });
  return response.ok;
}

async function fromSec(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return 'missing';
  if (!response.ok) throw new Error(`SEC answered ${response.status}`);
  return response.json();
}

async function cik(ticker: string) {
  if (!tickerList || Date.now() - tickerList.at > TICKER_LIST_MS) {
    const list = await fromSec(TICKER_LIST_URL);
    if (list === 'missing') throw new Error('SEC ticker list not found');
    tickerList = { at: Date.now(), list };
  }
  return cikFor(tickerList.list, ticker);
}

// The latest regular market price, usually delayed. Null when it can't be had.
async function price(ticker: string) {
  try {
    const response = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker.replaceAll('.', '-'))}?range=1d&interval=1d`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) return null;
    const meta = (await response.json())?.chart?.result?.[0]?.meta;
    const value = Number(meta?.regularMarketPrice);
    const seconds = Number(meta?.regularMarketTime);
    return meta?.currency === 'USD' && value > 0
      ? { value, at: seconds > 0 ? new Date(seconds * 1000).toISOString() : null }
      : null;
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  const cors = corsHeaders(request);
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (!await signedIn(request.headers.get('Authorization') ?? '')) {
    return reply({ error: 'Not signed in' }, 401);
  }
  if (!SEC_USER_AGENT) return reply({ error: 'SEC_USER_AGENT is not set' }, 500);

  const body = await request.json().catch(() => ({}));
  const ticker = String(body?.ticker ?? '').trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) return reply({ error: 'Bad ticker' }, 400);

  try {
    const number = await cik(ticker);
    const quote = price(ticker);
    if (!number) return reply({ ticker, found: false, price: await quote });

    const facts = await fromSec(`https://data.sec.gov/api/xbrl/companyfacts/CIK${number}.json`);
    if (facts === 'missing') return reply({ ticker, cik: number, found: false, price: await quote });

    return reply({
      ticker,
      cik: number,
      found: true,
      ...extractFundamentals(facts),
      price: await quote,
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
