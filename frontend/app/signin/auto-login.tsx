"use client";

import { useEffect, useRef } from "react";

// Use the same server action as the manual retry. Avoid a redirect loop if
// cookies are blocked or the browser goes back to the sign-in page.
export default function AutoLogin() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem("hearth:signed-out")) return;
      const key = "hearth:login-attempt";
      if (Date.now() - Number(sessionStorage.getItem(key)) < 60000) return;
      sessionStorage.setItem(key, String(Date.now()));
      marker.current?.closest("form")?.requestSubmit();
    } catch {
      // Private browsers may disable storage. The button remains usable.
    }
  }, []);
  return <span ref={marker} hidden />;
}
