import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  type DocumentReference,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_OPERATORS,
  type BikashEntry,
  type BusOperator,
  type DailyMeta,
  type ExpenseEntry,
  type TicketSale,
  type UserSettings,
  type RouteFare,
  type RouteFares,
  type SpecialCoachCommission,
} from '../types/ledger';
import { db, handleFirestoreError, OperationType } from './firebase';
import { parseDmyToYyyyMmDd } from './businessDay';

const WORKSPACE_ID = 'main';
const DATE_MIGRATION_VERSION = 1;

export interface DateMigrationCounts {
  sales: number;
  expenses: number;
  bikash: number;
  openingCash: number;
  skipped: number;
  error?: string;
}

interface DateMigrationUpdate {
  ref: DocumentReference;
  fields: Record<string, unknown>;
}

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

function nonNegativeNumber(val: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function parseSpecialCoachCommissions(value: unknown): SpecialCoachCommission[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): SpecialCoachCommission[] => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const item = entry as { coach?: unknown; rate?: unknown };
    if (
      typeof item.coach !== 'string' ||
      !item.coach.trim() ||
      typeof item.rate !== 'number' ||
      !Number.isFinite(item.rate) ||
      item.rate < 0
    ) return [];
    return [{ coach: item.coach.trim(), rate: item.rate }];
  });
}

function normalizeStoredDate(value: unknown): string | null {
  return typeof value === 'string' ? parseDmyToYyyyMmDd(value) : null;
}

