import 'dotenv/config';
import process from 'node:process';
import { Pool } from 'pg';
import { runMigrations } from './migrationRunner.js';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to run positions database migrations');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  await runMigrations(pool);
  console.log('Positions database migrations are up to date.');
} finally {
  await pool.end();
}
