import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGexStrategy, getGexbotConfig, GexbotWorker } from './gexbotWorker.js';

const makeChain = (symbol, overrides = {}) => ({
  timestamp: 1794787200,
  ticker: symbol,
  min_dte: 0,
  sec_min_dte: 1,
  spot: 100,
  zero_gamma: 98,
  major_pos_vol: 105,
  major_pos_oi: 106,
  major_neg_vol: 95,
  major_neg_oi: 94,
  sum_gex_vol: 100,
  sum_gex_oi: 50,
  max_priors: [[100, 1], [102, 10], [101, 5], [103, 2], [104, 3], [105, 4]],
  ...overrides
});

const normalizeForStrategy = (chain) => ({
  ticker: chain.ticker,
  timestamp: chain.timestamp,
  spot: chain.spot,
  zeroGamma: chain.zero_gamma,
  majorPositiveVolume: chain.major_pos_vol,
  majorNegativeVolume: chain.major_neg_vol,
  netGexVolume: chain.sum_gex_vol,
  netGexOpenInterest: chain.sum_gex_oi
});

test('validates GEXBot worker configuration without requiring a key', () => {
  assert.deepEqual(getGexbotConfig({}), {
    apiKey: '',
    enabled: true,
    refreshIntervalMs: 5 * 60 * 1000
  });
  assert.equal(getGexbotConfig({
    GEXBOT_API_KEY: ' test-key ',
    GEXBOT_REFRESH_INTERVAL_MS: '600000'
  }).apiKey, 'test-key');
  assert.equal(getGexbotConfig({ GEXBOT_ENABLED: 'false' }).enabled, false);
  assert.throws(() => getGexbotConfig({ GEXBOT_REFRESH_INTERVAL_MS: '1000' }), /between 300000 and 3600000/);
});

test('keeps GEXBot requests off when the provider is disabled', async () => {
  let fetchCount = 0;
  const worker = new GexbotWorker({
    repository: {},
    apiKey: 'test-key',
    enabled: false,
    fetchImpl: async () => {
      fetchCount += 1;
      throw new Error('Disabled GEXBot must not be called');
    }
  });

  worker.start();
  const snapshot = await worker.refresh();
  assert.equal(snapshot.status, 'disabled');
  assert.equal(fetchCount, 0);
  assert.equal(worker.timer, null);
});

test('produces a conditional expansion scenario and suppresses conflicting signals', () => {
  const bearishExpansion = makeChain('XYZ', {
    spot: 90,
    zero_gamma: 95,
    sum_gex_vol: -100,
    sum_gex_oi: -50
  });
  const scenario = buildGexStrategy({
    full: normalizeForStrategy(bearishExpansion),
    zero: normalizeForStrategy(bearishExpansion),
    marketPrice: 90,
    technicalEvaluation: { status: 'DANGER' }
  });
  assert.equal(scenario.status, 'ready');
  assert.equal(scenario.regime, 'negative');
  assert.match(scenario.title, /expansion/);
  assert.match(scenario.trigger, /major negative-volume GEX/);
  assert.match(scenario.invalidation, /zero gamma/);

  const conflict = buildGexStrategy({
    full: normalizeForStrategy(bearishExpansion),
    zero: normalizeForStrategy(bearishExpansion),
    marketPrice: 90,
    technicalEvaluation: { status: 'CONFIRMED' }
  });
  assert.equal(conflict.status, 'conflict');
  assert.match(conflict.title, /no directional setup/);
  assert.match(conflict.recommendedAction, /align/);
});

test('flags disagreement between 0DTE and full-chain GEX as mixed', () => {
  const positive = makeChain('XYZ');
  const negative = makeChain('XYZ', { sum_gex_vol: -100, sum_gex_oi: -50 });
  const strategy = buildGexStrategy({
    full: normalizeForStrategy(positive),
    zero: normalizeForStrategy(negative),
    marketPrice: 100
  });
  assert.equal(strategy.status, 'mixed');
  assert.match(strategy.trigger, /align/);
});

