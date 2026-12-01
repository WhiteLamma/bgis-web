"use client";

import { useEffect, useState } from "react";

/**
 * Today's date in the landing page's masthead. The whole system is about one
 * day's registers, so the page says which day it is — read on the visitor's
 * device after load, so the server's clock and time zone never show.
 */
export default function HeroToday() {
  const [today, setToday] = useState(null);

  useEffect(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    setToday({
      iso: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      text: now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }),
    });
  }, []);

  return (
    <p className="hero-today" aria-live="off">
      {today && <time dateTime={today.iso}>{today.text}</time>}
    </p>
  );
}
