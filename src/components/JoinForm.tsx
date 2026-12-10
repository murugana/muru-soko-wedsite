"use client";

import { safeHuntPath } from "@/lib/hunt";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { UiCopy } from "@/lib/content";

type Copy = UiCopy["join"];
type Field = "code" | "firstName" | "lastName" | "phone" | "partyName";

/**
 * /join: sign-up code (prefilled from `?code=`) + first / last name + phone + a name for their new party →
 * POST /api/auth/join. On success they're logged in and go to the welcome questions (/welcome).
 */
export function JoinForm({ copy }: { copy: Copy }) {
  const router = useRouter();
  const [v, setV] = useState<Record<Field, string>>({ code: "", firstName: "", lastName: "", phone: "", partyName: "" });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [message, setMessage] = useState<{ text: string; login?: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Until hydrated, a submit would fall back to a native GET (leaking the phone number into the URL).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (code) setV((x) => ({ ...x, code: code.toUpperCase() }));
    setHydrated(true);
  }, []);
  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [f]: e.target.value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrors({});
    setMessage(null);
    let res: Response;
    try {
      res = await fetch("/api/auth/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
    } catch {
      setSubmitting(false);
      setMessage({ text: copy.error });
      return;
    }
    if (res.ok) {
      // Came from a treasure hunt code: the welcome questions, then back to the code.
      const next = safeHuntPath(new URLSearchParams(window.location.search).get("next"));
      router.replace(next ? `/welcome?next=${encodeURIComponent(next)}` : "/welcome");
      router.refresh();
      return;
    }
    setSubmitting(false);
    const data = (await res.json().catch(() => null)) as { error?: string; issues?: Record<string, string> } | null;
    const issues = data?.issues ?? {};
    if (issues.loginInstead) return setMessage({ text: copy.loginInstead, login: true });
    const fieldErrors: Partial<Record<Field, string>> = {};
    for (const f of ["code", "firstName", "lastName", "phone", "partyName"] as Field[]) if (issues[f]) fieldErrors[f] = issues[f];
    setErrors(fieldErrors);
    if (!Object.keys(fieldErrors).length) setMessage({ text: res.status === 429 ? copy.tooMany : (data?.error ?? copy.error) });
  }

  const input = (f: Field, label: string, opts: { help?: string; type?: string; className?: string; autoCapitalize?: string } = {}) => (
    <label className="field">
      <span>{label}</span>
      <input
        className={`input ${opts.className ?? ""}`}
        name={f}
        type={opts.type ?? "text"}
        autoComplete="off"
        autoCapitalize={opts.autoCapitalize ?? "words"}
        spellCheck={false}
        value={v[f]}
        onChange={set(f)}
        required
        aria-invalid={errors[f] ? true : undefined}
        aria-describedby={[opts.help ? `join-${f}-help` : "", errors[f] ? `join-${f}-error` : ""].filter(Boolean).join(" ") || undefined}
      />
      {opts.help ? (
        <span id={`join-${f}-help`} className="text-sm text-ink-soft">
          {opts.help}
        </span>
      ) : null}
      {errors[f] ? (
        <span id={`join-${f}-error`} className="error-text">
          {errors[f]}
        </span>
      ) : null}
    </label>
  );

  return (
    <form onSubmit={onSubmit} method="post" noValidate className="grid gap-5" data-testid="join-form" data-hydrated={hydrated ? "true" : undefined}>
      {input("code", copy.code, { className: "uppercase tracking-[0.2em]", autoCapitalize: "characters" })}
      <div className="grid gap-5 sm:grid-cols-2">
        {input("firstName", copy.firstName)}
        {input("lastName", copy.lastName)}
      </div>
      {input("phone", copy.phone, { type: "tel", help: copy.phoneHelp })}
      {input("partyName", copy.partyName, { help: copy.partyNameHelp })}
      {message ? (
        <p role="alert" className="error-text text-center" data-testid="join-message">
          {message.text}
          {message.login ? (
            <>
              {" "}
              <a className="link" href="/login">
                {copy.loginLink}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
      <button type="submit" className="btn btn-gold mt-1 w-full" disabled={submitting || !hydrated}>
        {submitting ? copy.submitting : copy.submit}
      </button>
    </form>
  );
}
