import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateRowCommission, calculateSaleCommission } from './commission';
import type { BusOperator } from '../types/ledger';

const operators: BusOperator[] = [
  {
    id: 'imperial',
    workspaceId: 'main',
    name: 'Imperial',
    coaches: [],
    defaultCommission: 100,
    specialCoachCommissions: [{ coach: '205', rate: 200 }],
  },
];

test('uses the special coach rate for every ticket and the default for other coaches', () => {
  assert.equal(calculateRowCommission(10, 'Imperial', operators, '205'), 2000);
  assert.equal(calculateRowCommission(10, 'Imperial', operators, '206'), 1000);
  assert.equal(calculateRowCommission(10, 'Imperial', operators, ' 205 '), 2000);
});

test('supports special rates above the former rate limit', () => {
  const highRateOperator = [{
    ...operators[0],
    specialCoachCommissions: [{ coach: '205', rate: 250_000 }],
  }];
  assert.equal(calculateRowCommission(2, 'Imperial', highRateOperator, '205'), 500_000);
});

test('calculates report commission from the active operator rate and sale coach', () => {
  assert.equal(
    calculateSaleCommission({
      tickets: 10,
      operator: 'Imperial',
      coachNumber: '205',
      commission: 0,
    }, operators),
    2000,
  );
});

test('keeps saved commission for historical sales whose operator was deleted', () => {
  assert.equal(
    calculateSaleCommission({
      tickets: 10,
      operator: 'Custom Operator',
      coachNumber: '205',
      commission: 1234,
    }, []),
    1234,
  );
});
