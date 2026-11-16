import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createSectorDiscoveryHandler } from './sectorDiscoveryApi.js';

test('serves the scheduled discovery snapshot and enforces allowed origins', async (t) => {
  const origin = 'http://localhost:5173';
  const worker = {
    getSnapshot: async () => ({ status: 'pending', groups: [] })
  };
  const server = createServer(createSectorDiscoveryHandler({ worker, appOrigins: [origin] }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const url = `http://127.0.0.1:${server.address().port}/api/sector-discovery`;
  const response = await fetch(url, { headers: { Origin: origin } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(await response.json(), { status: 'pending', groups: [] });

  const unsupportedMethod = await fetch(url, { method: 'POST' });
  assert.equal(unsupportedMethod.status, 405);
});
