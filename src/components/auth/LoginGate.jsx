"use client";

import { useEffect } from "react";
import { useTransitionRouter as useRouter } from "@/components/transition/PageTransition";
import LoginForm from "./LoginForm";
import { supabase, supabaseConfigError } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { describeError } from "@/lib/errors";
import { submitAccessRequest } from "@/lib/access";

/**
 * The login form, wired to Supabase Auth.
 *
 * Signing in is the same three-state resolution the app uses (AuthContext):
 * staff go to the dashboard, an account with no staff row goes to the waiting
 * screen inside it, and anything else stays here with a reason.
 */
export default function LoginGate() {
  const router = useRouter();
  const { user, pending, restoring, resolveSession } = useAuth();

  // Already signed in (a restored session, or the sign-in below finishing).
  useEffect(() => {
    if (!restoring && (user || pending)) router.replace("/dashboard");
  }, [restoring, user, pending, router]);

  async function signIn({ email, password }) {
    if (supabaseConfigError) {
      throw new Error(`This site is missing its server settings (${supabaseConfigError}).`);
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (/invalid login credentials/i.test(error.message)) {
        throw new Error("That email and password don't match an account. Check them and try again.");
      }
      if (/email not confirmed/i.test(error.message)) {
        throw new Error("Confirm your email address first — the link is in your inbox.");
      }
      throw new Error(describeError(error, { message: error.message }).message);
    }
    // Activity log entry. Best effort: a failed log must not keep anyone out.
    // A Postgrest builder is a thenable without .catch(), hence then(ok, fail).
    supabase.rpc("log_sign_in").then(() => {}, () => {});
    await resolveSession(data.session);
  }

  /**
   * Asking for an account — the app's RegisterScreen. The request goes in
   * FIRST and needs no token; then the Auth account is made. Email
   * confirmation is on for this project, so `signUp` usually returns no
   * session and the person is told to confirm and wait ("waiting"). With
   * confirmation off a session comes back and the waiting screen opens.
   */
  async function register({ name, email, phone, password }) {
    if (supabaseConfigError) {
      throw new Error(`This site is missing its server settings (${supabaseConfigError}).`);
    }
    try {
      await submitAccessRequest({ name, email, phone });
    } catch (e) {
      throw new Error(describeError(e, { message: "Could not send the request. Try again in a moment." }).message);
    }
    const { data, error } = await supabase.auth.signUp({
      email,
      // Trimmed to match the sign-in form, so the chosen password always works.
      password,
      // Carried on the Auth user so the waiting screen can pre-fill the request.
      options: { data: { full_name: name, phone } },
    });
    if (error) {
      const msg = (error.message || "").toLowerCase();
      if (msg.includes("already registered") || msg.includes("already been registered")) {
        throw new Error("An account already uses that email. Try signing in instead.");
      }
      if (msg.includes("rate") || msg.includes("too many")) {
        throw new Error("Too many attempts. Wait a minute and try again.");
      }
      throw new Error(describeError(error, { message: error.message }).message);
    }
    if (data?.session) {
      await resolveSession(data.session);
      return "signed-in";
    }
    return "waiting";
  }

  return <LoginForm onSignIn={signIn} onRegister={register} />;
}
