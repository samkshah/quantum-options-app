import process from 'node:process';
import { readBooleanEnv } from './envConfig.js';

const providerDefinitions = (env) => [
  {
    id: 'finnhub',
    name: 'Finnhub',
    category: 'Stock quotes',
    description: 'Quote data for the dashboard; daily history can fall back to Yahoo Finance.',
    envName: 'FINNHUB_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'FINNHUB_ENABLED', true),
    credentialNames: ['FINNHUB_API_KEY'],
    configured: Boolean(env.FINNHUB_API_KEY?.trim()),
    integrated: true,
    warning: 'Free-tier quotas and data entitlements apply. This integration requests stock quotes only, not options chains.'
  },
  {
    id: 'yahooFinance',
    name: 'Yahoo Finance',
    category: 'Stock quotes and history',
    description: 'Public fallback for stock quotes and daily candles; no API key is required.',
    envName: 'YAHOO_FINANCE_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'YAHOO_FINANCE_ENABLED', true),
    credentialNames: [],
    configured: true,
    integrated: true,
    warning: 'Public endpoints may be delayed, rate-limited, or unavailable; treat this as a fallback source.'
  },
  {
    id: 'polygon',
    name: 'Polygon.io / Massive',
    category: 'Stock history',
    description: 'Daily stock candles using a Massive or legacy Polygon API key.',
    envName: 'POLYGON_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'POLYGON_ENABLED', true),
    credentialNames: ['MASSIVE_API_KEY', 'POLYGON_API_KEY'],
    configured: Boolean(env.MASSIVE_API_KEY?.trim() || env.POLYGON_API_KEY?.trim()),
    integrated: true,
    warning: 'Polygon.io was renamed Massive; the same key works across both APIs. Options-chain access still depends on a separate plan entitlement.'
  },
  {
    id: 'optionsDiscovery',
    name: 'Options discovery',
    category: 'Market-cap and option screening',
    description: 'Market-cap ranking and actual option-chain liquidity screening using Massive/Polygon or connected Schwab data.',
    envName: 'OPTIONS_DISCOVERY_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'OPTIONS_DISCOVERY_ENABLED', false),
    credentialNames: ['MASSIVE_API_KEY', 'POLYGON_API_KEY'],
    configured: Boolean(env.MASSIVE_API_KEY?.trim() || env.POLYGON_API_KEY?.trim()),
    integrated: true,
    warning: 'The Massive/Polygon key is shared, but options-chain snapshots require separate plan entitlements and option quotes. Enabling this may consume paid API quota.'
  },
  {
    id: 'gexbot',
    name: 'GEXBot Classic',
    category: 'GEX strategy context',
    description: 'Cached 90-day and 0DTE gamma context for saved watchlist symbols.',
    envName: 'GEXBOT_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'GEXBOT_ENABLED', true),
    credentialNames: ['GEXBOT_API_KEY'],
    configured: Boolean(env.GEXBOT_API_KEY?.trim()),
    integrated: true,
    warning: 'Classic provides heuristic GEX context; it does not supply option contract prices or recommend strikes.'
  },
  {
    id: 'schwab',
    name: 'Charles Schwab',
    category: 'Options chains',
    description: 'OAuth-connected source for option chains, contract quotes, volume, open interest, delta, and implied volatility.',
    envName: 'SCHWAB_ENABLED',
    defaultEnabled: readBooleanEnv(env, 'SCHWAB_ENABLED', false),
    credentialNames: [
      'SCHWAB_CLIENT_ID',
      'SCHWAB_CLIENT_SECRET',
      'SCHWAB_REDIRECT_URI',
      'SCHWAB_TOKEN_ENCRYPTION_KEY'
    ],
    configured: false,
    integrated: true,
    warning: 'Requires an approved Schwab Trader API app and matching callback URL. OAuth tokens are encrypted in PostgreSQL and remain server-side.'
  }
];

export class ProviderSettingsError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'ProviderSettingsError';
    this.statusCode = statusCode;
  }
}

export class ProviderSettingsManager {
  constructor({ repository, env = process.env, marketDataWorker, sectorDiscoveryWorker, gexbotWorker, schwabClient }) {
    this.repository = repository;
    this.env = env;
    this.marketDataWorker = marketDataWorker;
    this.sectorDiscoveryWorker = sectorDiscoveryWorker;
    this.gexbotWorker = gexbotWorker;
    this.schwabClient = schwabClient;
    this.definitions = providerDefinitions(env);
    this.overrides = {};
  }

  async initialize() {
    this.overrides = await this.repository.getProviderSettings();
    await this.schwabClient.getStatus();
    for (const definition of this.definitions) {
      if (definition.integrated) this.apply(definition.id, this.getEnabled(definition));
    }
  }

  getEnabled(definition) {
    return this.overrides[definition.id] ?? definition.defaultEnabled;
  }

