import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_OPERATORS,
  DEFAULT_OVERRIDES,
  DEFAULT_PLACES,
  type BikashEntry,
  type BusOperator,
  type CommissionOverride,
  type DailyMeta,
  type ExpenseEntry,
  type TicketSale,
  type UserSettings,
  type RouteFare,
  type RouteFares,
} from '../types/ledger';
import { db, handleFirestoreError, OperationType } from './firebase';

const WORKSPACE_ID = 'main';

export function makeSafeId(prefix: string, raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${prefix}-${cleaned || Date.now().toString(36)}`;
}

function clampStr(val: string, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function clampNum(val: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function parseRouteFares(value: unknown): RouteFares {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const parsed: RouteFares = {};
  for (const [operator, coachValue] of Object.entries(value)) {
    if (typeof coachValue !== 'object' || coachValue === null || Array.isArray(coachValue)) continue;
    const coaches: Record<string, RouteFare[]> = {};
    for (const [coach, fareValue] of Object.entries(coachValue)) {
      if (!Array.isArray(fareValue)) continue;
      coaches[coach] = fareValue.flatMap((entry): RouteFare[] => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
        const record = entry as Record<string, unknown>;
        if (typeof record.destination !== 'string') return [];
        const fare = record.fare;
        const destination = clampStr(record.destination, 80);
        return destination && typeof fare === 'number' && Number.isFinite(fare) && fare >= 0
          ? [{ destination, fare }]
          : [];
      });
    }
    parsed[operator] = coaches;
  }
  return parsed;
}

export async function ensureWorkspaceDefaults(uid: string): Promise<void> {
  const settingsPath = `workspaces/${WORKSPACE_ID}/settings/main`;
  const settingsRef = doc(db, settingsPath);
  try {
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      await setDoc(settingsRef, {
        workspaceId: WORKSPACE_ID,
        updatedBy: uid,
        showMonthlySummary: false,
        places: DEFAULT_PLACES,
        operatorPlaces: {},
        routeFares: {},
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, settingsPath);
  }

  const opsPath = `workspaces/${WORKSPACE_ID}/operators`;
  try {
    const opsSnap = await getDocs(
      query(collection(db, opsPath), where('workspaceId', '==', WORKSPACE_ID), limit(10)),
    );
    if (opsSnap.empty) {
      const batch = writeBatch(db);
      for (const op of DEFAULT_OPERATORS) {
        batch.set(doc(db, opsPath, op.id), {
          workspaceId: WORKSPACE_ID,
          updatedBy: uid,
          name: op.name,
          coaches: op.coaches,
          defaultCommission: op.defaultCommission,
          updatedAt: serverTimestamp(),
        });
      }
      for (const ovr of DEFAULT_OVERRIDES) {
        batch.set(doc(db, `workspaces/${WORKSPACE_ID}/commissionOverrides`, ovr.id), {
          workspaceId: WORKSPACE_ID,
          updatedBy: uid,
          operatorName: ovr.operatorName,
          coachNumber: ovr.coachNumber,
          rate: ovr.rate,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, opsPath);
  }
}

export function subscribeUserSettings(
  onData: (settings: UserSettings) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/settings/main`;
  return onSnapshot(
    doc(db, path),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onData({
          workspaceId: WORKSPACE_ID,
          showMonthlySummary: Boolean(d.showMonthlySummary),
          places: Array.isArray(d.places)
            ? d.places.filter((p): p is string => typeof p === 'string')
            : DEFAULT_PLACES,
          operatorPlaces:
            d.operatorPlaces && typeof d.operatorPlaces === 'object'
              ? Object.fromEntries(
                  Object.entries(d.operatorPlaces).filter(
                    (entry): entry is [string, string[]] =>
                      Array.isArray(entry[1]) &&
                      entry[1].every((p) => typeof p === 'string'),
                  ),
                )
              : {},
          routeFares: parseRouteFares(d.routeFares),
        });
      } else {
        onData({
          workspaceId: WORKSPACE_ID,
          showMonthlySummary: false,
          places: DEFAULT_PLACES,
          operatorPlaces: {},
          routeFares: {},
        });
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, path),
  );
}

