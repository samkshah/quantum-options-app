const formatMarketCap = (value) => {
  if (!Number.isFinite(value)) return 'Unavailable';
  const units = [
    { divisor: 1e12, suffix: 'T' },
    { divisor: 1e9, suffix: 'B' },
    { divisor: 1e6, suffix: 'M' }
  ];
  const unit = units.find(({ divisor }) => Math.abs(value) >= divisor);
  return unit ? `$${(value / unit.divisor).toFixed(2)}${unit.suffix}` : `$${value.toLocaleString()}`;
};

const formatIv = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '--';

const screenStyles = {
  pass: 'border-emerald-800 bg-emerald-950/40 text-emerald-300',
  fail: 'border-rose-900 bg-rose-950/30 text-rose-300',
  unavailable: 'border-slate-700 bg-slate-900 text-slate-400'
};

const statusLabel = (candidate) => {
  if (candidate.optionsStatus === 'pass') return `Pass · ${candidate.passingContracts} contracts`;
  if (candidate.optionsStatus === 'fail') return 'Fail · no contracts met';
  return 'Unavailable';
};

export default function SectorDiscoveryView({
  snapshot,
  error,
  savedSymbols,
  isSaving,
  onToggleSaved,
  onSelectTicker,
  formatTimestamp
}) {
  if (error) {
    return (
      <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
        Sector discovery unavailable: {error}
      </p>
    );
  }

  if (snapshot?.status === 'not_configured') {
    return (
      <p role="status" className="rounded border border-amber-900 bg-amber-950/30 px-3 py-3 text-xs text-amber-200">
        {snapshot.error} Massive/Polygon options screening requires an options entitlement that includes bid/ask quotes.
        Schwab chain access requires an approved API app and an authorized account.
      </p>
    );
  }

  if (snapshot?.status === 'disabled') {
    return (
      <p role="status" className="rounded border border-slate-800 bg-slate-950/60 px-3 py-3 text-xs text-slate-400">
        Options discovery is disabled. Manage its switch on the Data Providers page. This does not disable GEXBot or stock analysis.
      </p>
    );
  }

  if (!snapshot || snapshot.status === 'pending') {
    return (
      <p role="status" className="rounded border border-slate-800 bg-slate-950/60 px-3 py-3 text-xs text-slate-400">
        Sector discovery is waiting for its first scheduled backend scan.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[10px] text-slate-400">
        <span>
          {snapshot.provider} · {snapshot.quoteRecency || 'Options quote recency is plan-dependent'} ·
          Last scan {snapshot.updatedAt ? formatTimestamp(snapshot.updatedAt) : 'not available'}
        </span>
        <span>
          Volume ≥ {snapshot.thresholds.minOptionVolume} · OI ≥ {snapshot.thresholds.minOpenInterest} ·
          Spread ≤ {snapshot.thresholds.maxSpreadPercent}% · DTE {snapshot.thresholds.minDte}–{snapshot.thresholds.maxDte} ·
          |Delta| {snapshot.thresholds.minAbsDelta.toFixed(2)}–{snapshot.thresholds.maxAbsDelta.toFixed(2)}
        </span>
      </div>

      {snapshot.status === 'partial' && (
        <div role="status" className="rounded border border-amber-900 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          <p>
            Some market-cap or options data was unavailable ({snapshot.unavailableCount} options screens and
            {' '}{snapshot.missingMarketCapCount} market caps). Unavailable contracts are not treated as passing.
          </p>
          {snapshot.issues?.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-amber-100/80">
              {snapshot.issues.map((issue) => (
                <li key={`${issue.symbol}-${issue.message}`}>{issue.symbol}: {issue.message}</li>
              ))}
              {snapshot.additionalIssueCount > 0 && <li>{snapshot.additionalIssueCount} more provider issues</li>}
            </ul>
          )}
        </div>
      )}

      <p className="text-[10px] text-slate-500">
        Market-cap rank is within each curated app group, not a complete U.S. sector ranking. IV shows the current median
        and range among contracts that pass; it is not historical IV rank.
      </p>

      {snapshot.groups.map((group) => (
        <section key={group.id} aria-label={`${group.label} discovery`} className="space-y-2">
          <h3 className="font-mono text-xs font-bold text-slate-300">{group.label}</h3>
          <div className="space-y-2">
            {group.candidates.map((candidate) => {
              const isSaved = savedSymbols.includes(candidate.symbol);
              const iv = candidate.ivContext;
              return (
                <article
                  key={candidate.symbol}
                  className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-[minmax(130px,1.3fr)_minmax(90px,0.7fr)_minmax(150px,1fr)_minmax(160px,1.2fr)_auto] sm:items-center"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-8 shrink-0 font-mono text-[10px] text-slate-500">
                      {candidate.marketCapRank ? `#${candidate.marketCapRank}` : '--'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectTicker(candidate.symbol)}
                      className="min-w-0 text-left"
                    >
                      <span className="block font-mono text-xs font-bold text-emerald-300">${candidate.symbol}</span>
                      <span className="block truncate text-[10px] text-slate-500">{candidate.name}</span>
                    </button>
                  </div>
                  <div>
                    <span className="block font-mono text-[9px] uppercase tracking-wider text-slate-500">Market cap</span>
                    <span className="text-xs text-slate-200">{formatMarketCap(candidate.marketCap)}</span>
                  </div>
                  <div>
                    <span className="block font-mono text-[9px] uppercase tracking-wider text-slate-500">Options screen</span>
                    <span
                      title={candidate.screenReason || candidate.errors?.join('; ') || undefined}
                      className={`inline-block rounded border px-2 py-1 text-[10px] ${screenStyles[candidate.optionsStatus] || screenStyles.unavailable}`}
                    >
                      {statusLabel(candidate)}
                    </span>
                    {candidate.optionsProvider && (
                      <span className="ml-1 text-[9px] text-slate-500">Source: {candidate.optionsProvider}</span>
                    )}
                  </div>
                  <div>
                    <span className="block font-mono text-[9px] uppercase tracking-wider text-slate-500">IV · qualifying contracts</span>
                    <span className="text-xs text-slate-200">
                      {iv ? `${formatIv(iv.median)} median · ${formatIv(iv.low)}–${formatIv(iv.high)} range` : 'No IV sample'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleSaved(candidate.symbol, isSaved)}
                    disabled={isSaving}
                    className={`rounded border px-2.5 py-2 text-[10px] font-mono disabled:cursor-wait disabled:opacity-50 ${
                      isSaved
                        ? 'border-slate-700 text-slate-300 hover:border-rose-800 hover:text-rose-300'
                        : 'border-emerald-700 text-emerald-300 hover:bg-emerald-950/40'
                    }`}
                  >
                    {isSaved ? 'Remove from Core' : 'Add to Core'}
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
