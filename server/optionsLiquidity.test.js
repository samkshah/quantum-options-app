import test from 'node:test';
import assert from 'node:assert/strict';
import { getSectorDiscoveryConfig } from './sectorDiscoveryConfig.js';
import { screenOptionContracts } from './optionsLiquidity.js';
import { SectorDiscoveryWorker } from './sectorDiscoveryWorker.js';

const now = Date.UTC(2026, 10, 15);
const thresholds = {
  minOptionVolume: 100,
  minOpenInterest: 500,
  maxSpreadPercent: 10,
  minDte: 7,
  maxDte: 60,
  minAbsDelta: 0.2,
  maxAbsDelta: 0.8
};

const contract = (overrides = {}) => ({
  details: { expiration_date: '2026-12-15' },
  day: { volume: 100 },
  open_interest: 500,
  greeks: { delta: 0.2 },
  last_quote: { bid: 1, ask: 1.1 },
  implied_volatility: 0.42,
  ...overrides
});

test('uses configurable, bounded screening thresholds', () => {
  assert.equal(getSectorDiscoveryConfig({}).enabled, false);
  const config = getSectorDiscoveryConfig({
    OPTIONS_DISCOVERY_ENABLED: 'true',
    OPTIONS_MIN_VOLUME: '250',
    OPTIONS_MAX_SPREAD_PERCENT: '7.5',
    OPTIONS_MIN_DTE: '14',
    OPTIONS_MAX_DTE: '45',
    OPTIONS_MIN_ABS_DELTA: '0.25',
    OPTIONS_MAX_ABS_DELTA: '0.7'
  });
  assert.equal(config.minOptionVolume, 250);
  assert.equal(config.enabled, true);
  assert.equal(config.maxSpreadPercent, 7.5);
  assert.equal(config.minDte, 14);
  assert.equal(config.maxDte, 45);
  assert.equal(config.minAbsDelta, 0.25);
  assert.equal(config.maxAbsDelta, 0.7);
  assert.throws(() => getSectorDiscoveryConfig({
    OPTIONS_MIN_DTE: '60',
    OPTIONS_MAX_DTE: '30'
  }), /cannot exceed/);
  assert.throws(() => getSectorDiscoveryConfig({ OPTIONS_DISCOVERY_ENABLED: 'yes' }), /must be true or false/);
});

test('passes only contracts meeting options volume, open interest, spread, DTE, and delta criteria', () => {
  const passing = screenOptionContracts([contract()], thresholds, now);
  assert.equal(passing.status, 'pass');
  assert.equal(passing.passingContracts, 1);
  assert.equal(passing.ivContext.median, 0.42);

  const failing = screenOptionContracts([
    contract({ day: { volume: 99 } }),
    contract({ open_interest: 499 }),
    contract({ last_quote: { bid: 1, ask: 1.25 } }),
    contract({ greeks: { delta: 0.9 } }),
    contract({ details: { expiration_date: '2027-01-30' } })
  ], thresholds, now);
  assert.equal(failing.status, 'fail');
  assert.equal(failing.passingContracts, 0);
});

test('does not classify missing option quotes or Greeks as a pass or liquidity failure', () => {
  const result = screenOptionContracts([
    contract({ last_quote: undefined, greeks: undefined })
  ], thresholds, now);
  assert.equal(result.status, 'unavailable');
  assert.match(result.reason, /missing/);
});

test('ranks candidates by provider market cap and screens actual Massive option snapshots', async () => {
  let savedSnapshot = null;
  const repository = {
    getSectorDiscoverySnapshot: async () => savedSnapshot,
    saveSectorDiscoverySnapshot: async (snapshot) => { savedSnapshot = snapshot; }
  };
  const fetchImpl = async (requestUrl) => {
    const url = new URL(requestUrl);
    if (url.pathname.includes('/v3/reference/tickers/')) {
      const symbol = decodeURIComponent(url.pathname.split('/').pop());
      const marketCap = symbol === 'AMD' ? 2e12 : symbol === 'NVDA' ? 1e12 : 1e9;
      return {
        ok: true,
        json: async () => ({ results: { name: `${symbol} Inc.`, market_cap: marketCap } })
      };
    }
    return {
      ok: true,
      json: async () => ({ results: [contract()] })
    };
  };
  const worker = new SectorDiscoveryWorker({
    repository,
    massiveKey: 'test-key',
    config: getSectorDiscoveryConfig({ OPTIONS_DISCOVERY_ENABLED: 'true' }),
    fetchImpl,
    logger: { error() {} },
    now: () => now
  });

  const snapshot = await worker.refresh();
  const group = snapshot.groups.find((item) => item.id === 'ai-semiconductors');
  assert.equal(snapshot.status, 'ready');
  assert.equal(group.candidates[0].symbol, 'AMD');
  assert.equal(group.candidates[0].marketCapRank, 1);
  assert.equal(group.candidates.find((item) => item.symbol === 'NVDA').optionsStatus, 'pass');
  assert.equal(group.candidates.find((item) => item.symbol === 'NVDA').ivContext.median, 0.42);
  assert.equal(savedSnapshot, snapshot);
});

test('reports the options provider as unconfigured rather than fabricating a screen result', async () => {
  let fetchCount = 0;
  const worker = new SectorDiscoveryWorker({
    repository: { getSectorDiscoverySnapshot: async () => null },
    config: getSectorDiscoveryConfig({ OPTIONS_DISCOVERY_ENABLED: 'true' }),
    fetchImpl: async () => { fetchCount += 1; },
    now: () => now
  });
  const snapshot = await worker.refresh();
  assert.equal(snapshot.status, 'not_configured');
  assert.match(snapshot.error, /MASSIVE_API_KEY/);
  assert.equal(fetchCount, 0);
});

test('disables discovery and avoids all provider calls even when a Massive key is configured', async () => {
  let fetchCount = 0;
  const worker = new SectorDiscoveryWorker({
    repository: { getSectorDiscoverySnapshot: async () => null },
    massiveKey: 'test-key',
    config: getSectorDiscoveryConfig({ OPTIONS_DISCOVERY_ENABLED: 'false' }),
    fetchImpl: async () => { fetchCount += 1; },
    logger: { error() {} },
    now: () => now
  });

  const snapshot = await worker.refresh();
  worker.start();
  assert.equal(worker.timer, null);
  worker.stop();
  assert.equal(snapshot.status, 'disabled');
  assert.match(snapshot.error, /OPTIONS_DISCOVERY_ENABLED=false/);
  assert.equal(fetchCount, 0);
});
