import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import {
  accountTypes,
  visibility,
  merchantKey,
  type Account,
  type Row,
  type Kind,
  type Inbox,
  type FinanceChange,
} from "@/lib/imports";
import { kindOf, matches } from "@/lib/finance";
import { money, parseCents, today } from "@/lib/ledger";
import { Modal } from "./forms";

type DialogProps = {
  close: () => void;
  busy: boolean;
  save: (cmd: FinanceChange) => Promise<boolean>;
};
export function AccountEditor({
  account,
  close,
  busy,
  save,
}: DialogProps & { account?: Account }) {
  const [name, rename] = useState(account?.name ?? "");
  const [type, setType] = useState(account?.type ?? "Chequing");
  const [scope, setScope] = useState(account?.visibility ?? "Private");
  return (
    <Modal title={account ? "Account settings" : "Add account"} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save({
            settings: { id: account?.id ?? "", name, type, visibility: scope },
          });
        }}
      >
        <label>
          Account name
          <input
            required
            maxLength={60}
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder="Everyday chequing"
          />
        </label>
        <label>
          Account type
          <select
            value={type}
            onChange={(e) => setType(e.target.value as typeof type)}
          >
            {accountTypes.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          Household visibility
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
          >
            {visibility.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <p>
          {scope === "Private"
            ? "Only you can see this account. Household expenses you choose to split remain shared."
            : scope === "Shared totals"
              ? "Your household can see the account name, type and monthly totals, including past months. Merchants and categories stay private."
              : "Your household can read all past and future transactions, including merchants, dates, amounts and categories. Only you can edit them."}
        </p>
        <button className="primary" disabled={busy || !name.trim()}>
          Save account
        </button>
      </form>
    </Modal>
  );
}

