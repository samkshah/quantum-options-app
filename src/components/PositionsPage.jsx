import { useEffect, useRef, useState } from 'react';
import PositionEditor, { PositionCloseForm } from './PositionEditor';
import { positionsService } from '../services/positionsService';

const formatTimestamp = (value) => {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(new Date(value));
};

const formatMoney = (value) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD'
}).format(value);

function PositionCard({ position, onEdit, onClose }) {
  return (
    <article className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-lg font-bold text-slate-100">{position.underlying}</h3>
            <span className={`rounded border px-2 py-0.5 font-mono text-[9px] uppercase ${
              position.status === 'open'
                ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}>
              {position.status}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-300">{position.strategy}</p>
        </div>
        {position.status === 'closed' && (
          <div className="text-right">
            <span className="block text-[9px] font-mono uppercase text-slate-500">Realized P/L · manual fills</span>
            <span className={`font-mono text-sm font-bold ${position.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {formatMoney(position.realizedPnl)}
            </span>
          </div>
        )}
      </div>

      <div className="grid gap-2 text-[10px] text-slate-400 sm:grid-cols-2">
        <p>Opened: {formatTimestamp(position.openedAt)} · Central Time</p>
        {position.closedAt && <p>Closed: {formatTimestamp(position.closedAt)} · Central Time</p>}
      </div>

      <div className="space-y-2">
        {position.legs.map((leg, index) => (
          <div key={leg.id} className="grid gap-1 rounded border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-[1fr_auto]">
            <div className="text-slate-200">
              <span className="text-slate-500">Leg {index + 1} · </span>
              {leg.side === 'buy' ? 'Long' : 'Short'} {leg.optionType} ${leg.strike} · exp {leg.expiration}
              <span className="text-slate-400"> · {leg.contracts} × {leg.multiplier}</span>
            </div>
            <div className="font-mono text-slate-400">
              Entry {formatMoney(leg.entryPrice)}{leg.exitPrice !== null ? ` · Exit ${formatMoney(leg.exitPrice)}` : ''}
            </div>
          </div>
        ))}
      </div>

      {position.notes && <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-400">{position.notes}</p>}

      {position.status === 'open' && (
        <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-3">
          <button type="button" onClick={() => onEdit(position)} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-emerald-700">
            Edit details
          </button>
          <button type="button" onClick={() => onClose(position)} className="rounded bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950">
            Record closing fills
          </button>
        </div>
      )}
    </article>
  );
}

function LoginForm({ busy, error, onSubmit }) {
  const [password, setPassword] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(password);
      }}
      className="mx-auto mt-12 max-w-md space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6"
    >
      <div>
        <h2 className="font-mono text-lg font-bold text-slate-100">Private positions</h2>
        <p className="mt-1 text-xs text-slate-400">Sign in to access your saved trade records.</p>
      </div>
      <label className="block space-y-1 text-[10px] font-mono uppercase text-slate-400">
        Account password
        <input
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100"
        />
      </label>
      {error && <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
      <button type="submit" disabled={busy} className="rounded bg-emerald-500 px-4 py-2.5 font-mono text-xs font-bold text-slate-950 disabled:opacity-50">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

export default function PositionsPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [positions, setPositions] = useState([]);
  const [filter, setFilter] = useState('open');
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [pageError, setPageError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [closing, setClosing] = useState(null);
  const [showEditor, setShowEditor] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const importFileRef = useRef(null);

  useEffect(() => {
    let active = true;
    positionsService.getSession()
      .then((session) => {
        if (active) setAuthenticated(session.authenticated);
      })
      .catch((error) => {
        if (active) setPageError(error.message);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authenticated) return undefined;
    let active = true;
    positionsService.list(filter)
      .then((result) => {
        if (active) {
          setPositions(result.positions);
          setPageError('');
        }
      })
      .catch((error) => {
        if (active) setPageError(error.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [authenticated, filter]);

  const reloadPositions = async () => {
    setLoading(true);
    try {
      const result = await positionsService.list(filter);
      setPositions(result.positions);
      setPageError('');
    } catch (error) {
      setPageError(error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (password) => {
    setBusy(true);
    setAuthError('');
    setPageError('');
    try {
      await positionsService.login(password);
      setAuthenticated(true);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setPageError('');
    try {
      await positionsService.logout();
      setAuthenticated(false);
      setPositions([]);
      setEditing(null);
      setClosing(null);
      setShowEditor(false);
    } catch (error) {
      setPageError(error.message);
    }
  };

  const handleSave = async (position) => {
    setBusy(true);
    setFormError('');
    try {
      if (editing) await positionsService.update(editing.id, position);
      else await positionsService.create(position);
      setEditing(null);
      setShowEditor(false);
      await reloadPositions();
    } catch (error) {
      setFormError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async (details) => {
    setBusy(true);
    setFormError('');
    try {
      await positionsService.close(closing.id, details);
      setClosing(null);
      await reloadPositions();
    } catch (error) {
      setFormError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    setBusy(true);
    setPageError('');
    try {
      const blob = await positionsService.exportCsv();
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `quantum-positions-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
    } catch (error) {
      setPageError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setBusy(true);
    setPageError('');
    setImportMessage('');
    try {
      const result = await positionsService.importCsv(file);
      setImportMessage(`${result.importedCount} positions imported. Existing records were not changed.`);
      if (filter === 'all') await reloadPositions();
      else {
        setLoading(true);
        setFilter('all');
      }
    } catch (error) {
      setPageError(error.message);
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  if (checkingSession) {
    return <main className="mx-auto max-w-5xl px-4 py-12 text-center text-sm text-slate-400">Checking private positions service…</main>;
  }

  if (!authenticated) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8">
        {pageError && <p role="alert" className="mx-auto max-w-md rounded border border-rose-900 bg-rose-950/40 p-3 text-xs text-rose-200">{pageError}</p>}
        <LoginForm busy={busy} error={authError} onSubmit={handleLogin} />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-mono text-2xl font-bold text-slate-100">Positions</h2>
          <p className="mt-1 text-xs text-slate-400">Manual trade records · saved to your private database · no live option quotes connected</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <input
            ref={importFileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleImportFile}
            className="hidden"
          />
          <button type="button" onClick={reloadPositions} disabled={loading} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300 disabled:opacity-50">
            Refresh
          </button>
          <button type="button" onClick={handleExport} disabled={busy} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300 disabled:opacity-50">
            Export CSV
          </button>
          <button type="button" onClick={() => importFileRef.current?.click()} disabled={busy} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300 disabled:opacity-50">
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setClosing(null);
              setFormError('');
              setShowEditor(true);
            }}
            className="rounded bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950"
          >
            Add position
          </button>
          <button type="button" onClick={handleLogout} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300">
            Sign out
          </button>
        </div>
      </div>

      {pageError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-rose-900 bg-rose-950/40 p-3 text-xs text-rose-200">
          <span>{pageError}</span>
          <button type="button" onClick={reloadPositions} className="underline">Retry</button>
        </div>
      )}
      {importMessage && <p role="status" className="rounded border border-emerald-900 bg-emerald-950/30 p-3 text-xs text-emerald-300">{importMessage}</p>}

      {showEditor && (
        <PositionEditor
          key={editing?.id || 'new-position'}
          position={editing}
          error={formError}
          busy={busy}
          onCancel={() => { setShowEditor(false); setEditing(null); setFormError(''); }}
          onSave={handleSave}
        />
      )}

      {closing && (
        <PositionCloseForm
          key={closing.id}
          position={closing}
          error={formError}
          busy={busy}
          onCancel={() => { setClosing(null); setFormError(''); }}
          onSave={handleClose}
        />
      )}

      <div role="group" aria-label="Filter positions" className="flex gap-2 border-b border-slate-800 pb-3">
        {['open', 'closed', 'all'].map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={filter === status}
            onClick={() => {
              setLoading(true);
              setFilter(status);
            }}
            className={`rounded px-3 py-2 text-xs font-mono capitalize ${
              filter === status ? 'bg-emerald-950/50 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-8 text-center text-sm text-slate-400">Loading saved positions…</p>
      ) : positions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/50 px-4 py-12 text-center">
          <h3 className="font-mono text-sm font-bold text-slate-200">No {filter === 'all' ? '' : `${filter} `}positions</h3>
          <p className="mt-2 text-xs text-slate-400">Add an existing trade with its actual option-leg fills to start its record.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {positions.map((position) => (
            <PositionCard
              key={position.id}
              position={position}
              onEdit={(selected) => {
                setClosing(null);
                setFormError('');
                setEditing(selected);
                setShowEditor(true);
              }}
              onClose={(selected) => {
                setShowEditor(false);
                setEditing(null);
                setFormError('');
                setClosing(selected);
              }}
            />
          ))}
        </div>
      )}
    </main>
  );
}
