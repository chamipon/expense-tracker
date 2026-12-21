"use client";
import type { Schedule } from "@/lib/api/types";
import { Statements } from "./statements";
import { Finances } from "./finances";
import { MonthPager } from "./month-pager";
import { SpendingTrend, PaymentsReport } from "./reports";
import type { Inbox } from "@/lib/imports";
import { AlertBanner, AlertBell, Alerts } from "./alerts";
import { AccountButton, Avatar, useAccount } from "./account";
import Link from "next/link";
import { useState, useEffect, useCallback } from "react";
import {
  Repeat2,
  ChartColumn,
  ArrowRight,
  MoveRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Moon,
  Sun,
  Search,
  ReceiptText,
  Scale,
  LayoutDashboard,
  Users,
  CheckCircle2,
  Info,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  listHouseholds,
  apiRequest,
  getExpensesByHousehold,
  deleteExpense,
  type Expense,
  type Household,
  type User,
} from "@/lib/api";
import {
  balances,
  money,
  even,
  valid,
  today,
  presets,
  type Transfer,
  type Ledger,
} from "@/lib/ledger";
import { Modal, Settings, Settle, Editor, type Save } from "./forms";

import {
  CategoryChips,
  IconPicker,
  iconFor,
  saveCategoryIcon,
} from "./category-icons";
const colors = [
  "#3282ea",
  "#f19a44",
  "#7868d9",
  "#23ae99",
  "#e86a82",
  "#4fa8c1",
  "#bf6fc3",
  "#e06452",
  "#939442",
  "#7989a2",
];
const tabs = ["Overview", "Expenses", "Balances", "Household", "Recurring"];
const navIcons = [LayoutDashboard, ReceiptText, Scale, Users, Repeat2];
const formatDate = (day: string) =>
  new Date(day.slice(0, 10) + "T12:00").toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
function sum(entries: Expense[]) {
  return entries.reduce((n, e) => n + e.amountCents, 0);
}
function ordered(entries: Expense[]) {
  return entries.sort(
    (a, b) =>
      b.expenseDate.localeCompare(a.expenseDate) ||
      b.createdAt.localeCompare(a.createdAt),
  );
}
type Panel =
  | {
      type: "expense";
      entry?: Expense;
      copy?: boolean;
      recurring?: boolean;
      schedule?: Schedule;
    }
  | { type: "alerts" }
  | { type: "settle"; transfer: Transfer }
  | { type: "settings" }
  | { type: "icon"; category: string }
  | { type: "stop"; schedule: Schedule }
  | { type: "undo"; entry: Expense };

function StatementHeading({ shared }: { shared: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="statementHeading">
      <b>Linked statement</b>
      <button
        type="button"
        aria-label="Statement privacy"
        aria-describedby="statement-privacy"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") setVisible(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setVisible(false);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setVisible(true);
        }}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setVisible(true);
        }}
        onBlur={() => setVisible(false)}
        onKeyDown={(event) => {
          if (visible && event.key === "Escape") {
            event.preventDefault();
            setVisible(false);
          }
        }}
      >
        <Info aria-hidden="true" />
      </button>
      <span id="statement-privacy" role="tooltip" hidden={!visible}>
        {shared
          ? "Only you see this link. Shared account details are visible in Finances."
          : "Only visible to you"}
      </span>
    </div>
  );
}

