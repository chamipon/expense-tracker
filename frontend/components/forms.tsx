import { useAccount } from "./account";
import type { CategoryIcon } from "@server/categoryIcons";
import {
  CategoryChips,
  IconPicker,
  saveCategoryIcon,
  withIcon,
} from "./category-icons";
import { useRef, useState, useEffect, type ReactNode } from "react";
import type { Schedule } from "@/lib/api/types";
import { Plus, X, Trash2, Copy, ArrowRight } from "lucide-react";
import {
  apiRequest,
  createExpense,
  updateExpense,
  deleteExpense,
  createHousehold,
  updateHousehold,
  createUser,
  updateUser,
  type Expense,
  type Household,
  type User,
} from "@/lib/api";
import {
  even,
  valid,
  money,
  parseCents,
  priorSplit,
  sharesFor,
  suggest,
  today,
  type Split,
  type Transfer,
} from "@/lib/ledger";

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLInputElement>("[data-focus]")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export type Save = (
  task: () => Promise<unknown>,
  message: string,
  expenseDate?: string,
) => void;
export type Common = {
  people: User[];
  home: Household;
  defaults: Split;
  categories: string[];
  save: Save;
  busy: boolean;
};
function Percentages({
  people,
  split,
  set,
  amount = 0,
}: {
  people: User[];
  split: Split;
  set: (s: Split) => void;
  amount?: number;
}) {
  const ok = valid(split);
  const shares = ok ? sharesFor(amount, "", split) : [];
  return (
    <div className="parts">
      {people.map(({ _id: id, name }, i) => (
        <div className="part" key={id}>
          <span>{name || "Member " + (i + 1)}</span>
          {amount > 0 && ok && (
            <small>
              {money(shares.find((s) => s.userId === id)!.owedCents)}
            </small>
          )}
          <input
            aria-label={(name || "Member " + (i + 1)) + " percentage"}
            type="number"
            inputMode="decimal"
            required
            min={0}
            max={100}
            step=".01"
            value={Number.isFinite(split[id]) ? split[id] : ""}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              const next = { ...split, [id]: n };
              if (people.length === 2 && n >= 0 && n <= 100)
                next[people[1 - i]._id] = Number((100 - n).toFixed(2));
              set(next);
            }}
          />
          %
        </div>
      ))}
      {!ok && <small className="error">Percentages must total 100%.</small>}
    </div>
  );
}

