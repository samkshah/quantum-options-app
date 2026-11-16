import process from 'node:process';
import { readBooleanEnv } from './envConfig.js';

const API_BASE_URL = 'https://api.gex.bot/v2';
const PROVIDER_TIMEOUT_MS = 15 * 1000;
const MAX_CONCURRENT_SYMBOLS = 2;
const DEFAULT_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const MAX_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const TICKER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ON_DEMAND_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = 'QuantumDesk/1.0';

const mapWithConcurrency = async (values, limit, mapper) => {
  const results = new Array(values.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
};

const finiteOrNull = (value) => Number.isFinite(value) ? value : null;

const formatTimestamp = (timestamp) => {
  if (!Number.isFinite(timestamp)) return null;
  const milliseconds = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  const date = new Date(milliseconds);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

const normalizeCategory = (payload, symbol, category) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`GEXBot ${category} response was not an object.`);
  }
  const timestamp = formatTimestamp(payload.timestamp);
  if (!timestamp) throw new Error(`GEXBot ${category} response has no valid timestamp.`);

  const maxPriors = Array.isArray(payload.max_priors)
    ? payload.max_priors.flatMap((pair) => (
      Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1])
        ? [{ strike: pair[0], gex: pair[1] }]
        : []
    )).slice(0, 6)
    : [];

  return {
    ticker: typeof payload.ticker === 'string' ? payload.ticker : symbol,
    category,
    timestamp,
    minDte: finiteOrNull(payload.min_dte),
    secondaryMinDte: finiteOrNull(payload.sec_min_dte),
    spot: finiteOrNull(payload.spot),
    zeroGamma: finiteOrNull(payload.zero_gamma),
    majorPositiveVolume: finiteOrNull(payload.major_pos_vol),
    majorPositiveOpenInterest: finiteOrNull(payload.major_pos_oi),
    majorNegativeVolume: finiteOrNull(payload.major_neg_vol),
    majorNegativeOpenInterest: finiteOrNull(payload.major_neg_oi),
    netGexVolume: finiteOrNull(payload.sum_gex_vol),
    netGexOpenInterest: finiteOrNull(payload.sum_gex_oi),
    maxPriors
  };
};

const directionFor = (chain) => {
  if (!chain || !Number.isFinite(chain.netGexVolume) || !Number.isFinite(chain.netGexOpenInterest)) {
    return 'unavailable';
  }
  if (chain.netGexVolume > 0 && chain.netGexOpenInterest > 0) return 'positive';
  if (chain.netGexVolume < 0 && chain.netGexOpenInterest < 0) return 'negative';
  return 'mixed';
};

const formatGexDirection = (direction) => ({
  positive: 'positive',
  negative: 'negative',
  mixed: 'mixed',
  unavailable: 'unavailable'
})[direction];

