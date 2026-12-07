import React, { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  BusOperator,
  CommissionOverride,
  RouteFare,
  RouteFares,
  UserSettings,
} from '../types/ledger';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: UserSettings;
  operators: BusOperator[];
  overrides: CommissionOverride[];
  onToggleMonthlySummary: (enabled: boolean) => Promise<void>;
  onUpdateOperatorCommission: (op: BusOperator, rate: number) => Promise<void>;
  onAddOperator: (name: string, defaultCommission: number) => Promise<void>;
  onAddCoach: (operatorName: string, coach: string) => Promise<void>;
  onSaveOverride: (
    overrideId: string | null,
    operatorName: string,
    coachNumber: string,
    rate: number,
  ) => Promise<void>;
  onDeleteOverride: (overrideId: string) => Promise<void>;
  onAddPlace: (place: string) => Promise<void>;
  onRemovePlace: (place: string) => Promise<void>;
  onSaveRouteFares: (routeFares: RouteFares) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  operators,
  overrides,
  onToggleMonthlySummary,
  onUpdateOperatorCommission,
  onAddOperator,
  onAddCoach,
  onSaveOverride,
  onDeleteOverride,
  onAddPlace,
  onRemovePlace,
  onSaveRouteFares,
}) => {
  const [newOpName, setNewOpName] = useState('');
  const [newOpRate, setNewOpRate] = useState('50');

  const [newOvrOp, setNewOvrOp] = useState(operators[0]?.name || 'Lal Sabuj');
  const [newOvrCoach, setNewOvrCoach] = useState('');
  const [newOvrRate, setNewOvrRate] = useState('100');

  const [newCoachOp, setNewCoachOp] = useState(operators[0]?.name || 'Ena');
  const [newCoachNum, setNewCoachNum] = useState('');

  const [newPlace, setNewPlace] = useState('');
  const [routeOperator, setRouteOperator] = useState(operators[0]?.name || '');
  const [routeCoach, setRouteCoach] = useState('');
  const [newRouteCoach, setNewRouteCoach] = useState('');
  const [copyFromCoach, setCopyFromCoach] = useState('');
  const [newDestination, setNewDestination] = useState('');
  const [newFare, setNewFare] = useState('');

  const routeCoaches = Object.keys(settings.routeFares[routeOperator] ?? {});
  const coachFares = settings.routeFares[routeOperator]?.[routeCoach] ?? [];

  useEffect(() => {
    const operator = operators.find((op) => op.name === routeOperator) ?? operators[0];
    if (!operator) return;
    if (operator.name !== routeOperator) setRouteOperator(operator.name);
    const savedRouteCoaches = Object.keys(settings.routeFares[operator.name] ?? {});
    if (!savedRouteCoaches.includes(routeCoach)) {
      setRouteCoach(savedRouteCoaches[0] ?? '');
    }
  }, [operators, routeOperator, settings.routeFares]);

  const saveCoachFares = (coach: string, fares: RouteFare[]) => {
    void onSaveRouteFares({
      ...settings.routeFares,
      [routeOperator]: {
        ...settings.routeFares[routeOperator],
        [coach]: fares,
      },
    });
  };

  const addRouteCoach = () => {
    const coach = newRouteCoach.trim();
    if (!coach || routeCoaches.some((saved) => saved.toLowerCase() === coach.toLowerCase())) return;
    void onSaveRouteFares({
      ...settings.routeFares,
      [routeOperator]: {
        ...settings.routeFares[routeOperator],
        [coach]: [],
      },
    });
    setRouteCoach(coach);
    setNewRouteCoach('');
  };

  const deleteRouteCoach = (coach: string) => {
    const remaining = { ...(settings.routeFares[routeOperator] ?? {}) };
    delete remaining[coach];
    void onSaveRouteFares({
      ...settings.routeFares,
      [routeOperator]: remaining,
    });
    setRouteCoach(Object.keys(remaining)[0] ?? '');
    if (copyFromCoach === coach) setCopyFromCoach('');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-end md:items-start justify-center p-0 md:p-4 overflow-y-auto">
      <div className="bg-white border border-slate-300 rounded-t-3xl md:rounded-sm shadow-xl w-full max-w-3xl md:my-6 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-4 py-3 bg-slate-100 border-b border-slate-300 flex items-center justify-between shrink-0">
          <h2 className="text-base font-bold text-slate-900">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-slate-900 rounded-full cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 md:p-5 space-y-5 text-sm overflow-y-auto flex-1">
          {/* 1. Monthly Summary Toggle */}
          <div className="border border-slate-300 rounded-xl md:rounded-sm p-4 flex items-center justify-between gap-4 bg-slate-50">
            <div>
              <div className="font-semibold text-slate-900">Show monthly summary</div>
              <div className="text-xs text-slate-600 mt-0.5">
                Off by default. Turn on to view monthly totals, expenses, commission, and per-operator breakdown.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 min-h-[44px]">
              <input
                type="checkbox"
                checked={settings.showMonthlySummary}
                onChange={(e) => void onToggleMonthlySummary(e.target.checked)}
                className="w-6 h-6 md:w-5 md:h-5 accent-emerald-700 cursor-pointer"
              />
              <span className="font-semibold text-slate-800 w-8">
                {settings.showMonthlySummary ? 'ON' : 'OFF'}
              </span>
            </label>
          </div>

          {/* 2. Operator Commission Rates */}
          <div className="border border-slate-300 rounded-xl md:rounded-sm overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-300 font-semibold text-slate-900">
              Commission Rates (Per Ticket Sold)
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200 bg-white">
              {operators.map((op) => (
                <div key={op.id} className="p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-slate-950">{op.name}</div>
                    <div className="text-xs text-slate-600">{op.coaches.length} coaches</div>
                  </div>
                  <div className="w-28">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      defaultValue={op.defaultCommission}
                      onBlur={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        if (val !== op.defaultCommission) {
                          void onUpdateOperatorCommission(op, val);
                        }
                      }}
                      className="w-full min-h-[44px] px-3 py-1.5 text-base font-bold text-right font-mono-num border border-slate-300 rounded-xl focus:border-emerald-600 outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <table className="hidden md:table w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  <th className="px-3 py-2 border-r border-slate-200">Operator</th>
                  <th className="px-3 py-2 border-r border-slate-200">Saved Coaches</th>
                  <th className="px-3 py-2 w-40">Default Rate (৳/ticket)</th>
                </tr>
              </thead>
              <tbody>
                {operators.map((op) => (
                  <tr key={op.id} className="border-b border-slate-200">
                    <td className="px-3 py-2 font-medium text-slate-900 border-r border-slate-200">
                      {op.name}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600 border-r border-slate-200">
                      {op.coaches.length} coaches
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={0}
                        defaultValue={op.defaultCommission}
                        onBlur={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          if (val !== op.defaultCommission) {
                            void onUpdateOperatorCommission(op, val);
                          }
                        }}
                        className="w-full px-2 py-1 text-right font-mono-num border border-slate-300 rounded-sm focus:border-emerald-600 outline-none"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Add new operator */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newOpName}
                onChange={(e) => setNewOpName(e.target.value)}
                placeholder="New operator name"
                className="flex-1 min-w-[160px] min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 text-base md:text-sm border border-slate-300 rounded-xl md:rounded-sm bg-white outline-none focus:border-emerald-600"
              />
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={newOpRate}
                onChange={(e) => setNewOpRate(e.target.value)}
                placeholder="Rate (৳)"
                className="w-28 min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 text-base md:text-sm font-mono-num border border-slate-300 rounded-xl md:rounded-sm bg-white outline-none focus:border-emerald-600"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newOpName.trim()) return;
                  await onAddOperator(newOpName.trim(), Math.max(0, Number(newOpRate) || 0));
                  setNewOpName('');
                }}
                className="min-h-[44px] md:min-h-0 px-4 py-2 md:px-3 md:py-1.5 bg-emerald-700 text-white text-sm md:text-xs font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4 md:w-3.5 md:h-3.5" /> Add Operator
              </button>
            </div>
          </div>

          {/* 3. Coach-Specific Commission Overrides */}
          <div className="border border-slate-300 rounded-xl md:rounded-sm overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-300 font-semibold text-slate-900">
              Special Coach Commission Overrides
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200 bg-white">
              {overrides.map((ovr) => (
                <div key={ovr.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-950 truncate">{ovr.operatorName}</div>
                    <div className="text-xs font-mono-num text-slate-600">{ovr.coachNumber}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      defaultValue={ovr.rate}
                      onBlur={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        if (val !== ovr.rate) {
                          void onSaveOverride(ovr.id, ovr.operatorName, ovr.coachNumber, val);
                        }
                      }}
                      className="w-24 min-h-[44px] px-2.5 py-1.5 text-base font-bold text-right font-mono-num border border-slate-300 rounded-xl focus:border-emerald-600 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void onDeleteOverride(ovr.id)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-red-600 hover:bg-red-50 rounded-xl cursor-pointer"
                      title="Remove override"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <table className="hidden md:table w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  <th className="px-3 py-2 border-r border-slate-200">Operator</th>
                  <th className="px-3 py-2 border-r border-slate-200">Coach Number</th>
                  <th className="px-3 py-2 border-r border-slate-200 w-36">Rate (৳/ticket)</th>
                  <th className="px-2 py-2 w-12"></th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((ovr) => (
                  <tr key={ovr.id} className="border-b border-slate-200">
                    <td className="px-3 py-2 border-r border-slate-200">{ovr.operatorName}</td>
                    <td className="px-3 py-2 font-mono-num border-r border-slate-200">{ovr.coachNumber}</td>
                    <td className="p-1.5 border-r border-slate-200">
                      <input
                        type="number"
                        min={0}
                        defaultValue={ovr.rate}
                        onBlur={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          if (val !== ovr.rate) {
                            void onSaveOverride(ovr.id, ovr.operatorName, ovr.coachNumber, val);
                          }
                        }}
                        className="w-full px-2 py-1 text-right font-mono-num border border-slate-300 rounded-sm focus:border-emerald-600 outline-none"
                      />
                    </td>
                    <td className="px-2 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => void onDeleteOverride(ovr.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Remove override"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
              <select
                value={newOvrOp}
                onChange={(e) => setNewOvrOp(e.target.value)}
                className="min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 text-base md:text-sm border border-slate-300 rounded-xl md:rounded-sm bg-white outline-none"
              >
                {operators.map((op) => (
                  <option key={op.id} value={op.name}>
                    {op.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newOvrCoach}
                onChange={(e) => setNewOvrCoach(e.target.value)}
                placeholder="Coach (e.g. 205 CTG)"
                className="flex-1 min-w-[140px] min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 text-base md:text-sm border border-slate-300 rounded-xl md:rounded-sm bg-white outline-none"
              />
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={newOvrRate}
                onChange={(e) => setNewOvrRate(e.target.value)}
                placeholder="Rate"
                className="w-24 min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 text-base md:text-sm font-mono-num border border-slate-300 rounded-xl md:rounded-sm bg-white outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newOvrCoach.trim()) return;
                  await onSaveOverride(
                    null,
                    newOvrOp,
                    newOvrCoach.trim(),
                    Math.max(0, Number(newOvrRate) || 0),
                  );
                  setNewOvrCoach('');
                }}
                className="min-h-[44px] md:min-h-0 px-4 py-2 md:px-3 md:py-1.5 bg-slate-800 text-white text-sm md:text-xs font-semibold rounded-xl md:rounded-sm hover:bg-slate-900 cursor-pointer"
              >
                Save Override
              </button>
            </div>
          </div>

          {/* 4. Route Fares */}
          <div className="border border-slate-300 rounded-xl md:rounded-sm overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-300 font-semibold text-slate-900">
              Route Fares (Per Ticket Price)
            </div>
            <div className="p-3 bg-white space-y-3">
              <label className="block max-w-sm space-y-1">
                <span className="block text-xs font-semibold text-slate-700">Operator</span>
                <select
                  value={routeOperator}
                  onChange={(e) => {
                    setRouteOperator(e.target.value);
                    setRouteCoach('');
                    setCopyFromCoach('');
                    setNewRouteCoach('');
                  }}
                  className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                >
                  {operators.map((op) => (
                    <option key={op.id} value={op.name}>{op.name}</option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[160px] space-y-1">
                  <span className="block text-xs font-semibold text-slate-700">Add a Route Fare Coach</span>
                  <input
                    type="text"
                    value={newRouteCoach}
                    onChange={(e) => setNewRouteCoach(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addRouteCoach();
                      }
                    }}
                    placeholder="Coach number"
                    className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                  />
                </label>
                <button
                  type="button"
                  disabled={!newRouteCoach.trim()}
                  onClick={addRouteCoach}
                  className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="inline w-4 h-4 mr-1" /> Add Coach
                </button>
              </div>
              <label className="flex-1 min-w-[160px] space-y-1">
                <span className="block text-xs font-semibold text-slate-700">Coach Number</span>
                <select
                  value={routeCoach}
                  onChange={(e) => setRouteCoach(e.target.value)}
                  disabled={routeCoaches.length === 0}
                  className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white disabled:bg-slate-100"
                >
                  {routeCoaches.length === 0 && <option value="">Add a route fare coach first</option>}
                  {routeCoaches.map((coach) => <option key={coach} value={coach}>{coach}</option>)}
                </select>
              </label>
              {routeCoach && (
                <button
                  type="button"
                  onClick={() => deleteRouteCoach(routeCoach)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-xl md:rounded-sm hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="inline w-3.5 h-3.5 mr-1" /> Delete Coach
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] border-collapse text-left">
                <thead>
                  <tr className="bg-slate-50 border-y border-slate-200 text-xs font-semibold text-slate-700">
                    <th className="px-3 py-2">Destination (To)</th>
                    <th className="px-3 py-2 w-40">Fare (৳/ticket)</th>
                    <th className="px-2 py-2 w-12"></th>
                  </tr>
                </thead>
                <tbody>
                  {coachFares.map((item) => (
                    <tr key={item.destination} className="border-b border-slate-200">
                      <td className="px-3 py-1.5">{item.destination}</td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          defaultValue={item.fare}
                          aria-label={`Fare for ${item.destination}`}
                          onBlur={(e) => {
                            const fare = Number(e.target.value);
                            if (!Number.isFinite(fare) || fare < 0 || fare === item.fare) return;
                            saveCoachFares(
                              routeCoach,
                              coachFares.map((entry) =>
                                entry.destination === item.destination ? { ...entry, fare } : entry,
                              ),
                            );
                          }}
                          className="w-full min-h-[40px] px-2 py-1 text-right font-mono-num border border-slate-300 rounded-sm focus:border-emerald-600 outline-none"
                        />
                      </td>
                      <td className="px-2 py-1 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            saveCoachFares(
                              routeCoach,
                              coachFares.filter((entry) => entry.destination !== item.destination),
                            )
                          }
                          aria-label={`Delete ${item.destination} fare`}
                          title="Delete destination"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {coachFares.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-3 py-4 text-center text-xs text-slate-500">
                        No fares saved for this coach yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-end gap-2">
              <label className="flex-1 min-w-[150px] space-y-1">
                <span className="block text-xs font-semibold text-slate-700">New destination</span>
                <input
                  type="text"
                  value={newDestination}
                  onChange={(e) => setNewDestination(e.target.value)}
                  placeholder="Destination name"
                  className="w-full min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                />
              </label>
              <label className="w-32 space-y-1">
                <span className="block text-xs font-semibold text-slate-700">Fare (৳)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={newFare}
                  onChange={(e) => setNewFare(e.target.value)}
                  placeholder="Fare"
                  className="w-full min-h-[44px] md:min-h-0 px-3 py-2 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                />
              </label>
              <button
                type="button"
                disabled={!routeCoach || !newDestination.trim() || newFare === '' || !Number.isFinite(Number(newFare))}
                onClick={() => {
                  const destination = newDestination.trim();
                  const fare = Number(newFare);
                  if (!destination || !Number.isFinite(fare) || fare < 0) return;
                  if (coachFares.some((item) => item.destination.toLowerCase() === destination.toLowerCase())) return;
                  saveCoachFares(routeCoach, [...coachFares, { destination, fare }]);
                  setNewDestination('');
                  setNewFare('');
                }}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="inline w-4 h-4 mr-1" /> Add Destination
              </button>
            </div>

            <div className="p-3 border-t border-slate-200 flex flex-wrap items-end gap-2 bg-white">
              <label className="flex-1 min-w-[180px] space-y-1">
                <span className="block text-xs font-semibold text-slate-700">Copy fares from another coach</span>
                <select
                  value={copyFromCoach}
                  onChange={(e) => setCopyFromCoach(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                >
                  <option value="">Select source coach</option>
                  {routeCoaches.filter((coach) => coach !== routeCoach).map((coach) => (
                    <option key={coach} value={coach}>{coach}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!copyFromCoach}
                onClick={() => {
                  const source = settings.routeFares[routeOperator]?.[copyFromCoach] ?? [];
                  saveCoachFares(routeCoach, source.map((item) => ({ ...item })));
                }}
                className="min-h-[44px] px-4 py-2 bg-slate-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Copy Fares
              </button>
              <button
                type="button"
                disabled={!routeCoach || routeCoaches.length < 2}
                onClick={() => {
                  const allOperatorFares = { ...(settings.routeFares[routeOperator] ?? {}) };
                  for (const coach of routeCoaches) {
                    if (coach !== routeCoach) {
                      allOperatorFares[coach] = coachFares.map((item) => ({ ...item }));
                    }
                  }
                  void onSaveRouteFares({
                    ...settings.routeFares,
                    [routeOperator]: allOperatorFares,
                  });
                }}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                Apply to All Coaches
              </button>
            </div>
          </div>

          {/* 5. Add Coach & Places */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-slate-300 rounded-xl md:rounded-sm p-3 space-y-2">
              <div className="font-semibold text-slate-900">Add Coach Number</div>
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <select
                  value={newCoachOp}
                  onChange={(e) => setNewCoachOp(e.target.value)}
                  className="min-h-[44px] md:min-h-0 px-2.5 py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white text-sm md:text-xs"
                >
                  {operators.map((op) => (
                    <option key={op.id} value={op.name}>
                      {op.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newCoachNum}
                  onChange={(e) => setNewCoachNum(e.target.value)}
                  placeholder="Coach #"
                  className="flex-1 min-w-[100px] min-h-[44px] md:min-h-0 px-2.5 py-1.5 border border-slate-300 rounded-xl md:rounded-sm text-base md:text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newCoachNum.trim()) return;
                    await onAddCoach(newCoachOp, newCoachNum.trim());
                    setNewCoachNum('');
                  }}
                  className="min-h-[44px] md:min-h-0 px-3.5 py-1.5 bg-emerald-700 text-white text-sm md:text-xs font-semibold rounded-xl md:rounded-sm cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="border border-slate-300 rounded-xl md:rounded-sm p-3 space-y-2">
              <div className="font-semibold text-slate-900">Saved Places ({settings.places.length})</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPlace}
                  onChange={(e) => setNewPlace(e.target.value)}
                  placeholder="New place name"
                  className="flex-1 min-w-0 min-h-[44px] md:min-h-0 px-2.5 py-1.5 border border-slate-300 rounded-xl md:rounded-sm text-base md:text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newPlace.trim()) return;
                    await onAddPlace(newPlace.trim());
                    setNewPlace('');
                  }}
                  className="min-h-[44px] md:min-h-0 px-3.5 py-1.5 bg-emerald-700 text-white text-sm md:text-xs font-semibold rounded-xl md:rounded-sm cursor-pointer"
                >
                  Add
                </button>
              </div>
              <div className="max-h-24 overflow-y-auto text-xs text-slate-700 flex flex-wrap gap-x-3 gap-y-1 pt-1">
                {settings.places.map((p) => (
                  <span key={p} className="inline-flex items-center gap-1">
                    {p}
                    <button
                      type="button"
                      onClick={() => void onRemovePlace(p)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                      aria-label={`Remove ${p}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 6. Simple GitHub Pages Deployment Steps */}
          <div className="border border-slate-300 rounded-xl md:rounded-sm p-4 bg-slate-50 space-y-2">
            <div className="font-semibold text-slate-900">
              How to Deploy to GitHub Pages (Simple Steps)
            </div>
            <ol className="list-decimal list-inside text-xs text-slate-700 space-y-1">
              <li>Create a new repository on GitHub and push all project files to the <strong>main</strong> branch.</li>
              <li>In your GitHub repository, open <strong>Settings &rarr; Pages</strong>, and under <strong>Build and deployment &rarr; Source</strong>, choose <strong>GitHub Actions</strong>.</li>
              <li>The included workflow file (<code>.github/workflows/deploy.yml</code>) automatically builds and publishes your app on every push.</li>
              <li>In Firebase Console (<strong>Authentication &rarr; Sign-in method</strong>), enable <strong>Email/Password</strong>, add your user account(s) under <strong>Users</strong>, and add <code>yourusername.github.io</code> under <strong>Settings &rarr; Authorized domains</strong>.</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
};
