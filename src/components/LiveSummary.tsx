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
    <section className="bg-emerald-100 border-2 border-emerald-500 rounded-2xl md:rounded-sm overflow-hidden">
      <div className="px-3.5 py-3 md:px-3 md:py-2.5 bg-emerald-600 text-white border-b border-emerald-500 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base md:text-sm font-bold text-white">
          Live Summary (Today&apos;s Accounting)
        </h2>
        <span className="text-xs text-emerald-100">
          Updates instantly · Excludes due amounts &amp; separate opening cash
        </span>
      </div>

      {/* Mobile Native Summary Cards */}
      <div className="md:hidden p-3 space-y-3.5 bg-emerald-50">
        {/* Hero Cash in Hand Card */}
        <div className="bg-green-300 border-2 border-green-600 rounded-2xl p-4 text-green-950 shadow-sm">
          <div className="text-xs font-extrabold uppercase tracking-wide">
            Cash in Hand Right Now
          </div>
          <div className="text-3xl font-extrabold font-mono-num mt-1">
            ৳{formatTaka(cashInHand)}
          </div>
          <div className="text-xs text-green-900 mt-1 font-medium">
            Sales cash minus expenses (no due, no opening cash)
          </div>
        </div>

        {/* 2x2 Key Metrics */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-white border border-emerald-300 rounded-2xl p-3.5">
            <div className="text-xs font-semibold text-emerald-950">Cash Received</div>
            <div className="text-lg font-extrabold font-mono-num text-slate-950 mt-0.5">
              ৳{formatTaka(totalCashReceived)}
            </div>
          </div>

          <div className="bg-white border border-emerald-300 rounded-2xl p-3.5">
            <div className="text-xs font-semibold text-emerald-950">Expenses (Out)</div>
            <div className="text-lg font-extrabold font-mono-num text-red-700 mt-0.5">
              - ৳{formatTaka(totalExpensesOut)}
            </div>
            {totalTakenIn > 0 && (
              <div className="text-[11px] font-bold font-mono-num text-emerald-800 mt-0.5">
                + ৳{formatTaka(totalTakenIn)} taken
              </div>
            )}
          </div>

          <div className="bg-white border border-emerald-300 rounded-2xl p-3.5">
            <div className="text-xs font-semibold text-emerald-950">Commission</div>
            <div className="text-lg font-extrabold font-mono-num text-emerald-900 mt-0.5">
              ৳{formatTaka(totalCommission)}
            </div>
          </div>

          <div className="bg-white border border-emerald-300 rounded-2xl p-3.5">
            <div className="text-xs font-semibold text-emerald-950">Total Due</div>
            <div
              className={`text-lg font-extrabold font-mono-num mt-0.5 ${
                totalDue > 0 ? 'text-red-700' : 'text-slate-950'
              }`}
            >
              ৳{formatTaka(totalDue)}
            </div>
          </div>
        </div>

        {/* Per-Operator Cards */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide px-1">
            Per-Operator Breakdown
          </h3>
          {operatorRows.map((op) => (
            <div
              key={op.name}
              className="bg-white border border-emerald-300 rounded-2xl p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-emerald-100">
                <span className="text-base font-extrabold text-slate-950">{op.name}</span>
                <span className="px-2.5 py-0.5 text-xs font-bold font-mono-num bg-emerald-100 text-emerald-950 rounded-lg">
                  {op.tickets} tickets
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm font-mono-num">
                <div>
                  <div className="text-[11px] font-sans text-slate-600">Total Sales</div>
                  <div className="font-bold text-slate-950">৳{formatTaka(op.totalTaka)}</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-600">Cash Received</div>
                  <div className="font-bold text-slate-950">৳{formatTaka(op.cashReceived)}</div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-600">Due</div>
                  <div className={`font-bold ${op.due > 0 ? 'text-red-700' : 'text-slate-700'}`}>
                    ৳{formatTaka(op.due)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-600">Commission</div>
                  <div className="font-bold text-emerald-900">৳{formatTaka(op.commission)}</div>
                </div>
              </div>
            </div>
          ))}

          {/* Mobile Grand Total Card */}
          <div className="bg-emerald-200 border border-emerald-400 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-emerald-950">
                Grand Total (All Operators)
              </span>
              <span className="text-sm font-extrabold font-mono-num text-emerald-950">
                {totalTickets} tickets
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm font-mono-num">
              <div>
                <div className="text-[11px] font-sans text-emerald-900">Sales</div>
                <div className="font-extrabold text-slate-950">৳{formatTaka(totalSales)}</div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-emerald-900">Cash</div>
                <div className="font-extrabold text-slate-950">৳{formatTaka(totalCashReceived)}</div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-emerald-900">Due</div>
                <div className={`font-extrabold ${totalDue > 0 ? 'text-red-700' : 'text-slate-950'}`}>
                  ৳{formatTaka(totalDue)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-sans text-emerald-900">Commission</div>
                <div className="font-extrabold text-emerald-950">৳{formatTaka(totalCommission)}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop Excel Summary Table & Strip (Preserved) */}
      <div className="hidden md:block">
        {/* Per-operator Excel breakdown table */}
        <div className="overflow-x-auto excel-grid-scroll bg-emerald-50">
          <table className="w-full border-collapse text-left min-w-[640px]">
            <thead>
              <tr className="bg-emerald-200 border-b border-emerald-400 text-[13px] font-semibold text-emerald-950">
                <th className="px-3 py-2 border-r border-emerald-300">Operator</th>
                <th className="px-3 py-2 text-right border-r border-emerald-300">Tickets Sold</th>
                <th className="px-3 py-2 text-right border-r border-emerald-300">Total Sales (৳)</th>
                <th className="px-3 py-2 text-right border-r border-emerald-300">Cash Received (৳)</th>
                <th className="px-3 py-2 text-right border-r border-emerald-300">Due (৳)</th>
                <th className="px-3 py-2 text-right">Commission (৳)</th>
              </tr>
            </thead>
            <tbody>
              {operatorRows.map((op) => (
                <tr key={op.name} className="bg-emerald-50 border-b border-emerald-200 text-[14px]">
                  <td className="px-3 py-2 font-medium text-slate-900 border-r border-emerald-200">
                    {op.name}
                  </td>
                  <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-emerald-200">
                    {op.tickets}
                  </td>
                  <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-emerald-200">
                    ৳{formatTaka(op.totalTaka)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono-num text-slate-900 border-r border-emerald-200">
                    ৳{formatTaka(op.cashReceived)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono-num border-r border-emerald-200 ${
                      op.due > 0 ? 'text-red-700 font-semibold' : 'text-slate-700'
                    }`}
                  >
                    ৳{formatTaka(op.due)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono-num text-emerald-900 font-medium">
                    ৳{formatTaka(op.commission)}
                  </td>
                </tr>
              ))}

              {/* Grand Totals Row */}
              <tr className="bg-emerald-200/80 border-b border-emerald-400 font-bold text-[14px]">
                <td className="px-3 py-2.5 text-emerald-950 border-r border-emerald-300">
                  Grand Total (All Operators)
                </td>
                <td className="px-3 py-2.5 text-right font-mono-num text-slate-950 border-r border-emerald-300">
                  {totalTickets}
                </td>
                <td className="px-3 py-2.5 text-right font-mono-num text-slate-950 border-r border-emerald-300">
                  ৳{formatTaka(totalSales)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono-num text-slate-950 border-r border-emerald-300">
                  ৳{formatTaka(totalCashReceived)}
                </td>
                <td
                  className={`px-3 py-2.5 text-right font-mono-num border-r border-emerald-300 ${
                    totalDue > 0 ? 'text-red-700' : 'text-slate-950'
                  }`}
                >
                  ৳{formatTaka(totalDue)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono-num text-emerald-950">
                  ৳{formatTaka(totalCommission)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Cash Reconciliation Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-emerald-300 bg-emerald-100">
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-emerald-950">Cash Received (Sales)</div>
            <div className="text-lg font-bold font-mono-num text-slate-950 mt-0.5">
              ৳{formatTaka(totalCashReceived)}
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-emerald-950">Total Expenses</div>
            <div className="text-lg font-bold font-mono-num text-red-700 mt-0.5">
              - ৳{formatTaka(totalExpensesOut)}
            </div>
            {totalTakenIn > 0 && (
              <div className="text-xs font-mono-num text-emerald-800 mt-0.5">
                + ৳{formatTaka(totalTakenIn)} taken from person
              </div>
            )}
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-emerald-950">Total Commission Earned</div>
            <div className="text-lg font-bold font-mono-num text-emerald-900 mt-0.5">
              ৳{formatTaka(totalCommission)}
            </div>
          </div>

          <div className="px-4 py-3 bg-green-300/80">
            <div className="text-xs font-bold text-green-950">
              Cash in Hand Right Now
            </div>
            <div className="text-xl font-extrabold font-mono-num text-green-950 mt-0.5">
              ৳{formatTaka(cashInHand)}
            </div>
            <div className="text-[11px] text-green-900 mt-0.5">
              Sales cash minus expenses (no due, no opening cash)
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