export const buildGexStrategy = ({ full, zero, marketPrice, technicalEvaluation }) => {
  const fullRegime = directionFor(full);
  const zeroRegime = directionFor(zero);
  const availableRegimes = [fullRegime, zeroRegime].filter((regime) => regime !== 'unavailable');
  const regimesAgree = availableRegimes.length > 0
    && availableRegimes.every((regime) => regime === availableRegimes[0])
    && availableRegimes[0] !== 'mixed';
  const regime = regimesAgree ? availableRegimes[0] : 'mixed';
  const reference = {
    majorPositiveVolume: zero?.majorPositiveVolume ?? full?.majorPositiveVolume,
    majorNegativeVolume: zero?.majorNegativeVolume ?? full?.majorNegativeVolume
  };
  const spot = zero?.spot ?? full?.spot ?? finiteOrNull(marketPrice);
  const zeroGamma = zero?.zeroGamma ?? full?.zeroGamma;

  const base = {
    status: 'unavailable',
    regime,
    fullRegime: formatGexDirection(fullRegime),
    zeroDteRegime: formatGexDirection(zeroRegime),
    spot,
    zeroGamma: finiteOrNull(zeroGamma),
    majorPositive: finiteOrNull(reference?.majorPositiveVolume),
    majorNegative: finiteOrNull(reference?.majorNegativeVolume),
    technicalAlignment: 'not evaluated',
    title: 'GEX strategy context unavailable',
    bias: 'No setup',
    rationale: 'Waiting for valid GEX levels and a current underlying price.',
    trigger: 'Wait for a valid Classic snapshot.',
    invalidation: 'No trade setup is available.',
    recommendedAction: 'No GEX-based setup is available; do not treat the price-only analysis as GEX-confirmed.'
  };

  if (!reference || !Number.isFinite(spot) || !Number.isFinite(zeroGamma)) return base;

  const location = spot > zeroGamma ? 'above' : spot < zeroGamma ? 'below' : 'at';
  const technicalBias = technicalEvaluation?.status === 'CONFIRMED'
    ? 'bullish'
    : technicalEvaluation?.status === 'DANGER'
      ? 'bearish'
      : null;

  if (regime === 'mixed') {
    return {
      ...base,
      status: 'mixed',
      title: 'Mixed GEX — wait for alignment',
      rationale: `Volume GEX is ${formatGexDirection(zeroRegime)} and 90-day GEX is ${formatGexDirection(fullRegime)}; the positioning views do not provide a consistent regime.`,
      trigger: 'Wait for volume and open-interest GEX to align and for price to confirm a level.',
      invalidation: 'Do not take a directional setup from conflicting GEX readings.',
      recommendedAction: 'Wait for the GEX views to align; no directional trade is suggested from this snapshot.'
    };
  }

  const direction = regime === 'negative'
    ? (location === 'above' ? 'bullish' : location === 'below' ? 'bearish' : null)
    : (location === 'below' ? 'bullish' : location === 'above' ? 'bearish' : null);
  const technicalConflict = Boolean(direction && technicalBias && direction !== technicalBias);

  if (technicalConflict) {
    return {
      ...base,
      status: 'conflict',
      title: 'Signals conflict — no directional setup',
      bias: 'Wait',
      technicalAlignment: 'conflicting',
      rationale: `GEX suggests a ${direction} ${regime === 'negative' ? 'expansion' : 'mean-reversion'} context, while the daily price confirmation is ${technicalBias}.`,
      trigger: 'Wait for the daily price confirmation and GEX context to point in the same direction.',
      invalidation: 'No directional trade is suggested while the signals conflict.',
      recommendedAction: 'Wait for the daily price confirmation and GEX context to align before considering a directional position.'
    };
  }

  const technicalAlignment = direction && technicalBias
    ? 'aligned'
    : 'context only';
  if (regime === 'positive') {
    const level = direction === 'bullish'
      ? reference.majorNegativeVolume
      : reference.majorPositiveVolume;
    const levelName = direction === 'bullish' ? 'major negative-volume GEX' : 'major positive-volume GEX';
    const side = direction === 'bullish' ? 'upward' : 'downward';
    return {
      ...base,
      status: 'ready',
      technicalAlignment,
      title: direction ? 'Positive-GEX mean-reversion watch' : 'Positive-GEX range context',
      bias: direction ? `${direction[0].toUpperCase()}${direction.slice(1)} only on confirmation` : 'Neutral near zero gamma',
      rationale: `Volume and open-interest GEX are positive. Spot is ${location} zero gamma (${zeroGamma.toFixed(2)}), a context commonly associated with dampened moves; treat the major levels as areas to watch, not guaranteed support or resistance.`,
      trigger: direction && Number.isFinite(level)
        ? `Watch for a confirmed ${side} rejection or hold at ${levelName} near ${level.toFixed(2)}; a move back toward zero gamma is the conditional scenario.`
        : 'Wait for price to test and confirm a reaction at a major GEX level.',
      invalidation: direction && Number.isFinite(level)
        ? `A sustained move through ${level.toFixed(2)} weakens the mean-reversion scenario.`
        : 'Reassess if price establishes itself beyond a major GEX level.',
      candidateStructure: direction ? 'Defined-risk mean-reversion options structure, pending option-chain review.' : null,
      recommendedAction: direction
        ? 'If price confirms the stated level reaction, review a defined-risk mean-reversion structure against the live option chain before entry.'
        : 'Wait for price to test and confirm a major GEX level before considering a position.'
    };
  }

  const level = direction === 'bullish'
    ? reference.majorPositiveVolume
    : reference.majorNegativeVolume;
  const levelName = direction === 'bullish' ? 'major positive-volume GEX' : 'major negative-volume GEX';
  const side = direction === 'bullish' ? 'upward' : 'downward';
  return {
    ...base,
    status: 'ready',
    technicalAlignment,
    title: direction ? 'Negative-GEX expansion watch' : 'Negative-GEX volatility context',
    bias: direction ? `${direction[0].toUpperCase()}${direction.slice(1)} only on confirmation` : 'Neutral near zero gamma',
    rationale: `Volume and open-interest GEX are negative. Spot is ${location} zero gamma (${zeroGamma.toFixed(2)}), a context in which moves may expand; wait for price confirmation rather than anticipating direction.`,
    trigger: direction && Number.isFinite(level)
      ? `Watch for a confirmed ${side} break and hold around ${levelName} near ${level.toFixed(2)}, with price remaining ${location} zero gamma.`
      : 'Wait for price to break and hold beyond a major GEX level.',
    invalidation: direction
      ? `A sustained move back across zero gamma at ${zeroGamma.toFixed(2)} weakens the expansion scenario.`
      : 'Reassess if price reclaims or loses zero gamma.',
    candidateStructure: direction ? `Defined-risk ${direction} option structure, pending option-chain review.` : null,
    recommendedAction: direction
      ? `If price confirms the stated break-and-hold, review a defined-risk ${direction} structure against the live option chain before entry.`
      : 'Wait for price to move away from zero gamma and confirm a major GEX level before considering a position.'
  };
};

