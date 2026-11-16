import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createGexbotHandler } from './gexbotApi.js';

test('serves GEXBot snapshots and rate-limits manual refreshes', async (t) => {
  const appOrigin = 'http://localhost:5173';
  let now = 1000;
  let refreshCount = 0;
  const symbolRefreshes = [];
  const worker = {
    async getSnapshot() {
      return { status: 'ready', provider: 'GEXBot Classic', symbols: {} };
    },
    async refresh() {
      refreshCount += 1;
      return { status: 'ready', provider: 'GEXBot Classic', symbols: {} };
    },
    async refreshSymbol(symbol, options) {
      symbolRefreshes.push({ symbol, options });
      return { status: 'ready', provider: 'GEXBot Classic', symbols: { [symbol]: {} } };
    }
  };
  const server = createServer(createGexbotHandler({
    worker,
    appOrigins: [appOrigin],
    now: () => now,
    manualRefreshCooldownMs: 10_000
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const apiUrl = `http://127.0.0.1:${server.address().port}/api/gexbot`;
  const headers = { Origin: appOrigin };
  const read = await fetch(apiUrl, { headers });
  assert.equal(read.status, 200);
  assert.equal((await read.json()).provider, 'GEXBot Classic');

  const firstRefresh = await fetch(apiUrl, { method: 'POST', headers });
  assert.equal(firstRefresh.status, 200);
  assert.equal(refreshCount, 1);
  const tooSoon = await fetch(apiUrl, { method: 'POST', headers });
  assert.equal(tooSoon.status, 429);

  now += 10_001;
  const nextRefresh = await fetch(apiUrl, { method: 'POST', headers });
  assert.equal(nextRefresh.status, 200);
  assert.equal(refreshCount, 2);

  const selectedRefresh = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'tsm', force: false })
  });
  assert.equal(selectedRefresh.status, 200);
  assert.deepEqual(symbolRefreshes[0], { symbol: 'TSM', options: { force: false } });
  const selectedTooSoon = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'TSM' })
  });
  assert.equal(selectedTooSoon.status, 429);
  const invalidSymbol = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'bad ticker' })
  });
  assert.equal(invalidSymbol.status, 400);

  const additionalSymbols = Array.from({ length: 11 }, (_, index) => `A${index + 1}`);
  for (const symbol of additionalSymbols) {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol })
    });
    assert.equal(response.status, 200);
  }
  const overWindowLimit = await fetch(apiUrl, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'ZZZ' })
  });
  assert.equal(overWindowLimit.status, 429);
});

