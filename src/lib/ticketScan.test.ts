import assert from 'node:assert/strict';
import test from 'node:test';
import { extractTicketValues } from './ticketScan';

test('votes across repeated stubs, ignores issue date, and matches operator from saved coach', () => {
  const stub = [
    'Name: Alice Example 123 XY',
    'Mobile: +880 1712-345678',
    'Coach: [90-Mirpur-Khulna]',
    'Seat Number: F2',
    'Journey Date: 25/12/2026',
    'Issued On: 09/12/2026',
    'Total Fare: BDT. 1,300.00',
    'To: Dhaka (Mirpur-10)',
    'Due: BDT 300',
  ].join('\n');
  const result = extractTicketValues(
    `${stub}\n${stub}\n${stub}`,
    { Ena: { '90-Mirpur-Khulna': [] } },
  );

  assert.equal(result.operator, 'Ena');
  assert.equal(result.coachNumber, '90');
  assert.equal(result.passengerName, 'Alice Example');
  assert.equal(result.phoneNumber, '8801712345678');
  assert.equal(result.travelDate, '2026-12-25');
  assert.equal(result.toPlace, 'Dhaka');
  assert.equal(result.tickets, '1');
  assert.equal(result.totalTaka, '1300');
  assert.equal(result.cashReceived, '1000');
  assert.equal(result.due, '300');
});

test('does not infer total taka from seat fare when Total Fare is absent', () => {
  const result = extractTicketValues(
    'Coach: 225lak\nSeats: A3, A4\nSeat Fare: BDT 500',
    {},
  );

  assert.equal(result.tickets, '2');
  assert.equal(result.totalTaka, '');
});

test('does not use an ambiguous journey date or an issue date', () => {
  const result = extractTicketValues(
    'Date: 01/02/2026\nIssue Date: 09/12/2026\nCoach: 225lak\nTotal Fare: 900',
    {},
  );

  assert.equal(result.travelDate, '');
  assert.equal(result.dateNeedsConfirmation, true);
});

test('keeps a journey date when an issue date follows it on the same line', () => {
  const result = extractTicketValues(
    'Journey Date: 25/12/2026 | Issue Date: 09/12/2026',
    {},
  );

  assert.equal(result.travelDate, '2026-12-25');
});

test('reads only the leading coach code and joins a broken coach value', () => {
  const result = extractTicketValues(
    'Coach:\n[225\nlak-Khulna]',
    { Imperial: { '225lak': [] } },
  );

  assert.equal(result.coachNumber, '225lak');
  assert.equal(result.operator, 'Imperial');
});

test('stops the coach code before a route separated by a space', () => {
  const result = extractTicketValues('Coach: 225lak Khulna', {});

  assert.equal(result.coachNumber, '225lak');
});

test('does not auto-select when a coach number belongs to multiple operators', () => {
  const result = extractTicketValues(
    'Coach: 225lak',
    { Ena: { '225lak': [] }, Imperial: { '225lak': [] } },
  );

  assert.equal(result.operator, '');
  assert.match(result.operatorWarning, /more than one operator/);
});

test('preserves a printed due amount when total fare is absent', () => {
  const result = extractTicketValues('Coach: 225lak\nDue: 300', {});

  assert.equal(result.totalTaka, '');
  assert.equal(result.due, '300');
  assert.equal(result.paymentMode, 'due');
});

test('does not invent a year for incomplete dates', () => {
  const result = extractTicketValues(
    'Journey Date: 25 Dec\nCoach: 225lak\nTotal Fare: 900',
    {},
  );

  assert.equal(result.travelDate, '');
});

test('cleans passenger names to letters and spaces', () => {
  const result = extractTicketValues('Name: Md. Rahman 123 XY', {});

  assert.equal(result.passengerName, 'Md Rahman');
});

test('leaves To, ticket count, and total blank when their labels are absent', () => {
  const result = extractTicketValues(
    'Dropping: Khulna\nSeat Fare: 500\nCoach: 90-Mirpur-Khulna',
    {},
  );

  assert.equal(result.toPlace, '');
  assert.equal(result.tickets, '');
  assert.equal(result.totalTaka, '');
});

test('does not include unrelated trailing label values in extracted fields', () => {
  const result = extractTicketValues(
    'Name: Alice Example XYZ: 123\nTo: Dhaka | XYZ: 999',
    {},
  );

  assert.equal(result.passengerName, 'Alice Example');
  assert.equal(result.toPlace, 'Dhaka');
});
