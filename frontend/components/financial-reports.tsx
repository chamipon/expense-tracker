import { useEffect, useState } from "react";
import "./financial-reports.css";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChartColumn,
  TrendingUp,
  TrendingDown,
  Wallet,
  Percent,
} from "lucide-react";
import { apiRequest } from "@/lib/api";
import { money } from "@/lib/ledger";
import {
  periodMonths,
  shiftMonth,
  summarize,
  type Breakdown,
  type Drill,
  type ReportData,
} from "@/lib/financial-report";
import { Modal } from "./forms";

const label = (month: string) =>
  new Date(month + "-01T12:00").toLocaleDateString("en-CA", {
    month: "short",
    year: "numeric",
  });
const percent = (rate: number | null) =>
  rate === null ? "—" : (100 * rate).toFixed(1) + "%";
type Browse = (month: string, drill?: Drill, kind?: string) => void;
type Props = {
  month: string;
  account: string;
  reports: boolean;
  revision: number;
  browse: Browse;
  openReports: () => void;
  palette: Map<string, string>;
};
const compact = new Intl.NumberFormat("en-CA", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function CashFlow({
  data,
  months,
  browse,
}: {
  data: ReportData;
  months: string[];
  browse: Browse;
}) {
  const [pick, select] = useState(months.at(-1)!);
  const points = months.map((m) => ({ ...summarize(data, [m]), month: m }));
  const selected = points.find((p) => p.month === pick) ?? points.at(-1)!;
  const index = months.indexOf(selected.month);
  const values = points.flatMap((p) => [p.income, p.spending, p.net]);
  const high = Math.max(0, ...values),
    low = Math.min(0, ...values);
  const span = high - low || 1;
  const y = (value: number) => (100 * (high - value)) / span;
  const x = (i: number) => (100 * (i + 0.5)) / points.length;
  const ticks = [high, 0, low].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <section className="flowCard">
      <header>
        <h2>Cash flow</h2>
        <small>{months.length} months · CAD</small>
      </header>
      <div className="flowKey">
        <span>Income</span>
        <span>Spending</span>
        <span>Net savings</span>
      </div>
      {points.some((p) => p.recorded) ? (
        <>
          <div
            className="flowPlot"
            data-year={points.length === 12}
            style={{
              gridTemplateColumns:
                "repeat(" + points.length + ", minmax(0,1fr))",
            }}
          >
            {ticks.map((t) => (
              <div className="flowAxis" key={t} style={{ top: y(t) + "%" }}>
                <small>
                  {t === 0
                    ? "0"
                    : Math.abs(t) / span < 0.13
                      ? ""
                      : compact.format(t / 100)}
                </small>
              </div>
            ))}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {points.map((p, i) =>
                i > 0 && p.recorded && points[i - 1].recorded ? (
                  <line
                    key={p.month}
                    x1={x(i - 1)}
                    y1={y(points[i - 1].net)}
                    x2={x(i)}
                    y2={y(p.net)}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null,
              )}
            </svg>
            {points.map((p, i) => {
              const title =
                label(p.month) +
                (p.recorded
                  ? " · Income " +
                    money(p.income) +
                    " · Spending " +
                    money(p.spending) +
                    " · Net " +
                    money(p.net)
                  : " · No records");
              return (
                <button
                  key={p.month}
                  title={title}
                  aria-label={title}
                  aria-pressed={selected.month === p.month}
                  onClick={() => select(p.month)}
                >
                  {[p.income, p.spending].map((v, j) => (
                    <i
                      key={j}
                      style={{
                        top: y(Math.max(0, v)) + "%",
                        height: (100 * Math.abs(v)) / span + "%",
                      }}
                    />
                  ))}
                  {p.recorded > 0 && <em style={{ top: y(p.net) + "%" }} />}
                  <span>
                    {label(p.month).split(" ")[0]}
                    {(i === 0 || p.month.endsWith("-01")) && (
                      <small>{p.month.slice(0, 4)}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flowSelection">
            <button
              aria-label="Previous chart month"
              disabled={!index}
              onClick={() => select(months[index - 1])}
            >
              <ChevronLeft />
            </button>
            <button
              className="flowReadout"
              onClick={() => browse(selected.month)}
            >
              <b>{label(selected.month)}</b>
              {selected.recorded ? (
                <span>
                  In {money(selected.income)} · Out {money(selected.spending)} ·
                  Net {money(selected.net)}
                </span>
              ) : (
                <span>No transactions recorded</span>
              )}
              <ChevronRight />
            </button>
            <button
              aria-label="Next chart month"
              disabled={index === months.length - 1}
              onClick={() => select(months[index + 1])}
            >
              <ChevronRight />
            </button>
          </div>
        </>
      ) : (
        <p>No transactions recorded in this period.</p>
      )}
    </section>
  );
}

type Rank = { name: string; value: number; values: Map<string, number> };
function Ranking({
  type,
  months,
  data,
  palette,
  browse,
  short,
}: {
  type: Breakdown;
  months: string[];
  data: ReportData;
  palette: Map<string, string>;
  browse: Browse;
  short: boolean;
}) {
  const [expanded, expand] = useState(false);
  const [chosen, choose] = useState<string>();
  const groups = new Map<string, Rank>();
  for (const g of data.groups) {
    if (type !== g.type || !months.includes(g.month)) continue;
    const item = groups.get(g.name) ?? {
      name: g.name,
      value: 0,
      values: new Map<string, number>(),
    };
    item.value += g.value;
    item.values.set(g.month, (item.values.get(g.month) ?? 0) + g.value);
    groups.set(g.name, item);
  }
  const rows = [...groups.values()].sort(
    (a, b) => b.value - a.value || a.name.localeCompare(b.name),
  );
  const peak = rows.reduce((n, r) => Math.max(n, Math.abs(r.value)), 1);
  const title =
    type === "Category"
      ? "Spending by category"
      : type === "Merchant"
        ? "Spending by merchant"
        : "Income sources";
  const limit = short ? 5 : 8;
  const selected = chosen ? groups.get(chosen) : undefined;
  const monthPeak = selected
    ? Math.max(1, ...Array.from(selected.values.values(), Math.abs))
    : 1;
  return (
    <section className="rankCard">
      <header>
        <h2>{title}</h2>
        <small>{rows.length}</small>
      </header>
      {!rows.length && <p>No visible entries in this period.</p>}
      {rows.slice(0, expanded ? undefined : limit).map((r) => {
        const color =
          type === "Category"
            ? (palette.get(r.name) ?? "#78879d")
            : type === "Merchant"
              ? "#5686e4"
              : "#1c9c85";
        return (
          <button
            className="rankLine"
            key={r.name}
            onClick={() => {
              if (r.values.size === 1)
                browse([...r.values.keys()][0], { type, name: r.name });
              else choose(r.name);
            }}
          >
            <span>
              {r.name}
              {type === "Merchant" && r.values.size >= 3 && (
                <small> · {r.values.size} months</small>
              )}
            </span>
            <b>{money(r.value)}</b>
            <ChevronRight />
            <span className="rankTrack">
              <i
                style={{
                  width: (Math.abs(r.value) / peak) * 100 + "%",
                  background: r.value < 0 ? "var(--expense-credit)" : color,
                }}
              />
            </span>
          </button>
        );
      })}
      {rows.length > limit && (
        <button className="link" onClick={() => expand(!expanded)}>
          {expanded ? "Show less" : "View all " + rows.length}
        </button>
      )}
      {selected && (
        <Modal title={selected.name} close={() => choose(undefined)}>
          <div className="stack">
            <p>Select a month to view its transactions.</p>
            {[...selected.values]
              .sort(([a], [b]) => b.localeCompare(a))
              .map(([m, value]) => (
                <button
                  className="rankLine"
                  key={m}
                  onClick={() => browse(m, { type, name: selected.name })}
                >
                  {label(m)}
                  <b>{money(value)}</b>
                  <ChevronRight />
                  <span className="rankTrack">
                    <i
                      style={{
                        width: (100 * Math.abs(value)) / monthPeak + "%",
                        background:
                          type === "Category"
                            ? (palette.get(selected.name) ?? "var(--blue)")
                            : "var(--blue)",
                      }}
                    />
                  </span>
                </button>
              ))}
          </div>
        </Modal>
      )}
    </section>
  );
}

export function FinancialReports({
  month,
  account,
  reports,
  revision,
  browse,
  openReports,
  palette,
}: Props) {
  const [length, setLength] = useState(6);
  const [result, setResult] = useState<{ url: string; data: ReportData }>();
  const [error, fail] = useState("");
  const [retry, reload] = useState(0);
  const url =
    "/statements?report=1&month=" +
    month +
    "&scope=" +
    encodeURIComponent(account);
  useEffect(() => {
    let active = true;
    let request = 0;
    const load = async () => {
      if (document.hidden) return;
      const seq = ++request;
      try {
        const data = await apiRequest<ReportData>(url, { cache: "no-store" });
        if (active && seq === request) {
          setResult({ url, data });
          fail("");
        }
      } catch {
        if (active && seq === request) {
          fail(url);
          setResult(undefined);
        }
      }
    };
    void load();
    const timer = setInterval(load, 30000);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("focus", load);
    };
  }, [url, revision, retry]);
  if (error === url)
    return (
      <p role="alert">
        Couldn’t load reports.{" "}
        <button className="link" onClick={() => reload(retry + 1)}>
          Retry
        </button>
      </p>
    );
  if (result?.url !== url) return <p role="status">Loading report…</p>;
  const data = result.data;
  const months = periodMonths(month, reports ? length : 1);
  const flow = periodMonths(month, reports ? length : 6);
  const period = reports
    ? label(months[0]) + " – " + label(month)
    : label(month);
  const totals = summarize(data, months);
  const prior = summarize(
    data,
    months.map((m) => shiftMonth(m, -12)),
  );
  const cards = [
    { title: "Income", value: money(totals.income), Icon: TrendingUp },
    { title: "Spending", value: money(totals.spending), Icon: TrendingDown },
    { title: "Net savings", value: money(totals.net), Icon: Wallet },
    { title: "Savings rate", value: percent(totals.rate), Icon: Percent },
  ];
  const rankProps = { months, data, palette, browse, short: !reports };
  return (
    <div className="moneyReport">
      <div className="reportRange">
        <b>{period}</b>
        {reports ? (
          <div className="rangeSwitch">
            {[3, 6, 12].map((n) => (
              <button
                key={n}
                aria-pressed={length === n}
                onClick={() => setLength(n)}
              >
                {n} months
              </button>
            ))}
          </div>
        ) : (
          <button className="link" onClick={openReports}>
            <ChartColumn />
            View reports <ArrowRight />
          </button>
        )}
      </div>
      <div className="kpiGrid">
        {cards.map(({ title, value, Icon }) => (
          <section key={title}>
            <small>
              <Icon />
              {title}
            </small>
            <strong>{totals.recorded ? value : "—"}</strong>
          </section>
        ))}
      </div>
      <small>
        CAD · Refunds reduce spending. Transfers and unclassified credits are
        excluded.{!totals.income && " Savings rate needs income."}
      </small>
      {data.limited && (
        <p className="reportNote">
          The summary includes totals-only accounts. Their transactions,
          merchants and categories stay private.
        </p>
      )}
      {totals.credits > 0 && (
        <p className="reportNote">
          {money(totals.credits)} in credits awaiting classification.{" "}
          {!reports && (
            <button
              className="link"
              onClick={() => browse(month, undefined, "Credit")}
            >
              Review credits
            </button>
          )}
        </p>
      )}
      {!totals.recorded && (
        <p>
          No transactions recorded for {period}. Choose another month, import a
          statement or add a transaction.
        </p>
      )}
      <CashFlow
        key={url + flow.length}
        months={flow}
        data={data}
        browse={browse}
      />
      {reports && (
        <section className="comparisons">
          <header>
            <h2>Period comparison</h2>
            <small>
              {totals.recorded} of {length} months recorded
            </small>
          </header>
          <p>
            Average spending per recorded month{" "}
            <b>{totals.average === null ? "—" : money(totals.average)}</b>
          </p>
          {prior.recorded === length && totals.recorded === length ? (
            <div className="comparisonGrid">
              <small>CAD</small>
              <small>Selected period</small>
              <small>One year earlier</small>
              <span>Income</span>
              <b>{money(totals.income)}</b>
              <b>{money(prior.income)}</b>
              <span>Spending</span>
              <b>{money(totals.spending)}</b>
              <b>{money(prior.spending)}</b>
              <span>Net savings</span>
              <b>{money(totals.net)}</b>
              <b>{money(prior.net)}</b>
              <span>Savings rate</span>
              <b>{percent(totals.rate)}</b>
              <b>{percent(prior.rate)}</b>
            </div>
          ) : (
            <small>
              Year-over-year comparison needs records for each month in both
              periods.
            </small>
          )}
        </section>
      )}
      <div className="reportColumns">
        <Ranking type="Category" {...rankProps} />
        <Ranking type="Merchant" {...rankProps} />
        <Ranking type="Income source" {...rankProps} />
        <section className="savingsHistory">
          <header>
            <h2>Savings by month</h2>
          </header>
          {[...flow].reverse().map((m) => {
            const s = summarize(data, [m]);
            return (
              <button
                key={m}
                className="financeRow"
                disabled={!s.recorded}
                onClick={() => browse(m)}
              >
                <span>{label(m)}</span>
                <small>{percent(s.rate)}</small>
                <b className={s.net < 0 ? "expense-debit" : "expense-credit"}>
                  {s.recorded ? money(s.net) : "—"}
                </b>
                <ChevronRight />
              </button>
            );
          })}
        </section>
      </div>
    </div>
  );
}
