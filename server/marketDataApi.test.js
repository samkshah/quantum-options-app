import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createMarketDataHandler } from './marketDataApi.js';

test('serves snapshots, validates watchlists, and limits refresh requests', async (t) => {
  const appOrigin = 'http://localhost:5173';
  let now = 1000;
  let symbols = ['AAPL'];
  let refreshCount = 0;
  const refreshedSymbols = [];
  const refreshOrder = [];
  const worker = {
    getSnapshot: async () => ({ quotes: {}, updatedAt: null }),
    getSymbols: async () => symbols,
    configureSymbols: async (nextSymbols) => {
      symbols = nextSymbols;
      return { quotes: {}, symbols };
    },
    refresh: async () => {
      refreshCount += 1;
      return { updatedAt: '2026-11-15T00:00:00.000Z' };
    },
    refreshSymbol: async (symbol) => {
      refreshedSymbols.push(symbol);
      refreshOrder.push('market');
      return { quotes: { [symbol]: { price: 10 } } };
    }
  };
  const gexbotWorker = {
    refreshSymbol: async (symbol, options) => {
      refreshOrder.push('gexbot');
      return { status: 'ready', symbols: { [symbol]: {} }, force: options.force };
    }
  };
  const server = createServer(createMarketDataHandler({
    worker,
    gexbotWorker,
    appOrigins: [appOrigin],
    now: () => now,
    manualRefreshCooldownMs: 10_000
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const apiUrl = `http://127.0.0.1:${server.address().port}/api/market-data`;
  const headers = { Origin: appOrigin, 'Content-Type': 'application/json' };
  const snapshot = await fetch(apiUrl, { headers });
  assert.equal(snapshot.status, 200);
  assert.deepEqual(await snapshot.json(), { quotes: {}, updatedAt: null });

  const configured = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'configure', symbols: ['msft', 'AAPL'] })
  });
  assert.equal(configured.status, 200);
  assert.deepEqual(symbols, ['MSFT', 'AAPL']);

  const tooSoon = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'configure', symbols: ['GOOGL'] })
  });
  assert.equal(tooSoon.status, 429);

  const invalidSymbols = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'configure', symbols: ['GOOGL', 123] })
  });
  assert.equal(invalidSymbols.status, 400);

  now += 20_000;
  const refreshed = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'refresh' })
  });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshCount, 1);
  const refreshTooSoon = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'refresh' })
  });
  assert.equal(refreshTooSoon.status, 429);

  const selectedTickerRefresh = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'refresh-symbol', symbol: 'aapl' })
  });
  assert.equal(selectedTickerRefresh.status, 200);
  const selectedTickerSnapshot = await selectedTickerRefresh.json();
  assert.deepEqual(refreshedSymbols, ['AAPL']);
  assert.deepEqual(refreshOrder, ['market', 'gexbot']);
  assert.equal(selectedTickerSnapshot.gexbotSnapshot.force, true);
  const selectedTickerTooSoon = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'refresh-symbol', symbol: 'AAPL' })
  });
  assert.equal(selectedTickerTooSoon.status, 429);

  const unconfiguredTickerRefresh = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'refresh-symbol', symbol: 'TSLA' })
  });
  assert.equal(unconfiguredTickerRefresh.status, 400);
});
