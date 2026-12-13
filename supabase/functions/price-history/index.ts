// Returns weekly or daily price bars for one US stock and for the S&P 500, for
// chart-based analysis such as Stan Weinstein's stages and Mark Minervini's trend
// template. Bars come from Yahoo Finance's public chart
// endpoint, which is unofficial and can stop working without notice. Only a
// signed-in owner can ask, one ticker at a time, and only in the shape of a ticker,
// so this isn't an open proxy.

import { INTERVALS, priceBars } from './bars.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const ALLOWED_ORIGINS = ['https://sumet-funan.github.io', 'http://localhost:4173'];
const TIMEOUT_MS = 10000;
const TICKER_PATTERN = /^[A-Z0-9.-]{1,10}$/;
const INDEX_SYMBOL = '^GSPC';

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

// 'missing' when the market site doesn't know the symbol.
async function history(symbol: string, { interval, range }: { interval: string; range: string }) {
  const response = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
    { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (response.status === 404) return 'missing';
  if (!response.ok) throw new Error(`Market site answered ${response.status}`);
  return priceBars(await response.json());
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

  const body = await request.json().catch(() => ({}));
  const ticker = String(body?.ticker ?? '').trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) return reply({ error: 'Bad ticker' }, 400);
  const period = INTERVALS[body?.interval as keyof typeof INTERVALS];
  if (!period) return reply({ error: 'Bad interval' }, 400);

  try {
    const [stock, index] = await Promise.all([
      history(ticker.replaceAll('.', '-'), period),
      // Without the index the page still shows the stock and says RS wasn't found.
      history(INDEX_SYMBOL, period).catch(() => 'missing' as const),
    ]);
    // A symbol priced in another currency is listed outside the US.
    if (stock === 'missing' || stock.currency !== 'USD' || stock.bars.length === 0) {
      return reply({ ticker, interval: body.interval, found: false });
    }
    return reply({
      ticker,
      interval: body.interval,
      found: true,
      name: stock.name,
      bars: stock.bars,
      index: index === 'missing' ? [] : index.bars.map(({ date, close }) => ({ date, close })),
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 502);
  }
});
