"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { changeOwnPassword, passwordProblem } from "@/lib/passwords";
import { describeError } from "@/lib/errors";
import { haptics } from "@/lib/haptics";
import { Icon, useFeedback } from "./ui";

/**
 * Change your own password while signed in — the app's Account → Change
 * password sheet. The current password is checked first (by signing in
 * again, the only proof Supabase offers), then the new one is set.
 */
export default function ChangePassword() {
  const { user } = useAuth();
  const feedback = useFeedback();
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (open && el && !el.open) el.showModal();
  }, [open]);

  const issue = pw.current ? passwordProblem(pw.next, pw.confirm) : "Enter your current password";

  function start() {
    setPw({ current: "", next: "", confirm: "" });
    setError("");
    setTried(false);
    setShow(false);
    setOpen(true);
  }

  async function submit(event) {
    event.preventDefault();
    setTried(true);
    if (issue || busy) return;
    setBusy(true);
    setError("");
    try {
      await changeOwnPassword(user.email, pw.current, pw.next);
      haptics.success();
      feedback.toast("Password changed · use it next time you sign in");
      ref.current.close();
    } catch (e) {
      setError(describeError(e, { message: "Your password was not changed. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (key, label, autoComplete, autoFocus) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="pw-field">
        <input
          className="input"
          type={show ? "text" : "password"}
          value={pw[key]}
          onChange={(e) => {
            setPw((p) => ({ ...p, [key]: e.target.value }));
            setError("");
          }}
          placeholder={key === "current" ? "Your password now" : "At least 8 characters"}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
        />
        <button type="button" className="pw-eye" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide passwords" : "Show passwords"}>
          <Icon name={show ? "eyeOff" : "eye"} size={20} />
        </button>
      </span>
    </label>
  );

  return (
    <section className="panel panel-pad">
      <h2 className="panel-title">Password</h2>
      <p className="panel-note">Change the password you sign in with, here and in the app.</p>
      <div style={{ marginTop: 12 }}>
        <button className="btn btn-ghost btn-sm" onClick={start}>Change password</button>
      </div>

      <dialog className="dlg" ref={ref} onClose={() => setOpen(false)} onClick={(e) => e.target === ref.current && !busy && ref.current.close()} aria-labelledby="change-pw-title">
        {open && (
          <form onSubmit={submit} noValidate>
            <div className="dlg-body">
              <h2 className="dlg-title" id="change-pw-title">Change password</h2>
              <p className="dlg-text">Other devices stay signed in until they next ask for the password.</p>
              {field("current", "Current password", "current-password", true)}
              {field("next", "New password", "new-password")}
              {field("confirm", "New password again", "new-password")}
              {(error || (tried && issue)) && <p role="alert" style={{ color: "var(--negative)", marginTop: 14 }}>{error || issue}</p>}
            </div>
            <div className="dlg-actions">
              <button type="button" className="btn btn-ghost" onClick={() => ref.current.close()} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
