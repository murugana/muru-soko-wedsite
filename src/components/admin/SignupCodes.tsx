"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Invitation } from "@/lib/invitations";
import { joinLink } from "@/lib/signup-codes";
import type { SignupCodeSummary } from "@/lib/types";
import { InvitationPicker } from "./InvitationPicker";
import { useReadOnly } from "./ReadOnly";

const istDate = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: string; issues?: Record<string, string> } | null;
    return Object.values(data?.issues ?? {})[0] ?? data?.error ?? `Failed (${res.status})`;
  } catch {
    return "Couldn't reach the server";
  }
}

/**
 * Admin → Guests → Sign-up codes: make a code (random, or your own) with the invitations joiners get, share its
 * /join link, switch it off, and see who signed up with each code, by party. Managers see it read-only.
 */
export function SignupCodes({ codes, invitations, timeZone }: { codes: SignupCodeSummary[]; invitations: Invitation[]; timeZone: string }) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const [label, setLabel] = useState("");
  const [custom, setCustom] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const labelOf = (key: string) => invitations.find((i) => i.key === key)?.label ?? key;

  async function act(run: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    const err = await run();
    setBusy(false);
    if (err) setError(err);
    else router.refresh();
    return !err;
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await act(() => send("/api/admin/signup-codes", "POST", { label: label || null, invitations: picked, ...(custom.trim() ? { code: custom } : {}) }));
    if (ok) {
      setLabel("");
      setCustom("");
      setPicked([]);
    }
  }

  async function copy(code: string) {
    const link = joinLink(origin, code);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(code);
    } catch {
      window.prompt("Copy this link", link);
    }
  }

  const totalGuests = codes.reduce((n, c) => n + c.guestCount, 0);

  return (
    <section id="signup-codes" className="card min-w-0 scroll-mt-24 p-5 sm:p-8" aria-labelledby="signup-codes-title" data-testid="signup-codes">
      <h2 id="signup-codes-title" className="text-2xl">
        Sign-up codes <span className="text-base text-ink-soft">({codes.length})</span>
      </h2>
      <p className="mt-2 text-sm text-ink-soft">
        Anyone with an active code can add themselves and a new party on the join page — no approval needed. They get the code&apos;s invitations (none =
        reception only) and are asked where they&apos;re staying, which events, transport and their flight. {totalGuests} guest{totalGuests === 1 ? "" : "s"} have signed up
        with a code so far.
      </p>

      {readOnly ? null : (
        <form onSubmit={create} className="mt-5 grid gap-4 border-t border-[var(--line-soft)] pt-5" aria-label="New sign-up code" data-testid="signup-code-new">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field">
              <span>Label (for you)</span>
              <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} placeholder="e.g. Bride's cousins" />
            </label>
            <label className="field">
              <span>Code (optional)</span>
              <input className="input uppercase" value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={24} placeholder="Leave empty for a random one" autoComplete="off" />
            </label>
          </div>
          <InvitationPicker legend="Invitations joiners get" name="signup-code" kind="guest" invitations={invitations} selected={picked} onChange={setPicked} />
          <div>
            <button type="submit" className="btn btn-gold" disabled={busy}>
              Make a sign-up code
            </button>
          </div>
        </form>
      )}
      {error ? (
        <p role="alert" className="error-text mt-3">
          {error}
        </p>
      ) : null}

      {codes.length === 0 ? <p className="mt-5 text-sm text-ink-soft italic">No sign-up codes yet.</p> : null}
      <ul className="mt-5 grid gap-4">
        {[...codes].reverse().map((c) => (
          <li key={c.id} className="rounded border border-[var(--line-soft)] p-4" data-testid="signup-code" data-code={c.code} data-active={c.active ? "true" : "false"}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <span className="font-mono text-lg tracking-[0.15em]" data-testid="signup-code-text">
                  {c.code}
                </span>
                {c.label ? <span className="ml-2 text-ink-soft">{c.label}</span> : null}
                <span className={`chip ml-2 ${c.active ? "chip-wedding" : ""}`}>{c.active ? "Active" : "Off"}</span>
              </p>
              <p className="text-sm text-ink-soft" data-testid="signup-code-count">
                {c.guestCount} guest{c.guestCount === 1 ? "" : "s"} · {c.parties.length} part{c.parties.length === 1 ? "y" : "ies"}
              </p>
            </div>
            <p className="mt-1 text-sm text-ink-soft">
              Invitations: {c.invitations.length ? c.invitations.map(labelOf).join(", ") : "none (reception only)"} · made {istDate(c.createdAt, timeZone)}
            </p>
            <p className="mt-1 text-sm break-all">
              <span className="text-ink-soft">Link: </span>
              <span data-testid="signup-code-link">{origin ? joinLink(origin, c.code) : `/join?code=${c.code}`}</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(c.code)}>
                {copied === c.code ? "Link copied" : "Copy link"}
              </button>
              {readOnly ? null : (
                <>
                  <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => act(() => send(`/api/admin/signup-codes/${c.id}`, "PATCH", { active: !c.active }))}>
                    {c.active ? "Switch off" : "Switch on"}
                  </button>
                  {c.guestCount === 0 ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      onClick={() => window.confirm(`Delete the code ${c.code}?`) && act(() => send(`/api/admin/signup-codes/${c.id}`, "DELETE"))}
                    >
                      Delete
                    </button>
                  ) : null}
                </>
              )}
            </div>
            {c.parties.length ? (
              <details className="mt-3" data-testid="signup-code-guests">
                <summary className="cursor-pointer text-sm font-medium">Who signed up</summary>
                <ul className="mt-2 grid gap-3">
                  {c.parties.map((p) => (
                    <li key={p.name} data-testid="signup-code-party" data-party={p.name}>
                      <p className="font-medium">
                        {p.name} <span className="text-sm font-normal text-ink-soft">({p.members.length})</span>
                      </p>
                      <ul className="mt-1 grid gap-0.5 text-sm">
                        {p.members.map((m) => (
                          <li key={m.id} data-testid="signup-code-member">
                            {m.name}
                            {m.canLogin ? null : <span className="text-ink-soft"> · no login</span>}
                            <span className="text-ink-soft"> · {istDate(m.joinedAt, timeZone)}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
