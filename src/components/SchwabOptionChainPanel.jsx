import { useState } from 'react';
import { RefreshCw } from 'lucide-react';

const formatPrice = (value) => Number.isFinite(value) ? `$${value.toFixed(2)}` : '--';
const formatNumber = (value) => Number.isFinite(value) ? value.toLocaleString('en-US') : '--';
const formatPercent = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '--';

export default function SchwabOptionChainPanel({
  symbol,
  snapshot,
  error,
  isLoading,
  onRefresh,
  onOpenProviders
}) {
  const [selectedExpiration, setSelectedExpiration] = useState('');
  const contracts = snapshot?.contracts || [];
  const expirations = [...new Set(contracts.map((contract) => contract.details.expiration_date).filter(Boolean))];
  const activeExpiration = expirations.includes(selectedExpiration)
    ? selectedExpiration
    : expirations[0];
  const visibleContracts = contracts.filter((contract) => contract.details.expiration_date === activeExpiration);

  return (
    <section aria-label="Schwab options chain" className="space-y-3 rounded-xl border border-sky-900/60 bg-slate-950/80 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-sky-300">
            Schwab · live option contracts
          </h3>
          <p className="mt-1 text-[10px] text-slate-500">
            {snapshot?.status === 'ready'
              ? `${snapshot.contractCount} contracts · ${snapshot.updatedAt ? new Date(snapshot.updatedAt).toLocaleString() : 'just fetched'}`
              : 'Actual calls and puts from the connected Schwab options chain'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onRefresh(symbol)}
          disabled={isLoading}
          className="flex items-center gap-1.5 rounded border border-sky-900 px-2.5 py-1.5 font-mono text-[10px] text-sky-200 hover:border-sky-600 disabled:cursor-wait disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`} />
          {isLoading ? 'Loading chain…' : `Refresh ${symbol} chain`}
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      {snapshot?.status !== 'ready' ? (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
          <p className="text-xs text-slate-400">
            {snapshot?.error || (isLoading ? `Loading ${symbol} contracts…` : 'No Schwab chain has been loaded.')}
          </p>
          {snapshot?.status !== 'ready' && (
            <button
              type="button"
              onClick={onOpenProviders}
              className="mt-2 rounded border border-slate-700 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 hover:border-sky-700 hover:text-sky-200"
            >
              Manage Schwab connection
            </button>
          )}
        </div>
      ) : contracts.length === 0 ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          Schwab returned no contracts for {symbol} in the configured DTE window.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
            <label htmlFor="schwab-chain-expiration">Expiration</label>
            <select
              id="schwab-chain-expiration"
              value={activeExpiration}
              onChange={(event) => setSelectedExpiration(event.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-slate-200"
            >
              {expirations.map((expiration) => <option key={expiration} value={expiration}>{expiration}</option>)}
            </select>
            <span>{visibleContracts.length} contracts shown</span>
          </div>
          {snapshot.truncated && (
            <p role="status" className="text-[10px] text-amber-300">
              Showing the first {contracts.length.toLocaleString()} of {snapshot.contractCount.toLocaleString()} returned contracts.
            </p>
          )}
          <div className="max-h-[28rem] overflow-auto rounded-lg border border-slate-800">
            <table className="w-full min-w-[760px] border-collapse text-left text-[10px]">
              <thead className="sticky top-0 bg-slate-900 font-mono uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Strike</th>
                  <th className="px-3 py-2">Bid / ask</th>
                  <th className="px-3 py-2">Volume</th>
                  <th className="px-3 py-2">Open interest</th>
                  <th className="px-3 py-2">Delta</th>
                  <th className="px-3 py-2">IV</th>
                  <th className="px-3 py-2">Contract</th>
                </tr>
              </thead>
              <tbody>
                {visibleContracts.map((contract, index) => (
                  <tr key={`${contract.ticker}-${index}`} className="border-t border-slate-800 text-slate-300">
                    <td className={contract.option_type === 'call' ? 'px-3 py-2 text-emerald-300' : 'px-3 py-2 text-rose-300'}>
                      {contract.option_type?.toUpperCase() || '--'}
                    </td>
                    <td className="px-3 py-2 font-mono">{formatPrice(contract.strike)}</td>
                    <td className="px-3 py-2 font-mono">{formatPrice(contract.last_quote.bid)} / {formatPrice(contract.last_quote.ask)}</td>
                    <td className="px-3 py-2">{formatNumber(contract.day.volume)}</td>
                    <td className="px-3 py-2">{formatNumber(contract.open_interest)}</td>
                    <td className="px-3 py-2">{Number.isFinite(contract.greeks.delta) ? contract.greeks.delta.toFixed(3) : '--'}</td>
                    <td className="px-3 py-2">{formatPercent(contract.implied_volatility)}</td>
                    <td className="max-w-48 truncate px-3 py-2 font-mono text-slate-500" title={contract.ticker}>
                      {contract.ticker || '--'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">
            Prices and Greeks are provider data, not a trade recommendation. Confirm quote freshness and contract liquidity before acting.
          </p>
        </>
      )}
    </section>
  );
}
