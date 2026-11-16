export class MarketDataRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async ensureConfig(defaultSymbols) {
    await this.pool.query(
      `INSERT INTO market_data_config (singleton, symbols)
       VALUES (TRUE, $1::jsonb)
       ON CONFLICT (singleton) DO NOTHING`,
      [JSON.stringify(defaultSymbols)]
    );
  }

  async getSymbols() {
    const result = await this.pool.query(
      'SELECT symbols FROM market_data_config WHERE singleton = TRUE'
    );
    return result.rows[0]?.symbols || [];
  }

  async setSymbols(symbols) {
    const current = await this.getSymbols();
    const requested = new Set(symbols);
    if (current.length === symbols.length && current.every((symbol) => requested.has(symbol))) {
      return false;
    }
    await this.pool.query(
      `INSERT INTO market_data_config (singleton, symbols, updated_at)
       VALUES (TRUE, $1::jsonb, NOW())
       ON CONFLICT (singleton) DO UPDATE
       SET symbols = EXCLUDED.symbols, updated_at = NOW()`,
      [JSON.stringify(symbols)]
    );
    return true;
  }

  async getWatchlists() {
    const result = await this.pool.query(
      'SELECT equities, indexes FROM market_watchlists WHERE singleton = TRUE'
    );
    return result.rows[0] || null;
  }

  async initializeWatchlists({ equities, indexes }) {
    await this.pool.query(
      `INSERT INTO market_watchlists (singleton, equities, indexes)
       VALUES (TRUE, $1::jsonb, $2::jsonb)
       ON CONFLICT (singleton) DO NOTHING`,
      [JSON.stringify(equities), JSON.stringify(indexes)]
    );
    return this.getWatchlists();
  }

  async saveWatchlists({ equities, indexes }) {
    const result = await this.pool.query(
      `INSERT INTO market_watchlists (singleton, equities, indexes, updated_at)
       VALUES (TRUE, $1::jsonb, $2::jsonb, NOW())
       ON CONFLICT (singleton) DO UPDATE
       SET equities = EXCLUDED.equities, indexes = EXCLUDED.indexes, updated_at = NOW()
       RETURNING equities, indexes`,
      [JSON.stringify(equities), JSON.stringify(indexes)]
    );
    return result.rows[0];
  }

  async getSectorDiscoverySnapshot() {
    const result = await this.pool.query(
      'SELECT snapshot FROM sector_discovery_snapshots WHERE singleton = TRUE'
    );
    return result.rows[0]?.snapshot || null;
  }

  async saveSectorDiscoverySnapshot(snapshot) {
    await this.pool.query(
      `INSERT INTO sector_discovery_snapshots (singleton, snapshot, updated_at)
       VALUES (TRUE, $1::jsonb, NOW())
       ON CONFLICT (singleton) DO UPDATE
       SET snapshot = EXCLUDED.snapshot, updated_at = NOW()`,
      [JSON.stringify(snapshot)]
    );
  }

  async getGexbotSnapshot() {
    const result = await this.pool.query(
      'SELECT snapshot FROM gexbot_snapshots WHERE singleton = TRUE'
    );
    return result.rows[0]?.snapshot || null;
  }

  async saveGexbotSnapshot(snapshot) {
    await this.pool.query(
      `INSERT INTO gexbot_snapshots (singleton, snapshot, updated_at)
       VALUES (TRUE, $1::jsonb, NOW())
       ON CONFLICT (singleton) DO UPDATE
       SET snapshot = EXCLUDED.snapshot, updated_at = NOW()`,
      [JSON.stringify(snapshot)]
    );
  }

  async getProviderSettings() {
    const result = await this.pool.query(
      'SELECT provider_id, enabled FROM provider_settings'
    );
    return Object.fromEntries(result.rows.map((row) => [row.provider_id, row.enabled]));
  }

  async setProviderSetting(providerId, enabled) {
    await this.pool.query(
      `INSERT INTO provider_settings (provider_id, enabled, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (provider_id) DO UPDATE
       SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [providerId, enabled]
    );
  }

  async resetProviderSetting(providerId) {
    await this.pool.query('DELETE FROM provider_settings WHERE provider_id = $1', [providerId]);
  }

  async getSnapshot() {
    const result = await this.pool.query(
      `SELECT symbol, quote, candles, evaluation, justification, market_stats, candle_source,
              last_error, last_checked_at, data_updated_at, provider_updated_at
       FROM market_data_snapshots
       ORDER BY symbol`
    );
    const snapshot = {
      quotes: {},
      candles: {},
      evaluations: {},
      justifications: {},
      stats: {},
      candleSources: {},
      errors: {},
      symbolUpdatedAt: {},
      providerUpdatedAt: {},
      updatedAt: null
    };

    for (const row of result.rows) {
      if (row.quote) snapshot.quotes[row.symbol] = row.quote;
      snapshot.candles[row.symbol] = row.candles;
      snapshot.evaluations[row.symbol] = row.evaluation;
      snapshot.justifications[row.symbol] = row.justification;
      snapshot.stats[row.symbol] = row.market_stats;
      if (row.candle_source) snapshot.candleSources[row.symbol] = row.candle_source;
      if (row.last_error) snapshot.errors[row.symbol] = row.last_error;
      if (row.data_updated_at) snapshot.symbolUpdatedAt[row.symbol] = new Date(row.data_updated_at).toISOString();
      snapshot.providerUpdatedAt[row.symbol] = row.provider_updated_at || {};
      const lastCheckedAt = new Date(row.last_checked_at).toISOString();
      if (!snapshot.updatedAt || lastCheckedAt > snapshot.updatedAt) snapshot.updatedAt = lastCheckedAt;
    }
    return snapshot;
  }

  async saveSnapshots(snapshots) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const snapshot of snapshots) {
        await client.query(
          `INSERT INTO market_data_snapshots
            (symbol, quote, candles, evaluation, justification, market_stats, candle_source, last_error, last_checked_at, data_updated_at, provider_updated_at)
           VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11::jsonb)
           ON CONFLICT (symbol) DO UPDATE SET
            quote = EXCLUDED.quote,
            candles = EXCLUDED.candles,
            evaluation = EXCLUDED.evaluation,
            justification = EXCLUDED.justification,
            market_stats = EXCLUDED.market_stats,
            candle_source = EXCLUDED.candle_source,
            last_error = EXCLUDED.last_error,
            last_checked_at = EXCLUDED.last_checked_at,
            data_updated_at = EXCLUDED.data_updated_at,
            provider_updated_at = EXCLUDED.provider_updated_at`,
          [
            snapshot.symbol,
            JSON.stringify(snapshot.quote),
            JSON.stringify(snapshot.candles),
            JSON.stringify(snapshot.evaluation),
            JSON.stringify(snapshot.justification),
            JSON.stringify(snapshot.stats),
            snapshot.candleSource,
            snapshot.error,
            snapshot.lastCheckedAt,
            snapshot.dataUpdatedAt,
            JSON.stringify(snapshot.providerUpdatedAt || {})
          ]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async saveAnalysisResults(results) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const result of results) {
        await client.query(
          `UPDATE market_data_snapshots
           SET evaluation = $2::jsonb,
               justification = $3::jsonb,
               market_stats = $4::jsonb
           WHERE symbol = $1`,
          [
            result.symbol,
            JSON.stringify(result.evaluation),
            JSON.stringify(result.justification),
            JSON.stringify(result.stats)
          ]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
