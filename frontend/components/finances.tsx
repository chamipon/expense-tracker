import { useEffect, useState } from "react";
import {
  ArrowRightLeft,
  ChartColumn,
  LayoutDashboard,
  Landmark,
  ListFilter,
  Plus,
  UploadCloud,
  Wallet,
} from "lucide-react";
import { apiRequest, type User } from "@/lib/api";
import { money } from "@/lib/ledger";
import { kindOf, total, type SharedAccount } from "@/lib/finance";
import {
  payment,
  type Inbox,
  type Row,
  type FinanceChange,
  type FinanceRule,
  type RulePreview,
  type Line,
  type Allocation,
  type Kind,
} from "@/lib/imports";
import { MonthPager } from "./month-pager";
import { Review, recommend, type Props } from "./transaction-review";
import { Upload, type Commit } from "./upload-csv";
import { AccountEditor, TransactionEditor } from "./finance-editor";
import { Modal } from "./forms";
import { FinancialReports } from "./financial-reports";
import { contribution, type Drill } from "@/lib/financial-report";

type Input = Omit<Props, "busy" | "commit"> & {
  setBox: (b: Inbox) => void;
  people: User[];
  refresh: () => Promise<void>;
  focusRow: string;
  month: string;
  setMonth: (month: string) => void;
  viewExpense: (id: string) => void;
  colors: string[];
};
type Item = Line & {
  sharedId?: string;
  kind: Kind;
  allocations?: Allocation[];
  source: string;
  own?: Row;
};
const tabs = ["Transactions", "Accounts", "Rules", "Dashboard", "Reports"];
const icons = [Wallet, Landmark, ListFilter, LayoutDashboard, ChartColumn];
export function Finances(props: Input) {
  const { box, setBox, people, focusRow } = props;
  const [page, tab] = useState(focusRow ? 0 : 3);
  const [drill, setDrill] = useState<Drill>();
  const { month, setMonth } = props;
  const [modal, open] = useState(focusRow ? "edit" : "");
  const [id, pick] = useState(focusRow);
  const [busy, setBusy] = useState(false);
  const [account, filter] = useState("");
  const [query, search] = useState("");
  const [kind, setKind] = useState("");
  const [notice, tell] = useState("");
  const [shared, setShared] = useState<SharedAccount[]>([]);
  const [failed, fail] = useState(false);
  const [limit, show] = useState(50);
  const [preview, setPreview] = useState<
    Pick<RulePreview, "matches"> & {
      rule: FinanceRule | null;
      revision: number;
    }
  >();
  const [selected, setSelected] = useState<string[]>([]);
  const chosen = new Set(selected);
  const [visibleMatches, showMatches] = useState(50);
  async function reviewPast(
    rule: FinanceRule | null,
    revision: number,
    justSaved = false,
  ) {
    setBusy(true);
    tell(
      justSaved
        ? "Rule saved. Checking past imports…"
        : "Checking past imports…",
    );
    try {
      const matches: RulePreview["matches"] = [];
      let before: number | undefined;
      do {
        const result: RulePreview = await apiRequest<RulePreview>(
          "/statements?month=" + month,
          {
            method: "POST",
            json: {
              revision,
              finance: {
                applyRule: rule?.match ?? null,
                incoming: rule?.incoming,
                before,
              },
            },
          },
        );
        matches.push(...result.matches);
        before = result.before;
      } while (before !== undefined);
      if (!matches.length) {
        tell(
          (justSaved ? "Rule saved. " : "") +
            (rule
              ? "No uncategorized imports match this rule."
              : "No uncategorized imports match your saved rules."),
        );
        return;
      }
      tell(justSaved ? "Rule saved for future imports." : "");
      matches.sort((a, b) => b.date.localeCompare(a.date));
      setPreview({ matches, rule, revision });
      showMatches(50);
      setSelected(matches.map((r) => r.id));
      open("past");
    } catch (e) {
      tell(
        (justSaved ? "Rule saved. " : "") +
          (e instanceof Error
            ? e.message
            : "Couldn’t check past imports. Try again from Rules."),
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let sequence = 0;
    const sync = async () => {
      if (document.hidden) return;
      const n = ++sequence;
      try {
        const result = await apiRequest<SharedAccount[]>(
          "/statements?shared=1&month=" + month,
          { cache: "no-store" },
        );
        if (n === sequence) {
          setShared(result);
          fail(false);
        }
      } catch {
        if (n === sequence) {
          setShared([]);
          fail(true);
        }
      }
    };
    void sync();
    const timer = setInterval(sync, 30000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    return () => {
      sequence++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
    };
  }, [month]);
  const owned = box.accounts.find((a) => a.id === account);
  const row = box.rows.find((r) => r.id === id);
  const close = () => {
    if (!busy) open("");
  };
  function reset() {
    setDrill(undefined);
    search("");
    setKind("");
    show(50);
  }
  const commit: Commit = async (change) => {
    if (busy) return false;
    setBusy(true);
    tell("");
    try {
      const next = await apiRequest<Inbox>("/statements?month=" + month, {
        method: "POST",
        json: { revision: box.revision, ...change },
      });
      setBox(next);
      if ("account" in change) {
        if (next.month) setMonth(next.month);
        filter(next.accounts[0].id);
        reset();
        tab(0);
        tell((next.imported ?? 0) + " new transactions imported.");
      } else if ("finance" in change) {
        const f = change.finance;
        if ("transaction" in f) {
          setMonth(f.transaction.date.slice(0, 7));
          if (
            !f.transaction.id ||
            (account && account !== "mine" && account !== f.transaction.account)
          )
            filter(f.transaction.account);
          if (!f.transaction.id) reset();
          tab(0);
        }
        if ("settings" in f && !f.settings.id) {
          filter(next.accounts[0].id);
          tab(0);
          reset();
        }
        if ("applyRule" in f && f.ids) {
          tell(
            "Updated " +
              f.ids.length +
              (f.ids.length === 1 ? " transaction." : " transactions."),
          );
          setPreview(undefined);
          setSelected([]);
        } else if ("transaction" in f && f.remember && next.financeRules?.[0]) {
          open("");
          await reviewPast(next.financeRules[0], next.revision, true);
          return true;
        } else tell("Saved.");
      } else if ("decisions" in change) {
        tell("Household link updated.");
        await props
          .refresh()
          .catch(() => tell("Saved. Reload to refresh shared expenses."));
      }
      open("");
      return true;
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Reload and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = (finance: FinanceChange) => commit({ finance });
  const p = { ...props, commit, busy };
  const blocked = new Set(
    box.blocked ??
      box.rows.flatMap((r) =>
        r.expense && r.state !== "refund" ? [r.expense] : [],
      ),
  );
  const owner = (a: SharedAccount) =>
    people.find((u) => u._id === a.owner)?.name || "Household";
  const own = box.rows.filter(
    (r) => !account || account === "mine" || r.account === account,
  );
  const others = shared.filter(
    (a) => !account || account === "others" || a.id === account,
  );
  const items: Item[] = own
    .filter((r) => r.date.startsWith(month))
    .map((r) => ({
      ...r,
      kind: kindOf(r),
      source: box.accounts.find((a) => a.id === r.account)?.name || "",
      own: r,
    }));
  const sums = total(own.filter((r) => r.date.startsWith(month)));
  for (const a of others) {
    const t = a.months[month];
    if (t) {
      sums.income += t.income;
      sums.spending += t.spending;
      sums.credits += t.credits;
    }
    for (const r of a.rows ?? [])
      if (r.date.startsWith(month))
        items.push({ ...r, sharedId: a.id, source: a.name + " · " + owner(a) });
  }
  const visible = items
    .filter(
      (r) =>
        (!drill || contribution(r, drill) !== null) &&
        (!kind || kind === r.kind) &&
        [r.merchant, r.source, ...(r.allocations ?? []).map((a) => a.category)]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const dates = [
    ...(box.months ?? [])
      .filter((m) => !account || account === "mine" || m.account === account)
      .map((m) => m.month),
    ...others.flatMap((a) => Object.keys(a.months)),
  ];
  const options = [
    ...new Set([
      ...props.categories,
      "Employment",
      "Interest",
      "Insurance",
      "Mortgage",
      "Loan payment",
      ...(box.categories ?? []),
    ]),
  ];
  const dialogs = { save, busy, close };
  const [detail, inspect] = useState<Item>();
  return (
    <div className="finances">
      <div className="heading">
        <h1>Finances</h1>
        <div className="financeActions">
          <button className="secondary" onClick={() => open("upload")}>
            <UploadCloud />
            Import CSV
          </button>
          <button
            className="primary"
            onClick={() => {
              pick("");
              open(page === 1 || !box.accounts.length ? "account" : "edit");
            }}
          >
            <Plus />
            {page === 1 || !box.accounts.length
              ? "Add account"
              : "Add transaction"}
          </button>
        </div>
      </div>
      <nav>
        {[3, 0, 4, 1, 2].map((i) => {
          const t = tabs[i];
          const Icon = icons[i];
          return (
            <button
              key={t}
              aria-current={page === i ? "page" : undefined}
              onClick={() => {
                if (i === 0) reset();
                tab(i);
                tell("");
                window.scrollTo(0, 0);
              }}
            >
              <Icon />
              {t}
            </button>
          );
        })}
      </nav>
      {notice && <p role="status">{notice}</p>}
      {failed && (
        <p className="error">
          Shared account data is unavailable. Totals may be incomplete.
        </p>
      )}
      {(page === 0 || page === 3 || page === 4) && (
        <>
          <div className="financeScope">
            <select
              aria-label="Financial account"
              value={account}
              onChange={(e) => {
                filter(e.target.value);
                reset();
              }}
            >
              <option value="">All visible accounts</option>
              <option value="mine">My accounts</option>
              {!!shared.length && (
                <option value="others">Shared with me</option>
              )}
              {box.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
              {shared.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {owner(a)}
                </option>
              ))}
            </select>
            <MonthPager
              dates={dates}
              value={month}
              onChange={(v) => {
                setMonth(v);
                show(50);
              }}
            />
          </div>
          {page !== 0 ? (
            <FinancialReports
              month={month}
              account={account}
              reports={page === 4}
              revision={box.revision}
              palette={
                new Map(
                  options.map((name, i) => [
                    name,
                    props.colors[i % props.colors.length],
                  ]),
                )
              }
              openReports={() => tab(4)}
              browse={(date, detail, targetKind) => {
                reset();
                setMonth(date);
                setDrill(detail);
                setKind(targetKind ?? "");
                tab(0);
                window.scrollTo(0, 0);
              }}
            />
          ) : (
            <>
              {box.month !== month ? (
                <p role="status">Loading transactions…</p>
              ) : (
                <div className="financeTotals">
                  {[
                    ["Income", sums.income],
                    ["Spending", sums.spending],
                    ["Net", sums.income - sums.spending],
                  ].map(([label, n]) => (
                    <section key={label}>
                      <small>{label}</small>
                      <strong>{money(Number(n))}</strong>
                    </section>
                  ))}
                </div>
              )}
              <small>
                Monthly totals in CAD · Refunds reduce spending. Transfers are
                excluded.
              </small>
              {!!sums.credits && (
                <p>
                  {money(sums.credits)} in unclassified credits excluded from
                  totals.
                </p>
              )}
              {others.some((a) => !a.rows) && (
                <p>
                  Accounts sharing totals only contribute to the summary. Their
                  transactions stay private.
                </p>
              )}
              <section>
                <header>
                  <h2>Transactions</h2>
                  <small>{visible.length} visible</small>
                </header>
                {drill && (
                  <div className="reportNote">
                    {drill.type} · {drill.name} ·{" "}
                    {money(
                      visible.reduce(
                        (sum, r) => sum + (contribution(r, drill) ?? 0),
                        0,
                      ),
                    )}{" "}
                    <button
                      className="link"
                      onClick={() => setDrill(undefined)}
                    >
                      Clear filter
                    </button>
                  </div>
                )}
                <div className="pair">
                  <input
                    type="search"
                    aria-label="Search financial transactions"
                    placeholder="Search name or category"
                    value={query}
                    onChange={(e) => {
                      search(e.target.value);
                      show(50);
                    }}
                  />
                  <select
                    aria-label="Transaction filter"
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value);
                      show(50);
                    }}
                  >
                    <option value="">All types</option>
                    {["Expense", "Income", "Transfer", "Refund", "Credit"].map(
                      (k) => (
                        <option key={k}>{k}</option>
                      ),
                    )}
                  </select>
                </div>
                {box.month === month && !visible.length && (
                  <div className="empty">
                    <Wallet />
                    <b>
                      {!box.accounts.length && !shared.length
                        ? "Add an account or import a statement"
                        : "No visible transactions this month"}
                    </b>
                  </div>
                )}
                {visible.slice(0, limit).map((r, i) => (
                  <button
                    key={r.own?.id ?? i}
                    className="financeRow"
                    onClick={() => {
                      if (r.own) {
                        pick(r.own.id);
                        open("edit");
                      } else {
                        inspect(r);
                        open("detail");
                      }
                    }}
                  >
                    <span>
                      <b>{r.merchant}</b>
                      <small>
                        {r.date} · {r.source}
                      </small>
                      <small>
                        {r.kind === "Credit" ? "Credit · needs review" : r.kind}
                        {r.allocations?.length
                          ? " · " +
                            r.allocations.map((a) => a.category).join(", ")
                          : r.kind === "Expense"
                            ? " · Uncategorized"
                            : ""}
                        {r.own?.expense && " · Linked " + money(r.own.shared!)}
                        {r.own?.counterpart
                          ? " · Matched"
                          : r.kind !== "Transfer" && payment(r)
                            ? " · Possible transfer"
                            : ""}
                      </small>
                    </span>
                    <b
                      className={
                        r.kind === "Transfer"
                          ? ""
                          : r.cents < 0
                            ? "expense-credit"
                            : ""
                      }
                    >
                      {r.kind === "Transfer" && <ArrowRightLeft />}
                      {r.cents < 0 ? "+" : "−"}
                      {money(Math.abs(r.cents))}
                      {drill?.type === "Category" &&
                        Math.abs(contribution(r, drill)!) !==
                          Math.abs(r.cents) && (
                          <small>
                            {money(contribution(r, drill)!)} allocated
                          </small>
                        )}
                    </b>
                  </button>
                ))}
                {visible.length > limit && (
                  <button className="link" onClick={() => show(limit + 50)}>
                    Show more
                  </button>
                )}
              </section>
            </>
          )}
        </>
      )}
      {page === 1 && (
        <section>
          <header>
            <h2>My accounts</h2>
          </header>
          {!box.accounts.length && (
            <p>
              Add a chequing, savings or credit card account to get started.
            </p>
          )}
          {box.accounts.map((a) => (
            <button
              className="financeRow"
              key={a.id}
              onClick={() => {
                pick(a.id);
                open("account");
              }}
            >
              <span>
                <b>{a.name}</b>
                <small>
                  {a.type ?? "Chequing"} · {a.visibility ?? "Private"}
                </small>
              </span>
              <span className="link">Settings</span>
            </button>
          ))}
          {!!shared.length && (
            <>
              <h2>Shared with me</h2>
              {shared.map((a) => (
                <button
                  key={a.id}
                  className="financeRow"
                  onClick={() => {
                    filter(a.id);
                    reset();
                    tab(0);
                  }}
                >
                  <span>
                    <b>{a.name}</b>
                    <small>
                      {owner(a)} · {a.rows ? "Read only" : "Totals only"}
                    </small>
                  </span>
                </button>
              ))}
            </>
          )}
        </section>
      )}
      {page === 2 && (
        <section>
          <header className="ruleRow">
            <h2>Merchant rules</h2>
            <button
              className="primary"
              disabled={busy || !box.financeRules?.length}
              onClick={() => reviewPast(null, box.revision)}
            >
              Apply all rules
            </button>
          </header>
          <p>
            Rules classify future imports automatically. Preview one or all
            rules on uncategorized transactions across all months and your
            accounts.
          </p>
          {box.financeRules?.map((r) => (
            <div
              key={r.match + ":" + r.incoming}
              className="financeRow ruleRow"
            >
              <span>
                <b>{r.match}</b>
                <small>
                  {r.kind} · {r.category}
                </small>
              </span>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => reviewPast(r, box.revision)}
              >
                Review past imports
              </button>
              <button
                className="link"
                disabled={busy}
                onClick={() => save({ forget: r.match, incoming: r.incoming })}
              >
                Remove
              </button>
            </div>
          ))}
        </section>
      )}
      {modal === "past" && preview && (
        <Modal title="Review past imports" close={close}>
          <div className="pastImports stack">
            {preview.rule ? (
              <p>
                Apply{" "}
                <b>
                  {preview.rule.kind} · {preview.rule.category}
                </b>{" "}
                to selected {preview.rule.incoming ? "credits" : "purchases"}{" "}
                matching “{preview.rule.match}” across your accounts.
              </p>
            ) : (
              <p>
                Your rules match{" "}
                <b>
                  {preview.matches.length}{" "}
                  {preview.matches.length === 1
                    ? "transaction"
                    : "transactions"}
                </b>{" "}
                across all months. Uncheck any you want to skip.
              </p>
            )}
            {preview.matches.some((r) => r.kind === "Income") && (
              <small>
                Payments marked as income will leave the shared expense inbox.
              </small>
            )}
            <div className="line">
              <b>
                {selected.length} selected
                {preview.rule &&
                  " · " +
                    money(
                      preview.matches.reduce(
                        (sum, r) =>
                          sum + (chosen.has(r.id) ? Math.abs(r.cents) : 0),
                        0,
                      ),
                    )}
              </b>
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  setSelected(
                    selected.length === preview.matches.length
                      ? []
                      : preview.matches.map((r) => r.id),
                  )
                }
              >
                {selected.length === preview.matches.length
                  ? "Clear all"
                  : "Select all"}
              </button>
            </div>
            <div className="pastRows">
              {preview.matches.slice(0, visibleMatches).map((r) => (
                <label className="checkLine" key={r.id}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={chosen.has(r.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, r.id]
                          : selected.filter((id) => id !== r.id),
                      )
                    }
                  />
                  <span>
                    {r.merchant}
                    <small>
                      {r.date} ·{" "}
                      {box.accounts.find((a) => a.id === r.account)?.name}
                    </small>
                    {!preview.rule && (
                      <small>
                        {r.kind} · {r.category}
                      </small>
                    )}
                  </span>
                  <b>{money(Math.abs(r.cents))}</b>
                </label>
              ))}
              {visibleMatches < preview.matches.length && (
                <button
                  className="link"
                  onClick={() => showMatches(visibleMatches + 50)}
                >
                  Show more ({preview.matches.length - visibleMatches}{" "}
                  remaining)
                </button>
              )}
            </div>
            {preview.revision !== box.revision && (
              <p role="alert">
                Transactions changed. Close this preview and review the rule
                again.
              </p>
            )}
            <div className="line">
              <button disabled={busy} onClick={close}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={
                  busy || !selected.length || preview.revision !== box.revision
                }
                onClick={() =>
                  save({
                    applyRule: preview.rule?.match ?? null,
                    incoming: preview.rule?.incoming,
                    ids: selected,
                  })
                }
              >
                Apply to {selected.length}{" "}
                {selected.length === 1 ? "transaction" : "transactions"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {modal === "detail" &&
        detail &&
        shared.some((a) => a.id === detail.sharedId && a.rows) && (
          <Modal title="Shared transaction" close={close}>
            <div className="stack">
              <b>
                {detail.merchant} · {money(Math.abs(detail.cents))}
              </b>
              <small>
                {detail.date} · {detail.source} · {detail.kind}
              </small>
              {detail.allocations?.map((a, i) => (
                <p key={i}>
                  {a.category} · {money(a.cents)}
                </p>
              ))}
            </div>
          </Modal>
        )}
      {modal === "upload" && (
        <Upload
          {...{ box, commit, busy, close }}
          initial={
            owned?.id ?? (box.accounts.length === 1 ? box.accounts[0].id : "")
          }
        />
      )}
      {modal === "account" && (
        <AccountEditor
          {...dialogs}
          account={box.accounts.find((a) => a.id === id)}
        />
      )}
      {modal === "edit" && (
        <TransactionEditor
          viewExpense={props.viewExpense}
          {...dialogs}
          box={box}
          row={row}
          initial={owned?.id ?? box.accounts[0]?.id}
          categories={options}
          linked={
            props.expenses.find((e) => e._id === row?.expense)?.description
          }
          review={() => {
            if (row?.expense)
              void commit({ decisions: [{ id: row.id, action: "undo" }] });
            else open("review");
          }}
        />
      )}
      {modal === "review" && row && (
        <Review
          row={row}
          p={p}
          blocked={blocked}
          s={recommend(row, p, blocked)}
          close={close}
        />
      )}
    </div>
  );
}
