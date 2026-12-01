"use client";

import { useEffect, useId, useRef, useState } from "react";
import { passwordProblem, redeemResetCode } from "@/lib/passwords";
import { describeError } from "@/lib/errors";

function Icon({ name }) {
  const paths = {
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 6 9 7 9-7" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
    eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M16 7l3 3M14 9l2 2" /></>,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>,
    phone: <><path d="M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5.5 5.5L16 13l5 1.5v3A2.5 2.5 0 0 1 18.5 20 15.5 15.5 0 0 1 4 5.5 2.5 2.5 0 0 1 6.5 3Z" /></>,
    check: <><path d="m5 12.5 4.5 4.5L19 7.5" /></>,
    hidden: <><path d="m3 3 18 18M10.6 5.1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3 3.9M6.5 6.5A21 21 0 0 0 2 12s3.5 7 10 7a12 12 0 0 0 5.5-1.5M10 10a3 3 0 0 0 4 4" /></>,
  };
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

/**
 * Layout and interactions only. The page supplies onSignIn and onRegister
 * (Supabase Auth in LoginGate); credentials are never stored by this component.
 *
 * Besides signing in, the one dialog holds the app's two other doors:
 *  - "Forgot password?": redeem the one-time code a coordinator issued
 *    (migration 036) with a password of your own;
 *  - "Request access": the app's Register screen. It creates an account that
 *    can read nothing (migration 012) and an access request a coordinator
 *    approves or turns down.
 */
export default function LoginForm({ onSignIn, onRegister }) {
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [help, setHelp] = useState(null);
  const dialog = useRef(null);
  const emailInput = useRef(null);
  const headingId = useId();

  // Shared by the two forms in the dialog.
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (help && !dialog.current?.open) dialog.current?.showModal();
    if (!help && dialog.current?.open) dialog.current.close();
  }, [help]);

  // The browser fires `close` a moment after .close(). If the dialog was
  // reopened in that moment (Cancel, then straight to another link), clearing
  // `help` then would leave an open, empty dialog.
  const onDialogClose = () => {
    if (!dialog.current?.open) setHelp(null);
  };

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    if (!onSignIn) {
      setError("Web sign-in is not available yet. Please continue using the BG-SAAR mobile app.");
      return;
    }
    const values = new FormData(event.currentTarget);
    setSubmitting(true);
    try {
      await onSignIn({ email: values.get("email").trim(), password: values.get("password").trim() });
    } catch (e) {
      // onSignIn throws errors already worded for the person at the keyboard.
      setError(e?.message || "Could not sign in. Please check your details and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function officeHelp(title, message) { setHelp({ kind: "info", title, message }); }

  function openForm(kind) {
    setFormError("");
    setTried(false);
    setHelp({ kind });
  }

  // ── Forgot password ──────────────────────────────────────────────────────
  const [reset, setReset] = useState({ email: "", code: "", next: "", confirm: "" });
  const resetIssue = !reset.email.trim()
    ? "Enter your school email"
    : reset.code.replace(/[^A-Za-z0-9]/g, "").length !== 8
      ? "The code is 8 letters and numbers, as your coordinator read it out"
      : passwordProblem(reset.next, reset.confirm);

  function openReset() {
    setReset({ email: emailInput.current?.value.trim() || "", code: "", next: "", confirm: "" });
    openForm("reset");
  }

  async function submitReset(event) {
    event.preventDefault();
    setTried(true);
    if (resetIssue || busy) return;
    setBusy(true);
    setFormError("");
    try {
      await redeemResetCode(reset.email, reset.code, reset.next);
      if (emailInput.current) emailInput.current.value = reset.email.trim();
      setHelp({ kind: "info", icon: "check", title: "Password changed", message: "Sign in with your new password. You have been signed out on every other device." });
    } catch (e) {
      setFormError(describeError(e, { message: "The password was not changed. Try again." }).message);
    } finally {
      setBusy(false);
    }
  }

  // ── Request access ───────────────────────────────────────────────────────
  const [join, setJoin] = useState({ name: "", email: "", phone: "", password: "" });
  const joinIssue = !join.name.trim()
    ? "Enter your full name"
    : !join.email.trim()
      ? "Enter your email address"
      // Deliberately loose: the confirmation email is the real check.
      : !/^\S+@\S+\.\S+$/.test(join.email.trim())
        ? "That email address looks incomplete"
        : join.password.trim().length < 8
          ? "Choose a password of at least 8 characters"
          : null;

  function openJoin() {
    setJoin({ name: "", email: emailInput.current?.value.trim() || "", phone: "", password: "" });
    openForm("join");
  }

  async function submitJoin(event) {
    event.preventDefault();
    setTried(true);
    if (joinIssue || busy) return;
    if (!onRegister) {
      setFormError("Requests are not available on this site yet. Please contact the school office.");
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      const outcome = await onRegister({ name: join.name.trim(), email: join.email.trim(), phone: join.phone.trim(), password: join.password.trim() });
      // "signed-in" means a session came straight back and the page is
      // already moving on to the waiting screen.
      if (outcome === "waiting") {
        setHelp({
          kind: "info",
          icon: "check",
          title: "Request sent",
          message: `The coordinators can see your request now. Open the confirmation link we sent to ${join.email.trim()} so you can sign in once one of them approves it.`,
        });
      }
    } catch (e) {
      setFormError(e?.message || "Could not send the request. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  const closeDialog = () => !busy && dialog.current?.close();

  return (
    <>
      <form className="login-form" onSubmit={submit}>
        {error && <div className="login-notice" role="alert">{error}</div>}
        <label className="login-label" htmlFor="login-email">Email</label>
        <div className="login-input-row">
          <Icon name="mail" />
          <input id="login-email" ref={emailInput} name="email" type="email" autoComplete="username" placeholder="you@bgis.org" spellCheck={false} autoCapitalize="none" required />
        </div>
        <label className="login-label login-password-label" htmlFor="login-password">Password</label>
        <div className="login-input-row">
          <Icon name="lock" />
          <input id="login-password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" placeholder="••••••••" required />
          <button className="password-toggle" type="button" onClick={() => setVisible((value) => !value)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}>
            <Icon name={visible ? "hidden" : "eye"} />
          </button>
        </div>
        <button type="button" className="forgot-password" onClick={openReset}>Forgot password?</button>
        <button type="submit" className="sign-in" disabled={submitting}>{submitting ? "Signing in…" : "Sign in"}</button>
        <p className="login-access">New here? <button type="button" onClick={openJoin}>Request access</button></p>
        <p className="login-office">Need help? <button type="button" onClick={() => officeHelp("Contact the school office", "Your school coordinator or administrator can help with your account, password and access.")}>Contact the school office</button></p>
      </form>
      <dialog className="office-dialog" ref={dialog} aria-labelledby={headingId} onClose={onDialogClose} onClick={(event) => { if (event.target === dialog.current) closeDialog(); }}>
        {help?.kind === "info" && <>
          <div className="office-dialog-icon"><Icon name={help.icon || "lock"} /></div>
          <h2 id={headingId}>{help.title}</h2>
          <p>{help.message}</p>
          <button className="sign-in" type="button" onClick={() => dialog.current.close()}>Okay</button>
        </>}

        {help?.kind === "reset" && (
          <form onSubmit={submitReset} noValidate>
            <div className="office-dialog-icon"><Icon name="key" /></div>
            <h2 id={headingId}>Set a new password</h2>
            <p>Ask a coordinator for a reset code. It works once, for 30 minutes.</p>
            <DialogField icon="mail" label="School email" type="email" autoComplete="username" value={reset.email} onChange={(v) => setReset((r) => ({ ...r, email: v }))} placeholder="you@bgis.org" />
            <DialogField icon="key" label="Reset code" value={reset.code} onChange={(v) => setReset((r) => ({ ...r, code: v.toUpperCase() }))} placeholder="ABCD-EFGH" autoComplete="one-time-code" maxLength={9} />
            <DialogField icon="lock" label="New password" type="password" autoComplete="new-password" value={reset.next} onChange={(v) => setReset((r) => ({ ...r, next: v }))} placeholder="At least 8 characters" />
            <DialogField icon="lock" label="Type it again" type="password" autoComplete="new-password" value={reset.confirm} onChange={(v) => setReset((r) => ({ ...r, confirm: v }))} placeholder="The same password" />
            {(formError || (tried && resetIssue)) && <div className="login-notice office-notice" role="alert">{formError || resetIssue}</div>}
            <button className="sign-in" type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
            <button className="office-cancel" type="button" onClick={closeDialog}>Cancel</button>
          </form>
        )}

        {help?.kind === "join" && (
          <form onSubmit={submitJoin} noValidate>
            <div className="office-dialog-icon"><Icon name="person" /></div>
            <h2 id={headingId}>Request access</h2>
            <p>A coordinator approves every account. Until then it can see nothing.</p>
            <DialogField icon="person" label="Full name" autoComplete="name" autoCapitalize="words" value={join.name} onChange={(v) => setJoin((j) => ({ ...j, name: v }))} placeholder="Krishna Saha Mt" />
            <DialogField icon="mail" label="Email" type="email" autoComplete="email" value={join.email} onChange={(v) => setJoin((j) => ({ ...j, email: v }))} placeholder="you@bgis.org" />
            <DialogField icon="phone" label="Phone (optional)" type="tel" autoComplete="tel" value={join.phone} onChange={(v) => setJoin((j) => ({ ...j, phone: v }))} placeholder="For duty reminders" />
            <DialogField icon="lock" label="Choose a password" type="password" autoComplete="new-password" value={join.password} onChange={(v) => setJoin((j) => ({ ...j, password: v }))} placeholder="At least 8 characters" />
            {(formError || (tried && joinIssue)) && <div className="login-notice office-notice" role="alert">{formError || joinIssue}</div>}
            <button className="sign-in" type="submit" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
            <button className="office-cancel" type="button" onClick={closeDialog}>Cancel</button>
          </form>
        )}
      </dialog>
    </>
  );
}

function DialogField({ icon, label, onChange, autoCapitalize = "none", ...props }) {
  const id = useId();
  return (
    <>
      <label className="login-label office-label" htmlFor={id}>{label}</label>
      <div className="login-input-row">
        <Icon name={icon} />
        <input id={id} {...props} autoCapitalize={autoCapitalize} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      </div>
    </>
  );
}
