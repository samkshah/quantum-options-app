import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRealizedPnl,
  ValidationError,
  validateCloseInput,
  validateImportedPosition,
  validatePositionInput
} from './positionsModel.js';

const validPosition = {
  underlying: 'mu',
  strategy: 'Bull Put Spread',
  openedAt: '2026-11-15T18:00:00.000Z',
  notes: '',
  legs: [
    { optionType: 'put', side: 'sell', strike: 100, expiration: '2026-12-18', contracts: 2, multiplier: 100, entryPrice: 3.25, entryFees: 1.3 },
    { optionType: 'put', side: 'buy', strike: 95, expiration: '2026-12-18', contracts: 2, multiplier: 100, entryPrice: 1.1, entryFees: 1.3 }
  ]
};

test('validates and normalizes a manually entered multi-leg position', () => {
  const position = validatePositionInput(validPosition);
  assert.equal(position.underlying, 'MU');
  assert.equal(position.legs.length, 2);
  assert.equal(position.legs[0].side, 'sell');
});

test('validates open and closed imported positions including closing fills', () => {
  const open = validateImportedPosition({ ...validPosition, status: 'open' });
  assert.equal(open.status, 'open');
  assert.equal(open.legs[0].exitPrice, null);

  const closed = validateImportedPosition({
    ...validPosition,
    status: 'closed',
    closedAt: '2026-11-16T18:00:00.000Z',
    legs: validPosition.legs.map((leg) => ({ ...leg, exitPrice: 1.25, exitFees: 1.3 }))
  });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.legs[0].exitPrice, 1.25);
  assert.equal(closed.legs[1].exitFees, 1.3);

  assert.throws(() => validateImportedPosition({
    ...validPosition,
    status: 'closed',
    closedAt: '2026-11-14T18:00:00.000Z',
    legs: validPosition.legs.map((leg) => ({ ...leg, exitPrice: 1 }))
  }), /Close date cannot be before the open date/);
  assert.throws(() => validateImportedPosition({
    ...validPosition,
    status: 'closed',
    legs: validPosition.legs.map((leg) => ({ ...leg, exitPrice: 1 }))
  }), /Closed positions require a closing date/);
});

test('rejects missing fills and malformed option legs', () => {
  assert.throws(() => validatePositionInput({ ...validPosition, legs: [] }), ValidationError);
  assert.throws(() => validatePositionInput({
    ...validPosition,
    legs: [{ ...validPosition.legs[0], entryPrice: '' }]
  }), /entry price is required/);
  assert.throws(() => validatePositionInput({
    ...validPosition,
    legs: [{ ...validPosition.legs[0], expiration: '2026-02-31' }]
  }), /valid calendar date/);
});

test('requires a closing fill for every known leg', () => {
  const legIds = ['short-leg', 'long-leg'];
  assert.throws(() => validateCloseInput({
    legs: [{ id: 'short-leg', exitPrice: 2 }]
  }, legIds), /every option leg/);

  const close = validateCloseInput({
    closedAt: '2026-11-16T18:00:00.000Z',
    legs: [
      { id: 'short-leg', exitPrice: 1.25, exitFees: 1.3 },
      { id: 'long-leg', exitPrice: 0.4, exitFees: 1.3 }
    ]
  }, legIds);
  assert.deepEqual(close.legs.map((leg) => leg.id), legIds);
});

test('calculates realized P/L from actual entry and exit fills, multiplier, quantity, and fees', () => {
  const pnl = calculateRealizedPnl([
    { side: 'sell', entryPrice: 3.25, exitPrice: 1.25, contracts: 2, multiplier: 100, entryFees: 1.3, exitFees: 1.3 },
    { side: 'buy', entryPrice: 1.1, exitPrice: 0.4, contracts: 2, multiplier: 100, entryFees: 1.3, exitFees: 1.3 }
  ]);
  assert.ok(Math.abs(pnl - 254.8) < 1e-9);
});
