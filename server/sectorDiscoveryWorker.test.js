import test from 'node:test';
import assert from 'node:assert/strict';
import { SectorDiscoveryWorker } from './sectorDiscoveryWorker.js';

test('uses connected Schwab option chains when Massive is not configured and reports the chain source', async () => {
  let savedSnapshot = null;
  const contracts = [{
    details: { expiration_date: '2026-03-20' },
    day: { volume: 1000 },
    open_interest: 1500,
    greeks: { delta: 0.5 },
    last_quote: { bid: 1, ask: 1.1 },
    implied_volatility: 0.3
  }];
  const worker = new SectorDiscoveryWorker({
    repository: {
      async getSectorDiscoverySnapshot() {
        return null;
      },
      async saveSectorDiscoverySnapshot(snapshot) {
        savedSnapshot = snapshot;
      }
    },
    schwabClient: {
      isReady: () => true,
      async fetchOptionContracts() {
        return contracts;
      }
    },
    config: {
      enabled: true,
      minOptionVolume: 100,
      minOpenInterest: 500,
      maxSpreadPercent: 10,
      minDte: 7,
      maxDte: 60,
      minAbsDelta: 0.2,
      maxAbsDelta: 0.8
    },
    now: () => Date.parse('2026-02-01T12:00:00.000Z'),
    logger: { error() {} }
  });

  const snapshot = await worker.refresh();
  const firstCandidate = snapshot.groups[0].candidates[0];
  assert.equal(snapshot.provider, 'Charles Schwab');
  assert.equal(firstCandidate.optionsStatus, 'pass');
  assert.equal(firstCandidate.optionsProvider, 'Charles Schwab');
  assert.equal(firstCandidate.marketCap, null);
  assert.equal(snapshot.unavailableCount, 0);
  assert.equal(savedSnapshot, snapshot);
});

test('falls back to Schwab when a configured Massive key cannot access option snapshots', async () => {
  const worker = new SectorDiscoveryWorker({
    repository: {},
    massiveKey: 'configured-key',
    schwabClient: {
      isReady: () => true,
      async fetchOptionContracts() {
        return [];
      }
    },
    config: {
      enabled: true,
      minDte: 7,
      maxDte: 60
    },
    fetchImpl: async () => ({ ok: false, status: 403 }),
    now: () => Date.parse('2026-02-01T12:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await worker.fetchOptionContracts('AAPL');
  assert.deepEqual(result, { contracts: [], provider: 'Charles Schwab' });
});
