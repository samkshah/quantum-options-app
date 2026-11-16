import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getFinnhubRequestInterval,
  getMarketDataRefreshInterval,
  MarketDataWorker
} from './marketDataWorker.js';

const makeRepository = (initialSymbols) => {
  let symbols = initialSymbols;
  const rows = new Map();
  return {
    async getSymbols() {
      return symbols;
    },
    async setSymbols(nextSymbols) {
      const changed = symbols.length !== nextSymbols.length
        || symbols.some((symbol) => !nextSymbols.includes(symbol));
      symbols = nextSymbols;
      return changed;
    },
    async getSnapshot() {
      const snapshot = {
        quotes: {},
        candles: {},
        evaluations: {},
        justifications: {},
        stats: {},
        candleSources: {},
        errors: {},
        symbolUpdatedAt: {},
        providerUpdatedAt: {},
        updatedAt: null
      };
      for (const [symbol, row] of rows) {
        if (row.quote) snapshot.quotes[symbol] = row.quote;
        snapshot.candles[symbol] = row.candles;
        snapshot.evaluations[symbol] = row.evaluation;
        snapshot.justifications[symbol] = row.justification;
        snapshot.stats[symbol] = row.stats;
        if (row.candleSource) snapshot.candleSources[symbol] = row.candleSource;
        if (row.error) snapshot.errors[symbol] = row.error;
        if (row.dataUpdatedAt) snapshot.symbolUpdatedAt[symbol] = row.dataUpdatedAt;
        snapshot.providerUpdatedAt[symbol] = row.providerUpdatedAt || {};
        snapshot.updatedAt = row.lastCheckedAt;
      }
      return snapshot;
    },
    async saveSnapshots(snapshots) {
      snapshots.forEach((snapshot) => rows.set(snapshot.symbol, snapshot));
    },
    async saveAnalysisResults(results) {
      results.forEach((result) => {
        const row = rows.get(result.symbol);
        if (row) rows.set(result.symbol, { ...row, ...result });
      });
    }
  };
};

test('refreshes, analyzes, and persists market data on the backend', async () => {
  let fetchCount = 0;
  let shouldFail = false;
  const timestamps = [1, 2, 3, 4].map((day) => Math.floor(Date.UTC(2026, 10, day) / 1000));
  const fetchImpl = async () => {
    fetchCount += 1;
    if (shouldFail) return { ok: false, status: 503 };
    await new Promise((resolve) => setTimeout(resolve, 5));
    return {
      ok: true,
      async json() {
        return {
          chart: {
            result: [{
              timestamp: timestamps,
              indicators: {
                quote: [{
                  open: [10, 10, 9.5, 10],
                  high: [11, 10.5, 10.5, 11.5],
                  low: [9, 8, 8.5, 8.6],
                  close: [10, 9, 10, 11.5],
                  volume: [100, 120, 140, 160]
                }]
              },
              meta: { regularMarketPrice: 11.5, previousClose: 10 }
            }]
          }
        };
      }
    };
  };
  const repository = makeRepository(['XYZ']);
  const worker = new MarketDataWorker({
    repository,
    fetchImpl,
    now: () => Date.UTC(2026, 10, 15)
  });

  const [snapshot, concurrentSnapshot] = await Promise.all([worker.refresh(), worker.refresh()]);
  assert.equal(fetchCount, 1);
  assert.equal(snapshot, concurrentSnapshot);
  assert.equal(snapshot.quotes.XYZ.source, 'Yahoo Finance');
  assert.equal(snapshot.candleSources.XYZ, 'Yahoo Finance');
  assert.equal(snapshot.evaluations.XYZ.status, 'CONFIRMED');
  assert.equal(snapshot.stats.XYZ.low52w, 8);
  assert.equal(snapshot.stats.XYZ.high52w, 11.5);
  assert.equal(snapshot.stats.XYZ.rawVolume, 140);
  assert.equal(snapshot.providerUpdatedAt.XYZ.yahooFinance, snapshot.updatedAt);
  assert.match(snapshot.justifications.XYZ.title, /Bull Put Spread/);
  assert.equal(snapshot.symbolUpdatedAt.XYZ, snapshot.updatedAt);
  assert.equal(snapshot.refreshIntervalMs, 5 * 60 * 1000);

  shouldFail = true;
  const staleSnapshot = await worker.refresh();
  assert.equal(fetchCount, 2);
  assert.deepEqual(staleSnapshot.quotes.XYZ, snapshot.quotes.XYZ);
  assert.deepEqual(staleSnapshot.candles.XYZ, snapshot.candles.XYZ);
  assert.equal(staleSnapshot.symbolUpdatedAt.XYZ, snapshot.symbolUpdatedAt.XYZ);
  assert.match(staleSnapshot.errors.XYZ, /Yahoo Finance unavailable/);
});

