"use client";
import { useState } from "react";
import {
  FileUp,
  Inbox as Tray,
  ShieldCheck,
  ChevronRight,
  Pencil,
  Trash2,
} from "lucide-react";
import { apiRequest } from "@/lib/api";
import { money } from "@/lib/ledger";
import type { Inbox, Decision } from "@/lib/imports";
import { Modal } from "./forms";
import { MonthPager } from "./month-pager";
import { Review, recommend, type Props } from "./transaction-review";
import { Upload, type Commit } from "./upload-csv";
type Inputs = Omit<Props, "busy" | "commit"> & {
  month: string;
  setMonth: (value: string) => void;
  refresh: () => Promise<void>;
  setBox: (b: Inbox) => void;
};

export function Statements(props: Inputs) {
  const { box, expenses, setBox, refresh, month, setMonth } = props;
  const [account, filter] = useState("");
  const [newName, setNewName] = useState("");
  const [view, setView] = useState("Pending");
  const [query, search] = useState("");
  const [modal, open] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState("");
  const [selected, select] = useState<string[]>([]);
  const [limit, show] = useState(50);
  function changeMonth(value: string) {
    setMonth(value);
    select([]);
    show(50);
    notify("");
  }
  const close = () => {
    if (!busy) open("");
  };
  const commit: Commit = async (change) => {
    if (busy) return false;
    setBusy(true);
    notify("");
    try {
      const saved = await apiRequest<Inbox>("/statements", {
        method: "POST",
        json: { ...change, revision: box.revision },
      });
      setBox(saved);
      select([]);
      if ("account" in change) {
        if (!change.lines.length) {
          notify("Account renamed.");
          return true;
        }
        filter(saved.accounts[0].id);
        const added = saved.rows.slice(box.rows.length);
        const pending = added.filter((r) => r.state === "pending");
        const latest = (pending.length ? pending : added)
          .map((r) => r.date.slice(0, 7))
          .sort()
          .at(-1);
        if (latest) changeMonth(latest);
        show(50);
        setView("Pending");
        search("");
        notify(
          saved.rows.length - box.rows.length + " new transactions imported.",
        );
      } else if ("removeAccount" in change) {
        filter("");
        setView("Pending");
      } else if ("decisions" in change) {
        notify(
          change.decisions.length === 1
            ? "Transaction updated."
            : change.decisions.length + " transactions reviewed.",
        );
        await refresh().catch(() =>
          notify("Saved. Reload to refresh the ledger."),
        );
      }
      return true;
    } catch (e) {
      window.alert(
        e instanceof Error ? e.message : "Could not save. Please retry.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  const p = { ...props, busy, commit };
  const blocked = new Set(
    box.rows.flatMap((r) =>
      r.expense && r.state !== "refund" ? [r.expense] : [],
    ),
  );
  const history = box.rows.filter((r) => !account || r.account === account);
  const counts = new Map<string, number>();
  for (const row of history) {
    if (row.state !== "pending") continue;
    const key = row.date.slice(0, 7);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const otherMonth = [...counts.keys()]
    .sort()
    .reverse()
    .find((key) => key !== month);
  const all = history.filter((r) => r.date.startsWith(month));
  const pending = all.filter((r) => r.state === "pending");
  const rows = (
    view === "Pending"
      ? pending
      : all.filter((r) =>
          view === "Excluded" ? r.state === "excluded" : r.expense,
        )
  )
    .filter((r) =>
      r.merchant.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const visible = rows
    .slice(0, limit)
    .map((r) => ({ r, s: recommend(r, p, blocked) }));
  const current = box.rows.find((r) => r.id === modal);
  const quick = visible.flatMap(({ s }) => (s.quick ? [s.quick] : []));
  const decisions: Decision[] = visible
    .filter(({ r }) => selected.includes(r.id))
    .map(({ r, s }) =>
      modal === "exclude" ? { id: r.id, action: "exclude" as const } : s.quick!,
    )
    .filter(Boolean);
  const changeView = (name: string) => {
    setView(name);
    select([]);
    show(50);
    notify("");
    search("");
  };
  const active = box.accounts.find((a) => a.id === account);
  return (
    <section className="statements">
      <header>
        <div>
          <h2>Transaction inbox</h2>
          <small>
            <ShieldCheck /> {p.member.name}’s review queue · Manage sharing in
            Finances
          </small>
        </div>
        <button className="primary" onClick={() => open("upload")}>
          <FileUp /> Import CSV
        </button>
      </header>
      {message && <p role="status">{message}</p>}
      {!box.accounts.length ? (
        <div className="empty">
          <Tray />
          <b>Bring in your first statement</b>
          <p>
            Map the columns once per account. Review purchases and match bills
            before sharing anything.
          </p>
        </div>
      ) : (
        <>
          {view !== "Rules" && (
            <MonthPager
              value={month}
              dates={history.map((r) => r.date)}
              pending={counts}
              onChange={changeMonth}
            />
          )}
          <div className="inboxTools">
            <select
              aria-label="Filter account"
              value={account}
              onChange={(e) => {
                filter(e.target.value);
                changeView("Pending");
              }}
            >
              <option value="">All accounts</option>
              {box.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            {active && (
              <button
                title="Rename account"
                aria-label="Rename account"
                onClick={() => {
                  setNewName(active.name);
                  open("rename");
                }}
              >
                <Pencil />
              </button>
            )}
            {active && (
              <button
                title="Delete account and private history"
                aria-label="Delete account and private history"
                onClick={() => open("delete")}
              >
                <Trash2 />
              </button>
            )}
            <input
              type="search"
              placeholder="Search transactions"
              aria-label="Search transactions"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                select([]);
                show(50);
              }}
            />
          </div>
        </>
      )}
      {(box.accounts.length > 0 || box.rules.length > 0) && (
        <div className="inboxTabs">
          {["Pending", "Reconciled", "Excluded", "Rules"].map((t) => (
            <button
              key={t}
              aria-pressed={view === t}
              onClick={() => changeView(t)}
            >
              {t}
              {t === "Pending" ? " " + pending.length : ""}
            </button>
          ))}
        </div>
      )}
      {view === "Rules" ? (
        <>
          <p>
            Rules apply across your own accounts. Save one while reviewing a
            transaction.
          </p>
          {box.rules.map((rule) => (
            <div className="transaction" key={rule.match}>
              <span>
                <b>{rule.match}</b>
                <small>
                  {rule.action === "share"
                    ? rule.title +
                      " · " +
                      rule.category +
                      " · " +
                      rule.percent +
                      "% yours"
                    : rule.action === "exclude"
                      ? "Automatically exclude"
                      : rule.action === "recurring"
                        ? "Check recurring"
                        : "Always review"}
                </small>
              </span>
              <button
                className="link"
                disabled={busy}
                onClick={() => commit({ removeRule: rule.match })}
              >
                Remove
              </button>
            </div>
          ))}
        </>
      ) : (
        !!box.accounts.length && (
          <>
            {view === "Pending" && !!visible.length && (
              <div className="bulk">
                {quick.length > 0 && (
                  <button
                    className="link"
                    onClick={() => select(quick.slice(0, 30).map((d) => d.id))}
                  >
                    Select suggestions ({Math.min(quick.length, 30)})
                  </button>
                )}
                {!!selected.length && (
                  <>
                    <button className="link" onClick={() => select([])}>
                      Clear
                    </button>
                    <button
                      className="secondary"
                      onClick={() => open("exclude")}
                    >
                      Exclude {selected.length}
                    </button>
                    {selected.every((id) => quick.some((q) => q.id === id)) && (
                      <button
                        className="primary"
                        onClick={() => open("approve")}
                      >
                        Review {selected.length}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {!rows.length && (
              <div className="empty">
                <Tray />
                <b>
                  {view === "Pending" && !query
                    ? "No pending transactions this month"
                    : "No matching transactions"}
                </b>
                {view === "Pending" && !query && otherMonth && (
                  <button
                    className="link"
                    onClick={() => changeMonth(otherMonth)}
                  >
                    Review pending transactions in{" "}
                    {new Date(otherMonth + "-01T12:00").toLocaleDateString(
                      "en-CA",
                      { month: "long", year: "numeric" },
                    )}
                  </button>
                )}
              </div>
            )}
            {visible.map(({ r, s }) => {
              const e = expenses.find((x) => x._id === r.expense);
              const status =
                r.state === "pending"
                  ? s.label
                  : r.state === "excluded"
                    ? "Excluded from splits"
                    : r.state === "refund"
                      ? "Refund applied · " + money(r.shared!)
                      : !e
                        ? "Purchase removed or refunded"
                        : e.amountCents !== r.shared
                          ? "Amount changed · " + e.description
                          : "Reconciled · " + e.description;
              return (
                <div key={r.id} className="transaction">
                  {view === "Pending" && (
                    <input
                      type="checkbox"
                      aria-label={"Select " + r.merchant}
                      checked={selected.includes(r.id)}
                      disabled={
                        !selected.includes(r.id) && selected.length >= 30
                      }
                      onChange={(evt) =>
                        select(
                          evt.target.checked
                            ? [...selected, r.id]
                            : selected.filter((id) => id !== r.id),
                        )
                      }
                    />
                  )}
                  <button className="inspectRow" onClick={() => open(r.id)}>
                    <span>
                      <b>{r.merchant}</b>
                      <small>
                        {r.date} ·{" "}
                        {box.accounts.find((a) => a.id === r.account)?.name}
                      </small>
                      <small className="recommendation">{status}</small>
                    </span>
                    <b>
                      {r.cents < 0 ? "+" : ""}
                      {money(Math.abs(r.cents))}
                    </b>
                    <ChevronRight />
                  </button>
                </div>
              );
            })}
            {rows.length > limit && (
              <button className="link" onClick={() => show(limit + 50)}>
                Show more
              </button>
            )}
          </>
        )
      )}
      {modal === "upload" && (
        <Upload
          {...{ box, commit, busy, close }}
          initial={
            account || (box.accounts.length === 1 ? box.accounts[0].id : "")
          }
        />
      )}
      {current?.state === "pending" && (
        <Review
          row={current}
          s={recommend(current, p, blocked)}
          {...{ blocked, p, close }}
        />
      )}
      {current && current.state !== "pending" && (
        <Modal title="Transaction details" close={close}>
          <div className="stack">
            <b>
              {current.merchant} · {money(Math.abs(current.cents))}
            </b>
            <p>{current.date}</p>
            {current.expense && (
              <p>
                {expenses.find((e) => e._id === current.expense)?.description ||
                  "Removed purchase"}{" "}
                · Shared {money(current.shared!)}
              </p>
            )}
            <>
              {current.state === "refund" ? (
                <small>
                  Undoing this refund restores the previous purchase amount.
                </small>
              ) : (
                current.expense && (
                  <small>
                    Unlinking keeps the expense in the household ledger.
                  </small>
                )
              )}
              {current.kind !== "Income" && current.kind !== "Transfer" ? (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await commit({
                        decisions: [{ action: "undo", id: current.id }],
                      })
                    )
                      open("");
                  }}
                >
                  {current.state === "refund"
                    ? "Undo refund"
                    : current.expense
                      ? "Unlink expense"
                      : "Return to inbox"}
                </button>
              ) : (
                <small>
                  Change the transaction type in Finances before sharing.
                </small>
              )}
            </>
          </div>
        </Modal>
      )}
      {(modal === "approve" || modal === "exclude") && (
        <Modal title="Confirm selected transactions" close={close}>
          <div className="stack">
            {decisions.map((d) => {
              const r = box.rows.find((x) => x.id === d.id)!;
              return (
                <div className="csvPreview" key={d.id}>
                  <b>
                    {r.merchant} · {money(Math.abs(r.cents))}
                  </b>
                  <small>
                    {d.action === "share"
                      ? d.title +
                        " · " +
                        d.category +
                        " · " +
                        d.percent +
                        "% yours"
                      : "Exclude from splits"}
                  </small>
                </div>
              );
            })}
            <button
              className="primary"
              disabled={busy}
              onClick={async () => {
                if (await commit({ decisions })) open("");
              }}
            >
              Confirm {decisions.length} decisions
            </button>
          </div>
        </Modal>
      )}
      {modal === "rename" && active && (
        <Modal title="Rename account" close={close}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await commit({
                  account: { ...active, name: newName.trim() },
                  lines: [],
                })
              )
                open("");
            }}
          >
            <label>
              Account name
              <input
                data-focus
                required
                maxLength={60}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={
                busy || !newName.trim() || newName.trim() === active.name
              }
            >
              Save name
            </button>
          </form>
        </Modal>
      )}
      {modal === "delete" && active && (
        <Modal title={"Remove " + active.name + "?"} close={close}>
          <div className="stack">
            <p>
              This permanently removes the account, its mapping and all imported
              and manual transactions from Finances. Shared expenses and
              merchant rules remain. Future imports will lose this account’s
              duplicate history.
            </p>
            <button
              disabled={busy}
              className="secondary error"
              onClick={async () => {
                if (await commit({ removeAccount: account })) open("");
              }}
            >
              Delete account and transactions
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
