import { Buffer } from 'node:buffer';
import { MAX_MARKET_SYMBOLS } from './defaultMarketSymbols.js';

const MAX_BODY_BYTES = 64 * 1024;
const TICKER_PATTERN = /^[A-Z0-9.-]+$/;

class WatchlistsValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WatchlistsValidationError';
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
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw new WatchlistsValidationError('Request body is too large');
    }
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new WatchlistsValidationError('Request body must be valid JSON');
  }
};

const normalizeTickerList = (value, label) => {
  if (!Array.isArray(value)) throw new WatchlistsValidationError(`${label} must be an array`);
  if (value.some((ticker) => typeof ticker !== 'string')) {
    throw new WatchlistsValidationError(`${label} entries must be ticker text`);
  }

  const tickers = [...new Set(value.map((ticker) => ticker.trim().toUpperCase()).filter(Boolean))];
  if (tickers.length > MAX_MARKET_SYMBOLS) {
    throw new WatchlistsValidationError(`${label} can contain at most ${MAX_MARKET_SYMBOLS} tickers`);
  }
  if (tickers.some((ticker) => ticker.length > 20 || !TICKER_PATTERN.test(ticker))) {
    throw new WatchlistsValidationError(`${label} contains an invalid ticker`);
  }
  return tickers;
};

const normalizeWatchlists = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !body.watchlists) {
    throw new WatchlistsValidationError('watchlists must include equities and indexes arrays');
  }
  const watchlists = {
    equities: normalizeTickerList(body.watchlists.equities, 'equities'),
    indexes: normalizeTickerList(body.watchlists.indexes, 'indexes')
  };
  if (new Set([...watchlists.equities, ...watchlists.indexes]).size > MAX_MARKET_SYMBOLS) {
    throw new WatchlistsValidationError(`Watchlists can contain at most ${MAX_MARKET_SYMBOLS} unique tickers`);
  }
  return watchlists;
};

export const createMarketWatchlistsHandler = ({ repository, appOrigins }) => {
  const allowedOrigins = new Set(appOrigins);

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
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

    if (new URL(request.url, 'http://localhost').pathname !== '/api/watchlists') {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }

    try {
      if (request.method === 'GET') {
        sendJson(response, 200, { watchlists: await repository.getWatchlists() });
        return;
      }

      if (request.method !== 'POST' && request.method !== 'PUT') {
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
      }

      const body = await readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new WatchlistsValidationError('Request body must be an object');
      }
      const watchlists = normalizeWatchlists(body);
      if (request.method === 'POST') {
        if (body.action !== 'initialize') {
          throw new WatchlistsValidationError('Action must be initialize');
        }
        sendJson(response, 200, { watchlists: await repository.initializeWatchlists(watchlists) });
        return;
      }

      sendJson(response, 200, { watchlists: await repository.saveWatchlists(watchlists) });
    } catch (error) {
      if (error instanceof WatchlistsValidationError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      console.error('Watchlists API request failed:', error);
      sendJson(response, 500, { error: 'Watchlists could not be saved' });
    }
  };
};
