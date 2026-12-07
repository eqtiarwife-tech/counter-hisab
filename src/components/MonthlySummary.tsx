import React, { useEffect, useState } from 'react';
import { formatTaka, getMonthBounds } from '../lib/businessDay';
import { subscribeMonthlyData } from '../lib/firestoreService';
import type { BusOperator, ExpenseEntry, TicketSale } from '../types/ledger';

interface MonthlySummaryProps {
  initialMonth: string; // YYYY-MM
  operators: BusOperator[];
}

export const MonthlySummary: React.FC<MonthlySummaryProps> = ({
  initialMonth,
  operators,
}) => {
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [loading, setLoading] = useState(true);
  const [sales, setSales] = useState<TicketSale[]>([]);
  const [expenses, setExpenses] = useState<ExpenseEntry[]>([]);

  useEffect(() => {
    setLoading(true);
    const { start, end } = getMonthBounds(selectedMonth);
    const unsub = subscribeMonthlyData(start, end, (data) => {
      setSales(data.sales);
      setExpenses(data.expenses);
      setLoading(false);
    });
    return unsub;
  }, [selectedMonth]);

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
    const row = opMap.get(key) || {
      name: s.operator || 'Other',
      tickets: 0,
      totalTaka: 0,
      cashReceived: 0,
      due: 0,
      commission: 0,
    };
    row.tickets += Number(s.tickets) || 0;
    row.totalTaka += Number(s.totalTaka) || 0;
    row.cashReceived += Number(s.cashReceived) || 0;
    row.due += Number(s.due) || 0;
    row.commission += Number(s.commission) || 0;
    opMap.set(key, row);
  }

  const totalTickets = sales.reduce((s, r) => s + (Number(r.tickets) || 0), 0);
  const totalSales = sales.reduce((s, r) => s + (Number(r.totalTaka) || 0), 0);
  const totalCash = sales.reduce((s, r) => s + (Number(r.cashReceived) || 0), 0);
  const totalDue = sales.reduce((s, r) => s + (Number(r.due) || 0), 0);
  const totalCommission = sales.reduce((s, r) => s + (Number(r.commission) || 0), 0);
  const totalExpenses = expenses
    .filter((e) => e.entryType !== 'taken')
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  return (
    <section className="bg-white border border-slate-300 rounded-sm overflow-hidden">
      <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-slate-900">
          Monthly Summary
        </h2>
        <div className="flex items-center gap-2">
          <label htmlFor="monthly-picker" className="text-xs font-medium text-slate-700">
            Select Month:
          </label>
          <input
            id="monthly-picker"
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-2.5 py-1 text-sm font-mono-num bg-white border border-slate-300 rounded-sm outline-none focus:border-emerald-600"
          />
        </div>
      </div>

      {loading ? (
        <div className="p-4 text-sm text-slate-600">Loading monthly records...</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-300 bg-slate-50">
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Total Tickets</div>
              <div className="text-base font-bold font-mono-num text-slate-900">{totalTickets}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Total Sales</div>
              <div className="text-base font-bold font-mono-num text-slate-900">৳{formatTaka(totalSales)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Cash Received</div>
              <div className="text-base font-bold font-mono-num text-slate-900">৳{formatTaka(totalCash)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Total Due</div>
              <div className={`text-base font-bold font-mono-num ${totalDue > 0 ? 'text-red-700' : 'text-slate-900'}`}>
                ৳{formatTaka(totalDue)}
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Total Expenses</div>
              <div className="text-base font-bold font-mono-num text-red-700">৳{formatTaka(totalExpenses)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-slate-600">Total Commission</div>
              <div className="text-base font-bold font-mono-num text-emerald-800">৳{formatTaka(totalCommission)}</div>
            </div>
          </div>

          <div className="overflow-x-auto excel-grid-scroll">
            <table className="w-full border-collapse text-left min-w-[600px]">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-slate-300 text-[13px] font-semibold text-slate-800">
                  <th className="px-3 py-2 border-r border-slate-300">Operator</th>
                  <th className="px-3 py-2 text-right border-r border-slate-300">Tickets</th>
                  <th className="px-3 py-2 text-right border-r border-slate-300">Sales (৳)</th>
                  <th className="px-3 py-2 text-right border-r border-slate-300">Cash (৳)</th>
                  <th className="px-3 py-2 text-right border-r border-slate-300">Due (৳)</th>
                  <th className="px-3 py-2 text-right">Commission (৳)</th>
                </tr>
              </thead>
              <tbody>
                {Array.from(opMap.values()).map((op) => (
                  <tr key={op.name} className="border-b border-slate-200 text-[14px]">
                    <td className="px-3 py-2 font-medium text-slate-900 border-r border-slate-200">
                      {op.name}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-slate-200">
                      {op.tickets}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-slate-200">
                      ৳{formatTaka(op.totalTaka)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-slate-200">
                      ৳{formatTaka(op.cashReceived)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-slate-200">
                      ৳{formatTaka(op.due)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-emerald-800">
                      ৳{formatTaka(op.commission)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
