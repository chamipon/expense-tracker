import { useMemo, useRef, useState, useEffect } from "react";
import {
  ArrowRight,
  Check,
  FileSpreadsheet,
  LockKeyhole,
  UploadCloud,
} from "lucide-react";
import { money, today } from "@/lib/ledger";
import { apiRequest } from "@/lib/api";
import { classify } from "@/lib/finance";
import {
  guess,
  accountTypes,
  mapped,
  privateLabel,
  ruleFor,
  type Inbox,
  type Mapping,
  type Change,
} from "@/lib/imports";
import { Modal } from "./forms";

export type Commit = (change: Change) => Promise<boolean>;
const steps = ["Statement", "Columns", "Preview"];
const pageSize = 8;

export function Upload({
  box,
  close,
  commit,
  busy,
  initial,
}: {
  box: Inbox;
  close: () => void;
  commit: Commit;
  busy: boolean;
  initial: string;
}) {
  const [account, setAccount] = useState(initial);
  const [type, setType] = useState<(typeof accountTypes)[number]>("Chequing");
  const [creating, setCreating] = useState(!box.accounts.length);
  const [previousId, setPreviousId] = useState(initial);
  const saved = box.accounts.find((a) => a.id === account);
  const [name, setName] = useState(saved?.name || "");
  const [file, setFile] = useState("");
  const [raw, setRaw] = useState("");
  const [problem, setProblem] = useState("");
  const [map, setMap] = useState<Mapping>(saved?.mapping || guess(""));
  const [step, setStep] = useState(0);
  const [page, setPage] = useState(0);
  const [drag, setDrag] = useState(false);
  const [reading, setReading] = useState(false);
  const [skip, setSkip] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [edited, setEdited] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const reader = useRef(0);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.parentElement?.scrollTo(0, 0);
  }, [step]);
  const set = (patch: Partial<Mapping>) => {
    setMap({ ...map, ...patch });
    setEdited(true);
    setConfirmed(false);
    setSkip(false);
    setPage(0);
  };
  const result = useMemo(() => {
    try {
      return mapped(raw, map);
    } catch (e) {
      return {
        labels: [],
        sample: [],
        lines: [],
        invalid: [],
        issue: (e as Error).message,
      };
    }
  }, [raw, map]);
  const { labels, lines, invalid, issue } = result;
  const [indices, setIndices] = useState<number[]>([]);
  const [checking, setChecking] = useState(false);
  const fresh = indices.map((i) => lines[i]).filter(Boolean);
  const signature = map.header ? labels.map(privateLabel) : [];
  const different =
    !!saved?.mapping &&
    JSON.stringify(signature) !== JSON.stringify(saved.mapping.labels);
  const ready = !!lines.length && !issue;
  const fast =
    saved &&
    saved.mapping?.header &&
    !different &&
    !edited &&
    ready &&
    !invalid.length;
  const exclusions = fresh.filter(
    (l) =>
      ruleFor(l, box.rules)?.action === "exclude" ||
      classify(l, box)?.kind === "Income",
  ).length;
  const duplicates = lines.length - fresh.length;
  const freshSet = new Set(fresh);
  const preview = lines.slice(page * pageSize, (page + 1) * pageSize);
  const accountIssue =
    name.trim() &&
    (privateLabel(name.trim()) !== name.trim() || /\d{8,}/.test(name))
      ? "Leave account numbers out of the name."
      : box.accounts.some(
            (a) =>
              a.id !== account &&
              a.name.toLowerCase() === name.trim().toLowerCase(),
          )
        ? "That account already exists. Choose “Use a saved account” to select it."
        : "";
  function resetMapping(text: string, existing?: Mapping) {
    let next = existing;
    if (!next) {
      try {
        next = guess(text);
      } catch {
        next = guess("");
      }
    }
    setMap(next);
    setPage(0);
    setSkip(false);
    setConfirmed(false);
    setEdited(false);
  }
  async function read(f: File) {
    const token = ++reader.current;
    setProblem("");
    setRaw("");
    setFile("");
    setReading(true);
    try {
      if (f.size > 4000000) throw Error("Choose a file up to 4 MB.");
      const text = await f.text();
      if (token !== reader.current) return;
      if (!text.trim() || text.includes("\0") || text.includes("\uFFFD"))
        throw Error("Choose a non-empty CSV saved as UTF-8.");
      setFile(f.name);
      setRaw(text);
      resetMapping(text, saved?.mapping);
    } catch (e) {
      if (token === reader.current) setProblem((e as Error).message);
    } finally {
      if (token === reader.current) setReading(false);
    }
  }
  const field = (
    key: "date" | "description" | "amount" | "credit",
    title: string,
  ) => (
    <div className="mapLine">
      <label htmlFor={"csv-" + key}>{title}</label>
      <select
        id={"csv-" + key}
        value={labels[map[key]] ? map[key] : -1}
        onChange={(e) => set({ [key]: Number(e.target.value) })}
      >
        <option value={-1}>Select column</option>
        {labels.map((label, i) => (
          <option key={i} value={i}>
            {i + 1} · {label}
            {!map.header && result.sample[i]
              ? " — " + privateLabel(result.sample[i]).slice(0, 35)
              : ""}
          </option>
        ))}
      </select>
      <span>
        {result.sample[map[key]]
          ? privateLabel(result.sample[map[key]]).slice(0, 70)
          : "—"}
      </span>
    </div>
  );
  const blocker =
    issue ||
    (!lines.length
      ? "No usable transactions found. Check the date format, amounts and file settings."
      : "");
  const disabled =
    checking ||
    busy ||
    reading ||
    (step === 0
      ? !raw || !name.trim() || !!accountIssue
      : !ready ||
        (step === 1 && different && !confirmed) ||
        (step === 2 && !!invalid.length && !skip));
  const next = step === 0 && !fast ? 1 : 2;
  return (
    <Modal title="Import statement" close={close}>
      <form
        className="uploadCsv"
        onSubmit={async (e) => {
          e.preventDefault();
          if (disabled) return;
          if (step < 2) {
            if (next === 2) {
              setChecking(true);
              try {
                setIndices(
                  await apiRequest<number[]>(
                    "/statements?preview=1&month=" +
                      (box.month || today().slice(0, 7)),
                    {
                      method: "POST",
                      json: {
                        revision: box.revision,
                        account: {
                          id: account,
                          name: name.trim(),
                          type: saved?.type ?? type,
                          mapping: { ...map, labels: signature },
                        },
                        lines,
                      },
                    },
                  ),
                );
              } catch (e) {
                window.alert(
                  e instanceof Error
                    ? e.message
                    : "Could not check for duplicates.",
                );
                return;
              } finally {
                setChecking(false);
              }
            }
            setStep(next);
            return;
          }
          if (
            await commit({
              account: {
                id: account,
                type: saved?.type ?? type,
                name: name.trim(),
                mapping: { ...map, labels: signature },
              },
              lines,
            })
          )
            close();
        }}
      >
        <ol className="csvSteps" aria-label="Import progress">
          {steps.map((label, i) => (
            <li
              key={label}
              aria-current={step === i ? "step" : undefined}
              className={step > i ? "done" : ""}
            >
              <span>{step > i ? <Check /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        <div className="csvBody" key={step}>
          <h3 ref={heading} tabIndex={-1}>
            {
              [
                creating
                  ? "Name your account and choose a file"
                  : "Choose your account and file",
                "Match your statement columns",
                "Check your transactions",
              ][step]
            }
          </h3>
          {step === 0 && (
            <>
              <div className="stack">
                {!creating ? (
                  <label>
                    Account
                    <select
                      disabled={reading}
                      value={account || "choose"}
                      onChange={(e) => {
                        const a = box.accounts.find(
                          (a) => a.id === e.target.value,
                        );
                        if (!a) setPreviousId(account);
                        setAccount(e.target.value);
                        setCreating(!a);
                        setName(a?.name || "");
                        resetMapping(raw, a?.mapping);
                      }}
                    >
                      <option value="choose" disabled>
                        Choose an account
                      </option>
                      {box.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                      <option value="">+ New account</option>
                    </select>
                  </label>
                ) : (
                  <>
                    <label>
                      Account name
                      <input
                        required
                        placeholder="Everyday Visa"
                        maxLength={60}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                    {!!box.accounts.length && (
                      <button
                        type="button"
                        className="link"
                        disabled={reading}
                        onClick={() => {
                          setCreating(false);
                          const previous = box.accounts.find(
                            (a) => a.id === previousId,
                          );
                          setAccount(previousId);
                          setName(previous?.name || "");
                          resetMapping(raw, previous?.mapping);
                        }}
                      >
                        Use a saved account
                      </button>
                    )}
                  </>
                )}
              </div>
              {creating && (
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
              )}
              {accountIssue && (
                <small className="error" role="alert">
                  {accountIssue}
                </small>
              )}
              <label
                className="csvDrop"
                data-drag={drag}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  if (e.dataTransfer.files[0])
                    void read(e.dataTransfer.files[0]);
                }}
              >
                {file ? <FileSpreadsheet /> : <UploadCloud />}
                <b>
                  {reading
                    ? "Reading statement…"
                    : file || "Drop your statement here"}
                </b>
                <small>
                  CSV or TSV · CAD · Up to 4 MB and 3,000 transactions
                </small>
                <span className="secondary">
                  {file ? "Change file" : "Choose file"}
                </span>
                <input
                  aria-label="Statement file"
                  type="file"
                  accept=".csv,.tsv,text/csv,text/tab-separated-values"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void read(f);
                  }}
                />
              </label>
              {problem && (
                <p role="alert" className="error">
                  {problem}
                </p>
              )}
              {fast && (
                <p className="csvNote">
                  Saved columns match this file. You can change them in the
                  preview.
                </p>
              )}
              <small className="csvPrivacy">
                <LockKeyhole />
                {saved?.visibility === "Shared"
                  ? "Your household can see every imported transaction on this account."
                  : saved?.visibility === "Shared totals"
                    ? "Your household can see monthly totals for this account."
                    : "Transactions are private in Finances. You choose which expenses to split."}
              </small>
            </>
          )}
          {step === 1 && (
            <>
              <p>
                Choose the column for each field. The example shows the first
                transaction in your file.
              </p>
              <div className="csvOptions">
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={map.header}
                    onChange={(e) => set({ header: e.target.checked })}
                  />
                  First row has column names
                </label>
                <details open={labels.length < 3 || undefined}>
                  <summary>File settings</summary>
                  <div className="csvPair">
                    <label>
                      Column separator
                      <select
                        value={map.delimiter}
                        onChange={(e) => set({ delimiter: e.target.value })}
                      >
                        <option value=",">Comma</option>
                        <option value=";">Semicolon</option>
                        <option value={"\t"}>Tab</option>
                      </select>
                    </label>
                    <label>
                      Number format
                      <select
                        value={map.decimal}
                        onChange={(e) =>
                          set({ decimal: e.target.value as Mapping["decimal"] })
                        }
                      >
                        <option value=".">1,234.56</option>
                        <option value=",">1.234,56</option>
                      </select>
                    </label>
                  </div>
                </details>
              </div>
              <div className="csvPair">
                <label>
                  Date format
                  <select
                    value={map.format}
                    onChange={(e) =>
                      set({ format: e.target.value as Mapping["format"] })
                    }
                  >
                    <option value="ymd">2026-03-25 · Year first</option>
                    <option value="mdy">03/25/2026 · Month first</option>
                    <option value="dmy">25/03/2026 · Day first</option>
                  </select>
                </label>
                <label>
                  How does your bank show purchases?
                  <select
                    value={map.mode}
                    onChange={(e) =>
                      set({ mode: e.target.value as Mapping["mode"] })
                    }
                  >
                    <option value="negative">−25.00 · Negative amounts</option>
                    <option value="positive">+25.00 · Positive amounts</option>
                    <option value="columns">
                      Separate debit and credit columns
                    </option>
                  </select>
                </label>
              </div>
              <div className="csvMap">
                <div className="mapLine mapHead">
                  <span>Hearth field</span>
                  <span>File column</span>
                  <span>Example</span>
                </div>
                {field("date", "Date")}
                {field("description", "Merchant")}
                {field("amount", map.mode === "columns" ? "Debit" : "Amount")}
                {map.mode === "columns" && field("credit", "Credit")}
              </div>
              {blocker ? (
                <p role="alert" className="error">
                  {blocker}
                </p>
              ) : (
                <small>
                  {lines.length} valid transactions · {invalid.length} unusable
                  rows
                </small>
              )}
              {different && (
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  The file headers changed. I checked the column choices.
                </label>
              )}
            </>
          )}
          {step === 2 && (
            <>
              <div className="csvSummary">
                <span>
                  {name} · {file}
                </span>
                <button
                  type="button"
                  className="link"
                  onClick={() => setStep(1)}
                >
                  Edit columns
                </button>
              </div>
              <div className="csvNumbers">
                {[
                  [fresh.length - exclusions, "Split inbox"],
                  [duplicates, "Duplicates skipped"],
                  [exclusions, "Finances only"],
                  [invalid.length, "Invalid rows"],
                ].map(([n, label]) => (
                  <div key={label}>
                    <b>{n}</b>
                    <small>{label}</small>
                  </div>
                ))}
              </div>
              <p>
                All new entries go to Finances. Review purchases and credits
                before splitting them.
              </p>
              <div className="csvTable">
                <div className="csvRow csvHead">
                  <span>Date</span>
                  <span>Merchant</span>
                  <span>Amount (CAD)</span>
                  <span>Destination</span>
                </div>
                {preview.map((l, i) => (
                  <div className="csvRow" key={page * pageSize + i}>
                    <span>{l.date}</span>
                    <b>{l.merchant}</b>
                    <span>
                      {money(Math.abs(l.cents))}
                      <small>{l.cents > 0 ? "Purchase" : "Credit"}</small>
                    </span>
                    <span>
                      {!freshSet.has(l)
                        ? "Skip duplicate"
                        : ruleFor(l, box.rules)?.action === "exclude" ||
                            classify(l, box)?.kind === "Income"
                          ? "Finances only"
                          : "Also in split inbox"}
                    </span>
                  </div>
                ))}
              </div>
              {lines.length > pageSize && (
                <div className="csvSummary">
                  <button
                    type="button"
                    className="link"
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <small>
                    {page * pageSize + 1}–{page * pageSize + preview.length} of{" "}
                    {lines.length}
                  </small>
                  <button
                    type="button"
                    className="link"
                    disabled={(page + 1) * pageSize >= lines.length}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
              {!!invalid.length && (
                <label className="checkLine">
                  <input
                    type="checkbox"
                    checked={skip}
                    onChange={(e) => setSkip(e.target.checked)}
                  />
                  Skip {invalid.length} invalid or zero-value rows (
                  {invalid.slice(0, 8).join(", ")}
                  {invalid.length > 8 ? "…" : ""})
                </label>
              )}
              {!fresh.length && (
                <p className="csvNote">
                  All valid transactions are already in this account. Only your
                  column settings will be saved.
                </p>
              )}
            </>
          )}
        </div>
        <footer>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              step === 0 ? close() : setStep(step === 2 && fast ? 0 : step - 1)
            }
          >
            {step === 0 ? "Cancel" : "Back"}
          </button>
          <button type="submit" className="primary" disabled={disabled}>
            {busy
              ? "Saving…"
              : step < 2
                ? next === 1
                  ? "Match columns"
                  : "Preview transactions"
                : fresh.length
                  ? "Import " +
                    fresh.length +
                    " transaction" +
                    (fresh.length === 1 ? "" : "s")
                  : "Save settings"}
            {step < 2 && <ArrowRight />}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
