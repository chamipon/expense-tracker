import { ChevronLeft, ChevronRight } from "lucide-react";
import { today } from "@/lib/ledger";

export function MonthPager({
  value,
  dates,
  pending,
  onChange,
}: {
  value: string;
  dates: string[];
  pending?: Map<string, number>;
  onChange: (month: string) => void;
}) {
  const current = today().slice(0, 7);
  const months = new Set([current, value, ...dates.map((d) => d.slice(0, 7))]);
  function step(offset: number) {
    const date = new Date(value + "-01T12:00");
    date.setMonth(date.getMonth() + offset);
    onChange(today(date).slice(0, 7));
  }
  return (
    <div className="monthPager">
      <button aria-label="Previous month" onClick={() => step(-1)}>
        <ChevronLeft />
      </button>
      <select
        aria-label="Month filter"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {[...months]
          .sort()
          .reverse()
          .map((month) => {
            const count = pending?.get(month);
            return (
              <option key={month} value={month}>
                {new Date(month + "-01T12:00").toLocaleDateString("en-CA", {
                  month: "long",
                  year: "numeric",
                })}
                {count && month !== value ? " · " + count + " pending" : ""}
              </option>
            );
          })}
      </select>
      <button aria-label="Next month" onClick={() => step(1)}>
        <ChevronRight />
      </button>
    </div>
  );
}
