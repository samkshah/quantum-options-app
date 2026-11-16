import test from 'node:test';
import assert from 'node:assert/strict';
import { ProviderSettingsManager } from './providerSettings.js';

const createHarness = (env, initialOverrides = {}, schwabStatus = {}) => {
  const overrides = { ...initialOverrides };
  const calls = [];
  const repository = {
    async getProviderSettings() {
      return { ...overrides };
    },
    async setProviderSetting(providerId, enabled) {
      overrides[providerId] = enabled;
    },
    async resetProviderSetting(providerId) {
      delete overrides[providerId];
    }
  };
  const marketDataWorker = {
    setProviderEnabled: (provider, enabled) => calls.push({ worker: 'market', provider, enabled })
  };
  const sectorDiscoveryWorker = {
    timer: null,
    setEnabled: (enabled) => calls.push({ worker: 'discovery', enabled }),
    start: () => calls.push({ worker: 'discovery', action: 'start' }),
    stop: () => calls.push({ worker: 'discovery', action: 'stop' })
  };
  const gexbotWorker = {
    setEnabled: (enabled) => calls.push({ worker: 'gexbot', enabled })
  };
  const schwabClient = {
    enabled: false,
    setEnabled(enabled) {
      this.enabled = enabled;
      calls.push({ worker: 'schwab', enabled });
    },
    async getStatus() {
      return {
        configured: false,
        configuredBy: [],
        credentialNames: [],
        missing: ['SCHWAB_CLIENT_ID'],
        connected: false,
        requiresReconnect: false,
        ...schwabStatus
      };
    }
  };
  const manager = new ProviderSettingsManager({
    repository,
    env,
    marketDataWorker,
    sectorDiscoveryWorker,
    gexbotWorker,
    schwabClient
  });
  return { manager, overrides, calls };
};

test('exposes environment defaults and database overrides without exposing credentials', async () => {
  const { manager, calls } = createHarness({
    FINNHUB_API_KEY: 'finnhub-secret-test-value',
    FINNHUB_ENABLED: 'true',
    MASSIVE_API_KEY: 'massive-secret-test-value',
    OPTIONS_DISCOVERY_ENABLED: 'false',
    GEXBOT_API_KEY: 'gex-secret-test-value',
    GEXBOT_ENABLED: 'true'
  }, { gexbot: false });

  await manager.initialize();
  const snapshot = await manager.getSnapshot();
  const finnhub = snapshot.providers.find((provider) => provider.id === 'finnhub');
  const polygon = snapshot.providers.find((provider) => provider.id === 'polygon');
  const options = snapshot.providers.find((provider) => provider.id === 'optionsDiscovery');
  const gexbot = snapshot.providers.find((provider) => provider.id === 'gexbot');

  assert.equal(finnhub.enabled, true);
  assert.equal(finnhub.active, true);
  assert.equal(finnhub.configurationSource, 'Server environment');
  assert.equal(polygon.configured, true);
  assert.deepEqual(polygon.configuredBy, ['MASSIVE_API_KEY']);
  assert.equal(polygon.active, true);
  assert.equal(options.enabled, false);
  assert.equal(options.configured, true);
  assert.equal(options.environmentSetting, 'OPTIONS_DISCOVERY_ENABLED');
  assert.equal(gexbot.enabled, false);
  assert.equal(gexbot.defaultEnabled, true);
  assert.equal(gexbot.configurationSource, 'Dashboard override');
  assert.equal(JSON.stringify(snapshot).includes('secret-test-value'), false);
  assert.deepEqual(calls, [
    { worker: 'market', provider: 'finnhub', enabled: true },
    { worker: 'market', provider: 'yahooFinance', enabled: true },
    { worker: 'market', provider: 'polygon', enabled: true },
    { worker: 'discovery', enabled: false },
    { worker: 'gexbot', enabled: false },
    { worker: 'schwab', enabled: false }
  ]);
});

test('persists UI overrides, resets to the environment default, and rejects unavailable integrations', async () => {
  const { manager, overrides, calls } = createHarness({
    FINNHUB_API_KEY: 'test-key',
    MASSIVE_API_KEY: 'test-key',
    OPTIONS_DISCOVERY_ENABLED: 'false'
  });
  await manager.initialize();

  let snapshot = await manager.setEnabled('optionsDiscovery', true);
  assert.equal(overrides.optionsDiscovery, true);
  assert.equal(snapshot.providers.find((provider) => provider.id === 'optionsDiscovery').active, true);
  assert.deepEqual(calls[calls.length - 1], { worker: 'discovery', enabled: true });

  snapshot = await manager.reset('optionsDiscovery');
  assert.equal(Object.hasOwn(overrides, 'optionsDiscovery'), false);
  assert.equal(snapshot.providers.find((provider) => provider.id === 'optionsDiscovery').enabled, false);
  assert.deepEqual(calls[calls.length - 1], { worker: 'discovery', enabled: false });

  await assert.rejects(manager.setEnabled('schwab', true), /SCHWAB_CLIENT_ID/);
  await assert.rejects(manager.setEnabled('gexbot', true), /GEXBOT_API_KEY/);
  await assert.rejects(manager.setEnabled('optionsDiscovery', 'true'), /enabled must be true or false/);
});

test('requires a connected Schwab account before enabling its options provider', async () => {
  const configured = {
    configured: true,
    configuredBy: ['SCHWAB_CLIENT_ID', 'SCHWAB_CLIENT_SECRET', 'SCHWAB_REDIRECT_URI', 'SCHWAB_TOKEN_ENCRYPTION_KEY'],
    missing: [],
    connected: false
  };
  const { manager } = createHarness({}, {}, configured);
  await manager.initialize();
  await assert.rejects(manager.setEnabled('schwab', true), /Connect and authorize/);

  const connectedHarness = createHarness({}, {}, { ...configured, connected: true });
  await connectedHarness.manager.initialize();
  const snapshot = await connectedHarness.manager.setEnabled('schwab', true);
  const schwab = snapshot.providers.find((provider) => provider.id === 'schwab');
  assert.equal(schwab.enabled, true);
  assert.equal(schwab.active, true);
  assert.equal(schwab.connected, true);

  const discoverySnapshot = await connectedHarness.manager.setEnabled('optionsDiscovery', true);
  const discovery = discoverySnapshot.providers.find((provider) => provider.id === 'optionsDiscovery');
  assert.equal(discovery.configured, true);
  assert.equal(discovery.active, true);
  assert.deepEqual(discovery.configuredBy, ['Charles Schwab OAuth']);
});

test('prevents enabling a keyed provider before its server credential is configured', async () => {
  const { manager } = createHarness({});
  await manager.initialize();
  await assert.rejects(manager.setEnabled('finnhub', true), /FINNHUB_API_KEY/);

  const snapshot = await manager.setEnabled('finnhub', false);
  assert.equal(snapshot.providers.find((provider) => provider.id === 'finnhub').enabled, false);
});
