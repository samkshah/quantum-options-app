import { analyzeMarketData, calculateMarketStats } from './marketAnalysis.js';
import { DEFAULT_REFRESH_INTERVAL_MS } from './defaultMarketSymbols.js';

const MAX_CONCURRENT_SYMBOLS = 8;
const PROVIDER_TIMEOUT_MS = 15 * 1000;
const DEFAULT_FINNHUB_REQUEST_INTERVAL_MS = 1200;
const DEFAULT_POLYGON_RATE_LIMIT_COOLDOWN_MS = 60 * 1000;

const request = (fetchImpl, url) => fetchImpl(url, {
  signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
});

const parseYahooCandles = (result) => {
  const timestamps = result.timestamp || [];
  const values = result.indicators?.quote?.[0] || {};
  return timestamps.flatMap((timestamp, index) => {
    const open = values.open?.[index];
    const high = values.high?.[index];
    const low = values.low?.[index];
    const close = values.close?.[index];
    if (![open, high, low, close].every(Number.isFinite)) return [];
    return [{
      timestamp: timestamp * 1000,
      date: new Date(timestamp * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' }),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: values.volume?.[index] || 0,
      isGreen: close >= open
    }];
  });
};

const fetchYahooData = async (symbol, fetchImpl) => {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d`;
  const response = await request(fetchImpl, url);
  if (!response.ok) throw new Error(`Yahoo Finance returned ${response.status}`);

  const payload = await response.json();
  const result = payload?.chart?.result?.[0];
  if (payload?.chart?.error || !result) {
    throw new Error(payload?.chart?.error?.description || `No Yahoo Finance data for ${symbol}`);
  }

  const candles = parseYahooCandles(result);
  const meta = result.meta;
  const latestCandle = candles[candles.length - 1];
  const previousCandle = candles[candles.length - 2];
  const price = meta.regularMarketPrice ?? latestCandle?.close;
  if (!Number.isFinite(price)) return { quote: null, candles };

  const previousClose = meta.previousClose ?? previousCandle?.close ?? meta.chartPreviousClose;
  const change = Number.isFinite(previousClose) ? price - previousClose : 0;
  return {
    quote: {
      price,
      change,
      percent: previousClose ? (change / previousClose) * 100 : 0,
      high: meta.regularMarketDayHigh ?? latestCandle?.high ?? price,
      low: meta.regularMarketDayLow ?? latestCandle?.low ?? price,
      open: meta.regularMarketOpen ?? latestCandle?.open ?? price,
      prevClose: previousClose ?? price,
      volume: meta.regularMarketVolume ?? latestCandle?.volume ?? 0,
      source: 'Yahoo Finance'
    },
    candles
  };
};

const fetchFinnhubQuote = async (symbol, apiKey, fetchImpl) => {
  if (!apiKey) return null;
  const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`;
  const response = await request(fetchImpl, url);
  if (!response.ok) throw new Error(`Finnhub returned ${response.status}`);

  const data = await response.json();
  if (!data?.c) return null;
  return {
    price: data.c,
    change: data.d,
    percent: data.dp,
    high: data.h,
    low: data.l,
    open: data.o,
    prevClose: data.pc,
    source: 'Finnhub'
  };
};

const fetchPolygonCandles = async (symbol, apiKey, fetchImpl, now) => {
  if (!apiKey) return [];
  const toDate = new Date(now()).toISOString().split('T')[0];
  const fromDate = new Date(now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const url = `https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(symbol)}/range/1/day/${fromDate}/${toDate}?adjusted=true&sort=asc&limit=250&apiKey=${encodeURIComponent(apiKey)}`;
  const response = await request(fetchImpl, url);
  if (!response.ok) {
    const error = new Error(`Polygon returned ${response.status}`);
    error.status = response.status;
    const retryAfter = response.headers?.get?.('retry-after');
    const retryAfterSeconds = Number(retryAfter);
    const retryAfterDate = Date.parse(retryAfter);
    if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
      error.retryAfterMs = retryAfterSeconds * 1000;
    } else if (Number.isFinite(retryAfterDate)) {
      error.retryAfterMs = Math.max(0, retryAfterDate - Date.now());
    }
    throw error;
  }

  const data = await response.json();
  if (!Array.isArray(data.results)) return [];
  return data.results.map((candle) => ({
    timestamp: candle.t,
    date: new Date(candle.t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' }),
    open: Number(candle.o.toFixed(2)),
    high: Number(candle.h.toFixed(2)),
    low: Number(candle.l.toFixed(2)),
    close: Number(candle.c.toFixed(2)),
    volume: candle.v || candle.vw || 0,
    isGreen: candle.c >= candle.o
  }));
};

export class MarketDataWorker {
  constructor({
    repository,
    finnhubKey = '',
    polygonKey = '',
    providerEnabled = {},
    finnhubRequestIntervalMs = DEFAULT_FINNHUB_REQUEST_INTERVAL_MS,
    refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
    fetchImpl = fetch,
    logger = console,
    now = Date.now
  }) {
    this.repository = repository;
    this.finnhubKey = finnhubKey;
    this.polygonKey = polygonKey;
    this.providerEnabled = {
      finnhub: providerEnabled.finnhub ?? true,
      polygon: providerEnabled.polygon ?? true,
      yahooFinance: providerEnabled.yahooFinance ?? true
    };
    this.finnhubRequestIntervalMs = finnhubRequestIntervalMs;
    this.finnhubQueue = Promise.resolve();
    this.lastFinnhubRequestAt = 0;
    this.polygonQueue = Promise.resolve();
    this.polygonCooldownUntil = 0;
    this.refreshIntervalMs = refreshIntervalMs;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.now = now;
    this.timer = null;
    this.configureTimer = null;
    this.refreshPromise = null;
    this.symbolRefreshQueue = Promise.resolve();
    this.symbolRefreshes = new Map();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.refresh().catch((error) => this.logger.error('Scheduled market-data refresh failed:', error));
    }, this.refreshIntervalMs);
    this.timer.unref?.();
    this.rebuildStoredAnalysis()
      .catch((error) => this.logger.error('Persisted market-data analysis rebuild failed:', error))
      .then(() => this.refresh())
      .catch((error) => this.logger.error('Initial market-data refresh failed:', error));
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.configureTimer) clearTimeout(this.configureTimer);
    this.timer = null;
    this.configureTimer = null;
  }

  setProviderEnabled(provider, enabled) {
    if (!Object.hasOwn(this.providerEnabled, provider)) {
      throw new Error(`Unknown market-data provider: ${provider}`);
    }
    this.providerEnabled[provider] = enabled;
  }

  requestFinnhubQuote(symbol) {
    const request = this.finnhubQueue.then(async () => {
      if (!this.providerEnabled.finnhub || !this.finnhubKey) return null;
      const delayMs = this.lastFinnhubRequestAt + this.finnhubRequestIntervalMs - Date.now();
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (!this.providerEnabled.finnhub) return null;
      this.lastFinnhubRequestAt = Date.now();
      return fetchFinnhubQuote(symbol, this.finnhubKey, this.fetchImpl);
    });
    this.finnhubQueue = request.then(() => undefined, () => undefined);
    return request;
  }

  requestPolygonCandles(symbol) {
    const request = this.polygonQueue.then(async () => {
      if (!this.providerEnabled.polygon || !this.polygonKey || Date.now() < this.polygonCooldownUntil) {
        return [];
      }
      try {
        return await fetchPolygonCandles(symbol, this.polygonKey, this.fetchImpl, this.now);
      } catch (error) {
        if (error.status === 429) {
          const cooldownMs = Math.max(
            error.retryAfterMs || 0,
            this.refreshIntervalMs,
            DEFAULT_POLYGON_RATE_LIMIT_COOLDOWN_MS
          );
          this.polygonCooldownUntil = Date.now() + cooldownMs;
        }
        throw error;
      }
    });
    this.polygonQueue = request.then(() => undefined, () => undefined);
    return request;
  }

  async configureSymbols(symbols) {
    const changed = await this.repository.setSymbols(symbols);
    if (changed) {
      if (this.configureTimer) clearTimeout(this.configureTimer);
      this.configureTimer = setTimeout(() => {
        this.configureTimer = null;
        this.refresh().catch((error) => this.logger.error('Market-data refresh after configuration failed:', error));
      }, 2000);
      this.configureTimer.unref?.();
    }
    return this.getSnapshot();
  }

  async getSymbols() {
    return this.repository.getSymbols();
  }

  async getSnapshot() {
    return {
      ...await this.repository.getSnapshot(),
      refreshIntervalMs: this.refreshIntervalMs
    };
  }

  async rebuildStoredAnalysis() {
    const [symbols, snapshot] = await Promise.all([
      this.repository.getSymbols(),
      this.repository.getSnapshot()
    ]);
    const results = symbols.flatMap((symbol) => {
      const candles = snapshot.candles[symbol] || [];
      const quote = snapshot.quotes[symbol] || null;
      if (candles.length === 0 && !quote) return [];

      const analysis = analyzeMarketData(candles, quote?.price);
      return [{
        symbol,
        evaluation: analysis.evaluation,
        justification: analysis.justification,
        stats: calculateMarketStats(quote, analysis.candles)
      }];
    });

    if (results.length > 0) await this.repository.saveAnalysisResults(results);
    return results.length;
  }

  async refresh() {
    if (this.refreshPromise) return this.refreshPromise;
    const queuedSymbolRefreshes = this.symbolRefreshQueue;
    this.refreshPromise = (async () => {
      await queuedSymbolRefreshes;
      return this.refreshSymbols();
    })();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  async refreshSymbol(symbol) {
    const normalizedSymbol = String(symbol).trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,20}$/.test(normalizedSymbol)) {
      throw new Error('A valid ticker symbol is required for market-data refresh.');
    }
    if (this.refreshPromise) {
      await this.refreshPromise;
      return this.getSnapshot();
    }

    const configuredSymbols = await this.getSymbols();
    if (!configuredSymbols.includes(normalizedSymbol)) {
      throw new Error(`${normalizedSymbol} is not in the configured market-data symbols.`);
    }
    if (this.refreshPromise) {
      await this.refreshPromise;
      return this.getSnapshot();
    }
    if (this.symbolRefreshes.has(normalizedSymbol)) return this.symbolRefreshes.get(normalizedSymbol);

    const refresh = this.symbolRefreshQueue.then(() => this.refreshOneSymbol(normalizedSymbol));
    this.symbolRefreshes.set(normalizedSymbol, refresh);
    this.symbolRefreshQueue = refresh.then(() => undefined, () => undefined);
    try {
      return await refresh;
    } finally {
      this.symbolRefreshes.delete(normalizedSymbol);
    }
  }

  async refreshOneSymbol(symbol) {
    const [previous, result] = await Promise.all([
      this.repository.getSnapshot(),
      this.loadSymbol(symbol)
    ]);
    const refreshedAt = new Date(this.now()).toISOString();
    await this.repository.saveSnapshots([this.buildSnapshot(result, previous, refreshedAt)]);
    return this.getSnapshot();
  }

  buildSnapshot(result, previous, refreshedAt) {
    const previousCandles = previous.candles[result.symbol] || [];
    const candles = result.candles.length > 0 ? result.candles : previousCandles;
    const quote = result.quote || previous.quotes[result.symbol] || null;
    const providerUpdatedAt = { ...(previous.providerUpdatedAt?.[result.symbol] || {}) };
    result.successfulProviders.forEach((provider) => {
      providerUpdatedAt[provider] = refreshedAt;
    });
    const analysis = analyzeMarketData(candles, quote?.price);
    const stats = calculateMarketStats(quote, analysis.candles);
    return {
      symbol: result.symbol,
      quote,
      candles: analysis.candles,
      evaluation: analysis.evaluation,
      justification: analysis.justification,
      stats,
      candleSource: result.candleSource || previous.candleSources[result.symbol] || null,
      providerUpdatedAt,
      error: result.errors.length > 0 ? result.errors.join('; ') : null,
      lastCheckedAt: refreshedAt,
      dataUpdatedAt: result.hasFreshData
        ? refreshedAt
        : previous.symbolUpdatedAt[result.symbol] || null
    };
  }

  async refreshSymbols() {
    const [symbols, previous] = await Promise.all([
      this.repository.getSymbols(),
      this.repository.getSnapshot()
    ]);
    const results = [];

    for (let offset = 0; offset < symbols.length; offset += MAX_CONCURRENT_SYMBOLS) {
      const batch = symbols.slice(offset, offset + MAX_CONCURRENT_SYMBOLS);
      results.push(...await Promise.all(batch.map((symbol) => this.loadSymbol(symbol))));
    }

    const refreshedAt = new Date(this.now()).toISOString();
    await this.repository.saveSnapshots(results.map((result) => (
      this.buildSnapshot(result, previous, refreshedAt)
    )));
    return this.getSnapshot();
  }

  async loadSymbol(symbol) {
    const errors = [];
    const successfulProviders = new Set();
    let quote = null;
    let candles = [];
    let candleSource = null;

    if (this.providerEnabled.finnhub && this.finnhubKey) {
      try {
        quote = await this.requestFinnhubQuote(symbol);
        if (quote) successfulProviders.add('finnhub');
      } catch (error) {
        errors.push(`Finnhub unavailable: ${error.message}`);
      }
    }

    if (this.providerEnabled.polygon && this.polygonKey) {
      try {
        candles = await this.requestPolygonCandles(symbol);
        if (candles.length > 0) {
          candleSource = 'Polygon.io';
          successfulProviders.add('polygon');
        }
      } catch (error) {
        errors.push(`Polygon.io unavailable: ${error.message}`);
      }
    }

    if (this.providerEnabled.yahooFinance && (!quote || candles.length === 0)) {
      try {
        const yahooData = await fetchYahooData(symbol, this.fetchImpl);
        if (!quote && yahooData.quote) {
          quote = yahooData.quote;
          successfulProviders.add('yahooFinance');
        }
        if (candles.length === 0 && yahooData.candles.length > 0) {
          candles = yahooData.candles;
          candleSource = 'Yahoo Finance';
          successfulProviders.add('yahooFinance');
        }
      } catch (error) {
        errors.push(`Yahoo Finance unavailable: ${error.message}`);
      }
    }

    const hasAvailableProvider = (this.providerEnabled.finnhub && Boolean(this.finnhubKey))
      || (this.providerEnabled.polygon && Boolean(this.polygonKey))
      || this.providerEnabled.yahooFinance;
    if (!quote && candles.length === 0 && !hasAvailableProvider) {
      errors.push('No enabled and configured stock-data provider is available.');
    }

    return {
      symbol,
      quote,
      candles,
      candleSource,
      successfulProviders: [...successfulProviders],
      errors,
      hasFreshData: Boolean(quote || candles.length > 0)
    };
  }
}

export const getMarketDataRefreshInterval = (value) => {
  if (value === undefined || value === '') return DEFAULT_REFRESH_INTERVAL_MS;
  const interval = Number(value);
  if (!Number.isInteger(interval) || interval < 60_000 || interval > 60 * 60 * 1000) {
    throw new Error('MARKET_DATA_REFRESH_INTERVAL_MS must be between 60000 and 3600000');
  }
  return interval;
};

export const getFinnhubRequestInterval = (value) => {
  if (value === undefined || value === '') return DEFAULT_FINNHUB_REQUEST_INTERVAL_MS;
  const interval = Number(value);
  if (!Number.isInteger(interval) || interval < 0 || interval > 10_000) {
    throw new Error('FINNHUB_REQUEST_INTERVAL_MS must be an integer between 0 and 10000');
  }
  return interval;
};
