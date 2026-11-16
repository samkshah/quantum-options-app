import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createPositionsHandler } from './positionsApi.js';
import { positionsToCsv } from './positionsCsv.js';

test('requires authentication and validates position writes', async (t) => {
  const positions = new Map();
  const sessions = new Set();
  let importCalls = 0;
  const repository = {
    list: async (status) => [...positions.values()].filter((position) => status === 'all' || position.status === status),
    createSession: async (hash) => sessions.add(hash),
    hasSession: async (hash) => sessions.has(hash),
    revokeSession: async (hash) => sessions.delete(hash),
    create: async (position) => {
      const saved = {
        ...position,
        id: 'a4d608b3-7c5e-45c8-84c6-11f198815d64',
        status: 'open',
        closedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        legs: position.legs.map((leg, index) => ({
          ...leg,
          id: index === 0
            ? 'bbd608b3-7c5e-45c8-84c6-11f198815d64'
            : 'cbd608b3-7c5e-45c8-84c6-11f198815d64',
          exitPrice: null,
          exitFees: 0
        }))
      };
      positions.set(saved.id, saved);
      return saved;
    },
    importMany: async (batch) => {
      importCalls += 1;
      return batch;
    },
    getById: async (id) => positions.get(id) || null,
    update: async (id, updated) => {
      const saved = { ...positions.get(id), ...updated };
      positions.set(id, saved);
      return saved;
    },
    close: async (id, details) => {
      const current = positions.get(id);
      const saved = {
        ...current,
        status: 'closed',
        closedAt: details.closedAt,
        legs: current.legs.map((leg) => ({
          ...leg,
          ...details.legs.find((closeLeg) => closeLeg.id === leg.id)
        }))
      };
      positions.set(id, saved);
      return saved;
    }
  };
  const appOrigin = 'http://localhost:5173';
  const server = createServer(createPositionsHandler({
    repository,
    password: 'a-strong-test-password',
    appOrigins: [appOrigin]
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const apiUrl = `http://127.0.0.1:${address.port}/api/positions`;
  const originHeaders = { Origin: appOrigin };

  const unauthorized = await fetch(apiUrl, { headers: originHeaders });
  assert.equal(unauthorized.status, 401);

  const rejectedOrigin = await fetch(`${apiUrl}/auth/session`, {
    headers: { Origin: 'https://untrusted.example' }
  });
  assert.equal(rejectedOrigin.status, 403);

  const login = await fetch(`${apiUrl}/auth/login`, {
    method: 'POST',
    headers: { ...originHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'a-strong-test-password' })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const list = await fetch(`${apiUrl}?status=open`, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).positions, []);

  const invalidCreate = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ underlying: 'MU', legs: [] })
  });
  assert.equal(invalidCreate.status, 400);
  assert.equal(positions.size, 0);

  const validCreate = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      underlying: 'mu',
      strategy: 'Bull Put Spread',
      openedAt: '2026-11-15T18:00:00.000Z',
      legs: [{
        optionType: 'put',
        side: 'sell',
        strike: 100,
        expiration: '2026-12-18',
        contracts: 1,
        entryPrice: 3
      }]
    })
  });
  assert.equal(validCreate.status, 201);
  const saved = (await validCreate.json()).position;
  assert.equal(saved.underlying, 'MU');
  assert.equal(saved.status, 'open');
  assert.equal(saved.legs.length, 1);

  const importPosition = {
    underlying: 'mu',
    strategy: 'Bull Put Spread',
    openedAt: '2026-11-15T18:00:00.000Z',
    notes: '',
    legs: [{
      optionType: 'put',
      side: 'sell',
      strike: 100,
      expiration: '2026-12-18',
      contracts: 1,
      entryPrice: 3
    }]
  };
  const importResponse = await fetch(`${apiUrl}/import`, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie, 'Content-Type': 'text/csv' },
    body: positionsToCsv([
      { ...importPosition, status: 'open' },
      {
        ...importPosition,
        status: 'closed',
        closedAt: '2026-11-16T18:00:00.000Z',
        legs: [{ ...importPosition.legs[0], exitPrice: 2.5 }]
      }
    ])
  });
  assert.equal(importResponse.status, 201);
  assert.deepEqual(await importResponse.json(), { importedCount: 2 });
  assert.equal(importCalls, 1);

  const invalidImport = await fetch(`${apiUrl}/import`, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie, 'Content-Type': 'text/csv' },
    body: positionsToCsv([importPosition, { ...importPosition, legs: [] }])
  });
  assert.equal(invalidImport.status, 400);
  assert.match((await invalidImport.json()).error, /CSV record 3/);
  assert.equal(importCalls, 1);

  const close = await fetch(`${apiUrl}/${saved.id}/close`, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      closedAt: '2026-11-16T18:00:00.000Z',
      legs: [{ id: saved.legs[0].id, exitPrice: 2.5, exitFees: 1 }]
    })
  });
  assert.equal(close.status, 200);
  const closedPosition = (await close.json()).position;
  assert.equal(closedPosition.status, 'closed');
  assert.equal(closedPosition.realizedPnl, 49);

  const history = await fetch(`${apiUrl}?status=closed`, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.equal((await history.json()).positions.length, 1);

  const exported = await fetch(`${apiUrl}/export.csv`, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /text\/csv/);
  assert.match(await exported.text(), /underlying,strategy,status/);

  const activeSession = await fetch(`${apiUrl}/auth/session`, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.deepEqual(await activeSession.json(), { authenticated: true });

  const logout = await fetch(`${apiUrl}/auth/logout`, {
    method: 'POST',
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.equal(logout.status, 200);
  const session = await fetch(`${apiUrl}/auth/session`, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.deepEqual(await session.json(), { authenticated: false });
  const afterLogout = await fetch(apiUrl, {
    headers: { ...originHeaders, Cookie: cookie }
  });
  assert.equal(afterLogout.status, 401);
});
