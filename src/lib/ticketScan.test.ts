import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLogoOperator, extractTicketValues } from './ticketScan';

test('votes across repeated stubs, ignores issue date, and matches operator using logo and saved coach', () => {
  const stub = [
    'Name: Alice Example',
    'Mobile: +880 1712-345678',
    'Coach: [90-Mirpur-Khulna]',
    'Seat Number: F2',
    'Journey Date: 25/12/2026',
    'Issued On: 09/12/2026',
    'Total Fare: BDT. 1,300.00',
    'To: Dhaka (Mirpur-10)',
    'Due: BDT 300',
    'PNR: ENA123',
  ].join('\n');
  const result = extractTicketValues(
    `${stub}\n${stub}\n${stub}`,
    'ENA Express',
    { Ena: { '90-Mirpur-Khulna': [] } },
  );

  assert.equal(result.operator, 'Ena');
  assert.equal(result.coachNumber, '90-Mirpur-Khulna');
  assert.equal(result.passengerName, 'Alice Example');
  assert.equal(result.phoneNumber, '8801712345678');
  assert.equal(result.travelDate, '2026-12-25');
  assert.equal(result.toPlace, 'Dhaka');
  assert.equal(result.tickets, '1');
  assert.equal(result.totalTaka, '1300');
  assert.equal(result.cashReceived, '1000');
  assert.equal(result.due, '300');
  assert.equal(result.pnr, 'ENA123');
});

test('uses seat fare times seat count when total fare is absent', () => {
  const result = extractTicketValues(
    'Coach: 225lak\nSeats: A3, A4\nSeat Fare: BDT 500',
    '',
    {},
  );

  assert.equal(result.tickets, '2');
  assert.equal(result.totalTaka, '1000');
});

test('does not use an ambiguous journey date or an issue date', () => {
  const result = extractTicketValues(
    'Date: 01/02/2026\nIssue Date: 09/12/2026\nCoach: 225lak\nTotal Fare: 900',
    '',
    {},
  );

  assert.equal(result.travelDate, '');
  assert.equal(result.dateNeedsConfirmation, true);
});

test('keeps a journey date when an issue date follows it on the same line', () => {
  const result = extractTicketValues(
    'Journey Date: 25/12/2026 | Issue Date: 09/12/2026',
    '',
    {},
  );

  assert.equal(result.travelDate, '2026-12-25');
});

test('does not auto-select an operator when logo and coach disagree', () => {
  const result = extractTicketValues(
    'Coach: 225lak',
    'Imperial',
    { Ena: { '225lak': [] } },
  );

  assert.equal(result.operator, '');
  assert.match(result.operatorWarning, /different operators/);
});

test('uses the logo to disambiguate a coach shared by two operators', () => {
  const result = extractTicketValues(
    'Coach: 225lak',
    'Imperial',
    { Ena: { '225lak': [] }, Imperial: { '225lak': [] } },
  );

  assert.equal(result.operator, 'Imperial');
  assert.equal(result.operatorWarning, '');
});

test('preserves a printed due amount when total fare is absent', () => {
  const result = extractTicketValues('Coach: 225lak\nDue: 300', '', {});

  assert.equal(result.totalTaka, '');
  assert.equal(result.due, '300');
  assert.equal(result.paymentMode, 'due');
});

test('does not invent a year for incomplete dates and tolerates a small logo OCR error', () => {
  const result = extractTicketValues(
    'Journey Date: 25 Dec\nCoach: 225lak\nTotal Fare: 900',
    'Imperlal',
    {},
  );

  assert.equal(result.travelDate, '');
  assert.equal(detectLogoOperator('Imperlal'), 'Imperial');
});