export default function Tracker({ householdId }: { householdId?: string }) {
  const account = useAccount();
  const [finance, setFinance] = useState(false);
  const [focusRow, setFocusRow] = useState("");
  function workspace(next: boolean, id = "") {
    setPanel(undefined);
    setFocusRow(id);
    if (next)
      setFinanceMonth(
        box?.rows.find((r) => r.id === id)?.date.slice(0, 7) ||
          today().slice(0, 7),
      );
    setFinance(next);
    localStorage.setItem(
      "workspace:" + account?._id,
      next ? "finance" : "shared",
    );
  }
  const [inbox, setInbox] = useState(false);
  const [box, setBox] = useState<Inbox>();
  const [statementError, setStatementError] = useState(false);
  useEffect(() => {
    if (account && !householdId)
      Promise.resolve().then(() =>
        setFinance(
          localStorage.getItem("workspace:" + account._id) === "finance",
        ),
      );
  }, [account, householdId]);
  const [ledger, setLedger] = useState<Ledger>();
  const [homes, setHomes] = useState<Household[]>([]);
  const [dark, setDark] = useState(false);
  const [page, setPage] = useState(householdId ? 1 : 0);
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [month, setMonth] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [by, setBy] = useState("");
  const [period, setPeriod] = useState("");
  const [inboxMonth, setInboxMonth] = useState("");
  const [financeMonth, setFinanceMonth] = useState("");
  const detailId =
    panel?.type === "expense" && !panel.copy && !panel.schedule
      ? panel.entry?._id
      : undefined;

  const selectedMonth = finance
    ? financeMonth || today().slice(0, 7)
    : inbox
      ? inboxMonth
      : "";
  const statementQuery = detailId
    ? "?expense=" + encodeURIComponent(detailId)
    : "?month=" + selectedMonth;
  useEffect(() => {
    if (!account) return;
    let active = true;
    apiRequest<Inbox>("/statements" + statementQuery)
      .then((data) => {
        if (active) {
          setBox((prev) =>
            !prev || prev.revision <= data.revision ? data : prev,
          );
          setStatementError(false);
        }
      })
      .catch(() => {
        if (active) setStatementError(true);
      });
    return () => {
      active = false;
    };
  }, [account, statementQuery]);

  const pendingCount = box?.months?.reduce((n, x) => n + x.pending, 0) ?? 0;
  const [local, setLocal] = useState(false);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const [list, users, status] = await Promise.all([
        listHouseholds(),
        apiRequest<User[]>("/users"),
        apiRequest<{ storage?: string }>("/health"),
      ]);
      const id = householdId || localStorage.getItem("home");
      const home = list.find((h) => h._id === id) || list[0] || null;
      if (householdId && home?._id !== householdId)
        throw Error(
          "Household not found. Open the home page to choose another.",
        );
      const [entries, schedules] = home
        ? await Promise.all([
            getExpensesByHousehold(home._id).then(ordered),
            apiRequest<Schedule[]>("/schedules/" + home._id),
          ])
        : [[], []];
      schedules.sort(
        (a, b) =>
          Number(!a.next || a.paused) - Number(!b.next || b.paused) ||
          a.next.localeCompare(b.next),
      );
      const members = home?.members?.map((m) => m.userId) || [];
      const ids = new Set([
        ...members,
        ...[...entries, ...schedules.map((s) => s.template)].flatMap((e) =>
          [...e.shares, ...e.payments].map((s) => s.userId),
        ),
      ]);
      if (home && !members.length && list.length === 1 && !ids.size)
        users.forEach((u) => ids.add(u._id));
      const people = [...ids].map(
        (id) =>
          users.find((u) => u._id === id) || {
            _id: id,
            name: "Former member " + id.slice(-4),
          },
      );
      if (signal?.aborted) return;
      setLocal(status.storage === "file");
      setHomes(list);
      setLedger({ home, people, entries, schedules });
    },
    [householdId],
  );
  useEffect(() => {
    const load = () =>
      refresh()
        .then(() => setError(""))
        .catch((e) =>
          setError(
            e instanceof Error && e.message.startsWith("Household not found")
              ? e.message
              : "Couldn’t load your household. Check that the API is running.",
          ),
        );
    Promise.resolve().then(() => {
      setMonth(today().slice(0, 7));
      setDark(
        localStorage.getItem("theme") === "dark" ||
          (!localStorage.theme &&
            matchMedia("(prefers-color-scheme:dark)").matches),
      );
      load();
    });
  }, [refresh]);
  useEffect(() => {
    if (panel || busy) return;
    if (!ledger) {
      const retry = setTimeout(
        () =>
          refresh()
            .then(() => setError(""))
            .catch(() => {}),
        5000,
      );
      return () => clearTimeout(retry);
    }
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    const update = async (checkOnly = false) => {
      if (pending || signal.aborted) return;
      if (
        document.hidden &&
        (checkOnly ||
          localStorage.getItem(
            "notifications:" + ledger.home?._id + ":enabled",
          ) !== "yes")
      )
        return;
      pending = true;
      try {
        if (checkOnly) {
          const revision = await apiRequest<number>("/revision", {
            cache: "no-store",
            signal,
          });
          if (signal.aborted || revision === (ledger.home?.syncRevision ?? 0))
            return;
        }
        await refresh(signal);
        if (!signal.aborted) setError("");
      } catch {
        if (!signal.aborted && !checkOnly)
          setError("Couldn’t refresh. Check your connection.");
      } finally {
        pending = false;
      }
    };
    const resume = () => {
      if (!document.hidden) void update();
    };
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    // Keep the full refresh for recurring expenses and background alerts.
    const timer = setInterval(() => update(), 30000);
    const checks = account ? setInterval(() => update(true), 3000) : undefined;
    return () => {
      controller.abort();
      clearInterval(checks);
      clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [account, ledger, refresh, panel, busy]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(""), 3000);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const save: Save = async (task, message, expenseDate) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
      setPanel(undefined);
      setNotice(message);
      if (panel?.type === "expense" && page === 1) {
        setQuery("");
        setFilter("");
        setBy("");
        if (expenseDate) setPeriod(expenseDate.slice(0, 7));
      }
      try {
        await refresh();
      } catch {
        setError("Saved. Reload to see the latest changes.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save. Please retry.");
    } finally {
      setBusy(false);
    }
  };
  function show(p?: Panel) {
    if (!busy) {
      setPanel(p);
      setError("");
    }
  }
  const theme = (
    <button
      className="theme"
      aria-label={dark ? "Light mode" : "Dark mode"}
      onClick={() => {
        localStorage.setItem("theme", dark ? "light" : "dark");
        setDark(!dark);
      }}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
  const brand = account ? (
    <label className="brand workspace">
      <i />
      <span>
        Hearth
        <select
          aria-label="Workspace"
          value={finance ? "finance" : "shared"}
          onChange={(e) => workspace(e.target.value === "finance")}
        >
          <option value="shared">Shared expenses</option>
          <option value="finance">Finances</option>
        </select>
      </span>
    </label>
  ) : (
    <Link className="brand" href="/">
      <i />
      Hearth
    </Link>
  );
  const warning = error && (
    <p className="error" role="alert">
      {error} <button onClick={() => location.reload()}>Reload</button>
    </p>
  );
  if (!ledger)
    return (
      <div className="app">
        <main>
          {brand}
          {warning || <p>Loading household…</p>}
        </main>
      </div>
    );
  const { home, people, entries, schedules } = ledger;
  const allRecords = [...entries, ...schedules.map((s) => s.template)];
  const ids = people.map((p) => p._id);
  const used = new Set(
    allRecords.flatMap((e) =>
      [...e.shares, ...e.payments].map((s) => s.userId),
    ),
  );
  const saved = Object.fromEntries(
    ids.map((id) => [
      id,
      home?.members?.find((m) => m.userId === id)?.percent ?? 0,
    ]),
  );
  const defaults = valid(saved) ? saved : even(ids);
  const categories = [
    ...new Set([
      ...presets,
      ...(home?.categories || []),
      ...allRecords.map((e) => e.category || "Other"),
    ]),
  ];
  const settings = (
    <Settings {...{ home, people, defaults, categories, used, save, busy }} />
  );
  if (!home || !people.length)
    return (
      <div className="app" data-dark={dark}>
        <main className="setup">
          <div className="line">
            {brand}
            {theme}
          </div>
          <section>
            <div className="welcome">
              <h1>Welcome home</h1>
              <p>Set up your shared expenses in CAD.</p>
            </div>
            {settings}
            {warning}
          </section>
          {local && <small>Stored on this server · Local file</small>}
        </main>
      </div>
    );
  const common = { home, people, defaults, categories, save, busy };
  const expenses = entries.filter(
    (e) => e.kind !== "settlement" && e.currency === "CAD",
  );
  const repayments = entries.filter(
    (e) => e.kind === "settlement" && e.currency === "CAD",
  );
  const debts = balances([...expenses, ...repayments]);
  const monthly = expenses.filter((e) => e.expenseDate.startsWith(month));
  const total = sum(monthly);
  const current = new Date(month + "-01T12:00");
  function step(n: number) {
    const d = new Date(current);
    d.setMonth(d.getMonth() + n);
    setMonth(today(d).slice(0, 7));
  }
  const palette = categories.map((name, i) => ({
    name,
    color: colors[i % colors.length],
  }));
  const groups = palette
    .map(({ name, color }) => ({
      name,
      color,
      value: sum(monthly.filter((e) => (e.category || "Other") === name)),
    }))
    .filter((g) => g.value)
    .sort((a, b) => b.value - a.value);
  const stops: string[] = [];
  let cursor = 0;
  for (const g of groups) {
    const start = cursor;
    cursor += (g.value / total) * 100;
    stops.push(g.color + " " + start + "% " + cursor + "%");
  }
  const gradient = stops.join(",");
  const person = (id: string) =>
    people.find((p) => p._id === id)?.name || "Unknown";
  const expenseMonth = period || month;
  const filtered = page === 1 && !!(filter || by || query.trim());
  function browse(
    category = "",
    date = page === 0 ? month : expenseMonth,
    payer = "",
  ) {
    setInbox(false);
    setFilter(category);
    setPeriod(date);
    setBy(payer);
    setQuery("");
    setPage(1);
  }
  const shown =
    page === 0
      ? monthly.slice(0, 6)
      : expenses.filter(
          (e) =>
            (!filter || filter === (e.category || "Other")) &&
            (!by || e.payments.some((p) => p.userId === by)) &&
            e.expenseDate.startsWith(expenseMonth) &&
            [e.description, e.notes, e.category]
              .join(" ")
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        );
  const linkedRows = detailId
    ? box?.rows.filter((row) => row.expense === detailId)
    : undefined;
  const list = (
    <section className="list">
      {page === 0 ? (
        <header>
          <h2>Recent expenses</h2>
          <button className="link" onClick={() => browse()}>
            View all <ArrowRight />
          </button>
        </header>
      ) : (
        <>
          <MonthPager
            value={expenseMonth}
            dates={expenses.map((e) => e.expenseDate)}
            onChange={setPeriod}
          />
          <div className="filters">
            <label>
              <Search />
              <input
                type="search"
                placeholder="Search expenses"
                aria-label="Search expenses"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select
              aria-label="Category filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Payer filter"
              value={by}
              onChange={(e) => setBy(e.target.value)}
            >
              <option value="">All payers</option>
              {people.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {page === 1 && (
        <div className="line tally">
          <small>
            {shown.length} {shown.length === 1 ? "expense" : "expenses"}
          </small>
          {filtered && shown.length > 0 && (
            <button className="link" onClick={() => browse()}>
              Clear filters
            </button>
          )}
          <b>{money(sum(shown))}</b>
        </div>
      )}
      {shown.map((e) => {
        const i = categories.indexOf(e.category || "Other");
        const Icon = iconFor(e.category || "Other", home.categoryIcons);
        const multi = e.payments.length > 1;
        const memberId = account?._id;
        const paid = e.payments.reduce(
          (total, payment) =>
            total + (payment.userId === memberId ? payment.amountCents : 0),
          0,
        );
        const share = e.shares.reduce(
          (total, item) =>
            total + (item.userId === memberId ? item.owedCents : 0),
          0,
        );
        const net = paid - share;
        return (
          <div className="row" key={e._id}>
            <button
              className="record"
              disabled={multi}
              title={multi ? "Multiple payers · view only" : "Edit expense"}
              onClick={() => show({ type: "expense", entry: e })}
            >
              <span
                className="tile"
                style={{ color: colors[i % colors.length] }}
              >
                <Icon />
              </span>
              <span className="desc">
                <b>
                  {e.scheduleId && (
                    <Repeat2 aria-label="Recurring" className="repeatIcon" />
                  )}
                  {e.description}
                </b>
                <small>
                  {e.category || "Other"} · {formatDate(e.expenseDate)}
                </small>
              </span>
              <span className="price">
                <b
                  className={
                    net > 0
                      ? "expense-credit"
                      : net < 0
                        ? "expense-debit"
                        : undefined
                  }
                >
                  {money(e.amountCents)}
                </b>
                {net !== 0 && (
                  <small>
                    {net > 0 ? "You’re owed" : "You owe"} {money(Math.abs(net))}
                  </small>
                )}
                <small>
                  Paid by {e.payments.map((p) => person(p.userId)).join(", ")}
                </small>
              </span>
            </button>
          </div>
        );
      })}
      {!shown.length && (
        <div className="empty">
          <ReceiptText />
          <b>{filtered ? "No matching expenses" : "No expenses this month"}</b>
          <button
            className="link"
            onClick={() => (filtered ? browse() : show({ type: "expense" }))}
          >
            {filtered ? "Clear filters" : "Add an expense"}
          </button>
        </div>
      )}
    </section>
  );
  const outstanding = (
    <section className="balancesCard">
      <header>
        <h2>Balances</h2>
        <small>All time</small>
      </header>
      {debts.map((t) => (
        <div className="debt" key={t.from + t.to}>
          <span>
            <b>{person(t.from)}</b> owes <b>{person(t.to)}</b>
            <strong>{money(t.amount)}</strong>
          </span>
          <button
            className="secondary"
            onClick={() => show({ type: "settle", transfer: t })}
          >
            Settle up
          </button>
        </div>
      ))}
      {!debts.length && (
        <p className="clear">
          <CheckCircle2 /> All settled up
        </p>
      )}
      <button
        className="link alertLink"
        onClick={() => show({ type: "alerts" })}
      >
        Balance alerts ·{" "}
        {home.alerts?.thresholdCents != null
          ? "Above " + money(home.alerts.thresholdCents)
          : "Off"}
      </button>
    </section>
  );
  const breakdown = (
    <section>
      <header>
        <h2>By category</h2>
        <small>{current.toLocaleDateString("en-CA", { month: "long" })}</small>
      </header>
      <div className="breakdown">
        <div
          className="ring"
          style={{
            background: gradient
              ? "conic-gradient(" + gradient + ")"
              : "var(--line)",
          }}
        >
          <span>
            <b>{groups.length}</b>
            <small>{groups.length === 1 ? "category" : "categories"}</small>
          </span>
        </div>
        <div className="legend">
          {groups.map((g) => (
            <button key={g.name} onClick={() => browse(g.name, month)}>
              <i style={{ background: g.color }} />
              <span>
                {g.name}
                <small>{((g.value / total) * 100).toFixed(1)}%</small>
              </span>
              <b>{money(g.value)}</b>
            </button>
          ))}
          {!total && <small>Your monthly breakdown will appear here.</small>}
        </div>
      </div>
    </section>
  );
  if (finance && account)
    return (
      <div className="app" data-dark={dark}>
        <div className="top">
          <div className="bar">
            {brand}
            {theme}
            <AccountButton member={account} />
          </div>
        </div>
        <main>
          {warning}
          {statementError && box && (
            <p className="error">
              Couldn’t load transactions.{" "}
              <button onClick={() => location.reload()}>Reload</button>
            </p>
          )}
          {box ? (
            <Finances
              colors={colors}
              month={selectedMonth}
              setMonth={setFinanceMonth}
              viewExpense={(id) => {
                const entry = expenses.find((e) => e._id === id);
                if (entry) {
                  workspace(false);
                  browse("", entry.expenseDate.slice(0, 7));
                  show({ type: "expense", entry });
                }
              }}
              {...{
                box,
                setBox,
                people,
                expenses,
                schedules,
                categories,
                refresh,
                focusRow,
              }}
              member={account}
              mine={defaults[account._id]}
              solo={people.length === 1}
            />
          ) : statementError ? (
            <p>
              Couldn’t load accounts.{" "}
              <button onClick={() => location.reload()}>Reload</button>
            </p>
          ) : (
            <p>Loading finances…</p>
          )}
        </main>
      </div>
    );
  return (
    <div className="app" data-dark={dark}>
      <div className="top">
        <div className="bar">
          {brand}
          <nav>
            {tabs.map((t, i) => {
              const Icon = navIcons[i];
              return (
                <button
                  key={t}
                  aria-current={
                    page === i || (page === 5 && i === 0) ? "page" : undefined
                  }
                  onClick={() => (i === 1 ? browse() : setPage(i))}
                >
                  <Icon />
                  {t}
                </button>
              );
            })}
          </nav>
          <AlertBell
            home={home}
            people={people}
            open={() => show({ type: "alerts" })}
          />
          {theme}
          {account && <AccountButton member={account} />}
          <button
            className="primary add"
            disabled={busy}
            onClick={() => show({ type: "expense" })}
          >
            <Plus /> Add expense
          </button>
        </div>
      </div>
      <main>
        {!panel && warning}
        {statementError && inbox && box && (
          <p className="error">
            Couldn’t load transactions.{" "}
            <button onClick={() => location.reload()}>Reload</button>
          </p>
        )}
        {!panel && (
          <AlertBanner
            home={home}
            people={people}
            open={() => show({ type: "alerts" })}
          />
        )}
        <div className="heading">
          <h1>
            {page === 0 ? home.name : page === 5 ? "Reports" : tabs[page]}
          </h1>
          {page === 0 || page === 5 ? (
            <div className="month">
              <button aria-label="Previous month" onClick={() => step(-1)}>
                <ChevronLeft />
              </button>
              <button
                title="Return to this month"
                onClick={() => setMonth(today().slice(0, 7))}
              >
                <CalendarDays />
                {current.toLocaleDateString("en-CA", {
                  month: "long",
                  year: "numeric",
                })}
              </button>
              <button aria-label="Next month" onClick={() => step(1)}>
                <ChevronRight />
              </button>
            </div>
          ) : (
            <small>{home.name} · CAD</small>
          )}
        </div>
        {page === 5 && (
          <div className="reports">
            <button className="link" onClick={() => setPage(0)}>
              <ChevronLeft /> Back to overview
            </button>
            <SpendingTrend {...{ expenses, month, browse, palette }} />
            <div className="columns">
              {breakdown}
              <PaymentsReport {...{ monthly, month, people, total, browse }} />
            </div>
          </div>
        )}
        {page === 0 && (
          <>
            <div className="hero">
              <span>Household spending</span>
              <div>
                {money(total)} <small>CAD</small>
              </div>
              <button onClick={() => browse("", month)}>
                {monthly.length} {monthly.length === 1 ? "expense" : "expenses"}{" "}
                <ArrowRight />
              </button>
              <button className="reportsButton" onClick={() => setPage(5)}>
                <ChartColumn /> Reports
              </button>
            </div>
            <div className="columns overview">
              {list}
              <aside>
                {outstanding}
                {breakdown}
                {schedules.some((s) => s.next && !s.paused) && (
                  <section>
                    <header>
                      <h2>Upcoming payments</h2>
                      <button className="link" onClick={() => setPage(4)}>
                        Manage <ArrowRight />
                      </button>
                    </header>
                    {schedules
                      .filter((s) => s.next && !s.paused)
                      .slice(0, 3)
                      .map((s) => (
                        <div className="debt" key={s._id}>
                          <span>
                            {s.template.description}
                            <small>{formatDate(s.next)}</small>
                          </span>
                          <b>{money(s.template.amountCents)}</b>
                        </div>
                      ))}
                  </section>
                )}
              </aside>
            </div>
          </>
        )}
        {page === 1 && account && (
          <div className="inboxTabs switchInbox">
            <button aria-pressed={!inbox} onClick={() => setInbox(false)}>
              Household expenses
            </button>
            <button
              aria-pressed={inbox}
              onClick={() => {
                setInboxMonth(inboxMonth || expenseMonth);
                setInbox(true);
              }}
            >
              Import CSV & inbox {pendingCount ? "(" + pendingCount + ")" : ""}
            </button>
          </div>
        )}
        {page === 1 &&
          (account && inbox ? (
            box ? (
              <Statements
                month={inboxMonth || expenseMonth}
                setMonth={setInboxMonth}
                box={box}
                setBox={setBox}
                member={account}
                mine={defaults[account._id]}
                solo={people.length === 1}
                expenses={expenses}
                schedules={schedules}
                categories={categories}
                refresh={refresh}
              />
            ) : statementError ? (
              <p className="error">
                Couldn’t load statements.{" "}
                <button onClick={() => location.reload()}>Reload</button>
              </p>
            ) : (
              <p>Loading transactions…</p>
            )
          ) : (
            list
          ))}
        {page === 4 && (
          <section className="schedules">
            <header>
              <h2>Recurring payments</h2>
              <button
                className="secondary"
                onClick={() => show({ type: "expense", recurring: true })}
              >
                <Plus />
                New schedule
              </button>
            </header>
            <p>
              Expenses post automatically on their due dates. No money is
              transferred.
            </p>
            {!schedules.length && (
              <div className="empty">
                <Repeat2 />
                <b>No recurring payments yet</b>
                <small>
                  Schedule rent, subscriptions or other regular bills.
                </small>
              </div>
            )}
            {schedules.map((s) => (
              <div className="schedule" key={s._id}>
                <div className="line">
                  <span className="tile">
                    <Repeat2 />
                  </span>
                  <b>
                    {s.template.description}
                    <small>
                      {s.frequency} · {s.template.category} · Paid by{" "}
                      {person(s.template.payments[0].userId)}
                    </small>
                  </b>
                  <strong>{money(s.template.amountCents)}</strong>
                </div>
                <div className="line">
                  <small>
                    {!s.next
                      ? "Completed"
                      : s.paused
                        ? "Paused · Missed payments will be skipped"
                        : "Next " + formatDate(s.next)}
                    {s.until && s.next ? " · Ends " + formatDate(s.until) : ""}
                  </small>
                  <div className="actions">
                    {s.next && (
                      <>
                        <button
                          className="link"
                          disabled={busy}
                          onClick={() =>
                            show({
                              type: "expense",
                              entry: s.template,
                              schedule: s,
                            })
                          }
                        >
                          Edit
                        </button>
                        <button
                          className="link"
                          disabled={busy}
                          onClick={() =>
                            save(
                              () =>
                                apiRequest(
                                  "/schedules/" + home._id + "/" + s._id,
                                  {
                                    method: "PATCH",
                                    json: {
                                      version: s.version,
                                      paused: !s.paused,
                                    },
                                  },
                                ),
                              s.paused ? "Schedule resumed" : "Schedule paused",
                            )
                          }
                        >
                          {s.paused ? "Resume" : "Pause"}
                        </button>
                      </>
                    )}
                    <button
                      className="error"
                      disabled={busy}
                      onClick={() => show({ type: "stop", schedule: s })}
                    >
                      {s.next ? "Stop" : "Remove"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </section>
        )}
        {page === 2 && (
          <div className="columns">
            {outstanding}
            <section>
              <header>
                <h2>Repayment history</h2>
              </header>
              {repayments.map((e) => (
                <div className="debt" key={e._id}>
                  <span>
                    {person(e.payments[0].userId)} <MoveRight />{" "}
                    {person(e.shares.find((s) => s.owedCents)!.userId)}
                    <small>{formatDate(e.expenseDate)}</small>
                  </span>
                  <b>{money(e.amountCents)}</b>
                  <button
                    aria-label="Remove repayment"
                    onClick={() => show({ type: "undo", entry: e })}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              {!repayments.length && <p>No repayments yet.</p>}
            </section>
          </div>
        )}
        {page === 3 && (
          <div className="columns">
            <section>
              <header>
                <h2>{home.name}</h2>
                <button
                  className="link"
                  onClick={() => show({ type: "settings" })}
                >
                  <Pencil />
                  Edit household
                </button>
              </header>
              {people.map((p) => (
                <div className="debt" key={p._id}>
                  {account && <Avatar member={p} />}
                  <span>
                    {p.name}
                    {account?._id === p._id && <small>You</small>}
                  </span>
                  <b>{defaults[p._id]}%</b>
                </div>
              ))}
              <p>Default split for new expenses · CAD</p>
              {account && people.length === 1 && (
                <p>
                  Your second household member will appear when they sign in
                  with an approved Google account.
                </p>
              )}
              <p>
                {local ? "Local file on this server" : "MongoDB"} · Shared
                access
              </p>
              <button
                className="link alertLink"
                onClick={() => show({ type: "alerts" })}
              >
                Manage balance alerts
              </button>
              {homes.length > 1 && (
                <label>
                  Switch household
                  <select
                    value={home._id}
                    onChange={(e) => {
                      localStorage.setItem("home", e.target.value);
                      location.assign("/");
                    }}
                  >
                    {homes.map((h) => (
                      <option key={h._id} value={h._id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </section>
            <section>
              <header>
                <h2>Categories</h2>
              </header>
              <CategoryChips
                categories={categories}
                choices={home.categoryIcons}
                choose={(category) => show({ type: "icon", category })}
              />
            </section>
          </div>
        )}
        {entries.some((e) => e.currency !== "CAD") && (
          <p>
            Only CAD transactions are shown. Other currencies are preserved
            separately.
          </p>
        )}
      </main>
      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 />
          {notice}
        </div>
      )}
      {panel && (
        <Modal
          key={panel.type + ("copy" in panel ? String(panel.copy) : "")}
          title={
            panel.type === "icon"
              ? "Choose icon for " + panel.category
              : panel.type === "alerts"
                ? "Balance alerts"
                : panel.type === "stop"
                  ? "Remove schedule?"
                  : panel.type === "expense" && panel.schedule
                    ? "Edit recurring payment"
                    : panel.type === "expense" && panel.recurring
                      ? "New recurring payment"
                      : panel.type === "settings"
                        ? "Edit household"
                        : panel.type === "settle"
                          ? "Settle up"
                          : panel.type === "undo"
                            ? "Remove repayment?"
                            : panel.copy
                              ? "Duplicate expense"
                              : panel.entry
                                ? "Edit expense"
                                : "Add expense"
          }
          close={() => show()}
        >
          {panel.type === "icon" ? (
            <IconPicker
              disabled={busy}
              value={
                home.categoryIcons?.find(
                  (item) => item.category === panel.category,
                )?.icon ?? "Tag"
              }
              onSelect={(icon) =>
                save(
                  () =>
                    saveCategoryIcon(
                      home,
                      { category: panel.category, icon },
                      !!account,
                    ),
                  "Category icon saved",
                )
              }
            />
          ) : panel.type === "alerts" ? (
            <Alerts {...common} />
          ) : panel.type === "stop" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(
                  () =>
                    apiRequest(
                      "/schedules/" + home._id + "/" + panel.schedule._id,
                      {
                        method: "DELETE",
                        json: { version: panel.schedule.version },
                      },
                    ),
                  "Schedule removed",
                );
              }}
            >
              <p>
                Remove the schedule for {panel.schedule.template.description}?
                Previously recorded expenses will stay in your history.
              </p>
              <button className="secondary error" disabled={busy}>
                Remove schedule
              </button>
            </form>
          ) : panel.type === "settings" ? (
            settings
          ) : panel.type === "settle" ? (
            <Settle {...common} transfer={panel.transfer} />
          ) : panel.type === "undo" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save(() => deleteExpense(panel.entry._id), "Repayment removed");
              }}
            >
              <p>
                This reverses the {money(panel.entry.amountCents)} repayment.
              </p>
              <button className="secondary error" disabled={busy}>
                Remove repayment
              </button>
            </form>
          ) : (
            <Editor
              {...common}
              entries={expenses}
              entry={panel.entry}
              copy={panel.copy}
              schedule={panel.schedule}
              recurring={panel.recurring}
              duplicate={() => show({ ...panel, copy: true })}
            >
              {!!linkedRows?.length && (
                <div className="csvPreview">
                  <StatementHeading
                    shared={linkedRows.some(
                      (r) =>
                        box?.accounts.find((a) => a.id === r.account)
                          ?.visibility === "Shared",
                    )}
                  />
                  {linkedRows.map((row) => (
                    <div key={row.id}>
                      {row.merchant} · {money(Math.abs(row.cents))}
                      <small>
                        {box?.accounts.find((a) => a.id === row.account)?.name}
                        {" · "}
                        {formatDate(row.date)}
                        {row.state === "refund" && " · Refund"}
                        {row.shared !== undefined &&
                          row.shared !== Math.abs(row.cents) &&
                          " · Shared " + money(row.shared)}
                      </small>
                      <button
                        type="button"
                        className="link"
                        onClick={() => workspace(true, row.id)}
                      >
                        View in Finances <ArrowRight />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Editor>
          )}
          {warning}
        </Modal>
      )}
    </div>
  );
}
