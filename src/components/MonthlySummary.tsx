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
    <section className="bg-pink-100 border-2 border-pink-500 rounded-sm overflow-hidden">
      <div className="px-3 py-2.5 bg-pink-600 text-white border-b border-pink-500 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-white">
          Monthly Summary
        </h2>
        <div className="flex items-center gap-2">
          <label htmlFor="monthly-picker" className="text-xs font-medium text-pink-100">
            Select Month:
          </label>
          <input
            id="monthly-picker"
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-2.5 py-1 text-sm font-mono-num bg-white text-slate-900 border border-pink-300 rounded-sm outline-none focus:border-pink-800"
          />
        </div>
      </div>

      {loading ? (
        <div className="p-4 text-sm text-pink-950">Loading monthly records...</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-pink-300 border-b border-pink-300 bg-pink-100">
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Total Tickets</div>
              <div className="text-base font-bold font-mono-num text-slate-950">{totalTickets}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Total Sales</div>
              <div className="text-base font-bold font-mono-num text-slate-950">৳{formatTaka(totalSales)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Cash Received</div>
              <div className="text-base font-bold font-mono-num text-slate-950">৳{formatTaka(totalCash)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Total Due</div>
              <div className={`text-base font-bold font-mono-num ${totalDue > 0 ? 'text-red-700' : 'text-slate-950'}`}>
                ৳{formatTaka(totalDue)}
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Total Expenses</div>
              <div className="text-base font-bold font-mono-num text-red-700">৳{formatTaka(totalExpenses)}</div>
            </div>
            <div className="px-3 py-2.5">
              <div className="text-xs text-pink-950">Total Commission</div>
              <div className="text-base font-bold font-mono-num text-emerald-900">৳{formatTaka(totalCommission)}</div>
            </div>
          </div>

          <div className="overflow-x-auto excel-grid-scroll bg-pink-50">
            <table className="w-full border-collapse text-left min-w-[600px]">
              <thead>
                <tr className="bg-pink-200 border-b border-pink-400 text-[13px] font-semibold text-pink-950">
                  <th className="px-3 py-2 border-r border-pink-300">Operator</th>
                  <th className="px-3 py-2 text-right border-r border-pink-300">Tickets</th>
                  <th className="px-3 py-2 text-right border-r border-pink-300">Sales (৳)</th>
                  <th className="px-3 py-2 text-right border-r border-pink-300">Cash (৳)</th>
                  <th className="px-3 py-2 text-right border-r border-pink-300">Due (৳)</th>
                  <th className="px-3 py-2 text-right">Commission (৳)</th>
                </tr>
              </thead>
              <tbody>
                {Array.from(opMap.values()).map((op) => (
                  <tr key={op.name} className="bg-pink-50 border-b border-pink-200 text-[14px]">
                    <td className="px-3 py-2 font-medium text-slate-900 border-r border-pink-200">
                      {op.name}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-pink-200">
                      {op.tickets}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-pink-200">
                      ৳{formatTaka(op.totalTaka)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-pink-200">
                      ৳{formatTaka(op.cashReceived)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num border-r border-pink-200">
                      ৳{formatTaka(op.due)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-emerald-900 font-medium">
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