export function subscribeOperators(
  onData: (operators: BusOperator[]) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/operators`;
  const q = query(collection(db, path), where('workspaceId', '==', WORKSPACE_ID), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list: BusOperator[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          name: String(data.name || ''),
          coaches: Array.isArray(data.coaches)
            ? data.coaches.filter((c): c is string => typeof c === 'string')
            : [],
          defaultCommission: Number(data.defaultCommission) || 0,
        };
      });
      const order = new Map([
        ['ena', 0],
        ['lal sabuj', 1],
        ['imperial', 2],
      ]);
      list.sort((a, b) => {
        const oa = order.get(a.name.toLowerCase()) ?? 99;
        const ob = order.get(b.name.toLowerCase()) ?? 99;
        if (oa !== ob) return oa - ob;
        return a.name.localeCompare(b.name);
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeCommissionOverrides(
  onData: (overrides: CommissionOverride[]) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/commissionOverrides`;
  const q = query(collection(db, path), where('workspaceId', '==', WORKSPACE_ID), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list: CommissionOverride[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          operatorName: String(data.operatorName || ''),
          coachNumber: String(data.coachNumber || ''),
          rate: Number(data.rate) || 0,
        };
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeDailyMeta(
  businessDate: string,
  onData: (meta: DailyMeta) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/dailyMeta/${businessDate}`;
  return onSnapshot(
    doc(db, path),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onData({
          workspaceId: WORKSPACE_ID,
          businessDate,
          openingCash: Number(d.openingCash) || 0,
          openingCashNote: String(d.openingCashNote || ''),
        });
      } else {
        onData({
          workspaceId: WORKSPACE_ID,
          businessDate,
          openingCash: 0,
          openingCashNote: '',
        });
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, path),
  );
}

export function subscribeDailySales(
  businessDate: string,
  onData: (sales: TicketSale[]) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/sales`;
  const q = query(
    collection(db, path),
    where('workspaceId', '==', WORKSPACE_ID),
    where('businessDate', '==', businessDate),
    limit(500),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: TicketSale[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          businessDate: String(data.businessDate || businessDate),
          entryDate: String(data.entryDate || ''),
          operator: String(data.operator || ''),
          coachNumber: String(data.coachNumber || ''),
          travelDate: String(data.travelDate || businessDate),
          fromPlace: String(data.fromPlace || ''),
          toPlace: String(data.toPlace || ''),
          tickets: Number(data.tickets) || 0,
          totalTaka: Number(data.totalTaka) || 0,
          farePerTicket: data.farePerTicket !== null && data.farePerTicket !== undefined &&
            Number.isFinite(Number(data.farePerTicket))
            ? Number(data.farePerTicket)
            : undefined,
          cashReceived: Number(data.cashReceived) || 0,
          due: Number(data.due) || 0,
          commission: Number(data.commission) || 0,
          createdAt: data.createdAt,
        };
      });
      list.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeDailyExpenses(
  businessDate: string,
  onData: (expenses: ExpenseEntry[]) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/expenses`;
  const q = query(
    collection(db, path),
    where('workspaceId', '==', WORKSPACE_ID),
    where('businessDate', '==', businessDate),
    limit(500),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ExpenseEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          businessDate: String(data.businessDate || businessDate),
          entryType:
            data.entryType === 'given' || data.entryType === 'taken'
              ? data.entryType
              : 'expense',
          amount: Number(data.amount) || 0,
          personName: String(data.personName || ''),
          reason: String(data.reason || ''),
          createdAt: data.createdAt,
        };
      });
      list.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeDailyBikash(
  businessDate: string,
  onData: (entries: BikashEntry[]) => void,
): () => void {
  const path = `workspaces/${WORKSPACE_ID}/bikash`;
  const q = query(
    collection(db, path),
    where('workspaceId', '==', WORKSPACE_ID),
    where('businessDate', '==', businessDate),
    limit(500),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: BikashEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          businessDate: String(data.businessDate || businessDate),
          entryTime: String(data.entryTime || ''),
          note: String(data.note || ''),
          amount: Number(data.amount) || 0,
          createdAt: data.createdAt,
        };
      });
      list.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeMonthlyData(
  startDate: string,
  endDate: string,
  onData: (data: { sales: TicketSale[]; expenses: ExpenseEntry[] }) => void,
): () => void {
  const salesPath = `workspaces/${WORKSPACE_ID}/sales`;
  const expPath = `workspaces/${WORKSPACE_ID}/expenses`;

  let latestSales: TicketSale[] = [];
  let latestExpenses: ExpenseEntry[] = [];

  const qSales = query(
    collection(db, salesPath),
    where('workspaceId', '==', WORKSPACE_ID),
    where('businessDate', '>=', startDate),
    where('businessDate', '<=', endDate),
    limit(2000),
  );
  const qExp = query(
    collection(db, expPath),
    where('workspaceId', '==', WORKSPACE_ID),
    where('businessDate', '>=', startDate),
    where('businessDate', '<=', endDate),
    limit(2000),
  );

  const u1 = onSnapshot(
    qSales,
    (snap) => {
      latestSales = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          businessDate: String(data.businessDate || ''),
          entryDate: String(data.entryDate || ''),
          operator: String(data.operator || ''),
          coachNumber: String(data.coachNumber || ''),
          travelDate: String(data.travelDate || ''),
          fromPlace: String(data.fromPlace || ''),
          toPlace: String(data.toPlace || ''),
          tickets: Number(data.tickets) || 0,
          totalTaka: Number(data.totalTaka) || 0,
          cashReceived: Number(data.cashReceived) || 0,
          due: Number(data.due) || 0,
          commission: Number(data.commission) || 0,
        };
      });
      onData({ sales: latestSales, expenses: latestExpenses });
    },
    (error) => handleFirestoreError(error, OperationType.LIST, salesPath),
  );

  const u2 = onSnapshot(
    qExp,
    (snap) => {
      latestExpenses = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          workspaceId: WORKSPACE_ID,
          businessDate: String(data.businessDate || ''),
          entryType:
            data.entryType === 'given' || data.entryType === 'taken'
              ? data.entryType
              : 'expense',
          amount: Number(data.amount) || 0,
          personName: String(data.personName || ''),
          reason: String(data.reason || ''),
        };
      });
      onData({ sales: latestSales, expenses: latestExpenses });
    },
    (error) => handleFirestoreError(error, OperationType.LIST, expPath),
  );

  return () => {
    u1();
    u2();
  };
}

export async function addSaleRow(
  uid: string,
  sale: Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/sales`;
  try {
    await addDoc(collection(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate: sale.businessDate,
      entryDate: clampStr(sale.entryDate, 40) || sale.businessDate,
      operator: clampStr(sale.operator, 80) || 'Ena',
      coachNumber: clampStr(sale.coachNumber, 40),
      travelDate: sale.travelDate,
      fromPlace: clampStr(sale.fromPlace, 80),
      toPlace: clampStr(sale.toPlace, 80),
      tickets: clampNum(sale.tickets, 0, 10000),
      totalTaka: clampNum(sale.totalTaka, 0, 100_000_000),
      ...(sale.farePerTicket !== undefined && sale.farePerTicket !== null
        ? { farePerTicket: clampNum(sale.farePerTicket, 0, 100_000_000) }
        : {}),
      cashReceived: clampNum(sale.cashReceived, 0, 100_000_000),
      due: clampNum(sale.due, -100_000_000, 100_000_000),
      commission: clampNum(sale.commission, 0, 10_000_000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSaleRow(
  uid: string,
  saleId: string,
  patch: Partial<Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/sales/${saleId}`;
  const clean: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (patch.entryDate !== undefined) clean.entryDate = clampStr(patch.entryDate, 40) || 'Today';
  if (patch.operator !== undefined) clean.operator = clampStr(patch.operator, 80) || 'Ena';
  if (patch.coachNumber !== undefined) clean.coachNumber = clampStr(patch.coachNumber, 40);
  if (patch.travelDate !== undefined) clean.travelDate = patch.travelDate;
  if (patch.fromPlace !== undefined) clean.fromPlace = clampStr(patch.fromPlace, 80);
  if (patch.toPlace !== undefined) clean.toPlace = clampStr(patch.toPlace, 80);
  if (patch.tickets !== undefined) clean.tickets = clampNum(patch.tickets, 0, 10000);
  if (patch.totalTaka !== undefined) clean.totalTaka = clampNum(patch.totalTaka, 0, 100_000_000);
  if (patch.farePerTicket === null) {
    clean.farePerTicket = deleteField();
  } else if (patch.farePerTicket !== undefined) {
    clean.farePerTicket = clampNum(patch.farePerTicket, 0, 100_000_000);
  }
  if (patch.cashReceived !== undefined) clean.cashReceived = clampNum(patch.cashReceived, 0, 100_000_000);
  if (patch.due !== undefined) clean.due = clampNum(patch.due, -100_000_000, 100_000_000);
  if (patch.commission !== undefined) clean.commission = clampNum(patch.commission, 0, 10_000_000);

  try {
    await updateDoc(doc(db, path), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSaleRow(saleId: string): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/sales/${saleId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addExpenseRow(
  uid: string,
  expense: Omit<ExpenseEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/expenses`;
  try {
    await addDoc(collection(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate: expense.businessDate,
      entryType: expense.entryType,
      amount: clampNum(expense.amount, 0, 100_000_000),
      personName: clampStr(expense.personName, 120),
      reason: clampStr(expense.reason, 250),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateExpenseRow(
  uid: string,
  expenseId: string,
  patch: Partial<Omit<ExpenseEntry, 'id' | 'workspaceId' | 'updatedBy' | 'businessDate' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/expenses/${expenseId}`;
  const clean: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (patch.entryType !== undefined) clean.entryType = patch.entryType;
  if (patch.amount !== undefined) clean.amount = clampNum(patch.amount, 0, 100_000_000);
  if (patch.personName !== undefined) clean.personName = clampStr(patch.personName, 120);
  if (patch.reason !== undefined) clean.reason = clampStr(patch.reason, 250);

  try {
    await updateDoc(doc(db, path), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteExpenseRow(expenseId: string): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addBikashRow(
  uid: string,
  entry: Omit<BikashEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/bikash`;
  try {
    await addDoc(collection(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate: entry.businessDate,
      entryTime: clampStr(entry.entryTime, 40) || 'Auto',
      note: clampStr(entry.note, 250),
      amount: clampNum(entry.amount, 0, 100_000_000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBikashRow(
  uid: string,
  entryId: string,
  patch: Partial<Omit<BikashEntry, 'id' | 'workspaceId' | 'updatedBy' | 'businessDate' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/bikash/${entryId}`;
  const clean: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (patch.entryTime !== undefined) clean.entryTime = clampStr(patch.entryTime, 40) || 'Auto';
  if (patch.note !== undefined) clean.note = clampStr(patch.note, 250);
  if (patch.amount !== undefined) clean.amount = clampNum(patch.amount, 0, 100_000_000);

  try {
    await updateDoc(doc(db, path), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBikashRow(entryId: string): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/bikash/${entryId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveDailyOpeningCash(
  uid: string,
  businessDate: string,
  openingCash: number,
  openingCashNote: string,
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/dailyMeta/${businessDate}`;
  try {
    await setDoc(doc(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate,
      openingCash: clampNum(openingCash, 0, 100_000_000),
      openingCashNote: clampStr(openingCashNote, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserSettings(
  uid: string,
  settings: {
    showMonthlySummary: boolean;
    places: string[];
    operatorPlaces: Record<string, string[]>;
    routeFares: RouteFares;
  },
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/settings/main`;
  const cleanPlaces = settings.places
    .map((p) => clampStr(p, 80))
    .filter(Boolean)
    .slice(0, 200);
  const cleanOperatorPlaces = Object.fromEntries(
    Object.entries(settings.operatorPlaces).map(([operator, operatorPlaces]) => [
      clampStr(operator, 80),
      operatorPlaces
        .map((place) => clampStr(place, 80))
        .filter(Boolean)
        .slice(0, 200),
    ]),
  );
  const cleanRouteFares: RouteFares = {};
  for (const [operator, coaches] of Object.entries(settings.routeFares)) {
    const cleanOperator = clampStr(operator, 80);
    if (!cleanOperator) continue;
    cleanRouteFares[cleanOperator] = {};
    for (const [coach, fares] of Object.entries(coaches)) {
      const cleanCoach = clampStr(coach, 40);
      if (!cleanCoach) continue;
      const seenDestinations = new Set<string>();
      cleanRouteFares[cleanOperator][cleanCoach] = fares
        .map((item: RouteFare) => ({
          destination: clampStr(item.destination, 80),
          fare: clampNum(item.fare, 0, 100_000_000),
        }))
        .filter((item) => {
          const key = item.destination.toLowerCase();
          if (!key || seenDestinations.has(key)) return false;
          seenDestinations.add(key);
          return true;
        })
        .slice(0, 200);
    }
  }
  try {
    await setDoc(doc(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      showMonthlySummary: settings.showMonthlySummary,
      places: cleanPlaces,
      operatorPlaces: cleanOperatorPlaces,
      routeFares: cleanRouteFares,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addOrUpdateOperator(
  uid: string,
  operatorId: string | null,
  data: { name: string; coaches: string[]; defaultCommission: number },
): Promise<void> {
  const id = operatorId || makeSafeId('op', data.name);
  const path = `workspaces/${WORKSPACE_ID}/operators/${id}`;
  const cleanCoaches = Array.from(
    new Set(data.coaches.map((c) => clampStr(c, 40)).filter(Boolean)),
  ).slice(0, 300);

  try {
    await setDoc(doc(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      name: clampStr(data.name, 80) || 'Operator',
      coaches: cleanCoaches,
      defaultCommission: clampNum(data.defaultCommission, 0, 100000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCommissionOverride(
  uid: string,
  overrideId: string | null,
  data: { operatorName: string; coachNumber: string; rate: number },
): Promise<void> {
  const id = overrideId || makeSafeId('ovr', `${data.operatorName}-${data.coachNumber}`);
  const path = `workspaces/${WORKSPACE_ID}/commissionOverrides/${id}`;
  try {
    await setDoc(doc(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      operatorName: clampStr(data.operatorName, 80),
      coachNumber: clampStr(data.coachNumber, 40),
      rate: clampNum(data.rate, 0, 100000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCommissionOverride(overrideId: string): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/commissionOverrides/${overrideId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearBusinessDayData(uid: string, businessDate: string): Promise<void> {
  const salesPath = `workspaces/${WORKSPACE_ID}/sales`;
  const expPath = `workspaces/${WORKSPACE_ID}/expenses`;
  const bikashPath = `workspaces/${WORKSPACE_ID}/bikash`;
  try {
    const [salesSnap, expSnap, bikashSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, salesPath),
          where('workspaceId', '==', WORKSPACE_ID),
          where('businessDate', '==', businessDate),
          limit(500),
        ),
      ),
      getDocs(
        query(
          collection(db, expPath),
          where('workspaceId', '==', WORKSPACE_ID),
          where('businessDate', '==', businessDate),
          limit(500),
        ),
      ),
      getDocs(
        query(
          collection(db, bikashPath),
          where('workspaceId', '==', WORKSPACE_ID),
          where('businessDate', '==', businessDate),
          limit(500),
        ),
      ),
    ]);

    const batch = writeBatch(db);
    salesSnap.docs.forEach((d) => batch.delete(d.ref));
    expSnap.docs.forEach((d) => batch.delete(d.ref));
    bikashSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.set(doc(db, `workspaces/${WORKSPACE_ID}/dailyMeta/${businessDate}`), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate,
      openingCash: 0,
      openingCashNote: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, salesPath);
  }
}
