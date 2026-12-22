import type { Expense, Schedule } from "./api/types";

export type Mapping = {
  header: boolean;
  delimiter: string;
  date: number;
  description: number;
  amount: number;
  credit: number;
  mode: "negative" | "positive" | "columns";
  format: "ymd" | "mdy" | "dmy";
  decimal: "." | ",";
  labels: string[];
};
export const accountTypes = ["Chequing", "Savings", "Credit card"] as const;
export const visibility = ["Private", "Shared totals", "Shared"] as const;
export type Account = {
  id: string;
  name: string;
  mapping?: Mapping;
  type?: (typeof accountTypes)[number];
  visibility?: (typeof visibility)[number];
};
export type Kind = "Expense" | "Income" | "Refund" | "Transfer" | "Credit";
export type Allocation = { category: string; cents: number };
export type FinanceRule = {
  match: string;
  incoming: boolean;
  kind: Kind;
  category: string;
};
export type FinanceChange =
  | {
      applyRule: string | null;
      incoming?: boolean;
      ids?: string[];
      before?: number;
    }
  | { settings: Required<Omit<Account, "mapping">> }
  | {
      transaction: Line & {
        id?: string;
        account: string;
        kind: Kind;
        allocations: Allocation[];
      };
      remember?: boolean;
      personal?: boolean;
    }
  | { pair: string; other: string }
  | { unpair: string }
  | { deleteManual: string }
  | { forget: string; incoming: boolean };
export type Line = { date: string; merchant: string; cents: number };
export const ruleBatchSize = 250;
export type RulePreview = {
  matches: (Line & {
    id: string;
    account: string;
    kind: Kind;
    category: string;
  })[];
  more: boolean;
  before?: number;
};
export type Row = Line & {
  kind?: Kind;
  allocations?: Allocation[];
  manual?: boolean;
  counterpart?: string;
  id: string;
  account: string;
  state: "pending" | "excluded" | "linked" | "posted" | "refund";
  expense?: string;
  shared?: number;
  version?: number;
  original?: number;
};
export type Rule = {
  match: string;
  action: "exclude" | "share" | "review" | "recurring";
  category: string;
  percent: number;
  title: string;
};
export type Inbox = {
  month?: string;
  months?: { account: string; month: string; pending: number }[];
  blocked?: string[];
  imported?: number;
  categories?: string[];
  financeRules?: FinanceRule[];
  revision: number;
  accounts: Account[];
  rows: Row[];
  rules: Rule[];
};
export type Decision = {
  id: string;
  action: "share" | "exclude" | "link" | "refund" | "undo";
  title?: string;
  category?: string;
  percent?: number;
  shared?: number;
  expense?: string;
  version?: number;
};
export type Change =
  | { finance: FinanceChange }
  | { account: Account; lines: Line[] }
  | { removeAccount: string }
  | { removeRule: string }
  | { decisions: Decision[]; rule?: Rule };
export const empty: Inbox = { revision: 0, accounts: [], rows: [], rules: [] };

export function parseCSV(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? "\n";
    if (quoted) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === delimiter || c === "\n") {
      row.push(field.trim());
      field = "";
      closed = false;
      if (row.length > 150)
        throw Error("Too many columns. Check the delimiter.");
      if (c === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !field.trim() && !closed) {
      quoted = true;
      field = "";
    } else if (closed && c.trim())
      throw Error("Unexpected text after a quoted field. Check the delimiter.");
    else field += c;
  }
  if (quoted) throw Error("A quoted field is missing its closing quote.");
  if (rows.length > 3001)
    throw Error("Please import up to 3,000 transactions at a time.");
  return rows;
}

export function guess(text: string): Mapping {
  const first = text
    .replace(/^\uFEFF/, "")
    .trimStart()
    .split(/\r?\n/, 1)[0];
  const delimiter = [",", ";", "\t"].sort(
    (a, b) => first.split(b).length - first.split(a).length,
  )[0];
  const labels = parseCSV(text, delimiter)[0] || [];
  const index = (pattern: RegExp) => labels.findIndex((s) => pattern.test(s));
  const debit = index(/debit|withdraw|money out/i),
    credit = index(/credit|deposit|money in/i);
  const columns = debit >= 0 && credit >= 0;
  const date = index(/date/i);
  return {
    delimiter,
    header: date >= 0,
    date,
    description: index(/description|merchant|payee|memo|details|narrative/i),
    amount: columns ? debit : index(/amount|value/i),
    credit,
    mode: columns ? "columns" : "negative",
    format: "ymd",
    decimal: ".",
    labels: [],
  };
}

