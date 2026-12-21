import { useState } from "react";
import type { Expense, Schedule, User } from "@/lib/api/types";
import { money, parseCents } from "@/lib/ledger";
import {
  merchantKey,
  ruleFor,
  payment,
  suggestMatch,
  type Row,
  type Inbox,
  type Rule,
  type Decision,
} from "@/lib/imports";
import { Modal } from "./forms";
import type { Commit } from "./upload-csv";

export type Props = {
  box: Inbox;
  expenses: Expense[];
  schedules: Schedule[];
  member: User;
  categories: string[];
  mine: number;
  solo: boolean;
  commit: Commit;
  busy: boolean;
};
export function recommend(row: Row, p: Props, blocked: Set<string>) {
  const rule = ruleFor(row, p.box.rules);
  const { candidate, ambiguous, upcoming } = suggestMatch(
    row,
    p.expenses,
    p.schedules,
    blocked,
    p.member._id,
    rule,
  );
  const title = rule?.action === "share" ? rule.title : row.merchant;
  const percent = p.solo ? 100 : (rule?.percent ?? p.mine);
  const category = rule?.category || "Other";
  const action =
    rule?.action === "exclude" || (!rule && payment(row))
      ? "exclude"
      : candidate
        ? "link"
        : row.cents < 0
          ? "refund"
          : "share";
  const label =
    action === "exclude"
      ? "Exclude · " + (rule ? "Personal rule" : "Possible payment")
      : row.cents < 0
        ? "Credit · Check for refund"
        : ambiguous
          ? "Multiple possible matches"
          : candidate
            ? (candidate.scheduleId ? "Recurring match" : "Possible match") +
              " · " +
              candidate.description
            : upcoming
              ? "Scheduled soon · " + upcoming.template.description
              : rule?.action === "recurring"
                ? "Waiting for recurring expense"
                : rule?.action === "share"
                  ? category + " · " + percent + "% yours"
                  : "Needs review";
  const quick: Decision | undefined =
    action === "exclude"
      ? { id: row.id, action: "exclude" }
      : rule?.action === "share" && action === "share" && !upcoming
        ? { id: row.id, action: "share", title, percent, category }
        : undefined;
  return {
    rule,
    candidate,
    upcoming,
    title,
    percent,
    category,
    action,
    label,
    quick,
  };
}
type Recommendation = ReturnType<typeof recommend>;
export function Review({
  row,
  p,
  s,
  close,
  blocked,
}: {
  row: Row;
  p: Props;
  s: Recommendation;
  close: () => void;
  blocked: Set<string>;
}) {
  const [action, choose] = useState<string>(s.action);
  const [title, setTitle] = useState(s.title);
  const [category, setCategory] = useState(s.category);
  const [percent, setPercent] = useState(String(s.percent));
  const [shared, setShared] = useState((Math.abs(row.cents) / 100).toFixed(2));
  const [target, setTarget] = useState(s.candidate?._id || "");
  const [remember, setRemember] = useState(false);
  const [ruleAction, setRuleAction] = useState<Rule["action"]>(
    action === "link"
      ? s.candidate?.scheduleId
        ? "recurring"
        : "review"
      : action === "refund"
        ? "review"
        : (action as Rule["action"]),
  );
  const cents = parseCents(shared);
  const refund = action === "refund",
    link = action === "link",
    share = action === "share";
  const options = p.expenses.filter(
    (e) =>
      e.payments.length === 1 &&
      e.payments[0].userId === p.member._id &&
      (refund
        ? e.amountCents >= cents
        : !blocked.has(e._id) && e.amountCents === cents),
  );
  const expense = options.find((e) => e._id === target);
  const key = merchantKey(row.merchant);
  const valid =
    action === "exclude" ||
    (cents > 0 &&
      cents <= Math.abs(row.cents) &&
      (share
        ? !!title.trim() && percent !== "" && +percent >= 0 && +percent <= 100
        : !!expense));
  return (
    <Modal title="Review transaction" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          const d: Decision = {
            id: row.id,
            action: action as Decision["action"],
            title,
            category,
            percent: +percent,
            shared: cents,
            expense: expense?._id,
            version: expense?.version,
          };
          const rule = remember
            ? {
                match: key,
                action: ruleAction,
                category,
                percent: +percent,
                title: title.trim() || row.merchant,
              }
            : undefined;
          if (
            await p.commit({
              decisions:
                row.state === "excluded"
                  ? [{ id: row.id, action: "undo" }, d]
                  : [d],
              rule,
            })
          )
            close();
        }}
      >
        <div className="csvPreview">
          <b>{row.merchant}</b>
          <small>
            {row.date} ·{" "}
            {p.box.accounts.find((a) => a.id === row.account)?.name}
          </small>
          <b>
            {row.cents < 0 ? "Credit " : "Purchase "}
            {money(Math.abs(row.cents))}
          </b>
          <small>{s.label}</small>
        </div>
        <label>
          Action
          <select
            value={action}
            onChange={(e) => {
              choose(e.target.value);
              setRuleAction(
                e.target.value === "link"
                  ? "recurring"
                  : e.target.value === "refund"
                    ? "review"
                    : (e.target.value as Rule["action"]),
              );
            }}
          >
            {row.cents > 0 ? (
              <>
                <option value="share">Create household expense</option>
                <option value="link">Link existing expense</option>
              </>
            ) : (
              <option value="refund">Apply refund to purchase</option>
            )}
            <option value="exclude">Exclude from household</option>
          </select>
        </label>
        {action !== "exclude" && (
          <>
            {row.allocations && row.allocations.length > 1 && (
              <div className="chips">
                {row.allocations.map((a, i) => (
                  <button
                    type="button"
                    className="secondary"
                    key={i}
                    onClick={() => {
                      setShared((a.cents / 100).toFixed(2));
                      if (share && p.categories.includes(a.category))
                        setCategory(a.category);
                    }}
                  >
                    {a.category} · {money(a.cents)}
                  </button>
                ))}
              </div>
            )}
            <label>
              {refund ? "Shared refund" : "Shared amount"} (CAD)
              <input
                type="number"
                min=".01"
                step=".01"
                required
                max={Math.abs(row.cents) / 100}
                value={shared}
                onChange={(e) => setShared(e.target.value)}
              />
              <small>
                Personal portion ·{" "}
                {money(Math.max(0, Math.abs(row.cents) - cents))} outside the
                split
              </small>
            </label>
            {share ? (
              <>
                <label>
                  Expense name
                  <input
                    maxLength={200}
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Category
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    {[...new Set([...p.categories, category])].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Your share (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step=".01"
                    disabled={p.solo}
                    required
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                  />
                </label>
                <small>
                  Paid by {p.member.name} ·{" "}
                  {p.solo
                    ? "Only you have joined so far."
                    : (100 - Number(percent)).toFixed(2) +
                      "% for the other member"}
                </small>
                {(s.candidate || s.upcoming) && (
                  <label className="checkLine">
                    <input type="checkbox" required />
                    Create a separate expense despite the possible match.
                  </label>
                )}
              </>
            ) : (
              <>
                <label>
                  Purchase
                  <select
                    required
                    value={expense?._id || ""}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">Select an expense</option>
                    {options.map((e) => (
                      <option key={e._id} value={e._id}>
                        {e.expenseDate.slice(0, 10)} · {e.description} ·{" "}
                        {money(e.amountCents)}
                        {e.scheduleId ? " · Recurring" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {!options.length && (
                  <small>
                    No eligible purchases paid by you for this amount. You can
                    change the shared amount or leave this pending.
                  </small>
                )}
                {refund && expense && (
                  <p>
                    {expense.amountCents === cents
                      ? "This removes the fully refunded purchase from household totals."
                      : "The original purchase will be reduced to " +
                        money(expense.amountCents - cents) +
                        " using its existing split."}
                  </p>
                )}
                {link && (
                  <p>Reconcile this entry without adding a second expense.</p>
                )}
              </>
            )}
          </>
        )}
        {!!key && (
          <label className="checkLine">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Remember a rule for “{key}”
          </label>
        )}
        {remember && (
          <label>
            For future transactions
            <select
              value={ruleAction}
              onChange={(e) => setRuleAction(e.target.value as Rule["action"])}
            >
              {share && (
                <option value="share">
                  Suggest this name, category and split
                </option>
              )}
              <option value="review">Always review</option>
              <option value="exclude">Automatically exclude</option>
              <option value="recurring">Look for recurring payments</option>
            </select>
            <small>
              Applies to your accounts only. The rule suggests the whole amount
              on future purchases. Review mixed purchases individually.
            </small>
          </label>
        )}
        <button className="primary" disabled={p.busy || !valid}>
          {share
            ? "Add " + money(cents) + " expense"
            : refund
              ? "Apply refund"
              : link
                ? "Link expense"
                : "Exclude transaction"}
        </button>
      </form>
    </Modal>
  );
}
