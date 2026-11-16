import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import process from 'node:process';

const SCHWAB_AUTHORIZATION_URL = 'https://api.schwabapi.com/v1/oauth/authorize';
const SCHWAB_TOKEN_URL = 'https://api.schwabapi.com/v1/oauth/token';
const SCHWAB_MARKET_DATA_URL = 'https://api.schwabapi.com/marketdata/v1';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;
const CONFIG_KEYS = [
  'SCHWAB_CLIENT_ID',
  'SCHWAB_CLIENT_SECRET',
  'SCHWAB_REDIRECT_URI',
  'SCHWAB_TOKEN_ENCRYPTION_KEY'
];

export class SchwabError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = 'SchwabError';
    this.statusCode = statusCode;
  }
}

const parseEncryptionKey = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const keyString = value.trim();
  if (/^[\da-f]{64}$/i.test(keyString)) return Buffer.from(keyString, 'hex');
  const decoded = Buffer.from(keyString, 'base64');
  return decoded.length === 32 ? decoded : null;
};

const isAllowedRedirectUri = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
};

const encryptionKey = (env) => parseEncryptionKey(env.SCHWAB_TOKEN_ENCRYPTION_KEY);

const encryptTokens = (tokens, key) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(tokens), 'utf8'),
    cipher.final()
  ]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
};

const decryptTokens = (value, key) => {
  const [version, ivText, tagText, ciphertextText, extra] = String(value).split('.');
  if (version !== 'v1' || !ivText || !tagText || !ciphertextText || extra) {
    throw new SchwabError('Stored Schwab credentials could not be decrypted. Reconnect Schwab.', 409);
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, 'base64url')),
      decipher.final()
    ]).toString('utf8');
    return JSON.parse(plaintext);
  } catch {
    throw new SchwabError('Stored Schwab credentials could not be decrypted. Verify SCHWAB_TOKEN_ENCRYPTION_KEY and reconnect.', 409);
  }
};

