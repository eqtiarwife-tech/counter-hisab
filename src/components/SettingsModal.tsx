import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  BusOperator,
  RouteFare,
  RouteFares,
  SpecialCoachCommission,
  UserSettings,
} from '../types/ledger';

const GEMINI_API_KEY_STORAGE = 'counterHisabGeminiApiKey';
const GEMINI_TEST_MODEL = 'gemini-3.5-flash-lite';

const routeFaresEqual = (left: RouteFares, right: RouteFares): boolean => {
  const leftOperators = Object.keys(left).sort();
  const rightOperators = Object.keys(right).sort();
  if (leftOperators.join('\0') !== rightOperators.join('\0')) return false;
  return leftOperators.every((operator) => {
    const leftCoaches = left[operator] ?? {};
    const rightCoaches = right[operator] ?? {};
    const coachNames = Object.keys(leftCoaches).sort();
    if (coachNames.join('\0') !== Object.keys(rightCoaches).sort().join('\0')) return false;
    return coachNames.every((coach) =>
      JSON.stringify(leftCoaches[coach]) === JSON.stringify(rightCoaches[coach]),
    );
  });
};

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: UserSettings;
  operators: BusOperator[];
  onToggleMonthlySummary: (enabled: boolean) => Promise<void>;
  onUpdateOperatorCommission: (op: BusOperator, rate: number) => Promise<void>;
  onAddOperator: (name: string, defaultCommission: number) => Promise<void>;
  onUpdateSpecialCoachCommissions: (
    op: BusOperator,
    commissions: SpecialCoachCommission[],
  ) => Promise<void>;
  onDeleteOperator: (op: BusOperator) => Promise<void>;
  onSaveRouteFares: (routeFares: RouteFares) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  operators,
  onToggleMonthlySummary,
  onUpdateOperatorCommission,
  onAddOperator,
  onUpdateSpecialCoachCommissions,
  onDeleteOperator,
  onSaveRouteFares,
}) => {
  const [newOpName, setNewOpName] = useState('');
  const [newOpRate, setNewOpRate] = useState('50');
  const [specialCoachInputs, setSpecialCoachInputs] = useState<
    Record<string, { coach: string; rate: string }>
  >({});
  const [specialCoachErrors, setSpecialCoachErrors] = useState<Record<string, string>>({});
  const [deleteOperatorId, setDeleteOperatorId] = useState<string | null>(null);
  const [deleteOperatorError, setDeleteOperatorError] = useState('');
  const [routeOperator, setRouteOperator] = useState(operators[0]?.name ?? '');
  const [routeCoach, setRouteCoach] = useState('');
  const [newRouteCoach, setNewRouteCoach] = useState('');
  const [newDestination, setNewDestination] = useState('');
  const [newFare, setNewFare] = useState('');
  const [routeFares, setRouteFares] = useState<RouteFares>(settings.routeFares);
  const routeFaresRef = useRef(routeFares);
  const routeFaresDirty = useRef(false);
  const pendingSaves = useRef<Promise<void>>(Promise.resolve());
  const savingCount = useRef(0);
  const [savingRouteFares, setSavingRouteFares] = useState(false);
  const [routeFareError, setRouteFareError] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiKeySuffix, setGeminiKeySuffix] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [testingGeminiKey, setTestingGeminiKey] = useState(false);
  const [geminiKeyStatus, setGeminiKeyStatus] = useState('');
  const [geminiKeyStatusError, setGeminiKeyStatusError] = useState(false);

  useEffect(() => {
    if (open || savingCount.current > 0) return;
    const savedFares = settings.routeFares ?? {};
    if (routeFaresDirty.current && !routeFaresEqual(savedFares, routeFaresRef.current)) return;
    routeFaresDirty.current = false;
    routeFaresRef.current = savedFares;
    setRouteFares(savedFares);
  }, [open, settings.routeFares]);

  useEffect(() => {
    if (!open) return;
    setGeminiKeyInput('');
    setShowGeminiKey(false);
    setGeminiKeyStatus('');
    try {
      const savedKey = window.localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
      setGeminiKeySuffix(savedKey.slice(-4));
    } catch (_error) {
      setGeminiKeySuffix('');
      setGeminiKeyStatus('This browser cannot save the Gemini key.');
      setGeminiKeyStatusError(true);
    }
  }, [open]);

  useEffect(() => {
    if (!open || operators.length === 0) return;
    const operator = operators.find((op) => op.name === routeOperator) ?? operators[0];
    if (operator.name !== routeOperator) setRouteOperator(operator.name);
    const coaches = Object.keys(routeFaresRef.current[operator.name] ?? {});
    setRouteCoach((current) => coaches.includes(current) ? current : coaches[0] ?? '');
  }, [open, operators, routeOperator]);

  const routeCoaches = Object.keys(routeFares[routeOperator] ?? {});
  const coachFares = routeFares[routeOperator]?.[routeCoach] ?? [];

  const queueRouteFareSave = (next: RouteFares) => {
    routeFaresDirty.current = true;
    routeFaresRef.current = next;
    setRouteFares(next);
    setRouteFareError('');
    savingCount.current += 1;
    setSavingRouteFares(true);
    const save = pendingSaves.current.catch(() => undefined).then(() => onSaveRouteFares(next));
    pendingSaves.current = save;
    void save.then(
      () => {
        savingCount.current -= 1;
        setSavingRouteFares(savingCount.current > 0);
        if (savingCount.current === 0) setRouteFareError('');
      },
      (error: unknown) => {
        savingCount.current -= 1;
        setSavingRouteFares(savingCount.current > 0);
        setRouteFareError(error instanceof Error ? error.message : 'Could not save route fares.');
      },
    );
  };

  const addRouteCoach = () => {
    const coach = newRouteCoach.trim();
    if (
      !routeOperator ||
      !coach ||
      routeCoaches.some((saved) => saved.toLowerCase() === coach.toLowerCase())
    ) return;
    const next = {
      ...routeFaresRef.current,
      [routeOperator]: {
        ...(routeFaresRef.current[routeOperator] ?? {}),
        [coach]: [],
      },
    };
    queueRouteFareSave(next);
    setRouteCoach(coach);
    setNewRouteCoach('');
  };

  const updateCoachFares = (coach: string, fares: RouteFare[]) => {
    const current = routeFaresRef.current;
    queueRouteFareSave({
      ...current,
      [routeOperator]: {
        ...(current[routeOperator] ?? {}),
        [coach]: fares,
      },
    });
  };

  const deleteRouteCoach = (coach: string) => {
    if (!window.confirm(`Delete coach ${coach} and all its saved fares?`)) return;
    const remaining = { ...(routeFaresRef.current[routeOperator] ?? {}) };
    delete remaining[coach];
    queueRouteFareSave({ ...routeFaresRef.current, [routeOperator]: remaining });
    setRouteCoach(Object.keys(remaining)[0] ?? '');
  };

  const addSpecialCoach = async (op: BusOperator) => {
    const form = specialCoachInputs[op.id] ?? { coach: '', rate: '' };
    const coach = form.coach.trim();
    if (!coach || !form.rate.trim()) {
      setSpecialCoachErrors((current) => ({ ...current, [op.id]: 'Enter both a coach name and a special rate.' }));
      return;
    }
    const rate = Number(form.rate);
    if (!Number.isFinite(rate) || rate < 0) {
      setSpecialCoachErrors((current) => ({ ...current, [op.id]: 'Enter a valid rate of zero or more.' }));
      return;
    }
    const current = op.specialCoachCommissions ?? [];
    if (current.some((item) => item.coach.trim().toLowerCase() === coach.toLowerCase())) {
      setSpecialCoachErrors((errors) => ({ ...errors, [op.id]: 'This coach already has a special rate for this operator.' }));
      return;
    }
    try {
      await onUpdateSpecialCoachCommissions(op, [...current, { coach, rate }]);
      setSpecialCoachInputs((forms) => ({ ...forms, [op.id]: { coach: '', rate: '' } }));
      setSpecialCoachErrors((errors) => ({ ...errors, [op.id]: '' }));
    } catch (error) {
      setSpecialCoachErrors((errors) => ({
        ...errors,
        [op.id]: error instanceof Error ? error.message : 'Could not save this special coach rate.',
      }));
    }
  };

  const deleteSpecialCoach = async (op: BusOperator, coach: string) => {
    try {
      await onUpdateSpecialCoachCommissions(
        op,
        (op.specialCoachCommissions ?? []).filter((item) => item.coach !== coach),
      );
      setSpecialCoachErrors((errors) => ({ ...errors, [op.id]: '' }));
    } catch (error) {
      setSpecialCoachErrors((errors) => ({
        ...errors,
        [op.id]: error instanceof Error ? error.message : 'Could not remove this special coach rate.',
      }));
    }
  };

  const confirmDeleteOperator = async (op: BusOperator) => {
    try {
      await onDeleteOperator(op);
      setDeleteOperatorId(null);
      setDeleteOperatorError('');
    } catch (error) {
      setDeleteOperatorError(error instanceof Error ? error.message : 'Could not delete this operator.');
    }
  };

  const saveGeminiKey = () => {
    const key = geminiKeyInput.trim();
    if (!key) {
      setGeminiKeyStatus('Enter a Gemini API key first.');
      setGeminiKeyStatusError(true);
      return;
    }
    try {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE, key);
      setGeminiKeySuffix(key.slice(-4));
      setGeminiKeyInput('');
      setShowGeminiKey(false);
      setGeminiKeyStatus('Gemini key saved in this browser.');
      setGeminiKeyStatusError(false);
    } catch (_error) {
      setGeminiKeyStatus('Could not save the key in this browser.');
      setGeminiKeyStatusError(true);
    }
  };

  const removeGeminiKey = () => {
    try {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE);
      setGeminiKeySuffix('');
      setGeminiKeyInput('');
      setShowGeminiKey(false);
      setGeminiKeyStatus('Gemini key removed from this browser.');
      setGeminiKeyStatusError(false);
    } catch (_error) {
      setGeminiKeyStatus('Could not remove the key from this browser.');
      setGeminiKeyStatusError(true);
    }
  };

  const testGeminiKey = () => {
    let key = '';
    try {
      key = window.localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
    } catch (_error) {
      setGeminiKeyStatus('This browser cannot read the saved Gemini key.');
      setGeminiKeyStatusError(true);
      return;
    }
    if (!key) {
      setGeminiKeyStatus('Save a Gemini API key before testing it.');
      setGeminiKeyStatusError(true);
      return;
    }
    setTestingGeminiKey(true);
    setGeminiKeyStatus('Testing Gemini key…');
    setGeminiKeyStatusError(false);
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEST_MODEL}?key=${encodeURIComponent(key)}`,
    ).then((response) => {
      if (!response.ok) {
        if (response.status === 429) throw new Error('Gemini daily limit reached.');
        throw new Error('Gemini could not verify this key. Check the key and API access.');
      }
      return response.json();
    }).then((model) => {
      if (!model || model.name !== `models/${GEMINI_TEST_MODEL}`) {
        throw new Error('Gemini returned an unexpected model response.');
      }
      setGeminiKeyStatus('Gemini key works.');
      setGeminiKeyStatusError(false);
    }).catch((error: unknown) => {
      setGeminiKeyStatus(error instanceof Error ? error.message : 'Could not reach Gemini.');
      setGeminiKeyStatusError(true);
    }).finally(() => {
      setTestingGeminiKey(false);
    });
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

          <section className="border border-slate-300 rounded-xl md:rounded-sm p-4 space-y-3 bg-white">
            <div>
              <h3 className="font-semibold text-slate-900">Gemini API key</h3>
              <p className="mt-1 text-xs text-slate-600">
                Stored only in this browser and sent directly to Google when you test or scan.
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Restrict the key to this site and the Gemini API in Google AI Studio.
              </p>
              {geminiKeySuffix && (
                <p className="mt-1 text-xs text-slate-600">
                  Saved key ending in {geminiKeySuffix}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type={showGeminiKey ? 'text' : 'password'}
                value={geminiKeyInput}
                onChange={(event) => setGeminiKeyInput(event.target.value)}
                placeholder={geminiKeySuffix ? `Replace saved key (ends in ${geminiKeySuffix})` : 'Paste Gemini API key'}
                aria-label="Gemini API key"
                autoComplete="new-password"
                className="min-w-[180px] flex-1 min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg outline-none focus:border-indigo-600"
              />
              <button
                type="button"
                aria-pressed={showGeminiKey}
                onClick={() => setShowGeminiKey((visible) => !visible)}
                className="min-h-[44px] px-3 border border-slate-300 rounded-lg font-semibold text-slate-700 hover:bg-slate-50"
              >
                {showGeminiKey ? 'Hide' : 'Show'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={saveGeminiKey}
                disabled={!geminiKeyInput.trim()}
                className="min-h-[40px] px-3 rounded-lg bg-indigo-700 text-white font-semibold hover:bg-indigo-800 disabled:opacity-50"
              >
                Save
              </button>
              <button
                type="button"
                onClick={testGeminiKey}
                disabled={!geminiKeySuffix || testingGeminiKey}
                className="min-h-[40px] px-3 rounded-lg border border-indigo-700 text-indigo-800 font-semibold hover:bg-indigo-50 disabled:opacity-50"
              >
                {testingGeminiKey ? 'Testing…' : 'Test key'}
              </button>
              <button
                type="button"
                onClick={removeGeminiKey}
                disabled={!geminiKeySuffix}
                className="min-h-[40px] px-3 rounded-lg border border-red-300 text-red-700 font-semibold hover:bg-red-50 disabled:opacity-50"
              >
                Remove key
              </button>
            </div>
            {geminiKeyStatus && (
              <p role={geminiKeyStatusError ? 'alert' : 'status'} className={`text-xs ${geminiKeyStatusError ? 'text-red-700' : 'text-slate-600'}`}>
                {geminiKeyStatus}
              </p>
            )}
          </section>

          <div className="border border-slate-300 rounded-xl md:rounded-sm overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-300 font-semibold text-slate-900">
              Commission Rates (Per Ticket Sold)
            </div>
            <div className="divide-y divide-slate-200 bg-white">
              {operators.map((op) => {
                const specialInput = specialCoachInputs[op.id] ?? { coach: '', rate: '' };
                return (
                  <div key={op.id} className="border-b border-slate-200 last:border-b-0">
                    <div className="p-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="font-bold text-slate-950 break-words">{op.name}</div>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-2 text-xs text-slate-600">
                          Default rate (৳/ticket)
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            defaultValue={op.defaultCommission}
                            onBlur={(e) => {
                              const value = Math.max(0, Number(e.target.value) || 0);
                              if (value !== op.defaultCommission) {
                                void onUpdateOperatorCommission(op, value);
                              }
                            }}
                            className="w-24 min-h-[44px] px-2.5 py-1.5 text-base font-bold text-right font-mono-num border border-slate-300 rounded-xl focus:border-emerald-600 outline-none"
                          />
                        </label>
                        <button
                          type="button"
                          aria-label={`Delete ${op.name}`}
                          title={`Delete ${op.name}`}
                          onClick={() => {
                            setDeleteOperatorId(op.id);
                            setDeleteOperatorError('');
                          }}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {deleteOperatorId === op.id && (
                      <div className="mx-3 mb-3 p-3 border border-red-200 rounded-lg bg-red-50 space-y-2">
                        <p className="text-sm font-medium text-red-900">
                          Are you sure you want to delete {op.name}?
                        </p>
                        {deleteOperatorError && (
                          <p role="alert" className="text-xs text-red-800">{deleteOperatorError}</p>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteOperatorId(null);
                              setDeleteOperatorError('');
                            }}
                            className="min-h-[40px] px-3 py-1.5 border border-slate-300 bg-white text-slate-700 rounded-lg"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void confirmDeleteOperator(op)}
                            className="min-h-[40px] px-3 py-1.5 bg-red-600 text-white font-semibold rounded-lg hover:bg-red-700"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}

                    <details className="px-3 pb-3">
                      <summary className="cursor-pointer select-none py-2 text-sm font-semibold text-slate-700">
                        Special Coach Commission
                      </summary>
                      <div className="mt-1 space-y-3">
                        {(op.specialCoachCommissions ?? []).length > 0 && (
                          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                            {(op.specialCoachCommissions ?? []).map((special) => (
                              <div
                                key={special.coach}
                                className="flex flex-wrap items-center gap-2 px-3 py-2"
                              >
                                <span className="min-w-0 flex-1 break-words text-slate-800">
                                  {special.coach}
                                </span>
                                <span className="shrink-0 font-mono-num font-semibold text-slate-900">
                                  ৳{special.rate}/ticket
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Delete special rate for ${special.coach}`}
                                  onClick={() => void deleteSpecialCoach(op, special.coach)}
                                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap items-end gap-2">
                          <label className="flex-1 min-w-[150px] space-y-1">
                            <span className="block text-xs font-medium text-slate-600">Coach number/name</span>
                            <input
                              type="text"
                              value={specialInput.coach}
                              onChange={(e) => setSpecialCoachInputs((forms) => ({
                                ...forms,
                                [op.id]: { ...specialInput, coach: e.target.value },
                              }))}
                              className="w-full min-h-[44px] px-3 py-2 text-base border border-slate-300 rounded-xl bg-white outline-none focus:border-emerald-600"
                            />
                          </label>
                          <label className="w-32 space-y-1">
                            <span className="block text-xs font-medium text-slate-600">Special rate</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={specialInput.rate}
                              onChange={(e) => setSpecialCoachInputs((forms) => ({
                                ...forms,
                                [op.id]: { ...specialInput, rate: e.target.value },
                              }))}
                              className="w-full min-h-[44px] px-3 py-2 text-base font-mono-num border border-slate-300 rounded-xl bg-white outline-none focus:border-emerald-600"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void addSpecialCoach(op)}
                            className="min-h-[44px] px-3 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl hover:bg-emerald-800 flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" /> Add Special Coach
                          </button>
                        </div>
                        {specialCoachErrors[op.id] && (
                          <p role="alert" className="text-xs font-medium text-red-700">
                            {specialCoachErrors[op.id]}
                          </p>
                        )}
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newOpName}
                onChange={(e) => setNewOpName(e.target.value)}
                placeholder="New operator name"
                className="flex-1 min-w-[160px] min-h-[44px] px-3 py-2 text-base border border-slate-300 rounded-xl bg-white outline-none focus:border-emerald-600"
              />
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={newOpRate}
                onChange={(e) => setNewOpRate(e.target.value)}
                placeholder="Rate (৳)"
                className="w-28 min-h-[44px] px-3 py-2 text-base font-mono-num border border-slate-300 rounded-xl bg-white outline-none focus:border-emerald-600"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newOpName.trim()) return;
                  await onAddOperator(newOpName.trim(), Math.max(0, Number(newOpRate) || 0));
                  setNewOpName('');
                }}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl hover:bg-emerald-800 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add Operator
              </button>
            </div>
          </div>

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
                    const operator = e.target.value;
                    setRouteOperator(operator);
                    setRouteCoach(Object.keys(routeFaresRef.current[operator] ?? {})[0] ?? '');
                    setNewRouteCoach('');
                  }}
                  className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                >
                  {operators.map((op) => <option key={op.id} value={op.name}>{op.name}</option>)}
                </select>
              </label>

              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[160px] space-y-1">
                  <span className="block text-xs font-semibold text-slate-700">Add a coach</span>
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
                  disabled={!routeOperator || !newRouteCoach.trim()}
                  onClick={addRouteCoach}
                  className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="inline w-4 h-4 mr-1" /> Add Coach
                </button>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[160px] space-y-1">
                  <span className="block text-xs font-semibold text-slate-700">Coach Number</span>
                  <select
                    value={routeCoach}
                    onChange={(e) => setRouteCoach(e.target.value)}
                    disabled={routeCoaches.length === 0}
                    className="w-full min-h-[44px] px-3 py-2 md:min-h-0 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white disabled:bg-slate-100"
                  >
                    {routeCoaches.length === 0 && <option value="">No coaches saved</option>}
                    {routeCoaches.map((coach) => <option key={coach} value={coach}>{coach}</option>)}
                  </select>
                </label>
                {routeCoach && (
                  <button
                    type="button"
                    onClick={() => deleteRouteCoach(routeCoach)}
                    className="min-h-[44px] px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-xl md:rounded-sm hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="inline w-3.5 h-3.5 mr-1" /> Delete Coach
                  </button>
                )}
              </div>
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
                    <tr
                      key={`${routeOperator}-${routeCoach}-${item.destination}`}
                      className="border-b border-slate-200"
                    >
                      <td className="px-3 py-1.5">{item.destination}</td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          defaultValue={item.fare}
                          aria-label={`Fare for ${item.destination}`}
                          onBlur={(e) => {
                            if (!e.target.value.trim()) return;
                            const fare = Number(e.target.value);
                            if (!Number.isFinite(fare) || fare < 0 || fare === item.fare) return;
                            const currentFares = routeFaresRef.current[routeOperator]?.[routeCoach] ?? [];
                            updateCoachFares(routeCoach, currentFares.map((entry) =>
                              entry.destination === item.destination ? { ...entry, fare } : entry,
                            ));
                          }}
                          className="w-full min-h-[40px] px-2 py-1 text-right font-mono-num border border-slate-300 rounded-sm focus:border-emerald-600 outline-none"
                        />
                      </td>
                      <td className="px-2 py-1 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            const currentFares = routeFaresRef.current[routeOperator]?.[routeCoach] ?? [];
                            updateCoachFares(
                              routeCoach,
                              currentFares.filter((entry) => entry.destination !== item.destination),
                            );
                          }}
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
                        No destinations saved for this coach yet.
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
                  className="w-full min-h-[44px] px-3 py-2 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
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
                  className="w-full min-h-[44px] px-3 py-2 md:px-2.5 md:py-1.5 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                />
              </label>
              <button
                type="button"
                disabled={!routeCoach || !newDestination.trim() || newFare === '' || !Number.isFinite(Number(newFare))}
                onClick={() => {
                  const destination = newDestination.trim();
                  const fare = Number(newFare);
                  if (!destination || !Number.isFinite(fare) || fare < 0) return;
                  const currentFares = routeFaresRef.current[routeOperator]?.[routeCoach] ?? [];
                  if (currentFares.some((item) => item.destination.toLowerCase() === destination.toLowerCase())) return;
                  updateCoachFares(routeCoach, [...currentFares, { destination, fare }]);
                  setNewDestination('');
                  setNewFare('');
                }}
                className="min-h-[44px] px-4 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="inline w-4 h-4 mr-1" /> Add Destination
              </button>
            </div>

            <div className="p-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
              <span
                role="status"
                className={`text-xs ${routeFareError ? 'text-red-700' : 'text-slate-500'}`}
              >
                {routeFareError || (savingRouteFares ? 'Saving route fares...' : '')}
              </span>
              <button
                type="button"
                onClick={() => queueRouteFareSave(routeFaresRef.current)}
                className="min-h-[44px] px-5 py-2 bg-emerald-700 text-white text-sm font-semibold rounded-xl md:rounded-sm hover:bg-emerald-800 cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
