import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createMarketWatchlistsHandler } from './marketWatchlistsApi.js';

const startTestServer = async (t) => {
  let storedWatchlists = null;
  const repository = {
    getWatchlists: async () => storedWatchlists,
    initializeWatchlists: async (watchlists) => {
      if (!storedWatchlists) storedWatchlists = watchlists;
      return storedWatchlists;
    },
    saveWatchlists: async (watchlists) => {
      storedWatchlists = watchlists;
      return storedWatchlists;
    }
  };
  const origin = 'http://localhost:5173';
  const server = createServer(createMarketWatchlistsHandler({
    repository,
    appOrigins: [origin]
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return {
    origin,
    url: `http://127.0.0.1:${server.address().port}/api/watchlists`
  };
};

test('initializes watchlists once, persists edits, and serves the saved lists', async (t) => {
  const { origin, url } = await startTestServer(t);
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const initialized = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'initialize',
      watchlists: { equities: [' mu ', 'NVDA', 'MU'], indexes: ['spy'] }
    })
  });
  assert.equal(initialized.status, 200);
  assert.deepEqual((await initialized.json()).watchlists, {
    equities: ['MU', 'NVDA'],
    indexes: ['SPY']
  });

  const repeatedInitialization = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'initialize',
      watchlists: { equities: ['AAPL'], indexes: [] }
    })
  });
  assert.deepEqual((await repeatedInitialization.json()).watchlists, {
    equities: ['MU', 'NVDA'],
    indexes: ['SPY']
  });

  const updated = await fetch(url, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ watchlists: { equities: ['AAPL'], indexes: ['QQQ'] } })
  });
  assert.equal(updated.status, 200);
  assert.deepEqual((await updated.json()).watchlists, {
    equities: ['AAPL'],
    indexes: ['QQQ']
  });

  const loaded = await fetch(url, { headers: { Origin: origin } });
  assert.deepEqual((await loaded.json()).watchlists, {
    equities: ['AAPL'],
    indexes: ['QQQ']
  });
});

test('rejects invalid watchlist symbols and origins', async (t) => {
  const { origin, url } = await startTestServer(t);
  const invalidList = await fetch(url, {
    method: 'PUT',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ watchlists: { equities: ['AAPL;DROP'], indexes: [] } })
  });
  assert.equal(invalidList.status, 400);

  const rejectedOrigin = await fetch(url, {
    method: 'GET',
    headers: { Origin: 'https://untrusted.example' }
  });
  assert.equal(rejectedOrigin.status, 403);
});
