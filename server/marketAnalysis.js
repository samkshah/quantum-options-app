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
      candles[index].rsi = null;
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
  const wickRatio = body1 > 0 ? lowerWick1 / body1 : lowerWick1 > 0 ? Infinity : 0;
  const wickTrigger = lowerWick1 > (body1 * 1.1);
  const priorLowBreak = day1.low < day0.low;
  const rsiTrigger = Number.isFinite(day1.rsi) && day1.rsi < 42;
  const day1Triggers = [
    wickTrigger && 'Lower wick >1.1× body',
    priorLowBreak && 'Break below prior low',
    rsiTrigger && 'RSI below 42'
  ].filter(Boolean);
  const day1Passed = day1Triggers.length > 0;
  const day1Index = data.length - 3;
  const volumeBaseline = data.slice(Math.max(0, day1Index - 20), day1Index)
    .map((candle) => candle.volume)
    .filter((volume) => Number.isFinite(volume) && volume > 0);
  const averageVolume = volumeBaseline.length > 0
    ? volumeBaseline.reduce((total, volume) => total + volume, 0) / volumeBaseline.length
    : null;
  const volumeContext = averageVolume && Number.isFinite(day1.volume)
    ? `Volume ${day1.volume.toLocaleString('en-US')} vs ${volumeBaseline.length}-session avg ${Math.round(averageVolume).toLocaleString('en-US')} (${(day1.volume / averageVolume).toFixed(2)}×; context only)`
    : 'Volume comparison unavailable';
  const priorLowText = priorLowBreak
    ? `undercut prior low by $${(day0.low - day1.low).toFixed(2)}`
    : day1.low === day0.low
      ? 'matched prior low'
      : `held $${(day1.low - day0.low).toFixed(2)} above prior low`;
  const rsiText = Number.isFinite(day1.rsi) ? day1.rsi.toFixed(1) : 'unavailable for this D1 candle';

  const day2LowChange = day2.low - day1.low;
  const day2CloseChange = day2.close - day1.close;
  const day2HigherLow = day2LowChange > 0;
  const day2HigherClose = day2CloseChange > 0;
  const day2Passed = day2HigherLow && day2HigherClose;
  const day3EmaChange = day3.close - day3.ema5;
  const day3LowChange = day3.low - day2.low;
  const day3ReclaimedEma = day3EmaChange >= 0;
  const day3HeldDay2Low = day3LowChange >= 0;
  const day3Passed = day3ReclaimedEma && day3HeldDay2Low;

  const criteria = [
    {
      id: 1,
      name: 'Day 1: Capitulation / Exhaustion Evidence',
      passed: day1Passed,
      rule: 'Passes on a lower wick >1.1× candle body, a break below the prior low, or RSI <42. Relative volume is context only.',
      matchedConditions: day1Triggers,
      detail: `Lower wick $${lowerWick1.toFixed(2)} / body $${body1.toFixed(2)} (${Number.isFinite(wickRatio) ? `${wickRatio.toFixed(2)}×` : '∞'}) · ${priorLowText} · RSI ${rsiText} · ${volumeContext}`,
      interpretation: day1Passed
        ? `D1 exhaustion proxy triggered by ${day1Triggers.join(', ')}.`
        : 'D1 did not meet any exhaustion-proxy trigger.'
    },
    {
      id: 2,
      name: 'Day 2: Higher Low & Close',
      passed: day2Passed,
      rule: 'Both the low and close must be strictly higher than Day 1.',
      detail: `Low $${day2.low.toFixed(2)} vs D1 $${day1.low.toFixed(2)} (${day2LowChange >= 0 ? '+' : '−'}$${Math.abs(day2LowChange).toFixed(2)}) · Close $${day2.close.toFixed(2)} vs D1 $${day1.close.toFixed(2)} (${day2CloseChange >= 0 ? '+' : '−'}$${Math.abs(day2CloseChange).toFixed(2)})`,
      interpretation: day2Passed
        ? 'D2 confirmed both a higher low and a higher close.'
        : `D2 ${day2HigherLow ? 'made' : 'failed to make'} a higher low and ${day2HigherClose ? 'closed above' : 'did not close above'} D1.`
    },
    {
      id: 3,
      name: 'Day 3: Reclaim 5-EMA & Hold Floor',
      passed: day3Passed,
      rule: 'The close must be at/above the 5-EMA and the low must hold at/above the Day 2 low.',
      detail: `Close $${day3.close.toFixed(2)} vs 5-EMA $${day3.ema5.toFixed(2)} (${day3EmaChange >= 0 ? '+' : '−'}$${Math.abs(day3EmaChange).toFixed(2)}) · Low $${day3.low.toFixed(2)} vs D2 $${day2.low.toFixed(2)} (${day3LowChange >= 0 ? '+' : '−'}$${Math.abs(day3LowChange).toFixed(2)})`,
      interpretation: day3Passed
        ? 'D3 reclaimed the 5-EMA and held the Day 2 low.'
        : `D3 ${day3ReclaimedEma ? 'closed at/above' : 'closed below'} the 5-EMA and ${day3HeldDay2Low ? 'held' : 'broke'} the Day 2 low.`
    }
  ];

  const score = criteria.filter((criterion) => criterion.passed).length;
  const status = score === 3 ? 'CONFIRMED' : score >= 1 ? 'FORMING' : 'DANGER';
  const overall = score === 3
    ? 'Reversal pattern confirmed (3/3).'
    : score > 0
      ? `Reversal is forming, not confirmed (${score}/3).`
      : 'No reversal confirmation yet (0/3).';
  const narrative = `${overall} ${criteria.map((criterion) => criterion.interpretation).join(' ')}`;
  return { status, score, criteria, latest: day3, narrative };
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
      justification: `Price ($${currentPrice.toFixed(2)}) is trading above the 5-EMA ($${latest?.ema5}). Day 1 met the exhaustion proxy, Day 2 formed a higher low and close, and Day 3 reclaimed the 5-EMA while holding the Day 2 low. Day 1 volume is shown as context, not used as a pass/fail rule.`,
      action: 'Execute 1/3 position now. Add second 1/3 on candle follow-through.'
    };
  }

  if (status === 'FORMING') {
    return {
      title: 'Wait — Reversal Setup Still Forming',
      bias: 'Partial Reversal Confirmation',
      summary: `${score}/3 confirmation checks passed. The sequence is not confirmed.`,
      justification: evaluation.narrative,
      action: 'Wait for the remaining D1–D3 condition before treating this as a confirmed reversal.'
    };
  }

  return {
    title: 'STAND STILL — Capital Preservation',
    bias: 'Bearish / Danger',
    summary: 'No reversal checks passed; the setup is unconfirmed.',
    justification: evaluation.narrative,
    action: 'Wait for D1 exhaustion evidence, then require D2 and D3 confirmation before treating this as a reversal.'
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
