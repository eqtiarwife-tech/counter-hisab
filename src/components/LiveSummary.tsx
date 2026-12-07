import React from 'react';
import { formatTaka } from '../lib/businessDay';
import type { BusOperator, ExpenseEntry, TicketSale } from '../types/ledger';

interface LiveSummaryProps {
  sales: TicketSale[];
  expenses: ExpenseEntry[];
  operators: BusOperator[];
}

export const LiveSummary: React.FC<LiveSummaryProps> = ({
  sales,
  expenses,
  operators,
}) => {
  // Build per-operator totals preserving operator list order, plus any extra operators in sales
  const opMap = new Map<
    string,
    { name: string; tickets: number; totalTaka: number; cashReceived: number; due: number; commission: number }
  >();

  for (const op of operators) {
    opMap.set(op.name.toLowerCase(), {
      name: op.name,
      tickets: 0,
      totalTaka: 0,
      cashReceived: 0,
      due: 0,
      commission: 0,
    });
  }

  for (const s of sales) {
    const key = s.operator.trim().toLowerCase() || 'other';
    const existing = opMap.get(key) || {
      name: s.operator || 'Other',
      tickets: 0,
      totalTaka: 0,
      cashReceived: 0,
      due: 0,
      commission: 0,
    };
    existing.tickets += Number(s.tickets) || 0;
    existing.totalTaka += Number(s.totalTaka) || 0;
    existing.cashReceived += Number(s.cashReceived) || 0;
    existing.due += Number(s.due) || 0;
    existing.commission += Number(s.commission) || 0;
    opMap.set(key, existing);
  }

  const operatorRows = Array.from(opMap.values());

  const totalTickets = sales.reduce((sum, s) => sum + (Number(s.tickets) || 0), 0);
  const totalSales = sales.reduce((sum, s) => sum + (Number(s.totalTaka) || 0), 0);
  const totalCashReceived = sales.reduce((sum, s) => sum + (Number(s.cashReceived) || 0), 0);
  const totalDue = sales.reduce((sum, s) => sum + (Number(s.due) || 0), 0);
  const totalCommission = sales.reduce((sum, s) => sum + (Number(s.commission) || 0), 0);

  const totalExpensesOut = expenses
    .filter((e) => e.entryType !== 'taken')
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const totalTakenIn = expenses
    .filter((e) => e.entryType === 'taken')
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  // Cash in hand = cash received from today's sales minus today's expenses (+ money taken from person if recorded)
  // Does NOT include due amounts or opening cash.
  const cashInHand = totalCashReceived - totalExpensesOut + totalTakenIn;

  return (
    <section className="bg-white border border-slate-300 rounded-sm overflow-hidden">
      <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">
          Live Summary (Today&apos;s Accounting)
        </h2>
        <span className="text-xs text-slate-600">
          Updates instantly · Excludes due amounts &amp; separate opening cash
        </span>
      </div>

      {/* Per-operator Excel breakdown table */}
      <div className="overflow-x-auto excel-grid-scroll">
        <table className="w-full border-collapse text-left min-w-[640px]">
          <thead>
            <tr className="bg-[#F1F5F9] border-b border-slate-300 text-[13px] font-semibold text-slate-800">
              <th className="px-3 py-2 border-r border-slate-300">Operator</th>
              <th className="px-3 py-2 text-right border-r border-slate-300">Tickets Sold</th>
              <th className="px-3 py-2 text-right border-r border-slate-300">Total Sales (৳)</th>
              <th className="px-3 py-2 text-right border-r border-slate-300">Cash Received (৳)</th>
              <th className="px-3 py-2 text-right border-r border-slate-300">Due (৳)</th>
              <th className="px-3 py-2 text-right">Commission (৳)</th>
            </tr>
          </thead>
          <tbody>
            {operatorRows.map((op) => (
              <tr key={op.name} className="border-b border-slate-200 text-[14px]">
                <td className="px-3 py-2 font-medium text-slate-900 border-r border-slate-200">
                  {op.name}
                </td>
                <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-slate-200">
                  {op.tickets}
                </td>
                <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-slate-200">
                  ৳{formatTaka(op.totalTaka)}
                </td>
                <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-slate-200">
                  ৳{formatTaka(op.cashReceived)}
                </td>
                <td
                  className={`px-3 py-2 text-right font-mono-num border-r border-slate-200 ${
                    op.due > 0 ? 'text-red-700 font-semibold' : 'text-slate-600'
                  }`}
                >
                  ৳{formatTaka(op.due)}
                </td>
                <td className="px-3 py-2 text-right font-mono-num text-emerald-800">
                  ৳{formatTaka(op.commission)}
                </td>
              </tr>
            ))}

            {/* Grand Totals Row */}
            <tr className="bg-slate-100 border-b border-slate-300 font-bold text-[14px]">
              <td className="px-3 py-2.5 text-slate-900 border-r border-slate-300">
                Grand Total (All Operators)
              </td>
              <td className="px-3 py-2.5 text-right font-mono-num text-slate-900 border-r border-slate-300">
                {totalTickets}
              </td>
              <td className="px-3 py-2.5 text-right font-mono-num text-slate-900 border-r border-slate-300">
                ৳{formatTaka(totalSales)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono-num text-slate-900 border-r border-slate-300">
                ৳{formatTaka(totalCashReceived)}
              </td>
              <td
                className={`px-3 py-2.5 text-right font-mono-num border-r border-slate-300 ${
                  totalDue > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                ৳{formatTaka(totalDue)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono-num text-emerald-800">
                ৳{formatTaka(totalCommission)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Cash Reconciliation Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-300 bg-slate-50">
        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-600">Cash Received (Sales)</div>
          <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">
            ৳{formatTaka(totalCashReceived)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-600">Total Expenses</div>
          <div className="text-lg font-bold font-mono-num text-red-700 mt-0.5">
            - ৳{formatTaka(totalExpensesOut)}
          </div>
          {totalTakenIn > 0 && (
            <div className="text-xs font-mono-num text-emerald-700 mt-0.5">
              + ৳{formatTaka(totalTakenIn)} taken from person
            </div>
          )}
        </div>

        <div className="px-4 py-3">
          <div className="text-xs font-medium text-slate-600">Total Commission Earned</div>
          <div className="text-lg font-bold font-mono-num text-emerald-800 mt-0.5">
            ৳{formatTaka(totalCommission)}
          </div>
        </div>

        <div className="px-4 py-3 bg-emerald-50">
          <div className="text-xs font-semibold text-emerald-900">
            Cash in Hand Right Now
          </div>
          <div className="text-xl font-bold font-mono-num text-emerald-900 mt-0.5">
            ৳{formatTaka(cashInHand)}
          </div>
          <div className="text-[11px] text-emerald-800 mt-0.5">
            Sales cash minus expenses (no due, no opening cash)
          </div>
        </div>
      </div>
    </section>
  );
};
