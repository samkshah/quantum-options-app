export class SchwabRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async saveTokens(encryptedTokens, accessTokenExpiresAt, refreshTokenExpiresAt) {
    await this.pool.query(
      `INSERT INTO schwab_oauth_tokens
        (singleton, encrypted_tokens, access_token_expires_at, refresh_token_expires_at, updated_at)
       VALUES (TRUE, $1, $2, $3, NOW())
       ON CONFLICT (singleton) DO UPDATE
       SET encrypted_tokens = EXCLUDED.encrypted_tokens,
           access_token_expires_at = EXCLUDED.access_token_expires_at,
           refresh_token_expires_at = EXCLUDED.refresh_token_expires_at,
           updated_at = NOW()`,
      [encryptedTokens, accessTokenExpiresAt, refreshTokenExpiresAt]
    );
  }

  async getTokens() {
    const result = await this.pool.query(
      `SELECT encrypted_tokens, access_token_expires_at, refresh_token_expires_at
       FROM schwab_oauth_tokens
       WHERE singleton = TRUE`
    );
    return result.rows[0] || null;
  }

  async deleteTokens() {
    await this.pool.query('DELETE FROM schwab_oauth_tokens WHERE singleton = TRUE');
  }

  async saveOAuthState(stateHash, sessionHash, expiresAt) {
    await this.pool.query(
      'DELETE FROM schwab_oauth_states WHERE expires_at <= NOW() OR session_hash = $1',
      [sessionHash]
    );
    await this.pool.query(
      `INSERT INTO schwab_oauth_states (state_hash, session_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [stateHash, sessionHash, expiresAt]
    );
  }

  async consumeOAuthState(stateHash, sessionHash) {
    const result = await this.pool.query(
      `DELETE FROM schwab_oauth_states
       WHERE state_hash = $1 AND session_hash = $2 AND expires_at > NOW()
       RETURNING state_hash`,
      [stateHash, sessionHash]
    );
    return result.rowCount === 1;
  }
}