export const getGexbotConfig = (env = process.env) => {
  const rawInterval = env.GEXBOT_REFRESH_INTERVAL_MS;
  const refreshIntervalMs = rawInterval === undefined || rawInterval === ''
    ? DEFAULT_REFRESH_INTERVAL_MS
    : Number(rawInterval);
  if (!Number.isInteger(refreshIntervalMs)
    || refreshIntervalMs < MIN_REFRESH_INTERVAL_MS
    || refreshIntervalMs > MAX_REFRESH_INTERVAL_MS) {
    throw new Error(`GEXBOT_REFRESH_INTERVAL_MS must be between ${MIN_REFRESH_INTERVAL_MS} and ${MAX_REFRESH_INTERVAL_MS}`);
  }
  return {
    apiKey: env.GEXBOT_API_KEY?.trim() || '',
    enabled: readBooleanEnv(env, 'GEXBOT_ENABLED', true),
    refreshIntervalMs
  };
};

export class GexbotWorker {
  constructor({
    repository,
    apiKey = '',
    enabled = true,
    refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
    fetchImpl = fetch,
    logger = console,
    now = Date.now
  }) {
    this.repository = repository;
    this.apiKey = apiKey;
    this.enabled = enabled;
    this.refreshIntervalMs = refreshIntervalMs;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.now = now;
    this.timer = null;
    this.refreshPromise = null;
    this.symbolRefreshQueue = Promise.resolve();
    this.symbolRefreshes = new Map();
    this.supportedSymbols = null;
    this.supportedSymbolsFetchedAt = 0;
  }

