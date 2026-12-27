"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ShieldCheck } from "lucide-react";

export function AuthForm({ mode }: { mode: "register" | "login" }) {
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const registering = mode === "register";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      const response = await fetch(`/api/auth/${registering ? "register" : "login"}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "We could not complete that request.");
      if (registering) setMessage(result.message || "Your account was created.");
      const rawNext = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("next") : null;
      const safeNext = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.includes("\\") ? rawNext : "/account";
      router.replace(safeNext);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="auth-wrap container">
    <div className="auth-side"><span className="eyebrow">A marketplace for the way we live</span><h1>{registering ? <>Your next favourite<br />is right around here.</> : <>Welcome back<br />to ZELVANTA.</>}</h1><p>Find local sellers, thoughtfully made products and services worth knowing about. Shop confidently, all in one place.</p><div className="auth-points"><span><Check size={15} /> Browse without an account</span><span><Check size={15} /> Track your marketplace orders</span><span><Check size={15} /> Save products for later</span></div></div>
    <section className="auth-card"><span className="eyebrow">ZELVANTA account</span><h2>{registering ? "Create your account" : "Sign in"}</h2><p>{registering ? "Join the marketplace as a customer. You can apply to sell separately." : "Sign in to manage your orders, saved items and store."}</p>
      <form className="form-stack" onSubmit={submit}>
        {registering && <label className="field-label">Full name<input className="form-control" name="fullName" required minLength={2} maxLength={80} autoComplete="name" placeholder="Your name" /></label>}
        <label className="field-label">Email address<input className="form-control" type="email" name="email" required maxLength={254} autoComplete="email" placeholder="you@example.com" /></label>
        {registering && <label className="field-label">Phone number <span style={{ color: "#8290a0", fontWeight: 400 }}>(optional)</span><input className="form-control" type="tel" name="phone" maxLength={24} autoComplete="tel" placeholder="+256 …" /></label>}
        <label className="field-label">Password<input className="form-control" type="password" name="password" required minLength={registering ? 10 : 1} maxLength={200} autoComplete={registering ? "new-password" : "current-password"} placeholder={registering ? "At least 10 characters" : "Your password"} /></label>
        {error && <div className="form-message error" role="alert">{error}</div>}
        {message && <div className="form-message success" role="status">{message}</div>}
        <button className="button-primary" disabled={busy}>{busy ? "Please wait…" : registering ? "Create account" : "Sign in"}<ArrowRight size={15} /></button>
      </form>
      <div className="auth-switch">{registering ? <>Already a member? <Link href="/sign-in">Sign in</Link></> : <>New to ZELVANTA? <Link href="/register">Create an account</Link></>}</div>
      <div className="auth-switch"><ShieldCheck size={12} style={{ display: "inline", marginRight: 4, verticalAlign: "-2px" }} />Your password is protected using a slow one-way hash.</div>
    </section>
  </div>;
}
