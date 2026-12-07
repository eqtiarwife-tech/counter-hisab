import React, { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  formatEntryTimeDisplay,
  formatEntryTimestamp,
  formatTaka,
} from '../lib/businessDay';
import type { BikashEntry } from '../types/ledger';

interface BikashGridProps {
  entries: BikashEntry[];
  businessDate: string;
  onAddEntry: (
    entry: Omit<BikashEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUpdateEntry: (
    entryId: string,
    patch: Partial<
      Omit<BikashEntry, 'id' | 'workspaceId' | 'updatedBy' | 'businessDate' | 'createdAt' | 'updatedAt'>
    >,
  ) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
}

interface DraftBikash {
  note: string;
  amount: string;
}

type BikashCol = 'note' | 'amount';

export const BikashGrid: React.FC<BikashGridProps> = ({
  entries,
  businessDate,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
}) => {
  const makeEmptyDraft = (): DraftBikash => ({
    note: '',
    amount: '',
  });

  const [draft, setDraft] = useState<DraftBikash>(makeEmptyDraft);
  const draftRef = useRef<DraftBikash>(draft);
  const updateDraft = (updater: (prev: DraftBikash) => DraftBikash) => {
    const next = updater(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  };

  const [savingNew, setSavingNew] = useState(false);
  const [editing, setEditing] = useState<
    Record<string, Partial<Record<BikashCol, string>>>
  >({});
  const editingRef = useRef<Record<string, Partial<Record<BikashCol, string>>>>({});

  const cellRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const setCellRef =
    (rowKey: string, col: BikashCol) => (el: HTMLInputElement | null) => {
      cellRefs.current[`${rowKey}:${col}`] = el;
    };

  const focusCell = (rowKey: string, col: BikashCol) => {
    const el = cellRefs.current[`${rowKey}:${col}`];
    if (el) {
      el.focus();
      el.select();
    }
  };

  const commitDraft = async () => {
    if (savingNew) return;
    const d = draftRef.current;
    const amountNum = Math.max(0, Number(d.amount) || 0);
    if (amountNum <= 0 && !d.note.trim()) return;

    setSavingNew(true);
    try {
      await onAddEntry({
        businessDate,
        entryTime: formatEntryTimestamp(new Date()),
        note: d.note.trim(),
        amount: amountNum,
      });
      const reset = makeEmptyDraft();
      draftRef.current = reset;
      setDraft(reset);
      requestAnimationFrame(() => focusCell('new', 'amount'));
    } finally {
      setSavingNew(false);
    }
  };

  const getVal = (row: BikashEntry, col: BikashCol): string => {
    const ovr = editing[row.id]?.[col];
    if (ovr !== undefined) return ovr;
    if (col === 'amount') return String(row.amount);
    return String(row[col] ?? '');
  };

  const getValSync = (row: BikashEntry, col: BikashCol): string => {
    const ovr = editingRef.current[row.id]?.[col];
    if (ovr !== undefined) return ovr;
    if (col === 'amount') return String(row.amount);
    return String(row[col] ?? '');
  };

  const setDraftField = (rowId: string, col: BikashCol, val: string) => {
    const nextRow = { ...(editingRef.current[rowId] || {}), [col]: val };
    const nextAll = { ...editingRef.current, [rowId]: nextRow };
    editingRef.current = nextAll;
    setEditing(nextAll);
  };

  const clearDraftField = (rowId: string, col?: BikashCol) => {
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

  const commitExisting = async (row: BikashEntry, col: BikashCol, directVal?: string) => {
    const raw = directVal !== undefined ? directVal : getValSync(row, col);
    clearDraftField(row.id, col);

    const patch: Partial<BikashEntry> = {};
    if (col === 'note') {
      if (raw.trim() !== row.note) patch.note = raw.trim();
    } else if (col === 'amount') {
      const n = Math.max(0, Number(raw) || 0);
      if (n !== row.amount) patch.amount = n;
    }

    if (Object.keys(patch).length > 0) {
      await onUpdateEntry(row.id, patch);
    }
  };

  const commitExistingRowAndMoveToNew = async (row: BikashEntry) => {
    const pending = editingRef.current[row.id];
    if (pending) {
      const patch: Partial<BikashEntry> = {};
      if (pending.note !== undefined && pending.note.trim() !== row.note) {
        patch.note = pending.note.trim();
      }
      if (pending.amount !== undefined) {
        const n = Math.max(0, Number(pending.amount) || 0);
        if (n !== row.amount) patch.amount = n;
      }
      clearDraftField(row.id);
      if (Object.keys(patch).length > 0) {
        await onUpdateEntry(row.id, patch);
      }
    }
    requestAnimationFrame(() => focusCell('new', 'amount'));
  };

  const totalBikashOwed =
    entries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) +
    (Number(draft.amount) || 0);

  const savedOnlyTotal = entries.reduce(
    (sum, item) => sum + (Number(item.amount) || 0),
    0,
  );

  return (
    <section className="bg-rose-100 border-2 border-rose-500 rounded-2xl md:rounded-sm overflow-hidden">
      <div className="px-3.5 py-3 md:px-3 md:py-2.5 bg-rose-600 text-white border-b border-rose-500 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-extrabold text-white tracking-tight">
            Bikash
          </h2>
          <span className="text-xs font-medium text-rose-100">
            Money owed to Bikash (counted separately here only)
          </span>
        </div>
        <div className="px-3 py-1 bg-white text-rose-950 border border-rose-300 rounded-xl md:rounded-sm font-mono-num text-sm font-extrabold">
          Total Owed: ৳{formatTaka(totalBikashOwed)}
        </div>
      </div>

      {/* Mobile Native Card Layout */}
      <div className="md:hidden p-3 space-y-4 bg-[#FFF5F7]">
        {/* Add New Bikash Entry Card */}
        <div className="bg-white border-2 border-rose-400 rounded-2xl p-4 space-y-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-rose-950">
              + Add Bikash Entry
            </h3>
            <span className="text-xs font-semibold text-rose-700 font-mono-num">
              {savingNew ? 'Saving...' : 'Auto time'}
            </span>
          </div>

          <div>
            <label className="block text-xs font-bold text-rose-950 mb-1">
              Note / Reason (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Ticket due / Cash out"
              value={draft.note}
              onChange={(e) => updateDraft((d) => ({ ...d, note: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitDraft();
                }
              }}
              className="w-full min-h-[48px] px-3.5 py-2 text-base text-slate-950 placeholder:text-slate-500 bg-rose-50/40 border border-rose-300 rounded-xl outline-none focus:bg-white focus:border-rose-600 focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-rose-950 mb-1">
              Amount Owed to Bikash (৳)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="0"
              value={draft.amount}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => updateDraft((d) => ({ ...d, amount: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitDraft();
                }
              }}
              className="w-full min-h-[52px] px-3.5 py-2 text-xl font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-rose-50/40 border border-rose-300 rounded-xl outline-none focus:bg-white focus:border-rose-600 focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <button
            type="button"
            onClick={() => void commitDraft()}
            disabled={savingNew}
            className="w-full min-h-[50px] px-4 py-2.5 text-base font-bold text-white bg-rose-600 hover:bg-rose-700 active:bg-rose-800 rounded-xl cursor-pointer disabled:opacity-60 shadow-sm"
          >
            {savingNew ? 'Saving...' : 'Save Bikash Entry'}
          </button>
        </div>

        {/* Saved Bikash Cards */}
        {entries.map((row, idx) => (
          <div
            key={row.id}
            className="bg-white border border-rose-300 rounded-2xl p-4 space-y-3 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-rose-100">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 text-xs font-bold font-mono-num bg-rose-100 text-rose-950 rounded-lg">
                  #{idx + 1}
                </span>
                <span className="text-sm font-medium font-mono-num text-slate-700">
                  {formatEntryTimeDisplay(row.entryTime)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void onDeleteEntry(row.id)}
                title="Delete Bikash entry"
                aria-label="Delete Bikash entry"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-red-600 hover:bg-red-50 rounded-xl cursor-pointer"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Note / Reason
                </label>
                <input
                  type="text"
                  value={getVal(row, 'note')}
                  placeholder="Add note"
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDraftField(row.id, 'note', e.target.value)}
                  onBlur={() => void commitExisting(row, 'note')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full min-h-[46px] px-3 py-2 text-base text-slate-950 bg-rose-50/30 border border-rose-200 rounded-xl outline-none focus:bg-white focus:border-rose-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Amount Owed (৳)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={getVal(row, 'amount')}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDraftField(row.id, 'amount', e.target.value)}
                  onBlur={() => void commitExisting(row, 'amount')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full min-h-[48px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 bg-rose-50/30 border border-rose-200 rounded-xl outline-none focus:bg-white focus:border-rose-600"
                />
              </div>
            </div>
          </div>
        ))}

        {/* Mobile Standalone Totals Card */}
        <div className="bg-rose-200/80 border border-rose-400 rounded-2xl p-4 space-y-1 text-rose-950">
          <div className="text-xs font-semibold">
            Saved Entries: <strong className="font-mono-num">{entries.length}</strong> · Separate from Live Summary
          </div>
          <div className="text-base font-extrabold font-mono-num">
            Total Owed to Bikash: ৳{formatTaka(savedOnlyTotal)}
          </div>
          {Number(draft.amount) > 0 && (
            <div className="text-xs font-bold font-mono-num text-rose-900">
              With current input: ৳{formatTaka(totalBikashOwed)}
            </div>
          )}
        </div>
      </div>

      {/* Desktop Excel Table Layout (Preserved) */}
      <div className="hidden md:block">
        <div className="overflow-x-auto excel-grid-scroll bg-[#FFF5F7]">
          <table className="w-full border-collapse text-left min-w-[600px]">
            <thead>
              <tr className="bg-rose-200 border-b border-rose-400 text-[13px] font-semibold text-rose-950">
                <th className="w-10 px-2 py-2 text-center border-r border-rose-300">#</th>
                <th className="w-28 px-2.5 py-2 border-r border-rose-300 whitespace-nowrap">
                  Time
                </th>
                <th className="px-2.5 py-2 border-r border-rose-300 whitespace-nowrap">
                  Note / Reason (Optional)
                </th>
                <th className="w-44 px-2.5 py-2 text-right border-r border-rose-300 whitespace-nowrap">
                  Amount Owed to Bikash (৳)
                </th>
                <th className="w-16 px-2 py-2 text-center" aria-label="Actions"></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((row, idx) => (
                <tr
                  key={row.id}
                  className="bg-[#FFF5F7] border-b border-rose-200 hover:bg-rose-50 h-10"
                >
                  <td className="px-2 py-1 text-center text-xs font-semibold text-rose-950 font-mono-num bg-rose-100/60 border-r border-rose-200">
                    {idx + 1}
                  </td>

                  <td className="px-2.5 py-1 text-[13px] text-slate-900 font-mono-num border-r border-rose-200 whitespace-nowrap">
                    {formatEntryTimeDisplay(row.entryTime)}
                  </td>

                  <td className="p-0 border-r border-rose-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'note')}
                      type="text"
                      value={getVal(row, 'note')}
                      placeholder="Add note"
                      aria-label="Bikash note"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftField(row.id, 'note', e.target.value)}
                      onBlur={() => void commitExisting(row, 'note')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/85 focus:ring-2 focus:ring-inset focus:ring-rose-600"
                    />
                  </td>

                  <td className="p-0 border-r border-rose-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'amount')}
                      type="number"
                      min={0}
                      value={getVal(row, 'amount')}
                      aria-label="Amount owed to Bikash"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setDraftField(row.id, 'amount', e.target.value)}
                      onBlur={() => void commitExisting(row, 'amount')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-right text-[14px] font-semibold font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/85 focus:ring-2 focus:ring-inset focus:ring-rose-600"
                    />
                  </td>

                  <td className="px-1 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void onDeleteEntry(row.id)}
                      title="Delete Bikash entry"
                      aria-label="Delete Bikash entry"
                      className="p-1.5 text-slate-600 hover:text-red-700 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}

              {/* Always-ready new Bikash entry row */}
              <tr className="bg-rose-100/60 border-b border-rose-300 h-11">
                <td className="px-2 py-1 text-center text-xs font-bold text-rose-950 bg-rose-200/70 border-r border-rose-300">
                  +
                </td>

                <td className="px-2.5 py-1 text-[13px] text-rose-950/85 font-medium border-r border-rose-300 whitespace-nowrap font-mono-num">
                  {savingNew ? 'Saving...' : 'Auto'}
                </td>

                <td className="p-0 border-r border-rose-300 h-11">
                  <input
                    ref={setCellRef('new', 'note')}
                    type="text"
                    placeholder="Note (optional, e.g. Ticket due / Cash out)"
                    value={draft.note}
                    aria-label="New Bikash note"
                    onChange={(e) => updateDraft((d) => ({ ...d, note: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitDraft();
                      }
                    }}
                    className="w-full h-full px-2.5 py-1 text-[14px] bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/85 focus:ring-2 focus:ring-inset focus:ring-rose-600"
                  />
                </td>

                <td className="p-0 border-r border-rose-300 h-11">
                  <input
                    ref={setCellRef('new', 'amount')}
                    type="number"
                    min={0}
                    placeholder="0"
                    value={draft.amount}
                    aria-label="New amount owed to Bikash"
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => updateDraft((d) => ({ ...d, amount: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitDraft();
                      }
                    }}
                    className="w-full h-full px-2.5 py-1 text-right text-[14px] font-semibold font-mono-num bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/85 focus:ring-2 focus:ring-inset focus:ring-rose-600"
                  />
                </td>

                <td className="px-1 py-1 text-center">
                  <button
                    type="button"
                    onClick={() => void commitDraft()}
                    disabled={savingNew}
                    className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer disabled:opacity-60"
                  >
                    Save
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="px-3 py-2.5 bg-rose-200/75 border-t border-rose-300 flex flex-wrap items-center justify-between gap-4 text-xs text-rose-950">
          <span className="font-medium">
            Saved Entries: <strong className="font-mono-num">{entries.length}</strong> · Separate from Live Summary
          </span>
          <span className="text-sm font-bold font-mono-num text-rose-950">
            Total Owed to Bikash: ৳{formatTaka(savedOnlyTotal)}
            {Number(draft.amount) > 0 && (
              <span className="ml-2 text-xs font-semibold text-rose-800">
                (With current input: ৳{formatTaka(totalBikashOwed)})
              </span>
            )}
          </span>
        </div>
      </div>
    </section>
  );
};
