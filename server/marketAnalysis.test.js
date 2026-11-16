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
  assert.equal(result[3].rsi, null);
});

test('computes server-side confirmation scores and recommendation output', () => {
  const analysis = analyzeMarketData(candles, 11.5);
  assert.equal(analysis.evaluation.status, 'CONFIRMED');
  assert.equal(analysis.evaluation.score, 3);
  assert.match(analysis.justification.title, /Bull Put Spread/);
  assert.equal(analysis.candles.length, candles.length);
  assert.match(analysis.evaluation.narrative, /D1.*D2.*D3/);
  assert.match(analysis.evaluation.criteria[0].detail, /undercut prior low by \$1\.00/);
  assert.deepEqual(analysis.evaluation.criteria[0].matchedConditions, ['Break below prior low']);
  assert.match(analysis.evaluation.criteria[0].detail, /1\.20×; context only/);
  assert.match(analysis.evaluation.criteria[1].detail, /Close \$10\.00 vs D1 \$9\.00/);
  assert.match(analysis.evaluation.criteria[2].detail, /5-EMA/);
});

test('explains which D1, D2, and D3 conditions are still missing', () => {
  const candlesWithFailedReversal = [
    ...Array.from({ length: 14 }, (_, index) => ({
      open: 99.5 + index,
      high: 100.5 + index,
      low: 99 + index,
      close: 100 + index,
      volume: 1000
    })),
    { open: 113.5, high: 114.5, low: 113, close: 114, volume: 1200 },
    { open: 113.5, high: 114, low: 112, close: 113, volume: 1300 },
    { open: 110.5, high: 111, low: 109.5, close: 110, volume: 1500 }
  ];
  const evaluation = evaluateConfirmation(calculateIndicators(candlesWithFailedReversal));

  assert.equal(evaluation.score, 0);
  assert.match(evaluation.narrative, /No reversal confirmation yet/);
  assert.match(evaluation.criteria[0].interpretation, /D1 did not meet/);
  assert.match(evaluation.criteria[1].interpretation, /failed to make a higher low and did not close above D1/);
  assert.match(evaluation.criteria[2].interpretation, /closed below the 5-EMA and broke the Day 2 low/);
});

test('identifies the D1 trigger that caused a pass', () => {
  const candlesWithRsiOnlyTrigger = [
    { open: 169, high: 171, low: 163.4, close: 170, volume: 14226855, rsi: 50 },
    { open: 170, high: 171, low: 167.75, close: 168.43, volume: 13376700, rsi: 37 },
    { open: 169, high: 172, low: 167.9, close: 171, volume: 14000000, rsi: 45 },
    { open: 171, high: 173, low: 168, close: 172, ema5: 171.5, volume: 15000000, rsi: 48 }
  ];
  const evaluation = evaluateConfirmation(candlesWithRsiOnlyTrigger);

  assert.equal(evaluation.criteria[0].passed, true);
  assert.deepEqual(evaluation.criteria[0].matchedConditions, ['RSI below 42']);
  assert.match(evaluation.criteria[0].detail, /Lower wick \$0\.68 \/ body \$1\.57 \(0\.43×\)/);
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
