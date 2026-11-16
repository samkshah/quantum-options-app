import 'dotenv/config';
import process from 'node:process';
import { createServer } from 'node:http';
import { Pool } from 'pg';
import { createMarketDataHandler } from './marketDataApi.js';
import { DEFAULT_MARKET_SYMBOLS, MAX_MARKET_SYMBOLS } from './defaultMarketSymbols.js';
import { MarketDataRepository } from './marketDataRepository.js';
import {
  getFinnhubRequestInterval,
  getMarketDataRefreshInterval,
  MarketDataWorker
} from './marketDataWorker.js';
import { createMarketWatchlistsHandler } from './marketWatchlistsApi.js';
import { getSectorDiscoveryConfig } from './sectorDiscoveryConfig.js';
import { createSectorDiscoveryHandler } from './sectorDiscoveryApi.js';
import { SectorDiscoveryWorker } from './sectorDiscoveryWorker.js';
import { getGexbotConfig, GexbotWorker } from './gexbotWorker.js';
import { createGexbotHandler } from './gexbotApi.js';
import { createProviderSettingsHandler } from './providerSettingsApi.js';
import { ProviderSettingsManager } from './providerSettings.js';
import { isPositionSessionAuthenticated } from './sessionAuth.js';
import { createPositionsHandler } from './positionsApi.js';
import { PositionsRepository } from './positionsRepository.js';
import { runMigrations } from './migrationRunner.js';
import { SchwabRepository } from './schwabRepository.js';
import { SchwabClient } from './schwabClient.js';
import { createSchwabHandler } from './schwabApi.js';

const required = ['DATABASE_URL', 'POSITION_PASSWORD'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} must be set before starting the positions API`);
}
if (process.env.POSITION_PASSWORD.length < 12) {
  throw new Error('POSITION_PASSWORD must be at least 12 characters');
}
if (process.env.POSITION_PASSWORD.startsWith('replace-with-')) {
  throw new Error('Replace the example POSITION_PASSWORD with a unique secret before starting the API');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await runMigrations(pool);

const defaultMarketSymbols = process.env.MARKET_DATA_SYMBOLS
  ? [...new Set(process.env.MARKET_DATA_SYMBOLS.split(',').map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))]
  : DEFAULT_MARKET_SYMBOLS;
if (defaultMarketSymbols.length === 0 || defaultMarketSymbols.length > MAX_MARKET_SYMBOLS
  || defaultMarketSymbols.some((symbol) => symbol.length > 20 || !/^[A-Z0-9.-]+$/.test(symbol))) {
  throw new Error(`MARKET_DATA_SYMBOLS must contain between 1 and ${MAX_MARKET_SYMBOLS} valid tickers`);
}

const origins = (process.env.APP_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const sameSite = process.env.COOKIE_SAME_SITE || 'Lax';
const secureCookie = process.env.COOKIE_SECURE === undefined
  ? process.env.NODE_ENV === 'production'
  : process.env.COOKIE_SECURE === 'true';
const positionsRepository = new PositionsRepository(pool);
const handler = createPositionsHandler({
  repository: positionsRepository,
  password: process.env.POSITION_PASSWORD,
  appOrigins: origins,
  secureCookie,
  sameSite
});
const marketDataRepository = new MarketDataRepository(pool);
const schwabRepository = new SchwabRepository(pool);
const schwabClient = new SchwabClient({
  repository: schwabRepository,
  env: process.env
});
await marketDataRepository.ensureConfig(defaultMarketSymbols);
const sectorDiscoveryConfig = getSectorDiscoveryConfig(process.env);
const marketDataWorker = new MarketDataWorker({
  repository: marketDataRepository,
  finnhubKey: process.env.FINNHUB_API_KEY,
  polygonKey: process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY,
  finnhubRequestIntervalMs: getFinnhubRequestInterval(process.env.FINNHUB_REQUEST_INTERVAL_MS),
  refreshIntervalMs: getMarketDataRefreshInterval(process.env.MARKET_DATA_REFRESH_INTERVAL_MS)
});
const watchlistsHandler = createMarketWatchlistsHandler({
  repository: marketDataRepository,
  appOrigins: origins
});
const sectorDiscoveryWorker = new SectorDiscoveryWorker({
  repository: marketDataRepository,
  massiveKey: process.env.MASSIVE_API_KEY,
  polygonKey: process.env.POLYGON_API_KEY,
  schwabClient,
  config: sectorDiscoveryConfig
});
const gexbotConfig = getGexbotConfig(process.env);
const gexbotWorker = new GexbotWorker({
  repository: marketDataRepository,
  apiKey: gexbotConfig.apiKey,
  enabled: gexbotConfig.enabled,
  refreshIntervalMs: gexbotConfig.refreshIntervalMs
});
const marketDataHandler = createMarketDataHandler({
  worker: marketDataWorker,
  gexbotWorker,
  appOrigins: origins
});
const providerSettingsManager = new ProviderSettingsManager({
  repository: marketDataRepository,
  env: process.env,
  marketDataWorker,
  sectorDiscoveryWorker,
  gexbotWorker,
  schwabClient
});
await providerSettingsManager.initialize();
const providerSettingsHandler = createProviderSettingsHandler({
  manager: providerSettingsManager,
  isAuthenticated: (request) => isPositionSessionAuthenticated(request, positionsRepository),
  appOrigins: origins
});
const gexbotHandler = createGexbotHandler({
  worker: gexbotWorker,
  appOrigins: origins
});
const sectorDiscoveryHandler = createSectorDiscoveryHandler({
  worker: sectorDiscoveryWorker,
  appOrigins: origins
});
const schwabHandler = createSchwabHandler({
  client: schwabClient,
  providerSettingsManager,
  positionsRepository,
  chainConfig: sectorDiscoveryConfig,
  appOrigins: origins
});
const server = createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/schwab')) {
    schwabHandler(request, response);
    return;
  }
  if (pathname.startsWith('/api/gexbot')) {
    gexbotHandler(request, response);
    return;
  }
  if (pathname.startsWith('/api/provider-settings')) {
    providerSettingsHandler(request, response);
    return;
  }
  if (pathname.startsWith('/api/sector-discovery')) {
    sectorDiscoveryHandler(request, response);
    return;
  }
  if (pathname.startsWith('/api/watchlists')) {
    watchlistsHandler(request, response);
    return;
  }
  if (pathname.startsWith('/api/market-data')) {
    marketDataHandler(request, response);
    return;
  }
  handler(request, response);
});
const port = Number(process.env.PORT || process.env.POSITIONS_PORT || 3001);

server.listen(port, '0.0.0.0', () => {
  console.log(`Quantum Desk API listening on port ${port}`);
  marketDataWorker.start();
  sectorDiscoveryWorker.start();
  gexbotWorker.start();
});

const shutdown = async () => {
  schwabClient.setEnabled(false);
  marketDataWorker.stop();
  sectorDiscoveryWorker.stop();
  gexbotWorker.stop();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
