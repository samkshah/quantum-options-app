const DAY_MS = 24 * 60 * 60 * 1000;

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

const getDte = (expirationDate, now) => {
  if (typeof expirationDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expirationDate)) return null;
  const expiration = Date.parse(`${expirationDate}T00:00:00Z`);
  const today = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(expiration) || !Number.isFinite(today)) return null;
  return Math.round((expiration - today) / DAY_MS);
};

const median = (values) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export const screenOptionContracts = (contracts, thresholds, now = Date.now()) => {
  const inRange = contracts.filter((contract) => {
    const dte = getDte(contract.details?.expiration_date, now);
    return dte !== null && dte >= thresholds.minDte && dte <= thresholds.maxDte;
  });
  const evaluable = inRange.filter((contract) => {
    const quote = contract.last_quote;
    return isFiniteNumber(contract.day?.volume)
      && isFiniteNumber(contract.open_interest)
      && isFiniteNumber(contract.greeks?.delta)
      && isFiniteNumber(quote?.bid)
      && isFiniteNumber(quote?.ask)
      && quote.bid >= 0
      && quote.ask >= quote.bid
      && quote.ask + quote.bid > 0;
  });

  if (inRange.length > 0 && evaluable.length === 0) {
    return {
      status: 'unavailable',
      passingContracts: 0,
      evaluatedContracts: 0,
      ivContext: null,
      reason: 'Option quotes, volume, open interest, or delta are missing from the provider response.'
    };
  }

  const passing = evaluable.filter((contract) => {
    const quote = contract.last_quote;
    const midpoint = (quote.bid + quote.ask) / 2;
    const spreadPercent = ((quote.ask - quote.bid) / midpoint) * 100;
    const absDelta = Math.abs(contract.greeks.delta);
    return contract.day.volume >= thresholds.minOptionVolume
      && contract.open_interest >= thresholds.minOpenInterest
      && spreadPercent <= thresholds.maxSpreadPercent
      && absDelta >= thresholds.minAbsDelta
      && absDelta <= thresholds.maxAbsDelta;
  });
  const impliedVolatilities = passing
    .map((contract) => contract.implied_volatility)
    .filter((iv) => isFiniteNumber(iv) && iv >= 0);

  return {
    status: passing.length > 0 ? 'pass' : 'fail',
    passingContracts: passing.length,
    evaluatedContracts: evaluable.length,
    ivContext: impliedVolatilities.length > 0 ? {
      median: median(impliedVolatilities),
      low: Math.min(...impliedVolatilities),
      high: Math.max(...impliedVolatilities),
      sampleSize: impliedVolatilities.length
    } : null,
    reason: passing.length > 0 ? null : 'No contract met all configured liquidity thresholds.'
  };
};