test('rebuilds stored analysis from cached candles without refreshing provider data', async () => {
  const lastCheckedAt = '2026-11-15T12:00:00.000Z';
  const candles = [
    { open: 10, high: 11, low: 9, close: 10, volume: 100 },
    { open: 10, high: 10.5, low: 8, close: 9, volume: 120 },
    { open: 9.5, high: 10.5, low: 8.5, close: 10, volume: 140 },
    { open: 10, high: 11.5, low: 8.6, close: 11.5, volume: 160 }
  ];
  const repository = makeRepository(['XYZ']);
  await repository.saveSnapshots([{
    symbol: 'XYZ',
    quote: { price: 11.5, source: 'Yahoo Finance' },
    candles,
    evaluation: { status: 'CONFIRMED', criteria: [{ name: 'D1' }] },
    justification: { title: 'Legacy result' },
    stats: {},
    candleSource: 'Yahoo Finance',
    error: null,
    lastCheckedAt,
    dataUpdatedAt: lastCheckedAt,
    providerUpdatedAt: { yahooFinance: lastCheckedAt }
  }]);
  const worker = new MarketDataWorker({
    repository,
    providerEnabled: { finnhub: false, polygon: false, yahooFinance: false },
    fetchImpl: async () => {
      throw new Error('Analysis rebuild must not fetch provider data');
    }
  });

  assert.equal(await worker.rebuildStoredAnalysis(), 1);
  const snapshot = await worker.getSnapshot();
  assert.match(snapshot.evaluations.XYZ.narrative, /Reversal pattern confirmed/);
  assert.match(snapshot.evaluations.XYZ.criteria[0].detail, /Volume/);
  assert.equal(snapshot.symbolUpdatedAt.XYZ, lastCheckedAt);
  assert.equal(snapshot.providerUpdatedAt.XYZ.yahooFinance, lastCheckedAt);
});

test('refreshes only the requested ticker on demand while scheduled refresh still covers all symbols', async () => {
  let fetchCount = 0;
  const savedSymbols = [];
  const timestamps = [1, 2, 3, 4].map((day) => Math.floor(Date.UTC(2026, 10, day) / 1000));
  const repository = makeRepository(['XYZ', 'ABC']);
  const saveSnapshots = repository.saveSnapshots.bind(repository);
  repository.saveSnapshots = async (snapshots) => {
    savedSymbols.push(...snapshots.map((snapshot) => snapshot.symbol));
    await saveSnapshots(snapshots);
  };
  const worker = new MarketDataWorker({
    repository,
    fetchImpl: async () => {
      fetchCount += 1;
      return {
        ok: true,
        async json() {
          return {
            chart: {
              result: [{
                timestamp: timestamps,
                indicators: {
                  quote: [{
                    open: [10, 10, 9.5, 10],
                    high: [11, 10.5, 10.5, 11.5],
                    low: [9, 8, 8.5, 8.6],
                    close: [10, 9, 10, 11.5],
                    volume: [100, 120, 140, 160]
                  }]
                },
                meta: { regularMarketPrice: 11.5, previousClose: 10 }
              }]
            }
          };
        }
      };
    },
    now: () => Date.UTC(2026, 10, 15)
  });

  const selectedSnapshot = await worker.refreshSymbol('xyz');
  assert.deepEqual(savedSymbols, ['XYZ']);
  assert.equal(fetchCount, 1);
  assert.equal(selectedSnapshot.quotes.XYZ.source, 'Yahoo Finance');

  await worker.refresh();
  assert.deepEqual(savedSymbols, ['XYZ', 'XYZ', 'ABC']);
  assert.equal(fetchCount, 3);
});

test('validates the scheduled refresh interval', () => {
  assert.equal(getMarketDataRefreshInterval(undefined), 5 * 60 * 1000);
  assert.equal(getMarketDataRefreshInterval('180000'), 180000);
  assert.throws(() => getMarketDataRefreshInterval('1000'), /between 60000 and 3600000/);
});

test('validates the Finnhub request pacing interval', () => {
  assert.equal(getFinnhubRequestInterval(undefined), 1200);
  assert.equal(getFinnhubRequestInterval('0'), 0);
  assert.throws(() => getFinnhubRequestInterval('-1'), /between 0 and 10000/);
});

test('does not request stock data from disabled providers', async () => {
  let fetchCount = 0;
  const worker = new MarketDataWorker({
    repository: makeRepository(['XYZ']),
    finnhubKey: 'finnhub-test-key',
    polygonKey: 'polygon-test-key',
    providerEnabled: { finnhub: false, polygon: false, yahooFinance: false },
    fetchImpl: async () => {
      fetchCount += 1;
      throw new Error('Disabled providers must not be called');
    }
  });

  const snapshot = await worker.refresh();
  assert.equal(fetchCount, 0);
  assert.match(snapshot.errors.XYZ, /No enabled and configured stock-data provider/);
});

