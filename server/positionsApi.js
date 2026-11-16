import { Buffer } from 'node:buffer';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  POSITION_SESSION_COOKIE,
  hashPositionSessionToken,
  isPositionSessionAuthenticated,
  readPositionSessionToken
} from './sessionAuth.js';
import {
  calculateRealizedPnl,
  ValidationError,
  validateCloseInput,
  validateImportedPosition,
  validatePositionInput
} from './positionsModel.js';
import { parsePositionsCsv, positionsToCsv } from './positionsCsv.js';
import { PositionConflictError, PositionNotFoundError } from './positionsRepository.js';

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;
const MAX_BODY_BYTES = 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const secureEqual = (left, right) => {
  const leftHash = createHash('sha256').update(left).digest();
  const rightHash = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
};

const createSessionToken = () => randomBytes(32).toString('base64url');

const cookieValue = (token, { secureCookie, sameSite }, maxAge) => {
  const attributes = [
    `${POSITION_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAge}`,
    `SameSite=${sameSite}`
  ];
  if (secureCookie) attributes.push('Secure');
  return attributes.join('; ');
};

const sendJson = (response, status, data) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(data));
};

const readTextBody = async (request) => {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new ValidationError('Request body is too large');
  }
  return body;
};

const readJsonBody = async (request) => {
  const body = await readTextBody(request);
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
};

const positionWithSummary = (position) => ({
  ...position,
  realizedPnl: position.status === 'closed' ? calculateRealizedPnl(position.legs) : null
});

const sendCsv = (response, status, csv) => {
  response.statusCode = status;
  response.setHeader('Content-Type', 'text/csv; charset=utf-8');
  response.setHeader('Content-Disposition', 'attachment; filename="quantum-positions.csv"');
  response.end(csv);
};

