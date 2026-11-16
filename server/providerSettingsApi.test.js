import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createProviderSettingsHandler } from './providerSettingsApi.js';

test('requires a valid app session to change provider settings', async (t) => {
  let authenticated = false;
  const changes = [];
  const providers = [{
    id: 'finnhub',
    name: 'Finnhub',
    enabled: true,
    configured: true,
    credentialNames: ['FINNHUB_API_KEY']
  }];
  const manager = {
    async getSnapshot() {
      return { providers };
    },
    async setEnabled(providerId, enabled) {
      changes.push({ providerId, enabled });
      providers[0].enabled = enabled;
      return { providers };
    },
    async reset(providerId) {
      changes.push({ providerId, reset: true });
      providers[0].enabled = true;
      return { providers };
    }
  };
  const appOrigin = 'http://localhost:5173';
  const server = createServer(createProviderSettingsHandler({
    manager,
    isAuthenticated: async () => authenticated,
    appOrigins: [appOrigin]
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const url = `http://127.0.0.1:${server.address().port}/api/provider-settings`;
  const headers = { Origin: appOrigin, 'Content-Type': 'application/json' };
  const read = await fetch(url, { headers });
  assert.equal(read.status, 200);
  assert.equal(JSON.stringify(await read.json()).includes('apiKey'), false);

  const unauthorized = await fetch(`${url}/finnhub`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(changes, []);

  authenticated = true;
  const update = await fetch(`${url}/finnhub`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(update.status, 200);
  assert.deepEqual(changes, [{ providerId: 'finnhub', enabled: false }]);

  const reset = await fetch(`${url}/finnhub`, {
    method: 'DELETE',
    headers
  });
  assert.equal(reset.status, 200);
  assert.deepEqual(changes[1], { providerId: 'finnhub', reset: true });
});
