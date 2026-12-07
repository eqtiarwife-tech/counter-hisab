/**
 * Business day logic:
 * The business day rolls over at 2:00 AM, not midnight.
 * Any sale made between 00:00 and 01:59 belongs to the previous calendar day.
 */
export function getBusinessDate(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  return formatYyyyMmDd(shifted);
}

export function formatYyyyMmDd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return formatYyyyMmDd(dt);
}

export function formatDisplayDate(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  if (!y || !m || !d) return yyyyMmDd;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatEntryTimestamp(now: Date = new Date()): string {
  const day = String(now.getDate()).padStart(2, '0');
  const month = now.toLocaleDateString('en-GB', { month: 'short' });
  const hours = now.getHours();
  const mins = String(now.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${day} ${month}, ${h12}:${mins} ${ampm}`;
}

export function formatTaka(amount: number): string {
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  return rounded.toLocaleString('en-IN');
}

export function getMonthBounds(yyyyMm: string): { start: string; end: string } {
  const [y, m] = yyyyMm.split('-').map(Number);
  const year = y || new Date().getFullYear();
  const month = m || new Date().getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return {
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}
