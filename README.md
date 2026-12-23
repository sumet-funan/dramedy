# dramedy

A private, phone-first tracker for US stock trades. It shows profit overall, per
stock and per month, and keeps a searchable list of every transaction.

The site is plain HTML, CSS and JavaScript served by GitHub Pages from `main`, so
there is no build step. Data lives in Supabase and is only returned to the
signed-in owner.

## Privacy rules

This repository is public. Trade data, screenshots and CSV files must never be
committed, and `.gitignore` blocks them. The key in `js/config.js` is the public
publishable key; never add a `service_role` or other secret key.

## Run locally

```bash
npm start
```

Open <http://localhost:4173/?demo> to use the app with made-up data. Nothing is
saved in demo mode.

## Test

```bash
npm test
```

## How profit is worked out

- With share counts on every trade of a stock, each sale takes the oldest shares
  first (first in, first out), as Dime does.
- Without them, profit is known only once a stock is marked fully sold: everything
  received minus everything paid, dated to the final sale.
- The broker's holdings figures make profit exact for stocks still held. Trades
  made after those figures carry on from them, first in, first out. When every
  earlier trade has a share count, the purchases behind the figures are rebuilt so
  a later sale takes the right ones. Cost after a sale can differ from Dime's by
  the commission, which Dime leaves out of cost.
- Deposits, withdrawals and currency exchanges never count as profit.

## Reading screenshots

Trades can be filled in from screenshots of the broker's history screen. The text
is read in the browser by PaddleOCR in `vendor/paddleocr`, with its Thai and English
model, inside a worker (`js/ocr-worker.js`), so images are never uploaded, and
nothing is saved until the rows are checked and submitted. The engine and models
come to about 38 MB and only load when an image is picked. The screen can be in Thai
or English. A field the reader is
less sure of is marked for checking even when it parses. A row the
reader doubts blocks saving until the doubtful field is changed or the row is marked
as checked.

## Holdings

Holdings are typed in, or read from screenshots, of the broker's list of each stock: outstanding shares, cost
per share, total cost and amount. Amount is the broker's "มูลค่า" line, which is the
gain or loss. A blank total cost is worked out from the shares and cost per share.
Typed figures are kept and shown with every digit, never rounded.
Full figures are dated with the time they were true, so later trades carry on from
them. An amount on its own only changes the price.

Screenshots of the broker's US stocks page are read by the same reader. A stock has to
be opened there first, because a closed row leaves out its share count. A closed row is
still enough for a new result when the cost behind it is the one already saved.
Otherwise the page names the stocks to open and photograph again. The figures on each
stock have to add up, and any that don't are marked for checking.

Stocks opens with what everything held is worth, its cost, and how far it has moved.
The change from the previous day needs the close before the latest price, which comes
with a price sync and is kept in the browser beside that price.

Stocks lists what's held as the broker does: value, share of the total, and gain or
loss, with the rest inside each stock.

## Backups

More > Save Full Backup keeps trades, holdings and stock statuses in one JSON file, and
Restore Backup brings them back from it. Export All Trades is a CSV of trades only,
which can't be imported. Backup files hold private data, so they must never be committed.

## Duplicates

The database refuses a trade with the same time, type, ticker and amount as one
already saved. A skipped row still fills in a share count the saved trade lacks.
A row that matches on everything but the time, on the same Bangkok day, may be the
same trade with a misread or missing time, so it's marked and needs confirming.

## Market prices

The sync button on Stocks calls the `market-prices` Edge Function in
`supabase/functions`. It reads the owner's tickers under the owner's own token
and asks Yahoo Finance's public chart endpoint, which is unofficial and can stop
working without notice. Prices are the latest regular market price, usually
delayed, so they can differ a little from the broker's.

## Ticker checks

A misread ticker can still be a real one, so any ticker new to the account is looked
up through the same function before it's saved, whether it came from a screenshot,
the trade form or the holdings form. The viewer sees each company name, or
that the US market doesn't know the ticker, and has to say yes. If the market can't
be reached, saving still works and the ticker shows as not checked. Syncing prices
checks held stocks again and warns on any the market doesn't know. Company names
aren't saved.

