import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adjustCalendarDate,
  addDays,
  addMonths,
  addYears,
  formatEntryDateDisplay,
  formatDisplayDate,
  getBusinessDate,
  formatRolloverCountdown,
  getMonthBounds,
  parseDmyToYyyyMmDd,
} from './businessDay';

const dateCases = [
  ['01/01/2026', '2026-01-01'],
  ['29/02/2028', '2028-02-29'],
  ['31/12/2026', '2026-12-31'],
  ['10/12/2026', '2026-12-10'],
  ['12/10/2026', '2026-10-12'],
];

test('parses and displays requested day-first dates without swapping day and month', () => {
  for (const [display, iso] of dateCases) {
    assert.equal(parseDmyToYyyyMmDd(display), iso);
    assert.equal(formatDisplayDate(iso), display);
    assert.equal(formatEntryDateDisplay(iso, '10:30 AM'), `${display} 10:30 AM`);
  }
  assert.equal(parseDmyToYyyyMmDd('2026-02-31'), null);
  assert.equal(parseDmyToYyyyMmDd('10122026'), '2026-12-10');
  assert.equal(parseDmyToYyyyMmDd('12102026'), '2026-10-12');
});

test('date arithmetic rolls across years and clamps month and leap-day changes', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(adjustCalendarDate('2026-12-31', 1, 'day'), '2027-01-01');
  assert.equal(adjustCalendarDate('2026-12-31', 1, 'month'), '2027-01-31');
  assert.equal(adjustCalendarDate('2026-12-31', 1, 'year'), '2027-12-31');
  assert.equal(addMonths('2026-12-31', 1), '2027-01-31');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addYears('2028-02-29', 1), '2029-02-28');
  assert.deepEqual(getMonthBounds('2028-02'), { start: '2028-02-01', end: '2028-02-29' });
});

test('business day and rollover use Asia/Dhaka at the 2:00 AM boundary', () => {
  const before = new Date('2026-12-09T19:59:59.000Z');
  const after = new Date('2026-12-09T20:00:00.000Z');
  assert.equal(getBusinessDate(before), '2026-12-09');
  assert.equal(getBusinessDate(after), '2026-12-10');
  assert.equal(formatRolloverCountdown(before), '00h 00m 01s');
  assert.equal(formatRolloverCountdown(after), '24h 00m 00s');
});
