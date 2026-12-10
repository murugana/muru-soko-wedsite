"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { resetNotifyBanner } from "./NotifyBanner";

type Status = { kind: "idle" } | { kind: "submitting" } | { kind: "error"; message: string };

/** Last name + last 4 digits of phone → POST /api/auth/login, then home (or `next`, e.g. a treasure hunt code). */
export function LoginForm({ helpText, next }: { helpText?: string; next?: string }) {
  const router = useRouter();
  const [lastName, setLastName] = useState("");
  const [phoneLast4, setPhoneLast4] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // Until hydrated, a submit would fall back to a native GET (leaking the digits into the URL).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const [fieldErrors, setFieldErrors] = useState<{ lastName?: string; phoneLast4?: string }>({});

  function validate() {
    const errors: typeof fieldErrors = {};
    if (!lastName.trim()) errors.lastName = "Please enter your last name.";
    if (!/^\d{4}$/.test(phoneLast4)) errors.phoneLast4 = "Please enter exactly 4 digits.";
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status.kind === "submitting") return;
    if (!validate()) {
      setStatus({ kind: "idle" });
      return;
    }
    setStatus({ kind: "submitting" });
    let res: Response;
    try {
      res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lastName: lastName.trim(), phoneLast4 }),
      });
    } catch {
      setStatus({ kind: "error", message: "We couldn't reach the server. Please check your connection and try again." });
      return;
    }
    if (res.ok) {
      resetNotifyBanner(); // a fresh login asks about notifications again
      router.replace(next ?? "/");
      router.refresh();
      return;
    }
    const message =
      res.status === 401
        ? "We couldn't find a guest with that last name and phone number. Please check and try again."
        : res.status === 429
          ? "Too many attempts. Please wait a few minutes before trying again."
          : res.status === 400
            ? "Please check your last name and the last 4 digits of your phone."
            : "Something went wrong on our side. Please try again in a moment.";
    setStatus({ kind: "error", message });
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={onSubmit} method="post" noValidate className="grid gap-5" aria-describedby={status.kind === "error" ? "login-error" : undefined}>
      <label className="field">
        <span>Last name</span>
        <input
          className="input"
          name="lastName"
          type="text"
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
          aria-invalid={fieldErrors.lastName ? true : undefined}
          aria-describedby={fieldErrors.lastName ? "lastName-error" : undefined}
          required
        />
        {fieldErrors.lastName ? (
          <span id="lastName-error" className="error-text">
            {fieldErrors.lastName}
          </span>
        ) : null}
      </label>
      <label className="field">
        <span>Last 4 digits of your phone</span>
        <input
          className="input tracking-[0.5em] tabular-nums"
          name="phoneLast4"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={phoneLast4}
          // No maxLength: it would truncate a pasted full number to its FIRST 4 characters.
          // Keep the LAST 4 digits so pasting "+1 (206) 555-1234" yields "1234".
          onChange={(e) => setPhoneLast4(e.target.value.replace(/\D/g, "").slice(-4))}
          aria-invalid={fieldErrors.phoneLast4 ? true : undefined}
          aria-describedby={fieldErrors.phoneLast4 ? "phoneLast4-error" : undefined}
          required
        />
        {fieldErrors.phoneLast4 ? (
          <span id="phoneLast4-error" className="error-text">
            {fieldErrors.phoneLast4}
          </span>
        ) : null}
      </label>
      {status.kind === "error" ? (
        <p id="login-error" role="alert" className="error-text text-center">
          {status.message}
        </p>
      ) : null}
      <button type="submit" className="btn btn-gold mt-1 w-full" disabled={submitting || !hydrated}>
        {submitting ? "Opening the doors…" : "Enter"}
      </button>
      {helpText ? <p className="text-center text-sm text-ink-soft italic">{helpText}</p> : null}
    </form>
  );
}
