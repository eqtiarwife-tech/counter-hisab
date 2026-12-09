/**
 * Business day logic:
 * The business day rolls over at 2:00 AM, not midnight.
 * Any sale made between 00:00 and 01:59 belongs to the previous calendar day.
 */
const DHAKA_TIME_ZONE = 'Asia/Dhaka';
const DAY_MS = 24 * 60 * 60 * 1000;

interface DhakaDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

function getDhakaDateParts(now: Date): DhakaDateParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DHAKA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
    millisecond: now.getUTCMilliseconds(),
  };
}

function makeUtcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function isoDateParts(value: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = makeUtcDate(year, month, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return [year, month, day];
}

function formatUtcDate(date: Date): string {
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function getBusinessDate(now: Date = new Date()): string {
  const parts = getDhakaDateParts(now);
  const date = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  return parts.hour < 2 ? addDays(date, -1) : date;
}

export function formatYyyyMmDd(date: Date): string {
  return formatUtcDate(date);
}

export function addDays(yyyyMmDd: string, deltaDays: number): string {
  const parts = isoDateParts(yyyyMmDd);
  if (!parts || !Number.isFinite(deltaDays)) return yyyyMmDd;
  const date = makeUtcDate(...parts);
  date.setUTCDate(date.getUTCDate() + Math.trunc(deltaDays));
  return formatUtcDate(date);
}

export function addMonths(yyyyMmDd: string, deltaMonths: number): string {
  const parts = isoDateParts(yyyyMmDd);
  if (!parts || !Number.isFinite(deltaMonths)) return yyyyMmDd;
  const [year, month, day] = parts;
  const targetMonth = makeUtcDate(year, month + Math.trunc(deltaMonths), 1);
  const lastDay = makeUtcDate(
    targetMonth.getUTCFullYear(),
    targetMonth.getUTCMonth() + 2,
    0,
  ).getUTCDate();
  targetMonth.setUTCDate(Math.min(day, lastDay));
  return formatUtcDate(targetMonth);
}

export function addYears(yyyyMmDd: string, deltaYears: number): string {
  if (!Number.isFinite(deltaYears)) return yyyyMmDd;
  return addMonths(yyyyMmDd, Math.trunc(deltaYears) * 12);
}

export function adjustCalendarDate(
  yyyyMmDd: string,
  amount: number,
  unit: 'day' | 'month' | 'year',
): string {
  if (unit === 'month') return addMonths(yyyyMmDd, amount);
  if (unit === 'year') return addYears(yyyyMmDd, amount);
  return addDays(yyyyMmDd, amount);
}

export function formatDisplayDate(yyyyMmDd: string): string {
  return formatDmyDate(yyyyMmDd);
}

export function formatEntryTimestamp(now: Date = new Date()): string {
  const { hour: hours, minute } = getDhakaDateParts(now);
  const mins = String(minute).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${h12}:${mins} ${ampm}`;
}

export function formatEntryTimeDisplay(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const commaIdx = trimmed.lastIndexOf(',');
  if (commaIdx >= 0) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

export function formatEntryDateDisplay(businessDate: string, rawTime: string): string {
  const date = formatDmyDate(businessDate);
  const time = formatEntryTimeDisplay(rawTime);
  return [date, time].filter(Boolean).join(' ');
}

export function formatDmyDate(yyyyMmDd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((yyyyMmDd || '').trim());
  if (!match) return yyyyMmDd || '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function parseDmyToYyyyMmDd(input: string): string | null {
  const clean = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return isoDateParts(clean) ? clean : null;
  }
  const match =
    /^(\d{2})(\d{2})(\d{4})$/.exec(clean) ??
    /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(clean);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = makeUtcDate(year, month, day);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return formatUtcDate(dt);
}

export function formatRolloverCountdown(now: Date = new Date()): string {
  const parts = getDhakaDateParts(now);
  const wallNow = makeUtcDate(parts.year, parts.month, parts.day);
  wallNow.setUTCHours(parts.hour, parts.minute, parts.second, parts.millisecond);
  const target = makeUtcDate(parts.year, parts.month, parts.day);
  target.setUTCHours(2, 0, 0, 0);
  if (wallNow.getTime() >= target.getTime()) {
    target.setTime(target.getTime() + DAY_MS);
  }
  const diffMs = Math.max(0, target.getTime() - wallNow.getTime());
  const totalSecs = Math.floor(diffMs / 1000);
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = totalSecs % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

export function formatTaka(amount: number): string {
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  return rounded.toLocaleString('en-IN');
}

export function getMonthBounds(yyyyMm: string): { start: string; end: string } {
  const [y, m] = yyyyMm.split('-').map(Number);
  const current = getDhakaDateParts(new Date());
  const year = y || current.year;
  const month = m || current.month;
  const lastDay = makeUtcDate(year, month + 1, 0).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}
