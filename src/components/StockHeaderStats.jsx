export default function StockHeaderStats({ quote, stats }) {
  if (!stats || (!quote && stats.currentPrice === 0)) return null;
  const formatVol = (v) => {
    if (!v || v === 0) return '--';
    if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return v.toLocaleString();
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-950/80 p-3 rounded-xl border border-slate-800/80 font-mono text-xs my-3">
      {/* Daily Volume */}
      <div className="flex flex-col justify-center border-b sm:border-b-0 sm:border-r border-slate-800/80 pb-2 sm:pb-0 pr-0 sm:pr-4">
        <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider">DAILY VOLUME</span>
        <div className="flex items-baseline justify-between mt-1">
          <span className="text-base font-extrabold text-slate-100">{formatVol(stats.rawVolume)}</span>
          <span className="text-[10px] text-slate-400">Shares Traded</span>
        </div>
      </div>

      {/* Day Range Bar */}
      <div className="flex flex-col justify-center border-b sm:border-b-0 sm:border-r border-slate-800/80 pb-2 sm:pb-0 pr-0 sm:pr-4">
        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
          <span>DAY LOW: <b className="text-rose-400">${stats.dayLow.toFixed(2)}</b></span>
          <span className="font-bold text-slate-200">DAY RANGE</span>
          <span>DAY HIGH: <b className="text-emerald-400">${stats.dayHigh.toFixed(2)}</b></span>
        </div>
        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden relative">
          <div 
            className="bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-400 h-full rounded-full transition-all duration-300"
            style={{ width: `${stats.dayPct}%` }}
          />
        </div>
      </div>

      {/* 52-Week Range Bar */}
      <div className="flex flex-col justify-center">
        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
          <span>52W L: <b className="text-slate-300">${stats.low52w.toFixed(2)}</b></span>
          <span className="font-bold text-slate-200">52W RANGE</span>
          <span>52W H: <b className="text-slate-300">${stats.high52w.toFixed(2)}</b></span>
        </div>
        <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden relative">
          <div 
            className="bg-cyan-500 h-full rounded-full transition-all duration-300"
            style={{ width: `${stats.yearPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}