`.github/workflows/keep-awake.yml` reads the database signed out every three days,
because the free plan pauses a project after about a week without requests. GitHub
stops scheduled runs in a repository with no activity for 60 days.

## Currency

Everything is saved and entered in USD, as Dime lists it. The USD/THB switch only
changes how figures are shown, at the latest market rate from the same function
(`THB=X`, checked at most hourly, and kept in the browser). A baht figure is the USD
figure × that one rate, so it isn't what the money cost in baht on the day, and it
isn't Dime's rate. The holding figures stay exact in USD beside the baht ones.

## Portfolios

Each account can keep more than one portfolio, and sees only its own. What an
account had before became its main portfolio, which opens first. Trades, holdings,
statuses, duplicate checks, new-ticker checks, backups and exports belong to the
portfolio being shown, whose name stays on screen and on the Add page. Syncing
prices updates a stock in every portfolio of the account. Portfolios can be added
and renamed in More, but not deleted or merged there.

## Analysis

The Analyze tab can score a US stock against Lowell Miller's dividend ideas: yield,
dividend growth, yield plus growth, dividend safety (payout of earnings and of free
cash flow), debt to equity and consistency. Each factor scores 0 to 10, and the
overall score is the average of the factors that could be scored, shown only when
at least four could. The thresholds are this app's reading of those ideas and live
in `MILLER` in `js/miller.js`.

It can also score a stock against Warren Buffett's ideas: return on equity over ten
years, steady earnings, earnings growth, profit margin, years of profit to pay off
long-term debt, capital spending against profit, the change in diluted shares, and
the earnings yield at today's price. The overall score needs at least five of the
eight. Its thresholds live in `BUFFETT` in `js/buffett.js`.

The Peter Lynch score uses his growth-plus-yield over P/E test, earnings growth
(capped when faster than lasts), debt to equity, cash less long-term debt a share
against the price, inventory growth against sales growth, and the change in diluted
shares. It also names his growth group from the earnings growth. A missing dividend
is left out of the value test and the page says so. Its thresholds live in `LYNCH`
in `js/lynch.js`.

Two methods read prices instead of filings, through the `price-history` Edge Function,
which asks Yahoo Finance's public chart endpoint for the stock and the S&P 500.
Stan Weinstein's stage analysis uses about five years of weekly bars: it names the
stage (1 to 4, A or B) from the 30-week average, its slope and the trend before it,
and scores the stage, price against the average, up-week against down-week volume
and Mansfield relative strength. Its chart shades each stage on two years of weekly
candles. Mark Minervini's SEPA uses two years of daily bars: his 8-point trend
template, a VCP base found from shrinking pullbacks on drying volume, and a breakout
above the base's pivot on 1.5 times the 50-day volume, 1 point each. The chart marks
the pullbacks, the pivot, the buy point and the stop, and the page lists what to wait
for when there's no buy point. Check 8 stands in for IBD's RS Rating, which isn't
public. The rules live in `WEINSTEIN` in `js/weinstein.js` and `MINERVINI` in
`js/minervini.js`.

William O'Neil's CAN SLIM reads both: C (latest quarter's earnings a share against
the same quarter a year before, with sales) and A (three years of annual earnings
growth, with ROE) from SEC filings, where quarters are only the three-month figures
a company reported; N (distance from the 52-week high), S (up-day against down-day
volume), L (a year's return against the S&P 500) and M (the S&P 500 against its 50-
and 200-day averages) from daily prices. I needs funds' 13F holdings, which the app
doesn't read, so it always shows as not found. The rules live in `CANSLIM` in
`js/canslim.js`. More ways of analysing
can be added to `ANALYSES` in `js/app.js`.

Figures come from the `fundamentals` Edge Function, which reads SEC EDGAR's company
facts: the numbers tagged in the company's own 10-K and 10-Q filings. A figure the
company didn't report shows as not found and is never estimated, so ETFs and many
companies listed outside the US have nothing to analyse. The page links to the
filings each figure came from. SEC asks automated clients to name themselves, so the
function sends the `SEC_USER_AGENT` secret as its User-Agent; that secret is set in
Supabase, never in this repository. Fetched figures are public company data and are
kept in the browser for a day.

The + button above the tab bar opens Add.

## Database

Schema and access rules are in `supabase/migrations`.