export function Settings({
  home,
  people,
  defaults,
  categories,
  save,
  busy,
  used,
}: { home: Household | null; used: Set<string> } & Omit<Common, "home">) {
  const account = useAccount();
  const [name, setName] = useState(home?.name || "Our home");
  const [rows, setRows] = useState<User[]>(
    people.length
      ? people
      : [
          { _id: "new0", name: "" },
          { _id: "new1", name: "" },
        ],
  );
  const [parts, setParts] = useState(
    people.length ? defaults : even(rows.map((p) => p._id)),
  );
  const [custom, setCustom] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [choices, setChoices] = useState(home?.categoryIcons ?? []);
  const [choosing, setChoosing] = useState("");
  const [error, setError] = useState("");
  function resize(next: User[]) {
    setRows(next);
    setParts(even(next.map((p) => p._id)));
  }
  const names = rows.map((p) => p.name.trim().toLowerCase());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (
          !name.trim() ||
          names.includes("") ||
          (!account && new Set(names).size !== names.length)
        )
          return setError(
            "Give the household and each member a name. Member names must be unique.",
          );
        if (!valid(parts)) return;
        save(
          async () => {
            const members = [];
            for (const p of rows) {
              const original = people.find((u) => u._id === p._id);
              const input = { name: p.name.trim() };
              const u = !original
                ? await createUser(input)
                : original.name !== input.name
                  ? await updateUser(p._id, input)
                  : original;
              members.push({ userId: u._id, percent: parts[p._id] });
            }
            const all = [...categories, ...extras];
            if (
              custom.trim() &&
              !all.some((c) => c.toLowerCase() === custom.trim().toLowerCase())
            )
              all.push(custom.trim());
            const data = {
              name: name.trim(),
              members,
              categories: all,
              categoryIcons: choices,
            };
            if (home) await updateHousehold(home._id, data);
            else {
              const created = await createHousehold(data);
              localStorage.setItem("home", created._id);
            }
          },
          home ? "Household saved" : "Your household is ready",
        );
      }}
    >
      <label>
        Household name
        <input
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="line">
        <b>Members</b>
        {!account && (
          <button
            type="button"
            className="link"
            onClick={() =>
              resize([...rows, { name: "", _id: "new" + Date.now() }])
            }
          >
            <Plus /> Add member
          </button>
        )}
      </div>
      {account ? (
        <small>Names and photos come from your Google accounts.</small>
      ) : (
        <div className="stack">
          {rows.map((p, i) => (
            <div className="line" key={p._id}>
              <input
                aria-label={"Member " + (i + 1)}
                required
                data-focus={i === 0 || undefined}
                maxLength={40}
                placeholder={i === 0 ? "Your name" : "Member name"}
                value={p.name}
                onChange={(e) =>
                  setRows(
                    rows.map((u) =>
                      u === p ? { ...p, name: e.target.value } : u,
                    ),
                  )
                }
              />
              {rows.length > 1 && !used.has(p._id) && (
                <button
                  type="button"
                  aria-label={"Remove member " + (i + 1)}
                  onClick={() => resize(rows.filter((u) => u !== p))}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {home && !account && (
        <small>
          Members with recorded activity stay in the household. Set their share
          to 0% to exclude them from new default splits.
        </small>
      )}
      <div className="line">
        <b>Default split</b>
        <button
          type="button"
          className="link"
          onClick={() => setParts(even(rows.map((p) => p._id)))}
        >
          Split equally
        </button>
      </div>
      <Percentages people={rows} split={parts} set={setParts} />
      {home && (
        <>
          <b>Categories</b>
          <CategoryChips
            categories={[...categories, ...extras]}
            choices={choices}
            choose={(c) => setChoosing(c === choosing ? "" : c)}
          />
          {choosing && (
            <>
              <b>Icon for {choosing}</b>
              <IconPicker
                value={
                  choices.find((item) => item.category === choosing)?.icon ??
                  "Tag"
                }
                onSelect={(icon) => {
                  setChoices(withIcon(choices, { category: choosing, icon }));
                  setChoosing("");
                }}
              />
            </>
          )}
          <div className="line">
            <input
              aria-label="New category"
              placeholder="New category"
              maxLength={100}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              disabled={
                !custom.trim() ||
                [...categories, ...extras].some(
                  (c) => c.toLowerCase() === custom.trim().toLowerCase(),
                )
              }
              onClick={() => {
                setExtras([...extras, custom.trim()]);
                setChoosing(custom.trim());
                setCustom("");
              }}
            >
              Add
            </button>
          </div>
        </>
      )}
      {error && <small className="error">{error}</small>}
      <button className="primary" disabled={busy || !valid(parts)}>
        {home ? "Save changes" : "Create household"}
        <ArrowRight />
      </button>
    </form>
  );
}

export function Editor({
  home,
  people,
  entries,
  defaults,
  categories,
  save,
  busy,
  entry,
  copy,
  duplicate,
  children,
  schedule,
  recurring,
}: {
  schedule?: Schedule;
  recurring?: boolean;
  entries: Expense[];
  entry?: Expense;
  copy?: boolean;
  duplicate: () => void;
  children?: ReactNode;
} & Common) {
  const ids = people.map((p) => p._id);
  const account = useAccount();
  const editing = entry && !copy && !schedule;
  const [frequency, setFrequency] = useState(
    schedule?.frequency || (recurring ? "Monthly" : ""),
  );
  const [until, setUntil] = useState(schedule?.until || "");
  const [title, setTitle] = useState(entry?.description || "");
  const [amount, setAmount] = useState(
    entry ? (entry.amountCents / 100).toFixed(2) : "",
  );
  const [date, setDate] = useState(
    schedule?.next || (editing ? entry.expenseDate.slice(0, 10) : today()),
  );
  const [payer, setPayer] = useState(
    entry?.payments[0].userId ||
      account?._id ||
      entries.find((e) => e.kind !== "settlement")?.payments[0].userId ||
      ids[0],
  );
  // Undefined follows the typed name. Null explicitly opens the custom field.
  const [choice, setChoice] = useState<string | null | undefined>(
    entry ? entry.category || "Other" : undefined,
  );
  const key = title.trim().toLowerCase();
  const category =
    choice === undefined
      ? entries.find((e) => e.description.trim().toLowerCase() === key)
          ?.category || ""
      : choice;
  const [custom, setCustom] = useState("");
  const [notes, setNotes] = useState(entry?.notes || "");
  const [split, setSplit] = useState(
    entry ? priorSplit(entry, ids, defaults) : defaults,
  );
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const suggestions = suggest(entries, title);
  const cents = parseCents(amount);
  function choose(e: Expense) {
    setTitle(e.description);
    setChoice(entry ? e.category || "Other" : undefined);
    setSplit(
      account && e.shares.length !== ids.length
        ? defaults
        : priorSplit(e, ids, defaults),
    );
    if (!account) setPayer(e.payments[0].userId);
    setOpen(false);
    input.current?.focus();
    input.current?.select();
  }
  const selected = category ?? custom.trim();
  const [customIcon, setCustomIcon] = useState<CategoryIcon>("Tag");
  const newCategory =
    category === null &&
    !categories.some((c) => c.toLowerCase() === selected.toLowerCase());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!cents || !title.trim() || !valid(split) || !selected || confirm)
          return;
        const data = {
          householdId: home._id,
          description: title.trim(),
          category:
            categories.find(
              (c) => c.toLowerCase() === selected.toLowerCase(),
            ) || selected,
          amountCents: cents,
          currency: "CAD" as const,
          splitMethod: "percentage" as const,
          notes: notes.trim(),
          expenseDate: date,
          payments: [{ userId: payer, amountCents: cents }],
          shares: sharesFor(cents, payer, split),
        };
        save(
          async () => {
            if (newCategory && customIcon !== "Tag") {
              await saveCategoryIcon(
                home,
                { category: selected, icon: customIcon },
                !!account,
              );
            }
            if (frequency) {
              return apiRequest(
                "/schedules/" + home._id + (schedule ? "/" + schedule._id : ""),
                {
                  method: schedule ? "PUT" : "POST",
                  json: {
                    template: data,
                    frequency,
                    until,
                    version: schedule?.version,
                  },
                },
              );
            }
            return editing
              ? updateExpense(entry._id, { ...data, version: entry.version })
              : createExpense({ ...data, createdBy: account?._id || payer });
          },
          frequency
            ? schedule
              ? "Schedule updated"
              : "Recurring expense scheduled"
            : editing
              ? "Expense updated"
              : "Expense added",
          frequency ? undefined : date,
        );
      }}
    >
      <div
        className="suggest"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <label>
          Expense name
          <input
            data-focus={!entry || undefined}
            autoComplete="off"
            maxLength={200}
            required
            placeholder="e.g. Sobeys"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(!entry)}
            onKeyDown={(e) => {
              if (
                open &&
                suggestions.length &&
                ["Enter", "ArrowDown"].includes(e.key)
              ) {
                e.preventDefault();
                if (e.key === "Enter") choose(suggestions[0]);
                else
                  e.currentTarget.parentElement?.nextElementSibling
                    ?.querySelector("button")
                    ?.focus();
              }
            }}
          />
        </label>
        {open && suggestions.length > 0 && (
          <div className="popup">
            <small>
              {title ? "Use previous split and category" : "Frequent expenses"}
            </small>
            {suggestions.map((s) => (
              <button
                type="button"
                key={s._id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
              >
                {s.description}
                <small>{s.category || "Other"}</small>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="pair">
        <label>
          Amount (CAD)
          <input
            ref={input}
            required
            data-focus={copy || undefined}
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          {frequency ? "Next payment" : "Date"}
          <input
            type="date"
            min={
              frequency
                ? schedule?.paused && schedule.next < today()
                  ? schedule.next
                  : today()
                : undefined
            }
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>
      {!editing && (
        <div className={frequency ? "pair" : ""}>
          <label>
            Repeat
            <select
              aria-label="Repeat"
              value={frequency}
              onChange={(e) => {
                setFrequency(e.target.value);
                if (e.target.value && date < today() && !schedule)
                  setDate(today());
              }}
            >
              {!schedule && !recurring && (
                <option value="">Does not repeat</option>
              )}
              {[
                "Daily",
                "Weekly",
                "Every two weeks",
                "Monthly",
                "Quarterly",
                "Yearly",
              ].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          {frequency && (
            <label>
              End date (optional)
              <input
                type="date"
                min={date}
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {frequency && (
        <small>
          {schedule?.paused ? "Paused until you resume. " : ""}Each due date
          adds an expense automatically. No money is transferred.
        </small>
      )}
      {editing && entry.scheduleId && (
        <small>
          Changes apply to this expense only. Manage future payments in
          Recurring.
        </small>
      )}
      {amount && !cents && (
        <small className="error">
          Enter a positive amount with up to two decimal places.
        </small>
      )}
      <div className="pair">
        <label>
          Paid by
          <select
            aria-label="Paid by"
            value={payer}
            onChange={(e) => setPayer(e.target.value)}
          >
            {people.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select
            aria-label="Category"
            required
            value={category ?? " "}
            onChange={(e) =>
              setChoice(e.target.value.trim() ? e.target.value : null)
            }
          >
            <option value="" disabled>
              Choose a category
            </option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
            <option value=" ">+ New category</option>
          </select>
        </label>
      </div>
      {category === null && (
        <label>
          New category
          <input
            required
            maxLength={100}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        </label>
      )}
      {newCategory && (
        <details>
          <summary>Category icon · {customIcon}</summary>
          <IconPicker value={customIcon} onSelect={setCustomIcon} />
        </details>
      )}
      <div className="line">
        <b>Split</b>
        <button
          type="button"
          className="link"
          onClick={() => setSplit(defaults)}
        >
          Default
        </button>
        <button
          type="button"
          className="link"
          onClick={() => setSplit(even(ids))}
        >
          Equal
        </button>
      </div>
      <Percentages
        people={people}
        split={split}
        set={setSplit}
        amount={cents}
      />
      <label>
        Notes (optional)
        <input
          maxLength={2000}
          placeholder="Add a note"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      {children}
      {!confirm && (
        <button
          className="primary"
          disabled={
            busy || !selected || !title.trim() || !cents || !valid(split)
          }
        >
          {schedule
            ? "Save schedule"
            : frequency
              ? "Schedule expense"
              : editing
                ? "Save changes"
                : "Add expense"}
        </button>
      )}
      {editing && (
        <div className="line">
          {confirm ? (
            <button type="button" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          ) : (
            <button type="button" onClick={duplicate}>
              <Copy /> Duplicate
            </button>
          )}
          <button
            type="button"
            className="error"
            disabled={busy}
            onClick={() =>
              confirm
                ? save(() => deleteExpense(entry._id), "Expense deleted")
                : setConfirm(true)
            }
          >
            <Trash2 />
            {confirm ? "Confirm deletion" : "Delete"}
          </button>
        </div>
      )}
    </form>
  );
}

export function Settle({
  transfer,
  home,
  people,
  save,
  busy,
}: Common & { transfer: Transfer }) {
  const { from, to, amount } = transfer;
  const [value, setValue] = useState((amount / 100).toFixed(2));
  const [date, setDate] = useState(today());
  const cents = parseCents(value);
  const name = (id: string) => people.find((p) => p._id === id)?.name;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!cents || cents > amount) return;
        save(
          () =>
            createExpense({
              householdId: home._id,
              kind: "settlement",
              description: "Repayment",
              payments: [{ userId: from, amountCents: cents }],
              shares: sharesFor(cents, from, { [from]: 0, [to]: 100 }),
              currency: "CAD",
              amountCents: cents,
              expenseDate: date,
              splitMethod: "percentage",
              createdBy: from,
            }),
          "Repayment recorded",
        );
      }}
    >
      <p>
        {name(from)} owes {name(to)} <b>{money(amount)}</b>.
      </p>
      <label>
        Amount repaid (CAD)
        <input
          data-focus
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <label>
        Date
        <input
          required
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <small>
        This records a payment you’ve already made. No money will be
        transferred.
      </small>
      <button className="primary" disabled={busy || !cents || cents > amount}>
        Record repayment
      </button>
    </form>
  );
}