test('refreshes only supported saved tickers and builds cached strategy context', async () => {
  let savedSnapshot = null;
  const requestedUrls = [];
  const repository = {
    async getWatchlists() {
      return { equities: ['XYZ', 'MU'], indexes: ['SPY'] };
    },
    async getGexbotSnapshot() {
      return savedSnapshot;
    },
    async saveGexbotSnapshot(snapshot) {
      savedSnapshot = snapshot;
    },
    async getSnapshot() {
      return {
        quotes: { XYZ: { price: 100 }, SPY: { price: 100 } },
        stats: {},
        evaluations: {
          XYZ: { status: 'LOADING' },
          SPY: { status: 'CONFIRMED' }
        }
      };
    }
  };
  const fetchImpl = async (url, options) => {
    requestedUrls.push({ url: String(url), headers: options.headers });
    if (String(url).endsWith('/tickers')) {
      return {
        ok: true,
        async json() {
          return { stocks: ['XYZ', 'SPY'], indexes: [] };
        }
      };
    }
    return {
      ok: true,
      async json() {
        return makeChain(new URL(url).pathname.split('/')[2]);
      }
    };
  };
  const worker = new GexbotWorker({
    repository,
    apiKey: 'secret-for-test',
    fetchImpl,
    logger: { error() {} },
    now: () => 1794787200000
  });

  const snapshot = await worker.refresh();
  assert.equal(snapshot.status, 'partial');
  assert.deepEqual(snapshot.unsupportedSymbols, ['MU']);
  assert.equal(snapshot.symbols.XYZ.strategy.status, 'ready');
  assert.equal(snapshot.symbols.SPY.strategy.status, 'conflict');
  assert.equal(snapshot.symbols.SPY.recommendationOverride, snapshot.symbols.SPY.strategy.recommendedAction);
  assert.equal(requestedUrls.length, 5);
  assert.equal(requestedUrls[0].headers.Authorization, undefined);
  assert.equal(requestedUrls[1].headers.Authorization, 'Bearer secret-for-test');
  assert.equal(requestedUrls[1].headers['User-Agent'], 'QuantumDesk/1.0');
  assert.equal(JSON.stringify(snapshot).includes('secret-for-test'), false);
});

test('refreshes a selected ticker on demand and records catalog-unsupported symbols individually', async () => {
  let savedSnapshot = {
    status: 'ready',
    symbols: { XYZ: { updatedAt: '2026-11-16T00:00:00.000Z' } },
    unsupportedSymbols: []
  };
  const repository = {
    async getWatchlists() {
      return { equities: ['XYZ'], indexes: [] };
    },
    async getGexbotSnapshot() {
      return savedSnapshot;
    },
    async saveGexbotSnapshot(snapshot) {
      savedSnapshot = snapshot;
    },
    async getSnapshot() {
      return { quotes: { XYZ: { price: 100 } }, stats: {}, evaluations: {} };
    }
  };
  const fetchImpl = async (url) => ({
    ok: true,
    async json() {
      if (String(url).endsWith('/tickers')) return { stocks: ['XYZ'], indexes: [] };
      return makeChain('XYZ');
    }
  });
  const worker = new GexbotWorker({
    repository,
    apiKey: 'secret-for-test',
    fetchImpl,
    logger: { error() {} },
    now: () => 1794787200000
  });

  const supported = await worker.refreshSymbol('xyz', { force: true });
  assert.equal(supported.symbols.XYZ.strategy.status, 'ready');
  assert.deepEqual(supported.unsupportedSymbols, []);

  const unsupported = await worker.refreshSymbol('TSM', { force: true });
  assert.equal(unsupported.symbols.TSM, undefined);
  assert.deepEqual(unsupported.unsupportedSymbols, ['TSM']);
  assert.match(unsupported.error, /TSM/);
});

test('scheduled refresh retains and marks fresh out-of-watchlist snapshots stale', async () => {
  const now = 1794787200000;
  let savedSnapshot = {
    status: 'ready',
    symbols: {
      XYZ: {},
      TSM: {
        full: normalizeForStrategy(makeChain('TSM')),
        zero: normalizeForStrategy(makeChain('TSM')),
        updatedAt: new Date(now - 6 * 60 * 1000).toISOString(),
        stale: false
      }
    },
    unsupportedSymbols: []
  };
  const repository = {
    async getWatchlists() {
      return { equities: ['XYZ'], indexes: [] };
    },
    async getGexbotSnapshot() {
      return savedSnapshot;
    },
    async saveGexbotSnapshot(snapshot) {
      savedSnapshot = snapshot;
    },
    async getSnapshot() {
      return { quotes: {}, stats: {}, evaluations: {} };
    }
  };
  const fetchImpl = async (url) => ({
    ok: true,
    async json() {
      if (String(url).endsWith('/tickers')) return { stocks: ['XYZ', 'TSM'], indexes: [] };
      return makeChain('XYZ');
    }
  });
  const worker = new GexbotWorker({
    repository,
    apiKey: 'secret-for-test',
    fetchImpl,
    logger: { error() {} },
    now: () => now
  });

  const snapshot = await worker.refresh();
  assert.equal(snapshot.symbols.TSM.stale, true);
  assert.match(snapshot.symbols.TSM.recommendationOverride, /stale/);
});