const hashState = (state) => createHash('sha256').update(state).digest('hex');
const isoOrNull = (value) => value ? new Date(value).toISOString() : null;
const normalizeExpirationDate = (value) => {
  if (typeof value === 'string') {
    const match = value.match(/^\d{4}-\d{2}-\d{2}/);
    if (match) return match[0];
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
};

const normalizeContract = (contract, expirationLabel) => {
  const expirationDate = normalizeExpirationDate(contract.expirationDate ?? expirationLabel);
  const volume = contract.totalVolume ?? contract.volume;
  const volatility = contract.volatility;
  return {
    details: { expiration_date: expirationDate },
    day: { volume },
    open_interest: contract.openInterest,
    greeks: { delta: contract.delta },
    last_quote: { bid: contract.bid, ask: contract.ask },
    implied_volatility: Number.isFinite(volatility) ? volatility / 100 : null,
    ticker: contract.symbol,
    strike: contract.strikePrice,
    option_type: contract.putCall?.toLowerCase()
  };
};

const getContractsFromMap = (expirations) => Object.entries(expirations || {}).flatMap(
  ([expirationLabel, strikes]) => Object.values(strikes || {}).flatMap((contracts) => (
    Array.isArray(contracts) ? contracts.map((contract) => normalizeContract(contract, expirationLabel)) : []
  ))
);

export class SchwabClient {
  constructor({
    repository,
    env = process.env,
    fetchImpl = fetch,
    now = Date.now,
    logger = console
  }) {
    this.repository = repository;
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.logger = logger;
    this.enabled = false;
    this.connected = false;
    this.refreshPromise = null;
    this.configuration = this.getConfiguration();
  }

  getConfiguration() {
    const configuredBy = CONFIG_KEYS.filter((key) => Boolean(this.env[key]?.trim()));
    const key = encryptionKey(this.env);
    const callbackValid = isAllowedRedirectUri(this.env.SCHWAB_REDIRECT_URI || '');
    const missing = CONFIG_KEYS.filter((name) => !this.env[name]?.trim());
    if (this.env.SCHWAB_TOKEN_ENCRYPTION_KEY?.trim() && !key) {
      missing.push('SCHWAB_TOKEN_ENCRYPTION_KEY (must be a 32-byte base64 or 64-character hex key)');
    }
    if (this.env.SCHWAB_REDIRECT_URI?.trim() && !callbackValid) {
      missing.push('SCHWAB_REDIRECT_URI (must be HTTPS, or localhost HTTP for development)');
    }
    return {
      configured: missing.length === 0,
      configuredBy,
      credentialNames: CONFIG_KEYS,
      missing
    };
  }

  setEnabled(enabled) {
    this.enabled = enabled;
  }

  isReady() {
    return this.enabled && this.configuration.configured && this.connected;
  }

  async getStatus() {
    const row = await this.repository.getTokens();
    const refreshExpiresAt = row?.refresh_token_expires_at
      ? new Date(row.refresh_token_expires_at).getTime()
      : null;
    let tokensReadable = false;
    if (row && this.configuration.configured) {
      try {
        const tokens = decryptTokens(row.encrypted_tokens, encryptionKey(this.env));
        tokensReadable = typeof tokens.accessToken === 'string' && typeof tokens.refreshToken === 'string';
      } catch (error) {
        if (!(error instanceof SchwabError)) throw error;
      }
    }
    const refreshExpired = refreshExpiresAt !== null && refreshExpiresAt <= this.now();
    const requiresReconnect = Boolean(row && (!tokensReadable || refreshExpired));
    this.connected = Boolean(row && this.configuration.configured && !requiresReconnect);
    return {
      ...this.configuration,
      enabled: this.enabled,
      connected: Boolean(row && !requiresReconnect),
      requiresReconnect,
      accessTokenExpiresAt: isoOrNull(row?.access_token_expires_at),
      refreshTokenExpiresAt: isoOrNull(row?.refresh_token_expires_at)
    };
  }

  createAuthorizationUrl(state) {
    if (!this.configuration.configured) {
      throw new SchwabError(`Configure ${this.configuration.missing.join(', ')} on the backend before connecting Schwab.`, 409);
    }
    const url = new URL(SCHWAB_AUTHORIZATION_URL);
    url.searchParams.set('client_id', this.env.SCHWAB_CLIENT_ID.trim());
    url.searchParams.set('redirect_uri', this.env.SCHWAB_REDIRECT_URI.trim());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    return url.toString();
  }

  async createConnection(sessionHash) {
    if (!this.configuration.configured) {
      throw new SchwabError(`Configure ${this.configuration.missing.join(', ')} on the backend before connecting Schwab.`, 409);
    }
    const state = randomBytes(32).toString('base64url');
    await this.repository.saveOAuthState(
      hashState(state),
      sessionHash,
      new Date(this.now() + OAUTH_STATE_TTL_MS)
    );
    return { authorizationUrl: this.createAuthorizationUrl(state) };
  }

  async consumeAuthorizationState(state, sessionHash) {
    if (typeof state !== 'string' || state.length < 32 || state.length > 200) return false;
    return this.repository.consumeOAuthState(hashState(state), sessionHash);
  }

  async handleCallback({ code, state, sessionHash, providerError = '' }) {
    if (!await this.consumeAuthorizationState(state, sessionHash)) {
      throw new SchwabError('Schwab authorization expired or could not be verified. Start the connection again.', 400);
    }
    if (providerError) throw new SchwabError('Schwab authorization was not granted.', 400);
    if (typeof code !== 'string' || code.length === 0 || code.length > 4096) {
      throw new SchwabError('Schwab authorization did not return a valid code.', 400);
    }
    if (!this.configuration.configured) {
      throw new SchwabError('Schwab OAuth configuration is incomplete. Check the backend environment.', 409);
    }
    const tokens = await this.exchangeToken({
      grantType: 'authorization_code',
      fields: {
        code,
        redirect_uri: this.env.SCHWAB_REDIRECT_URI.trim()
      }
    });
    await this.persistTokens(tokens, null);
  }

  async disconnect() {
    await this.repository.deleteTokens();
    this.connected = false;
  }

  async persistTokens(tokens, previousTokens) {
    const hasRefreshToken = typeof tokens.refresh_token === 'string'
      || typeof previousTokens?.refreshToken === 'string';
    if (typeof tokens.access_token !== 'string' || !hasRefreshToken
      || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) {
      throw new SchwabError('Schwab returned an incomplete OAuth token response.');
    }
    const stored = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || previousTokens?.refreshToken,
      refreshTokenExpiresAt: Number.isFinite(tokens.refresh_token_expires_in)
        ? this.now() + tokens.refresh_token_expires_in * 1000
        : previousTokens?.refreshTokenExpiresAt ?? null
    };
    if (typeof stored.refreshToken !== 'string') {
      throw new SchwabError('Schwab did not return a refresh token required for ongoing access.');
    }
    await this.repository.saveTokens(
      encryptTokens(stored, encryptionKey(this.env)),
      new Date(this.now() + tokens.expires_in * 1000),
      stored.refreshTokenExpiresAt === null ? null : new Date(stored.refreshTokenExpiresAt)
    );
    this.connected = true;
  }

  async exchangeToken({ grantType, fields }) {
    const credentials = Buffer.from(`${this.env.SCHWAB_CLIENT_ID.trim()}:${this.env.SCHWAB_CLIENT_SECRET.trim()}`).toString('base64');
    const body = new URLSearchParams({ grant_type: grantType, ...fields });
    const response = await this.fetchImpl(SCHWAB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) {
      this.logger.error(`Schwab OAuth token request failed with HTTP ${response.status}`);
      throw new SchwabError(`Schwab OAuth request failed with HTTP ${response.status}. Reconnect or verify the Schwab app configuration.`, 502);
    }
    try {
      return await response.json();
    } catch {
      throw new SchwabError('Schwab returned an invalid OAuth response.');
    }
  }

  async loadTokens() {
    const row = await this.repository.getTokens();
    if (!row) throw new SchwabError('Connect a Schwab account before requesting options data.', 409);
    const tokens = decryptTokens(row.encrypted_tokens, encryptionKey(this.env));
    if (typeof tokens.accessToken !== 'string' || typeof tokens.refreshToken !== 'string') {
      this.connected = false;
      throw new SchwabError('Stored Schwab credentials are incomplete. Reconnect Schwab.', 409);
    }
    return {
      tokens,
      accessTokenExpiresAt: new Date(row.access_token_expires_at).getTime()
    };
  }

  async getAccessToken(forceRefresh = false) {
    if (!this.configuration.configured) {
      throw new SchwabError('Schwab OAuth configuration is incomplete. Check the backend environment.', 409);
    }
    if (this.refreshPromise) return this.refreshPromise;
    const { tokens, accessTokenExpiresAt } = await this.loadTokens();
    if (!forceRefresh && accessTokenExpiresAt > this.now() + TOKEN_REFRESH_MARGIN_MS) {
      this.connected = true;
      return tokens.accessToken;
    }
    if (this.refreshPromise) return this.refreshPromise;
    const refreshExpiresAt = tokens.refreshTokenExpiresAt;
    if (refreshExpiresAt !== null && refreshExpiresAt <= this.now()) {
      this.connected = false;
      throw new SchwabError('Schwab refresh authorization expired. Reconnect the Schwab account.', 409);
    }
    this.refreshPromise = this.exchangeToken({
      grantType: 'refresh_token',
      fields: { refresh_token: tokens.refreshToken }
    }).then(async (refreshedTokens) => {
      await this.persistTokens(refreshedTokens, tokens);
      return refreshedTokens.access_token;
    }).finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async fetchJson(path, query) {
    const url = new URL(`${SCHWAB_MARKET_DATA_URL}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    let accessToken = await this.getAccessToken();
    let response = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (response.status === 401) {
      accessToken = await this.getAccessToken(true);
      response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    }
    if (!response.ok) throw new SchwabError(`Schwab market-data request failed with HTTP ${response.status}.`);
    try {
      return await response.json();
    } catch {
      throw new SchwabError('Schwab returned an invalid market-data response.');
    }
  }

  async fetchOptionContracts(symbol, { minDte, maxDte, now = this.now() }) {
    const fromDate = new Date(now + minDte * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const toDate = new Date(now + maxDte * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const payload = await this.fetchJson('/chains', {
      symbol,
      contractType: 'ALL',
      includeUnderlyingQuote: true,
      fromDate,
      toDate
    });
    if (!payload.callExpDateMap || !payload.putExpDateMap) {
      throw new SchwabError('Schwab option-chain response is missing call or put contracts.');
    }
    return [
      ...getContractsFromMap(payload.callExpDateMap),
      ...getContractsFromMap(payload.putExpDateMap)
    ];
  }
}
