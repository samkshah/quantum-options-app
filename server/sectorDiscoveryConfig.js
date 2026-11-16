import process from 'node:process';
import { readBooleanEnv } from './envConfig.js';

const DEFAULTS = {
  minOptionVolume: 100,
  minOpenInterest: 500,
  maxSpreadPercent: 10,
  minDte: 7,
  maxDte: 60,
  minAbsDelta: 0.2,
  maxAbsDelta: 0.8,
  refreshIntervalMs: 60 * 60 * 1000
};

const readNumber = (env, name, fallback, { integer = false, min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
    throw new Error(`${name} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`);
  }
  return value;
};

export const getSectorDiscoveryConfig = (env = process.env) => {
  const config = {
    enabled: readBooleanEnv(env, 'OPTIONS_DISCOVERY_ENABLED', false),
    minOptionVolume: readNumber(env, 'OPTIONS_MIN_VOLUME', DEFAULTS.minOptionVolume, { integer: true }),
    minOpenInterest: readNumber(env, 'OPTIONS_MIN_OPEN_INTEREST', DEFAULTS.minOpenInterest, { integer: true }),
    maxSpreadPercent: readNumber(env, 'OPTIONS_MAX_SPREAD_PERCENT', DEFAULTS.maxSpreadPercent, { min: 0.01, max: 100 }),
    minDte: readNumber(env, 'OPTIONS_MIN_DTE', DEFAULTS.minDte, { integer: true, min: 0, max: 365 }),
    maxDte: readNumber(env, 'OPTIONS_MAX_DTE', DEFAULTS.maxDte, { integer: true, min: 0, max: 365 }),
    minAbsDelta: readNumber(env, 'OPTIONS_MIN_ABS_DELTA', DEFAULTS.minAbsDelta, { min: 0, max: 1 }),
    maxAbsDelta: readNumber(env, 'OPTIONS_MAX_ABS_DELTA', DEFAULTS.maxAbsDelta, { min: 0, max: 1 }),
    refreshIntervalMs: readNumber(env, 'SECTOR_DISCOVERY_REFRESH_INTERVAL_MS', DEFAULTS.refreshIntervalMs, {
      integer: true,
      min: 15 * 60 * 1000,
      max: 24 * 60 * 60 * 1000
    })
  };
  if (config.minDte > config.maxDte) throw new Error('OPTIONS_MIN_DTE cannot exceed OPTIONS_MAX_DTE');
  if (config.minAbsDelta > config.maxAbsDelta) {
    throw new Error('OPTIONS_MIN_ABS_DELTA cannot exceed OPTIONS_MAX_ABS_DELTA');
  }
  return config;
};
