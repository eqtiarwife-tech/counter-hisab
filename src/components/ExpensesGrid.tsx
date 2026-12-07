import React, { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { formatTaka } from '../lib/businessDay';
import type { ExpenseEntry, ExpenseEntryType } from '../types/ledger';

interface ExpensesGridProps {
  expenses: ExpenseEntry[];
  businessDate: string;
  onAddExpense: (
    expense: Omit<ExpenseEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUpdateExpense: (
    expenseId: string,
    patch: Partial<
      Omit<ExpenseEntry, 'id' | 'workspaceId' | 'updatedBy' | 'businessDate' | 'createdAt' | 'updatedAt'>
    >,
  ) => Promise<void>;
  onDeleteExpense: (expenseId: string) => Promise<void>;
}

interface DraftExpense {
  entryType: ExpenseEntryType;
  personName: string;
  reason: string;
  amount: string;
}

type ExpenseCol = 'entryType' | 'personName' | 'reason' | 'amount';

export const ExpensesGrid: React.FC<ExpensesGridProps> = ({
  expenses,
  businessDate,
  onAddExpense,
  onUpdateExpense,
  onDeleteExpense,
}) => {
  const makeEmptyDraft = (): DraftExpense => ({
    entryType: 'expense',
    personName: '',
    reason: '',
    amount: '',
  });

  const [draft, setDraft] = useState<DraftExpense>(makeEmptyDraft);
  const draftRef = useRef<DraftExpense>(draft);
  const updateDraft = (updater: (prev: DraftExpense) => DraftExpense) => {
    const next = updater(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  };

  const [savingNew, setSavingNew] = useState(false);
  const [editing, setEditing] = useState<
    Record<string, Partial<Record<ExpenseCol, string>>>
  >({});
  const editingRef = useRef<Record<string, Partial<Record<ExpenseCol, string>>>>({});

  const cellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  const setCellRef =
    (rowKey: string, col: ExpenseCol) =>
    (el: HTMLInputElement | HTMLSelectElement | null) => {
      cellRefs.current[`${rowKey}:${col}`] = el;
    };

  const focusCell = (rowKey: string, col: ExpenseCol) => {
    const el = cellRefs.current[`${rowKey}:${col}`];
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement) el.select();
    }
  };

  const commitDraft = async () => {
    if (savingNew) return;
    const d = draftRef.current;
    const amountNum = Math.max(0, Number(d.amount) || 0);
    if (amountNum <= 0 && !d.personName.trim() && !d.reason.trim()) return;

    setSavingNew(true);
    try {
      await onAddExpense({
        businessDate,
        entryType: d.entryType,
        personName: d.personName.trim(),
        reason: d.reason.trim(),
        amount: amountNum,
      });
      const reset = makeEmptyDraft();
      draftRef.current = reset;
      setDraft(reset);
      requestAnimationFrame(() => focusCell('new', 'personName'));
    } finally {
      setSavingNew(false);
    }
  };

  const getVal = (row: ExpenseEntry, col: ExpenseCol): string => {
    const ovr = editing[row.id]?.[col];
    if (ovr !== undefined) return ovr;
    if (col === 'amount') return String(row.amount);
    return String(row[col] ?? '');
  };

  const getValSync = (row: ExpenseEntry, col: ExpenseCol): string => {
    const ovr = editingRef.current[row.id]?.[col];
    if (ovr !== undefined) return ovr;
    if (col === 'amount') return String(row.amount);
    return String(row[col] ?? '');
  };

  const setDraftField = (rowId: string, col: ExpenseCol, val: string) => {
    const nextRow = { ...(editingRef.current[rowId] || {}), [col]: val };
    const nextAll = { ...editingRef.current, [rowId]: nextRow };
    editingRef.current = nextAll;
    setEditing(nextAll);
  };

  const clearDraftField = (rowId: string, col?: ExpenseCol) => {
    if (!editingRef.current[rowId]) return;
    const nextAll = { ...editingRef.current };
    if (col) {
      const copy = { ...nextAll[rowId] };
      delete copy[col];
      if (Object.keys(copy).length === 0) {
        delete nextAll[rowId];
      } else {
        nextAll[rowId] = copy;
      }
    } else {
      delete nextAll[rowId];
    }
    editingRef.current = nextAll;
    setEditing(nextAll);
  };

  const commitExisting = async (row: ExpenseEntry, col: ExpenseCol, directVal?: string) => {
    const raw = directVal !== undefined ? directVal : getValSync(row, col);
    clearDraftField(row.id, col);

    const patch: Partial<ExpenseEntry> = {};
    if (col === 'entryType') {
      const nextType = (raw === 'given' || raw === 'taken' ? raw : 'expense') as ExpenseEntryType;
      if (nextType !== row.entryType) patch.entryType = nextType;
    } else if (col === 'personName') {
      if (raw.trim() !== row.personName) patch.personName = raw.trim();
    } else if (col === 'reason') {
      if (raw.trim() !== row.reason) patch.reason = raw.trim();
    } else if (col === 'amount') {
      const n = Math.max(0, Number(raw) || 0);
      if (n !== row.amount) patch.amount = n;
    }

    if (Object.keys(patch).length > 0) {
      await onUpdateExpense(row.id, patch);
    }
  };

  const commitExistingRowAndMoveToNew = async (row: ExpenseEntry) => {
    const pending = editingRef.current[row.id];
    if (pending) {
      const patch: Partial<ExpenseEntry> = {};
      if (pending.entryType !== undefined) {
        const nextType = (
          pending.entryType === 'given' || pending.entryType === 'taken'
            ? pending.entryType
            : 'expense'
        ) as ExpenseEntryType;
        if (nextType !== row.entryType) patch.entryType = nextType;
      }
      if (pending.personName !== undefined && pending.personName.trim() !== row.personName) {
        patch.personName = pending.personName.trim();
      }
      if (pending.reason !== undefined && pending.reason.trim() !== row.reason) {
        patch.reason = pending.reason.trim();
      }
      if (pending.amount !== undefined) {
        const n = Math.max(0, Number(pending.amount) || 0);
        if (n !== row.amount) patch.amount = n;
      }
      clearDraftField(row.id);
      if (Object.keys(patch).length > 0) {
        await onUpdateExpense(row.id, patch);
      }
    }
    requestAnimationFrame(() => focusCell('new', 'personName'));
  };

  return (
    <section className="bg-purple-100 border-2 border-purple-500 rounded-sm overflow-hidden">
      <div className="px-3 py-2.5 bg-purple-600 text-white border-b border-purple-500 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-white">
          Expenses &amp; Person Ledger
        </h2>
      </div>

      <div className="overflow-x-auto excel-grid-scroll bg-[#FAF5FF]">
        <table className="w-full border-collapse text-left min-w-[720px]">
          <thead>
            <tr className="bg-purple-200 border-b border-purple-400 text-[13px] font-semibold text-purple-950">
              <th className="w-10 px-2 py-2 text-center border-r border-purple-300">#</th>
              <th className="w-44 px-2.5 py-2 border-r border-purple-300 whitespace-nowrap">Type</th>
              <th className="w-56 px-2.5 py-2 border-r border-purple-300 whitespace-nowrap">Paid to / Person name</th>
              <th className="px-2.5 py-2 border-r border-purple-300 whitespace-nowrap">Reason / Note</th>
              <th className="w-36 px-2.5 py-2 text-right border-r border-purple-300 whitespace-nowrap">Amount (৳)</th>
              <th className="w-12 px-2 py-2 text-center" aria-label="Actions"></th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((row, idx) => {
              const typeVal = getVal(row, 'entryType') as ExpenseEntryType;
              return (
                <tr key={row.id} className="bg-[#FAF5FF] border-b border-purple-200 hover:bg-purple-50 h-10">
                  <td className="px-2 py-1 text-center text-xs font-semibold text-purple-950 font-mono-num bg-purple-100/55 border-r border-purple-200">
                    {idx + 1}
                  </td>

                  <td className="p-0 border-r border-purple-200 h-10">
                    <select
                      ref={setCellRef(row.id, 'entryType')}
                      value={typeVal}
                      aria-label="Expense type"
                      onChange={(e) => {
                        setDraftField(row.id, 'entryType', e.target.value);
                        void commitExisting(row, 'entryType', e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className={`w-full h-full px-2 py-1 text-[13px] bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600 ${
                        typeVal === 'taken' ? 'text-emerald-800 font-semibold' : 'text-slate-950'
                      }`}
                    >
                      <option value="expense">Expense (Cash Out)</option>
                      <option value="given">Given to Person (Out)</option>
                      <option value="taken">Taken from Person (In)</option>
                    </select>
                  </td>

                  <td className="p-0 border-r border-purple-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'personName')}
                      type="text"
                      value={getVal(row, 'personName')}
                      aria-label="Paid to or person name"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftField(row.id, 'personName', e.target.value)}
                      onBlur={() => void commitExisting(row, 'personName')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                    />
                  </td>

                  <td className="p-0 border-r border-purple-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'reason')}
                      type="text"
                      value={getVal(row, 'reason')}
                      aria-label="Reason"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftField(row.id, 'reason', e.target.value)}
                      onBlur={() => void commitExisting(row, 'reason')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                    />
                  </td>

                  <td className="p-0 border-r border-purple-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'amount')}
                      type="number"
                      min={0}
                      value={getVal(row, 'amount')}
                      aria-label="Amount in taka"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftField(row.id, 'amount', e.target.value)}
                      onBlur={() => void commitExisting(row, 'amount')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className={`w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600 ${
                        typeVal === 'taken' ? 'text-emerald-800 font-semibold' : 'text-slate-950'
                      }`}
                    />
                  </td>

                  <td className="px-1 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void onDeleteExpense(row.id)}
                      title="Delete expense"
                      aria-label="Delete expense"
                      className="p-1.5 text-slate-600 hover:text-red-600 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}

            {/* Always-ready empty expense row */}
            <tr className="bg-purple-100/55 border-b border-purple-300 h-11">
              <td className="px-2 py-1 text-center text-xs font-bold text-purple-950 bg-purple-200/60 border-r border-purple-300">
                +
              </td>

              <td className="p-0 border-r border-purple-300 h-11">
                <select
                  ref={setCellRef('new', 'entryType')}
                  value={draft.entryType}
                  aria-label="New expense type"
                  onChange={(e) =>
                    updateDraft((d) => ({
                      ...d,
                      entryType: e.target.value as ExpenseEntryType,
                    }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraft();
                    }
                  }}
                  className="w-full h-full px-2 py-1 text-[13px] bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                >
                  <option value="expense">Expense (Cash Out)</option>
                  <option value="given">Given to Person (Out)</option>
                  <option value="taken">Taken from Person (In)</option>
                </select>
              </td>

              <td className="p-0 border-r border-purple-300 h-11">
                <input
                  ref={setCellRef('new', 'personName')}
                  type="text"
                  placeholder="Paid to / Person name"
                  value={draft.personName}
                  aria-label="New expense person"
                  onChange={(e) => updateDraft((d) => ({ ...d, personName: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraft();
                    }
                  }}
                  className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                />
              </td>

              <td className="p-0 border-r border-purple-300 h-11">
                <input
                  ref={setCellRef('new', 'reason')}
                  type="text"
                  placeholder="Reason (e.g. Tea, Counter rent, Advance)"
                  value={draft.reason}
                  aria-label="New expense reason"
                  onChange={(e) => updateDraft((d) => ({ ...d, reason: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraft();
                    }
                  }}
                  className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                />
              </td>

              <td className="p-0 border-r border-purple-300 h-11">
                <input
                  ref={setCellRef('new', 'amount')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.amount}
                  aria-label="New expense amount"
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => updateDraft((d) => ({ ...d, amount: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraft();
                    }
                  }}
                  className="w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-purple-600"
                />
              </td>

              <td className="px-1 py-1 text-center">
                <button
                  type="button"
                  onClick={() => void commitDraft()}
                  disabled={savingNew}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded cursor-pointer"
                >
                  Save
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {expenses.length > 0 && (
        <div className="px-3 py-2 bg-purple-100/70 border-t border-purple-300 flex flex-wrap gap-6 text-xs text-purple-950 font-mono-num">
          <span>
            Expenses &amp; Given (Out):{' '}
            <strong className="text-slate-950">
              ৳{formatTaka(expenses.filter((e) => e.entryType !== 'taken').reduce((s, e) => s + e.amount, 0))}
            </strong>
          </span>
          {expenses.some((e) => e.entryType === 'taken') && (
            <span>
              Taken from Person (In):{' '}
              <strong className="text-emerald-900">
                ৳{formatTaka(expenses.filter((e) => e.entryType === 'taken').reduce((s, e) => s + e.amount, 0))}
              </strong>
            </span>
          )}
        </div>
      )}
    </section>
  );
};
