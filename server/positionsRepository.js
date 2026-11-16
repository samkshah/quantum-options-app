import { randomUUID } from 'node:crypto';

export class PositionNotFoundError extends Error {
  constructor() {
    super('Position not found');
    this.name = 'PositionNotFoundError';
  }
}

export class PositionConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PositionConflictError';
  }
}

const mapLeg = (row) => ({
  id: row.id,
  optionType: row.option_type,
  side: row.side,
  strike: Number(row.strike),
  expiration: row.expiration instanceof Date ? row.expiration.toISOString().slice(0, 10) : String(row.expiration).slice(0, 10),
  contracts: row.contracts,
  multiplier: row.multiplier,
  entryPrice: Number(row.entry_price),
  entryFees: Number(row.entry_fees),
  exitPrice: row.exit_price === null ? null : Number(row.exit_price),
  exitFees: Number(row.exit_fees)
});

const mapPosition = (row, legs) => ({
  id: row.id,
  underlying: row.underlying,
  strategy: row.strategy,
  status: row.status,
  openedAt: new Date(row.opened_at).toISOString(),
  closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
  notes: row.notes,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
  legs: legs.map(mapLeg)
});

const insertLeg = async (client, positionId, leg) => {
  await client.query(
    `INSERT INTO position_legs
      (id, position_id, option_type, side, strike, expiration, contracts, multiplier, entry_price, entry_fees, exit_price, exit_fees)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      randomUUID(),
      positionId,
      leg.optionType,
      leg.side,
      leg.strike,
      leg.expiration,
      leg.contracts,
      leg.multiplier,
      leg.entryPrice,
      leg.entryFees,
      leg.exitPrice ?? null,
      leg.exitFees ?? 0
    ]
  );
};

export class PositionsRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async list(status = 'all') {
    const positionResult = status === 'all'
      ? await this.pool.query('SELECT * FROM positions ORDER BY opened_at DESC, created_at DESC')
      : await this.pool.query('SELECT * FROM positions WHERE status = $1 ORDER BY opened_at DESC, created_at DESC', [status]);
    if (positionResult.rows.length === 0) return [];

    const ids = positionResult.rows.map((row) => row.id);
    const legResult = await this.pool.query(
      'SELECT * FROM position_legs WHERE position_id = ANY($1::uuid[]) ORDER BY position_id, expiration, strike, side',
      [ids]
    );
    const legsByPosition = new Map(ids.map((id) => [id, []]));
    for (const leg of legResult.rows) legsByPosition.get(leg.position_id).push(leg);

    return positionResult.rows.map((position) => mapPosition(position, legsByPosition.get(position.id)));
  }

  async createSession(tokenHash, expiresAt) {
    await this.pool.query('DELETE FROM position_sessions WHERE expires_at <= NOW()');
    await this.pool.query(
      'INSERT INTO position_sessions (token_hash, expires_at) VALUES ($1, $2)',
      [tokenHash, expiresAt]
    );
  }

  async hasSession(tokenHash) {
    const result = await this.pool.query(
      'SELECT EXISTS (SELECT 1 FROM position_sessions WHERE token_hash = $1 AND expires_at > NOW()) AS active',
      [tokenHash]
    );
    return result.rows[0].active;
  }

  async revokeSession(tokenHash) {
    await this.pool.query('DELETE FROM position_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async getById(id) {
    const positionResult = await this.pool.query('SELECT * FROM positions WHERE id = $1', [id]);
    if (positionResult.rows.length === 0) return null;
    const legResult = await this.pool.query(
      'SELECT * FROM position_legs WHERE position_id = $1 ORDER BY expiration, strike, side',
      [id]
    );
    return mapPosition(positionResult.rows[0], legResult.rows);
  }

  async create(position) {
    const id = randomUUID();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO positions (id, underlying, strategy, status, opened_at, notes)
         VALUES ($1, $2, $3, 'open', $4, $5)`,
        [id, position.underlying, position.strategy, position.openedAt, position.notes]
      );
      for (const leg of position.legs) await insertLeg(client, id, leg);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.getById(id);
  }

  async importMany(positions) {
    const client = await this.pool.connect();
    const ids = [];
    try {
      await client.query('BEGIN');
      for (const position of positions) {
        const id = randomUUID();
        ids.push(id);
        await client.query(
          `INSERT INTO positions (id, underlying, strategy, status, opened_at, closed_at, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, position.underlying, position.strategy, position.status, position.openedAt, position.closedAt, position.notes]
        );
        for (const leg of position.legs) await insertLeg(client, id, leg);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return Promise.all(ids.map((id) => this.getById(id)));
  }

  async update(id, position) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT status FROM positions WHERE id = $1 FOR UPDATE', [id]);
      if (current.rows.length === 0) throw new PositionNotFoundError();
      if (current.rows[0].status !== 'open') throw new PositionConflictError('Closed positions cannot be edited');

      await client.query(
        `UPDATE positions
         SET underlying = $2, strategy = $3, opened_at = $4, notes = $5, updated_at = NOW()
         WHERE id = $1`,
        [id, position.underlying, position.strategy, position.openedAt, position.notes]
      );
      await client.query('DELETE FROM position_legs WHERE position_id = $1', [id]);
      for (const leg of position.legs) await insertLeg(client, id, leg);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.getById(id);
  }

  async close(id, closeDetails) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('SELECT status FROM positions WHERE id = $1 FOR UPDATE', [id]);
      if (current.rows.length === 0) throw new PositionNotFoundError();
      if (current.rows[0].status !== 'open') throw new PositionConflictError('Position is already closed');

      const legResult = await client.query('SELECT id FROM position_legs WHERE position_id = $1 FOR UPDATE', [id]);
      const existingIds = legResult.rows.map((row) => row.id);
      if (existingIds.length !== closeDetails.legs.length
        || existingIds.some((legId) => !closeDetails.legs.some((leg) => leg.id === legId))) {
        throw new PositionConflictError('Position legs changed; reload before closing');
      }

      for (const leg of closeDetails.legs) {
        await client.query(
          'UPDATE position_legs SET exit_price = $2, exit_fees = $3 WHERE id = $1 AND position_id = $4',
          [leg.id, leg.exitPrice, leg.exitFees, id]
        );
      }
      await client.query(
        "UPDATE positions SET status = 'closed', closed_at = $2, updated_at = NOW() WHERE id = $1",
        [id, closeDetails.closedAt]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.getById(id);
  }
}
