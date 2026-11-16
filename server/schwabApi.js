import { Buffer } from 'node:buffer';
import { hashPositionSessionToken, isPositionSessionAuthenticated, readPositionSessionToken } from './sessionAuth.js';
import { SchwabError } from './schwabClient.js';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_RETURNED_CONTRACTS = 1000;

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
      throw new SchwabError('Request body is too large.', 413);
    }
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new SchwabError('Request body must be valid JSON.', 400);
  }
};

const redirectToProviders = (response, appOrigin, result) => {
  const destination = new URL('/', appOrigin);
  destination.searchParams.set('page', 'providers');
  destination.searchParams.set('schwab', result);
  response.statusCode = 303;
  response.setHeader('Location', destination.toString());
  response.end();
};

export const createSchwabHandler = ({
  client,
  providerSettingsManager,
  positionsRepository,
  chainConfig,
  appOrigins
}) => {
  const allowedOrigins = new Set(appOrigins);
  const appReturnOrigin = appOrigins[0] || 'http://localhost:5173';

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const url = new URL(request.url, 'http://localhost');
    const isOAuthCallback = request.method === 'GET' && url.pathname === '/api/schwab/callback';
    const origin = request.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      response.setHeader('Vary', 'Origin');
    } else if (origin && !isOAuthCallback) {
      sendJson(response, 403, { error: 'Origin is not allowed' });
      return;
    }

    if (request.method === 'OPTIONS') {
      response.statusCode = 204;
      response.end();
      return;
    }

    if (!url.pathname.startsWith('/api/schwab')) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }

    try {
      if (request.method === 'GET' && url.pathname === '/api/schwab/status') {
        sendJson(response, 200, await client.getStatus());
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/schwab/chains') {
        if (!await isPositionSessionAuthenticated(request, positionsRepository)) {
          sendJson(response, 401, { error: 'Sign in on Data Providers to view Schwab option chains.' });
          return;
        }
        const symbol = url.searchParams.get('symbol')?.trim().toUpperCase();
        if (!symbol || symbol.length > 20 || !/^[A-Z0-9.-]+$/.test(symbol)) {
          sendJson(response, 400, { error: 'A valid ticker symbol is required.' });
          return;
        }
        const status = await client.getStatus();
        if (!status.configured) {
          sendJson(response, 200, {
            status: 'not_configured',
            error: 'Configure Schwab OAuth settings in the backend environment.'
          });
          return;
        }
        if (!status.connected) {
          sendJson(response, 200, {
            status: 'not_connected',
            error: 'Connect and authorize a Schwab account from Data Providers.'
          });
          return;
        }
        if (!status.enabled) {
          sendJson(response, 200, {
            status: 'disabled',
            error: 'Enable Charles Schwab in Data Providers to load option chains.'
          });
          return;
        }
        const contracts = await client.fetchOptionContracts(symbol, {
          minDte: chainConfig.minDte,
          maxDte: chainConfig.maxDte
        });
        sendJson(response, 200, {
          status: 'ready',
          provider: 'Charles Schwab',
          symbol,
          updatedAt: new Date().toISOString(),
          contractCount: contracts.length,
          truncated: contracts.length > MAX_RETURNED_CONTRACTS,
          contracts: contracts.slice(0, MAX_RETURNED_CONTRACTS)
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/schwab/callback') {
        const sessionToken = readPositionSessionToken(request);
        const authorized = sessionToken
          && await isPositionSessionAuthenticated(request, positionsRepository);
        if (!authorized) {
          redirectToProviders(response, appReturnOrigin, 'error');
          return;
        }
        await client.handleCallback({
          code: url.searchParams.get('code'),
          state: url.searchParams.get('state'),
          providerError: url.searchParams.get('error') || '',
          sessionHash: hashPositionSessionToken(sessionToken)
        });
        if (client.enabled) providerSettingsManager.sectorDiscoveryWorker.start();
        redirectToProviders(response, appReturnOrigin, 'connected');
        return;
      }

      if (url.pathname !== '/api/schwab/connect' && url.pathname !== '/api/schwab/disconnect') {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      if (request.method !== 'POST') {
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
      }
      if (!await isPositionSessionAuthenticated(request, positionsRepository)) {
        sendJson(response, 401, { error: 'Sign in to manage the Schwab connection.' });
        return;
      }

      if (url.pathname === '/api/schwab/connect') {
        const sessionToken = readPositionSessionToken(request);
        await readJsonBody(request);
        sendJson(response, 200, await client.createConnection(hashPositionSessionToken(sessionToken)));
        return;
      }

      await readJsonBody(request);
      await providerSettingsManager.setEnabled('schwab', false);
      await client.disconnect();
      sendJson(response, 200, { connected: false });
    } catch (error) {
      if (request.method === 'GET' && url.pathname === '/api/schwab/callback') {
        console.error('Schwab authorization callback failed:', error.message);
        redirectToProviders(response, appReturnOrigin, 'error');
        return;
      }
      if (error instanceof SchwabError) {
        sendJson(response, error.statusCode, { error: error.message });
        return;
      }
      console.error('Schwab API request failed:', error);
      sendJson(response, 500, { error: 'Schwab request could not be completed.' });
    }
  };
};
