import { Buffer } from 'node:buffer';
import { MAX_MARKET_SYMBOLS } from './defaultMarketSymbols.js';

const MAX_BODY_BYTES = 64 * 1024;
const CONFIGURE_COOLDOWN_MS = 15 * 1000;
const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;

class MarketDataValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MarketDataValidationError';
  }
}

const sendJson = (response, status, data) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(data));
};

const readJsonBody = async (request) => {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new MarketDataValidationError('Request body is too large');
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new MarketDataValidationError('Request body must be valid JSON');
  }
};

const normalizeSymbols = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.symbols)) {
    throw new MarketDataValidationError('symbols must be an array');
  }
  if (body.symbols.some((symbol) => typeof symbol !== 'string')) {
    throw new MarketDataValidationError('Each market symbol must be text');
  }
  const symbols = [...new Set(body.symbols
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean))];
  if (symbols.length === 0 || symbols.length > MAX_MARKET_SYMBOLS) {
    throw new MarketDataValidationError(`Configure between 1 and ${MAX_MARKET_SYMBOLS} market symbols`);
  }
  if (symbols.some((symbol) => symbol.length > 20 || !/^[A-Z0-9.-]+$/.test(symbol))) {
    throw new MarketDataValidationError('Each ticker can contain only letters, numbers, periods, and hyphens');
  }
  return symbols;
};

export const createMarketDataHandler = ({
  worker,
  gexbotWorker,
  appOrigins,
  now = Date.now,
  manualRefreshCooldownMs = MANUAL_REFRESH_COOLDOWN_MS
}) => {
  const allowedOrigins = new Set(appOrigins);
  let lastManualRefreshAt = 0;
  const lastSymbolRefreshAt = new Map();
  let lastConfigureAt = 0;

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      response.setHeader('Vary', 'Origin');
    } else if (origin) {
      sendJson(response, 403, { error: 'Origin is not allowed' });
      return;
    }

    if (request.method === 'OPTIONS') {
      response.statusCode = 204;
      response.end();
      return;
    }

    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname !== '/api/market-data') {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }

    try {
      if (request.method === 'GET') {
        sendJson(response, 200, await worker.getSnapshot());
        return;
      }

      if (request.method !== 'POST') {
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
      }

      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new MarketDataValidationError('Request body must be an object');
      }
      if (body.action === 'configure') {
        const symbols = normalizeSymbols(body);
        const currentSymbols = await worker.getSymbols();
        const requestedSymbols = new Set(symbols);
        const changed = currentSymbols.length !== symbols.length
          || currentSymbols.some((symbol) => !requestedSymbols.has(symbol));
        const elapsed = now() - lastConfigureAt;
        if (changed && lastConfigureAt > 0 && elapsed < CONFIGURE_COOLDOWN_MS) {
          response.setHeader('Retry-After', Math.ceil((CONFIGURE_COOLDOWN_MS - elapsed) / 1000));
          sendJson(response, 429, { error: 'Watchlist was updated recently. Please wait before changing it again.' });
          return;
        }
        if (changed) lastConfigureAt = now();
        sendJson(response, 200, await worker.configureSymbols(symbols));
        return;
      }

      if (body.action === 'refresh') {
        const elapsed = now() - lastManualRefreshAt;
        if (lastManualRefreshAt > 0 && elapsed < manualRefreshCooldownMs) {
          response.setHeader('Retry-After', Math.ceil((manualRefreshCooldownMs - elapsed) / 1000));
          sendJson(response, 429, { error: 'Market data was refreshed recently. Please wait before refreshing again.' });
          return;
        }
        lastManualRefreshAt = now();
        sendJson(response, 200, await worker.refresh());
        return;
      }

      if (body.action === 'refresh-symbol') {
        const [symbol] = normalizeSymbols({ symbols: [body.symbol] });
        const configuredSymbols = await worker.getSymbols();
        if (!configuredSymbols.includes(symbol)) {
          throw new MarketDataValidationError(`${symbol} is not in the configured market-data symbols`);
        }
        if (typeof worker.refreshSymbol !== 'function') {
          sendJson(response, 501, { error: 'Selected-symbol refresh is unavailable' });
          return;
        }

        const elapsed = now() - (lastSymbolRefreshAt.get(symbol) || 0);
        if (lastSymbolRefreshAt.has(symbol) && elapsed < manualRefreshCooldownMs) {
          response.setHeader('Retry-After', Math.ceil((manualRefreshCooldownMs - elapsed) / 1000));
          sendJson(response, 429, { error: `${symbol} was refreshed recently. Please wait before refreshing it again.` });
          return;
        }
        lastSymbolRefreshAt.set(symbol, now());
        const marketSnapshot = await worker.refreshSymbol(symbol);
        const gexbotSnapshot = gexbotWorker
          ? await gexbotWorker.refreshSymbol(symbol, { force: true })
          : null;
        sendJson(response, 200, {
          ...marketSnapshot,
          ...(gexbotSnapshot ? { gexbotSnapshot } : {})
        });
        return;
      }

      sendJson(response, 400, { error: 'Action must be configure, refresh, or refresh-symbol' });
    } catch (error) {
      if (error instanceof MarketDataValidationError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      console.error('Market-data API request failed:', error);
      sendJson(response, 500, { error: 'Market-data service encountered an error' });
    }
  };
};
