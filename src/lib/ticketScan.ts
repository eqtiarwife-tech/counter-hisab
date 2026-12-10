import type { RouteFares } from '../types/ledger';

// Extend these label groups when new ticket layouts use different wording.
export const TICKET_FIELD_LABELS = {
  passengerName: ['Passenger Name', 'Name'],
  phoneNumber: ['Mobile Number', 'Mobile No', 'Mobile', 'Phone Number', 'Phone', 'Number'],
  coachNumber: ['Coach Number', 'Coach No.', 'Coach No', 'Coach'],
  seats: ['Seat Numbers', 'Seat Number', 'Seat No.', 'Seats', 'Seat No', 'Seat'],
  travelDate: ['Journey Date', 'Departure Date', 'Travel Date', 'Date'],
  totalFare: ['Total Fare'],
  seatFare: ['Seat Fare'],
  toPlace: ['To'],
  due: ['Balance Due', 'Due Amount', 'Due'],
} as const;

export interface TicketColorProfile {
  blueBandRatio: number;
  lightBlueRatio: number;
  whiteBackgroundRatio: number;
  orangeTopRatio: number;
}

export const TICKET_COMPANY_CONFIG = [
  {
    operator: 'Lal Sabuj',
    color: 'white',
    brandNames: [],
    identifyingLabels: ['Boarding', 'Dropping', 'Printed Time', 'Issue Date'],
  },
  {
    operator: 'Ena',
    color: 'blue-bands',
    brandNames: ['ENA Transport'],
    identifyingLabels: ['PNR', 'Serial No', 'Issued On'],
  },
  {
    operator: 'Imperial',
    color: 'light-blue',
    brandNames: ['Imperial Express'],
    identifyingLabels: ['Ticket#', 'Online Booking', 'Gender', 'Age'],
  },
] as const;

export const SUPPORTED_OPERATORS = TICKET_COMPANY_CONFIG.map(({ operator }) => operator);

const normalizeTicketText = (value: string): string =>
  ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

export function detectTicketOperator(
  text: string,
  colors?: TicketColorProfile,
): string {
  const normalizedText = normalizeTicketText(text);
  const brandMatches = TICKET_COMPANY_CONFIG.filter(({ brandNames }) =>
    brandNames.some((brand) => normalizedText.includes(normalizeTicketText(brand))),
  );
  if (brandMatches.length === 1) return brandMatches[0].operator;
  if (brandMatches.length > 1) return '';

  const textMatches = TICKET_COMPANY_CONFIG.filter(({ identifyingLabels }) =>
    identifyingLabels.filter((label) =>
      normalizedText.includes(normalizeTicketText(label)),
    ).length >= 2,
  );
  if (textMatches.length === 1) return textMatches[0].operator;
  if (!colors || textMatches.length < 2) return '';

  const colorMatches = textMatches.filter(({ color }) => {
    if (color === 'white') {
      return colors.whiteBackgroundRatio >= 0.45 && colors.blueBandRatio < 0.2;
    }
    if (color === 'blue-bands') {
      return colors.blueBandRatio >= 0.18 &&
        (colors.orangeTopRatio >= 0.002 || colors.blueBandRatio >= 0.35);
    }
    return colors.lightBlueRatio >= 0.2 && colors.blueBandRatio < 0.35;
  });
  return colorMatches.length === 1 ? colorMatches[0].operator : '';
}

export interface TicketScanValues {
  operator: string;
  operatorWarning: string;
  fareWarning: string;
  fareMatchesSeatTotal: boolean;
  doubtfulFields: string[];
  coachNumber: string;
  passengerName: string;
  phoneNumber: string;
  travelDate: string;
  dateNeedsConfirmation: boolean;
  dueUnclear: boolean;
  toPlace: string;
  tickets: string;
  totalTaka: string;
  cashReceived: string;
  due: string;
  paymentMode: 'due' | 'paid' | '';
}

export interface TicketAmountReadings {
  totalFare?: string[];
  seatFare?: string[];
  due?: string[];
  dueUnclear?: boolean;
}

export interface TicketFrameDecision {
  complete: boolean;
  signature: string;
  consecutiveFrames: number;
  accepted: boolean;
}

