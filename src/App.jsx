import { useState, useEffect, useCallback, useRef } from 'react';
import { Compass, RefreshCw, Plus, Trash2 } from 'lucide-react';
import { storageService } from './services/storageService';
import { apiService } from './services/apiService';
import { SECTOR_STOCK_SYMBOLS, STOCK_SECTOR_GROUPS } from './data/stockSectorGroups';
import InteractiveChart from './components/InteractiveChart';
import GexbotStrategyPanel from './components/GexbotStrategyPanel';
import StockHeaderStats from './components/StockHeaderStats';
import PositionsPage from './components/PositionsPage';
import SectorDiscoveryView from './components/SectorDiscoveryView';
import ProviderSettingsPage from './components/ProviderSettingsPage';
import SchwabOptionChainPanel from './components/SchwabOptionChainPanel';

const formatCentralTimestamp = (timestamp) => {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return 'Unknown';

  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short'
  }).format(date);
};

const formatRelativeUpdate = (timestamp) => {
  const updatedAt = new Date(timestamp).getTime();
  if (!Number.isFinite(updatedAt)) return 'unknown';
  const elapsedMinutes = Math.floor(Math.max(0, Date.now() - updatedAt) / 60000);
  if (elapsedMinutes < 1) return 'just now';
  if (elapsedMinutes < 60) return `${elapsedMinutes} min ago`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours} hr ago`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  return `${elapsedDays} day${elapsedDays === 1 ? '' : 's'} ago`;
};

const formatMetricPrice = (value) => Number.isFinite(value) ? `$${value.toFixed(2)}` : '--';

export default function App() {
  const [watchlists, setWatchlists] = useState(storageService.getWatchlists());
  const [activeTicker, setActiveTicker] = useState('MU');
  const [activeStockGroup, setActiveStockGroup] = useState('core');
  const [activePage, setActivePage] = useState(() => (
    new URLSearchParams(window.location.search).get('page') === 'providers' ? 'providers' : 'dashboard'
  ));

  const [quotes, setQuotes] = useState({});
  const [marketStats, setMarketStats] = useState({});
  const [stockCandles, setStockCandles] = useState({});
  const [evaluations, setEvaluations] = useState({});
  const [justifications, setJustifications] = useState({});
  const [candleSources, setCandleSources] = useState({});
  const [symbolUpdatedAt, setSymbolUpdatedAt] = useState({});
  const [providerUpdatedAt, setProviderUpdatedAt] = useState({});
  const [newSymbol, setNewSymbol] = useState('');
  const [newType, setNewType] = useState('equity');
  const [isWatchlistEditorOpen, setIsWatchlistEditorOpen] = useState(false);
  const [areWatchlistsReady, setAreWatchlistsReady] = useState(false);
  const [isSavingWatchlist, setIsSavingWatchlist] = useState(false);
  const [watchlistError, setWatchlistError] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshingTickers, setRefreshingTickers] = useState([]);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [refreshIntervalMs, setRefreshIntervalMs] = useState(5 * 60 * 1000);
  const [backendError, setBackendError] = useState('');
  const [sectorDiscovery, setSectorDiscovery] = useState(null);
  const [sectorDiscoveryError, setSectorDiscoveryError] = useState('');
  const [gexbotSnapshot, setGexbotSnapshot] = useState(null);
  const [gexbotError, setGexbotError] = useState('');
  const [isRefreshingGexbot, setIsRefreshingGexbot] = useState(false);
  const [schwabChainSnapshot, setSchwabChainSnapshot] = useState(null);
  const [schwabChainError, setSchwabChainError] = useState('');
  const [isLoadingSchwabChain, setIsLoadingSchwabChain] = useState(false);
  const isRefreshingRef = useRef(false);
  const refreshingTickersRef = useRef(new Set());
  const isSavingWatchlistRef = useRef(false);
  const watchlistsRef = useRef(watchlists);
  const gexbotInFlightRef = useRef(new Set());
  const lastAutoGexbotRequestRef = useRef(new Map());
  const schwabChainRequestRef = useRef(0);

  useEffect(() => {
    storageService.clearLegacyMarketData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initializeWatchlists = async () => {
      try {
        const savedWatchlists = await apiService.initializeWatchlists(storageService.getWatchlists());
        if (!savedWatchlists) throw new Error('The server did not return saved watchlists.');
        if (cancelled) return;
        watchlistsRef.current = savedWatchlists;
        setWatchlists(savedWatchlists);
        storageService.saveWatchlists(savedWatchlists.equities, savedWatchlists.indexes);
        setWatchlistError('');
      } catch (error) {
        if (cancelled) return;
        console.error('Watchlist initialization failed:', error);
        setWatchlistError(error.message || 'Could not load watchlists from the server.');
      } finally {
        if (!cancelled) setAreWatchlistsReady(true);
      }
    };
    initializeWatchlists();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadGexbot = async () => {
      try {
        const snapshot = await apiService.fetchGexbot();
        if (cancelled) return;
        setGexbotSnapshot(snapshot);
        setGexbotError('');
      } catch (error) {
        if (cancelled) return;
        console.error('GEXBot load failed:', error);
        setGexbotError(error.message || 'Could not load GEXBot data.');
      }
    };
    loadGexbot();
    const pollTimer = setInterval(loadGexbot, 30000);
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadSectorDiscovery = async () => {
      try {
        const snapshot = await apiService.fetchSectorDiscovery();
        if (cancelled) return;
        setSectorDiscovery(snapshot);
        setSectorDiscoveryError('');
      } catch (error) {
        if (cancelled) return;
        console.error('Sector discovery load failed:', error);
        setSectorDiscoveryError(error.message || 'Could not load sector discovery.');
      }
    };
    loadSectorDiscovery();
    const pollTimer = setInterval(loadSectorDiscovery, 30000);
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, []);

  const applyMarketSnapshot = useCallback((snapshot) => {
    setQuotes(snapshot.quotes || {});
    setMarketStats(snapshot.stats || {});
    setStockCandles(snapshot.candles || {});
    setEvaluations(snapshot.evaluations || {});
    setJustifications(snapshot.justifications || {});
    setCandleSources(snapshot.candleSources || {});
    setSymbolUpdatedAt(snapshot.symbolUpdatedAt || {});
    setProviderUpdatedAt(snapshot.providerUpdatedAt || {});
    setLastUpdated(snapshot.updatedAt || null);
    setRefreshIntervalMs(snapshot.refreshIntervalMs || 5 * 60 * 1000);
    if (snapshot.gexbotSnapshot) setGexbotSnapshot(snapshot.gexbotSnapshot);
    setBackendError('');
  }, []);

  const refreshSchwabChain = useCallback(async (symbol) => {
    const normalizedSymbol = String(symbol).trim().toUpperCase();
    if (!normalizedSymbol) return;
    const requestId = ++schwabChainRequestRef.current;
    setIsLoadingSchwabChain(true);
    setSchwabChainError('');
    try {
      const snapshot = await apiService.fetchSchwabChain(normalizedSymbol);
      if (requestId !== schwabChainRequestRef.current) return;
      setSchwabChainSnapshot(snapshot);
    } catch (error) {
      if (requestId !== schwabChainRequestRef.current) return;
      setSchwabChainSnapshot(null);
      setSchwabChainError(error.message || `Could not load ${normalizedSymbol}'s Schwab option chain.`);
    } finally {
      if (requestId === schwabChainRequestRef.current) setIsLoadingSchwabChain(false);
    }
  }, []);

  const refreshData = useCallback(async () => {
    if (!areWatchlistsReady || isRefreshingRef.current || refreshingTickersRef.current.size > 0) return;
    isRefreshingRef.current = true;
    setIsRefreshing(true);
    try {
      const symbols = [...new Set([...watchlists.equities, ...SECTOR_STOCK_SYMBOLS, ...watchlists.indexes])];
      const snapshot = await apiService.configureMarketData(symbols);
      applyMarketSnapshot(snapshot);
    } catch (error) {
      console.error('Market-data backend request failed:', error);
      setBackendError(error.message || 'Market-data backend unavailable.');
    } finally {
      isRefreshingRef.current = false;
      setIsRefreshing(false);
    }
  }, [applyMarketSnapshot, areWatchlistsReady, watchlists.equities, watchlists.indexes]);

  const refreshSelectedTicker = useCallback(async () => {
    if (!areWatchlistsReady || refreshingTickersRef.current.has(activeTicker)) return;
    const symbol = activeTicker;
    refreshingTickersRef.current.add(symbol);
    setRefreshingTickers([...refreshingTickersRef.current]);
    try {
      const [snapshot] = await Promise.all([
        apiService.refreshMarketDataForSymbol(symbol),
        refreshSchwabChain(symbol)
      ]);
      applyMarketSnapshot(snapshot);
    } catch (error) {
      console.error(`Market-data refresh failed for ${symbol}:`, error);
      setBackendError(error.message || `Could not refresh ${symbol}.`);
    } finally {
      refreshingTickersRef.current.delete(symbol);
      setRefreshingTickers([...refreshingTickersRef.current]);
    }
  }, [activeTicker, applyMarketSnapshot, areWatchlistsReady, refreshSchwabChain]);

  useEffect(() => {
    if (!areWatchlistsReady) return undefined;
    const initialRefreshTimer = setTimeout(() => refreshData(), 0);
    const pollTimer = setInterval(async () => {
      if (isRefreshingRef.current || refreshingTickersRef.current.size > 0) return;
      try {
        const snapshot = await apiService.fetchMarketData();
        if (!snapshot.updatedAt) {
          await refreshData();
          return;
        }
        applyMarketSnapshot(snapshot);
      } catch (error) {
        console.error('Market-data backend poll failed:', error);
        setBackendError(error.message || 'Market-data backend unavailable.');
      }
      if (!isSavingWatchlistRef.current) {
        try {
          let savedWatchlists = await apiService.fetchWatchlists();
          if (!savedWatchlists) {
            savedWatchlists = await apiService.initializeWatchlists(storageService.getWatchlists());
          }
          const currentWatchlists = watchlistsRef.current;
          if (savedWatchlists && (
            JSON.stringify(savedWatchlists.equities) !== JSON.stringify(currentWatchlists.equities)
            || JSON.stringify(savedWatchlists.indexes) !== JSON.stringify(currentWatchlists.indexes)
          )) {
            watchlistsRef.current = savedWatchlists;
            setWatchlists(savedWatchlists);
            storageService.saveWatchlists(savedWatchlists.equities, savedWatchlists.indexes);
          }
          setWatchlistError('');
        } catch (error) {
          console.error('Watchlist synchronization failed:', error);
          setWatchlistError(error.message || 'Could not sync watchlists from the server.');
        }
      }
    }, 30000);

    return () => {
      clearTimeout(initialRefreshTimer);
      clearInterval(pollTimer);
    };
  }, [applyMarketSnapshot, areWatchlistsReady, refreshData]);

  const persistWatchlists = async (updated) => {
    if (!areWatchlistsReady || isSavingWatchlistRef.current) return false;
    isSavingWatchlistRef.current = true;
    setIsSavingWatchlist(true);
    setWatchlistError('');
    try {
      const savedWatchlists = await apiService.saveWatchlists(updated);
      watchlistsRef.current = savedWatchlists;
      setWatchlists(savedWatchlists);
      storageService.saveWatchlists(savedWatchlists.equities, savedWatchlists.indexes);
      return true;
    } catch (error) {
      console.error('Watchlist save failed:', error);
      setWatchlistError(error.message || 'Could not save watchlists to the server.');
      return false;
    } finally {
      isSavingWatchlistRef.current = false;
      setIsSavingWatchlist(false);
    }
  };

  const refreshGexbot = useCallback(async (symbol = activeTicker, force = true) => {
    const normalizedSymbol = String(symbol).trim().toUpperCase();
    if (!normalizedSymbol || gexbotInFlightRef.current.has(normalizedSymbol)) return;
    gexbotInFlightRef.current.add(normalizedSymbol);
    setIsRefreshingGexbot(true);
    setGexbotError('');
    try {
      setGexbotSnapshot(await apiService.refreshGexbot(normalizedSymbol, force));
    } catch (error) {
      console.error('GEXBot refresh failed:', error);
      setGexbotError(error.message || 'Could not refresh GEXBot data.');
    } finally {
      gexbotInFlightRef.current.delete(normalizedSymbol);
      setIsRefreshingGexbot(gexbotInFlightRef.current.size > 0);
    }
  }, [activeTicker]);

  useEffect(() => {
    if (activePage !== 'dashboard') return undefined;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void refreshSchwabChain(activeTicker);
    });
    return () => {
      cancelled = true;
    };
  }, [activePage, activeTicker, refreshSchwabChain]);

  useEffect(() => {
    if (!gexbotSnapshot || ['disabled', 'not_configured'].includes(gexbotSnapshot.status)) return;
    const symbol = activeTicker.trim().toUpperCase();
    if (!symbol || gexbotSnapshot.unsupportedSymbols?.includes(symbol)) return;
    const tickerData = gexbotSnapshot.symbols?.[symbol];
    if (tickerData?.updatedAt && !tickerData.stale) return;

    const lastRequestedAt = lastAutoGexbotRequestRef.current.get(symbol) || 0;
    if (Date.now() - lastRequestedAt < 60_000) return;
    lastAutoGexbotRequestRef.current.set(symbol, Date.now());
    void refreshGexbot(symbol, false);
  }, [activeTicker, gexbotSnapshot, refreshGexbot]);

  const handleAddTicker = async (e) => {
    e.preventDefault();
    const sym = newSymbol.trim().toUpperCase();
    if (!sym) return;

    if (newType === 'equity' && !watchlists.equities.includes(sym)) {
      const updated = { ...watchlists, equities: [...watchlists.equities, sym] };
      if (await persistWatchlists(updated)) setNewSymbol('');
    } else if (newType === 'index' && !watchlists.indexes.includes(sym)) {
      const updated = { ...watchlists, indexes: [...watchlists.indexes, sym] };
      if (await persistWatchlists(updated)) setNewSymbol('');
    } else {
      setNewSymbol('');
    }
  };

  const handleRemoveTicker = (sym, isIndex) => {
    const updated = {
      equities: isIndex ? watchlists.equities : watchlists.equities.filter(s => s !== sym),
      indexes: isIndex ? watchlists.indexes.filter(s => s !== sym) : watchlists.indexes
    };
    persistWatchlists(updated);
  };

  const handleSelectTicker = (sym) => {
    setActiveTicker(sym);
  };

  const activeCandles = stockCandles[activeTicker] || [];
  const activeEval = evaluations[activeTicker] || { status: 'LOADING', score: 0, criteria: [] };
  const activeQuote = quotes[activeTicker];
  const activeGexbotData = gexbotSnapshot?.symbols?.[activeTicker];
  const justification = justifications[activeTicker] || {
    title: 'Waiting for reliable market data',
    bias: 'No signal yet',
    summary: 'The backend is preparing this ticker’s analysis.',
    justification: 'A recommendation will appear when enough valid price history is available.',
    action: 'Wait for market data before considering a strategy.'
  };
  const activeDataUpdatedAt = symbolUpdatedAt[activeTicker] || lastUpdated;
  const dataSources = [
    activeQuote?.source && `Quote: ${activeQuote.source}`,
    candleSources[activeTicker] && `History: ${candleSources[activeTicker]}`
  ].filter(Boolean);
  const activeProviderUpdates = providerUpdatedAt[activeTicker] || {};
  const providerFreshness = [
    ['finnhub', 'Finnhub'],
    ['polygon', 'Polygon.io'],
    ['yahooFinance', 'Yahoo Finance']
  ].flatMap(([provider, label]) => activeProviderUpdates[provider]
    ? [{ provider, label, updatedAt: activeProviderUpdates[provider] }]
    : []);
  const activeMarketStats = marketStats[activeTicker];
  const quickIndicators = [
    {
      label: 'Last close',
      value: formatMetricPrice(activeMarketStats?.lastClose),
      detail: activeMarketStats?.lastCloseDate || 'Waiting for daily close'
    },
    {
      label: '1D change',
      value: Number.isFinite(activeMarketStats?.dailyChangePercent)
        ? `${activeMarketStats.dailyChangePercent >= 0 ? '+' : ''}${activeMarketStats.dailyChangePercent.toFixed(2)}%`
        : '--',
      detail: Number.isFinite(activeMarketStats?.dailyChange)
        ? `${activeMarketStats.dailyChange >= 0 ? '+' : '-'}${formatMetricPrice(Math.abs(activeMarketStats.dailyChange))} vs previous close`
        : 'vs previous close',
      valueStyle: Number.isFinite(activeMarketStats?.dailyChange)
        ? activeMarketStats.dailyChange >= 0 ? 'text-emerald-300' : 'text-rose-300'
        : 'text-slate-100'
    },
    {
      label: 'RSI (14)',
      value: Number.isFinite(activeMarketStats?.rsi14) ? activeMarketStats.rsi14.toFixed(1) : '--',
      detail: activeMarketStats?.rsiSignal || 'Needs 15 sessions',
      valueStyle: activeMarketStats?.rsiSignal === 'Overbought'
        ? 'text-amber-300'
        : activeMarketStats?.rsiSignal === 'Oversold'
          ? 'text-cyan-300'
          : 'text-slate-100'
    },
    {
      label: '5-day EMA',
      value: formatMetricPrice(activeMarketStats?.ema5),
      detail: activeMarketStats?.closeVsEma5
        ? `Last close ${activeMarketStats.closeVsEma5.toLowerCase()} EMA`
        : 'Waiting for price history'
    },
    {
      label: '20-day SMA',
      value: formatMetricPrice(activeMarketStats?.sma20),
      detail: activeMarketStats?.closeVsSma20
        ? `Last close ${activeMarketStats.closeVsSma20.toLowerCase()} SMA`
        : 'Needs 20 sessions'
    }
  ];
  const selectedStockGroup = STOCK_SECTOR_GROUPS.find((group) => group.id === activeStockGroup);
  const activeGroupLabel = activeStockGroup === 'indexes'
    ? 'Indexes & ETFs'
    : activeStockGroup === 'discovery'
      ? 'Options discovery'
    : selectedStockGroup?.label || 'Core Watchlist';
  const displayedStockSymbols = activeStockGroup === 'indexes'
    ? watchlists.indexes
    : activeStockGroup === 'discovery'
      ? []
      : selectedStockGroup?.symbols || watchlists.equities;
  const tickerGroups = [
    { id: 'core', label: 'Core', count: watchlists.equities.length },
    ...STOCK_SECTOR_GROUPS.map((group) => ({
      id: group.id,
      label: group.label,
      count: group.symbols.length
    })),
    { id: 'indexes', label: 'Indexes & ETFs', count: watchlists.indexes.length },
    { id: 'discovery', label: 'Options discovery', count: SECTOR_STOCK_SYMBOLS.length }
  ];

  const renderQuickTicker = (symbol) => {
    const evaluation = evaluations[symbol];
    const quote = quotes[symbol];
    const status = evaluation?.status || 'LOADING';
    const score = evaluation?.score ?? 0;
    const statusStyles = status === 'CONFIRMED'
      ? 'border-emerald-500/60 bg-emerald-950/30 text-emerald-300'
      : status === 'FORMING'
        ? 'border-amber-500/50 bg-amber-950/30 text-amber-300'
        : status === 'DANGER'
          ? 'border-rose-500/50 bg-rose-950/30 text-rose-300'
          : 'border-slate-700 bg-slate-950 text-slate-400';
    const dotStyle = status === 'CONFIRMED'
      ? 'bg-emerald-400'
      : status === 'FORMING'
        ? 'bg-amber-400'
        : status === 'DANGER'
          ? 'bg-rose-400'
          : 'bg-slate-500';
    const canRemove = activeStockGroup === 'core' || activeStockGroup === 'indexes';
    const isIndex = activeStockGroup === 'indexes';

    return (
      <div key={symbol} className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => handleSelectTicker(symbol)}
          aria-pressed={symbol === activeTicker}
          className={`flex items-center gap-2 rounded-full border px-3 py-2 font-mono text-xs transition-colors ${statusStyles} ${
            symbol === activeTicker ? 'ring-2 ring-emerald-400 ring-offset-1 ring-offset-slate-950' : 'hover:brightness-125'
          }`}
        >
          <span className="font-bold">${symbol}</span>
          <span className="text-[10px] text-slate-200">{quote ? formatMetricPrice(quote.price) : '--'}</span>
          {Number.isFinite(quote?.percent) && (
            <span className={`text-[10px] ${quote.change >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {quote.change >= 0 ? '+' : ''}{quote.percent.toFixed(2)}%
            </span>
          )}
          <span className={`h-2 w-2 rounded-full ${dotStyle}`} />
          <span className="text-[10px] opacity-80">{status === 'LOADING' ? '--' : `${score}/3`}</span>
        </button>
        {isWatchlistEditorOpen && canRemove && (
          <button
            type="button"
            aria-label={`Remove ${symbol} from ${isIndex ? 'indexes and ETFs' : 'core watchlist'}`}
            onClick={() => handleRemoveTicker(symbol, isIndex)}
            disabled={!areWatchlistsReady || isSavingWatchlist}
            className="rounded-full p-1.5 text-slate-500 hover:bg-rose-950/50 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased">
      <header className="border-b border-slate-800 bg-slate-900/90 sticky top-0 z-50 px-4 min-h-16 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Compass className="w-5 h-5 text-emerald-400" />
          <h1 className="font-bold text-lg font-mono">QUANTUM<span className="text-emerald-400">DESK</span></h1>
        </div>

        <nav aria-label="Main navigation" className="flex items-center gap-1">
          {[
            ['dashboard', 'Dashboard'],
            ['providers', 'Data Providers'],
            ['positions', 'Positions']
          ].map(([page, label]) => (
            <button
              key={page}
              type="button"
              aria-current={activePage === page ? 'page' : undefined}
              onClick={() => setActivePage(page)}
              className={`rounded px-3 py-2 text-xs font-mono ${
                activePage === page ? 'bg-emerald-950/50 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex w-[320px] shrink-0 justify-end">
          {activePage === 'dashboard' && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2">
              <RefreshCw className={`h-3 w-3 text-slate-500 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
              <span className="text-[10px] text-slate-400">
                Scheduled all-symbol updates every {Math.max(1, Math.round(refreshIntervalMs / 60000))} min
              </span>
            </div>
          )}
        </div>
      </header>

      {activePage === 'positions' ? <PositionsPage /> : activePage === 'providers' ? <ProviderSettingsPage /> : (
      <main className="max-w-[1600px] mx-auto px-4 py-6 space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs">
            <div className="min-w-[150px]">
              <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">Market data</span>
              <span className="font-semibold text-slate-100">{activeTicker}</span>
            </div>
            <div className="min-w-[180px]">
              <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">Sources</span>
              <span className={dataSources.length ? 'text-emerald-300' : 'text-amber-300'}>
                {dataSources.length ? dataSources.join(' · ') : 'Waiting for provider data'}
              </span>
            </div>
            <div className="min-w-[210px]">
              <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">Last data update</span>
              <span className="text-slate-300">
              {activeDataUpdatedAt ? formatCentralTimestamp(activeDataUpdatedAt) : 'Not available yet'}
              </span>
            </div>
            <span className="ml-auto text-[10px] text-slate-500">
              Daily candles · Not options data
            </span>
          </div>
          {backendError && (
            <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              Market-data service unavailable: {backendError} {activeDataUpdatedAt ? 'Showing the last stored analysis.' : ''}
            </p>
          )}
        </div>

        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-mono text-sm font-bold text-slate-100">Choose a ticker</h2>
              <p className="mt-1 text-[10px] text-slate-400">Select a symbol to view its strategy and market data.</p>
            </div>
            <button
              type="button"
              aria-expanded={isWatchlistEditorOpen}
              disabled={!areWatchlistsReady}
              onClick={() => setIsWatchlistEditorOpen((isOpen) => !isOpen)}
              className="rounded-md border border-slate-700 px-3 py-2 text-xs font-mono text-slate-300 hover:border-emerald-700 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!areWatchlistsReady ? 'Loading watchlists…' : isWatchlistEditorOpen ? 'Done editing' : 'Manage tickers'}
            </button>
          </div>

          {watchlistError && (
            <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              Watchlist sync failed: {watchlistError}
            </p>
          )}

          <div role="group" aria-label="Ticker groups" className="flex flex-wrap gap-2">
            {tickerGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                aria-pressed={activeStockGroup === group.id}
                onClick={() => setActiveStockGroup(group.id)}
                className={`rounded-md border px-3 py-2 text-xs font-mono transition-colors ${
                  activeStockGroup === group.id
                    ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-300'
                    : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                {group.label} <span className="opacity-60">({group.count})</span>
              </button>
            ))}
          </div>

          {activeStockGroup === 'discovery' ? (
            <SectorDiscoveryView
              snapshot={sectorDiscovery}
              error={sectorDiscoveryError}
              savedSymbols={watchlists.equities}
              isSaving={isSavingWatchlist || !areWatchlistsReady}
              onToggleSaved={(symbol, isSaved) => {
                const updated = {
                  ...watchlists,
                  equities: isSaved
                    ? watchlists.equities.filter((savedSymbol) => savedSymbol !== symbol)
                    : [...watchlists.equities, symbol]
                };
                persistWatchlists(updated);
              }}
              onSelectTicker={handleSelectTicker}
              formatTimestamp={formatCentralTimestamp}
            />
          ) : (
            <div role="group" aria-label={`${activeGroupLabel} symbols`} className="flex flex-wrap gap-2">
              {displayedStockSymbols.map(renderQuickTicker)}
            </div>
          )}

          {isWatchlistEditorOpen && (
            <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div>
                <h3 className="font-mono text-xs font-bold text-slate-200">Manage your watchlists</h3>
                <p className="mt-1 text-[10px] text-slate-400">
                  Custom Core and Index/ETF lists save to your database. Sector groups are curated.
                </p>
              </div>
              <form onSubmit={handleAddTicker} className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value)}
                  disabled={isSavingWatchlist}
                  aria-label="Ticker list"
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-2 text-xs font-mono text-slate-200"
                >
                  <option value="equity">Core watchlist</option>
                  <option value="index">Indexes & ETFs</option>
                </select>
                <input
                  type="text"
                  placeholder="Enter a ticker, e.g. TLT"
                  aria-label="Ticker symbol to add"
                  value={newSymbol}
                  onChange={(e) => setNewSymbol(e.target.value)}
                  disabled={isSavingWatchlist}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono uppercase text-slate-200"
                />
                <button
                  type="submit"
                  disabled={!areWatchlistsReady || isSavingWatchlist}
                  className="flex items-center justify-center gap-2 rounded bg-emerald-600 px-3 py-2 text-xs font-mono font-bold text-slate-950 hover:bg-emerald-500"
                >
                  <Plus className="h-4 w-4" />
                  {isSavingWatchlist ? 'Saving…' : 'Add ticker'}
                </button>
              </form>
            </div>
          )}
        </section>

        <section className="min-w-0 space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
            <div className="flex flex-col justify-between gap-3 border-b border-slate-800 pb-4 sm:flex-row">
              <div>
                <h2 className="font-mono text-2xl font-bold text-slate-100">${activeTicker} Analysis</h2>
                <p className="mt-1 font-mono text-xs text-slate-400">{justification.summary}</p>
                <p className="mt-1 text-[10px] text-slate-500">
                  Recommendation based on: {activeDataUpdatedAt ? `${formatCentralTimestamp(activeDataUpdatedAt)} (Central Time)` : 'Waiting for market data'}
                </p>
              </div>
              <div className="min-w-[180px] flex-1 px-1 sm:px-3">
                <span className="block font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500 sm:text-center">
                  Provider updates
                </span>
                <div aria-label={`${activeTicker} provider update times`} className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] sm:justify-center">
                  {providerFreshness.length > 0
                    ? providerFreshness.map(({ provider, label, updatedAt }) => (
                      <span
                        key={provider}
                        title={`Last successful data update: ${formatCentralTimestamp(updatedAt)} (Central Time)`}
                        className="whitespace-nowrap text-slate-300"
                      >
                        {label} · {formatRelativeUpdate(updatedAt)}
                      </span>
                    ))
                    : <span className="text-slate-500">Waiting for provider updates</span>}
                </div>
              </div>
              <div className="flex flex-col items-start gap-2 sm:items-end">
                <button
                  type="button"
                  onClick={refreshSelectedTicker}
                  disabled={isRefreshing || refreshingTickers.includes(activeTicker) || !areWatchlistsReady}
                  aria-label={`Refresh data and strategy for ${activeTicker} only`}
                  title={`Refresh ${activeTicker}'s enabled market-data providers and GEX context; scheduled all-symbol updates continue separately`}
                  className="flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 hover:border-emerald-700 hover:text-emerald-300 disabled:cursor-wait disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingTickers.includes(activeTicker) ? 'animate-spin text-emerald-400' : ''}`} />
                  {refreshingTickers.includes(activeTicker)
                    ? `Refreshing ${activeTicker}…`
                    : `Refresh ${activeTicker} data & strategy`}
                </button>
                <div className="text-left sm:text-right">
                  <span className="block font-mono text-xs font-bold text-emerald-400">{justification.bias}</span>
                  <span className="font-mono text-sm font-bold text-slate-100">{justification.title}</span>
                </div>
              </div>
            </div>

            <section aria-label="Strategy quick glance" className="space-y-2 border-b border-slate-800 pb-4">
              <h3 className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Strategy quick glance
              </h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                {quickIndicators.map((indicator) => (
                  <div key={indicator.label} className="min-w-0 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5">
                    <span className="block truncate font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500">
                      {indicator.label}
                    </span>
                    <span className={`mt-1 block truncate font-mono text-base font-bold ${indicator.valueStyle || 'text-slate-100'}`}>
                      {indicator.value}
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-slate-400">{indicator.detail}</span>
                  </div>
                ))}
              </div>
            </section>

            <StockHeaderStats
              quote={activeQuote}
              stats={activeMarketStats}
            />

            <GexbotStrategyPanel
              snapshot={gexbotSnapshot}
              symbol={activeTicker}
              isRefreshing={isRefreshingGexbot}
              error={gexbotError}
              onRefresh={refreshGexbot}
            />

            <SchwabOptionChainPanel
              symbol={activeTicker}
              snapshot={schwabChainSnapshot?.symbol === activeTicker ? schwabChainSnapshot : null}
              error={schwabChainError}
              isLoading={isLoadingSchwabChain}
              onRefresh={refreshSchwabChain}
              onOpenProviders={() => setActivePage('providers')}
            />

            <InteractiveChart
              data={activeCandles}
              evaluation={activeEval}
              symbol={activeTicker}
            />

            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs">
              <h3 className="font-bold uppercase text-emerald-400">Trade Justification & Signal Breakdown</h3>
              <p className="leading-relaxed text-slate-300">{justification.justification}</p>
              <div className="pt-2 font-semibold text-amber-400">
                {activeGexbotData ? 'GEX-aware conditional action: ' : 'Price-based action: '}
                {activeGexbotData?.recommendationOverride || justification.action}
              </div>
            </div>
        </section>

      </main>
      )}
    </div>
  );
}