async function commitDateMigrationUpdates(
  updates: DateMigrationUpdate[],
  uid: string,
  onCommitted?: (count: number) => void,
): Promise<void> {
  for (let offset = 0; offset < updates.length; offset += 450) {
    const batch = writeBatch(db);
    const batchUpdates = updates.slice(offset, offset + 450);
    batchUpdates.forEach(({ ref, fields }) => {
      batch.update(ref, {
        ...fields,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    onCommitted?.(batchUpdates.length);
  }
}

async function migrateLegacyDates(
  uid: string,
  counts: DateMigrationCounts,
): Promise<DateMigrationCounts> {
  const salesPath = `workspaces/${WORKSPACE_ID}/sales`;
  const salesSnapshot = await getDocs(
    query(collection(db, salesPath), where('workspaceId', '==', WORKSPACE_ID)),
  );
  const saleUpdates: DateMigrationUpdate[] = [];
  for (const saleDoc of salesSnapshot.docs) {
    const data = saleDoc.data();
    const businessDate = normalizeStoredDate(data.businessDate);
    const travelDate = normalizeStoredDate(data.travelDate);
    if (!businessDate || !travelDate) {
      if (data.businessDate || data.travelDate) counts.skipped += 1;
      continue;
    }
    const fields: Record<string, unknown> = {};
    if (businessDate !== data.businessDate) fields.businessDate = businessDate;
    if (travelDate !== data.travelDate) fields.travelDate = travelDate;
    if (Object.keys(fields).length) saleUpdates.push({ ref: saleDoc.ref, fields });
  }
  await commitDateMigrationUpdates(saleUpdates, uid, (count) => {
    counts.sales += count;
  });

  for (const collectionName of ['expenses', 'bikash'] as const) {
    const path = `workspaces/${WORKSPACE_ID}/${collectionName}`;
    const snapshot = await getDocs(
      query(collection(db, path), where('workspaceId', '==', WORKSPACE_ID)),
    );
    const updates: DateMigrationUpdate[] = [];
    for (const entryDoc of snapshot.docs) {
      const data = entryDoc.data();
      const businessDate = normalizeStoredDate(data.businessDate);
      if (!businessDate && data.businessDate) {
        counts.skipped += 1;
        continue;
      }
      if (businessDate && businessDate !== data.businessDate) {
        updates.push({ ref: entryDoc.ref, fields: { businessDate } });
      }
    }
    await commitDateMigrationUpdates(updates, uid, (count) => {
      counts[collectionName] += count;
    });
  }

  const dailyMetaPath = `workspaces/${WORKSPACE_ID}/dailyMeta`;
  const metaSnapshot = await getDocs(
    query(collection(db, dailyMetaPath), where('workspaceId', '==', WORKSPACE_ID)),
  );
  for (const metaDoc of metaSnapshot.docs) {
    const data = metaDoc.data();
    const businessDate = normalizeStoredDate(data.businessDate) ?? normalizeStoredDate(metaDoc.id);
    if (!businessDate) {
      counts.skipped += 1;
      continue;
    }
    const targetRef = doc(db, dailyMetaPath, businessDate);
    if (targetRef.path === metaDoc.ref.path) {
      if (data.businessDate !== businessDate) {
        await updateDoc(metaDoc.ref, {
          businessDate,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
        counts.openingCash += 1;
      }
      continue;
    }

    const targetSnapshot = await getDoc(targetRef);
    const targetData = targetSnapshot.exists() ? targetSnapshot.data() : {};
    const sourceMillis = (data.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
    const targetMillis = (targetData.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
    const merged = sourceMillis >= targetMillis
      ? { ...targetData, ...data }
      : { ...data, ...targetData };
    const batch = writeBatch(db);
    batch.set(targetRef, {
      ...merged,
      workspaceId: WORKSPACE_ID,
      businessDate,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
    batch.delete(metaDoc.ref);
    await batch.commit();
    counts.openingCash += 1;
  }

  return counts;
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

export async function ensureWorkspaceDefaults(
  uid: string,
): Promise<DateMigrationCounts | null> {
  const settingsPath = `workspaces/${WORKSPACE_ID}/settings/main`;
  const settingsRef = doc(db, settingsPath);
  let settingsData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      await setDoc(settingsRef, {
        workspaceId: WORKSPACE_ID,
        updatedBy: uid,
        showMonthlySummary: false,
        places: [],
        operatorPlaces: {},
        routeFares: {},
        updatedAt: serverTimestamp(),
      });
      settingsData = {};
    } else {
      settingsData = snap.data();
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
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, opsPath);
  }

  if (settingsData && !(Number(settingsData.coachCleanupVersion) >= 1)) {
    const operatorsSnap = await getDocs(
      query(collection(db, opsPath), where('workspaceId', '==', WORKSPACE_ID)),
    );
    for (let offset = 0; offset < operatorsSnap.docs.length; offset += 450) {
      const batch = writeBatch(db);
      operatorsSnap.docs.slice(offset, offset + 450).forEach((operatorDoc) => {
        batch.update(operatorDoc.ref, {
          updatedBy: uid,
          coaches: [],
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }

    const overridesSnap = await getDocs(
      query(
        collection(db, `workspaces/${WORKSPACE_ID}/commissionOverrides`),
        where('workspaceId', '==', WORKSPACE_ID),
      ),
    );
    for (let offset = 0; offset < overridesSnap.docs.length; offset += 450) {
      const batch = writeBatch(db);
      overridesSnap.docs.slice(offset, offset + 450).forEach((overrideDoc) => {
        batch.delete(overrideDoc.ref);
      });
      await batch.commit();
    }

    await runTransaction(db, async (transaction) => {
      const currentSettings = await transaction.get(settingsRef);
      if (!currentSettings.exists() || Number(currentSettings.data().coachCleanupVersion) >= 1) return;
      transaction.update(settingsRef, {
        updatedBy: uid,
        places: [],
        operatorPlaces: {},
        routeFares: {},
        coachCleanupVersion: 1,
        updatedAt: serverTimestamp(),
      });
    });
  }

  if (
    settingsData &&
    !(Number(settingsData.dateFormatMigrationVersion) >= DATE_MIGRATION_VERSION)
  ) {
    let counts: DateMigrationCounts = {
      sales: 0,
      expenses: 0,
      bikash: 0,
      openingCash: 0,
      skipped: 0,
    };
    try {
      counts = await migrateLegacyDates(uid, counts);
    } catch (error) {
      return {
        ...counts,
        error: error instanceof Error ? error.message : 'Legacy date conversion failed.',
      };
    }

    try {
      const markedComplete = await runTransaction(db, async (transaction) => {
        const currentSettings = await transaction.get(settingsRef);
        if (
          !currentSettings.exists() ||
          Number(currentSettings.data().dateFormatMigrationVersion) >= DATE_MIGRATION_VERSION
        ) return false;
        transaction.update(settingsRef, {
          updatedBy: uid,
          dateFormatMigrationVersion: DATE_MIGRATION_VERSION,
          updatedAt: serverTimestamp(),
        });
        return true;
      });
      if (markedComplete) return counts;
    } catch (error) {
      return {
        ...counts,
        error: error instanceof Error ? error.message : 'Could not save date migration status.',
      };
    }
  }
  return null;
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
            : [],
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
          places: [],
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
          specialCoachCommissions: parseSpecialCoachCommissions(data.specialCoachCommissions),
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
          passengerName: String(data.passengerName || ''),
          phoneNumber: String(data.phoneNumber || ''),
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
): Promise<string> {
  const path = `workspaces/${WORKSPACE_ID}/sales`;
  try {
    const saleRef = await addDoc(collection(db, path), {
      workspaceId: WORKSPACE_ID,
      updatedBy: uid,
      businessDate: sale.businessDate,
      entryDate: clampStr(sale.entryDate, 40) || sale.businessDate,
      operator: clampStr(sale.operator, 80) || 'Ena',
      passengerName: clampStr(sale.passengerName ?? '', 120),
      phoneNumber: clampStr(sale.phoneNumber ?? '', 40),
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
      commission: nonNegativeNumber(sale.commission),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return saleRef.id;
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
  if (patch.passengerName !== undefined) clean.passengerName = clampStr(patch.passengerName, 120);
  if (patch.phoneNumber !== undefined) clean.phoneNumber = clampStr(patch.phoneNumber, 40);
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
  if (patch.commission !== undefined) clean.commission = nonNegativeNumber(patch.commission);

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

export async function saveShowMonthlySummary(uid: string, enabled: boolean): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/settings/main`;
  try {
    await updateDoc(doc(db, path), {
      updatedBy: uid,
      showMonthlySummary: enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveRouteFares(uid: string, routeFares: RouteFares): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/settings/main`;
  const cleanRouteFares: RouteFares = {};
  for (const [operator, coaches] of Object.entries(routeFares)) {
    const cleanOperator = clampStr(operator, 80);
    if (!cleanOperator) continue;
    cleanRouteFares[cleanOperator] = {};
    for (const [coach, fares] of Object.entries(coaches)) {
      const cleanCoach = clampStr(coach, 40);
      if (!cleanCoach) continue;
      const seenDestinations = new Set<string>();
      cleanRouteFares[cleanOperator][cleanCoach] = fares
        .map((item) => ({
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
    await updateDoc(doc(db, path), {
      updatedBy: uid,
      routeFares: cleanRouteFares,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function addOrUpdateOperator(
  uid: string,
  operatorId: string | null,
  data: {
    name: string;
    defaultCommission: number;
    specialCoachCommissions?: SpecialCoachCommission[];
  },
): Promise<void> {
  const id = operatorId || makeSafeId('op', data.name);
  const path = `workspaces/${WORKSPACE_ID}/operators/${id}`;
  const payload: Record<string, unknown> = {
    workspaceId: WORKSPACE_ID,
    updatedBy: uid,
    name: clampStr(data.name, 80) || 'Operator',
    defaultCommission: nonNegativeNumber(data.defaultCommission),
    updatedAt: serverTimestamp(),
  };
  if (!operatorId) payload.coaches = [];
  if (data.specialCoachCommissions !== undefined) {
    payload.specialCoachCommissions = parseSpecialCoachCommissions(data.specialCoachCommissions);
  } else if (!operatorId) {
    payload.specialCoachCommissions = [];
  }

  try {
    await setDoc(doc(db, path), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteOperator(operatorId: string): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/operators/${operatorId}`;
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
