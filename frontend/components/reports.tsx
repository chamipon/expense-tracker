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

const compact = new Intl.NumberFormat("en-CA", {
  notation: "compact",
  maximumSignificantDigits: 2,
});

export function SpendingTrend({
  expenses,
  month,
  browse,
  palette,
}: Report & {
  expenses: Expense[];
  palette: { name: string; color: string }[];
}) {
  const [category, setCategory] = useState("");
  const categories = new Set<string>();
  const totals = new Map<string, Map<string, number>>();
  for (const expense of expenses) {
    const name = expense.category || "Other";
    categories.add(name);
    if (category && name !== category) continue;
    const key = expense.expenseDate.slice(0, 7);
    const amounts = totals.get(key) ?? new Map<string, number>();
    amounts.set(name, (amounts.get(name) ?? 0) + expense.amountCents);
    totals.set(key, amounts);
  }
  const months = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(month + "-01T12:00");
    date.setMonth(date.getMonth() + i - 5);
    const key = today(date).slice(0, 7);
    const segments = palette
      .map(({ name, color }) => ({
        name,
        color,
        value: totals.get(key)?.get(name) ?? 0,
      }))
      .filter((s) => s.value > 0);
    return {
      key,
      segments,
      short: date.toLocaleDateString("en-CA", { month: "short" }),
      label: date.toLocaleDateString("en-CA", {
        month: "short",
        year: "numeric",
      }),
      amount: segments.reduce((sum, s) => sum + s.value, 0),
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
          <div className="monthChart">
            {months.map(({ key, label, short, amount, segments }) => {
              const details = [
                label + " " + money(amount),
                ...segments.map((s) => s.name + " " + money(s.value)),
              ].join(", ");
              return (
                <button
                  className="monthBar"
                  key={key}
                  disabled={!amount}
                  title={details}
                  aria-label={details}
                  data-current={key === month}
                  onClick={() => browse(category, key)}
                >
                  <span className="plot">
                    <b className="exactTotal">{money(amount)}</b>
                    <b className="shortTotal">
                      $
                      {amount > 0 && amount < 100
                        ? "<1"
                        : compact.format(amount / 100)}
                    </b>
                    <span
                      className="monthStack"
                      style={{ height: (100 * amount) / peak + "%" }}
                    >
                      {segments.map(({ name, color, value }) => (
                        <span
                          key={name}
                          style={{ flexGrow: value, backgroundColor: color }}
                        />
                      ))}
                    </span>
                  </span>
                  <span>
                    {short}
                    <small>{key.slice(0, 4)}</small>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="trendKey">
            {palette
              .filter(({ name }) =>
                months.some((m) => m.segments.some((s) => s.name === name)),
              )
              .map(({ name, color }) => (
                <span key={name}>
                  <i style={{ backgroundColor: color }} />
                  {name}
                </span>
              ))}
          </div>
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