export function evaluateTicketFrame(
  values: TicketScanValues,
  previousSignature: string,
  previousCount: number,
): TicketFrameDecision {
  const complete = getMissingTicketFields(values).length === 0;
  if (!complete) {
    return { complete: false, signature: '', consecutiveFrames: 0, accepted: false };
  }

  const signature = JSON.stringify([
    values.operator,
    values.passengerName,
    values.phoneNumber,
    values.coachNumber,
    values.travelDate,
    values.toPlace,
    values.tickets,
    values.totalTaka,
    values.cashReceived,
    values.due,
    values.paymentMode,
    values.fareWarning,
  ]);
  const consecutiveFrames = signature === previousSignature ? previousCount + 1 : 1;
  return {
    complete: true,
    signature,
    consecutiveFrames,
    accepted: values.fareMatchesSeatTotal || consecutiveFrames >= 2,
  };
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
  const numericMatch = raw.trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (numericMatch) {
    const year = Number(numericMatch[3].length === 2 ? `20${numericMatch[3]}` : numericMatch[3]);
    return validIsoDate(year, Number(numericMatch[2]), Number(numericMatch[1]));
  }

  const match = raw.trim().match(
    /^(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+([A-Za-z]{3,9})\.?[\s,./-]+(\d{4})$/i,
  );
  if (!match) return { value: '', ambiguous: false };

  const monthNames = [
    ['jan', 'january'], ['feb', 'february'], ['mar', 'march'],
    ['apr', 'april'], ['may'], ['jun', 'june'],
    ['jul', 'july'], ['aug', 'august'], ['sep', 'september'],
    ['oct', 'october'], ['nov', 'november'], ['dec', 'december'],
  ];
  const monthToken = match[2].toLowerCase().replace(/\.$/, '');
  const month = monthNames.findIndex((names) => names.includes(monthToken)) + 1;
  if (!month) return { value: '', ambiguous: false };
  return validIsoDate(Number(match[3]), month, Number(match[1]));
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
  const withoutClass = value.replace(/\s*\([^)]*\)/g, '');
  const withoutBrackets = withoutClass.replace(/[\[\]]/g, '').trim();
  return withoutBrackets.match(/^[A-Za-z0-9]+/)?.[0] ?? '';
}

function resolveCoachCode(firstLine: string, nextLine: string, routeFares: RouteFares): string {
  const firstText = firstLine.trim();
  const baseCode = extractCoachCode(firstText);
  if (!baseCode || !nextLine || /[\s-]/.test(firstText.replace(/[\[\]()]/g, ''))) return baseCode;

  const joinedCode = extractCoachCode(
    `${firstText}${nextLine.replace(/[\[\]()\s]/g, '')}`,
  );
  if (!joinedCode || joinedCode === baseCode) return baseCode;

  const savedCodes = new Set(
    Object.values(routeFares).flatMap((coaches) =>
      Object.keys(coaches).map((coach) => normalizedKey(extractCoachCode(coach))),
    ),
  );
  const baseIsSaved = savedCodes.has(normalizedKey(baseCode));
  const joinedIsSaved = savedCodes.has(normalizedKey(joinedCode));
  if (/^\d/.test(nextLine.trim()) || (joinedIsSaved && !baseIsSaved)) return joinedCode;
  if (baseIsSaved) return baseCode;
  if (/^[a-z]/.test(nextLine.trim())) return '';
  return baseCode;
}

