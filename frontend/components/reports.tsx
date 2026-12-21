import { useState } from "react";
import type { Expense, User } from "@/lib/api";
import { money, today } from "@/lib/ledger";

type Report = {
  month: string;
  browse: (category: string, date: string, payer?: string) => void;
};

function Bar({ fraction }: { fraction: number }) {
  return (
    <span className="reportTrack" aria-hidden="true">
      <span style={{ width: fraction * 100 + "%" }} />
    </span>
  );
}

export function SpendingTrend({
  expenses,
  month,
  browse,
}: Report & { expenses: Expense[] }) {
  const [category, setCategory] = useState("");
  const categories = new Set<string>();
  const totals = new Map<string, number>();
  for (const expense of expenses) {
    const name = expense.category || "Other";
    categories.add(name);
    if (category && name !== category) continue;
    const key = expense.expenseDate.slice(0, 7);
    totals.set(key, (totals.get(key) ?? 0) + expense.amountCents);
  }
  const months = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(month + "-01T12:00");
    date.setMonth(date.getMonth() + i - 5);
    const key = today(date).slice(0, 7);
    return {
      key,
      label: date.toLocaleDateString("en-CA", {
        month: "short",
        year: "numeric",
      }),
      amount: totals.get(key) ?? 0,
    };
  });
  const peak = Math.max(...months.map((m) => m.amount));
  const change = months[5].amount - months[4].amount;
  return (
    <section className="trend">
      <header>
        <h2>Monthly spending</h2>
        <select
          aria-label="Spending category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">All categories</option>
          {[...categories].sort().map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </header>
      {peak ? (
        <>
          <p>
            <b>{money(months[5].amount)}</b> in {months[5].label}
            {month === today().slice(0, 7) && " so far"}
            {" · "}
            {change
              ? money(Math.abs(change)) +
                (change > 0 ? " more" : " less") +
                " than"
              : "Same as"}{" "}
            {months[4].label}
          </p>
          {months.map(({ key, label, amount }) => (
            <button
              className="monthBar"
              key={key}
              disabled={!amount}
              data-current={key === month}
              onClick={() => browse(category, key)}
            >
              {label}
              <Bar fraction={amount / peak} />
              <b>{money(amount)}</b>
            </button>
          ))}
          <small>Select a month to see its expenses.</small>
        </>
      ) : (
        <p>No spending recorded for these six months.</p>
      )}
    </section>
  );
}

export function PaymentsReport({
  monthly,
  month,
  people,
  total,
  browse,
}: Report & { monthly: Expense[]; people: User[]; total: number }) {
  const paid = new Map<string, number>();
  for (const expense of monthly) {
    for (const payment of expense.payments) {
      paid.set(
        payment.userId,
        (paid.get(payment.userId) ?? 0) + payment.amountCents,
      );
    }
  }
  return (
    <section>
      <header>
        <h2>Who paid</h2>
        <small>{money(total)} total</small>
      </header>
      {!total && <p>No expenses this month.</p>}
      {total > 0 &&
        people.map(({ _id, name }) => {
          const amount = paid.get(_id) ?? 0;
          return (
            <button
              className="payerBar"
              key={_id}
              disabled={!amount}
              onClick={() => browse("", month, _id)}
            >
              <span>
                {name} <small>{((100 * amount) / total).toFixed(1)}%</small>
              </span>
              <b>{money(amount)}</b>
              <Bar fraction={amount / total} />
            </button>
          );
        })}
    </section>
  );
}