export const createPositionsHandler = ({
  repository,
  password,
  appOrigins,
  secureCookie = false,
  sameSite = 'Lax'
}) => {
  if (!repository || typeof repository.hasSession !== 'function'
    || typeof password !== 'string' || password.length < 12) {
    throw new Error('Positions API requires a repository with session storage and a strong POSITION_PASSWORD');
  }
  const allowedOrigins = new Set(appOrigins);
  const failedLogins = new Map();
  if (!['Lax', 'Strict', 'None'].includes(sameSite)) throw new Error('COOKIE_SAME_SITE must be Lax, Strict, or None');
  if (sameSite === 'None' && !secureCookie) throw new Error('SameSite=None requires secure cookies');
  const isAuthenticated = (request) => isPositionSessionAuthenticated(request, repository);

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

    const url = new URL(request.url, 'http://localhost');
    const pathname = url.pathname;
    const basePath = '/api/positions';

    try {
      if (pathname === `${basePath}/health` && request.method === 'GET') {
        sendJson(response, 200, { status: 'ok' });
        return;
      }

      if (pathname === `${basePath}/auth/session` && request.method === 'GET') {
        sendJson(response, 200, { authenticated: await isAuthenticated(request) });
        return;
      }

      if (pathname === `${basePath}/auth/login` && request.method === 'POST') {
        const body = await readJsonBody(request);
        const now = Date.now();
        for (const [ip, attempt] of failedLogins) {
          if (now - attempt.startedAt >= LOGIN_WINDOW_MS) failedLogins.delete(ip);
        }
        const clientIp = request.socket.remoteAddress || 'unknown';
        const attempt = failedLogins.get(clientIp);
        if (attempt && now - attempt.startedAt < LOGIN_WINDOW_MS && attempt.count >= MAX_FAILED_LOGINS) {
          response.setHeader('Retry-After', Math.ceil((LOGIN_WINDOW_MS - (now - attempt.startedAt)) / 1000));
          sendJson(response, 429, { error: 'Too many sign-in attempts. Try again later.' });
          return;
        }
        if (typeof body.password !== 'string' || !secureEqual(body.password, password)) {
          const current = attempt && now - attempt.startedAt < LOGIN_WINDOW_MS
            ? attempt
            : { startedAt: now, count: 0 };
          failedLogins.set(clientIp, { ...current, count: current.count + 1 });
          sendJson(response, 401, { error: 'Invalid password' });
          return;
        }
        failedLogins.delete(clientIp);
        const expiresAt = Date.now() + SESSION_TTL_SECONDS * 1000;
        const token = createSessionToken();
        await repository.createSession(hashPositionSessionToken(token), new Date(expiresAt).toISOString());
        response.setHeader('Set-Cookie', cookieValue(token, {
          secureCookie,
          sameSite
        }, SESSION_TTL_SECONDS));
        sendJson(response, 200, { authenticated: true });
        return;
      }

      if (pathname === `${basePath}/auth/logout` && request.method === 'POST') {
        response.setHeader('Set-Cookie', cookieValue('', { secureCookie, sameSite }, 0));
        const token = readPositionSessionToken(request);
        if (token) await repository.revokeSession(hashPositionSessionToken(token));
        sendJson(response, 200, { authenticated: false });
        return;
      }

      if (!pathname.startsWith(`${basePath}/`) && pathname !== basePath) {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      if (!await isAuthenticated(request)) {
        sendJson(response, 401, { error: 'Sign in to access saved positions' });
        return;
      }

      if (pathname === `${basePath}/export.csv` && request.method === 'GET') {
        const positions = await repository.list('all');
        sendCsv(response, 200, positionsToCsv(positions));
        return;
      }

      if (pathname === `${basePath}/import` && request.method === 'POST') {
        let importedPositions;
        try {
          importedPositions = parsePositionsCsv(await readTextBody(request));
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          throw new ValidationError(error.message);
        }
        const positions = importedPositions.map((position, index) => {
          try {
            return validateImportedPosition(position);
          } catch (error) {
            if (error instanceof ValidationError) {
              throw new ValidationError(`CSV record ${index + 2}: ${error.message}`);
            }
            throw error;
          }
        });
        const imported = await repository.importMany(positions);
        sendJson(response, 201, { importedCount: imported.length });
        return;
      }

      if (pathname === basePath && request.method === 'GET') {
        const status = url.searchParams.get('status') || 'all';
        if (!['all', 'open', 'closed'].includes(status)) throw new ValidationError('Status must be all, open, or closed');
        const positions = await repository.list(status);
        sendJson(response, 200, { positions: positions.map(positionWithSummary) });
        return;
      }

      if (pathname === basePath && request.method === 'POST') {
        const position = await repository.create(validatePositionInput(await readJsonBody(request)));
        sendJson(response, 201, { position: positionWithSummary(position) });
        return;
      }

      const match = pathname.match(/^\/api\/positions\/([^/]+)(\/close)?$/);
      if (!match || !UUID_PATTERN.test(match[1])) {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      const [, id, closePath] = match;

      if (!closePath && request.method === 'GET') {
        const position = await repository.getById(id);
        if (!position) throw new PositionNotFoundError();
        sendJson(response, 200, { position: positionWithSummary(position) });
        return;
      }

      if (!closePath && request.method === 'PUT') {
        const position = await repository.update(id, validatePositionInput(await readJsonBody(request)));
        sendJson(response, 200, { position: positionWithSummary(position) });
        return;
      }

      if (closePath && request.method === 'POST') {
        const existing = await repository.getById(id);
        if (!existing) throw new PositionNotFoundError();
        const closeDetails = validateCloseInput(await readJsonBody(request), existing.legs.map((leg) => leg.id));
        if (new Date(closeDetails.closedAt) < new Date(existing.openedAt)) {
          throw new ValidationError('Close date cannot be before the open date');
        }
        const position = await repository.close(id, closeDetails);
        sendJson(response, 200, { position: positionWithSummary(position) });
        return;
      }

      sendJson(response, 405, { error: 'Method not allowed' });
    } catch (error) {
      if (error instanceof ValidationError) {
        sendJson(response, 400, { error: error.message });
      } else if (error instanceof PositionNotFoundError) {
        sendJson(response, 404, { error: error.message });
      } else if (error instanceof PositionConflictError) {
        sendJson(response, 409, { error: error.message });
      } else {
        console.error('Positions API request failed:', error);
        sendJson(response, 500, { error: 'Positions service encountered an error' });
      }
    }
  };
};