test('uses the Finnhub quote endpoint alone when Yahoo and Polygon are disabled', async () => {
  const requestedUrls = [];
  const worker = new MarketDataWorker({
    repository: makeRepository(['XYZ']),
    finnhubKey: 'finnhub-test-key',
    polygonKey: 'polygon-test-key',
    providerEnabled: { finnhub: true, polygon: false, yahooFinance: false },
    fetchImpl: async (url) => {
      requestedUrls.push(String(url));
      return {
        ok: true,
        async json() {
          return { c: 101, d: 1, dp: 1, h: 102, l: 99, o: 100, pc: 100 };
        }
      };
    }
  });

  const snapshot = await worker.refresh();
  assert.equal(requestedUrls.length, 1);
  assert.match(requestedUrls[0], /finnhub\.io\/api\/v1\/quote/);
  assert.equal(snapshot.quotes.XYZ.source, 'Finnhub');
  assert.equal(snapshot.quotes.XYZ.price, 101);
});

test('backs off Polygon after a rate limit and uses Yahoo for the remaining symbols', async () => {
  const timestamps = [1, 2, 3, 4].map((day) => Math.floor(Date.UTC(2026, 10, day) / 1000));
  let polygonRequestCount = 0;
  const worker = new MarketDataWorker({
    repository: makeRepository(['XYZ', 'ABC', 'DEF']),
    polygonKey: 'polygon-test-key',
    providerEnabled: { finnhub: false, polygon: true, yahooFinance: true },
    fetchImpl: async (url) => {
      if (String(url).includes('api.polygon.io')) {
        polygonRequestCount += 1;
        return { ok: false, status: 429 };
      }
      return {
        ok: true,
        async json() {
          return {
            chart: {
              result: [{
                timestamp: timestamps,
                indicators: {
                  quote: [{
                    open: [10, 10, 9.5, 10],
                    high: [11, 10.5, 10.5, 11.5],
                    low: [9, 8, 8.5, 8.6],
                    close: [10, 9, 10, 11.5],
                    volume: [100, 120, 140, 160]
                  }]
                },
                meta: { regularMarketPrice: 11.5, previousClose: 10 }
              }]
            }
          };
        }
      };
    }
  });

  const snapshot = await worker.refresh();
  assert.equal(polygonRequestCount, 1);
  assert.equal(snapshot.candleSources.XYZ, 'Yahoo Finance');
  assert.equal(snapshot.candleSources.ABC, 'Yahoo Finance');
  assert.equal(snapshot.candleSources.DEF, 'Yahoo Finance');
  assert.match(snapshot.errors.XYZ, /Polygon.io unavailable: Polygon returned 429/);
  assert.equal(snapshot.errors.ABC, undefined);
  assert.equal(snapshot.errors.DEF, undefined);
});

test('tracks last successful update separately for each provider and ticker', async () => {
  let now = Date.UTC(2026, 10, 15);
  let polygonShouldFail = false;
  const repository = makeRepository(['XYZ']);
  const worker = new MarketDataWorker({
    repository,
    polygonKey: 'polygon-test-key',
    providerEnabled: { finnhub: false, polygon: true, yahooFinance: true },
    fetchImpl: async (url) => {
      if (String(url).includes('api.polygon.io')) {
        if (polygonShouldFail) return { ok: false, status: 429 };
        return {
          ok: true,
          async json() {
            return {
              results: [{
                t: now,
                o: 10,
                h: 11,
                l: 9,
                c: 10.5,
                v: 100
              }]
            };
          }
        };
      }
      return {
        ok: true,
        async json() {
          return {
            chart: {
              result: [{
                timestamp: [Math.floor(now / 1000)],
                indicators: {
                  quote: [{ open: [10], high: [11], low: [9], close: [10.5], volume: [100] }]
                },
                meta: { regularMarketPrice: 10.5, previousClose: 10 }
              }]
            }
          };
        }
      };
    },
    now: () => now
  });

  const firstSnapshot = await worker.refresh();
  const firstProviderUpdates = firstSnapshot.providerUpdatedAt.XYZ;
  assert.equal(firstProviderUpdates.polygon, firstSnapshot.updatedAt);
  assert.equal(firstProviderUpdates.yahooFinance, firstSnapshot.updatedAt);

  now += 5 * 60 * 1000;
  polygonShouldFail = true;
  const secondSnapshot = await worker.refresh();
  assert.equal(secondSnapshot.providerUpdatedAt.XYZ.polygon, firstProviderUpdates.polygon);
  assert.equal(secondSnapshot.providerUpdatedAt.XYZ.yahooFinance, secondSnapshot.updatedAt);
});

test('validates stock provider identifiers', () => {
  const worker = new MarketDataWorker({ repository: makeRepository([]) });
  assert.throws(() => worker.setProviderEnabled('unknown', false), /Unknown market-data provider/);
});
