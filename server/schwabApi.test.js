import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createSchwabHandler } from './schwabApi.js';
import { hashPositionSessionToken, POSITION_SESSION_COOKIE } from './sessionAuth.js';

test('requires the app session to start OAuth and returns no credential values', async (t) => {
  const sessionToken = 'test-session-token';
  const calls = [];
  const client = {
    async getStatus() {
      return { configured: true, connected: false, credentialNames: ['SCHWAB_CLIENT_SECRET'] };
    },
    async createConnection(sessionHash) {
      calls.push(sessionHash);
      return { authorizationUrl: 'https://api.schwabapi.com/v1/oauth/authorize?state=opaque' };
    }
  };
  const positionsRepository = {
    async hasSession(tokenHash) {
      return tokenHash === hashPositionSessionToken(sessionToken);
    }
  };
  const server = createServer(createSchwabHandler({
    client,
    providerSettingsManager: { sectorDiscoveryWorker: { start() {} } },
    positionsRepository,
    appOrigins: ['http://localhost:5173']
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/schwab`;
  const statusResponse = await fetch(`${baseUrl}/status`);
  assert.equal(statusResponse.status, 200);
  assert.equal(JSON.stringify(await statusResponse.json()).includes('secret-value'), false);

  const unauthorized = await fetch(`${baseUrl}/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(calls, []);

  const connect = await fetch(`${baseUrl}/connect`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      Cookie: `${POSITION_SESSION_COOKIE}=${encodeURIComponent(sessionToken)}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({})
  });
  assert.equal(connect.status, 200);
  assert.deepEqual(calls, [hashPositionSessionToken(sessionToken)]);
});

test('requires authentication and bounds Schwab chain requests to a valid ticker', async (t) => {
  const sessionToken = 'chain-session-token';
  const requests = [];
  const client = {
    async getStatus() {
      return { configured: true, connected: true, enabled: true };
    },
    async fetchOptionContracts(symbol, range) {
      requests.push({ symbol, range });
      return [{
        details: { expiration_date: '2026-03-20' },
        day: { volume: 100 },
        open_interest: 200,
        greeks: { delta: 0.4 },
        last_quote: { bid: 1, ask: 1.1 },
        implied_volatility: 0.3
      }];
    }
  };
  const positionsRepository = {
    async hasSession(tokenHash) {
      return tokenHash === hashPositionSessionToken(sessionToken);
    }
  };
  const server = createServer(createSchwabHandler({
    client,
    providerSettingsManager: { sectorDiscoveryWorker: { start() {} } },
    positionsRepository,
    chainConfig: { minDte: 7, maxDte: 60 },
    appOrigins: ['http://localhost:5173']
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/schwab/chains`;
  const unauthorized = await fetch(`${baseUrl}?symbol=AAPL`);
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(requests, []);

  const headers = { Cookie: `${POSITION_SESSION_COOKIE}=${encodeURIComponent(sessionToken)}` };
  const invalid = await fetch(`${baseUrl}?symbol=%3Cscript%3E`, { headers });
  assert.equal(invalid.status, 400);
  assert.deepEqual(requests, []);

  const response = await fetch(`${baseUrl}?symbol=aapl`, { headers });
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert.equal(snapshot.status, 'ready');
  assert.equal(snapshot.symbol, 'AAPL');
  assert.equal(snapshot.contractCount, 1);
  assert.deepEqual(requests, [{ symbol: 'AAPL', range: { minDte: 7, maxDte: 60 } }]);
});
