const OPTION_TYPES = new Set(['call', 'put']);
const SIDES = new Set(['buy', 'sell']);
const MAX_LEGS = 12;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

const requireText = (value, field, maxLength) => {
  if (typeof value !== 'string') throw new ValidationError(`${field} is required`);
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw new ValidationError(`${field} must be between 1 and ${maxLength} characters`);
  }
  return text;
};

const requireNumber = (value, field, { min = 0, max = 1_000_000_000 } = {}) => {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    throw new ValidationError(`${field} is required`);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new ValidationError(`${field} must be between ${min} and ${max}`);
  }
  return number;
};

const requireInteger = (value, field, { min = 1, max = 100_000 } = {}) => {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    throw new ValidationError(`${field} is required`);
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new ValidationError(`${field} must be a whole number between ${min} and ${max}`);
  }
  return number;
};

const requireTimestamp = (value, field) => {
  if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
    throw new ValidationError(`${field} must be a valid date and time`);
  }
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new ValidationError(`${field} must be a valid date and time`);
  return date.toISOString();
};

const requireExpiration = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError('Each option leg needs an expiration date');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ValidationError('Expiration must be a valid calendar date');
  }
  return value;
};

const validateLeg = (leg, index) => {
  if (!leg || typeof leg !== 'object' || Array.isArray(leg)) {
    throw new ValidationError(`Option leg ${index + 1} is invalid`);
  }
  const optionType = String(leg.optionType || '').toLowerCase();
  const side = String(leg.side || '').toLowerCase();
  if (!OPTION_TYPES.has(optionType)) throw new ValidationError(`Option leg ${index + 1} must be a call or put`);
  if (!SIDES.has(side)) throw new ValidationError(`Option leg ${index + 1} must be bought or sold`);

  return {
    id: typeof leg.id === 'string' ? leg.id : undefined,
    optionType,
    side,
    strike: requireNumber(leg.strike, `Option leg ${index + 1} strike`, { min: 0.01 }),
    expiration: requireExpiration(leg.expiration),
    contracts: requireInteger(leg.contracts, `Option leg ${index + 1} contracts`),
    multiplier: requireInteger(leg.multiplier ?? 100, `Option leg ${index + 1} multiplier`),
    entryPrice: requireNumber(leg.entryPrice, `Option leg ${index + 1} entry price`),
    entryFees: requireNumber(leg.entryFees ?? 0, `Option leg ${index + 1} entry fees`)
  };
};

export const validatePositionInput = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Position details are required');
  }
  if (!Array.isArray(body.legs) || body.legs.length < 1 || body.legs.length > MAX_LEGS) {
    throw new ValidationError(`A position must have between 1 and ${MAX_LEGS} option legs`);
  }
  const underlying = requireText(body.underlying, 'Ticker', 20).toUpperCase();
  if (!/^[A-Z0-9.-]+$/.test(underlying)) throw new ValidationError('Ticker contains unsupported characters');
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 2000) throw new ValidationError('Notes cannot exceed 2000 characters');

  return {
    underlying,
    strategy: requireText(body.strategy, 'Strategy', 80),
    openedAt: requireTimestamp(body.openedAt, 'Open date'),
    notes,
    legs: body.legs.map(validateLeg)
  };
};

export const validateImportedPosition = (body) => {
  const status = String(body?.status || 'open').toLowerCase();
  if (!['open', 'closed'].includes(status)) {
    throw new ValidationError('Imported position status must be open or closed');
  }
  const position = validatePositionInput(body);

  if (status === 'open') {
    if (body.closedAt || body.legs.some((leg) => (
      (leg.exitPrice !== null && leg.exitPrice !== undefined && leg.exitPrice !== '')
      || (leg.exitFees !== undefined && Number(leg.exitFees) !== 0)
    ))) {
      throw new ValidationError('Open positions cannot include closing dates or fills');
    }
    return {
      ...position,
      status,
      closedAt: null,
      legs: position.legs.map((leg) => ({ ...leg, exitPrice: null, exitFees: 0 }))
    };
  }

  if (typeof body.closedAt !== 'string' || body.closedAt.trim() === '') {
    throw new ValidationError('Closed positions require a closing date');
  }
  const legIds = position.legs.map((_, index) => `imported-leg-${index}`);
  const closeDetails = validateCloseInput({
    closedAt: body.closedAt,
    legs: body.legs.map((leg, index) => ({
      id: legIds[index],
      exitPrice: leg.exitPrice,
      exitFees: leg.exitFees
    }))
  }, legIds);
  if (new Date(closeDetails.closedAt) < new Date(position.openedAt)) {
    throw new ValidationError('Close date cannot be before the open date');
  }

  return {
    ...position,
    status,
    closedAt: closeDetails.closedAt,
    legs: position.legs.map((leg, index) => ({
      ...leg,
      exitPrice: closeDetails.legs[index].exitPrice,
      exitFees: closeDetails.legs[index].exitFees
    }))
  };
};

export const validateCloseInput = (body, existingLegIds) => {
  if (!body || typeof body !== 'object' || !Array.isArray(body.legs)) {
    throw new ValidationError('Closing prices are required for every option leg');
  }
  if (body.legs.length !== existingLegIds.length) {
    throw new ValidationError('Provide a closing price for every option leg');
  }

  const supplied = new Map();
  body.legs.forEach((leg, index) => {
    if (!leg || typeof leg.id !== 'string' || supplied.has(leg.id)) {
      throw new ValidationError(`Closing details for option leg ${index + 1} are invalid`);
    }
    supplied.set(leg.id, {
      id: leg.id,
      exitPrice: requireNumber(leg.exitPrice, `Option leg ${index + 1} closing price`),
      exitFees: requireNumber(leg.exitFees ?? 0, `Option leg ${index + 1} closing fees`)
    });
  });

  if (existingLegIds.some((id) => !supplied.has(id))) {
    throw new ValidationError('Closing details must match the position option legs');
  }

  return {
    closedAt: requireTimestamp(body.closedAt, 'Close date'),
    legs: existingLegIds.map((id) => supplied.get(id))
  };
};

export const calculateRealizedPnl = (legs) => legs.reduce((total, leg) => {
  if (leg.exitPrice === null || leg.exitPrice === undefined) return total;
  const direction = leg.side === 'buy' ? 1 : -1;
  const pricePnl = (leg.exitPrice - leg.entryPrice) * direction * leg.contracts * leg.multiplier;
  return total + pricePnl - Number(leg.entryFees || 0) - Number(leg.exitFees || 0);
}, 0);