  async getSnapshot() {
    this.overrides = await this.repository.getProviderSettings();
    const schwabStatus = await this.schwabClient.getStatus();
    const schwabAvailable = schwabStatus.configured && schwabStatus.connected && this.schwabClient.enabled;
    const optionsDiscoveryConfigured = this.definitions.find((definition) => definition.id === 'optionsDiscovery').configured
      || schwabAvailable;
    return {
      providers: this.definitions.map((definition) => {
        const enabled = this.getEnabled(definition);
        const hasOverride = Object.hasOwn(this.overrides, definition.id);
        const configured = definition.id === 'schwab'
          ? schwabStatus.configured
          : definition.id === 'optionsDiscovery'
            ? optionsDiscoveryConfigured
            : definition.configured;
        const connected = definition.id === 'schwab' ? schwabStatus.connected : undefined;
        const canEnable = definition.integrated && (definition.id === 'schwab'
          ? configured && connected
          : definition.id === 'optionsDiscovery'
            ? optionsDiscoveryConfigured
            : configured);
        return {
          id: definition.id,
          name: definition.name,
          category: definition.category,
          description: definition.description,
          enabled,
          active: definition.id === 'schwab'
            ? enabled && configured && connected
            : definition.integrated && enabled && configured,
          configured,
          connected,
          requiresReconnect: definition.id === 'schwab' ? schwabStatus.requiresReconnect : undefined,
          configuredBy: definition.id === 'schwab'
            ? schwabStatus.configuredBy
            : definition.id === 'optionsDiscovery' && optionsDiscoveryConfigured && !definition.configured
              ? ['Charles Schwab OAuth']
              : definition.credentialNames.filter((name) => Boolean(this.env[name]?.trim())),
          credentialNames: definition.credentialNames,
          missingConfiguration: definition.id === 'schwab' ? schwabStatus.missing : undefined,
          defaultEnabled: definition.defaultEnabled,
          hasOverride,
          configurationSource: !definition.integrated
            ? 'Not available'
            : hasOverride
              ? 'Dashboard override'
              : 'Server environment',
          environmentSetting: definition.envName,
          integrated: definition.integrated,
          canEnable,
          warning: definition.id === 'optionsDiscovery' && configured && !definition.configured
            ? 'Options discovery is using the connected Schwab options-chain provider; market-cap ranking still requires Massive/Polygon data.'
            : definition.warning
        };
      })
    };
  }

  findDefinition(providerId) {
    const definition = this.definitions.find((item) => item.id === providerId);
    if (!definition) throw new ProviderSettingsError('Unknown provider');
    if (!definition.integrated) {
      throw new ProviderSettingsError(`${definition.name} is not integrated yet`, 409);
    }
    return definition;
  }

  apply(providerId, enabled) {
    switch (providerId) {
      case 'finnhub':
        this.marketDataWorker.setProviderEnabled('finnhub', enabled);
        break;
      case 'yahooFinance':
        this.marketDataWorker.setProviderEnabled('yahooFinance', enabled);
        break;
      case 'polygon':
        this.marketDataWorker.setProviderEnabled('polygon', enabled);
        break;
      case 'optionsDiscovery':
        this.sectorDiscoveryWorker.setEnabled(enabled);
        break;
      case 'gexbot':
        this.gexbotWorker.setEnabled(enabled);
        break;
      case 'schwab':
        this.schwabClient.setEnabled(enabled);
        if (enabled) this.sectorDiscoveryWorker.start();
        else if (this.sectorDiscoveryWorker.timer && !this.sectorDiscoveryWorker.apiKey) {
          this.sectorDiscoveryWorker.stop();
        }
        break;
      default:
        throw new ProviderSettingsError('Unknown provider');
    }
  }

  async setEnabled(providerId, enabled) {
    const definition = this.findDefinition(providerId);
    if (typeof enabled !== 'boolean') {
      throw new ProviderSettingsError('enabled must be true or false');
    }
    if (enabled && definition.id === 'schwab') {
      const status = await this.schwabClient.getStatus();
      if (!status.configured) {
        throw new ProviderSettingsError(`Configure ${status.missing.join(', ')} on the backend before enabling ${definition.name}`, 409);
      }
      if (!status.connected) {
        throw new ProviderSettingsError(`Connect and authorize ${definition.name} before enabling it`, 409);
      }
    } else if (enabled && definition.id === 'optionsDiscovery') {
      const status = await this.schwabClient.getStatus();
      if (!definition.configured && !(status.configured && status.connected && this.schwabClient.enabled)) {
        throw new ProviderSettingsError('Configure Massive/Polygon options access or connect Schwab before enabling Options discovery', 409);
      }
    } else if (enabled && !definition.configured) {
      throw new ProviderSettingsError(`Configure ${definition.credentialNames.join(' or ')} on the backend before enabling ${definition.name}`, 409);
    }
    await this.repository.setProviderSetting(providerId, enabled);
    this.overrides[providerId] = enabled;
    this.apply(providerId, enabled);
    return this.getSnapshot();
  }

  async reset(providerId) {
    const definition = this.findDefinition(providerId);
    await this.repository.resetProviderSetting(providerId);
    delete this.overrides[providerId];
    this.apply(providerId, definition.defaultEnabled);
    return this.getSnapshot();
  }
}
