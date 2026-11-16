const KEYS = {
  FINNHUB: 'FINNHUB_KEY',
  POLYGON: 'POLYGON_KEY',
  EQUITIES_WATCHLIST: 'QUANTUM_EQUITIES_WATCHLIST',
  INDEXES_WATCHLIST: 'QUANTUM_INDEXES_WATCHLIST',
  INDEXES_WATCHLIST_MIGRATION: 'QUANTUM_INDEXES_WATCHLIST_MIGRATION_V1',
  CACHED_SCORES: 'QUANTUM_CACHED_SCORES'
};

const DEFAULT_EQUITIES = ["MU", "NVDA", "AMD", "TSLA", "PLTR", "AVGO"];
const NEW_OPTIONS_RELEVANT_ETFS = ["DIA", "XLF", "XLK", "XLE", "XLV", "SMH", "GLD"];
const DEFAULT_INDEXES = ["SPY", "QQQ", "IWM", "TLT", ...NEW_OPTIONS_RELEVANT_ETFS];

export const storageService = {
  clearLegacyMarketData: () => {
    localStorage.removeItem(KEYS.FINNHUB);
    localStorage.removeItem(KEYS.POLYGON);
    localStorage.removeItem(KEYS.CACHED_SCORES);
  },

  getWatchlists: () => {
    try {
      const eq = localStorage.getItem(KEYS.EQUITIES_WATCHLIST);
      const ix = localStorage.getItem(KEYS.INDEXES_WATCHLIST);
      const equities = eq ? JSON.parse(eq) : DEFAULT_EQUITIES;
      let indexes = ix ? JSON.parse(ix) : DEFAULT_INDEXES;

      if (localStorage.getItem(KEYS.INDEXES_WATCHLIST_MIGRATION) !== '1') {
        indexes = [...new Set([...indexes, ...NEW_OPTIONS_RELEVANT_ETFS])];
        localStorage.setItem(KEYS.INDEXES_WATCHLIST, JSON.stringify(indexes));
        localStorage.setItem(KEYS.INDEXES_WATCHLIST_MIGRATION, '1');
      }

      return {
        equities,
        indexes
      };
    } catch {
      return { equities: DEFAULT_EQUITIES, indexes: DEFAULT_INDEXES };
    }
  },

  saveWatchlists: (equities, indexes) => {
    localStorage.setItem(KEYS.EQUITIES_WATCHLIST, JSON.stringify(equities));
    localStorage.setItem(KEYS.INDEXES_WATCHLIST, JSON.stringify(indexes));
  },

};