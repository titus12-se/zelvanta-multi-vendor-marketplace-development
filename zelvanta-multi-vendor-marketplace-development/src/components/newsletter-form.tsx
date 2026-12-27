"use client";

import { useState, type FormEvent } from "react";

export function NewsletterForm() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get("email");
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/newsletter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not subscribe.");
      setMessage("You’re on the list. Thanks for joining us.");
      form.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not subscribe right now.");
    } finally {
      setBusy(false);
    }
  }
  return <div><form onSubmit={submit}><input name="email" type="email" required maxLength={254} placeholder="Your email address" aria-label="Your email address" /><button className="button-primary" disabled={busy}>{busy ? "Joining…" : "Join us"}</button></form>{message && <p className="form-message" role="status">{message}</p>}</div>;
}
