import type { BusOperator, TicketSale } from '../types/ledger';

export function getCommissionRatePerTicket(
  operatorName: string,
  operators: BusOperator[],
  coachNumber = '',
): number {
  const operator = operators.find(
    (op) => op.name.trim().toLowerCase() === operatorName.trim().toLowerCase(),
  );
  if (operator) {
    const coach = coachNumber.trim().toLowerCase();
    const specialRate = operator.specialCoachCommissions?.find(
      (entry) => entry.coach.trim().toLowerCase() === coach,
    )?.rate;
    return specialRate ?? operator.defaultCommission;
  }

  const normalizedName = operatorName.trim().toLowerCase();
  if (normalizedName === 'lal sabuj' || normalizedName === 'ena') return 50;
  if (normalizedName === 'imperial') return 100;
  return 0;
}

export function calculateRowCommission(
  tickets: number,
  operatorName: string,
  operators: BusOperator[],
  coachNumber = '',
): number {
  const quantity = Math.max(0, Number(tickets) || 0);
  return quantity * getCommissionRatePerTicket(operatorName, operators, coachNumber);
}

export function calculateSaleCommission(
  sale: Pick<TicketSale, 'tickets' | 'operator' | 'coachNumber' | 'commission'>,
  operators: BusOperator[],
): number {
  const operatorExists = operators.some(
    (op) => op.name.trim().toLowerCase() === sale.operator.trim().toLowerCase(),
  );
  if (!operatorExists) return Number(sale.commission) || 0;
  return calculateRowCommission(sale.tickets, sale.operator, operators, sale.coachNumber);
}
