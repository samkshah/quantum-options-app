const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;
const SYMBOL_REFRESH_WINDOW_MS = 60 * 1000;
const MAX_SYMBOL_REFRESHES_PER_WINDOW = 12;

const sendJson = (response, status, data) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(data));
};

const readJsonBody = async (request) => {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 2048) {
      const error = new Error('Request body is too large');
      error.statusCode = 413;
      throw error;
    }
  }
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error('Request body must be valid JSON');
    error.statusCode = 400;
    throw error;
  }
};

export const createGexbotHandler = ({
  worker,
  appOrigins,
  now = Date.now,
  manualRefreshCooldownMs = MANUAL_REFRESH_COOLDOWN_MS
}) => {
  const allowedOrigins = new Set(appOrigins);
  let lastManualRefreshAt = 0;
  const lastSymbolRefreshAt = new Map();
  const symbolRefreshRequests = [];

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
    if (pathname !== '/api/gexbot') {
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
        sendJson(response, 400, { error: 'Request body must be a JSON object' });
        return;
      }
      if (body.symbol !== undefined) {
        if (typeof body.symbol !== 'string' || !/^[A-Z0-9.-]{1,6}$/i.test(body.symbol.trim())) {
          sendJson(response, 400, { error: 'A valid ticker symbol is required' });
          return;
        }
        if (body.force !== undefined && typeof body.force !== 'boolean') {
          sendJson(response, 400, { error: 'force must be true or false' });
          return;
        }
        if (typeof worker.refreshSymbol !== 'function') {
          sendJson(response, 501, { error: 'On-demand GEX refresh is unavailable' });
          return;
        }
        const symbol = body.symbol.trim().toUpperCase();
        const requestTime = now();
        while (symbolRefreshRequests.length > 0
          && requestTime - symbolRefreshRequests[0] >= SYMBOL_REFRESH_WINDOW_MS) {
          symbolRefreshRequests.shift();
        }
        if (symbolRefreshRequests.length >= MAX_SYMBOL_REFRESHES_PER_WINDOW) {
          response.setHeader('Retry-After', Math.ceil(
            (SYMBOL_REFRESH_WINDOW_MS - (requestTime - symbolRefreshRequests[0])) / 1000
          ));
          sendJson(response, 429, { error: 'Too many GEX symbol refreshes. Please wait before requesting more.' });
          return;
        }
        const lastRefreshAt = lastSymbolRefreshAt.get(symbol) || 0;
        const elapsed = requestTime - lastRefreshAt;
        if (lastRefreshAt > 0 && elapsed < manualRefreshCooldownMs) {
          response.setHeader('Retry-After', Math.ceil((manualRefreshCooldownMs - elapsed) / 1000));
          sendJson(response, 429, { error: `${symbol} GEX data was refreshed recently. Please wait before refreshing it again.` });
          return;
        }
        lastSymbolRefreshAt.set(symbol, requestTime);
        symbolRefreshRequests.push(requestTime);
        if (lastSymbolRefreshAt.size > MAX_SYMBOL_REFRESHES_PER_WINDOW * 2) {
          for (const [cachedSymbol, refreshedAt] of lastSymbolRefreshAt) {
            if (requestTime - refreshedAt >= MANUAL_REFRESH_COOLDOWN_MS) {
              lastSymbolRefreshAt.delete(cachedSymbol);
            }
          }
        }
        sendJson(response, 200, await worker.refreshSymbol(symbol, { force: body.force !== false }));
        return;
      }

      const elapsed = now() - lastManualRefreshAt;
      if (lastManualRefreshAt > 0 && elapsed < manualRefreshCooldownMs) {
        response.setHeader('Retry-After', Math.ceil((manualRefreshCooldownMs - elapsed) / 1000));
        sendJson(response, 429, { error: 'GEX data was refreshed recently. Please wait before refreshing again.' });
        return;
      }
      lastManualRefreshAt = now();
      sendJson(response, 200, await worker.refresh());
    } catch (error) {
      console.error('GEXBot API request failed:', error);
      sendJson(response, error.statusCode || 500, {
        error: error.statusCode ? error.message : 'GEXBot service encountered an error'
      });
    }
  };
};
