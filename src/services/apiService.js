const apiBaseUrl = (import.meta.env.VITE_API_URL || import.meta.env.VITE_POSITIONS_API_URL || '').replace(/\/+$/, '');
const API_PATH = `${apiBaseUrl}/api/market-data`;
const WATCHLISTS_PATH = `${apiBaseUrl}/api/watchlists`;
const SECTOR_DISCOVERY_PATH = `${apiBaseUrl}/api/sector-discovery`;
const GEXBOT_PATH = `${apiBaseUrl}/api/gexbot`;
const PROVIDER_SETTINGS_PATH = `${apiBaseUrl}/api/provider-settings`;
const SCHWAB_PATH = `${apiBaseUrl}/api/schwab`;

const readResponse = async (response) => {
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || `Server returned ${response.status}`);
  return data;
};

export const apiService = {
  configureMarketData: async (symbols) => {
    const response = await fetch(API_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'configure', symbols })
    });
    return readResponse(response);
  },

  refreshMarketData: async () => {
    const response = await fetch(API_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'refresh' })
    });
    return readResponse(response);
  },

  refreshMarketDataForSymbol: async (symbol) => {
    const response = await fetch(API_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'refresh-symbol', symbol })
    });
    return readResponse(response);
  },

  fetchMarketData: async () => {
    const response = await fetch(API_PATH, { credentials: 'include' });
    return readResponse(response);
  },

  fetchWatchlists: async () => {
    const response = await fetch(WATCHLISTS_PATH, { credentials: 'include' });
    const data = await readResponse(response);
    return data.watchlists;
  },

  fetchSectorDiscovery: async () => {
    const response = await fetch(SECTOR_DISCOVERY_PATH, { credentials: 'include' });
    return readResponse(response);
  },

  fetchGexbot: async () => {
    const response = await fetch(GEXBOT_PATH, { credentials: 'include' });
    return readResponse(response);
  },

  refreshGexbot: async (symbol, force = true) => {
    const response = await fetch(GEXBOT_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ symbol, force })
    });
    return readResponse(response);
  },

  fetchProviderSettings: async () => {
    const response = await fetch(PROVIDER_SETTINGS_PATH, { credentials: 'include' });
    return readResponse(response);
  },

  setProviderEnabled: async (providerId, enabled) => {
    const response = await fetch(`${PROVIDER_SETTINGS_PATH}/${encodeURIComponent(providerId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ enabled })
    });
    return readResponse(response);
  },

  resetProviderSetting: async (providerId) => {
    const response = await fetch(`${PROVIDER_SETTINGS_PATH}/${encodeURIComponent(providerId)}`, {
      method: 'DELETE',
      credentials: 'include'
    });
    return readResponse(response);
  },

  connectSchwab: async () => {
    const response = await fetch(`${SCHWAB_PATH}/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({})
    });
    return readResponse(response);
  },

  disconnectSchwab: async () => {
    const response = await fetch(`${SCHWAB_PATH}/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({})
    });
    return readResponse(response);
  },

  fetchSchwabChain: async (symbol) => {
    const response = await fetch(`${SCHWAB_PATH}/chains?symbol=${encodeURIComponent(symbol)}`, {
      credentials: 'include'
    });
    return readResponse(response);
  },

  initializeWatchlists: async (watchlists) => {
    const response = await fetch(WATCHLISTS_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'initialize', watchlists })
    });
    const data = await readResponse(response);
    return data.watchlists;
  },

  saveWatchlists: async (watchlists) => {
    const response = await fetch(WATCHLISTS_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ watchlists })
    });
    const data = await readResponse(response);
    return data.watchlists;
  }
};
