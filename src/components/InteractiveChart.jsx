import { useState, useMemo } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';

export default function InteractiveChart({ data, evaluation, symbol }) {
  const [timeline, setTimeline] = useState('1M');
  const [hoveredIndex, setHoveredIndex] = useState(null);

  const filteredData = useMemo(() => {
    if (!data || data.length === 0) return [];
    const limitMap = { '10D': 10, '1M': 30, '3M': 60, '6M': 120 };
    const count = limitMap[timeline] || 30;
    return data.slice(-count);
  }, [data, timeline]);

  // Identify the array indexes for Day 1, Day 2, and Day 3 within filteredData
  const reversalIndexes = useMemo(() => {
    if (!data || data.length < 4 || filteredData.length === 0) return {};
    const totalLen = data.length;
    const filteredLen = filteredData.length;

    const d1Global = totalLen - 3;
    const d2Global = totalLen - 2;
    const d3Global = totalLen - 1;

    const offset = totalLen - filteredLen;

    return {
      d1: d1Global - offset >= 0 ? d1Global - offset : null,
      d2: d2Global - offset >= 0 ? d2Global - offset : null,
      d3: d3Global - offset >= 0 ? d3Global - offset : null,
    };
  }, [data, filteredData]);
  const isWaiting = evaluation?.status === 'LOADING';

  if (!filteredData || filteredData.length === 0) {
    return (
      <div className="w-full h-72 bg-slate-950 rounded-lg flex items-center justify-center border border-slate-800 text-slate-400 font-mono text-xs">
        Daily market history for {symbol} is not available yet.
      </div>
    );
  }

  const minPrice = Math.min(...filteredData.map(c => c.low)) * 0.98;
  const maxPrice = Math.max(...filteredData.map(c => c.high)) * 1.02;
  const getY = (val) => 220 - ((val - minPrice) / Math.max(maxPrice - minPrice, 1)) * 190;
  const getX = (idx) => (idx / Math.max(filteredData.length - 1, 1)) * 740 + 40;

  const activeCandle = hoveredIndex !== null ? filteredData[hoveredIndex] : filteredData[filteredData.length - 1];

  return (
    <div className="space-y-4">
      {/* 3-OF-3 REVERSAL VERIFICATION OVERLAY BAR */}
      <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
          <span className="text-xs font-mono font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
            3-Day Reversal Check & Story
          </span>
          <span className={`text-xs font-mono font-bold px-2 py-0.5 rounded border ${
            evaluation?.status === 'CONFIRMED' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' :
            evaluation?.status === 'FORMING' ? 'bg-amber-500/10 text-amber-400 border-amber-500/30' :
            evaluation?.status === 'DANGER' ? 'bg-rose-500/10 text-rose-400 border-rose-500/30' :
            'bg-slate-800/60 text-slate-400 border-slate-700'
          }`}>
            {isWaiting ? 'Awaiting data' : `${evaluation?.score ?? 0} / 3 PASSED (${evaluation?.status})`}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5">
          <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Overall story
          </span>
          <p role="status" className="mt-1 text-xs leading-relaxed text-slate-200">
            {evaluation?.narrative || 'At least four daily candles are needed to explain the D1, D2, and D3 checks.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {evaluation?.criteria?.map((item) => {
            const isHoveredDay = 
              (item.id === 1 && hoveredIndex === reversalIndexes.d1) ||
              (item.id === 2 && hoveredIndex === reversalIndexes.d2) ||
              (item.id === 3 && hoveredIndex === reversalIndexes.d3);

            return (
              <div
                key={item.id}
                className={`space-y-2 p-3 rounded-lg border font-mono text-xs transition-all ${
                  isHoveredDay
                    ? 'bg-emerald-950/60 border-emerald-400 text-slate-100 ring-1 ring-emerald-400 shadow-md shadow-emerald-950'
                    : item.passed
                    ? 'bg-emerald-950/20 border-emerald-500/40 text-slate-200'
                    : 'bg-rose-950/20 border-rose-500/30 text-slate-400'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold flex items-center gap-1.5">
                    <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] text-emerald-400 border border-slate-700">D{item.id}</span>
                    {item.name}
                  </span>
                  {item.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                </div>
                {item.id === 1 ? (
                  <p className={`rounded border px-2 py-1.5 text-[11px] leading-relaxed ${
                    item.passed
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  }`}>
                    <span className="font-bold">{item.passed ? 'Matched trigger: ' : 'No matching trigger: '}</span>
                    {item.matchedConditions?.length ? item.matchedConditions.join(' · ') : 'None'}
                  </p>
                ) : (
                  <p className="text-[11px] leading-relaxed text-slate-200">{item.interpretation}</p>
                )}
                <p className="break-words text-[10px] leading-relaxed text-slate-400">{item.detail}</p>
                <p className="border-t border-slate-700/70 pt-2 text-[10px] leading-relaxed text-slate-500">
                  Rule: {item.rule}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* CHART HEADER CONTROLS */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4 text-xs font-mono">
          <span className="text-slate-400">Date: <b className="text-slate-100">{activeCandle?.date}</b></span>
          <span className="text-slate-400">O: <b className="text-slate-200">${activeCandle?.open}</b></span>
          <span className="text-slate-400">H: <b className="text-emerald-400">${activeCandle?.high}</b></span>
          <span className="text-slate-400">L: <b className="text-rose-400">${activeCandle?.low}</b></span>
          <span className="text-slate-400">C: <b className="text-slate-100">${activeCandle?.close}</b></span>
          <span className="text-slate-400">5-EMA: <b className="text-cyan-400">${activeCandle?.ema5}</b></span>
        </div>

        <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs font-mono">
          {['10D', '1M', '3M', '6M'].map(t => (
            <button
              key={t}
              onClick={() => setTimeline(t)}
              className={`px-2 py-0.5 rounded ${timeline === t ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-400'}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* CHART SVG WITH VISUAL WICK ANNOTATIONS & REVERSAL BADGES */}
      <div className="w-full h-72 relative bg-slate-950/80 rounded-lg p-2 border border-slate-800 overflow-hidden">
        <svg className="w-full h-full" viewBox="0 0 800 240">
          {/* Price Axes Lines */}
          {[0.25, 0.5, 0.75].map((ratio, i) => {
            const p = maxPrice - (maxPrice - minPrice) * ratio;
            const y = getY(p);
            return (
              <g key={i}>
                <line x1="40" y1={y} x2="780" y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                <text x="35" y={y + 3} fill="#64748b" fontSize="9" fontFamily="monospace" textAnchor="end">${p.toFixed(1)}</text>
              </g>
            );
          })}

          {/* Moving Average Polylines */}
          <polyline fill="none" stroke="#fbbf24" strokeWidth="1.5" points={filteredData.map((d, i) => `${getX(i)},${getY(d.ma20)}`).join(' ')} />
          <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points={filteredData.map((d, i) => `${getX(i)},${getY(d.ema5)}`).join(' ')} />

          {/* Highlight Day 1 Lower Capitulation Wick */}
          {reversalIndexes.d1 !== null && (() => {
            const idx = reversalIndexes.d1;
            const d1Candle = filteredData[idx];
            if (!d1Candle) return null;
            const x = getX(idx);
            const lowerBody = Math.min(d1Candle.open, d1Candle.close);
            const bodyY = getY(lowerBody);
            const lowY = getY(d1Candle.low);
            const wickHeight = Math.abs(lowY - bodyY);

            return (
              <g key="capitulation-wick-highlight">
                {/* Glowing Dashed Box around Day 1 Lower Wick */}
                <rect 
                  x={x - 7} 
                  y={bodyY} 
                  width={14} 
                  height={Math.max(wickHeight, 6)} 
                  fill="rgba(34, 211, 238, 0.15)" 
                  stroke="#22d3ee" 
                  strokeDasharray="2 2" 
                  strokeWidth="1.2" 
                  rx="3" 
                />
                {/* Pointer Line & Label */}
                <line x1={x + 8} y1={lowY} x2={x + 22} y2={lowY} stroke="#22d3ee" strokeWidth="1" />
                <text x={x + 25} y={lowY + 3} fill="#22d3ee" fontSize="8" fontFamily="monospace" fontWeight="bold">
                  Day 1 Low: ${d1Candle.low.toFixed(2)} (Wick: ${(lowerBody - d1Candle.low).toFixed(2)})
                </text>
              </g>
            );
          })()}

          {/* Render Candlesticks */}
          {filteredData.map((d, i) => {
            const x = getX(i);
            const openY = getY(d.open);
            const closeY = getY(d.close);
            const color = d.isGreen ? '#22c55e' : '#ef4444';
            const isHovered = hoveredIndex === i;

            return (
              <g key={i} onMouseEnter={() => setHoveredIndex(i)} onMouseLeave={() => setHoveredIndex(null)} className="cursor-pointer">
                <line x1={x} y1={getY(d.high)} x2={x} y2={getY(d.low)} stroke={isHovered ? '#67e8f9' : color} strokeWidth={isHovered ? "2" : "1.2"} />
                <rect x={x - 4} y={Math.min(openY, closeY)} width={8} height={Math.max(Math.abs(closeY - openY), 2)} fill={color} rx="1" stroke={isHovered ? '#ffffff' : 'none'} strokeWidth="1" />
              </g>
            );
          })}

          {/* On-Chart Signal Badges (D1, D2, D3) above Reversal Candles */}
          {[
            { key: 'd1', label: 'D1', color: '#22d3ee', idx: reversalIndexes.d1 },
            { key: 'd2', label: 'D2', color: '#f59e0b', idx: reversalIndexes.d2 },
            { key: 'd3', label: 'D3', color: '#10b981', idx: reversalIndexes.d3 }
          ].map((b) => {
            if (b.idx === null || !filteredData[b.idx]) return null;
            const candle = filteredData[b.idx];
            const x = getX(b.idx);
            const highY = getY(candle.high) - 14;

            return (
              <g key={b.key}>
                <line x1={x} y1={getY(candle.high)} x2={x} y2={highY + 6} stroke={b.color} strokeWidth="1" strokeDasharray="1 1" />
                <rect x={x - 10} y={highY - 10} width={20} height={14} fill="#020617" stroke={b.color} strokeWidth="1.2" rx="3" />
                <text x={x} y={highY} fill={b.color} fontSize="9" fontFamily="monospace" fontWeight="bold" textAnchor="middle">
                  {b.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-col gap-2 px-1 text-[11px] font-mono text-slate-400 sm:flex-row sm:items-center sm:justify-between">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded bg-cyan-400 inline-block"></span> D1: Exhaustion proxy</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded bg-amber-400 inline-block"></span> D2: Higher Low</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded bg-emerald-400 inline-block"></span> D3: Reclaim 5-EMA</span>
        </span>
        <span>Volume is context only; hover chart candles or badges for values.</span>
      </div>
    </div>
  );
}