export function day(value: string, format: Mapping["format"]) {
  const parts = value.split(/[./-]/);
  if (parts.length !== 3 || !parts.every((x) => /^\d+$/.test(x))) return "";
  const [y, m, d] =
    format === "ymd"
      ? parts
      : format === "mdy"
        ? [parts[2], parts[0], parts[1]]
        : [parts[2], parts[1], parts[0]];
  if (y.length !== 4 || +y < 1900 || m.length > 2 || d.length > 2) return "";
  const iso = [y, m.padStart(2, "0"), d.padStart(2, "0")].join("-");
  const date = new Date(iso + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === iso
    ? iso
    : "";
}

function amount(raw: string, decimal: Mapping["decimal"]) {
  let s = raw
    .replace(/[\s$]/g, "")
    .replace(/^CAD/i, "")
    .replace(/^\((.+)\)$/, "-$1");
  if (decimal === ",") s = s.replace(/[.,]/g, (c) => (c === "," ? "." : ","));
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return NaN;
  const n = Math.round(Number(s.replaceAll(",", "")) * 100);
  return Math.abs(n) <= 99999999999 ? n : NaN;
}

export function privateLabel(value: string) {
  return value.replace(/\b(?:\d[ -]?){8,}\b/g, "••••").trim();
}

export function mapped(text: string, m: Mapping) {
  const rows = parseCSV(text, m.delimiter);
  const labels =
    rows[0]?.map((s, i) => (m.header && s ? s : "Column " + (i + 1))) || [];
  const columns = [
    m.date,
    m.description,
    m.amount,
    ...(m.mode === "columns" ? [m.credit] : []),
  ];
  const lines: Line[] = [],
    invalid: number[] = [];
  const issue =
    rows.length - Number(m.header) > 3000
      ? "Import up to 3,000 transactions at a time."
      : !labels.length
        ? "Select a CSV file."
        : columns.some((i) => !labels[i])
          ? "Choose each required column."
          : new Set(columns).size !== columns.length
            ? "Choose different columns for each field."
            : "";
  if (!issue)
    rows.slice(+m.header).forEach((r, i) => {
      const date = day(r[m.date] || "", m.format),
        merchant = r[m.description]?.replace(/\s+/g, " ");
      const a = amount(r[m.amount] || "0", m.decimal),
        b = m.mode === "columns" ? amount(r[m.credit] || "0", m.decimal) : 0;
      const cents =
        m.mode === "columns"
          ? Math.abs(a) - Math.abs(b)
          : m.mode === "negative"
            ? -a
            : a;
      if (
        r.length !== labels.length ||
        !date ||
        !merchant ||
        merchant.length > 200 ||
        !cents ||
        (a && b)
      )
        invalid.push(i + 1 + Number(m.header));
      else lines.push({ date, merchant: privateLabel(merchant), cents });
    });
  return {
    labels,
    lines,
    invalid,
    issue,
    sample: rows[Number(m.header)] || [],
  };
}

export function merchantKey(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/#?\b\d{3,}\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function unseen(lines: Line[], rows: Row[], account: string) {
  // Compare multiplicities so two identical purchases in a single file survive.
  const key = (l: Line) =>
    JSON.stringify([
      l.date,
      l.merchant.toLowerCase().replace(/\s+/g, " "),
      l.cents,
    ]);
  const counts = new Map<string, number>();
  for (const row of rows)
    if (row.account === account)
      counts.set(key(row), (counts.get(key(row)) || 0) + 1);
  return lines.filter((l) => {
    const k = key(l),
      n = counts.get(k) || 0;
    if (!n) return true;
    counts.set(k, n - 1);
    return false;
  });
}
export function ruleFor(r: Line, rules: Rule[]) {
  const key = merchantKey(r.merchant);
  return rules.find((rule) => rule.match === key);
}
export function payment(r: Line) {
  return /\b(payment received|payment thank you|thank you payment|autopay payment|payment merci|transfer between accounts|credit card payment|online banking transfer)\b/i.test(
    merchantKey(r.merchant),
  );
}
export function suggestMatch(
  r: Line,
  entries: Expense[],
  schedules: Schedule[],
  blocked: Set<string>,
  owner: string,
  rule?: Rule,
) {
  const date = Date.parse(r.date);
  const names = [r.merchant, rule?.title || ""]
    .map(merchantKey)
    .filter(Boolean);
  const rank = (e: Expense, d: string) => {
    if (
      e.kind === "settlement" ||
      e.currency !== "CAD" ||
      e.payments.length !== 1 ||
      e.payments[0].userId !== owner ||
      e.amountCents !== r.cents ||
      blocked.has(e._id)
    )
      return 0;
    const delta = Math.abs(Date.parse(d.slice(0, 10)) - date) / 86400000;
    if (delta > 5) return 0;
    const key = merchantKey(e.description);
    const similarity = names.some(
      (n) =>
        key === n ||
        (Math.min(n.length, key.length) >= 4 &&
          (n.includes(key) || key.includes(n))),
    );
    return (similarity ? 20 : 0) + (e.scheduleId ? 3 : 0) + 6 - delta;
  };
  const options = entries
    .map((e) => ({ e, score: rank(e, e.expenseDate) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const upcoming = schedules.find(
    (s) => !s.paused && s.next && rank(s.template, s.next) > 0,
  );
  return { candidate: options[0]?.e, ambiguous: options.length > 1, upcoming };
}
