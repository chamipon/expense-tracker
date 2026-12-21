import { useEffect, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { apiRequest, type Household, type User } from "@/lib/api";
import type { BalanceAlert } from "@/lib/api/types";
import { money, parseCents } from "@/lib/ledger";
import type { Save } from "./forms";

function message(event: BalanceAlert, people: User[]) {
  const name = people.find((p) => p._id === event.debtor)?.name || "A member";
  return (
    name +
    "’s balance reached " +
    money(event.amountCents) +
    ", above the " +
    money(event.thresholdCents) +
    " threshold."
  );
}
function permission() {
  return typeof Notification === "undefined"
    ? "unavailable"
    : Notification.permission;
}
export function AlertBell({
  home,
  people,
  open,
}: {
  home: Household;
  people: User[];
  open: () => void;
}) {
  const key = "notifications:" + home._id;
  const events = home.alerts?.events || [];
  const last = localStorage.getItem(key + ":read");
  const index = events.findIndex((e) => e.id === last);
  const count = index < 0 ? events.length : index;
  const newest = events[0];
  // Read and delivery cursors are per browser. Opening one inbox never
  // acknowledges an event on someone else's device.
  useEffect(() => {
    const alerts = home.alerts;
    if (!alerts || alerts.thresholdCents === null || !alerts.events.length)
      return;
    if (
      localStorage.getItem(key + ":enabled") !== "yes" ||
      permission() !== "granted"
    )
      return;
    const seen = localStorage.getItem(key + ":delivered");
    if (alerts.events[0].id === seen) return;
    const active = new Set(alerts.active);
    for (const event of alerts.events) {
      if (event.id === seen) break;
      if (!active.delete(event.debtor)) continue;
      try {
        const notification = new Notification(home.name + " · Balance alert", {
          body: message(event, people),
          tag: event.id,
          icon: "/hearth.svg",
        });
        notification.onclick = () => {
          window.focus();
          notification.close();
          open();
        };
      } catch {
        localStorage.removeItem(key + ":enabled");
        localStorage.setItem(key + ":unsupported", "yes");
        break;
      }
    }
    localStorage.setItem(key + ":delivered", alerts.events[0].id);
  }, [home, people, key, open]);
  return (
    <button
      className="alertBell"
      aria-label="Balance alerts"
      title={count ? message(newest, people) : "Balance alerts"}
      onClick={open}
    >
      {count ? <BellRing /> : <Bell />}
      {count > 0 && (
        <span
          role="status"
          aria-label={
            count + " unread balance alerts. " + message(newest, people)
          }
        >
          {count > 9 ? "9+" : count}
        </span>
      )}
    </button>
  );
}

export function Alerts({
  home,
  people,
  save,
  busy,
}: {
  home: Household;
  people: User[];
  save: Save;
  busy: boolean;
}) {
  const key = "notifications:" + home._id;
  const alerts = home.alerts;
  const [enabled, setEnabled] = useState(alerts?.thresholdCents != null);
  const [amount, setAmount] = useState(
    ((alerts?.thresholdCents ?? 10000) / 100).toFixed(2),
  );
  const [browser, setBrowser] = useState(
    localStorage.getItem(key + ":enabled") === "yes" &&
      permission() === "granted",
  );
  const [error, setError] = useState("");
  const unsupported =
    permission() === "unavailable" ||
    localStorage.getItem(key + ":unsupported") === "yes";
  const events = alerts?.events || [];
  const threshold = /^0+(\.0{0,2})?$/.test(amount)
    ? 0
    : parseCents(amount) || null;
  const newest = events[0]?.id;
  useEffect(() => {
    if (newest) localStorage.setItem(key + ":read", newest);
  }, [newest, key]);
  return (
    <>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (enabled && threshold === null) return;
          if (browser && enabled && permission() !== "granted") {
            try {
              if ((await Notification.requestPermission()) !== "granted")
                throw Error();
            } catch {
              setError(
                "Browser notifications are blocked. Allow them in your browser or save with in-app alerts only.",
              );
              setBrowser(false);
              return;
            }
          }
          save(async () => {
            const thresholdCents = enabled ? threshold : null;
            if (thresholdCents !== (alerts?.thresholdCents ?? null))
              await apiRequest("/households/" + home._id + "/alerts", {
                method: "PATCH",
                json: { thresholdCents },
              });
            localStorage.setItem(
              key + ":enabled",
              browser && enabled ? "yes" : "no",
            );
            localStorage.setItem(key + ":delivered", newest || "");
          }, "Alert settings saved");
        }}
      >
        <label className="toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Enable household balance alerts
        </label>
        <small>
          Everyone in the household gets an alert when someone owes more than
          the amount below.
        </small>
        {enabled && (
          <>
            <label>
              Alert when a member owes more than (CAD)
              <input
                required
                inputMode="decimal"
                value={amount}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            {threshold === null && (
              <small className="error">
                Enter zero or a positive amount with up to two decimal places.
              </small>
            )}
            <small>
              Saving checks current balances. Alerts repeat only after the
              balance drops to or below the threshold and rises above it again.
            </small>
            <div className="device">
              <b>This browser</b>
              <label className="toggle">
                <input
                  type="checkbox"
                  disabled={unsupported}
                  checked={browser}
                  onChange={(e) => {
                    setBrowser(e.target.checked);
                    setError("");
                  }}
                />
                Also show browser notifications
              </label>
              <small>
                {unsupported
                  ? "Browser notifications are unavailable here. Alerts still appear in Hearth."
                  : "Keep Hearth open to receive browser notifications. Each device opts in separately."}
              </small>
            </div>
            {error && <small className="error">{error}</small>}
          </>
        )}
        <button
          className="primary"
          disabled={busy || (enabled && threshold === null)}
        >
          Save alert settings
        </button>
      </form>
      <div className="inbox">
        <b>Recent household alerts</b>
        {!events.length && <p>No alerts yet.</p>}
        {events.slice(0, 10).map((event) => (
          <div key={event.id}>
            <p>{message(event, people)}</p>
            <small>
              {new Date(event.at).toLocaleString("en-CA", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </small>
          </div>
        ))}
      </div>
    </>
  );
}

export function AlertBanner({
  home,
  people,
  open,
}: {
  home: Household;
  people: User[];
  open: () => void;
}) {
  const latest = home.alerts?.events[0];
  if (
    !latest ||
    home.alerts?.thresholdCents === null ||
    localStorage.getItem("notifications:" + home._id + ":read") === latest.id
  )
    return null;
  return (
    <button className="alertBanner" onClick={open}>
      <BellRing />
      <span>{message(latest, people)}</span>
      <b>View alerts</b>
    </button>
  );
}