const dollars = (n: number) => (Math.abs(n) / 100).toFixed(2);
export function TransactionEditor({
  box,
  row,
  initial,
  categories,
  save,
  close,
  busy,
  review,
  linked,
  viewExpense,
}: DialogProps & {
  box: Inbox;
  row?: Row;
  initial: string;
  categories: string[];
  review: () => void;
  linked?: string;
  viewExpense: (id: string) => void;
}) {
  const [account, setAccount] = useState(row?.account || initial);
  const [merchant, setMerchant] = useState(row?.merchant || "");
  const [date, setDate] = useState(row?.date || today());
  const [amount, setAmount] = useState(row ? dollars(row.cents) : "");
  const [kind, setKind] = useState<Kind>(row ? kindOf(row) : "Expense");
  const [incoming, setIncoming] = useState(!!row && row.cents < 0);
  const [remember, setRemember] = useState(false);
  const [personal, setPersonal] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [parts, setParts] = useState(
    row?.allocations?.length
      ? row.allocations.map((a) => ({
          category: a.category,
          amount: dollars(a.cents),
        }))
      : [{ category: "", amount: "" }],
  );
  const locked = !!row && (!row.manual || !!row.expense || !!row.counterpart);
  const cents = parseCents(amount);
  const allocation = kind !== "Transfer" && kind !== "Credit";
  const allocations = allocation
    ? parts.map((a) => ({
        category: a.category.trim(),
        cents: parts.length === 1 ? cents : parseCents(a.amount),
      }))
    : [];
  const remaining = cents - allocations.reduce((s, a) => s + a.cents, 0);
  const valid =
    cents &&
    merchant.trim() &&
    date &&
    account &&
    (!allocation ||
      (!remaining && allocations.every((a) => a.category && a.cents)));
  const [nearby, setNearby] = useState<Row[]>([]);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!row || row.expense) return;
    let active = true;
    apiRequest<Row[]>("/statements?related=" + encodeURIComponent(row.id))
      .then((rows) => {
        if (active) setNearby(rows);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [row]);
  const candidates = row ? nearby.filter((r) => matches(row, r)) : [];
  const pair = nearby.find((r) => r.id === row?.counterpart);
  const name = (id: string) => box.accounts.find((a) => a.id === id)?.name;
  const types: Kind[] = locked
    ? incoming
      ? ["Income", "Refund", "Transfer", "Credit"]
      : ["Expense", "Transfer"]
    : ["Expense", "Income", "Refund", "Transfer"];
  const rule = merchantKey(merchant);
  return (
    <Modal
      title={row ? "Transaction details" : "Add transaction"}
      close={close}
    >
      <form
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || pair) return;
          void save({
            transaction: {
              account,
              merchant,
              date,
              id: row?.id,
              kind,
              cents:
                (kind === "Expense" || (kind === "Transfer" && !incoming)
                  ? 1
                  : -1) * cents,
              allocations,
            },
            remember: !!rule && remember && allocations.length === 1,
            personal,
          });
        }}
      >
        {locked && row ? (
          <div className="csvPreview">
            <b>
              {merchant} · {money(cents)}
            </b>
            <small>
              {date} · {name(account)} · {incoming ? "Money in" : "Money out"}
            </small>
          </div>
        ) : (
          <>
            <label>
              Account
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                {box.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Description
              <input
                required
                value={merchant}
                maxLength={200}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="Merchant or employer"
              />
            </label>
            <div className="pair">
              <label>
                Amount (CAD)
                <input
                  required
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label>
                Date
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            </div>
          </>
        )}
        {failed && (
          <small className="error">
            Couldn’t check transfer matches. Reopen to retry.
          </small>
        )}
        {row?.counterpart && !pair ? (
          <p>Checking transfer…</p>
        ) : pair ? (
          <>
            <p>
              Matched transfer · {name(pair.account)} · {pair.date} ·{" "}
              {pair.merchant}
            </p>
            <small>
              Unpairing keeps both entries classified as transfers until edited.
            </small>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => save({ unpair: row!.id })}
            >
              Unpair transfer
            </button>
          </>
        ) : (
          <>
            <label>
              Transaction type
              <select
                disabled={!!row?.expense}
                value={kind}
                onChange={(e) => setKind(e.target.value as Kind)}
              >
                {types.map((t) => (
                  <option key={t} value={t}>
                    {t === "Credit" ? "Credit · needs review" : t}
                  </option>
                ))}
              </select>
            </label>
            {kind === "Transfer" && !locked && (
              <label>
                Direction
                <select
                  value={incoming ? "in" : "out"}
                  onChange={(e) => setIncoming(e.target.value === "in")}
                >
                  <option value="out">Money out</option>
                  <option value="in">Money in</option>
                </select>
              </label>
            )}
            {kind === "Credit" && (
              <p>
                Choose income, refund or transfer to include this credit in the
                right totals.
              </p>
            )}
            {allocation && (
              <>
                <datalist id="finance-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
                {parts.map((a, i) => (
                  <div className="financePart" key={i}>
                    <label>
                      Category
                      <input
                        list="finance-categories"
                        required
                        maxLength={100}
                        value={a.category}
                        placeholder="Choose or enter"
                        onChange={(e) =>
                          setParts(
                            parts.map((p, j) =>
                              j === i ? { ...p, category: e.target.value } : p,
                            ),
                          )
                        }
                      />
                    </label>
                    {parts.length > 1 && (
                      <>
                        <label>
                          CAD
                          <input
                            inputMode="decimal"
                            required
                            value={a.amount}
                            onChange={(e) =>
                              setParts(
                                parts.map((p, j) =>
                                  j === i
                                    ? { ...p, amount: e.target.value }
                                    : p,
                                ),
                              )
                            }
                          />
                        </label>
                        <button
                          type="button"
                          aria-label="Remove category"
                          onClick={() =>
                            setParts(parts.filter((_, j) => j !== i))
                          }
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>
                ))}
                {parts.length > 1 && (
                  <small className={remaining ? "error" : ""}>
                    {remaining < 0 ? "Over by " : "Remaining "}
                    {money(Math.abs(remaining))}
                  </small>
                )}
                {parts.length < 30 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      setParts([
                        ...parts,
                        {
                          category: "",
                          amount:
                            parts.length > 1 && remaining > 0
                              ? dollars(remaining)
                              : "",
                        },
                      ])
                    }
                  >
                    + Split across categories
                  </button>
                )}
                {parts.length === 1 && rule && (
                  <label className="checkLine">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                    />
                    Use this type and category for future{" "}
                    {kind === "Expense" ? "purchases" : "credits"} from “{rule}”
                  </label>
                )}
              </>
            )}
            {row?.state === "pending" &&
              (kind === "Expense" || kind === "Refund") && (
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={personal}
                    onChange={(e) => setPersonal(e.target.checked)}
                  />
                  Personal purchase · remove from the split inbox
                </label>
              )}
            <button className="primary" disabled={busy || !valid}>
              Save transaction
            </button>
            {row && dirty && (
              <small>
                Save your changes before managing transaction links.
              </small>
            )}
            {row && !dirty && (
              <div className="stack financeLinks">
                {row.expense ? (
                  <>
                    <b>
                      {linked || "Removed or refunded expense"} ·{" "}
                      {money(row.shared!)}
                    </b>
                    {linked && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => viewExpense(row.expense!)}
                      >
                        View shared expense
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        if (
                          row.state !== "refund" ||
                          window.confirm(
                            "Restore the original shared expense and undo this refund?",
                          )
                        )
                          review();
                      }}
                    >
                      {row.state === "refund"
                        ? "Undo shared refund"
                        : "Unlink and keep household expense"}
                    </button>
                  </>
                ) : (
                  <>
                    {kind === kindOf(row) &&
                      kind !== "Income" &&
                      kind !== "Transfer" && (
                        <button
                          type="button"
                          className="secondary"
                          onClick={review}
                        >
                          {incoming
                            ? "Review shared refund"
                            : "Create or link household expense"}
                        </button>
                      )}
                    {candidates.length > 0 && (
                      <details open={kind === "Transfer"}>
                        <summary>
                          Possible transfers ({candidates.length})
                        </summary>
                        <p>
                          Matching marks both entries as transfers and removes
                          their category allocations.
                        </p>
                        {candidates.map((r) => (
                          <button
                            type="button"
                            disabled={busy}
                            key={r.id}
                            className="link"
                            onClick={() => {
                              if (
                                window.confirm(
                                  "Match these two transactions as a transfer?",
                                )
                              )
                                void save({ pair: row.id, other: r.id });
                            }}
                          >
                            Match {name(r.account)} · {r.date} · {r.merchant} ·{" "}
                            {money(Math.abs(r.cents))}
                          </button>
                        ))}
                      </details>
                    )}
                    {row.manual && (
                      <button
                        type="button"
                        className="error"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("Delete this manual transaction?"))
                            void save({ deleteManual: row.id });
                        }}
                      >
                        Delete transaction
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
