"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";

export interface ViewAsOption {
  id: string;
  name: string;
  partyName: string | null;
}

/**
 * "View as guest" (admins only, bottom of every page — `AdminViewAs`): pick a guest and the guest pages (home, travel,
 * accommodation, transport, inbox…) show exactly what they see. Read-only: anything the site would save is refused
 * while viewing. Stop here. `onChange` runs after starting / stopping (the panel reloads who is being viewed).
 */
export function ViewAsGuest({ guests, current, onChange }: { guests: ViewAsOption[]; current: ViewAsOption | null; onChange?: () => void }) {
  const router = useRouter();
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/view-as", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guestId: pick }),
      });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not switch to that guest"));
      setPick("");
      onChange?.();
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/view-as", { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not stop viewing as guest"));
      onChange?.();
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4" data-testid="view-as-guest" data-viewing={current?.id ?? ""}>
      <p className="text-sm text-ink-soft">
        See the site exactly as one guest sees it — their events, dates, rooms, transport and inbox. Nothing can be saved while you&apos;re viewing as someone
        else (their flight, &ldquo;We&apos;ll get there ourselves&rdquo;, notifications). Stop here, at the bottom of any page.
      </p>
      {current ? (
        <div className="flex flex-wrap items-center justify-between gap-3" role="status">
          <p>
            Viewing as <strong>{current.name}</strong>
            {current.partyName ? <span className="text-ink-soft"> ({current.partyName})</span> : null}
          </p>
          <div className="flex gap-2">
            <Link className="btn btn-outline btn-sm" href="/">
              Open their home page
            </Link>
            <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={stop}>
              Stop viewing as guest
            </button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="field min-w-[14rem] flex-1">
          <span>Guest</span>
          <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="View as guest">
            <option value="">Choose a guest…</option>
            {guests.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.partyName ? ` · ${g.partyName}` : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-outline btn-sm" disabled={!pick || busy} onClick={start}>
          View as this guest
        </button>
      </div>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
