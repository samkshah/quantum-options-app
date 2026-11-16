import { useState } from 'react';

const fieldClass = 'w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-100';
const labelClass = 'block space-y-1 text-[10px] font-mono uppercase text-slate-400';

const toLocalDateTime = (value) => {
  const date = value ? new Date(value) : new Date();
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
};

const createEmptyLeg = (side = 'sell') => ({
  key: crypto.randomUUID(),
  optionType: 'put',
  side,
  strike: '',
  expiration: '',
  contracts: '1',
  multiplier: '100',
  entryPrice: '',
  entryFees: '0'
});

const toFormLeg = (leg) => ({
  key: leg.id || crypto.randomUUID(),
  optionType: leg.optionType,
  side: leg.side,
  strike: String(leg.strike),
  expiration: leg.expiration,
  contracts: String(leg.contracts),
  multiplier: String(leg.multiplier),
  entryPrice: String(leg.entryPrice),
  entryFees: String(leg.entryFees)
});

export default function PositionEditor({ position, error, busy, onCancel, onSave }) {
  const [underlying, setUnderlying] = useState(() => position?.underlying || '');
  const [strategy, setStrategy] = useState(() => position?.strategy || 'Bull Put Spread');
  const [openedAt, setOpenedAt] = useState(() => toLocalDateTime(position?.openedAt));
  const [notes, setNotes] = useState(() => position?.notes || '');
  const [legs, setLegs] = useState(() => position?.legs.map(toFormLeg) || [createEmptyLeg('sell'), createEmptyLeg('buy')]);

  const updateLeg = (key, field, value) => {
    setLegs((current) => current.map((leg) => (leg.key === key ? { ...leg, [field]: value } : leg)));
  };

  const submit = (event) => {
    event.preventDefault();
    onSave({
      underlying: underlying.trim().toUpperCase(),
      strategy: strategy.trim(),
      openedAt: new Date(openedAt).toISOString(),
      notes: notes.trim(),
      legs: legs.map((leg) => ({
        optionType: leg.optionType,
        side: leg.side,
        strike: Number(leg.strike),
        expiration: leg.expiration,
        contracts: Number(leg.contracts),
        multiplier: Number(leg.multiplier),
        entryPrice: Number(leg.entryPrice),
        entryFees: Number(leg.entryFees || 0)
      }))
    });
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-xl border border-slate-700 bg-slate-900 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-mono text-lg font-bold text-slate-100">{position ? 'Edit open position' : 'Add position'}</h2>
          <p className="mt-1 text-xs text-slate-400">Enter your actual fills. These are stored in your private account.</p>
        </div>
        <button type="button" onClick={onCancel} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300">
          Cancel
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          Ticker
          <input required maxLength={20} value={underlying} onChange={(event) => setUnderlying(event.target.value)} className={fieldClass} placeholder="e.g. MU" />
        </label>
        <label className={labelClass}>
          Strategy
          <input required maxLength={80} value={strategy} onChange={(event) => setStrategy(event.target.value)} className={fieldClass} placeholder="e.g. Bull Put Spread" />
        </label>
        <label className={labelClass}>
          Opened at
          <input required type="datetime-local" value={openedAt} onChange={(event) => setOpenedAt(event.target.value)} className={fieldClass} />
        </label>
        <label className={labelClass}>
          Notes
          <input maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} className={fieldClass} placeholder="Optional trade thesis or context" />
        </label>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-mono text-xs font-bold uppercase text-emerald-400">Option legs and entry fills</h3>
          <button
            type="button"
            disabled={legs.length >= 12}
            onClick={() => setLegs((current) => [...current, createEmptyLeg()])}
            className="rounded border border-slate-700 px-2 py-1.5 text-[10px] text-slate-300 disabled:opacity-40"
          >
            Add leg
          </button>
        </div>

        {legs.map((leg, index) => (
          <fieldset key={leg.key} className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between">
              <legend className="font-mono text-[10px] font-bold uppercase text-slate-400">Leg {index + 1}</legend>
              {legs.length > 1 && (
                <button type="button" onClick={() => setLegs((current) => current.filter((item) => item.key !== leg.key))} className="text-[10px] text-rose-300">
                  Remove
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className={labelClass}>
                Option
                <select value={leg.optionType} onChange={(event) => updateLeg(leg.key, 'optionType', event.target.value)} className={fieldClass}>
                  <option value="put">Put</option>
                  <option value="call">Call</option>
                </select>
              </label>
              <label className={labelClass}>
                Position side
                <select value={leg.side} onChange={(event) => updateLeg(leg.key, 'side', event.target.value)} className={fieldClass}>
                  <option value="sell">Sell / short</option>
                  <option value="buy">Buy / long</option>
                </select>
              </label>
              <label className={labelClass}>
                Strike
                <input required type="number" min="0.01" step="0.01" value={leg.strike} onChange={(event) => updateLeg(leg.key, 'strike', event.target.value)} className={fieldClass} />
              </label>
              <label className={labelClass}>
                Expiration
                <input required type="date" value={leg.expiration} onChange={(event) => updateLeg(leg.key, 'expiration', event.target.value)} className={fieldClass} />
              </label>
              <label className={labelClass}>
                Contracts
                <input required type="number" min="1" step="1" value={leg.contracts} onChange={(event) => updateLeg(leg.key, 'contracts', event.target.value)} className={fieldClass} />
              </label>
              <label className={labelClass}>
                Multiplier
                <input required type="number" min="1" step="1" value={leg.multiplier} onChange={(event) => updateLeg(leg.key, 'multiplier', event.target.value)} className={fieldClass} />
              </label>
              <label className={labelClass}>
                Entry fill / share
                <input required type="number" min="0" step="0.01" value={leg.entryPrice} onChange={(event) => updateLeg(leg.key, 'entryPrice', event.target.value)} className={fieldClass} />
              </label>
              <label className={labelClass}>
                Entry fees (leg total)
                <input required type="number" min="0" step="0.01" value={leg.entryFees} onChange={(event) => updateLeg(leg.key, 'entryFees', event.target.value)} className={fieldClass} />
              </label>
            </div>
          </fieldset>
        ))}
      </div>

      {error && <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
      <button type="submit" disabled={busy} className="rounded bg-emerald-500 px-4 py-2.5 font-mono text-xs font-bold text-slate-950 disabled:opacity-50">
        {busy ? 'Saving…' : position ? 'Save changes' : 'Save position'}
      </button>
    </form>
  );
}

export function PositionCloseForm({ position, error, busy, onCancel, onSave }) {
  const [closedAt, setClosedAt] = useState(() => toLocalDateTime());
  const [legs, setLegs] = useState(() => position.legs.map((leg) => ({
      id: leg.id,
      optionType: leg.optionType,
      side: leg.side,
      strike: leg.strike,
      expiration: leg.expiration,
      contracts: leg.contracts,
      multiplier: leg.multiplier,
      exitPrice: '',
      exitFees: '0'
    })));

  const updateLeg = (id, field, value) => {
    setLegs((current) => current.map((leg) => (leg.id === id ? { ...leg, [field]: value } : leg)));
  };

  const submit = (event) => {
    event.preventDefault();
    onSave({
      closedAt: new Date(closedAt).toISOString(),
      legs: legs.map((leg) => ({
        id: leg.id,
        exitPrice: Number(leg.exitPrice),
        exitFees: Number(leg.exitFees || 0)
      }))
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-amber-800/60 bg-slate-900 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-mono text-lg font-bold text-slate-100">Record closing fills · {position.underlying}</h2>
          <p className="mt-1 text-xs text-slate-400">Enter the actual closing fill for every leg. This marks the entire position closed.</p>
        </div>
        <button type="button" onClick={onCancel} className="rounded border border-slate-700 px-3 py-2 text-xs text-slate-300">
          Cancel
        </button>
      </div>
      <label className={`${labelClass} max-w-xs`}>
        Closed at
        <input required type="datetime-local" value={closedAt} onChange={(event) => setClosedAt(event.target.value)} className={fieldClass} />
      </label>
      <div className="space-y-2">
        {legs.map((leg) => (
          <div key={leg.id} className="grid grid-cols-2 items-end gap-2 rounded border border-slate-800 p-3 sm:grid-cols-4">
            <div className="col-span-2 text-xs text-slate-300 sm:col-span-2">
              {leg.side === 'buy' ? 'Long' : 'Short'} {leg.optionType} · ${leg.strike} · {leg.expiration} · {leg.contracts} contract(s)
            </div>
            <label className={labelClass}>
              Exit fill / share
              <input required type="number" min="0" step="0.01" value={leg.exitPrice} onChange={(event) => updateLeg(leg.id, 'exitPrice', event.target.value)} className={fieldClass} />
            </label>
            <label className={labelClass}>
              Exit fees (leg total)
              <input required type="number" min="0" step="0.01" value={leg.exitFees} onChange={(event) => updateLeg(leg.id, 'exitFees', event.target.value)} className={fieldClass} />
            </label>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="rounded border border-rose-900 bg-rose-950/40 p-3 text-xs text-rose-200">{error}</p>}
      <button type="submit" disabled={busy} className="rounded bg-amber-400 px-4 py-2.5 font-mono text-xs font-bold text-slate-950 disabled:opacity-50">
        {busy ? 'Saving…' : 'Save closing fills'}
      </button>
    </form>
  );
}
