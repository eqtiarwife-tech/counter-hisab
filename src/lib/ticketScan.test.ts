import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectTicketOperator,
  evaluateTicketFrame,
  extractTicketValues,
  getMissingTicketFields,
} from './ticketScan';

test('votes across repeated stubs, ignores issue date, and does not infer operator from coach settings', () => {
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

  assert.equal(result.operator, '');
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

test('reads numeric journey dates and ignores Issue Date', () => {
  const result = extractTicketValues(
    'Date: 01/02/2026\nIssue Date: 09/12/2026\nCoach: 225lak\nTotal Fare: 900',
    {},
  );

  assert.equal(result.travelDate, '2026-02-01');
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

test('normalizes supported printed date formats to the sheet date format', () => {
  const dates = [
    ['Journey Date: 10 Dec 2026', '2026-12-10'],
    ['Travel Date: 11 Dec 2026', '2026-12-11'],
    ['Date: 09/12/26', '2026-12-09'],
  ] as const;

  dates.forEach(([text, expected]) => {
    assert.equal(extractTicketValues(text, {}).travelDate, expected);
  });
});

test('reads only the leading coach code and joins a broken coach value', () => {
  const result = extractTicketValues(
    'Coach:\n[225\nlak-Khulna]',
    { Imperial: { '225lak': [] } },
  );

  assert.equal(result.coachNumber, '225lak');
  assert.equal(result.operator, '');
});

test('joins a coach code split after its label when the full code matches Settings', () => {
  const result = extractTicketValues(
    'Coach: 22\n5-Mirpur-Khulna',
    { Ena: { '225-Mirpur-Khulna': [] } },
  );

  assert.equal(result.coachNumber, '225');
  assert.equal(result.operator, '');
});

test('preserves leading zeroes in the coach code', () => {
  const result = extractTicketValues(
    'Coach: [0090-Mirpur-Khulna]',
    { Ena: { '0090-Mirpur-Khulna': [] } },
  );

  assert.equal(result.coachNumber, '0090');
  assert.equal(result.operator, '');
});

test('stops the coach code before a route separated by a space', () => {
  const result = extractTicketValues('Coach: 225lak Khulna', {});

  assert.equal(result.coachNumber, '225lak');
});

test('does not guess the company from a coach listed for multiple operators', () => {
  const result = extractTicketValues(
    'Coach: 225lak',
    { Ena: { '225lak': [] }, Imperial: { '225lak': [] } },
  );

  assert.equal(result.operator, '');
  assert.match(result.operatorWarning, /could not be identified/);
});

test('preserves a printed due amount when total fare is absent', () => {
  const result = extractTicketValues('Coach: 225lak\nDue: 300', {});

  assert.equal(result.totalTaka, '');
  assert.equal(result.due, '300');
  assert.equal(result.paymentMode, 'due');
});

test('calculates Cash received from Due and leaves payment fields empty when Due is absent', () => {
  const withDue = extractTicketValues(
    'Coach: 225lak\nSeats: A3\nJourney Date: 25 Dec 2026\nTo: Mirpur\nTotal Fare: 650',
    {},
    { totalFare: ['650'], due: ['350'] },
  );
  assert.equal(withDue.cashReceived, '300');
  assert.equal(withDue.due, '350');

  const withoutDue = extractTicketValues('Total Fare: 650', {});
  assert.equal(withoutDue.cashReceived, '');
  assert.equal(withoutDue.due, '');
});

test('leaves an unclear or impossible Due amount blank for manual entry', () => {
  const unclear = extractTicketValues(
    'Total Fare: 650',
    {},
    { totalFare: ['650'], dueUnclear: true },
  );
  assert.equal(unclear.cashReceived, '');
  assert.equal(unclear.due, '');

  const impossible = extractTicketValues(
    'Total Fare: 650',
    {},
    { totalFare: ['650'], due: ['900'] },
  );
  assert.equal(impossible.cashReceived, '');
  assert.equal(impossible.due, '');
});

test('detects companies from their printed English text and uses color only to resolve ambiguity', () => {
  const companies = [
    {
      text: 'Boarding Dropping Printed Time To: Sonapur',
      colors: {
        blueBandRatio: 0.02,
        lightBlueRatio: 0.01,
        whiteBackgroundRatio: 0.75,
        orangeTopRatio: 0,
      },
      expected: 'Lal Sabuj',
    },
    {
      text: 'ENA Transport (PVT.) LTD. PNR Serial No To: Khulna',
      colors: {
        blueBandRatio: 0.7,
        lightBlueRatio: 0.03,
        whiteBackgroundRatio: 0.1,
        orangeTopRatio: 0.02,
      },
      expected: 'Ena',
    },
    {
      text: 'Imperial Express Ltd. Ticket# Coach No Journey Date Online Booking To: Cox’s Bazar',
      colors: {
        blueBandRatio: 0.05,
        lightBlueRatio: 0.55,
        whiteBackgroundRatio: 0.05,
        orangeTopRatio: 0,
      },
      expected: 'Imperial',
    },
  ] as const;

  companies.forEach(({ text, colors, expected }) => {
    assert.equal(detectTicketOperator(text, colors), expected);
    assert.equal(detectTicketOperator(text), expected);
  });
  assert.equal(
    detectTicketOperator('A white ticket with blue bands', {
      blueBandRatio: 0.02,
      lightBlueRatio: 0.01,
      whiteBackgroundRatio: 0.75,
      orangeTopRatio: 0,
    }),
    '',
  );
  assert.equal(
    detectTicketOperator('PNR Serial No', {
      blueBandRatio: 0.02,
      lightBlueRatio: 0.01,
      whiteBackgroundRatio: 0.75,
      orangeTopRatio: 0,
    }),
    'Ena',
  );
  assert.equal(
    detectTicketOperator('Boarding Dropping PNR Serial No', {
      blueBandRatio: 0.7,
      lightBlueRatio: 0.03,
      whiteBackgroundRatio: 0.1,
      orangeTopRatio: 0.02,
    }),
    'Ena',
  );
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

test('does not guess the company from coach settings when printed text is unclear', () => {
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

    assert.equal(result.operator, '');
    assert.equal(result.passengerName, 'Sample Passenger');
    assert.equal(result.phoneNumber, '01712345678');
    assert.equal(result.coachNumber, coach.match(/^[A-Za-z0-9]+/)?.[0] ?? '');
    assert.equal(result.travelDate, '2026-12-25');
    assert.equal(result.toPlace, 'Dhaka');
    assert.equal(result.tickets, '2');
    assert.equal(result.totalTaka, '1300');
  });
});

test('extracts Lal Sabuj, Ena, and Imperial example tickets', () => {
  const tickets = [
    {
      text: [
        'Name: Sample Passenger',
        'Mobile: 01712345678',
        'Coach: 211(AC)',
        'Seat Number: A1',
        'Journey Date: 10 Dec 2026',
        'To: Sonapur',
        'Total Fare: 650',
        'Boarding: Main Counter',
        'Dropping: Sonapur',
        'Printed Time: 10:00',
        'COUNTER COPY',
      ].join('\n'),
      colors: {
        blueBandRatio: 0.02,
        lightBlueRatio: 0.01,
        whiteBackgroundRatio: 0.75,
        orangeTopRatio: 0,
      },
      operator: 'Lal Sabuj',
      coach: '211',
      date: '2026-12-10',
      destination: 'Sonapur',
    },
    {
      text: [
        'ENA Transport (PVT.) LTD.',
        'Name: Sample Passenger',
        'Mobile: 01712345678',
        'Coach: [200-DHA-KHU-ECO]',
        'Seats: E1',
        'Journey Date: 11 Dec 2026',
        'To: Khulna',
        'Total Fare: 650',
        'PNR: 123',
        'Serial No: 456',
        'COUNTER COPY',
      ].join('\n'),
      operator: 'Ena',
      coach: '200',
      date: '2026-12-11',
      destination: 'Khulna',
    },
    {
      text: [
        'Imperial Express Ltd.',
        'Name: Sample Passenger',
        'Mobile: 01712345678',
        'Coach No.: 300',
        'Seat No.: A1',
        'Journey Date: 09/12/26',
        'To: Cox’s Bazar',
        'Total Fare: 650',
        'Ticket#: 123',
        'Online Booking',
      ].join('\n'),
      operator: 'Imperial',
      coach: '300',
      date: '2026-12-09',
      destination: 'Cox’s Bazar',
    },
  ];

  tickets.forEach(({ text, operator, coach, date, destination, colors }) => {
    const detectedOperator = detectTicketOperator(text, colors);
    const result = extractTicketValues(text, {}, undefined, detectedOperator);
    assert.equal(result.operator, operator);
    assert.equal(result.coachNumber, coach);
    assert.equal(result.travelDate, date);
    assert.equal(result.toPlace, destination);
    assert.deepEqual(getMissingTicketFields(result), []);
  });
});

test('requires unclear handwritten Due and Cash received to be filled before adding', () => {
  const unclearDue = extractTicketValues(
    'Coach: 200\nName: Sample Passenger\nMobile: 01712345678\nSeats: E1\nJourney Date: 11 Dec 2026\nTo: Khulna\nTotal Fare: 650',
    {},
    { totalFare: ['650'], dueUnclear: true },
    'Ena',
  );

  assert.equal(unclearDue.due, '');
  assert.equal(unclearDue.cashReceived, '');
  assert.deepEqual(getMissingTicketFields(unclearDue).slice(-2), ['due', 'cashReceived']);
});

test('requires two matching complete frames unless fare arithmetic confirms the amount', () => {
  const firstFrame = extractTicketValues(
    'Name: Sample Passenger\nMobile: 01712345678\nCoach: 0090\nSeats: F2\nJourney Date: 25 Dec 2026\nTo: Dhaka\nTotal Fare: 900',
    {},
    { totalFare: ['900'], seatFare: [] },
    'Ena',
  );
  const first = evaluateTicketFrame(firstFrame, '', 0);

  assert.equal(first.complete, true);
  assert.equal(first.accepted, false);
  assert.equal(first.consecutiveFrames, 1);
  assert.equal(evaluateTicketFrame(firstFrame, first.signature, first.consecutiveFrames).accepted, true);

  const arithmeticFrame = extractTicketValues(
    'Name: Sample Passenger\nMobile: 01712345678\nCoach: 0090\nSeats: F2\nJourney Date: 25 Dec 2026\nTo: Dhaka\nTotal Fare: 900\nSeat Fare: 900',
    {},
    { totalFare: ['900'], seatFare: ['900'] },
    'Ena',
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
