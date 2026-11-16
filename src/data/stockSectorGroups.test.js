import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MARKET_SYMBOLS, MAX_MARKET_SYMBOLS } from '../../server/defaultMarketSymbols.js';
import { SECTOR_STOCK_SYMBOLS, STOCK_SECTOR_GROUPS } from './stockSectorGroups.js';

test('curated stock groups contain 10 to 15 unique tickers and fit the backend market-data limit', () => {
  for (const group of STOCK_SECTOR_GROUPS) {
    assert.ok(group.symbols.length >= 10 && group.symbols.length <= 15, `${group.label} size`);
    assert.equal(new Set(group.symbols).size, group.symbols.length, `${group.label} duplicates`);
  }

  const semiconductorGroup = STOCK_SECTOR_GROUPS.find((group) => group.id === 'ai-semiconductors');
  assert.ok(semiconductorGroup.symbols.includes('ARM'));
  assert.ok(SECTOR_STOCK_SYMBOLS.every((symbol) => DEFAULT_MARKET_SYMBOLS.includes(symbol)));
  assert.ok(new Set([...DEFAULT_MARKET_SYMBOLS, ...SECTOR_STOCK_SYMBOLS]).size <= MAX_MARKET_SYMBOLS);
});
