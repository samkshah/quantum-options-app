import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { SchwabClient } from './schwabClient.js';

const NOW = Date.parse('2026-02-01T12:00:00.000Z');
const encryptionKey = Buffer.alloc(32, 7).toString('base64');
const configuredEnv = {
  SCHWAB_CLIENT_ID: 'client-id',
  SCHWAB_CLIENT_SECRET: 'client-secret-value',
  SCHWAB_REDIRECT_URI: 'http://localhost:3001/api/schwab/callback',
  SCHWAB_TOKEN_ENCRYPTION_KEY: encryptionKey
};

const createHarness = (
  fetchImpl = async () => ({ ok: true, json: async () => ({}) }),
  now = () => NOW
) => {
  const states = new Map();
  let tokenRow = null;
  const repository = {
    async saveOAuthState(stateHash, sessionHash, expiresAt) {
      states.set(stateHash, { sessionHash, expiresAt });
    },
    async consumeOAuthState(stateHash, sessionHash) {
      const state = states.get(stateHash);
      if (!state || state.sessionHash !== sessionHash) return false;
      states.delete(stateHash);
      return true;
    },
    async saveTokens(encryptedTokens, accessTokenExpiresAt, refreshTokenExpiresAt) {
      tokenRow = { encrypted_tokens: encryptedTokens, access_token_expires_at: accessTokenExpiresAt, refresh_token_expires_at: refreshTokenExpiresAt };
    },
    async getTokens() {
      return tokenRow;
    },
    async deleteTokens() {
      tokenRow = null;
    }
  };
  const client = new SchwabClient({
    repository,
    env: configuredEnv,
    fetchImpl,
    now,
    logger: { error() {} }
  });
  return { client, repository, states, getTokenRow: () => tokenRow };
};

test('requires a valid backend OAuth configuration and does not expose credential values', async () => {
  const client = new SchwabClient({
    repository: { async getTokens() { return null; } },
    env: { ...configuredEnv, SCHWAB_TOKEN_ENCRYPTION_KEY: 'too-short' }
  });
  const status = await client.getStatus();
  assert.equal(status.configured, false);
  assert.ok(status.missing.some((value) => value.includes('32-byte')));
  assert.equal(JSON.stringify(status).includes(configuredEnv.SCHWAB_CLIENT_SECRET), false);
});

test('uses one-time session-bound OAuth state and encrypts tokens before storing them', async () => {
  const { client, getTokenRow, states } = createHarness(async () => ({
    ok: true,
    async json() {
      return {
        access_token: 'access-token-value',
        refresh_token: 'refresh-token-value',
        expires_in: 1800,
        refresh_token_expires_in: 604800
      };
    }
  }));
  const sessionHash = 'session-hash';
  const { authorizationUrl } = await client.createConnection(sessionHash);
  const authorization = new URL(authorizationUrl);
  const state = authorization.searchParams.get('state');
  const stateHash = createHash('sha256').update(state).digest('hex');
  assert.equal(authorization.origin, 'https://api.schwabapi.com');
  assert.equal(authorization.searchParams.get('client_id'), configuredEnv.SCHWAB_CLIENT_ID);
  assert.equal(states.has(stateHash), true);

  await client.handleCallback({ code: 'authorization-code', state, sessionHash });
  const stored = getTokenRow();
  assert.ok(stored.encrypted_tokens.startsWith('v1.'));
  assert.equal(stored.encrypted_tokens.includes('access-token-value'), false);
  assert.equal(stored.encrypted_tokens.includes('refresh-token-value'), false);
  assert.equal(client.isReady(), false);
  client.setEnabled(true);
  assert.equal(client.isReady(), true);
  await assert.rejects(client.handleCallback({ code: 'authorization-code', state, sessionHash }), /expired or could not be verified/);
});

test('normalizes Schwab option-chain fields to the liquidity screener shape', async () => {
  let chainAuthorization = '';
  const { client } = createHarness(async (url, options) => {
    if (url.toString() === 'https://api.schwabapi.com/v1/oauth/token') {
      return {
        ok: true,
        async json() {
          return {
            access_token: 'access-token-value',
            refresh_token: 'refresh-token-value',
            expires_in: 1800,
            refresh_token_expires_in: 604800
          };
        }
      };
    }
    chainAuthorization = options.headers.Authorization;
    return {
      ok: true,
      async json() {
        return {
          callExpDateMap: {
            '2026-03-20:47': {
              '100.0': [{
                symbol: 'AAPL  260320C00100000',
                expirationDate: '2026-03-20T00:00:00.000+00:00',
                putCall: 'CALL',
                strikePrice: 100,
                bid: 1.1,
                ask: 1.2,
                totalVolume: 800,
                openInterest: 1200,
                delta: 0.45,
                volatility: 32.5
              }]
            }
          },
          putExpDateMap: {}
        };
      }
    };
  });
  const sessionHash = 'session-hash';
  const { authorizationUrl } = await client.createConnection(sessionHash);
  const state = new URL(authorizationUrl).searchParams.get('state');
  await client.handleCallback({ code: 'authorization-code', state, sessionHash });

  const contracts = await client.fetchOptionContracts('AAPL', { minDte: 7, maxDte: 60, now: NOW });
  assert.equal(contracts.length, 1);
  assert.deepEqual(contracts[0], {
    details: { expiration_date: '2026-03-20' },
    day: { volume: 800 },
    open_interest: 1200,
    greeks: { delta: 0.45 },
    last_quote: { bid: 1.1, ask: 1.2 },
    implied_volatility: 0.325,
    ticker: 'AAPL  260320C00100000',
    strike: 100,
    option_type: 'call'
  });
  assert.equal(chainAuthorization, 'Bearer access-token-value');
});

test('refreshes expiring access tokens and keeps a rotated refresh token', async () => {
  let now = NOW;
  const refreshRequests = [];
  const { client } = createHarness(async (url, options) => {
    if (url.toString() !== 'https://api.schwabapi.com/v1/oauth/token') {
      throw new Error('Unexpected non-token request');
    }
    const body = options.body.toString();
    if (body.includes('grant_type=authorization_code')) {
      return {
        ok: true,
        async json() {
          return {
            access_token: 'initial-access',
            refresh_token: 'initial-refresh',
            expires_in: 30,
            refresh_token_expires_in: 604800
          };
        }
      };
    }
    refreshRequests.push(body);
    const rotation = refreshRequests.length;
    return {
      ok: true,
      async json() {
        return {
          access_token: `refreshed-access-${rotation}`,
          refresh_token: `refreshed-refresh-${rotation}`,
          expires_in: 1800,
          refresh_token_expires_in: 604800
        };
      }
    };
  }, () => now);
  const sessionHash = 'session-hash';
  const { authorizationUrl } = await client.createConnection(sessionHash);
  const state = new URL(authorizationUrl).searchParams.get('state');
  await client.handleCallback({ code: 'authorization-code', state, sessionHash });

  assert.equal(await client.getAccessToken(), 'refreshed-access-1');
  now += 31 * 60 * 1000;
  assert.equal(await client.getAccessToken(), 'refreshed-access-2');
  assert.match(refreshRequests[0], /refresh_token=initial-refresh/);
  assert.match(refreshRequests[1], /refresh_token=refreshed-refresh-1/);
});
