# Quantum Desk

Quantum Desk is a market dashboard and options-position journal. The **backend** consists of the Node.js API and PostgreSQL database: the API also runs the scheduled market-data worker and owns calculations, recommendations, position persistence, watchlists, and CSV processing. The browser requests snapshots and renders them; browser storage is used only as a watchlist bootstrap/cache.

## Run the full app locally with Docker

1. Copy `.env.example` to `.env`.
2. Set `POSITION_PASSWORD` to a unique password with at least 12 characters. The sample PostgreSQL credentials are for local development only. Provider keys belong in this backend `.env` file. Finnhub's existing stock-quote integration supports a free-tier key subject to that plan's quotas; Massive/Polygon options discovery remains off by default until the account has the needed options access.
3. Start the frontend, API/worker, and PostgreSQL:

   ```sh
   docker compose up -d --build
   ```

4. Open [http://localhost:8080](http://localhost:8080). The API applies database migrations on startup, loads the saved market-data snapshot, rebuilds its strategy analysis from cached candles, then starts a provider refresh immediately and on the configured schedule. The Dashboard banner shows the quote/history source and latest data time.

To follow logs or stop the services:

```sh
docker compose logs -f api
docker compose down
```

PostgreSQL data persists in the `quantum-options-postgres-data` Docker volume. `docker compose down` does not delete it.

## Start the app after a computer reboot (Windows)

The Compose containers use the `unless-stopped` restart policy, so Docker can restart them automatically after a reboot. To enable that:

1. In Docker Desktop, enable **Settings → General → Start Docker Desktop when you sign in**.
2. After signing in to Windows, wait until Docker Desktop says the engine is running. Then open PowerShell in this repository and run:

   ```powershell
   docker compose up -d
   docker compose ps
   ```

   `docker compose up -d` is safe to run even if the containers have already restarted automatically. `docker compose ps` should show `web`, `api`, and `db` running.
3. Open [http://localhost:8080](http://localhost:8080).

If a service is not running, inspect its logs with `docker compose logs api` (or replace `api` with `web` or `db`). To stop the app manually use `docker compose stop`; run `docker compose up -d` to start it again. `docker compose down` removes the containers, but not the database volume.

## Run the frontend in development mode

Install Node.js and dependencies, start the database and API containers, then run Vite:

```sh
npm install
docker compose up -d db api
npm run dev
```

Open the Vite URL (usually `http://localhost:5173`). The Vite server proxies `/api` requests to the Node API. The API container runs the same scheduled worker as the full Docker setup.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React frontend"]
    UI["Dashboard and Positions UI"]
    Cache["Watchlist cache"]
    UI <--> Cache
  end

  subgraph Services["Docker Compose services"]
    Web["Nginx static frontend"]
    API["Node API and scheduled market-data worker"]
    DB[("PostgreSQL<br/>persistent volume")]
  end

  Providers["Finnhub / Polygon.io / Massive / Yahoo Finance / GEXBot Classic / Charles Schwab"]
  UI -->|"Read snapshot, load/save watchlists,<br/>request refresh, position actions"| Web
  Web --> API
  API <-->|"Snapshots, ticker config,<br/>watchlists"| DB
  API -->|"Scheduled stock, options, and GEX requests"| Providers
  API -->|"Display-ready snapshots<br/>and position results"| UI
```

The workers run in the always-on Node API container. Market data refreshes for all configured symbols at `MARKET_DATA_REFRESH_INTERVAL_MS` (default 5 minutes); the dashboard's manual refresh button fetches the selected ticker from the enabled quote/history providers, refreshes its GEXBot context and Schwab option chain if enabled, and recalculates that ticker's strategy. The analysis header shows each market-data provider's last successful update time for the selected ticker. Polygon.io history requests are serialized; after a 429 response, the worker honors `Retry-After` and pauses further Polygon requests for at least one scheduled refresh interval (60 seconds minimum). When enabled, Yahoo Finance remains the history fallback for symbols not fetched from Polygon.io. The selected-ticker chain panel shows actual calls and puts with bid/ask, volume, open interest, delta, and IV; it does not invent a strike recommendation. The GEX panel button refreshes only that ticker's GEX snapshot. Options discovery remains a separate sector scan; when enabled, it refreshes at `SECTOR_DISCOVERY_REFRESH_INTERVAL_MS` (default 60 minutes). Market snapshots, ticker configuration, editable watchlists, provider overrides, and provider snapshots are persisted in PostgreSQL, so they survive API restarts. The browser polls for updated snapshots and watchlists every 30 seconds. Chart layout and number/date formatting remain presentation work in the frontend.

The Compose stack has three services: `web` (Nginx serving the React frontend), `api` (the Node.js backend and its scheduled worker), and `db` (PostgreSQL). The worker is part of `api`, not a separate container. So yes, the API and PostgreSQL make up the backend; the frontend is containerized separately.

## Market data and recommendations

- Finnhub provides stock quotes and Massive/Polygon.io provides daily history when server-side API keys are configured. Massive is Polygon.io's new name; one API key can be used with both APIs. The Finnhub integration uses one quote request per symbol on each scheduled refresh; free-tier quotas and data entitlements apply. Missing or unavailable provider data falls back to Yahoo Finance where possible. Provider keys belong in the backend environment, never in browser storage.
- The dashboard identifies quote and history sources separately and shows each provider's last successful update time for the selected ticker. Cached data remains available if a provider is temporarily unavailable.
- Indicators, reversal confirmation scores, and strategy recommendations are computed and persisted by the backend. The UI displays the returned results; strategy refresh does not recalculate them in the browser.
- The 3-day reversal view explains each check with the actual price comparisons and an overall sequence narrative. D1 is an exhaustion proxy: it passes on a lower wick greater than 1.1 times the candle body, a break below the prior low, or RSI below 42. Relative volume versus up to 20 prior sessions is shown as context, not a pass/fail condition. D2 requires both a higher low and higher close than D1; D3 requires a close at/above the 5-EMA while holding the D2 low.
- When configured, GEXBot Classic adds backend-cached 90-day and 0DTE gamma context to the strategy view. Saved-watchlist symbols refresh on the backend schedule; other selected dashboard symbols are fetched on demand and cached separately. The panel reports unsupported tickers individually instead of repeating an unrelated batch error. Old on-demand entries are pruned after 24 hours and stale snapshots are marked so they cannot appear current. The scenario panel compares volume and open-interest GEX, spot versus zero gamma, major GEX levels, and the existing daily confirmation. Conflicting readings produce a wait/no-directional-setup state rather than a forced trade.
- GEXBot context is conditional, not a contract recommendation: positive aligned GEX is treated as a possible mean-reversion regime; negative aligned GEX as a possible expansion regime. The panel shows a trigger to watch and an invalidation condition. It does not choose strikes or price spreads; a live options-chain provider is still needed for those.
- The strategy section's quick-glance row uses backend metrics for last daily close, 1-day change, RSI (14), 5-day EMA, and 20-day SMA. RSI/SMA stay unavailable until enough sessions exist instead of showing placeholder values.
- Ticker selection is in the dashboard's group-based picker above the analysis. Use **Manage tickers** to add or remove custom Core and Index/ETF symbols; edits are saved through the API in PostgreSQL, and other open app sessions sync them within 30 seconds. On first startup after this feature is installed, the browser's existing watchlists initialize an empty database watchlist; afterward, PostgreSQL is authoritative and local storage is only a cache. The duplicate scroll-heavy sidebar has been removed.
- **Options discovery** is a separate dashboard view. Its server default is controlled by `OPTIONS_DISCOVERY_ENABLED` (default `false`); the Data Providers page can override that setting immediately and persist the choice in PostgreSQL. When enabled, it ranks candidates by market capitalization within the app's six existing curated groups, then reports whether any actual option contract passes the volume, open-interest, bid/ask spread, DTE, and absolute-delta thresholds. It never uses stock volume or price data as a proxy for options liquidity. IV is the median/range from currently qualifying contracts, not historical IV rank. The current curated groups are not a complete U.S. sector universe. Disabling it stops options-discovery chain and market-cap requests; it does not affect GEXBot, stock quotes, indicators, or the existing GEX-based strategy context.
- **Data Providers** in the top navigation controls Finnhub, Yahoo Finance, Polygon.io/Massive, options discovery, GEXBot, and Schwab. Changes require signing in with `POSITION_PASSWORD`; switches are stored as database overrides and take effect without rebuilding containers. **Use server default** removes an override so the current environment default applies again. Setting a `*_ENABLED` environment variable provides the default at startup; a saved dashboard override intentionally takes precedence. API keys remain server-side. The shared Massive/Polygon key does not grant options-plan access. Schwab requires a registered Trader API app and an OAuth connection; when connected and enabled, it supplies actual option-chain contracts to discovery as a fallback to Massive/Polygon. The discovery view labels the option-chain source for each symbol.
- Data sources may have rate limits or delays. Market data is not options-chain data, and the recommendations are not a guarantee of performance.
- The default index/ETF watchlist includes SPY, QQQ, IWM, TLT, DIA, XLF, XLK, XLE, XLV, SMH, and GLD. Curated stock groups now contain 10-11 symbols each: AI & Semiconductors (including ARM), Mega-cap Technology, Financials, Energy, Healthcare, and Consumer & Retail. These are manually selected, widely followed tickers, not a live or strict market-cap ranking.

Configure provider keys and screening thresholds in `.env`:

```dotenv
FINNHUB_API_KEY=
FINNHUB_ENABLED=true
FINNHUB_REQUEST_INTERVAL_MS=1200
POLYGON_API_KEY=
POLYGON_ENABLED=true
MASSIVE_API_KEY=
GEXBOT_API_KEY=
GEXBOT_ENABLED=true
GEXBOT_REFRESH_INTERVAL_MS=300000
SCHWAB_CLIENT_ID=
SCHWAB_CLIENT_SECRET=
SCHWAB_REDIRECT_URI=http://localhost:3001/api/schwab/callback
SCHWAB_TOKEN_ENCRYPTION_KEY=
SCHWAB_ENABLED=false
OPTIONS_DISCOVERY_ENABLED=false
YAHOO_FINANCE_ENABLED=true
MARKET_DATA_REFRESH_INTERVAL_MS=300000
SECTOR_DISCOVERY_REFRESH_INTERVAL_MS=3600000
OPTIONS_MIN_VOLUME=100
OPTIONS_MIN_OPEN_INTEREST=500
OPTIONS_MAX_SPREAD_PERCENT=10
OPTIONS_MIN_DTE=7
OPTIONS_MAX_DTE=60
OPTIONS_MIN_ABS_DELTA=0.20
OPTIONS_MAX_ABS_DELTA=0.80
```

`MASSIVE_API_KEY` is preferred for both Massive/Polygon integrations; if it is empty, the service tries `POLYGON_API_KEY`. Existing Polygon keys remain valid after the rebrand, but a valid key alone does not grant options-plan access. Massive's options-chain snapshot requires an Options Starter plan or above; Starter/Developer are documented as 15-minute delayed, while Advanced/Business provide real-time data. Bid/ask fields are plan-dependent, so the account must include option quotes to run the spread check. The ticker-overview endpoint supplies daily market capitalization. See [Massive's Polygon rebrand announcement](https://massive.com/blog/polygon-is-now-massive), [options snapshot access](https://massive.com/docs/rest/options/snapshots/option-chain-snapshot), and [ticker overview](https://massive.com/docs/rest/stocks/tickers/ticker-overview).

Finnhub uses the existing free-tier quote endpoint when `FINNHUB_API_KEY` is set and enabled. Requests are paced to one every 1.2 seconds by default to avoid bursts; configure `FINNHUB_REQUEST_INTERVAL_MS` from 0 to 10000 based on your account's quota. The app does not bypass Finnhub's plan limits or guarantee coverage for every symbol.

GEXBot Classic is optional. Add `GEXBOT_API_KEY` to the repository-root `.env` and restart the API (`docker compose up -d --build api`); then enable or disable it from Data Providers. The API key stays in the backend container; do not use a `VITE_` variable or expose it in browser code. The worker refreshes saved-watchlist symbols every five minutes by default (configurable from 5 to 60 minutes), using Classic's full-chain (up to 90 DTE) and 0DTE endpoints. Dashboard symbols outside the saved watchlists are fetched on demand, with a 12-request-per-minute service limit; the app retains them for up to 24 hours and marks older snapshots stale. It filters symbols against GEXBot's published ticker catalog and reports unsupported symbols individually. See the [Classic GEX API](https://docs.gexbot.com/apidocs/classic/classic-chain/) and [API authentication](https://docs.gexbot.com/apidocs/general/authentication/).

GEXBot permits personal non-commercial use and local caching, but data cannot be redistributed or broadcast to users without a commercial license. Confirm licensing before deploying GEXBot-powered data in a publicly accessible consumer app. Classic's gamma levels are model context, not verified support/resistance or guaranteed directional signals.

### Schwab OAuth and options-chain access

The Schwab module is server-side and read-only: it supports OAuth authorization, encrypted token storage/refresh, and option-chain retrieval for the existing backend options-liquidity screen. It does not place trades, read brokerage balances/positions, or replace Massive market-cap data. Options discovery can use Schwab chains when the provider is connected and enabled; market-cap ranks still require Massive/Polygon data.

1. Register a Schwab Trader API application in the [Schwab Developer Portal](https://developer.schwab.com/) with an approved callback URL. The callback URL must exactly match `SCHWAB_REDIRECT_URI`; for local Docker development the default is `http://localhost:3001/api/schwab/callback` if Schwab accepts that local callback. Use your HTTPS API URL for a deployed environment.
2. Set `SCHWAB_CLIENT_ID`, `SCHWAB_CLIENT_SECRET`, and `SCHWAB_REDIRECT_URI` in the repository-root `.env`. Generate a unique 32-byte encryption key and store it as base64 in `SCHWAB_TOKEN_ENCRYPTION_KEY`. For PowerShell:

   ```powershell
   $bytes = New-Object byte[] 32
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   ```

   Keep this key stable and back it up securely. Changing or losing it makes already stored Schwab tokens unreadable; reconnect the account after correcting the key. Never commit `.env` or put Schwab values in `VITE_` variables.
3. Rebuild the API so it receives the configuration:

   ```powershell
   docker compose up -d --build api
   ```

4. Open **Data Providers**, sign in with the app password, and choose **Connect Schwab account**. Schwab authorization returns to the backend callback; after approval, enable the Schwab provider switch. The OAuth state is single-use, short-lived, and bound to the current app session. Tokens are AES-256-GCM encrypted in PostgreSQL and are never returned to the browser or written to application logs. The selected ticker's manual refresh also refreshes its chain panel. **Disconnect Schwab** disables the provider and removes the stored tokens.

`SCHWAB_ENABLED=false` is the server default; the dashboard switch can override it. The Schwab app's approval, OAuth callback registration, and account data entitlements must be valid before live requests will work. No live OAuth or chain calls can be verified until Schwab credentials and account authorization are available. Classic's gamma levels are model context, not verified support/resistance or guaranteed directional signals.

The discovery scan defaults to hourly when enabled. Enable it from Data Providers once the options snapshot endpoint and quote fields are included in your provider plan; the database-backed switch takes effect immediately. Setting `OPTIONS_DISCOVERY_ENABLED=true` is an alternative server default, and **Use server default** in the UI removes a persisted override. Its thresholds default to volume ≥ 100, open interest ≥ 500, spread ≤ 10% of midpoint, DTE 7–60, and absolute delta 0.20–0.80; each is configurable through the environment variables above. `MARKET_DATA_SYMBOLS` can override the default server ticker universe. Watchlists are currently a single shared configuration for this app installation, not separate per-user lists; the app does not yet have user accounts for watchlist ownership, so users of the same installation share the lists. The combined symbols used by the backend worker are also persisted in PostgreSQL as market-data configuration.

## Positions and CSV

The Positions page requires the `POSITION_PASSWORD` set for the API. Session tokens are random, stored hashed in PostgreSQL, and expire after eight hours. Position validation, persistence, realized P/L, CSV parsing, and CSV serialization happen on the server.

On the authenticated Positions page, **Export CSV** downloads saved open and closed positions. **Import CSV** accepts this app's CSV format; export a file first to get a template. Each row represents one position, and its `legs` column is a JSON array containing the option-leg fills. Imports are additive (they do not update or deduplicate existing records), accept up to 100 positions per file, and are validated as a complete batch before any rows are saved. Broker-specific CSV formats are not mapped automatically.

## Hosting

The Compose setup containerizes the static frontend, API/worker, and PostgreSQL for local use. For production, run the web and API containers on a host that supports persistent services and use managed PostgreSQL rather than the sample database credentials. Set `POSITION_PASSWORD`, provider keys, database credentials, `APP_ORIGINS`, and `COOKIE_SECURE=true` through the host's secret manager/environment; use HTTPS. No cloud host is configured by this repository, so running Compose locally is not a cloud deployment.

The GitHub Pages deployment is static and cannot run the API or scheduled worker. A separately hosted frontend can point at the API using `VITE_API_URL`; configure the API's `APP_ORIGINS` for that exact frontend origin and ensure HTTPS/credentialed cookie settings are compatible.
