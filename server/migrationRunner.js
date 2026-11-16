import { readFile } from 'node:fs/promises';

export const runMigrations = async (pool) => {
  const migrations = [
    { version: '001_positions', file: './migrations/001_positions.sql' },
    { version: '002_position_sessions', file: './migrations/002_position_sessions.sql' },
    { version: '003_market_data', file: './migrations/003_market_data.sql' },
    { version: '004_market_data_stats', file: './migrations/004_market_data_stats.sql' },
    { version: '005_market_watchlists', file: './migrations/005_market_watchlists.sql' },
    { version: '006_sector_discovery', file: './migrations/006_sector_discovery.sql' },
    { version: '007_gexbot_snapshots', file: './migrations/007_gexbot_snapshots.sql' },
    { version: '008_provider_settings', file: './migrations/008_provider_settings.sql' },
    { version: '009_schwab_oauth', file: './migrations/009_schwab_oauth.sql' },
    { version: '010_market_provider_timestamps', file: './migrations/010_market_provider_timestamps.sql' }
  ];
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`
  );
  for (const migration of migrations) {
    const migrationSql = await readFile(new URL(migration.file, import.meta.url), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [94822173]);
      const existing = await client.query('SELECT version FROM schema_migrations WHERE version = $1 FOR UPDATE', [migration.version]);
      if (existing.rows.length === 0) {
        await client.query(migrationSql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
};
