export interface BusOperator {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  name: string;
  coaches: string[];
  defaultCommission: number;
  updatedAt?: unknown;
}

export interface CommissionOverride {
  id: string;
  workspaceId: string;
  updatedBy?: string;
  operatorName: string;
  coachNumber: string;
  rate: number;
  updatedAt?: unknown;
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

export const DEFAULT_PLACES: string[] = [
  'Dhaka',
  'Chattogram',
  "Cox's Bazar",
  'Sylhet',
  'Feni',
  'Noakhali',
];

export const DEFAULT_OPERATOR_PLACES: Record<string, string[]> = {
  Ena: [
    'Tekerhat (টেকেরহাট)',
    'Barishal (বরিশাল)',
    'Bakerganj (বাকেরগঞ্জ)',
    'Lebukhali (লেবুখালী)',
    'Patuakhali (পটুয়াখালী)',
    'Amtali (আমতলী)',
    'Kalapara (কলাপাড়া)',
    'Kuakata (কুয়াকাটা)',
    'Gopalganj (গোপালগঞ্জ)',
    'Khulna (খুলনা)',
    'Shaistaganj (শায়েস্তাগঞ্জ)',
    'Sylhet (সিলেট)',
    'Barguna (বরগুনা)',
    'Subidkhali (সুবিদখালী)',
    'Chandukhali (চান্দুখালী)',
    'Sunamganj (সুনামগঞ্জ)',
  ],
  'Lal Sabuj': [
    'Sonapur (সোনাপুর)',
    'Feni (ফেনী)',
    'Chattogram (চট্টগ্রাম)',
    "Cox's Bazar (কক্সবাজার)",
    'Kaptai (কাপ্তাই)',
    'Lakshmipur (লক্ষ্মীপুর)',
    'Raipur (রায়পুর)',
  ],
  Imperial: [
    'Chattogram (চট্টগ্রাম)',
    "Cox's Bazar (কক্সবাজার)",
    'Sylhet (সিলেট)',
    'Sunamganj (সুনামগঞ্জ)',
    'Sreemangal (শ্রীমঙ্গল)',
    'Moulvibazar (মৌলভীবাজার)',
  ],
};

export const DEFAULT_OPERATORS: Array<{
  id: string;
  name: string;
  coaches: string[];
  defaultCommission: number;
}> = [
  {
    id: 'op-ena',
    name: 'Ena',
    coaches: [
      '792', '530', '200', '204', '509', '90', '702', '380', '662', '390',
      '596', '202', '206', '94', '794', '770', '598', '501', '2300', '790',
      '208', '1130',
    ],
    defaultCommission: 50,
  },
  {
    id: 'op-lal-sabuj',
    name: 'Lal Sabuj',
    coaches: ['014', '200', '203', '205 CTG', '211', '212', '210'],
    defaultCommission: 50,
  },
  {
    id: 'op-imperial',
    name: 'Imperial',
    coaches: ['580'],
    defaultCommission: 100,
  },
];

export const DEFAULT_OVERRIDES: Array<{
  id: string;
  operatorName: string;
  coachNumber: string;
  rate: number;
}> = [
  {
    id: 'ovr-lalsabuj-205ctg',
    operatorName: 'Lal Sabuj',
    coachNumber: '205 CTG',
    rate: 100,
  },
];
