export const calculateIndicators = (rawCandles) => {
  if (!rawCandles || rawCandles.length === 0) return [];
  const candles = rawCandles.map((candle) => ({ ...candle }));
  for (let index = 0; index < candles.length; index += 1) {
    if (index >= 19) {
      const slice = candles.slice(index - 19, index + 1);
      candles[index].ma20 = Number((slice.reduce((total, candle) => total + candle.close, 0) / 20).toFixed(2));
    } else {
      candles[index].ma20 = candles[index].close;
    }

    if (index === 0) {
      candles[index].ema5 = candles[index].close;
    } else {
      const smoothing = 2 / 6;
      const previousEma = candles[index - 1].ema5 || candles[index - 1].close;
      candles[index].ema5 = Number((candles[index].close * smoothing + previousEma * (1 - smoothing)).toFixed(2));
    }

    if (index >= 14) {
      let gains = 0;
      let losses = 0;
      for (let candleIndex = index - 13; candleIndex <= index; candleIndex += 1) {
        const difference = candles[candleIndex].close - candles[candleIndex - 1].close;
        if (difference >= 0) gains += difference;
        else losses -= difference;
      }
      const relativeStrength = (gains / 14) / ((losses / 14) || 0.001);
      candles[index].rsi = Number((100 - (100 / (1 + relativeStrength))).toFixed(1));
    } else {
      candles[index].rsi = 50;
    }
  }
  return candles;
};

export const evaluateConfirmation = (data) => {
  if (!data || data.length < 4) {
    return { status: 'LOADING', score: 0, criteria: [] };
  }

  const day3 = data[data.length - 1];
  const day2 = data[data.length - 2];
  const day1 = data[data.length - 3];
  const day0 = data[data.length - 4];

  const body1 = Math.abs(day1.close - day1.open);
  const lowerWick1 = Math.min(day1.open, day1.close) - day1.low;
  const isCapitulationWick = lowerWick1 > (body1 * 1.1) || day1.low < day0.low;

  const criteria = [
    { id: 1, name: 'Day 1: Capitulation Wick', passed: isCapitulationWick || day1.rsi < 42, detail: `Wick: $${lowerWick1.toFixed(2)} | RSI: ${day1.rsi}` },
    { id: 2, name: 'Day 2: Higher Low & Close', passed: day2.low > day1.low && day2.close > day1.close, detail: `Low $${day2.low} vs $${day1.low}` },
    { id: 3, name: 'Day 3: Reclaim 5-EMA', passed: day3.close >= day3.ema5 && day3.low >= day2.low, detail: `Close $${day3.close} vs EMA $${day3.ema5}` }
  ];

  const score = criteria.filter((criterion) => criterion.passed).length;
  const status = score === 3 ? 'CONFIRMED' : score >= 1 ? 'FORMING' : 'DANGER';
  return { status, score, criteria, latest: day3 };
};

export const getStrategyJustification = (evaluation, currentPrice) => {
  const { status, score, latest } = evaluation;

  if (status === 'LOADING') {
    return {
      title: 'Waiting for reliable market data',
      bias: 'No signal yet',
      summary: 'The strategy needs at least four daily candles to evaluate its confirmation rules.',
      justification: 'A recommendation will appear after the backend has enough valid daily price history.',
      action: 'Wait for market data before considering a strategy.'
    };
  }

  if (status === 'CONFIRMED') {
    return {
      title: "Poor Man's Covered Call (PMCC) or Bull Put Spread",
      bias: 'Bullish Reversal',
      summary: '3/3 Confirmation rules passed. Price reclaimed the 5-EMA shelf.',
      justification: `Price ($${currentPrice.toFixed(2)}) is trading above the 5-EMA ($${latest?.ema5}). Capitulation wick defended key low. Ideal for buying deep ITM LEAPS (Delta 0.80) and selling 14-DTE OTM calls.`,
      action: 'Execute 1/3 position now. Add second 1/3 on candle follow-through.'
    };
  }

  if (status === 'FORMING') {
    return {
      title: 'Wait / Bull Put Credit Spread (Defined Floor)',
      bias: 'Mild Bullish / Base Forming',
      summary: `${score}/3 Confirmation rules passed. Base structure is forming.`,
      justification: `Stock defended recent lows but has not cleanly held the 5-EMA ($${latest?.ema5}). Selling put spreads under support allows room for consolidation. Avoid naked calls.`,
      action: 'Wait for 5-EMA reclamation or sell high OTM put spread below support.'
    };
  }

  return {
    title: 'STAND STILL — Capital Preservation',
    bias: 'Bearish / Danger',
    summary: 'Downtrend active or 0/3 rules passed.',
    justification: `Price is below moving averages with high downside momentum (RSI ${latest?.rsi || '--'}). Buying upside calls here is pure FOMO with low probability.`,
    action: 'Keep 100% in cash. Wait for Day 1 capitulation wick.'
  };
};

export const analyzeMarketData = (candles, price) => {
  const indicators = calculateIndicators(candles);
  const evaluation = evaluateConfirmation(indicators);
  const latestPrice = price || indicators.at(-1)?.close || 0;
  return {
    candles: indicators,
    evaluation,
    justification: getStrategyJustification(evaluation, latestPrice)
  };
};

export const calculateMarketStats = (quote, candles) => {
  const history = candles || [];
  const latestCandle = history.at(-1);
  const previousCandle = history.at(-2);
  const currentPrice = quote?.price ?? latestCandle?.close ?? 0;
  const dayHigh = quote?.high ?? latestCandle?.high ?? currentPrice;
  const dayLow = quote?.low ?? latestCandle?.low ?? currentPrice;
  const low52w = history.length > 0 ? Math.min(...history.map((candle) => candle.low)) : dayLow;
  const high52w = history.length > 0 ? Math.max(...history.map((candle) => candle.high)) : dayHigh;
  const rawVolume = latestCandle?.volume > 1000
    ? latestCandle.volume
    : previousCandle?.volume ?? latestCandle?.volume ?? quote?.volume ?? 0;
  const rsi14 = history.length >= 15 ? latestCandle.rsi : null;
  const ema5 = latestCandle?.ema5 ?? null;
  const sma20 = history.length >= 20 ? latestCandle.ma20 : null;

  return {
    currentPrice,
    lastClose: latestCandle?.close ?? null,
    lastCloseDate: latestCandle?.date ?? null,
    dailyChange: quote?.change ?? null,
    dailyChangePercent: quote?.percent ?? null,
    rsi14,
    rsiSignal: rsi14 === null ? null : rsi14 < 30 ? 'Oversold' : rsi14 > 70 ? 'Overbought' : 'Neutral',
    ema5,
    closeVsEma5: latestCandle && ema5 !== null ? (latestCandle.close >= ema5 ? 'Above' : 'Below') : null,
    sma20,
    closeVsSma20: latestCandle && sma20 !== null ? (latestCandle.close >= sma20 ? 'Above' : 'Below') : null,
    dayHigh,
    dayLow,
    rawVolume,
    low52w,
    high52w,
    dayPct: dayHigh > dayLow
      ? Math.min(100, Math.max(0, ((currentPrice - dayLow) / (dayHigh - dayLow)) * 100))
      : 50,
    yearPct: high52w > low52w
      ? Math.min(100, Math.max(0, ((currentPrice - low52w) / (high52w - low52w)) * 100))
      : 50
  };
};
