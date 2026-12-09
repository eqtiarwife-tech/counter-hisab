import type { RouteFares } from '../types/ledger';

// Extend these label groups when new ticket layouts use different wording.
export const TICKET_FIELD_LABELS = {
  passengerName: ['Passenger Name', 'Name'],
  phoneNumber: ['Mobile Number', 'Mobile No', 'Mobile', 'Phone Number', 'Phone', 'Number'],
  coachNumber: ['Coach Number', 'Coach No.', 'Coach No', 'Coach'],
  seats: ['Seat Numbers', 'Seat Number', 'Seat No.', 'Seats', 'Seat No', 'Seat'],
  travelDate: ['Journey Date', 'Departure Date', 'Travel Date', 'Date'],
  totalFare: ['Total Fare', 'Total Amount', 'Total'],
  seatFare: ['Seat Fare', 'Fare per Seat', 'Fare'],
  toPlace: ['Destination City', 'Dropping Location', 'Dropping Point', 'Destination', 'Dropping', 'To'],
  due: ['Balance Due', 'Due Amount', 'Due'],
  paid: ['Amount Paid', 'Paid Amount', 'Cash Received', 'Paid'],
  pnr: ['PNR Number', 'PNR No.', 'PNR No', 'PNR', 'Booking Reference', 'Booking ID'],
} as const;

// Keep operator spellings and logo aliases together for easy extension.
export const OPERATOR_LOGO_NAMES = [
  { operator: 'Ena', names: ['ENA'] },
  { operator: 'Lal Sabuj', names: ['লাল সবুজ পরিবহন', 'লাল সবুজ'] },
  { operator: 'Imperial', names: ['Imperial'] },
] as const;
export const SUPPORTED_OPERATORS = OPERATOR_LOGO_NAMES.map(({ operator }) => operator);

