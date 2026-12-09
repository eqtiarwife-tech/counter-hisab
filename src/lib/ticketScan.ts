import type { RouteFares } from '../types/ledger';

// Extend these label groups when new ticket layouts use different wording.
export const TICKET_FIELD_LABELS = {
  passengerName: ['Passenger Name', 'Name'],
  phoneNumber: ['Mobile Number', 'Mobile No', 'Mobile', 'Phone Number', 'Phone', 'Number'],
  coachNumber: ['Coach Number', 'Coach No.', 'Coach No', 'Coach'],
  seats: ['Seat Numbers', 'Seat Number', 'Seat No.', 'Seats', 'Seat No', 'Seat'],
  travelDate: ['Journey Date', 'Departure Date', 'Travel Date', 'Date'],
  totalFare: ['Total Fare'],
  toPlace: ['To'],
  due: ['Balance Due', 'Due Amount', 'Due'],
  paid: ['Amount Paid', 'Paid Amount', 'Cash Received', 'Paid'],
} as const;

export const SUPPORTED_OPERATORS = ['Ena', 'Lal Sabuj', 'Imperial'] as const;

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
  'Ticket',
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
      `\\s+(?:${BOUNDARY_LABELS.map(escapeRegex).sort((a, b) => b.length - a.length).join('|')}|[A-Z]{2,8}(?:\\s+(?:No\\.?|Number|ID))?)\\s*[:：#]`,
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
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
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

function extractCoachCode(value: string): string {
  const withoutBrackets = value.replace(/[\[\]()]/g, '').trim();
  return withoutBrackets.match(/^[A-Za-z0-9]+/)?.[0] ?? '';
}

function extractCoachValues(text: string): string[] {
  const matcher = /(?:^|[|¦]\s*|\s+)(?:Coach Number|Coach No\.?|Coach)(?:\s*[:：#-]\s*|\s+|$)(.*)$/i;
  const lines = text.replace(/\r/g, '\n').split('\n');
  const values: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].trim().match(matcher);
    if (!match) continue;

    let value = cleanValue(match[1] ?? '');
    const inlineValue = Boolean(value);
    let continuationLines = 0;
    if (!inlineValue) {
      for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex += 1) {
        const nextLine = lines[nextIndex].trim();
        if (!nextLine || containsAnotherLabel(nextLine)) break;
        value += nextLine.replace(/[\[\]()\s]/g, '');
        index = nextIndex;
        continuationLines += 1;
        if (continuationLines >= 2) break;
      }
    }

    const coachCode = extractCoachCode(value);
    if (coachCode) values.push(coachCode);
  }
  return values;
}

function cleanPassengerName(value: string): string {
  const words = value
    .replace(/[^A-Za-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (words.length > 1 && words[words.length - 1].length <= 2) words.pop();
  return words.join(' ');
}

function matchCoachOperators(coach: string, routeFares: RouteFares): string[] {
  const key = normalizedKey(extractCoachCode(coach));
  if (!key) return [];
  return Object.entries(routeFares)
    .filter(([, coaches]) => Object.keys(coaches).some(
      (savedCoach) => normalizedKey(extractCoachCode(savedCoach)) === key,
    ))
    .map(([operator]) => operator);
}

export function extractTicketValues(text: string, routeFares: RouteFares): TicketScanValues {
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
  const total = totalFare;

  const due = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.due));
  const paid = readMoney(extractLabelValues(text, TICKET_FIELD_LABELS.paid));
  const coachNumber = mostFrequent(extractCoachValues(text), normalizedKey);
  const coachOperators = matchCoachOperators(coachNumber, routeFares);
  const knownCoachOperators = coachOperators
    .map((operator) => SUPPORTED_OPERATORS.find((name) => normalizedKey(name) === normalizedKey(operator)))
    .filter((operator): operator is (typeof SUPPORTED_OPERATORS)[number] => Boolean(operator));
  const operator = knownCoachOperators.length === 1 ? knownCoachOperators[0] : '';
  const operatorWarning = knownCoachOperators.length > 1
    ? 'This coach number matches more than one operator in Settings. Please choose.'
    : knownCoachOperators.length === 0
      ? 'This coach number was not found in Settings. Please choose an operator.'
      : '';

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
    passengerName: cleanPassengerName(mostFrequent(
      extractLabelValues(text, TICKET_FIELD_LABELS.passengerName),
      (value) => normalizedKey(cleanPassengerName(value)),
    )),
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
  };
}
