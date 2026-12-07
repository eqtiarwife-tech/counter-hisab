import type { BusOperator } from '../types/ledger';

export function getCommissionRatePerTicket(
  operatorName: string,
  operators: BusOperator[],
): number {
  const operator = operators.find(
    (op) => op.name.trim().toLowerCase() === operatorName.trim().toLowerCase(),
  );
  if (operator) return operator.defaultCommission;

  const normalizedName = operatorName.trim().toLowerCase();
  if (normalizedName === 'lal sabuj' || normalizedName === 'ena') return 50;
  if (normalizedName === 'imperial') return 100;
  return 0;
}

export function calculateRowCommission(
  tickets: number,
  operatorName: string,
  operators: BusOperator[],
): number {
  const quantity = Math.max(0, Number(tickets) || 0);
  return quantity * getCommissionRatePerTicket(operatorName, operators);
}
