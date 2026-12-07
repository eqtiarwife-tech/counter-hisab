import type { BusOperator, CommissionOverride } from '../types/ledger';

export function getCommissionRatePerTicket(
  operatorName: string,
  coachNumber: string,
  operators: BusOperator[],
  overrides: CommissionOverride[],
): number {
  const opNorm = operatorName.trim().toLowerCase();
  const coachNorm = coachNumber.trim().toLowerCase();

  const override = overrides.find(
    (o) =>
      o.operatorName.trim().toLowerCase() === opNorm &&
      o.coachNumber.trim().toLowerCase() === coachNorm,
  );
  if (override) {
    return override.rate;
  }

  const operator = operators.find((op) => op.name.trim().toLowerCase() === opNorm);
  if (operator) {
    return operator.defaultCommission;
  }

  // Fallback defaults matching specification
  if (opNorm === 'lal sabuj' && coachNorm === '205 ctg') return 100;
  if (opNorm === 'lal sabuj') return 50;
  if (opNorm === 'imperial') return 100;
  if (opNorm === 'ena') return 50;
  return 0;
}

export function calculateRowCommission(
  tickets: number,
  operatorName: string,
  coachNumber: string,
  operators: BusOperator[],
  overrides: CommissionOverride[],
): number {
  const qty = Math.max(0, Number(tickets) || 0);
  const rate = getCommissionRatePerTicket(operatorName, coachNumber, operators, overrides);
  return qty * rate;
}
