import { useEffect, useState } from 'react';
import { apiService } from '../services/apiService';
import { positionsService } from '../services/positionsService';

const StatusBadge = ({ provider }) => {
  const isSchwab = provider.id === 'schwab';
  const label = isSchwab
    ? !provider.configured
      ? 'Needs OAuth setup'
      : provider.connected
        ? provider.active ? 'Enabled' : 'Connected'
        : provider.requiresReconnect ? 'Reconnect required' : 'Not connected'
    : !provider.integrated
      ? 'Coming soon'
      : !provider.configured
        ? 'Needs server key'
        : provider.active
          ? 'Enabled'
          : 'Disabled';
  const style = provider.active
    ? 'border-emerald-900 bg-emerald-950/40 text-emerald-300'
    : isSchwab && provider.connected
      ? 'border-cyan-900 bg-cyan-950/40 text-cyan-300'
      : !provider.configured
        ? 'border-amber-900 bg-amber-950/40 text-amber-300'
        : 'border-slate-700 bg-slate-900 text-slate-400';

  return <span className={`rounded-full border px-2 py-1 font-mono text-[9px] uppercase tracking-wide ${style}`}>{label}</span>;
};

export default function ProviderSettingsPage() {
  const [providers, setProviders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [password, setPassword] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [savingProvider, setSavingProvider] = useState('');
  const [isConnectingSchwab, setIsConnectingSchwab] = useState(false);
  const [error, setError] = useState(() => (
    new URLSearchParams(window.location.search).get('schwab') === 'error'
      ? 'Schwab authorization did not complete. Check the Schwab app callback URL and try again.'
      : ''
  ));
  const [success, setSuccess] = useState(() => (
    new URLSearchParams(window.location.search).get('schwab') === 'connected'
      ? 'Schwab authorization completed. Enable the provider switch to use Schwab option chains.'
      : ''
  ));

  useEffect(() => {
    const url = new URL(window.location.href);
    const callbackResult = url.searchParams.get('schwab');
    if (callbackResult) {
      url.searchParams.delete('schwab');
      url.searchParams.delete('page');
      window.history.replaceState(null, '', `${url.pathname}${url.hash}`);
    }

    let cancelled = false;
    Promise.all([apiService.fetchProviderSettings(), positionsService.getSession()])
      .then(([settings, session]) => {
        if (cancelled) return;
        setProviders(settings.providers || []);
        setIsAuthenticated(Boolean(session.authenticated));
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(loadError.message || 'Provider settings could not be loaded.');
      })
      .finally(() => {
        if (cancelled) return;
        setIsLoading(false);
        setAuthChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const connectSchwab = async () => {
    setIsConnectingSchwab(true);
    setError('');
    setSuccess('');
    try {
      const { authorizationUrl } = await apiService.connectSchwab();
      window.location.assign(authorizationUrl);
    } catch (connectError) {
      if (connectError.message?.includes('Sign in')) setIsAuthenticated(false);
      setError(connectError.message || 'Could not start Schwab authorization.');
      setIsConnectingSchwab(false);
    }
  };

  const disconnectSchwab = async () => {
    setSavingProvider('schwab');
    setError('');
    setSuccess('');
    try {
      await apiService.disconnectSchwab();
      const settings = await apiService.fetchProviderSettings();
      setProviders(settings.providers || []);
      setSuccess('Schwab has been disconnected and its stored tokens were removed.');
    } catch (disconnectError) {
      if (disconnectError.message?.includes('Sign in')) setIsAuthenticated(false);
      setError(disconnectError.message || 'Could not disconnect Schwab.');
    } finally {
      setSavingProvider('');
    }
  };

  const signIn = async (event) => {
    event.preventDefault();
    setIsSigningIn(true);
    setError('');
    setSuccess('');
    try {
      await positionsService.login(password);
      setPassword('');
      setIsAuthenticated(true);
      setSuccess('Signed in. Provider settings can now be changed.');
    } catch (loginError) {
      setError(loginError.message || 'Sign-in failed.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const saveSetting = async (provider, enabled) => {
    setSavingProvider(provider.id);
    setError('');
    setSuccess('');
    try {
      const settings = await apiService.setProviderEnabled(provider.id, enabled);
      setProviders(settings.providers || []);
      setSuccess(`${provider.name} ${enabled ? 'enabled' : 'disabled'}. New backend requests will use this setting.`);
    } catch (saveError) {
      if (saveError.message?.includes('Sign in')) setIsAuthenticated(false);
      setError(saveError.message || `Could not update ${provider.name}.`);
    } finally {
      setSavingProvider('');
    }
  };

  const resetSetting = async (provider) => {
    setSavingProvider(provider.id);
    setError('');
    setSuccess('');
    try {
      const settings = await apiService.resetProviderSetting(provider.id);
      setProviders(settings.providers || []);
      setSuccess(`${provider.name} now follows its server environment default.`);
    } catch (resetError) {
      if (resetError.message?.includes('Sign in')) setIsAuthenticated(false);
      setError(resetError.message || `Could not reset ${provider.name}.`);
    } finally {
      setSavingProvider('');
    }
  };

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header className="space-y-2">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-400">Backend controls</p>
        <h2 className="font-mono text-2xl font-bold text-slate-100">Data Providers</h2>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-400">
          Control which configured sources the backend may use. Switches are saved in PostgreSQL and take effect without
          rebuilding the app. Provider credentials and OAuth tokens stay on the server and are never shown here.
        </p>
      </header>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-300">How configuration works</h3>
        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-400">
          <li>Server environment values are the defaults. Dashboard changes create a persistent override.</li>
          <li>Use <b className="text-slate-200">Use server default</b> to remove an override and pick up the current code/environment default.</li>
          <li>Finnhub's free-tier quotas and data entitlements apply; this integration is for stock quotes, not options-chain data.</li>
          <li>Massive is the new name for Polygon.io; one API key works for both stock history and options requests, but options-plan access is a separate entitlement.</li>
          <li>Provider status confirms server configuration and OAuth connection; market-data access still depends on Schwab approval and account entitlements.</li>
        </ul>
      </section>

      {authChecked && !isAuthenticated && (
        <form onSubmit={signIn} className="flex flex-col gap-3 rounded-xl border border-amber-900/70 bg-amber-950/20 p-4 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="provider-settings-password" className="block font-mono text-xs font-bold text-amber-200">
              Sign in to manage providers
            </label>
            <p className="mt-1 text-[10px] text-slate-400">Use the same app password as the private Positions page.</p>
            <input
              id="provider-settings-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-2 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={isSigningIn || !password}
            className="rounded bg-emerald-500 px-4 py-2 font-mono text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSigningIn ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      )}

      {error && <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">{error}</p>}
      {success && <p role="status" className="rounded border border-emerald-900 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">{success}</p>}

      {isLoading ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-center text-sm text-slate-400">Loading provider settings…</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {providers.map((provider) => {
            const isSaving = savingProvider === provider.id;
            const switchDisabled = !isAuthenticated
              || isSaving
              || !provider.integrated
              || (!provider.enabled && !provider.canEnable);
            return (
              <article key={provider.id} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500">{provider.category}</p>
                    <h3 className="mt-1 font-mono text-base font-bold text-slate-100">{provider.name}</h3>
                  </div>
                  <StatusBadge provider={provider} />
                </div>

                <p className="min-h-10 text-xs leading-relaxed text-slate-400">{provider.description}</p>

                <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[10px] text-slate-400">
                  {provider.id === 'schwab' ? (
                    <>
                      <p>
                        Server OAuth configuration: {provider.configured
                          ? <span className="text-emerald-300">configured ({provider.configuredBy.join(', ')})</span>
                          : <span className="text-amber-300">incomplete ({provider.missingConfiguration?.join(', ') || provider.credentialNames.join(', ')})</span>}
                      </p>
                      <p>
                        Account connection: <span className={provider.connected ? 'text-emerald-300' : 'text-slate-300'}>
                          {provider.connected ? 'authorized' : provider.requiresReconnect ? 'reauthorization required' : 'not connected'}
                        </span>
                      </p>
                    </>
                  ) : !provider.integrated ? (
                    <p>Integration is not implemented yet.</p>
                  ) : provider.credentialNames.length > 0 ? (
                    <p>
                      Server key: {provider.configured
                        ? <span className="text-emerald-300">configured ({provider.configuredBy.join(', ')})</span>
                        : <span className="text-amber-300">not found ({provider.credentialNames.join(' or ')})</span>}
                    </p>
                  ) : <p>No API key required for this provider.</p>}
                  <p>
                    Default: <span className="text-slate-300">{provider.defaultEnabled ? 'Enabled' : 'Disabled'}</span>
                    {' · '}Current source: <span className="text-slate-300">{provider.configurationSource}</span>
                    {provider.environmentSetting && <> · <code>{provider.environmentSetting}</code></>}
                  </p>
                </div>

                <p className="text-[10px] leading-relaxed text-amber-200/80">{provider.warning}</p>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
                  <button
                    type="button"
                    role="switch"
                    aria-label={`Enable ${provider.name}`}
                    aria-checked={provider.enabled}
                    disabled={switchDisabled}
                    onClick={() => saveSetting(provider, !provider.enabled)}
                    className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      provider.enabled ? 'border-emerald-500 bg-emerald-600' : 'border-slate-600 bg-slate-800'
                    }`}
                  >
                    <span className={`inline-block h-5 w-5 rounded-full bg-white transition-transform ${provider.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                  <div className="ml-auto flex items-center gap-2">
                    {provider.hasOverride && (
                      <button
                        type="button"
                        disabled={!isAuthenticated || isSaving}
                        onClick={() => resetSetting(provider)}
                        className="rounded border border-slate-700 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Use server default
                      </button>
                    )}
                    <span className="font-mono text-[10px] text-slate-500">
                      {isSaving ? 'Saving…' : provider.enabled ? 'On' : 'Off'}
                    </span>
                  </div>
                </div>
                {provider.id === 'schwab' && (
                  <div className="flex flex-wrap gap-2">
                    {!provider.connected && (
                      <button
                        type="button"
                        disabled={!isAuthenticated || !provider.configured || isConnectingSchwab || isSaving}
                        onClick={connectSchwab}
                        className="rounded border border-cyan-800 px-3 py-2 font-mono text-[10px] text-cyan-200 hover:bg-cyan-950/40 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isConnectingSchwab ? 'Opening Schwab…' : provider.requiresReconnect ? 'Reconnect Schwab' : 'Connect Schwab account'}
                      </button>
                    )}
                    {(provider.connected || provider.requiresReconnect) && (
                      <button
                        type="button"
                        disabled={!isAuthenticated || isSaving}
                        onClick={disconnectSchwab}
                        className="rounded border border-rose-900 px-3 py-2 font-mono text-[10px] text-rose-200 hover:bg-rose-950/40 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Disconnect Schwab
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-slate-500">
        Schwab OAuth credentials and tokens are backend-only. The Schwab provider switch controls use of its option-chain data;
        Options discovery uses Schwab as a fallback when Massive/Polygon option data is unavailable.
      </p>
    </main>
  );
}
