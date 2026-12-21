"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import type { User } from "@/lib/api";

const Account = createContext<User | null>(null);
export const useAccount = () => useContext(Account);

export function AccountProvider({
  member,
  children,
}: {
  member: User;
  children: React.ReactNode;
}) {
  useEffect(() => {
    // Auth.js refreshes the session cookie when its session endpoint is read.
    const refresh = () => {
      if (!document.hidden)
        void fetch("/api/auth/session", { cache: "no-store" })
          .then(async (r) => {
            if (r.ok && !(await r.json())?.user)
              location.replace("/signin?signedOut=1");
          })
          .catch(() => {});
    };
    try {
      localStorage.removeItem("hearth:signed-out");
      sessionStorage.removeItem("hearth:login-attempt");
    } catch {
      /* Storage is optional. */
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 24 * 60 * 60 * 1000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return <Account.Provider value={member}>{children}</Account.Provider>;
}

export function Avatar({ member }: { member: User }) {
  const [failed, setFailed] = useState("");
  const initials = member.name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <span className="portrait" aria-hidden="true">
      {member.image && failed !== member.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={member.image}
          referrerPolicy="no-referrer"
          alt=""
          width="34"
          height="34"
          onError={() => setFailed(member.image!)}
        />
      ) : (
        initials
      )}
    </span>
  );
}

export function AccountButton({ member }: { member: User }) {
  return (
    <details
      className="account"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.open = false;
      }}
    >
      <summary aria-label={"Account for " + member.name} title={member.name}>
        <Avatar member={member} />
      </summary>
      <div>
        <b>{member.name}</b>
        <small>Signed in with Google</small>
        <button
          className="secondary"
          onClick={() => {
            try {
              localStorage.setItem("hearth:signed-out", "1");
            } catch {
              /* Storage is optional. */
            }
            void signOut({ redirectTo: "/signin?signedOut=1" });
          }}
        >
          Sign out
        </button>
      </div>
    </details>
  );
}
