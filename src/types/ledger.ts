export interface BusOperator {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  name: string;
  coaches: string[];
  defaultCommission: number;
  specialCoachCommissions?: SpecialCoachCommission[];
  updatedAt?: unknown;
}

export interface SpecialCoachCommission {
  coach: string;
  rate: number;
}

export interface UserSettings {
  workspaceId: string;
  updatedBy?: string;
  showMonthlySummary: boolean;
  places: string[];
  operatorPlaces: Record<string, string[]>;
  routeFares: Record<string, Record<string, RouteFare[]>>;
  updatedAt?: unknown;
}

export interface RouteFare {
  destination: string;
  fare: number;
}

export type RouteFares = Record<string, Record<string, RouteFare[]>>;

export interface DailyMeta {
  workspaceId: string;
  updatedBy?: string;
  businessDate: string;
  openingCash: number;
  openingCashNote: string;
  updatedAt?: unknown;
}

export interface TicketSale {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  businessDate: string;
  entryDate: string;
  operator: string;
  passengerName?: string;
  phoneNumber?: string;
  coachNumber: string;
  travelDate: string;
  fromPlace: string;
  toPlace: string;
  tickets: number;
  totalTaka: number;
  farePerTicket?: number | null;
  cashReceived: number;
  due: number;
  commission: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ExpenseEntryType = 'expense' | 'given' | 'taken';

export interface ExpenseEntry {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  businessDate: string;
  entryType: ExpenseEntryType;
  amount: number;
  personName: string;
  reason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BikashEntry {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  businessDate: string;
  entryTime: string;
  note: string;
  amount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const DEFAULT_OPERATORS: Array<{
  id: string;
  name: string;
  coaches: string[];
  defaultCommission: number;
}> = [
  {
    id: 'op-ena',
    name: 'Ena',
    coaches: [],
    defaultCommission: 50,
  },
  {
    id: 'op-lal-sabuj',
    name: 'Lal Sabuj',
    coaches: [],
    defaultCommission: 50,
  },
  {
    id: 'op-imperial',
    name: 'Imperial',
    coaches: [],
    defaultCommission: 100,
  },
];
