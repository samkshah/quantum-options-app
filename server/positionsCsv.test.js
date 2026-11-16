import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePositionsCsv, positionsToCsv } from './positionsCsv.js';

test('round-trips CSV fields with commas, quotes, and newlines', () => {
  const positions = [{
    underlying: 'MU',
    strategy: 'Bull, put "spread"',
    status: 'open',
    openedAt: '2026-11-15T18:00:00.000Z',
    closedAt: null,
    notes: 'First line,\nsecond "line"',
    legs: [{
      id: 'database-id',
      optionType: 'put',
      side: 'sell',
      strike: 100,
      expiration: '2026-12-18',
      contracts: 2,
      multiplier: 100,
      entryPrice: 3.25,
      entryFees: 1.3,
      exitPrice: null,
      exitFees: 0
    }]
  }];

  const imported = parsePositionsCsv(positionsToCsv(positions));
  assert.equal(imported.length, 1);
  assert.equal(imported[0].strategy, positions[0].strategy);
  assert.equal(imported[0].notes, positions[0].notes);
  assert.equal(imported[0].closedAt, undefined);
  assert.equal(imported[0].legs[0].exitPrice, null);
  assert.equal(imported[0].legs[0].id, undefined);
});

test('rejects malformed or oversized positions CSV files', () => {
  assert.throws(() => parsePositionsCsv('underlying,strategy\nMU,Spread'), /missing required columns/);
  assert.throws(() => parsePositionsCsv(
    'underlying,strategy,status,openedAt,closedAt,notes,legs\nMU,Spread,open,2026-11-15,,notes,not-json'
  ), /invalid JSON in the legs column/);
  assert.throws(() => parsePositionsCsv(''), /non-empty positions CSV file/);
});
