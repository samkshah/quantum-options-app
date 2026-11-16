import { STOCK_SECTOR_GROUPS } from '../shared/stockSectorGroups.js';
import { screenOptionContracts } from './optionsLiquidity.js';

const PROVIDER_TIMEOUT_MS = 15 * 1000;
const MAX_CONCURRENT_SYMBOLS = 4;
const MAX_OPTION_PAGES = 20;
const MARKET_CAP_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const EMPTY_GROUPS = STOCK_SECTOR_GROUPS.map(({ id, label }) => ({ id, label, candidates: [] }));

const requestJson = async (fetchImpl, url) => {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
  return response.json();
};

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

const dateOnly = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);

export class SectorDiscoveryWorker {
  constructor({
    repository,
    massiveKey = '',
    polygonKey = '',
    schwabClient = null,
    config,
    fetchImpl = fetch,
    logger = console,
    now = Date.now
  }) {
    this.repository = repository;
    this.apiKey = massiveKey || polygonKey;
    this.provider = massiveKey ? 'Massive' : 'Polygon.io';
    this.schwabClient = schwabClient;
    this.baseUrl = massiveKey ? 'https://api.massive.com' : 'https://api.polygon.io';
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.now = now;
    this.timer = null;
    this.refreshPromise = null;
  }

  start() {
    if (this.timer || !this.config.enabled || !this.hasOptionsProvider()) return;
    this.timer = setInterval(() => {
      this.refresh().catch((error) => this.logger.error('Scheduled sector-discovery refresh failed:', error));
    }, this.config.refreshIntervalMs);
    this.timer.unref?.();
    this.refresh().catch((error) => this.logger.error('Initial sector-discovery refresh failed:', error));
  }

