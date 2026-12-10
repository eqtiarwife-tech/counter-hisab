import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { calculateRowCommission, calculateSaleCommission } from '../lib/commission';
import {
  formatEntryDateDisplay,
  formatEntryTimeDisplay,
  formatEntryTimestamp,
  formatTaka,
} from '../lib/businessDay';
import { SUPPORTED_OPERATORS, type TicketScanValues } from '../lib/ticketScan';
import {
  type BusOperator,
  type RouteFares,
  type TicketSale,
} from '../types/ledger';
import { ExcelDateCell } from './ExcelDateCell';
import { primeTicketScanAudio, TicketScannerModal } from './TicketScannerModal';
import {
  GeminiTicketScannerModal,
  primeGeminiScanAudio,
} from './GeminiTicketScannerModal';

interface TicketSalesGridProps {
  sales: TicketSale[];
  businessDate: string;
  operators: BusOperator[];
  routeFares: RouteFares;
  onAddSale: (
    sale: Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<string>;
  onUpdateSale: (
    saleId: string,
    patch: Partial<Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>>,
  ) => Promise<void>;
  onDeleteSale: (saleId: string) => Promise<void>;
}

interface DraftRow {
  operator: string;
  passengerName: string;
  phoneNumber: string;
  coachNumber: string;
  travelDate: string;
  toPlace: string;
  tickets: string;
  totalTaka: string;
  cashReceived: string;
  farePerTicket: string;
}

const calculateDue = (
  totalTaka: number,
  cashReceived: number,
  cashEntered = cashReceived > 0,
): number => cashEntered ? Math.max(0, totalTaka - cashReceived) : 0;

const EDITABLE_COLS = [
  'operator',
  'passengerName',
  'phoneNumber',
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
  routeFares,
  onAddSale,
  onUpdateSale,
  onDeleteSale,
}) => {
  const makeEmptyDraft = (): DraftRow => ({
    operator: '',
    passengerName: '',
    phoneNumber: '',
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
    draftDirtyRef.current = true;
    setDraftSaveError('');
    setDraft(next);
  };

  const [savingNew, setSavingNew] = useState(false);
  const [draftSaveError, setDraftSaveError] = useState('');
  const [rowSaveError, setRowSaveError] = useState('');
  const draftDirtyRef = useRef(false);
  const draftSaleIdRef = useRef<string | null>(null);
  const [draftSaleId, setDraftSaleId] = useState<string | null>(null);
  const draftEntryDateRef = useRef('');
  const draftSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const draftSaveTimerRef = useRef<number | null>(null);
  const rowSaveQueuesRef = useRef<Record<string, Promise<void>>>({});

  const [editingValues, setEditingValues] = useState<Record<string, RowEditState>>({});
  const editingRef = useRef<Record<string, RowEditState>>({});
  const [scannerOpen, setScannerOpen] = useState(false);
  const [geminiScannerOpen, setGeminiScannerOpen] = useState(false);
  const [geminiFallbackMessage, setGeminiFallbackMessage] = useState('');
  const geminiFallbackTimerRef = useRef<number | null>(null);
  const [recentScanId, setRecentScanId] = useState<string | null>(null);
  const [undoingScan, setUndoingScan] = useState(false);
  const recentScanTimerRef = useRef<number | null>(null);
  const mobileCashInputRef = useRef<HTMLInputElement | null>(null);

  const cellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  const setCellRef = (rowKey: string, col: EditableCol) => (
    el: HTMLInputElement | HTMLSelectElement | null,
  ) => {
    cellRefs.current[`${rowKey}:${col}`] = el;
  };

  const focusCell = (rowKey: string, col: EditableCol) => {
    const el = cellRefs.current[`${rowKey}:${col}`];
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement) el.select();
    }
  };

  const focusNextCol = (rowKey: string, currentCol: EditableCol) => {
    const idx = EDITABLE_COLS.indexOf(currentCol);
    if (idx >= 0 && idx < EDITABLE_COLS.length - 1) {
      focusCell(rowKey, EDITABLE_COLS[idx + 1]);
    }
  };

  const getCoachesForOperator = (opName: string): string[] => {
    const routeCoachList = Object.entries(routeFares).find(
      ([name]) => name.trim().toLowerCase() === opName.trim().toLowerCase(),
    )?.[1];
    return Object.keys(routeCoachList ?? {});
  };

  const operatorNames: readonly string[] = SUPPORTED_OPERATORS;
  const visibleSales = sales.filter((row) => row.id !== draftSaleId);
  const newestFirstSales = [...visibleSales].reverse();

  const queueExistingRowSave = (
    rowId: string,
    patch: Partial<Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>>,
  ): Promise<void> => {
    const previous = rowSaveQueuesRef.current[rowId] ?? Promise.resolve();
    const save = previous.catch(() => undefined).then(() => onUpdateSale(rowId, patch));
    rowSaveQueuesRef.current[rowId] = save;
    return save;
  };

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
    return coachFares?.map((item) => item.destination) ?? [];
  };

  const hasRouteFares = (opName: string, coach: string): boolean => {
    return getToPlacesForCoach(opName, coach).length > 0;
  };

  const updateDraftInput = (col: 'tickets' | 'toPlace', value: string) => {
    updateDraft((prev) => {
      const next = { ...prev, [col]: value };
      if (col === 'toPlace' && value && !next.tickets) {
        next.tickets = '1';
      }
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

  const addScannedTicket = async (values: TicketScanValues): Promise<void> => {
    const tickets = Math.max(0, Number(values.tickets) || 0);
    const totalTaka = Math.max(0, Number(values.totalTaka) || 0);
    const cashReceived = Math.max(0, Number(values.cashReceived) || 0);
    const saleId = await onAddSale({
      businessDate,
      entryDate: formatEntryTimestamp(new Date()),
      operator: values.operator.trim(),
      passengerName: values.passengerName.trim(),
      phoneNumber: values.phoneNumber.replace(/\D/g, ''),
      coachNumber: values.coachNumber.trim(),
      travelDate: values.travelDate,
      fromPlace: '',
      toPlace: values.toPlace.trim(),
      tickets,
      totalTaka,
      cashReceived,
      due: calculateDue(totalTaka, cashReceived, values.cashReceived.trim() !== ''),
      commission: calculateRowCommission(tickets, values.operator, operators, values.coachNumber),
      farePerTicket: null,
    });
    if (recentScanTimerRef.current !== null) {
      window.clearTimeout(recentScanTimerRef.current);
    }
    setRecentScanId(saleId);
    recentScanTimerRef.current = window.setTimeout(() => {
      recentScanTimerRef.current = null;
      setRecentScanId((current) => current === saleId ? null : current);
    }, 5000);
  };

  const undoScannedTicket = async () => {
    if (!recentScanId || undoingScan) return;
    const saleId = recentScanId;
    setUndoingScan(true);
    try {
      await onDeleteSale(saleId);
      setRecentScanId(null);
      setRowSaveError('');
      if (recentScanTimerRef.current !== null) {
        window.clearTimeout(recentScanTimerRef.current);
        recentScanTimerRef.current = null;
      }
    } catch (error) {
      setRowSaveError(error instanceof Error ? error.message : 'Could not undo the scanned ticket.');
    } finally {
      setUndoingScan(false);
    }
  };

  useEffect(() => () => {
    if (recentScanTimerRef.current !== null) {
      window.clearTimeout(recentScanTimerRef.current);
    }
    if (geminiFallbackTimerRef.current !== null) {
      window.clearTimeout(geminiFallbackTimerRef.current);
    }
  }, []);

  const updateDraftCoach = (coachNumber: string) => {
    updateDraft((prev) => ({
      ...prev,
      coachNumber,
      toPlace: '',
      totalTaka: '',
      farePerTicket: '',
    }));
  };

  const queueDraftSave = (snapshot: DraftRow): Promise<void> => {
    const save = draftSaveChainRef.current.catch(() => undefined).then(async () => {
      if (!snapshot.operator.trim()) return;
      const tickets = Math.max(0, Number(snapshot.tickets) || 0);
      const totalTaka = Math.max(0, Number(snapshot.totalTaka) || 0);
      const cashReceived = Math.max(0, Number(snapshot.cashReceived) || 0);
      const sale = {
        businessDate,
        entryDate: draftEntryDateRef.current || formatEntryTimestamp(new Date()),
        operator: snapshot.operator.trim(),
        passengerName: snapshot.passengerName.trim(),
        phoneNumber: snapshot.phoneNumber.replace(/\D/g, ''),
        coachNumber: snapshot.coachNumber.trim(),
        travelDate: snapshot.travelDate || businessDate,
        fromPlace: '',
        toPlace: snapshot.toPlace.trim(),
        tickets,
        totalTaka,
        cashReceived,
        due: calculateDue(totalTaka, cashReceived, snapshot.cashReceived.trim() !== ''),
        commission: calculateRowCommission(tickets, snapshot.operator, operators, snapshot.coachNumber),
        farePerTicket: snapshot.farePerTicket === ''
          ? null
          : Math.max(0, Number(snapshot.farePerTicket) || 0),
      };

      if (draftSaleIdRef.current) {
        await onUpdateSale(draftSaleIdRef.current, sale);
      } else {
        draftEntryDateRef.current = sale.entryDate;
        const saleId = await onAddSale(sale);
        draftSaleIdRef.current = saleId;
        setDraftSaleId(saleId);
      }
      setDraftSaveError('');
    });
    draftSaveChainRef.current = save;
    void save.catch((error: unknown) => {
      setDraftSaveError(error instanceof Error ? error.message : 'Could not save this ticket row.');
    });
    return save;
  };

  useEffect(() => {
    if (!draftDirtyRef.current) return;
    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
    }
    const snapshot = draft;
    draftSaveTimerRef.current = window.setTimeout(() => {
      draftSaveTimerRef.current = null;
      void queueDraftSave(snapshot).catch(() => undefined);
    }, 200);
  }, [draft]);

  const commitDraftRow = async () => {
    if (savingNew) return;
    const d = draftRef.current;
    const ticketsNum = Number(d.tickets) || 0;
    const totalNum = Number(d.totalTaka) || 0;
    const cashNum = d.cashReceived === '' ? 0 : Number(d.cashReceived) || 0;
    const dueNum = calculateDue(totalNum, cashNum, d.cashReceived.trim() !== '');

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

    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    if (!d.operator.trim()) return;
    draftDirtyRef.current = false;
    setSavingNew(true);
    try {
      await queueDraftSave(d);
      const reset = makeEmptyDraft();
      draftRef.current = reset;
      draftSaleIdRef.current = null;
      setDraftSaleId(null);
      draftEntryDateRef.current = '';
      setDraftSaveError('');
      setDraft(reset);
      requestAnimationFrame(() => focusCell('new', 'operator'));
    } catch (error) {
      setDraftSaveError(error instanceof Error ? error.message : 'Could not save this ticket row.');
      draftDirtyRef.current = true;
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
      const cashEntered = edits?.cashReceived === undefined
        ? row.cashReceived > 0
        : edits.cashReceived.trim() !== '';
      return String(calculateDue(total, cash, cashEntered));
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
      const cashEntered = edits?.cashReceived === undefined
        ? row.cashReceived > 0
        : edits.cashReceived.trim() !== '';
      return String(calculateDue(total, cash, cashEntered));
    }
    return String(row[col] ?? '');
  };

  const setRowFieldDraft = (rowId: string, col: EditableCol, val: string) => {
    const nextRow = { ...(editingRef.current[rowId] || {}), [col]: val };
    const row = sales.find((item) => item.id === rowId);
    if (row && col === 'operator' && val.trim() !== row.operator) {
      nextRow.coachNumber = '';
      nextRow.toPlace = '';
      nextRow.totalTaka = '';
      nextRow.farePerTicket = '';
    } else if (row && col === 'coachNumber' && val.trim() !== row.coachNumber) {
      nextRow.toPlace = '';
      nextRow.totalTaka = '';
      nextRow.farePerTicket = '';
    }
    if (col === 'tickets' || col === 'toPlace') {
      if (row) {
        const operator = nextRow.operator ?? row.operator;
        const coach = nextRow.coachNumber ?? row.coachNumber;
        const destination = nextRow.toPlace ?? row.toPlace;
        const tickets = nextRow.tickets ?? String(row.tickets);
        const configuredFare = getFarePerTicket(operator, coach, destination);
        const retainedFare =
          operator.trim().toLowerCase() === row.operator.trim().toLowerCase() &&
          coach.trim().toLowerCase() === row.coachNumber.trim().toLowerCase() &&
          destination.trim().toLowerCase() === row.toPlace.trim().toLowerCase()
            ? row.farePerTicket ?? undefined
            : undefined;
        const fare = configuredFare ?? retainedFare;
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

  const clearCommittedRowDraft = (rowId: string, committed: RowEditState) => {
    const current = editingRef.current[rowId];
    if (!current) return;
    const remaining = { ...current };
    for (const [key, value] of Object.entries(committed)) {
      if (remaining[key as keyof RowEditState] === value) {
        delete remaining[key as keyof RowEditState];
      }
    }
    const nextAll = { ...editingRef.current };
    if (Object.keys(remaining).length === 0) delete nextAll[rowId];
    else nextAll[rowId] = remaining;
    editingRef.current = nextAll;
    setEditingValues(nextAll);
  };

  const commitExistingCell = async (row: TicketSale, col: EditableCol, directValue?: string) => {
    const rawVal = directValue !== undefined ? directValue : getRowFieldValSync(row, col);
    const pending = editingRef.current[row.id] ?? {};

    const nextOperator = col === 'operator' ? rawVal.trim() : row.operator;
    const operatorChanged = nextOperator !== row.operator;
    const nextCoach = col === 'coachNumber'
      ? rawVal.trim()
      : operatorChanged
        ? ''
        : pending?.coachNumber ?? row.coachNumber;
    const coachChanged = nextCoach !== row.coachNumber;
    const routeChanged = operatorChanged || coachChanged;
    const nextTravelDate = col === 'travelDate' ? (rawVal || row.travelDate) : row.travelDate;
    const nextTo = col === 'toPlace'
      ? rawVal.trim()
      : routeChanged
        ? ''
        : pending?.toPlace ?? row.toPlace;
    const nextTickets = col === 'tickets' ? Math.max(0, Number(rawVal) || 0) : row.tickets;
    const nextTotal = col === 'totalTaka'
      ? Math.max(0, Number(rawVal) || 0)
      : pending?.totalTaka !== undefined
        ? Math.max(0, Number(pending.totalTaka) || 0)
        : routeChanged
          ? 0
          : row.totalTaka;
    const nextFare = routeChanged
      ? null
      : pending?.farePerTicket === undefined
      ? row.farePerTicket
      : pending.farePerTicket === ''
        ? null
        : Math.max(0, Number(pending.farePerTicket) || 0);
    const nextCash = col === 'cashReceived' ? Math.max(0, Number(rawVal) || 0) : row.cashReceived;
    const cashEntered = col === 'cashReceived'
      ? rawVal.trim() !== ''
      : pending.cashReceived === undefined
        ? row.cashReceived > 0
        : pending.cashReceived.trim() !== '';
    const nextDue = calculateDue(nextTotal, nextCash, cashEntered);

    const patch: Partial<TicketSale> = {};
    if (col === 'operator' && nextOperator !== row.operator) patch.operator = nextOperator;
    if (col === 'passengerName' && rawVal.trim() !== (row.passengerName ?? '')) {
      patch.passengerName = rawVal.trim();
    }
    if (col === 'phoneNumber' && rawVal.replace(/\D/g, '') !== (row.phoneNumber ?? '')) {
      patch.phoneNumber = rawVal.replace(/\D/g, '');
    }
    if ((col === 'coachNumber' || operatorChanged) && nextCoach !== row.coachNumber) {
      patch.coachNumber = nextCoach;
    }
    if (col === 'travelDate' && nextTravelDate !== row.travelDate) patch.travelDate = nextTravelDate;
    if ((col === 'toPlace' || routeChanged) && nextTo !== row.toPlace) patch.toPlace = nextTo;
    if (col === 'tickets' && nextTickets !== row.tickets) patch.tickets = nextTickets;
    if ((col === 'totalTaka' || routeChanged) && nextTotal !== row.totalTaka) {
      patch.totalTaka = nextTotal;
    }
    if (
      (col === 'tickets' || col === 'toPlace') &&
      pending?.totalTaka !== undefined &&
      nextTotal !== row.totalTaka
    ) patch.totalTaka = nextTotal;
    if (nextFare !== row.farePerTicket) patch.farePerTicket = nextFare;
    if (col === 'cashReceived' && nextCash !== row.cashReceived) patch.cashReceived = nextCash;
    if (
      (col === 'totalTaka' || col === 'cashReceived' || col === 'tickets' || col === 'toPlace' || routeChanged) &&
      nextDue !== row.due
    ) {
      patch.due = nextDue;
    }

    if (Object.keys(patch).length === 0) {
      clearCommittedRowDraft(row.id, pending);
      return;
    }

    patch.commission = calculateSaleCommission({
      tickets: nextTickets,
      operator: nextOperator,
      coachNumber: nextCoach,
      commission: row.commission,
    }, operators);

    try {
      await queueExistingRowSave(row.id, patch);
      clearCommittedRowDraft(row.id, pending);
      setRowSaveError('');
    } catch (error) {
      setRowSaveError(error instanceof Error ? error.message : 'Could not save this ticket row.');
    }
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
      const cashEntered = pending.cashReceived === undefined
        ? row.cashReceived > 0
        : pending.cashReceived.trim() !== '';
      const nextDue = calculateDue(nextTotal, nextCash, cashEntered);

      clearRowFieldDraft(row.id);

      const patch: Partial<TicketSale> = {};
      if (nextOperator !== row.operator) patch.operator = nextOperator;
      if (pending.passengerName !== undefined && pending.passengerName.trim() !== (row.passengerName ?? '')) {
        patch.passengerName = pending.passengerName.trim();
      }
      if (pending.phoneNumber !== undefined && pending.phoneNumber.replace(/\D/g, '') !== (row.phoneNumber ?? '')) {
        patch.phoneNumber = pending.phoneNumber.replace(/\D/g, '');
      }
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
        patch.commission = calculateSaleCommission({
          tickets: nextTickets,
          operator: nextOperator,
          coachNumber: nextCoach,
          commission: row.commission,
        }, operators);
        await queueExistingRowSave(row.id, patch);
      }
    }
    requestAnimationFrame(() => focusCell('new', 'operator'));
  };

  const draftTickets = Number(draft.tickets) || 0;
  const draftTotal = Number(draft.totalTaka) || 0;
  const draftCash = Number(draft.cashReceived) || 0;
  const draftDue = String(calculateDue(draftTotal, draftCash, draft.cashReceived.trim() !== ''));
  const draftCommission = calculateRowCommission(
    draftTickets,
    draft.operator,
    operators,
    draft.coachNumber,
  );

  return (
    <section className="bg-blue-100 border-2 border-blue-500 rounded-2xl md:rounded-sm overflow-hidden">
      <div className="px-3.5 py-3 md:px-3 md:py-2.5 bg-blue-600 text-white border-b border-blue-500 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base md:text-sm font-bold text-white">
          Ticket Sales Sheet
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              primeTicketScanAudio();
              setScannerOpen(true);
            }}
            className="min-h-[40px] px-3 py-1.5 rounded-lg md:rounded-sm bg-white text-blue-800 text-sm font-bold hover:bg-blue-50"
          >
            Scan ticket
          </button>
          <button
            type="button"
            onClick={() => {
              primeTicketScanAudio();
              primeGeminiScanAudio();
              setGeminiScannerOpen(true);
            }}
            className="min-h-[40px] px-3 py-1.5 rounded-lg md:rounded-sm bg-indigo-100 text-indigo-900 text-xs md:text-sm font-bold hover:bg-indigo-200 whitespace-nowrap"
          >
            Scan by Gemini
          </button>
          <span className="md:hidden text-xs font-semibold font-mono-num text-blue-100">
            {sales.length} saved
          </span>
        </div>
      </div>
      {(rowSaveError || draftSaveError) && (
        <p role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50">
          {rowSaveError || draftSaveError}
        </p>
      )}
      {recentScanId && (
        <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-green-950 bg-green-100">
          <span>Ticket entry added.</span>
          <button
            type="button"
            onClick={() => void undoScannedTicket()}
            disabled={undoingScan}
            className="inline-flex min-h-[36px] items-center gap-1 rounded px-2 font-semibold hover:bg-green-200 disabled:opacity-60"
          >
            <Undo2 className="h-4 w-4" />
            Undo
          </button>
        </div>
      )}
      {geminiFallbackMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-[80] max-w-sm rounded-lg bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-950 shadow-lg"
        >
          {geminiFallbackMessage}
        </div>
      )}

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

          <div>
            <label className="block text-xs font-bold text-blue-950 mb-1.5">Operator</label>
            <select
              value={draft.operator}
              onChange={(event) => updateDraftOperator(event.target.value)}
              className="w-full min-h-[48px] px-3 py-2 text-base font-semibold text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="">Select operator</option>
              {operatorNames.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">Passenger name</label>
              <input
                type="text"
                value={draft.passengerName}
                onChange={(event) => updateDraft((current) => ({ ...current, passengerName: event.target.value }))}
                className="w-full min-h-[48px] px-3 py-2 text-base text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">Phone number</label>
              <input
                type="tel"
                inputMode="numeric"
                value={draft.phoneNumber}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  phoneNumber: event.target.value.replace(/\D/g, ''),
                }))}
                className="w-full min-h-[48px] px-3 py-2 text-base text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>
          </div>

          {/* Coach & Travel Date */}
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">Coach Number</label>
              <select
                value={draft.coachNumber}
                onChange={(e) => updateDraftCoach(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitDraftRow();
                  }
                }}
                className="w-full min-h-[48px] px-3 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              >
                <option value="">Select coach (optional)</option>
                {getCoachesForOperator(draft.operator).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
                {draft.coachNumber && !getCoachesForOperator(draft.operator).includes(draft.coachNumber) && (
                  <option value={draft.coachNumber}>{draft.coachNumber}</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Travel Date (DD/MM/YYYY)
              </label>
              <div className="min-h-[54px] border border-blue-300 rounded-xl bg-blue-50/40">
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
              {hasRouteFares(draft.operator, draft.coachNumber) && (
                <select
                  value={draft.toPlace}
                  onChange={(e) => updateDraftInput('toPlace', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="w-full min-h-[48px] px-2.5 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                >
                  <option value="">Select destination</option>
                  {getToPlacesForCoach(draft.operator, draft.coachNumber).map((place) => (
                    <option key={place} value={place}>{place}</option>
                  ))}
                </select>
              )}
              {!hasRouteFares(draft.operator, draft.coachNumber) && (
                <input
                  type="text"
                  value={draft.toPlace}
                  onChange={(e) => updateDraftInput('toPlace', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  placeholder="Type destination"
                  className="w-full min-h-[48px] px-2.5 py-2 text-base font-medium text-slate-950 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                />
              )}
            </div>
          </div>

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
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitDraftRow();
                  }
                }}
                className="no-number-spinner w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Total Taka (৳)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={draft.totalTaka}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateDraft((d) => ({ ...d, totalTaka: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitDraftRow();
                  }
                }}
                className="no-number-spinner w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-blue-950 mb-1">
                Cash Received (৳)
              </label>
              <input
                ref={mobileCashInputRef}
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={draft.cashReceived}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => updateDraft((d) => ({ ...d, cashReceived: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitDraftRow();
                  }
                }}
                className="no-number-spinner w-full min-h-[50px] px-3 py-2 text-lg font-bold font-mono-num text-right text-slate-950 placeholder:text-slate-500 bg-blue-50/40 border border-blue-300 rounded-xl outline-none focus:bg-white focus:border-blue-600"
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
        {newestFirstSales.map((row, idx) => {
          const rowOp = getRowFieldVal(row, 'operator');
          const rowCoach = getRowFieldVal(row, 'coachNumber');
          const rowCoaches = getCoachesForOperator(rowOp);
          const rowTo = getRowFieldVal(row, 'toPlace');
          const liveTickets = Number(getRowFieldVal(row, 'tickets')) || 0;
          const liveDueNum = Number(getRowFieldVal(row, 'due')) || 0;
          const liveCommission = calculateSaleCommission({
            tickets: liveTickets,
            operator: rowOp,
            coachNumber: rowCoach,
            commission: row.commission,
          }, operators);

          return (
            <div
              key={row.id}
              className={`bg-white border border-blue-300 rounded-2xl p-4 space-y-3 shadow-xs transition-colors duration-1000 ${
                recentScanId === row.id ? 'bg-green-100 ring-2 ring-green-500' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-100">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 text-xs font-bold font-mono-num bg-blue-100 text-blue-950 rounded-lg">
                    #{visibleSales.length - idx}
                  </span>
                  <span className="text-sm font-medium font-mono-num text-slate-700">
                    {formatEntryDateDisplay(row.businessDate, row.entryDate)}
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

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Passenger name</label>
                  <input
                    type="text"
                    value={getRowFieldVal(row, 'passengerName')}
                    onChange={(event) => {
                      setRowFieldDraft(row.id, 'passengerName', event.target.value);
                      void commitExistingCell(row, 'passengerName', event.target.value);
                    }}
                    onBlur={() => void commitExistingCell(row, 'passengerName')}
                    className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone number</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={getRowFieldVal(row, 'phoneNumber')}
                    onChange={(event) => {
                      const phone = event.target.value.replace(/\D/g, '');
                      setRowFieldDraft(row.id, 'phoneNumber', phone);
                      void commitExistingCell(row, 'phoneNumber', phone);
                    }}
                    onBlur={() => void commitExistingCell(row, 'phoneNumber')}
                    className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Travel Date</label>
                <div className="min-h-[54px] border border-blue-200 rounded-xl bg-blue-50/30">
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
                    <select
                      value={rowTo}
                      onChange={(e) => {
                        setRowFieldDraft(row.id, 'toPlace', e.target.value);
                        void commitExistingCell(row, 'toPlace', e.target.value);
                      }}
                      className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                    >
                      <option value="">Select destination</option>
                      {getToPlacesForCoach(rowOp, rowCoach).map((place) => (
                        <option key={place} value={place}>{place}</option>
                      ))}
                      {rowTo && !getToPlacesForCoach(rowOp, rowCoach).includes(rowTo) && (
                        <option value={rowTo}>{rowTo}</option>
                      )}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={rowTo}
                      onChange={(e) => {
                        setRowFieldDraft(row.id, 'toPlace', e.target.value);
                        void commitExistingCell(row, 'toPlace', e.target.value);
                      }}
                      onBlur={() => void commitExistingCell(row, 'toPlace')}
                      placeholder="Type destination"
                      className="w-full min-h-[46px] px-2.5 py-1.5 text-base text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                    />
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
                    onChange={(e) => {
                      setRowFieldDraft(row.id, 'tickets', e.target.value);
                      void commitExistingCell(row, 'tickets', e.target.value);
                    }}
                    onBlur={() => void commitExistingCell(row, 'tickets')}
                    className="no-number-spinner w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Total Taka (৳)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={getRowFieldVal(row, 'totalTaka')}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setRowFieldDraft(row.id, 'totalTaka', e.target.value);
                      void commitExistingCell(row, 'totalTaka', e.target.value);
                    }}
                    onBlur={() => void commitExistingCell(row, 'totalTaka')}
                    className="no-number-spinner w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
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
                    onChange={(e) => {
                      setRowFieldDraft(row.id, 'cashReceived', e.target.value);
                      void commitExistingCell(row, 'cashReceived', e.target.value);
                    }}
                    onBlur={() => void commitExistingCell(row, 'cashReceived')}
                    className="no-number-spinner w-full min-h-[48px] px-3 py-1.5 text-base font-bold font-mono-num text-right text-slate-950 bg-blue-50/30 border border-blue-200 rounded-xl outline-none focus:bg-white focus:border-blue-600"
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
      <div className="hidden md:block bg-[#F5F9FF]">
        <table className="w-full table-fixed border-collapse text-left text-xs">
          <colgroup>
            <col style={{ width: '2%' }} />
            <col style={{ width: '6%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '7%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '7%' }} />
            <col style={{ width: '4%' }} />
            <col style={{ width: '7%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '6%' }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '3%' }} />
          </colgroup>
          <thead>
            <tr className="bg-blue-200 border-b border-blue-400 text-xs font-semibold leading-tight text-blue-950">
              <th className="px-0.5 py-1 text-center border-r border-blue-300">#</th>
              <th className="px-1 py-1 border-r border-blue-300">Date/time</th>
              <th className="px-1 py-1 border-r border-blue-300">Operator</th>
              <th className="px-1 py-1 border-r border-blue-300">Passenger name</th>
              <th className="px-1 py-1 border-r border-blue-300">Phone number</th>
              <th className="px-1 py-1 border-r border-blue-300">Coach</th>
              <th className="px-1 py-1 border-r border-blue-300">Travel date</th>
              <th className="px-1 py-1 border-r border-blue-300">To</th>
              <th className="px-1 py-1 text-right border-r border-blue-300">Tickets</th>
              <th className="px-1 py-1 text-right border-r border-blue-300">Total taka</th>
              <th className="px-1 py-1 text-right border-r border-blue-300">Cash received</th>
              <th className="px-1 py-1 text-right border-r border-blue-300">Due</th>
              <th className="px-1 py-1 text-right border-r border-blue-300">Commission</th>
              <th className="px-0.5 py-1 text-center" aria-label="Actions"></th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-blue-100/55 border-b border-blue-300 h-10">
              <td className="px-0.5 py-1 text-center font-bold text-blue-950 bg-blue-200/60 border-r border-blue-300">+</td>
              <td className="px-1 py-1 text-blue-950/80 font-medium border-r border-blue-300 whitespace-nowrap">
                {savingNew ? 'Saving...' : 'Auto'}
              </td>
              <td className="p-0 border-r border-slate-300">
                <select
                  ref={setCellRef('new', 'operator')}
                  value={draft.operator}
                  aria-label="New row operator"
                  onChange={(event) => updateDraftOperator(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                >
                  <option value="">Operator</option>
                  {operatorNames.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
                </select>
              </td>
              <td className="p-0 border-r border-slate-300">
                <input
                  ref={setCellRef('new', 'passengerName')}
                  value={draft.passengerName}
                  aria-label="New row passenger name"
                  onChange={(event) => updateDraft((current) => ({ ...current, passengerName: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      focusNextCol('new', 'passengerName');
                    }
                  }}
                  className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>
              <td className="p-0 border-r border-slate-300">
                <input
                  ref={setCellRef('new', 'phoneNumber')}
                  type="tel"
                  inputMode="numeric"
                  value={draft.phoneNumber}
                  aria-label="New row phone number"
                  onChange={(event) => updateDraft((current) => ({
                    ...current,
                    phoneNumber: event.target.value.replace(/\D/g, ''),
                  }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      focusNextCol('new', 'phoneNumber');
                    }
                  }}
                  className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>
              <td className="p-0 border-r border-slate-300">
                <select
                  ref={setCellRef('new', 'coachNumber')}
                  value={draft.coachNumber}
                  aria-label="New row coach number"
                  onChange={(event) => updateDraftCoach(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                >
                  <option value="">Coach</option>
                  {getCoachesForOperator(draft.operator).map((coach) => (
                    <option key={coach} value={coach}>{coach}</option>
                  ))}
                  {draft.coachNumber && !getCoachesForOperator(draft.operator).includes(draft.coachNumber) && (
                    <option value={draft.coachNumber}>{draft.coachNumber}</option>
                  )}
                </select>
              </td>
              <td className="p-0 border-r border-blue-300">
                <ExcelDateCell
                  value={draft.travelDate}
                  ariaLabel="New row travel date"
                  inputRef={setCellRef('new', 'travelDate')}
                  onChange={(value) => updateDraft((current) => ({ ...current, travelDate: value }))}
                  onEnterRow={() => void commitDraftRow()}
                />
              </td>
              <td className="p-0 border-r border-slate-300">
                {hasRouteFares(draft.operator, draft.coachNumber) ? (
                  <select
                    ref={setCellRef('new', 'toPlace')}
                    value={draft.toPlace}
                    aria-label="New row to place"
                    onChange={(event) => updateDraftInput('toPlace', event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void commitDraftRow();
                      }
                    }}
                    className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                  >
                    <option value="">To</option>
                    {getToPlacesForCoach(draft.operator, draft.coachNumber).map((place) => (
                      <option key={place} value={place}>{place}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    ref={setCellRef('new', 'toPlace')}
                    value={draft.toPlace}
                    placeholder="To"
                    aria-label="New row to place"
                    onChange={(event) => updateDraftInput('toPlace', event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void commitDraftRow();
                      }
                    }}
                    className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 placeholder:text-slate-600 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                  />
                )}
              </td>
              <td className="p-0 border-r border-blue-300">
                <input
                  ref={setCellRef('new', 'tickets')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.tickets}
                  aria-label="New row tickets"
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => updateDraftInput('tickets', event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="no-number-spinner w-full min-w-0 box-border h-full px-0.5 py-1 text-right font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>
              <td className="p-0 border-r border-blue-300">
                <input
                  ref={setCellRef('new', 'totalTaka')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.totalTaka}
                  aria-label="New row total taka"
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => updateDraft((current) => ({ ...current, totalTaka: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="no-number-spinner w-full min-w-0 box-border h-full px-1 py-1 text-right font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>
              <td className="p-0 border-r border-blue-300">
                <input
                  ref={setCellRef('new', 'cashReceived')}
                  type="number"
                  min={0}
                  placeholder="0"
                  value={draft.cashReceived}
                  aria-label="New row cash received"
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => updateDraft((current) => ({ ...current, cashReceived: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className="no-number-spinner w-full min-w-0 box-border h-full px-1 py-1 text-right font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                />
              </td>
              <td className="p-0 border-r border-blue-300">
                <input
                  ref={setCellRef('new', 'due')}
                  type="number"
                  value={draftDue}
                  aria-label="New row due"
                  readOnly
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void commitDraftRow();
                    }
                  }}
                  className={`w-full min-w-0 box-border h-full px-1 py-1 text-right font-mono-num bg-transparent outline-none ${
                    Number(draftDue) > 0 ? 'text-red-700 font-semibold' : 'text-slate-950'
                  }`}
                />
              </td>
              <td className="px-1 py-1 text-right font-mono-num text-blue-950 border-r border-blue-300 bg-blue-100/50">
                {formatTaka(draftCommission)}
              </td>
              <td className="px-0.5 py-1 text-center">
                <button
                  type="button"
                  onClick={() => void commitDraftRow()}
                  disabled={savingNew}
                  title="Save row (Enter)"
                  className="w-full px-0.5 py-1 text-[10px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
                >
                  Save
                </button>
              </td>
            </tr>
            {newestFirstSales.map((row, idx) => {
              const rowCoaches = getCoachesForOperator(
                getRowFieldVal(row, 'operator'),
              );
              const liveTickets = Number(getRowFieldVal(row, 'tickets')) || 0;
              const liveDueNum = Number(getRowFieldVal(row, 'due')) || 0;
              const liveCommission = calculateSaleCommission({
                tickets: liveTickets,
                operator: getRowFieldVal(row, 'operator'),
                coachNumber: getRowFieldVal(row, 'coachNumber'),
                commission: row.commission,
              }, operators);

              return (
                <tr
                  key={row.id}
                  className={`bg-[#F5F9FF] border-b border-blue-200 hover:bg-blue-50 h-10 ${
                    recentScanId === row.id ? 'bg-green-100 animate-pulse' : ''
                  }`}
                >
                  <td className="px-0.5 py-1 text-center font-semibold text-blue-950 font-mono-num bg-blue-100/50 border-r border-blue-200">
                    {visibleSales.length - idx}
                  </td>

                  <td className="px-1 py-1 text-slate-900 border-r border-blue-200 whitespace-nowrap font-mono-num">
                    {formatEntryTimeDisplay(row.entryDate)}
                  </td>

                  <td className="p-0 overflow-hidden border-r border-slate-200 h-10">
                    <select
                      ref={setCellRef(row.id, 'operator')}
                      value={getRowFieldVal(row, 'operator')}
                      aria-label="Operator"
                      onChange={(event) => {
                        setRowFieldDraft(row.id, 'operator', event.target.value);
                        void commitExistingCell(row, 'operator', event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    >
                      {operatorNames.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
                    </select>
                  </td>

                  <td className="p-0 overflow-hidden border-r border-slate-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'passengerName')}
                      type="text"
                      value={getRowFieldVal(row, 'passengerName')}
                      aria-label="Passenger name"
                      onChange={(event) => {
                        setRowFieldDraft(row.id, 'passengerName', event.target.value);
                        void commitExistingCell(row, 'passengerName', event.target.value);
                      }}
                      onBlur={() => void commitExistingCell(row, 'passengerName')}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          focusNextCol(row.id, 'passengerName');
                        }
                      }}
                      className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 overflow-hidden border-r border-slate-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'phoneNumber')}
                      type="tel"
                      inputMode="numeric"
                      value={getRowFieldVal(row, 'phoneNumber')}
                      aria-label="Phone number"
                      onChange={(event) => {
                        const phone = event.target.value.replace(/\D/g, '');
                        setRowFieldDraft(row.id, 'phoneNumber', phone);
                        void commitExistingCell(row, 'phoneNumber', phone);
                      }}
                      onBlur={() => void commitExistingCell(row, 'phoneNumber')}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          focusNextCol(row.id, 'phoneNumber');
                        }
                      }}
                      className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 overflow-hidden border-r border-slate-200 h-10">
                    <select
                      ref={setCellRef(row.id, 'coachNumber')}
                      value={getRowFieldVal(row, 'coachNumber')}
                      aria-label="Coach number"
                      onChange={(e) => {
                        setRowFieldDraft(row.id, 'coachNumber', e.target.value);
                        void commitExistingCell(row, 'coachNumber', e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    >
                      <option value="">None</option>
                      {rowCoaches.map((coach) => <option key={coach} value={coach}>{coach}</option>)}
                      {getRowFieldVal(row, 'coachNumber') && !rowCoaches.includes(getRowFieldVal(row, 'coachNumber')) && (
                        <option value={getRowFieldVal(row, 'coachNumber')}>
                          {getRowFieldVal(row, 'coachNumber')}
                        </option>
                      )}
                    </select>
                  </td>

                  <td className="p-0 overflow-hidden border-r border-blue-200 h-10">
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

                  <td className="p-0 overflow-hidden border-r border-slate-200 h-10">
                    {hasRouteFares(getRowFieldVal(row, 'operator'), getRowFieldVal(row, 'coachNumber')) ? (
                      <select
                        ref={setCellRef(row.id, 'toPlace')}
                        value={getRowFieldVal(row, 'toPlace')}
                        aria-label="To place"
                        onChange={(e) => {
                          setRowFieldDraft(row.id, 'toPlace', e.target.value);
                          void commitExistingCell(row, 'toPlace', e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitExistingRowAndMoveToNew(row);
                          }
                        }}
                        className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                      >
                        <option value="">Select destination</option>
                        {getToPlacesForCoach(getRowFieldVal(row, 'operator'), getRowFieldVal(row, 'coachNumber')).map((place) => (
                          <option key={place} value={place}>{place}</option>
                        ))}
                        {getRowFieldVal(row, 'toPlace') && !getToPlacesForCoach(
                          getRowFieldVal(row, 'operator'),
                          getRowFieldVal(row, 'coachNumber'),
                        ).includes(getRowFieldVal(row, 'toPlace')) && (
                          <option value={getRowFieldVal(row, 'toPlace')}>
                            {getRowFieldVal(row, 'toPlace')}
                          </option>
                        )}
                      </select>
                    ) : (
                      <input
                        ref={setCellRef(row.id, 'toPlace')}
                        type="text"
                        value={getRowFieldVal(row, 'toPlace')}
                        aria-label="To place"
                        onChange={(e) => {
                          setRowFieldDraft(row.id, 'toPlace', e.target.value);
                          void commitExistingCell(row, 'toPlace', e.target.value);
                        }}
                        onBlur={() => void commitExistingCell(row, 'toPlace')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitExistingRowAndMoveToNew(row);
                          }
                        }}
                        className="w-full min-w-0 box-border h-full truncate px-1 py-1 bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                      />
                    )}
                  </td>

                  <td className="p-0 overflow-hidden border-r border-blue-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'tickets')}
                      type="number"
                      min={0}
                      value={getRowFieldVal(row, 'tickets')}
                      aria-label="Tickets"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        setRowFieldDraft(row.id, 'tickets', e.target.value);
                        void commitExistingCell(row, 'tickets', e.target.value);
                      }}
                      onBlur={() => void commitExistingCell(row, 'tickets')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="no-number-spinner w-full min-w-0 box-border h-full px-0.5 py-1 text-right font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 overflow-hidden border-r border-blue-200 h-10">
                    <div className="px-0.5">
                      <input
                        ref={setCellRef(row.id, 'totalTaka')}
                        type="number"
                        min={0}
                        value={getRowFieldVal(row, 'totalTaka')}
                        aria-label="Total taka"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          setRowFieldDraft(row.id, 'totalTaka', e.target.value);
                          void commitExistingCell(row, 'totalTaka', e.target.value);
                        }}
                        onBlur={() => void commitExistingCell(row, 'totalTaka')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitExistingRowAndMoveToNew(row);
                          }
                        }}
                        className="no-number-spinner w-full min-w-0 box-border px-0.5 py-1 text-right font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                      />
                    </div>
                  </td>

                  <td className="p-0 overflow-hidden border-r border-blue-200 h-10">
                    <input
                      ref={setCellRef(row.id, 'cashReceived')}
                      type="number"
                      min={0}
                      value={getRowFieldVal(row, 'cashReceived')}
                      aria-label="Cash received"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        setRowFieldDraft(row.id, 'cashReceived', e.target.value);
                        void commitExistingCell(row, 'cashReceived', e.target.value);
                      }}
                      onBlur={() => void commitExistingCell(row, 'cashReceived')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void commitExistingRowAndMoveToNew(row);
                        }
                      }}
                      className="no-number-spinner w-full min-w-0 box-border h-full px-0.5 py-1 text-right font-mono-num bg-transparent text-slate-950 outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600"
                    />
                  </td>

                  <td className="p-0 overflow-hidden border-r border-blue-200 h-10">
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
                      className={`w-full min-w-0 box-border h-full px-0.5 py-1 text-right font-mono-num bg-transparent outline-none focus:bg-white/80 focus:ring-2 focus:ring-inset focus:ring-blue-600 ${
                        liveDueNum > 0 ? 'text-red-700 font-semibold' : 'text-slate-950'
                      }`}
                    />
                  </td>

                  <td className="overflow-hidden px-1 py-1 text-right font-mono-num text-blue-950 font-medium border-r border-blue-200 bg-blue-100/40 whitespace-nowrap">
                    {formatTaka(liveCommission)}
                  </td>

                  <td className="px-0.5 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => void onDeleteSale(row.id)}
                      title="Delete row"
                      aria-label="Delete row"
                      className="w-full h-full flex items-center justify-center text-slate-600 hover:text-red-600 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}

          </tbody>
        </table>
      </div>
      <TicketScannerModal
        open={scannerOpen}
        routeFares={routeFares}
        onClose={() => setScannerOpen(false)}
        onAutoAdd={addScannedTicket}
      />
      <GeminiTicketScannerModal
        open={geminiScannerOpen}
        operators={operators}
        onClose={() => setGeminiScannerOpen(false)}
        onAutoAdd={addScannedTicket}
        onFallback={() => {
          setGeminiScannerOpen(false);
          setGeminiFallbackMessage('Gemini is unavailable. Switched to Scan ticket.');
          if (geminiFallbackTimerRef.current !== null) {
            window.clearTimeout(geminiFallbackTimerRef.current);
          }
          geminiFallbackTimerRef.current = window.setTimeout(() => {
            geminiFallbackTimerRef.current = null;
            setGeminiFallbackMessage('');
          }, 5000);
          setScannerOpen(true);
        }}
      />
    </section>
  );
};