export interface TicketScanValues {
  operator: string;
  operatorWarning: string;
  coachNumber: string;
  passengerName: string;
  phoneNumber: string;
  travelDate: string;
  dateNeedsConfirmation: boolean;
  toPlace: string;
  tickets: string;
  totalTaka: string;
  cashReceived: string;
  due: string;
  paymentMode: 'due' | 'paid' | '';
  pnr: string;
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const cleanValue = (value: string): string =>
  value
    .replace(/[|¦]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[\s:：#\-–—]+|[\s|:：]+$/g, '');

const BOUNDARY_LABELS = [
  ...Object.values(TICKET_FIELD_LABELS).flat(),
  'Departure Time',
  'Reporting Time',
  'Time',
  'From',
  'Boarding',
  'Issued On',
  'Issued By',
  'Issue Date',
  'Serial No',
];

const containsAnotherLabel = (value: string): boolean => {
  return BOUNDARY_LABELS.some((label) => new RegExp(`\\b${escapeRegex(label)}\\b`, 'i').test(value));
};

function extractLabelValues(text: string, labels: readonly string[]): string[] {
  const sortedLabels = [...labels].sort((a, b) => b.length - a.length);
  const labelPattern = sortedLabels.map(escapeRegex).join('|');
  const matcher = new RegExp(
    `(?:^|[|¦]\\s*|\\s+)(${labelPattern})(?:\\s*[:：#-]\\s*|\\s+|$)(.*)$`,
    'i',
  );
  const lines = text.replace(/\r/g, '\n').split('\n');
  const values: string[] = [];

  lines.forEach((line, index) => {
    const match = line.trim().match(matcher);
    if (!match) return;
    let value = cleanValue(match[2] ?? '');
    const nextLabelPattern = new RegExp(
      `\\s+(?:${BOUNDARY_LABELS.map(escapeRegex).sort((a, b) => b.length - a.length).join('|')})(?:\\s*[:：#-]|\\s)`,
      'i',
    );
    const nextLabel = value.match(nextLabelPattern);
    if (nextLabel?.index !== undefined) value = cleanValue(value.slice(0, nextLabel.index));
    if (!value) {
      const nextLine = lines[index + 1]?.trim() ?? '';
      if (nextLine && !containsAnotherLabel(nextLine)) value = cleanValue(nextLine);
    }
    if (value) values.push(value);
  });
  return values;
}

function normalizedKey(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9\u0980-\u09ff]/g, '');
}

function mostFrequent(values: string[], normalize: (value: string) => string = normalizedKey): string {
  const counts = new Map<string, { count: number; value: string }>();
  values.forEach((value) => {
    const key = normalize(value);
    if (!key) return;
    const current = counts.get(key);
    counts.set(key, { count: (current?.count ?? 0) + 1, value: current?.value ?? value });
  });
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.value ?? '';
}

function readMoney(values: string[]): number | undefined {
  const parsed = values.flatMap((value) => {
    const match = value.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    if (!match) return [];
    const amount = Number.parseInt(match[0].split('.')[0], 10);
    return Number.isFinite(amount) ? [amount] : [];
  });
  if (!parsed.length) return undefined;
  const counts = new Map<number, number>();
  parsed.forEach((amount) => counts.set(amount, (counts.get(amount) ?? 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function parseTravelDate(raw: string): { value: string; ambiguous: boolean } {
  const value = raw.trim();
  const iso = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = value.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    if (first <= 12 && second <= 12 && first !== second) {
      return { value: '', ambiguous: true };
    }
    const day = first > 12 ? first : second > 12 ? second : first;
    const month = first > 12 ? second : second > 12 ? first : first;
    return validIsoDate(Number(numeric[3]), month, day);
  }

  if (!/\b\d{4}\b/.test(value)) return { value: '', ambiguous: false };
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return { value: '', ambiguous: false };
  const date = new Date(parsed);
  return validIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function validIsoDate(year: number, month: number, day: number): { value: string; ambiguous: boolean } {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return { value: '', ambiguous: false };
  return { value: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, ambiguous: false };
}

function countSeats(values: string[]): number | undefined {
  const counts = values.flatMap((value) => {
    const matches = value.match(/\b[A-Z]{1,3}\s*\d{1,3}\b/gi);
    return matches?.length ? [matches.length] : [];
  });
  if (!counts.length) return undefined;
  const frequency = new Map<number, number>();
  counts.forEach((count) => frequency.set(count, (frequency.get(count) ?? 0) + 1));
  return [...frequency.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function editDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[right.length];
}

function matchLogoOperator(logoText: string): string {
  const lines = logoText.split(/\r?\n/).map(normalizedKey).filter(Boolean);
  const logo = normalizedKey(logoText);
  if (!logo && lines.length === 0) return '';
  for (const entry of OPERATOR_LOGO_NAMES) {
    for (const alias of entry.names) {
      const target = normalizedKey(alias);
      if (logo.includes(target)) return entry.operator;
      const allowedDistance = target.length <= 4 ? 1 : Math.max(1, Math.floor(target.length * 0.18));
      const candidates = [...lines, logo].flatMap((line) => {
        const minLength = Math.max(1, target.length - allowedDistance);
        const maxLength = Math.min(line.length, target.length + allowedDistance);
        const matches: string[] = [];
        for (let length = minLength; length <= maxLength; length += 1) {
          for (let start = 0; start + length <= line.length; start += 1) {
            matches.push(line.slice(start, start + length));
          }
        }
        return matches;
      });
      if (candidates.some((candidate) => editDistance(candidate, target) <= allowedDistance)) {
        return entry.operator;
      }
    }
  }
  return '';
}

function matchCoachOperators(coach: string, routeFares: RouteFares): string[] {
  const key = normalizedKey(coach);
  if (!key) return [];
  return Object.entries(routeFares)
    .filter(([, coaches]) => Object.keys(coaches).some((savedCoach) => normalizedKey(savedCoach) === key))
    .map(([operator]) => operator);
}

export function extractTicketValues(text: string, logoText: string, routeFares: RouteFares): TicketScanValues {
  const dateText = text
    .split(/\r?\n/)
    .map((line) => line.replace(
      /\b(?:issued\s+on|issue\s+date)\b.*?(?=\b(?:journey\s+date|departure\s+date|travel\s+date)\b|$)/ig,
      '',
    ))
    .join('\n');
  const dateCandidates = extractLabelValues(dateText, TICKET_FIELD_LABELS.travelDate);
  const parsedDates = dateCandidates.map(parseTravelDate);
  const parsedDateValues = parsedDates.map(({ value }) => value).filter(Boolean);
  const travelDate = mostFrequent(parsedDateValues, (value) => value);
  const dateNeedsConfirmation = !travelDate && parsedDates.some(({ ambiguous }) => ambiguous);

  const seatValues = extractLabelValues(text, TICKET_FIELD_LABELS.seats);
  const ticketsCount = countSeats(seatValues);
  const totalFare = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.totalFare));
  const seatFare = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.seatFare));
  const total = totalFare ?? (
    seatFare !== undefined && ticketsCount !== undefined ? seatFare * ticketsCount : undefined
  );

  const due = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.due));
  const paid = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.paid));
  const coachNumber = mostFrequent(extractLabelValues(text, TICKET_FIELD_LABELS.coachNumber))
    .replace(/^\[|\]$/g, '');
  const logoOperator = matchLogoOperator(logoText);
  const coachOperators = matchCoachOperators(coachNumber, routeFares);
  const sameOperatorMatches = logoOperator && coachOperators.some(
    (coachOperator) => normalizedKey(logoOperator) === normalizedKey(coachOperator),
  );
  const operator = sameOperatorMatches
    ? logoOperator
    : '';
  const operatorWarning = sameOperatorMatches
    ? ''
    : logoOperator && coachOperators.length > 0
      ? `${logoOperator} logo and ${coachOperators.join(', ')} coach match different operators. Please choose.`
      : logoOperator || coachOperators.length > 0
        ? `Only the ${logoOperator ? 'logo' : 'coach'} matched an operator. Please choose.`
        : 'Could not match the ticket logo and coach to an operator. Please choose.';

  let cashReceived = '';
  let paymentMode: TicketScanValues['paymentMode'] = '';
  if (due !== undefined) {
    if (total !== undefined) cashReceived = String(Math.max(0, total - due));
    paymentMode = 'due';
  } else if (paid !== undefined) {
    cashReceived = String(paid);
    paymentMode = 'paid';
  }

  const phoneCandidates = extractLabelValues(text, TICKET_FIELD_LABELS.phoneNumber)
    .filter((value) => {
      const length = value.replace(/\D/g, '').length;
      return length >= 7 && length <= 15;
    });
  const phone = mostFrequent(phoneCandidates, (value) => value.replace(/\D/g, ''));
  const destination = mostFrequent(extractLabelValues(text, TICKET_FIELD_LABELS.toPlace))
    .replace(/\s*[\[(].*$/, '')
    .trim();

  return {
    operator,
    operatorWarning,
    coachNumber,
    passengerName: mostFrequent(extractLabelValues(text, TICKET_FIELD_LABELS.passengerName)),
    phoneNumber: phone.replace(/\D/g, ''),
    travelDate,
    dateNeedsConfirmation,
    toPlace: destination,
    tickets: ticketsCount === undefined ? '' : String(ticketsCount),
    totalTaka: total === undefined ? '' : String(total),
    cashReceived,
    due: due === undefined
      ? total !== undefined && paid !== undefined ? String(Math.max(0, total - paid)) : ''
      : String(due),
    paymentMode,
    pnr: mostFrequent(extractLabelValues(text, TICKET_FIELD_LABELS.pnr)),
  };
}

export function detectLogoOperator(logoText: string): string {
  return matchLogoOperator(logoText);
}