  start() {
    if (this.timer || !this.enabled || !this.apiKey) return;
    this.timer = setInterval(() => {
      this.refresh().catch((error) => this.logger.error('Scheduled GEXBot refresh failed:', error));
    }, this.refreshIntervalMs);
    this.timer.unref?.();
    this.refresh().catch((error) => this.logger.error('Initial GEXBot refresh failed:', error));
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.start();
    else this.stop();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async getSnapshot() {
    if (!this.enabled) {
      return {
        status: 'disabled',
        provider: 'GEXBot Classic',
        error: 'GEXBot is disabled in provider settings.',
        symbols: {},
        updatedAt: null,
        refreshIntervalMs: this.refreshIntervalMs
      };
    }
    if (!this.apiKey) {
      return {
        status: 'not_configured',
        provider: 'GEXBot Classic',
        error: 'Set GEXBOT_API_KEY in the backend environment to enable Classic GEX context.',
        symbols: {},
        updatedAt: null,
        refreshIntervalMs: this.refreshIntervalMs
      };
    }
    const snapshot = await this.repository.getGexbotSnapshot();
    if (!snapshot || snapshot.status === 'pending') {
      const watchlists = await this.repository.getWatchlists?.();
      const hasSavedSymbols = Boolean(watchlists?.equities?.length || watchlists?.indexes?.length);
      if (hasSavedSymbols && !this.refreshPromise) {
        this.refresh().catch((error) => this.logger.error('Initial GEXBot refresh failed:', error));
      }
    }
    return snapshot || {
      status: 'pending',
      provider: 'GEXBot Classic',
      symbols: {},
      updatedAt: null,
      refreshIntervalMs: this.refreshIntervalMs
    };
  }

  async requestJson(url, authenticated = false) {
    const headers = {
      Accept: 'application/json',
      'User-Agent': USER_AGENT
    };
    if (authenticated) headers.Authorization = `Bearer ${this.apiKey}`;
    const response = await this.fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
    });
    if (!response.ok) {
      const retryAfter = response.headers?.get?.('retry-after');
      throw new Error(`GEXBot returned HTTP ${response.status}${retryAfter ? `; retry after ${retryAfter} seconds` : ''}`);
    }
    return response.json();
  }

  async getSupportedSymbols() {
    if (this.supportedSymbols && this.now() - this.supportedSymbolsFetchedAt < TICKER_CACHE_TTL_MS) {
      return this.supportedSymbols;
    }
    const payload = await this.requestJson(`${API_BASE_URL}/tickers`);
    const symbols = [...(payload.stocks || []), ...(payload.indexes || [])];
    if (!Array.isArray(payload.stocks) || !Array.isArray(payload.indexes) || symbols.length === 0) {
      throw new Error('GEXBot ticker catalog response is invalid.');
    }
    this.supportedSymbols = new Set(symbols.map((symbol) => String(symbol).toUpperCase()));
    this.supportedSymbolsFetchedAt = this.now();
    return this.supportedSymbols;
  }

  async fetchCategory(symbol, category) {
    const safeSymbol = encodeURIComponent(symbol);
    const payload = await this.requestJson(`${API_BASE_URL}/${safeSymbol}/classic/gex_${category}`, true);
    return normalizeCategory(payload, symbol, category);
  }

  async fetchSymbol(symbol) {
    const [fullResult, zeroResult] = await Promise.allSettled([
      this.fetchCategory(symbol, 'full'),
      this.fetchCategory(symbol, 'zero')
    ]);
    return {
      symbol,
      full: fullResult.status === 'fulfilled' ? fullResult.value : null,
      zero: zeroResult.status === 'fulfilled' ? zeroResult.value : null,
      errors: [
        fullResult.status === 'rejected' && `90-day GEX unavailable: ${fullResult.reason.message}`,
        zeroResult.status === 'rejected' && `0DTE GEX unavailable: ${zeroResult.reason.message}`
      ].filter(Boolean)
    };
  }

  async getRequestedSymbols() {
    const watchlists = await this.repository.getWatchlists?.();
    if (watchlists) {
      return [...new Set([...(watchlists.equities || []), ...(watchlists.indexes || [])]
        .map((symbol) => String(symbol).trim().toUpperCase())
        .filter((symbol) => /^[A-Z0-9.-]{1,6}$/.test(symbol)))];
    }
    const configuredSymbols = await this.repository.getSymbols?.();
    return [...new Set((configuredSymbols || [])
      .map((symbol) => String(symbol).trim().toUpperCase())
      .filter((symbol) => /^[A-Z0-9.-]{1,6}$/.test(symbol)))];
  }

  async refresh() {
    if (!this.enabled || !this.apiKey) return this.getSnapshot();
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

  async refreshSymbol(symbol, { force = true } = {}) {
    if (!this.enabled || !this.apiKey) return this.getSnapshot();
    const normalizedSymbol = String(symbol).trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,6}$/.test(normalizedSymbol)) {
      throw new Error('A valid ticker symbol is required for GEX refresh.');
    }
    if (this.refreshPromise) await this.refreshPromise;
    if (this.symbolRefreshes.has(normalizedSymbol)) return this.symbolRefreshes.get(normalizedSymbol);

    const request = this.symbolRefreshQueue.then(() => this.refreshOneSymbol(normalizedSymbol, force));
    this.symbolRefreshes.set(normalizedSymbol, request);
    this.symbolRefreshQueue = request.then(() => undefined, () => undefined);
    try {
      return await request;
    } finally {
      this.symbolRefreshes.delete(normalizedSymbol);
    }
  }

  async refreshOneSymbol(symbol, force) {
    const previous = await this.repository.getGexbotSnapshot() || { symbols: {}, unsupportedSymbols: [] };
    const cached = previous.symbols?.[symbol];
    const cachedAt = Date.parse(cached?.updatedAt || '');
    const isFresh = !cached?.stale && Number.isFinite(cachedAt)
      && this.now() - cachedAt < this.refreshIntervalMs;
    if (!force && (isFresh || previous.unsupportedSymbols?.includes(symbol))) return previous;

    let supportedSymbols;
    try {
      supportedSymbols = await this.getSupportedSymbols();
    } catch (error) {
      const symbols = { ...(previous.symbols || {}) };
      symbols[symbol] = {
        ...symbols[symbol],
        errors: [error.message],
        lastAttemptAt: new Date(this.now()).toISOString(),
        stale: Boolean(symbols[symbol]?.updatedAt),
        recommendationOverride: 'The latest GEX refresh failed; do not open a new position based on unavailable GEX data.'
      };
      const snapshot = {
        ...previous,
        status: 'partial',
        provider: 'GEXBot Classic',
        symbols,
        lastAttemptAt: new Date(this.now()).toISOString(),
        refreshIntervalMs: this.refreshIntervalMs
      };
      await this.repository.saveGexbotSnapshot(snapshot);
      return snapshot;
    }

    if (!supportedSymbols.has(symbol)) {
      const symbols = { ...(previous.symbols || {}) };
      delete symbols[symbol];
      const unsupportedSymbols = [...new Set([...(previous.unsupportedSymbols || []), symbol])];
      const snapshot = {
        ...previous,
        status: 'partial',
        provider: 'GEXBot Classic',
        symbols,
        unsupportedSymbols,
        error: `GEXBot Classic does not list: ${unsupportedSymbols.join(', ')}.`,
        lastAttemptAt: new Date(this.now()).toISOString(),
        refreshIntervalMs: this.refreshIntervalMs
      };
      await this.repository.saveGexbotSnapshot(snapshot);
      return snapshot;
    }

    const result = await this.fetchSymbol(symbol);
    const marketSnapshot = await this.repository.getSnapshot();
    const updatedAt = new Date(this.now()).toISOString();
    const symbols = { ...(previous.symbols || {}) };
    const full = result.full || symbols[symbol]?.full || null;
    const zero = result.zero || symbols[symbol]?.zero || null;
    if (!full && !zero) {
      symbols[symbol] = {
        ...symbols[symbol],
        full: null,
        zero: null,
        strategy: null,
        errors: result.errors,
        lastAttemptAt: updatedAt,
        stale: Boolean(symbols[symbol]?.updatedAt),
        recommendationOverride: 'The latest GEX refresh failed; do not open a new position based on incomplete GEX data.'
      };
    } else {
      const strategy = buildGexStrategy({
        full,
        zero,
        marketPrice: marketSnapshot.quotes?.[symbol]?.price ?? marketSnapshot.stats?.[symbol]?.currentPrice,
        technicalEvaluation: marketSnapshot.evaluations?.[symbol]
      });
      symbols[symbol] = {
        full,
        zero,
        strategy,
        errors: result.errors,
        updatedAt,
        lastAttemptAt: updatedAt,
        stale: false,
        recommendationOverride: result.errors.length > 0
          ? 'The latest GEX refresh is incomplete; wait for both horizons before opening a new GEX-based position.'
          : strategy.recommendedAction
      };
    }

    const unsupportedSymbols = (previous.unsupportedSymbols || []).filter((item) => item !== symbol);
    const hasErrors = Object.values(symbols).some((item) => item.errors?.length > 0);
    const snapshot = {
      ...previous,
      status: hasErrors || unsupportedSymbols.length > 0 ? 'partial' : 'ready',
      provider: 'GEXBot Classic',
      categoryHorizons: { full: '90d', zero: '0DTE' },
      symbols,
      unsupportedSymbols,
      error: unsupportedSymbols.length > 0
        ? `GEXBot Classic does not list: ${unsupportedSymbols.join(', ')}.`
        : null,
      updatedAt,
      lastAttemptAt: updatedAt,
      refreshIntervalMs: this.refreshIntervalMs
    };
    await this.repository.saveGexbotSnapshot(snapshot);
    return snapshot;
  }

  async refreshSymbols() {
    const previous = await this.repository.getGexbotSnapshot() || { symbols: {} };
    const requestedSymbols = await this.getRequestedSymbols();
    if (requestedSymbols.length === 0) {
      return {
        ...previous,
        status: 'pending',
        provider: 'GEXBot Classic',
        error: 'Waiting for saved watchlists before requesting GEX data.',
        refreshIntervalMs: this.refreshIntervalMs
      };
    }

    let supportedSymbols;
    try {
      supportedSymbols = await this.getSupportedSymbols();
    } catch (error) {
      const lastAttemptAt = new Date(this.now()).toISOString();
      const symbols = { ...(previous.symbols || {}) };
      for (const [symbol, cached] of Object.entries(symbols)) {
        const cachedAt = Date.parse(cached.updatedAt || '');
        if (!Number.isFinite(cachedAt) || this.now() - cachedAt <= this.refreshIntervalMs) continue;
        symbols[symbol] = {
          ...cached,
          stale: true,
          recommendationOverride: 'GEXBot could not refresh the ticker catalog; this cached snapshot is stale.'
        };
      }
      const failedSnapshot = {
        ...previous,
        status: Object.keys(previous.symbols || {}).length > 0 ? 'stale' : 'error',
        provider: 'GEXBot Classic',
        error: error.message,
        symbols,
        lastAttemptAt,
        refreshIntervalMs: this.refreshIntervalMs
      };
      await this.repository.saveGexbotSnapshot(failedSnapshot);
      this.logger.error('GEXBot ticker catalog failed:', error.message);
      return failedSnapshot;
    }

    const requestedSet = new Set(requestedSymbols);
    const symbols = { ...(previous.symbols || {}) };
    const supported = requestedSymbols.filter((symbol) => supportedSymbols.has(symbol));
    const unsupportedSet = new Set(requestedSymbols.filter((symbol) => !supportedSymbols.has(symbol)));
    for (const symbol of previous.unsupportedSymbols || []) {
      if (!requestedSet.has(symbol)) unsupportedSet.add(symbol);
    }
    const unsupportedSymbols = [...unsupportedSet];
    for (const symbol of unsupportedSet) delete symbols[symbol];
    for (const [symbol, cached] of Object.entries(symbols)) {
      if (requestedSet.has(symbol)) continue;
      const cachedAt = Date.parse(cached.updatedAt || '');
      const age = Number.isFinite(cachedAt) ? this.now() - cachedAt : Number.POSITIVE_INFINITY;
      if (age > ON_DEMAND_CACHE_TTL_MS) {
        delete symbols[symbol];
      } else if (age > this.refreshIntervalMs) {
        symbols[symbol] = {
          ...cached,
          stale: true,
          recommendationOverride: 'This cached GEX snapshot is stale; refresh it before considering any setup.'
        };
      }
    }
    const results = await mapWithConcurrency(supported, MAX_CONCURRENT_SYMBOLS, (symbol) => this.fetchSymbol(symbol));
    const marketSnapshot = await this.repository.getSnapshot();
    const updatedAt = new Date(this.now()).toISOString();
    let failedSymbols = 0;

    for (const result of results) {
      if (!result.full && !result.zero) {
        failedSymbols += 1;
        const staleSymbol = symbols[result.symbol];
        if (staleSymbol) {
          symbols[result.symbol] = {
            ...staleSymbol,
            errors: result.errors,
            lastAttemptAt: updatedAt,
            stale: true,
            recommendationOverride: 'The latest GEX refresh failed; do not open a new position based on stale GEX levels.'
          };
        } else {
          symbols[result.symbol] = {
            full: null,
            zero: null,
            strategy: null,
            errors: result.errors,
            lastAttemptAt: updatedAt,
            recommendationOverride: 'The latest GEX refresh failed; do not open a new position based on incomplete GEX data.'
          };
        }
        this.logger.error(`GEXBot data failed for ${result.symbol}:`, result.errors.join('; '));
        continue;
      }

      const full = result.full || symbols[result.symbol]?.full || null;
      const zero = result.zero || symbols[result.symbol]?.zero || null;
      const marketPrice = marketSnapshot.quotes?.[result.symbol]?.price
        ?? marketSnapshot.stats?.[result.symbol]?.currentPrice;
      symbols[result.symbol] = {
        full,
        zero,
        strategy: buildGexStrategy({
          full,
          zero,
          marketPrice,
          technicalEvaluation: marketSnapshot.evaluations?.[result.symbol]
        }),
        errors: result.errors,
        updatedAt,
        lastAttemptAt: updatedAt,
        stale: false,
        recommendationOverride: result.errors.length > 0
          ? 'The latest GEX refresh is incomplete; wait for both horizons before opening a new GEX-based position.'
          : null
      };
      if (result.errors.length === 0) {
        symbols[result.symbol].recommendationOverride = symbols[result.symbol].strategy.recommendedAction;
      }
      if (result.errors.length > 0) failedSymbols += 1;
    }

    const status = failedSymbols > 0 || unsupportedSymbols.length > 0 ? 'partial' : 'ready';
    const snapshot = {
      status,
      provider: 'GEXBot Classic',
      categoryHorizons: { full: '90d', zero: '0DTE' },
      symbols,
      unsupportedSymbols,
      error: unsupportedSymbols.length > 0
        ? `GEXBot Classic does not list: ${unsupportedSymbols.join(', ')}.`
        : null,
      updatedAt,
      lastAttemptAt: updatedAt,
      refreshIntervalMs: this.refreshIntervalMs
    };
    await this.repository.saveGexbotSnapshot(snapshot);
    return snapshot;
  }
}
