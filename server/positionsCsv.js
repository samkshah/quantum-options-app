const CSV_HEADERS = ['underlying', 'strategy', 'status', 'openedAt', 'closedAt', 'notes', 'legs'];
const MAX_IMPORT_ROWS = 100;

const escapeCsvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const parseCsvRows = (text) => {
  const input = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\r' || character === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (character === '\r' && input[index + 1] === '\n') index += 1;
    } else if (character === '"') {
      throw new Error(`CSV contains an unexpected quote near record ${rows.length + 1}`);
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error('CSV contains an unterminated quoted field');
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

export const positionsToCsv = (positions) => {
  const rows = positions.map((position) => [
    position.underlying,
    position.strategy,
    position.status,
    position.openedAt,
    position.closedAt,
    position.notes,
    JSON.stringify(position.legs.map((leg) => ({
      optionType: leg.optionType,
      side: leg.side,
      strike: leg.strike,
      expiration: leg.expiration,
      contracts: leg.contracts,
      multiplier: leg.multiplier,
      entryPrice: leg.entryPrice,
      entryFees: leg.entryFees,
      exitPrice: leg.exitPrice,
      exitFees: leg.exitFees
    })))
  ]);
  return `\uFEFF${[CSV_HEADERS, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}\r\n`;
};

export const parsePositionsCsv = (text) => {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('Choose a non-empty positions CSV file');
  const rows = parseCsvRows(text);
  if (rows.length === 0) throw new Error('CSV must include a header row');

  const headers = rows[0].map((header) => header.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) throw new Error('CSV contains duplicate column names');
  const columnIndexes = new Map(headers.map((header, index) => [header, index]));
  const missingHeaders = CSV_HEADERS.filter((header) => !columnIndexes.has(header.toLowerCase()));
  if (missingHeaders.length > 0) {
    throw new Error(`CSV is missing required columns: ${missingHeaders.join(', ')}`);
  }

  const records = rows.slice(1).filter((record) => record.some((value) => value.trim() !== ''));
  if (records.length === 0) throw new Error('CSV contains no positions to import');
  if (records.length > MAX_IMPORT_ROWS) throw new Error(`Import is limited to ${MAX_IMPORT_ROWS} positions at a time`);

  return records.map((record, index) => {
    const recordNumber = index + 2;
    if (record.length !== headers.length) {
      throw new Error(`CSV record ${recordNumber} has ${record.length} columns; expected ${headers.length}`);
    }
    const value = (name) => record[columnIndexes.get(name.toLowerCase())];
    let legs;
    try {
      legs = JSON.parse(value('legs'));
    } catch {
      throw new Error(`CSV record ${recordNumber} has invalid JSON in the legs column`);
    }
    if (!Array.isArray(legs)) throw new Error(`CSV record ${recordNumber} legs must be a JSON array`);

    return {
      underlying: value('underlying'),
      strategy: value('strategy'),
      status: value('status').trim().toLowerCase(),
      openedAt: value('openedAt'),
      closedAt: value('closedAt') || undefined,
      notes: value('notes'),
      legs
    };
  });
};
