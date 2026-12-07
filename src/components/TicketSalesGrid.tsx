import React, { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { calculateRowCommission } from '../lib/commission';
import { formatEntryTimeDisplay, formatEntryTimestamp, formatTaka } from '../lib/businessDay';
import {
  DEFAULT_OPERATOR_PLACES,
  DEFAULT_PLACES,
  type BusOperator,
  type CommissionOverride,
  type RouteFares,
  type TicketSale,
} from '../types/ledger';
import { ExcelComboboxCell } from './ExcelComboboxCell';
import { ExcelDateCell } from './ExcelDateCell';

interface TicketSalesGridProps {
  sales: TicketSale[];
  businessDate: string;
  operators: BusOperator[];
  overrides: CommissionOverride[];
  operatorPlaces: Record<string, string[]>;
  routeFares: RouteFares;
  onAddSale: (
    sale: Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUpdateSale: (
    saleId: string,
    patch: Partial<Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>>,
  ) => Promise<void>;
  onDeleteSale: (saleId: string) => Promise<void>;
  onAddOperator: (name: string) => Promise<void>;
  onAddCoach: (operatorName: string, coach: string) => Promise<void>;
  onAddPlace: (place: string, operatorName?: string) => Promise<void>;
}

interface DraftRow {
  operator: string;
  coachNumber: string;
  travelDate: string;
  toPlace: string;
  tickets: string;
  totalTaka: string;
  cashReceived: string;
  farePerTicket: string;
}

const calculateDue = (totalTaka: number, cashReceived: number): number =>
  Math.max(0, totalTaka - cashReceived);

const EDITABLE_COLS = [
  'operator',
  'coachNumber',
  'travelDate',
  'toPlace',
  'tickets',
  'totalTaka',
  'cashReceived',
  'due',
] as const;

type EditableCol = (typeof EDITABLE_COLS)[number];
type RowEditState = Partial<Record<EditableCol, string>> & { farePerTicket?: string };

export const TicketSalesGrid: React.FC<TicketSalesGridProps> = ({
  sales,
  businessDate,
  operators,
  overrides,
  operatorPlaces,
  routeFares,
  onAddSale,
  onUpdateSale,
  onDeleteSale,
  onAddOperator,
  onAddCoach,
  onAddPlace,
}) => {
  const defaultOperator = operators[0]?.name || 'Ena';

  const makeEmptyDraft = (opName = defaultOperator): DraftRow => ({
    operator: opName,
    coachNumber: '',
    travelDate: businessDate,
    toPlace: '',
    tickets: '',
    totalTaka: '',
    cashReceived: '',
    farePerTicket: '',
  });

  const [draft, setDraft] = useState<DraftRow>(() => makeEmptyDraft());
  const draftRef = useRef<DraftRow>(draft);
  const updateDraft = (updater: (prev: DraftRow) => DraftRow) => {
    const next = updater(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  };

  const [savingNew, setSavingNew] = useState(false);

  // Mobile quick-add inline helpers
  const [addingOp, setAddingOp] = useState(false);
  const [newOpText, setNewOpText] = useState('');
  const [addingCoach, setAddingCoach] = useState(false);
  const [newCoachText, setNewCoachText] = useState('');
  const [addingPlace, setAddingPlace] = useState(false);
  const [newPlaceText, setNewPlaceText] = useState('');

  const [editingValues, setEditingValues] = useState<Record<string, RowEditState>>({});
  const [addingPlaceForRow, setAddingPlaceForRow] = useState<string | null>(null);
  const editingRef = useRef<Record<string, RowEditState>>({});

  const cellRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const setCellRef = (rowKey: string, col: EditableCol) => (el: HTMLInputElement | null) => {
    cellRefs.current[`${rowKey}:${col}`] = el;
  };

  const focusCell = (rowKey: string, col: EditableCol) => {
    const el = cellRefs.current[`${rowKey}:${col}`];
    if (el) {
      el.focus();
      el.select?.();
    }
  };

  const focusNextCol = (rowKey: string, currentCol: EditableCol) => {
    const idx = EDITABLE_COLS.indexOf(currentCol);
    if (idx >= 0 && idx < EDITABLE_COLS.length - 1) {
      focusCell(rowKey, EDITABLE_COLS[idx + 1]);
    }
  };

  const getCoachesForOperator = (opName: string): string[] => {
    const found = operators.find(
      (o) => o.name.trim().toLowerCase() === opName.trim().toLowerCase(),
    );
    const routeCoachList = Object.entries(routeFares).find(
      ([name]) => name.trim().toLowerCase() === opName.trim().toLowerCase(),
    )?.[1];
    return Array.from(new Set([
      ...(found?.coaches ?? []),
      ...Object.keys(routeCoachList ?? {}),
    ]));
  };

  const operatorNames = operators.map((o) => o.name);

  const getToPlacesForOperator = (opName: string): string[] => {
    const defaultPlaces =
      Object.entries(DEFAULT_OPERATOR_PLACES).find(
        ([name]) => name.toLowerCase() === opName.trim().toLowerCase(),
      )?.[1] ?? DEFAULT_PLACES;
    const customPlaces =
      Object.entries(operatorPlaces).find(
        ([name]) => name.toLowerCase() === opName.trim().toLowerCase(),
      )?.[1] ?? [];
    return [...defaultPlaces, ...customPlaces];
  };

  const getToPlaces = (opName: string): string[] =>
    opName.trim() ? getToPlacesForOperator(opName) : DEFAULT_PLACES;

  const getFarePerTicket = (
    opName: string,
    coach: string,
    destination: string,
  ): number | undefined => {
    const fareList = Object.entries(routeFares).find(
      ([name]) => name.trim().toLowerCase() === opName.trim().toLowerCase(),
    )?.[1];
    const coachFares = Object.entries(fareList ?? {}).find(
      ([name]) => name.trim().toLowerCase() === coach.trim().toLowerCase(),
    )?.[1];
    const fare = coachFares?.find(
      (item) => item.destination.trim().toLowerCase() === destination.trim().toLowerCase(),
    )?.fare;
    return typeof fare === 'number' && Number.isFinite(fare) && fare >= 0
      ? fare
      : undefined;
  };

  const getToPlacesForCoach = (opName: string, coach: string): string[] => {
    const fares = Object.entries(routeFares).find(
      ([name]) => name.trim().toLowerCase() === opName.trim().toLowerCase(),
    )?.[1];
    const coachFares = Object.entries(fares ?? {}).find(
      ([name]) => name.trim().toLowerCase() === coach.trim().toLowerCase(),
    )?.[1];
    return coachFares?.length
      ? coachFares.map((item) => item.destination)
      : getToPlaces(opName);
  };

  const hasRouteFares = (opName: string, coach: string): boolean => {
    const fares = Object.entries(routeFares).find(
      ([name]) => name.trim().toLowerCase() === opName.trim().toLowerCase(),
    )?.[1];
    const coachFares = Object.entries(fares ?? {}).find(
      ([name]) => name.trim().toLowerCase() === coach.trim().toLowerCase(),
    )?.[1];
    return Boolean(coachFares?.length);
  };

  const updateDraftInput = (col: 'tickets' | 'toPlace', value: string) => {
    updateDraft((prev) => {
      const next = { ...prev, [col]: value };
      const fare = getFarePerTicket(next.operator, next.coachNumber, next.toPlace);
      next.farePerTicket = fare === undefined ? '' : String(fare);
      next.totalTaka =
        fare === undefined ? '' : String((Number(next.tickets) || 0) * fare);
      return next;
    });
  };

  const updateDraftOperator = (operator: string) => {
    updateDraft((prev) => ({
      ...prev,
      operator,
      coachNumber: '',
      toPlace: '',
      totalTaka: '',
      farePerTicket: '',
    }));
  };

  const updateDraftCoach = (coachNumber: string) => {
    updateDraft((prev) => ({
      ...prev,
      coachNumber,
      toPlace: '',
      totalTaka: '',
      farePerTicket: '',
    }));
  };

  const getRowFare = (row: TicketSale): number | undefined => {
    const pendingFare = editingValues[row.id]?.farePerTicket;
    if (pendingFare !== undefined) {
      return pendingFare === '' ? undefined : Number(pendingFare);
    }
    return row.farePerTicket ?? undefined;
  };

  const commitDraftRow = async () => {
    if (savingNew) return;
    const d = draftRef.current;
    const ticketsNum = Number(d.tickets) || 0;
    const totalNum = Number(d.totalTaka) || 0;
    const cashNum = d.cashReceived === '' ? 0 : Number(d.cashReceived) || 0;
    const dueNum = calculateDue(totalNum, cashNum);

    if (
      !d.operator.trim() ||
      (ticketsNum <= 0 &&
        totalNum <= 0 &&
        cashNum <= 0 &&
        dueNum === 0 &&
        !d.coachNumber.trim() &&
        !d.toPlace.trim())
    ) {
      return;
    }

    const commissionNum = calculateRowCommission(
      ticketsNum,
      d.operator,
      d.coachNumber,
      operators,
      overrides,
    );

    setSavingNew(true);
    try {
      await onAddSale({
        businessDate,
        entryDate: formatEntryTimestamp(new Date()),
        operator: d.operator.trim(),
        coachNumber: d.coachNumber.trim(),
        travelDate: d.travelDate || businessDate,
        fromPlace: '',
        toPlace: d.toPlace.trim(),
        tickets: ticketsNum,
        totalTaka: totalNum,
        cashReceived: cashNum,
        due: dueNum,
        commission: commissionNum,
        ...(d.farePerTicket !== ''
          ? { farePerTicket: Math.max(0, Number(d.farePerTicket) || 0) }
          : {}),
      });
      const reset = makeEmptyDraft(d.operator || defaultOperator);
      draftRef.current = reset;
      setDraft(reset);
      requestAnimationFrame(() => focusCell('new', 'operator'));
    } finally {
      setSavingNew(false);
    }
  };

  const getRowFieldVal = (row: TicketSale, col: EditableCol): string => {
    const override = editingValues[row.id]?.[col];
    if (override !== undefined) return override;
    if (col === 'tickets') return String(row.tickets);
    if (col === 'totalTaka') return String(row.totalTaka);
    if (col === 'cashReceived') return String(row.cashReceived);
    if (col === 'due') {
      const edits = editingValues[row.id];
      const total = edits?.totalTaka === undefined
        ? row.totalTaka
        : Math.max(0, Number(edits.totalTaka) || 0);
      const cash = edits?.cashReceived === undefined
        ? row.cashReceived
        : Math.max(0, Number(edits.cashReceived) || 0);
      return String(calculateDue(total, cash));
    }
    return String(row[col] ?? '');
  };

  const getRowFieldValSync = (row: TicketSale, col: EditableCol): string => {
    const override = editingRef.current[row.id]?.[col];
    if (override !== undefined) return override;
    if (col === 'tickets') return String(row.tickets);
    if (col === 'totalTaka') return String(row.totalTaka);
    if (col === 'cashReceived') return String(row.cashReceived);
    if (col === 'due') {
      const edits = editingRef.current[row.id];
      const total = edits?.totalTaka === undefined
        ? row.totalTaka
        : Math.max(0, Number(edits.totalTaka) || 0);
      const cash = edits?.cashReceived === undefined
        ? row.cashReceived
        : Math.max(0, Number(edits.cashReceived) || 0);
      return String(calculateDue(total, cash));
    }
    return String(row[col] ?? '');
  };

  const setRowFieldDraft = (rowId: string, col: EditableCol, val: string) => {
    const nextRow = { ...(editingRef.current[rowId] || {}), [col]: val };
    if (col === 'tickets' || col === 'toPlace') {
      const row = sales.find((item) => item.id === rowId);
      if (row) {
        const operator = nextRow.operator ?? row.operator;
        const coach = nextRow.coachNumber ?? row.coachNumber;
        const destination = nextRow.toPlace ?? row.toPlace;
        const tickets = nextRow.tickets ?? String(row.tickets);
        const fare = getFarePerTicket(operator, coach, destination);
        nextRow.farePerTicket = fare === undefined ? '' : String(fare);
        nextRow.totalTaka =
          fare === undefined ? '' : String((Number(tickets) || 0) * fare);
      }
    }
    const nextAll = { ...editingRef.current, [rowId]: nextRow };
    editingRef.current = nextAll;
    setEditingValues(nextAll);
  };

  const clearRowFieldDraft = (rowId: string, col?: EditableCol | 'farePerTicket') => {
    if (!editingRef.current[rowId]) return;
    const nextAll = { ...editingRef.current };
    if (col) {
      const nextRow = { ...nextAll[rowId] };
      delete nextRow[col];
      if (Object.keys(nextRow).length === 0) {
        delete nextAll[rowId];
      } else {
        nextAll[rowId] = nextRow;
      }
    } else {
      delete nextAll[rowId];
    }
    editingRef.current = nextAll;
    setEditingValues(nextAll);
  };

  const commitExistingCell = async (row: TicketSale, col: EditableCol, directValue?: string) => {
    const rawVal = directValue !== undefined ? directValue : getRowFieldValSync(row, col);
    const pending = editingRef.current[row.id];
    clearRowFieldDraft(row.id, col);
    if (col === 'tickets' || col === 'toPlace') {
      clearRowFieldDraft(row.id, 'totalTaka');
      clearRowFieldDraft(row.id, 'farePerTicket');
    }

    const nextOperator = col === 'operator' ? rawVal.trim() : row.operator;
    const nextCoach = col === 'coachNumber' ? rawVal.trim() : row.coachNumber;
    const nextTravelDate = col === 'travelDate' ? (rawVal || row.travelDate) : row.travelDate;
    const nextTo = col === 'toPlace' ? rawVal.trim() : row.toPlace;
    const nextTickets = col === 'tickets' ? Math.max(0, Number(rawVal) || 0) : row.tickets;
    const nextTotal = col === 'totalTaka'
      ? Math.max(0, Number(rawVal) || 0)
      : pending?.totalTaka !== undefined
        ? Math.max(0, Number(pending.totalTaka) || 0)
        : row.totalTaka;
    const nextFare = pending?.farePerTicket === undefined
      ? row.farePerTicket
      : pending.farePerTicket === ''
        ? null
        : Math.max(0, Number(pending.farePerTicket) || 0);
    const nextCash = col === 'cashReceived' ? Math.max(0, Number(rawVal) || 0) : row.cashReceived;
    const nextDue = calculateDue(nextTotal, nextCash);

    const patch: Partial<TicketSale> = {};
    if (col === 'operator' && nextOperator !== row.operator) patch.operator = nextOperator;
    if (col === 'coachNumber' && nextCoach !== row.coachNumber) patch.coachNumber = nextCoach;
    if (col === 'travelDate' && nextTravelDate !== row.travelDate) patch.travelDate = nextTravelDate;
    if (col === 'toPlace' && nextTo !== row.toPlace) patch.toPlace = nextTo;
    if (col === 'tickets' && nextTickets !== row.tickets) patch.tickets = nextTickets;
    if (col === 'totalTaka' && nextTotal !== row.totalTaka) patch.totalTaka = nextTotal;
    if (
      (col === 'tickets' || col === 'toPlace') &&
      pending?.totalTaka !== undefined &&
      nextTotal !== row.totalTaka
    ) patch.totalTaka = nextTotal;
    if (nextFare !== row.farePerTicket) patch.farePerTicket = nextFare;
    if (col === 'cashReceived' && nextCash !== row.cashReceived) patch.cashReceived = nextCash;
    if (
      (col === 'totalTaka' || col === 'cashReceived' || col === 'tickets' || col === 'toPlace') &&
      nextDue !== row.due
    ) {
      patch.due = nextDue;
    }

    if (Object.keys(patch).length === 0) return;

    patch.commission = calculateRowCommission(
      nextTickets,
      nextOperator,
      nextCoach,
      operators,
      overrides,
    );

    await onUpdateSale(row.id, patch);
  };

  // Save all pending edits in an existing row immediately on Enter, then move to new row
  const commitExistingRowAndMoveToNew = async (row: TicketSale) => {
    const pending = editingRef.current[row.id];
    if (pending) {
      const nextOperator = (pending.operator ?? row.operator).trim();
      const nextCoach = (pending.coachNumber ?? row.coachNumber).trim();
      const nextTravelDate = pending.travelDate || row.travelDate;
      const nextTo = (pending.toPlace ?? row.toPlace).trim();
      const nextTickets =
        pending.tickets !== undefined ? Math.max(0, Number(pending.tickets) || 0) : row.tickets;
      const nextTotal =
        pending.totalTaka !== undefined ? Math.max(0, Number(pending.totalTaka) || 0) : row.totalTaka;
      const nextFare = pending.farePerTicket === undefined
        ? row.farePerTicket
        : pending.farePerTicket === ''
          ? null
          : Math.max(0, Number(pending.farePerTicket) || 0);
      const nextCash =
        pending.cashReceived !== undefined
          ? Math.max(0, Number(pending.cashReceived) || 0)
          : row.cashReceived;
      const nextDue = calculateDue(nextTotal, nextCash);

      clearRowFieldDraft(row.id);

      const patch: Partial<TicketSale> = {};
      if (nextOperator !== row.operator) patch.operator = nextOperator;
      if (nextCoach !== row.coachNumber) patch.coachNumber = nextCoach;
      if (nextTravelDate !== row.travelDate) patch.travelDate = nextTravelDate;
      if (nextTo !== row.toPlace) patch.toPlace = nextTo;
      if (nextTickets !== row.tickets) patch.tickets = nextTickets;
      if (nextTotal !== row.totalTaka) patch.totalTaka = nextTotal;
      if (nextFare !== row.farePerTicket) patch.farePerTicket = nextFare;
      if (nextCash !== row.cashReceived) patch.cashReceived = nextCash;
      if (
        (pending.totalTaka !== undefined || pending.cashReceived !== undefined ||
          pending.tickets !== undefined || pending.toPlace !== undefined) &&
        nextDue !== row.due
      ) {
        patch.due = nextDue;
      }

      if (Object.keys(patch).length > 0) {
        patch.commission = calculateRowCommission(
          nextTickets,
          nextOperator,
          nextCoach,
          operators,
          overrides,
        );
        await onUpdateSale(row.id, patch);
      }
    }
    requestAnimationFrame(() => focusCell('new', 'operator'));
  };

  const draftTickets = Number(draft.tickets) || 0;
  const draftTotal = Number(draft.totalTaka) || 0;
  const draftCash = Number(draft.cashReceived) || 0;
  const draftDue = String(calculateDue(draftTotal, draftCash));
  const draftCommission = calculateRowCommission(
    draftTickets,
    draft.operator,
    draft.coachNumber,
    operators,
    overrides,
  );

  return (
    <section className="bg-blue-100 border-2 border-blue-500 rounded-2xl md:rounded-sm overflow-hidden">
      <div className="px-3.5 py-3 md:px-3 md:py-2.5 bg-blue-600 text-white border-b border-blue-500 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base md:text-sm font-bold text-white">
          Ticket Sales Sheet
        </h2>
        <span className="md:hidden text-xs font-semibold font-mono-num text-blue-100">
          {sales.length} saved
        </span>
      </div>

      {/* Mobile Native Card Layout */}
      <div className="md:hidden p-3 space-y-4 bg-[#F5F9FF]">
        {/* Add New Ticket Sale Card */}
        <div className="bg-white border-2 border-blue-400 rounded-2xl p-4 space-y-3.5 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-blue-950">
              + New Ticket Sale
            </h3>
            <span className="text-xs font-semibold text-blue-700 font-mono-num">
              {savingNew ? 'Saving...' : 'Auto time'}
            </span>
          </div>

          {/* Operator Tap Buttons */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-blue-950">Operator</label>
              <button
                type="button"
                onClick={() => setAddingOp((v) => !v)}
                className="text-xs font-bold text-blue-700 px-2 py-1 rounded-lg hover:bg-blue-50 cursor-pointer"
              >
                {addingOp ? 'Cancel' : '+ Add Operator'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {operatorNames.map((op) => {
                const active = draft.operator.trim().toLowerCase() === op.toLowerCase();
                return (
                  <button
                    key={op}
                    type="button"
                    onClick={() => updateDraftOperator(op)}
                    className={`min-h-[44px] px-3.5 py-2 text-sm font-bold rounded-xl border cursor-pointer transition-colors ${
                      active
                        ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                        : 'bg-blue-50/70 text-blue-950 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {op}
                  </button>
                );
              })}
            </div>
            {addingOp && (
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={newOpText}
                  onChange={(e) => setNewOpText(e.target.value)}
                  placeholder="New operator name"
                  className="flex-1 min-h-[44px] px-3 py-1.5 text-base border border-blue-300 rounded-xl bg-white outline-none focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const clean = newOpText.trim();
                    if (!clean) return;
                    await onAddOperator(clean);
                    updateDraftOperator(clean);
                    setNewOpText('');
                    setAddingOp(false);
                  }}
                  className="min-h-[44px] px-4 bg-blue-600 text-white text-sm font-bold rounded-xl cursor-pointer"
                >
                  Add
                </button>
              </div>
            )}
          </div>

          {/* Coach & Travel Date */}
          <div className="grid grid-cols-1 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-blue-950">Coach Number</label>
                <button
                  type="button"
                  onClick={() => setAddingCoach((v) => !v)}
                  className="text-xs font-bold text-blue-700 px-2 py-0.5 rounded-lg hover:bg-blue-50 cursor-pointer"
                >
                  {addingCoach ? 'Cancel' : '+ Add Coach'}
                </button>
              </div>
              <select
                value={draft.coachNumber}
                onChange={(e) => updateDraftCoach(e.target.value)}
                className="w-full min-h-[48px] px-3 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              >
                <option value="">Select coach (optional)</option>
                {getCoachesForOperator(draft.operator).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                {draft.coachNumber &&
                  !getCoachesForOperator(draft.operator).includes(draft.coachNumber) && (
                    <option value={draft.coachNumber}>{draft.coachNumber}</option>
                  )}
              </select>
              {addingCoach && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={newCoachText}
                    onChange={(e) => setNewCoachText(e.target.value)}
                    placeholder="e.g. 205 CTG"
                    className="flex-1 min-h-[44px] px-3 py-1.5 text-base border border-blue-300 rounded-xl bg-white outline-none focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const clean = newCoachText.trim();
                      if (!clean) return;
                      await onAddCoach(draft.operator, clean);
                      updateDraftCoach(clean);
                      setNewCoachText('');
                      setAddingCoach(false);
                    }}
                    className="min-h-[44px] px-4 bg-blue-600 text-white text-sm font-bold rounded-xl cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Travel Date (DD/MM/YYYY)
              </label>
              <div className="h-12 border border-blue-300 rounded-xl bg-blue-50/40 overflow-hidden">
                <ExcelDateCell
                  mobileLarge
                  value={draft.travelDate}
                  ariaLabel="New row travel date"
                  onChange={(val) => updateDraft((d) => ({ ...d, travelDate: val }))}
                  onEnterRow={() => void commitDraftRow()}
                />
              </div>
            </div>
          </div>

          {/* To Selector */}
          <div className="grid grid-cols-1 gap-2.5">
            <div>
              <div className="mb-1">
                <label className="text-xs font-bold text-blue-950">To</label>
              </div>
              {hasRouteFares(draft.operator, draft.coachNumber) ? (
                <input
                  type="text"
                  list="draft-route-fares"
                  value={draft.toPlace}
                  onChange={(e) => updateDraftInput('toPlace', e.target.value)}
                  placeholder="Choose or type destination"
                  className="w-full min-h-[48px] px-2.5 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                />
              ) : (
                <div className="flex gap-2">
                  <input
                    type="text"
                    list="draft-to-places"
                    value={draft.toPlace}
                    onChange={(e) => updateDraftInput('toPlace', e.target.value)}
                    placeholder="Type or choose destination"
                    className="w-full min-h-[48px] px-2.5 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setAddingPlace(true);
                      setNewPlaceText('');
                    }}
                    className="shrink-0 min-h-[48px] px-3 text-xs font-semibold text-blue-700 border border-blue-300 rounded-xl"
                  >
                    Add place
                  </button>
                </div>
              )}
              {hasRouteFares(draft.operator, draft.coachNumber) && (
                <datalist id="draft-route-fares">
                  {getToPlacesForCoach(draft.operator, draft.coachNumber).map((place) => (
                    <option key={place} value={place} />
                  ))}
                </datalist>
              )}
              {!hasRouteFares(draft.operator, draft.coachNumber) && (
                <datalist id="draft-to-places">
                  {getToPlaces(draft.operator).map((place) => (
                    <option key={place} value={place} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          {addingPlace && (
            <div className="flex gap-2">
              <input
                type="text"
                value={newPlaceText}
                onChange={(e) => setNewPlaceText(e.target.value)}
                placeholder="New To place"
                className="flex-1 min-h-[44px] px-3 py-1.5 text-base border border-blue-300 rounded-xl bg-white outline-none focus:border-blue-600"
              />
              <button
                type="button"
                onClick={async () => {
                  const clean = newPlaceText.trim();
                  if (!clean) return;
                  await onAddPlace(clean, draftRef.current.operator);
                  updateDraftInput('toPlace', clean);
                  setNewPlaceText('');
                  setAddingPlace(false);
                }}
                className="min-h-[44px] px-4 bg-blue-600 text-white text-sm font-bold rounded-xl cursor-pointer"
              >
                Add
              </button>
            </div>
          )}

          {/* 2x2 Large Numeric Keypad Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Tickets
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={draft.tickets}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateDraftInput('tickets', e.target.value)}
                className="w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Total Taka (৳)
                {draft.farePerTicket !== '' && (
                  <span className="ml-1 font-normal text-slate-500">
                    Fare: ৳{formatTaka(Number(draft.farePerTicket))}/ticket
                  </span>
                )}
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={draft.totalTaka}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateDraft((d) => ({ ...d, totalTaka: e.target.value }))}
                className="w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Cash Received (৳)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={draft.cashReceived}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateDraft((d) => ({ ...d, cashReceived: e.target.value }))}
                className="w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Due
              </label>
              <input
                type="number"
                inputMode="numeric"
                value={draftDue}
                onFocus={(e) => e.currentTarget.select()}
                readOnly
                className={`w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600 ${
                  Number(draftDue) > 0 ? 'text-red-700' : 'text-slate-950'
                }`}
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1 text-sm font-mono-num text-blue-950">
            <span className="font-sans text-xs font-bold text-slate-700">Auto Commission</span>
            <strong className="text-base text-emerald-800">৳{formatTaka(draftCommission)}</strong>
          </div>

          <button
            type="button"
            onClick={() => void commitDraftRow()}
            disabled={savingNew}
            className="w-full min-h-[52px] px-4 py-3 text-base font-bold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 rounded-xl cursor-pointer disabled:opacity-60 shadow-sm"
          >
            {savingNew ? 'Saving...' : 'Save Ticket Sale'}
          </button>
        </div>

        {/* Saved Ticket Sale Cards */}
        {sales.map((row, idx) => {
          const rowOp = getRowFieldVal(row, 'operator');
          const rowCoach = getRowFieldVal(row, 'coachNumber');
          const rowCoaches = getCoachesForOperator(rowOp);
          const rowTo = getRowFieldVal(row, 'toPlace');
          const liveFare = getRowFare(row);
          const liveTickets = Number(getRowFieldVal(row, 'tickets')) || 0;
          const liveDueNum = Number(getRowFieldVal(row, 'due')) || 0;
          const liveCommission = calculateRowCommission(
            liveTickets,
            rowOp,
            rowCoach,
            operators,
            overrides,
          );

          return (
            <div
              key={row.id}
              className="bg-white border border-blue-300 rounded-2xl p-4 space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-100">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 text-xs font-bold font-mono-num bg-blue-100 text-blue-950 rounded-lg">
                    #{idx + 1}
                  </span>
                  <span className="text-sm font-medium font-mono-num text-slate-700">
                    {formatEntryTimeDisplay(row.entryDate)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void onDeleteSale(row.id)}
                  title="Delete row"
                  aria-label="Delete row"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-red-600 hover:bg-red-50 rounded-xl cursor-pointer"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Operator</label>
                  <select
                    value={rowOp}
                    onChange={(e) => {
                      setRowFieldDraft(row.id, 'operator', e.target.value);
                      void commitExistingCell(row, 'operator', e.target.value);
                    }}
                    className="w-full min-h-[46px] px-2.5 py-1.5 text-base font-semibold text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  >
                    {operatorNames.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                    {rowOp && !operatorNames.includes(rowOp) && (
                      <option value={rowOp}>{rowOp}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Coach</label>
                  <select
                    value={rowCoach}
                    onChange={(e) => {
                      setRowFieldDraft(row.id, 'coachNumber', e.target.value);
                      void commitExistingCell(row, 'coachNumber', e.target.value);
                    }}
                    className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  >
                    <option value="">None</option>
                    {rowCoaches.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    {rowCoach && !rowCoaches.includes(rowCoach) && (
                      <option value={rowCoach}>{rowCoach}</option>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Travel Date</label>
                <div className="h-12 border border-blue-200 rounded-xl bg-blue-50/30 overflow-hidden">
                  <ExcelDateCell
                    mobileLarge
                    value={getRowFieldVal(row, 'travelDate')}
                    ariaLabel="Travel date"
                    onChange={(val) => {
                      setRowFieldDraft(row.id, 'travelDate', val);
                      void commitExistingCell(row, 'travelDate', val);
                    }}
                    onBlurCommit={(val) => void commitExistingCell(row, 'travelDate', val)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">To</label>
                  {hasRouteFares(rowOp, rowCoach) ? (
                    <input
                      type="text"
                      list={`row-route-fares-${row.id}`}
                      value={rowTo}
                      onChange={(e) => setRowFieldDraft(row.id, 'toPlace', e.target.value)}
                      onBlur={() => void commitExistingCell(row, 'toPlace')}
                      placeholder="Choose or type destination"
                      className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                    />
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        list={`row-to-${row.id}`}
                        value={rowTo}
                        onChange={(e) => setRowFieldDraft(row.id, 'toPlace', e.target.value)}
                        onBlur={() => void commitExistingCell(row, 'toPlace')}
                        placeholder="Type or choose destination"
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setAddingPlaceForRow(row.id);
                          setNewPlaceText('');
                        }}
                        className="shrink-0 min-h-[46px] px-3 text-xs font-semibold text-blue-700 border border-blue-300 rounded-xl"
                      >
                        Add place
                      </button>
                    </div>
                  )}
                  {hasRouteFares(rowOp, rowCoach) ? (
                    <datalist id={`row-route-fares-${row.id}`}>
                      {getToPlacesForCoach(rowOp, rowCoach).map((place) => (
                        <option key={place} value={place} />
                      ))}
                    </datalist>
                  ) : (
                    <datalist id={`row-to-${row.id}`}>
                      {getToPlaces(rowOp).map((place) => (
                        <option key={place} value={place} />
                      ))}
                    </datalist>
                  )}
                  {addingPlaceForRow === row.id && (
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        value={newPlaceText}
                        onChange={(e) => setNewPlaceText(e.target.value)}
                        placeholder="New To place"
                        className="flex-1 min-h-[44px] px-3 py-1.5 text-base border border-blue-300 rounded-xl bg-white outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const clean = newPlaceText.trim();
                          if (!clean) return;
                          await onAddPlace(clean, rowOp);
                          setRowFieldDraft(row.id, 'toPlace', clean);
                          await commitExistingCell(row, 'toPlace', clean);
                          setNewPlaceText('');
                          setAddingPlaceForRow(null);
                        }}
                        className="min-h-[44px] px-4 bg-blue-600 text-white text-sm font-bold rounded-xl cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Tickets</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={getRowFieldVal(row, 'tickets')}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRowFieldDraft(row.id, 'tickets', e.target.value)}
                    onBlur={() => void commitExistingCell(row, 'tickets')}
                    className="w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Total Taka (৳)
                    {liveFare !== undefined && (
                      <span className="ml-1 font-normal text-slate-500">
                        Fare: ৳{formatTaka(liveFare)}/ticket
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={getRowFieldVal(row, 'totalTaka')}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRowFieldDraft(row.id, 'totalTaka', e.target.value)}
                    onBlur={() => void commitExistingCell(row, 'totalTaka')}
                    className="w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Cash Received (৳)</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={getRowFieldVal(row, 'cashReceived')}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRowFieldDraft(row.id, 'cashReceived', e.target.value)}
                    onBlur={() => void commitExistingCell(row, 'cashReceived')}
                    className="w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Due</label>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={getRowFieldVal(row, 'due')}
                    onFocus={(e) => e.currentTarget.select()}
                    readOnly
                    onBlur={() => void commitExistingCell(row, 'due')}
                    className={`w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600 ${
                      liveDueNum > 0 ? 'text-red-700' : 'text-slate-950'
                    }`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-blue-100 text-sm font-mono-num">
                <span className="font-sans text-xs font-bold text-slate-700">Commission</span>
                <strong className="text-emerald-800">৳{formatTaka(liveCommission)}</strong>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Excel Table Layout (Preserved) */}
      <div className="hidden md:block overflow-x-auto excel-grid-scroll bg-[#F5F9FF]">
        <table className="w-full border-collapse text-left min-w-[1160px]">
          <thead>
            <tr className="bg-blue-200 border-b border-blue-400 text-[13px] font-semibold text-blue-950">
              <th className="w-10 px-2 py-2 text-center border-r border-blue-300">#</th>
              <th className="w-32 px-2.5 py-2 border-r border-blue-300 whitespace-nowrap">Date of entry</th>
              <th className="w-36 px-2.5 py-2 border-r border-blue-300 whitespace-nowrap">Operator</th>
              <th className="w-32 px-2.5 py-2 border-r border-blue-300 whitespace-nowrap">Coach number</th>
              <th className="w-36 px-2.5 py-2 border-r border-blue-300 whitespace-nowrap">Travel date</th>
              <th className="w-32 px-2.5 py-2 border-r border-blue-300 whitespace-nowrap">To</th>
              <th className="w-20 px-2.5 py-2 text-right border-r border-blue-300 whitespace-nowrap">Tickets</th>
              <th className="w-28 px-2.5 py-2 text-right border-r border-blue-300 whitespace-nowrap">Total taka</th>
              <th className="w-28 px-2.5 py-2 text-right border-r border-blue-300 whitespace-nowrap">Cash received</th>
              <th className="w-24 px-2.5 py-2 text-right border-r border-blue-300 whitespace-nowrap">Due</th>
              <th className="w-28 px-2.5 py-2 text-right border-r border-blue-300 whitespace-nowrap">Commission</th>
              <th className="w-12 px-2 py-2 text-center" aria-label="Actions"></th>
            </tr>
          </thead>
          <tbody>
            {sales.map((row, idx) => {
              const rowCoaches = getCoachesForOperator(
                getRowFieldVal(row, 'operator'),
              );
              const liveTickets = Number(getRowFieldVal(row, 'tickets')) || 0;
              const liveDueNum = Number(getRowFieldVal(row, 'due')) || 0;
              const liveFare = getRowFare(row);
              const liveCommission = calculateRowCommission(
                liveTickets,
                getRowFieldVal(row, 'operator'),
                getRowFieldVal(row, 'coachNumber'),
                operators,
                overrides,
              );

              return (
                <tr
                  key={row.id}
                  className="bg-[#F5F9FF] border-b border-blue-200 hover:bg-blue-50 h-10"
                >
                  <td className="px-2 py-1 text-center text-xs font-semibold text-blue-950 font-mono-num bg-blue-100/50 border-r border-blue-200">
                    {idx + 1}
                  </td>

                  <td className="px-2.5 py-1 text-[13px] text-slate-900 border-r border-blue-200 whitespace-nowrap font-mono-num">
                    {formatEntryTimeDisplay(row.entryDate)}
                  </td>

                  <td className="p-0 border-r border-slate-200 h-10">
                    <ExcelComboboxCell
                      value={getRowFieldVal(row, 'operator')}
                      options={operatorNames}
                      addLabel="Add new operator"
                      ariaLabel="Operator"
                      inputRef={setCellRef(row.id, 'operator')}
                      onChange={(val) => {
                        setRowFieldDraft(row.id, 'operator', val);
                        void commitExistingCell(row, 'operator', val);
                      }}
                      onAddNewOption={onAddOperator}
                      onNavigateNext={() => focusNextCol(row.id, 'operator')}
                      onEnterRow={() => void commitExistingRowAndMoveToNew(row)}
                    />
                  </td>

                  <td className="p-0 border-r border-slate-200 h-10">
                    <ExcelComboboxCell
                      value={getRowFieldVal(row, 'coachNumber')}
                      options={rowCoaches}
                      addLabel="Add new coach"
                      ariaLabel="Coach number"
                      inputRef={setCellRef(row.id, 'coachNumber')}
                      onChange={(val) => {
                        setRowFieldDraft(row.id, 'coachNumber', val);
                        void commitExistingCell(row, 'coachNumber', val);
                      }}
                      onAddNewOption={(coach) =>
                        onAddCoach(getRowFieldVal(row, 'operator'), coach)
                      }
                      onNavigateNext={() => focusNextCol(row.id, 'coachNumber')}
                      onEnterRow={() => void commitExistingRowAndMoveToNew(row)}
                    />
                  </td>

                  <td className="p-0 border-r border-blue-200 h-10">
                    <ExcelDateCell
                      value={getRowFieldVal(row, 'travelDate')}
                      ariaLabel="Travel date"
                      inputRef={setCellRef(row.id, 'travelDate')}
                      onChange={(val) => {
                        setRowFieldDraft(row.id, 'travelDate', val);
                        void commitExistingCell(row, 'travelDate', val);
                      }}
                      onBlurCommit={(val) => void commitExistingCell(row, 'travelDate', val)}
                      onEnterRow={() => void commitExistingRowAndMoveToNew(row)}
                    />
                  </td>

                  <td className="p-0 border-r border-slate-200 h-10">
                    <ExcelComboboxCell
                      value={getRowFieldVal(row, 'toPlace')}
                      options={getToPlacesForCoach(
                        getRowFieldVal(row, 'operator'),
                        getRowFieldVal(row, 'coachNumber'),
                      )}
                      addLabel="Add new place"
                      ariaLabel="To place"
                      inputRef={setCellRef(row.id, 'toPlace')}
                      onChange={(val) => {
                        setRowFieldDraft(row.id, 'toPlace', val);
                        void commitExistingCell(row, 'toPlace', val);
                      }}
                      onAddNewOption={hasRouteFares(
                        getRowFieldVal(row, 'operator'),
                        getRowFieldVal(row, 'coachNumber'),
                      )
                        ? undefined
                        : (place) => onAddPlace(place, getRowFieldVal(row, 'operator'))}
                      onNavigateNext={() => focusNextCol(row.id, 'toPlace')}
                      onEnterRow={() => void commitExistingRowAndMoveToNew(row)}
                    />
                  </td>

                  <td className="p-0 border-r border-blue-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'tickets')}
                      type="number"
                      min={0}
                      value={getRowFieldVal(row, 'tickets')}
                      aria-label="Tickets"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setRowFieldDraft(row.id, 'tickets', e.target.value)}
                      onBlur={() => void commitExistingCell(row, 'tickets')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 border-r border-blue-200 h-10">
                    <div className="px-1.5 py-0.5">
                      <input
                        ref={setCellRef(row.id, 'totalTaka')}
                        type="number"
                        min={0}
                        value={getRowFieldVal(row, 'totalTaka')}
                        aria-label="Total taka"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setRowFieldDraft(row.id, 'totalTaka', e.target.value)}
                        onBlur={() => void commitExistingCell(row, 'totalTaka')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitExistingRowAndMoveToNew(row);
                          }
                        }}
                        className="w-full px-1 py-0.5 text-right text-[14px] font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                      />
                      {liveFare !== undefined && (
                        <div className="text-[10px] text-slate-500 text-right whitespace-nowrap">
                          ৳{formatTaka(liveFare)}/ticket
                        </div>
                      )}
                    </div>
                  </td>

                  <td className="p-0 border-r border-blue-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'cashReceived')}
                      type="number"
                      min={0}
                      value={getRowFieldVal(row, 'cashReceived')}
                      aria-label="Cash received"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setRowFieldDraft(row.id, 'cashReceived', e.target.value)}
                      onBlur={() => void commitExistingCell(row, 'cashReceived')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 border-r border-blue-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'due')}
                      type="number"
                      value={getRowFieldVal(row, 'due')}
                      aria-label="Due"
                      onFocus={(e) => e.currentTarget.select()}
                      readOnly
                      onBlur={() => void commitExistingCell(row, 'due')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className={`w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600 ${
                        liveDueNum > 0 ? 'text-red-700 font-semibold' : 'text-slate-950'
                      }`}
                    />
                  </td>

                  <td className="px-2.5 py-1 text-right text-[14px] font-mono-num text-blue-950 font-medium border-r border-blue-200 bg-blue-100/40">
                    {formatTaka(liveCommission)}
                  </td>

                  <td className="px-1 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void onDeleteSale(row.id)}
                      title="Delete row"
                      aria-label="Delete row"
                      className="p-1.5 text-slate-600 hover:text-red-600 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}

            {/* Always-ready empty entry row at the bottom */}
            <tr className="bg-blue-100/55 border-b border-blue-300 h-11">
              <td className="px-2 py-1 text-center text-xs font-bold text-blue-950 bg-blue-200/60 border-r border-blue-300">
                +
              </td>

              <td className="px-2.5 py-1 text-[13px] text-blue-950/80 font-medium border-r border-blue-300 whitespace-nowrap font-mono-num">
                {savingNew ? 'Saving...' : 'Auto'}
              </td>

              <td className="p-0 border-r border-slate-300 h-11">
                <ExcelComboboxCell
                  value={draft.operator}
                  options={operatorNames}
                  placeholder="Operator"
                  addLabel="Add new operator"
                  ariaLabel="New row operator"
                  inputRef={setCellRef('new', 'operator')}
                  onChange={(val) =>
                    updateDraftOperator(val)
                  }
                  onAddNewOption={onAddOperator}
                  onNavigateNext={() => focusNextCol('new', 'operator')}
                  onEnterRow={() => void commitDraftRow()}
                />
              </td>

              <td className="p-0 border-r border-slate-300 h-11">
                <ExcelComboboxCell
                  value={draft.coachNumber}
                  options={getCoachesForOperator(draft.operator)}
                  placeholder="Coach"
                  addLabel="Add new coach"
                  ariaLabel="New row coach number"
                  inputRef={setCellRef('new', 'coachNumber')}
                  onChange={updateDraftCoach}
                  onAddNewOption={(coach) => onAddCoach(draftRef.current.operator, coach)}
                  onNavigateNext={() => focusNextCol('new', 'coachNumber')}
                  onEnterRow={() => void commitDraftRow()}
                />
              </td>

              <td className="p-0 border-r border-blue-300 h-11">
                <ExcelDateCell
                  value={draft.travelDate}
                  ariaLabel="New row travel date"
                  inputRef={setCellRef('new', 'travelDate')}
                  onChange={(val) => updateDraft((d) => ({ ...d, travelDate: val }))}
                  onEnterRow={() => void commitDraftRow()}
                />
              </td>

              <td className="p-0 border-r border-slate-300 h-11">
                <ExcelComboboxCell
                  value={draft.toPlace}
                  options={getToPlacesForCoach(draft.operator, draft.coachNumber)}
                  placeholder="To"
                  addLabel="Add new place"
                  ariaLabel="New row to place"
                  inputRef={setCellRef('new', 'toPlace')}
                  onChange={(val) => updateDraftInput('toPlace', val)}
                  onAddNewOption={hasRouteFares(draft.operator, draft.coachNumber)
                    ? undefined
                    : (place) => onAddPlace(place, draftRef.current.operator)}
                  onNavigateNext={() => focusNextCol('new', 'toPlace')}
                  onEnterRow={() => void commitDraftRow()}
                />
              </td>

              <td className="p-0 border-r border-blue-300 h-11">
                <input
                  ref={setCellRef('new', 'tickets')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.tickets}
                  aria-label="New row tickets"
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => updateDraftInput('tickets', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>

              <td className="p-0 border-r border-blue-300 h-11">
                <div className="px-1.5 py-0.5">
                  <input
                    ref={setCellRef('new', 'totalTaka')}
                    type="number"
                    min={0}
                    placeholder="0"
                    value={draft.totalTaka}
                    aria-label="New row total taka"
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => updateDraft((d) => ({ ...d, totalTaka: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitDraftRow();
                      }
                    }}
                    className="w-full px-1 py-0.5 text-right text-[14px] font-mono-num bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                  />
                  {draft.farePerTicket !== '' && (
                    <div className="text-[10px] text-slate-500 text-right whitespace-nowrap">
                      ৳{formatTaka(Number(draft.farePerTicket))}/ticket
                    </div>
                  )}
                </div>
              </td>

              <td className="p-0 border-r border-blue-300 h-11">
                <input
                  ref={setCellRef('new', 'cashReceived')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.cashReceived}
                  aria-label="New row cash received"
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => updateDraft((d) => ({ ...d, cashReceived: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>

              <td className="p-0 border-r border-blue-300 h-11">
                <input
                  ref={setCellRef('new', 'due')}
                  type="number"
                  value={draftDue}
                  aria-label="New row due"
                  onFocus={(e) => e.currentTarget.select()}
                  readOnly
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className={`w-full h-full px-2.5 py-1 text-right text-[14px] font-mono-num bg-transparent placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600 ${
                    Number(draftDue) > 0 ? 'text-red-700 font-semibold' : 'text-slate-950'
                  }`}
                />
              </td>

              <td className="px-2.5 py-1 text-right text-[14px] font-mono-num text-blue-950 font-medium border-r border-blue-300 bg-blue-100/50">
                {formatTaka(draftCommission)}
              </td>

              <td className="px-1 py-1 text-center">
                <button
                  type="button"
                  onClick={() => void commitDraftRow()}
                  disabled={savingNew}
                  title="Save row (Enter)"
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
                >
                  Save
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
};
