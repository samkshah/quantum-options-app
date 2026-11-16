import { RefreshCw } from 'lucide-react';

const formatPrice = (value) => Number.isFinite(value) ? `$${value.toFixed(2)}` : '--';
const formatExposure = (value) => {
  if (!Number.isFinite(value)) return '--';
  return `${value > 0 ? '+' : ''}${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
};

const Level = ({ label, value }) => (
  <div className="rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2">
    <span className="block truncate font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
    <span className="mt-1 block font-mono text-sm font-bold text-slate-100">{formatPrice(value)}</span>
  </div>
);

const Horizon = ({ label, data }) => (
  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/50 p-3">
    <div className="flex items-center justify-between gap-2">
      <h4 className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</h4>
      <span className="font-mono text-[9px] text-slate-500">
        {data?.timestamp ? new Date(data.timestamp).toLocaleTimeString() : 'No snapshot'}
      </span>
    </div>
    {data ? (
      <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          <Level label="Spot" value={data.spot} />
          <Level label="Zero gamma" value={data.zeroGamma} />
          <Level label="Major + volume" value={data.majorPositiveVolume} />
          <Level label="Major + OI" value={data.majorPositiveOpenInterest} />
          <Level label="Major − volume" value={data.majorNegativeVolume} />
          <Level label="Major − OI" value={data.majorNegativeOpenInterest} />
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2">
            <span className="block truncate font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500">Net GEX vol / OI</span>
            <span className="mt-1 block font-mono text-xs font-bold text-slate-100">
              {formatExposure(data.netGexVolume)} / {formatExposure(data.netGexOpenInterest)}
            </span>
          </div>
        </div>
        {data.maxPriors?.length > 1 && (
          <p className="font-mono text-[10px] text-slate-400">
            Largest 1m GEX change: strike {formatPrice(data.maxPriors[1].strike)} ({formatExposure(data.maxPriors[1].gex)})
          </p>
        )}
      </>
    ) : (
      <p className="text-xs text-slate-500">This horizon is not available in the latest provider response.</p>
    )}
  </div>
);

export default function GexbotStrategyPanel({ snapshot, symbol, isRefreshing, error, onRefresh }) {
  const tickerData = snapshot?.symbols?.[symbol];
  const strategy = tickerData?.strategy;

  return (
    <section aria-label="GEXBot strategy context" className="space-y-3 rounded-xl border border-cyan-900/60 bg-slate-950/80 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-cyan-300">
            GEXBot Classic · conditional strategy context
          </h3>
          <p className="mt-1 text-[10px] text-slate-500">
            {tickerData?.updatedAt
              ? `${tickerData.stale ? 'Stale snapshot · updated' : 'Updated'} ${new Date(tickerData.updatedAt).toLocaleString()}`
              : snapshot?.status === 'disabled'
                ? 'Disabled in provider settings'
              : snapshot?.status === 'not_configured'
                ? 'Backend provider is not configured'
                : 'Waiting for a Classic snapshot'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onRefresh(symbol, true)}
          disabled={isRefreshing || snapshot?.status === 'not_configured' || snapshot?.status === 'disabled'}
          className="flex items-center gap-1.5 rounded border border-cyan-900 px-2.5 py-1.5 font-mono text-[10px] text-cyan-200 hover:border-cyan-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
          {isRefreshing ? 'Refreshing…' : `Refresh ${symbol} GEX`}
        </button>
      </div>

      {snapshot?.status === 'disabled' ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          GEXBot is disabled. Manage provider switches from the Data Providers page.
        </p>
      ) : snapshot?.status === 'not_configured' ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          Set <code className="text-cyan-200">GEXBOT_API_KEY</code> in the backend environment, then restart the API service.
        </p>
      ) : !tickerData ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          {snapshot?.unsupportedSymbols?.includes(symbol)
            ? `${symbol} is not listed in GEXBot Classic’s supported ticker catalog.`
            : isRefreshing
              ? `Fetching a GEXBot Classic snapshot for ${symbol}…`
              : `No cached GEXBot snapshot is available for ${symbol}. Its data will be fetched when selected.`}
        </p>
      ) : (
        <>
          {tickerData.stale && (
            <p className="rounded-lg border border-amber-900/60 bg-amber-950/20 p-2 text-xs text-amber-200">
              This cached snapshot is stale. Refresh GEX before using it as current context.
            </p>
          )}
          {strategy && (
            <div className={`space-y-2 rounded-lg border p-3 ${
              strategy.status === 'ready'
                ? 'border-cyan-900/70 bg-cyan-950/20'
                : 'border-amber-900/60 bg-amber-950/10'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-mono text-sm font-bold text-slate-100">{strategy.title}</h4>
                <span className="font-mono text-[10px] font-bold uppercase text-cyan-200">{strategy.bias}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-300">{strategy.rationale}</p>
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <p><b className="text-emerald-300">Watch for:</b> <span className="text-slate-300">{strategy.trigger}</span></p>
                <p><b className="text-rose-300">Invalidation:</b> <span className="text-slate-300">{strategy.invalidation}</span></p>
              </div>
              {strategy.candidateStructure && (
                <p className="font-mono text-[10px] text-cyan-200">{strategy.candidateStructure}</p>
              )}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <Horizon label="Full chain · up to 90 DTE" data={tickerData.full} />
            <Horizon label="Latest expiry · 0 DTE" data={tickerData.zero} />
          </div>

          {tickerData.errors?.length > 0 && (
            <p className="text-[10px] text-amber-300">{tickerData.errors.join(' ')}</p>
          )}
        </>
      )}

      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      <p className="text-[10px] leading-relaxed text-slate-500">
        GEX levels are heuristic context, not guaranteed support or resistance. This is not a contract recommendation;
        review live option liquidity, Greeks, and pricing before considering any spread.
      </p>
    </section>
  );
}