function extractCoachValues(text: string, routeFares: RouteFares): string[] {
  const matcher = /(?:^|[|¦]\s*|\s+)(?:Coach Number|Coach No\.?|Coach)(?:\s*[:：#-]\s*|\s+|$)(.*)$/i;
  const lines = text.replace(/\r/g, '\n').split('\n');
  const values: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].trim().match(matcher);
    if (!match) continue;

    let firstLine = cleanValue(match[1] ?? '');
    let firstValueIndex = index;
    if (!firstLine) {
      firstValueIndex = index + 1;
      firstLine = lines[firstValueIndex]?.trim() ?? '';
    }
    if (!firstLine || containsAnotherLabel(firstLine)) continue;

    const nextLineIndex = firstValueIndex + 1;
    const nextLine = lines[nextLineIndex]?.trim() ?? '';
    const coachCode = resolveCoachCode(
      firstLine,
      nextLine && !containsAnotherLabel(nextLine) ? nextLine : '',
      routeFares,
    );
    if (coachCode) values.push(coachCode);
    if (nextLine && !containsAnotherLabel(nextLine) && coachCode) index = nextLineIndex;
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

export function extractTicketValues(
  text: string,
  routeFares: RouteFares,
  amountReadings?: TicketAmountReadings,
  detectedOperator = '',
): TicketScanValues {
  const dateText = text
    .split(/\r?\n/)
    .map((line) => line.replace(
      /\b(?:issued\s+on|issue\s+date)\b.*?(?=\b(?:journey\s+date|departure\s+date|travel\s+date|date)\b|$)/ig,
      '',
    ))
    .join('\n');
  const dateCandidates = extractLabelValues(dateText, TICKET_FIELD_LABELS.travelDate);
  const parsedDates = dateCandidates.map(parseTravelDate);
  const parsedDateValues = parsedDates.map(({ value }) => value).filter(Boolean);
  const travelDate = mostFrequent(parsedDateValues, (value) => value);
  const dateNeedsConfirmation = new Set(parsedDateValues).size > 1 ||
    (parsedDates.length > 1 && parsedDates.some(({ value }) => !value));

  const seatValues = extractLabelValues(text, TICKET_FIELD_LABELS.seats);
  const ticketsCount = countSeats(seatValues);
  const totalFare = readMoney(
    amountReadings?.totalFare ?? extractLabelValues(text, TICKET_FIELD_LABELS.totalFare),
  );
  const seatFare = readMoney(
    amountReadings?.seatFare ?? extractLabelValues(text, TICKET_FIELD_LABELS.seatFare),
  );
  const rawDue = readMoney(amountReadings?.due ?? extractLabelValues(text, TICKET_FIELD_LABELS.due));
  const calculatedTotal = seatFare !== undefined && ticketsCount !== undefined
    ? seatFare * ticketsCount
    : undefined;
  const total = totalFare ?? calculatedTotal;
  const dueUnclear = amountReadings?.dueUnclear === true ||
    (rawDue !== undefined && total !== undefined && rawDue > total);
  const due = dueUnclear ? undefined : rawDue;
  const fareMatchesSeatTotal = total !== undefined &&
    calculatedTotal !== undefined &&
    total === calculatedTotal;
  const fareWarning = totalFare !== undefined &&
    calculatedTotal !== undefined &&
    totalFare !== calculatedTotal
    ? `Total Fare (${totalFare}) does not match Seat Fare (${seatFare}) × Tickets (${ticketsCount}). Check the printed amount.`
    : '';

  const coachNumber = mostFrequent(extractCoachValues(text, routeFares), normalizedKey);
  const operator = detectedOperator;
  const operatorWarning = operator
    ? ''
    : 'The ticket company could not be identified from its printed text. Please choose an operator.';

  const cashReceived = due !== undefined && total !== undefined
    ? String(Math.max(0, total - due))
    : '';
  const paymentMode: TicketScanValues['paymentMode'] = due !== undefined ? 'due' : '';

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
    fareWarning,
    fareMatchesSeatTotal,
    doubtfulFields: [],
    coachNumber,
    passengerName: cleanPassengerName(mostFrequent(
      extractLabelValues(text, TICKET_FIELD_LABELS.passengerName),
      (value) => normalizedKey(cleanPassengerName(value)),
    )),
    phoneNumber: phone.replace(/\D/g, ''),
    travelDate,
    dateNeedsConfirmation,
    dueUnclear,
    toPlace: destination,
    tickets: ticketsCount === undefined ? '' : String(ticketsCount),
    totalTaka: total === undefined ? '' : String(total),
    cashReceived,
    due: due === undefined ? '' : String(due),
    paymentMode,
  };
}

export function getMissingTicketFields(values: TicketScanValues): Array<keyof TicketScanValues> {
  const requiredFields: Array<keyof TicketScanValues> = [
    'operator',
    'passengerName',
    'phoneNumber',
    'coachNumber',
    'travelDate',
    'toPlace',
    'tickets',
    'totalTaka',
  ];
  const missing = requiredFields.filter((field) => {
    const value = values[field];
    const empty = typeof value !== 'string' || !value.trim();
    const invalidTotal = field === 'totalTaka' &&
      (!Number.isFinite(Number(value)) || Number(value) < 0);
    const invalidTickets = field === 'tickets' && Number(value) <= 0;
    const unclearDate = field === 'travelDate' && values.dateNeedsConfirmation;
    return empty || invalidTotal || invalidTickets || unclearDate ||
      values.doubtfulFields.includes(field);
  });
  if (values.dueUnclear || values.doubtfulFields.includes('due') ||
    values.doubtfulFields.includes('cashReceived')) {
    if (!values.due.trim()) missing.push('due');
    if (!values.cashReceived.trim()) missing.push('cashReceived');
  }
  return missing;
}
