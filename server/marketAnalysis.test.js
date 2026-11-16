import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMarketData,
  calculateIndicators,
  calculateMarketStats,
  evaluateConfirmation
} from './marketAnalysis.js';

const candles = [
  { open: 10, high: 11, low: 9, close: 10, volume: 100 },
  { open: 10, high: 10.5, low: 8, close: 9, volume: 120 },
  { open: 9.5, high: 10.5, low: 8.5, close: 10, volume: 140 },
  { open: 10, high: 11.5, low: 8.6, close: 11.5, volume: 160 }
];

test('calculates indicators on copies of provider candles', () => {
  const result = calculateIndicators(candles);
  assert.equal(result.length, candles.length);
  assert.equal(candles[0].ema5, undefined);
  assert.equal(typeof result[0].ema5, 'number');
  assert.equal(typeof result[3].rsi, 'number');
});

test('computes server-side confirmation scores and recommendation output', () => {
  const analysis = analyzeMarketData(candles, 11.5);
  assert.equal(analysis.evaluation.status, 'CONFIRMED');
  assert.equal(analysis.evaluation.score, 3);
  assert.match(analysis.justification.title, /Bull Put Spread/);
  assert.equal(analysis.candles.length, candles.length);
});

test('does not make a recommendation before enough daily history exists', () => {
  const evaluation = evaluateConfirmation(candles.slice(0, 3));
  assert.equal(evaluation.status, 'LOADING');
  assert.match(analyzeMarketData(candles.slice(0, 3), 10).justification.title, /Waiting/);
});

test('prepares quick-glance stats without presenting placeholder RSI or SMA values', () => {
  const shortHistory = calculateMarketStats(
    { price: 11.5, change: 1.5, percent: 15 },
    calculateIndicators(candles)
  );
  assert.equal(shortHistory.lastClose, 11.5);
  assert.equal(shortHistory.dailyChangePercent, 15);
  assert.equal(shortHistory.rsi14, null);
  assert.equal(shortHistory.sma20, null);

  const longHistory = calculateIndicators(Array.from({ length: 20 }, (_, index) => ({
    open: 100 + index,
    high: 101 + index,
    low: 99 + index,
    close: 100 + index,
    volume: 2000,
    date: `day-${index}`
  })));
  const stats = calculateMarketStats({ price: 119 }, longHistory);
  assert.equal(stats.rsiSignal, 'Overbought');
  assert.equal(stats.closeVsEma5, 'Above');
  assert.equal(stats.sma20, 109.5);
  assert.equal(stats.closeVsSma20, 'Above');
});
