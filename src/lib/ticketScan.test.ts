import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTicketFrame, extractTicketValues } from './ticketScan';

test('votes across repeated stubs, ignores issue date, and matches operator from saved coach', () => {
  const stub = [
    'Name: Alice Example 123 XY',
    'Mobile: +880 1712-345678',
    'Coach: [90-Mirpur-Khulna]',
    'Seat Number: F2',
    'Journey Date: 25 December 2026',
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

test('uses Seat Fare times the seat count only when Total Fare is absent', () => {
  const result = extractTicketValues(
    'Coach: 225lak\nSeats: A3, A4\nSeat Fare: BDT 500',
    {},
  );

  assert.equal(result.tickets, '2');
  assert.equal(result.totalTaka, '1000');
});

test('leaves numeric-only dates blank and ignores Issue Date', () => {
  const result = extractTicketValues(
    'Date: 01/02/2026\nIssue Date: 09/12/2026\nCoach: 225lak\nTotal Fare: 900',
    {},
  );

  assert.equal(result.travelDate, '');
  assert.equal(result.dateNeedsConfirmation, false);
});

test('keeps a journey date when an issue date follows it on the same line', () => {
  const result = extractTicketValues(
    'Journey Date: 25 Dec 2026 | Issue Date: 09 Dec 2026',
    {},
  );

  assert.equal(result.travelDate, '2026-12-25');
});

test('uses Date after Issue Date on the same line', () => {
  const result = extractTicketValues(
    'Issue Date: 9 Dec 2026 | Date: 25 Dec 2026',
    {},
  );

  assert.equal(result.travelDate, '2026-12-25');
});

test('uses word-month date parts without a browser text-date parser', () => {
  const result = extractTicketValues('Travel Date: 7 September 2026', {});

  assert.equal(result.travelDate, '2026-09-07');
});

test('reads only the leading coach code and joins a broken coach value', () => {
  const result = extractTicketValues(
    'Coach:\n[225\nlak-Khulna]',
    { Imperial: { '225lak': [] } },
  );

  assert.equal(result.coachNumber, '225lak');
  assert.equal(result.operator, 'Imperial');
});

test('joins a coach code split after its label when the full code matches Settings', () => {
  const result = extractTicketValues(
    'Coach: 22\n5-Mirpur-Khulna',
    { Ena: { '225-Mirpur-Khulna': [] } },
  );

  assert.equal(result.coachNumber, '225');
  assert.equal(result.operator, 'Ena');
});

test('preserves leading zeroes in the coach code', () => {
  const result = extractTicketValues(
    'Coach: [0090-Mirpur-Khulna]',
    { Ena: { '0090-Mirpur-Khulna': [] } },
  );

  assert.equal(result.coachNumber, '0090');
  assert.equal(result.operator, 'Ena');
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

test('uses restricted amount readings and warns when Total Fare differs from Seat Fare total', () => {
  const result = extractTicketValues(
    'Seats: A3, A4\nTotal Fare: 1,200.00\nSeat Fare: 500.00',
    {},
    {
      totalFare: ['1,200.00', '1,200.00', '1,800.00'],
      seatFare: ['500.00', '500.00', '500.00'],
    },
  );

  assert.equal(result.tickets, '2');
  assert.equal(result.totalTaka, '1200');
  assert.match(result.fareWarning, /does not match/);
});

test('recognizes the saved coach owner for each supported operator', () => {
  const companies = [
    { name: 'Lal Sabuj', coach: 'LS-05' },
    { name: 'Ena', coach: '90-Mirpur-Khulna' },
    { name: 'Imperial', coach: '225lak' },
  ] as const;

  companies.forEach(({ name, coach }) => {
    const result = extractTicketValues(
      [
        'Name: Sample Passenger',
        'Mobile: 01712345678',
        `Coach: ${coach}`,
        'Seats: A3, A4',
        'Journey Date: 25 Dec 2026',
        'To: Dhaka (Mirpur-10)',
        'Total Fare: BDT 1,300.00',
      ].join('\n'),
      { [name]: { [coach]: [] } },
      { totalFare: ['1,300.00'], seatFare: [] },
    );

    assert.equal(result.operator, name);
    assert.equal(result.passengerName, 'Sample Passenger');
    assert.equal(result.phoneNumber, '01712345678');
    assert.equal(result.coachNumber, coach.match(/^[A-Za-z0-9]+/)?.[0] ?? '');
    assert.equal(result.travelDate, '2026-12-25');
    assert.equal(result.toPlace, 'Dhaka');
    assert.equal(result.tickets, '2');
    assert.equal(result.totalTaka, '1300');
  });
});

test('requires two matching complete frames unless fare arithmetic confirms the amount', () => {
  const firstFrame = extractTicketValues(
    'Coach: 0090\nSeats: F2\nJourney Date: 25 Dec 2026\nTo: Dhaka\nTotal Fare: 900',
    {},
    { totalFare: ['900'], seatFare: [] },
  );
  const first = evaluateTicketFrame(firstFrame, '', 0);

  assert.equal(first.complete, true);
  assert.equal(first.accepted, false);
  assert.equal(first.consecutiveFrames, 1);
  assert.equal(evaluateTicketFrame(firstFrame, first.signature, first.consecutiveFrames).accepted, true);

  const arithmeticFrame = extractTicketValues(
    'Coach: 0090\nSeats: F2\nJourney Date: 25 Dec 2026\nTo: Dhaka\nTotal Fare: 900\nSeat Fare: 900',
    {},
    { totalFare: ['900'], seatFare: ['900'] },
  );
  assert.equal(evaluateTicketFrame(arithmeticFrame, '', 0).accepted, true);
});

test('incomplete frames cannot be accepted', () => {
  const incomplete = extractTicketValues(
    'Coach: 0090\nSeats: F2\nJourney Date: 25 Dec 2026\nTotal Fare: 900',
    {},
    { totalFare: ['900'], seatFare: [] },
  );

  assert.deepEqual(evaluateTicketFrame(incomplete, '', 0), {
    complete: false,
    signature: '',
    consecutiveFrames: 0,
    accepted: false,
  });
});