  setEnabled(enabled) {
    this.config = { ...this.config, enabled };
    if (enabled) this.start();
    else this.stop();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async getSnapshot() {
    if (!this.config.enabled) {
      return {
        status: 'disabled',
        provider: this.provider,
        error: 'Options discovery is disabled by OPTIONS_DISCOVERY_ENABLED=false.',
        thresholds: this.config,
        groups: []
      };
    }
    if (!this.hasOptionsProvider()) {
      return {
        status: 'not_configured',
        provider: 'Massive / Polygon.io or Charles Schwab',
        error: 'Set MASSIVE_API_KEY or POLYGON_API_KEY for options/market-cap data, or connect and enable Charles Schwab for option chains.',
        thresholds: this.config,
        groups: []
      };
    }
    return await this.repository.getSectorDiscoverySnapshot() || {
      status: 'pending',
      provider: this.provider,
      thresholds: this.config,
      groups: EMPTY_GROUPS,
      updatedAt: null
    };
  }

  async refresh() {
    if (!this.config.enabled) return this.getSnapshot();
    if (!this.hasOptionsProvider()) return this.getSnapshot();
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshSymbols();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  hasOptionsProvider() {
    return Boolean(this.apiKey || this.schwabClient?.isReady());
  }

  async fetchMarketCap(symbol) {
    const url = new URL(`${this.baseUrl}/v3/reference/tickers/${encodeURIComponent(symbol)}`);
    url.searchParams.set('apiKey', this.apiKey);
    const payload = await requestJson(this.fetchImpl, url);
    const details = payload.results;
    if (!details || !Number.isFinite(details.market_cap)) {
      throw new Error('Market capitalization is not present in the ticker reference response.');
    }
    return { marketCap: details.market_cap, name: details.name || symbol };
  }

  async fetchOptionContracts(symbol) {
    let massiveError = null;
    if (this.apiKey) {
      try {
        return {
          contracts: await this.fetchMassiveOptionContracts(symbol),
          provider: this.provider
        };
      } catch (error) {
        massiveError = error;
        if (!this.schwabClient?.isReady()) throw error;
        this.logger.error(`Massive options snapshot failed for ${symbol}; trying Schwab:`, error.message);
      }
    }
    if (this.schwabClient?.isReady()) {
      return {
        contracts: await this.schwabClient.fetchOptionContracts(symbol, {
          minDte: this.config.minDte,
          maxDte: this.config.maxDte,
          now: this.now()
        }),
        provider: 'Charles Schwab'
      };
    }
    if (massiveError) throw massiveError;
    throw new Error('No enabled options-chain provider is connected.');
  }

  async fetchMassiveOptionContracts(symbol) {
    const earliestExpiration = dateOnly(this.now() + this.config.minDte * 24 * 60 * 60 * 1000);
    const latestExpiration = dateOnly(this.now() + this.config.maxDte * 24 * 60 * 60 * 1000);
    let url = new URL(`${this.baseUrl}/v3/snapshot/options/${encodeURIComponent(symbol)}`);
    url.searchParams.set('expiration_date.gte', earliestExpiration);
    url.searchParams.set('expiration_date.lte', latestExpiration);
    url.searchParams.set('limit', '250');
    url.searchParams.set('apiKey', this.apiKey);

    const contracts = [];
    for (let page = 0; url && page < MAX_OPTION_PAGES; page += 1) {
      const payload = await requestJson(this.fetchImpl, url);
      if (!Array.isArray(payload.results)) throw new Error('Options snapshot response is missing results.');
      contracts.push(...payload.results);
      if (!payload.next_url) {
        url = null;
        continue;
      }

      const nextUrl = new URL(payload.next_url, this.baseUrl);
      const allowedHosts = new Set(['api.massive.com', 'api.polygon.io']);
      if (nextUrl.protocol !== 'https:' || !allowedHosts.has(nextUrl.hostname)) {
        throw new Error('Provider returned an unexpected pagination URL.');
      }
      nextUrl.searchParams.set('apiKey', this.apiKey);
      url = nextUrl;
    }
    if (url) throw new Error(`Options chain exceeded ${MAX_OPTION_PAGES} pages.`);
    return contracts;
  }

  async refreshSymbols() {
    const previous = await this.repository.getSectorDiscoverySnapshot();
    const previousCandidates = new Map(
      (previous?.groups || []).flatMap((group) => group.candidates.map((candidate) => [candidate.symbol, candidate]))
    );
    const capIsStale = (candidate) => {
      if (!candidate?.marketCapUpdatedAt || !Number.isFinite(candidate.marketCap)) return true;
      const lastUpdated = Date.parse(candidate.marketCapUpdatedAt);
      return !Number.isFinite(lastUpdated) || this.now() - lastUpdated >= MARKET_CAP_REFRESH_INTERVAL_MS;
    };
    const candidates = STOCK_SECTOR_GROUPS.flatMap((group) => group.symbols.map((symbol) => ({
      groupId: group.id,
      groupLabel: group.label,
      symbol,
      previous: previousCandidates.get(symbol)
    })));

    const refreshed = await mapWithConcurrency(candidates, MAX_CONCURRENT_SYMBOLS, async (candidate) => {
      const errors = [];
      let marketCap = candidate.previous?.marketCap ?? null;
      let name = candidate.previous?.name || candidate.symbol;
      let marketCapUpdatedAt = candidate.previous?.marketCapUpdatedAt || null;

      if (capIsStale(candidate.previous) && this.apiKey) {
        try {
          const reference = await this.fetchMarketCap(candidate.symbol);
          marketCap = reference.marketCap;
          name = reference.name;
          marketCapUpdatedAt = new Date(this.now()).toISOString();
        } catch (error) {
          errors.push(`Market cap unavailable: ${error.message}`);
          this.logger.error(`Market-cap lookup failed for ${candidate.symbol}:`, error.message);
        }
      }

      let optionScreen = {
        status: 'unavailable',
        passingContracts: 0,
        evaluatedContracts: 0,
        ivContext: null,
        reason: null
      };
      let optionsProvider = null;
      try {
        const result = await this.fetchOptionContracts(candidate.symbol);
        optionsProvider = result.provider;
        optionScreen = screenOptionContracts(result.contracts, this.config, this.now());
      } catch (error) {
        errors.push(`Options snapshot unavailable: ${error.message}`);
        this.logger.error(`Options snapshot failed for ${candidate.symbol}:`, error.message);
      }

      return {
        symbol: candidate.symbol,
        name,
        marketCap,
        marketCapUpdatedAt,
        optionsStatus: optionScreen.status,
        optionsProvider,
        passingContracts: optionScreen.passingContracts,
        evaluatedContracts: optionScreen.evaluatedContracts,
        ivContext: optionScreen.ivContext,
        screenReason: optionScreen.reason,
        errors
      };
    });

    const refreshedBySymbol = new Map(candidates.map((candidate, index) => [
      candidate.symbol,
      { ...refreshed[index], groupId: candidate.groupId }
    ]));
    const groups = STOCK_SECTOR_GROUPS.map((group) => {
      const sorted = group.symbols
        .map((symbol) => refreshedBySymbol.get(symbol))
        .sort((left, right) => {
          if (left.marketCap === null) return right.marketCap === null ? left.symbol.localeCompare(right.symbol) : 1;
          if (right.marketCap === null) return -1;
          return right.marketCap - left.marketCap || left.symbol.localeCompare(right.symbol);
        });
      let rank = 0;
      return {
        id: group.id,
        label: group.label,
        candidates: sorted.map((candidate) => ({
          ...candidate,
          marketCapRank: candidate.marketCap === null ? null : ++rank
        }))
      };
    });

    const allCandidates = groups.flatMap((group) => group.candidates);
    const status = allCandidates.every((candidate) => candidate.marketCap !== null
      && candidate.optionsStatus !== 'unavailable') ? 'ready' : 'partial';
    const issues = allCandidates.flatMap((candidate) => candidate.errors.map((error) => ({
      symbol: candidate.symbol,
      message: error
    })));
    const snapshot = {
      status,
      provider: this.apiKey ? 'Massive / Polygon.io with Schwab fallback' : 'Charles Schwab',
      quoteRecency: 'Options quotes are supplied by the provider shown for each candidate; entitlement and timing are provider-dependent.',
      universe: 'Curated app groups; ranks are within each group, not exhaustive U.S. sector rankings.',
      thresholds: this.config,
      unavailableCount: allCandidates.filter((candidate) => candidate.optionsStatus === 'unavailable').length,
      missingMarketCapCount: allCandidates.filter((candidate) => candidate.marketCap === null).length,
      issues: issues.slice(0, 5),
      additionalIssueCount: Math.max(0, issues.length - 5),
      groups,
      updatedAt: new Date(this.now()).toISOString()
    };
    await this.repository.saveSectorDiscoverySnapshot(snapshot);
    return snapshot;
  }
}
