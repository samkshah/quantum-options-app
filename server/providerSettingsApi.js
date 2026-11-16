import { Buffer } from 'node:buffer';
import { ProviderSettingsError } from './providerSettings.js';

const MAX_BODY_BYTES = 16 * 1024;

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
      throw new ProviderSettingsError('Request body is too large');
    }
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new ProviderSettingsError('Request body must be valid JSON');
  }
};

export const createProviderSettingsHandler = ({ manager, isAuthenticated, appOrigins }) => {
  const allowedOrigins = new Set(appOrigins);

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
      response.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, DELETE, OPTIONS');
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

    const url = new URL(request.url, 'http://localhost');
    const match = url.pathname.match(/^\/api\/provider-settings(?:\/([a-zA-Z]+))?$/);
    if (!match) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }
    const providerId = match[1];

    try {
      if (request.method === 'GET' && !providerId) {
        sendJson(response, 200, await manager.getSnapshot());
        return;
      }

      if ((request.method !== 'PATCH' && request.method !== 'DELETE') || !providerId) {
        sendJson(response, 405, { error: 'Use GET for settings, PATCH a provider to enable or disable it, or DELETE to restore its server default' });
        return;
      }
      if (!await isAuthenticated(request)) {
        sendJson(response, 401, { error: 'Sign in to manage data providers' });
        return;
      }

      if (request.method === 'PATCH') {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.enabled !== 'boolean') {
          throw new ProviderSettingsError('enabled must be true or false');
        }
        sendJson(response, 200, await manager.setEnabled(providerId, body.enabled));
        return;
      }

      sendJson(response, 200, await manager.reset(providerId));
    } catch (error) {
      if (error instanceof ProviderSettingsError) {
        sendJson(response, error.statusCode, { error: error.message });
        return;
      }
      console.error('Provider settings request failed:', error);
      sendJson(response, 500, { error: 'Provider settings could not be updated' });
    }
  };
};
