import { useState, useMemo } from "react";
import { FileSpreadsheet } from "lucide-react";
import { money } from "@/lib/ledger";
import {
  guess,
  mapped,
  privateLabel,
  unseen,
  ruleFor,
  type Inbox,
  type Mapping,
  type Change,
} from "@/lib/imports";
import { Modal } from "./forms";

export type Commit = (change: Change) => Promise<boolean>;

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
  const saved = box.accounts.find((a) => a.id === account);
  const [name, setName] = useState(saved?.name || "");
  const [file, setFile] = useState("");
  const [raw, setRaw] = useState("");
  const [problem, setProblem] = useState("");
  const [map, setMap] = useState<Mapping>(saved?.mapping || guess(""));
  const set = (patch: Partial<Mapping>) => setMap({ ...map, ...patch });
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
  const fresh = useMemo(
    () => unseen(lines, box.rows, account),
    [lines, box.rows, account],
  );
  const exclusions = fresh.filter(
    (l) => ruleFor(l, box.rules)?.action === "exclude",
  ).length;
  const signature = map.header ? labels.map(privateLabel) : [];
  const different =
    saved && JSON.stringify(signature) !== JSON.stringify(saved.mapping.labels);
  const field = (
    key: "date" | "description" | "amount" | "credit",
    title: string,
  ) => (
    <label>
      {title}
      <select
        value={map[key]}
        onChange={(e) => set({ [key]: Number(e.target.value) })}
      >
        <option value={-1}>Choose column</option>
        {labels.map((label, i) => (
          <option key={i} value={i}>
            {i + 1} · {label || "Unnamed"}{" "}
            {result.sample[i]
              ? " — " + privateLabel(result.sample[i]).slice(0, 36)
              : ""}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Modal title="Import statement" close={close}>
      <form
        className="uploadCsv"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !issue &&
            lines.length &&
            (await commit({
              account: {
                id: account,
                name: name.trim(),
                mapping: { ...map, labels: signature },
              },
              lines,
            }))
          )
            close();
        }}
      >
        <label>
          Statement account
          <select
            value={account}
            onChange={(e) => {
              const a = box.accounts.find((a) => a.id === e.target.value);
              setAccount(e.target.value);
              setName(a?.name || "");
              setMap(a?.mapping || guess(""));
              setRaw("");
              setFile("");
              setProblem("");
            }}
          >
            <option value="">New account</option>
            {box.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Account nickname
          <input
            required
            placeholder="Everyday Visa"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="csvFile">
          <FileSpreadsheet />
          {file || "Choose a CSV file"}
          <input
            key={account}
            type="file"
            accept=".csv,.tsv,text/csv,text/tab-separated-values"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setRaw("");
              setFile(f.name);
              setProblem("");
              try {
                if (f.size > 4000000) throw Error("Use a CSV under 4 MB.");
                const text = await f.text();
                if (!text.trim() || text.includes("\0"))
                  throw Error("Choose a non-empty UTF-8 CSV file.");
                setMap(saved?.mapping || guess(text));
                setRaw(text);
              } catch (err) {
                setProblem((err as Error).message);
              }
            }}
          />
        </label>
        <small>
          CAD only · The file stays on this device. Mapped transactions and
          settings are saved privately under your profile. Use a nickname
          without account numbers.
        </small>
        {problem && <p className="error">{problem}</p>}
        {raw && (
          <>
            {saved && (
              <b>
                {different
                  ? "Headers changed. Check each column below."
                  : "Saved mapping applied"}
              </b>
            )}
            <div className="pair">
              <label>
                Separator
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
                Decimal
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
            <label className="checkLine">
              <input
                type="checkbox"
                checked={map.header}
                onChange={(e) => set({ header: e.target.checked })}
              />
              First row is a header
            </label>
            <div className="pair">
              {field("date", "Date")}
              <label>
                Date order
                <select
                  value={map.format}
                  onChange={(e) =>
                    set({ format: e.target.value as Mapping["format"] })
                  }
                >
                  <option value="ymd">YYYY-MM-DD</option>
                  <option value="mdy">MM/DD/YYYY</option>
                  <option value="dmy">DD/MM/YYYY</option>
                </select>
              </label>
            </div>
            {field("description", "Merchant or description")}
            <label>
              How are purchases shown?
              <select
                value={map.mode}
                onChange={(e) =>
                  set({ mode: e.target.value as Mapping["mode"] })
                }
              >
                <option value="negative">Negative amounts (−25.00)</option>
                <option value="positive">Positive amounts (+25.00)</option>
                <option value="columns">Separate debit and credit</option>
              </select>
            </label>
            <div className={map.mode === "columns" ? "pair" : ""}>
              {field("amount", map.mode === "columns" ? "Debit" : "Amount")}
              {map.mode === "columns" && field("credit", "Credit")}
            </div>
            {issue ? (
              <p className="error">{issue}</p>
            ) : (
              <>
                <div className="csvPreview">
                  <b>Preview · {lines.length} valid</b>
                  <small>
                    {lines.filter((l) => l.cents > 0).length} purchases ·{" "}
                    {lines.filter((l) => l.cents < 0).length} credits. Check the
                    signs before importing.
                  </small>
                  {lines.slice(0, 4).map((l, i) => (
                    <div className="line" key={i}>
                      <span>
                        {l.merchant}
                        <small>{l.date}</small>
                      </span>
                      <b>
                        {l.cents > 0 ? "Purchase" : "Credit"}{" "}
                        {money(Math.abs(l.cents))}
                      </b>
                    </div>
                  ))}
                  <small>
                    {lines.length - fresh.length} already imported ·{" "}
                    {exclusions} excluded by rules
                  </small>
                </div>
                {!!invalid.length && (
                  <label className="checkLine">
                    <input required type="checkbox" key={invalid.join(",")} />
                    Skip {invalid.length} invalid or zero rows (rows{" "}
                    {invalid.slice(0, 6).join(", ")}
                    {invalid.length > 6 ? "…" : ""}). Check date and amount
                    settings first.
                  </label>
                )}
                {different && (
                  <label className="checkLine">
                    <input type="checkbox" required />I checked the new mapping.
                  </label>
                )}
              </>
            )}
            <button
              className="primary"
              disabled={busy || !!issue || !lines.length || !name.trim()}
            >
              {busy
                ? "Saving…"
                : fresh.length
                  ? "Import " + fresh.length + " to inbox"
                  : "Save mapping"}
            </button>
          </>
        )}
      </form>
    </Modal>
  );
}
