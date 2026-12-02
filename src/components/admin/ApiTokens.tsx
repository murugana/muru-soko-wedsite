"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { formatDateTimeShort } from "@/lib/time";
import type { ApiTokenRecord } from "@/lib/types";

/**
 * Admin → Test → "API access": create admin API tokens for scripts / Claude (shown once), list and revoke them.
 * A token acts as the admin who created it, on admin API routes only (Authorization: Bearer …).
 */
export function ApiTokens({ tokens, timeZone = "Asia/Kolkata" }: { tokens: ApiTokenRecord[]; timeZone?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    setCopied(false);
    if (!name.trim()) return setError("Give the token a name, e.g. “Claude” or “Guest list script”.");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not create the token"));
      const body = (await res.json()) as { token: ApiTokenRecord; secret: string };
      setCreated({ name: body.token.name, secret: body.secret });
      setName("");
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: ApiTokenRecord) {
    if (!window.confirm(`Revoke “${t.name}”? Anything using it stops working immediately.`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/tokens/${encodeURIComponent(t.id)}`, { method: "DELETE" });
      if (!res.ok) return setError(await apiErrorMessage(res, "Could not revoke the token"));
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    }
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div data-testid="admin-api-tokens" className="grid gap-5">
      <p className="text-ink-soft">
        For scripts and Claude: send <code>Authorization: Bearer &lt;token&gt;</code> to the admin API (for example the guest procedure{" "}
        <code>POST /api/admin/guests/upsert</code>). A token acts as you, only while you are an admin, until it is revoked.
      </p>
      <form onSubmit={onCreate} noValidate data-hydrated={hydrated ? "true" : undefined} className="flex flex-wrap items-end gap-3" aria-label="Create API token">
        <label className="field min-w-0 flex-1">
          <span>Token name</span>
          <input className="input" name="tokenName" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Claude" maxLength={100} />
        </label>
        <button type="submit" className="btn btn-gold" disabled={busy || !hydrated}>
          {busy ? "Creating…" : "Create token"}
        </button>
      </form>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {created ? (
        <div role="status" className="grid gap-2 rounded-sm border border-[var(--line)] p-4">
          <p className="font-semibold">Token “{created.name}” created. Copy it now — it will not be shown again.</p>
          <p className="text-sm text-ink-soft">Anyone with this token can change the guest list and events as you. Keep it secret.</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="field min-w-0 flex-1">
              <span className="sr-only">New API token</span>
              <input data-testid="api-token-secret" className="input font-mono text-sm" readOnly value={created.secret} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <button type="button" className="btn btn-outline btn-sm" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ) : null}
      <ul className="card divide-y divide-[var(--line-soft)]">
        {tokens.length === 0 ? <li className="p-5 text-ink-soft italic">No API tokens yet.</li> : null}
        {tokens.map((t) => (
          <li key={t.id} data-testid="api-token-row" data-revoked={t.revokedAt ? "true" : undefined} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-lg leading-snug">
                {t.name}
                {t.revokedAt ? <span className="chip chip-logistics ml-2 align-middle">Revoked</span> : null}
              </p>
              <p className="text-sm break-all text-ink-soft">
                <code>{t.prefix}…</code>
                {t.owner ? ` · ${t.owner.firstName} ${t.owner.lastName}` : ""}
                {` · created ${formatDateTimeShort(t.createdAt, timeZone)} IST`}
                {` · ${t.lastUsedAt ? `last used ${formatDateTimeShort(t.lastUsedAt, timeZone)} IST` : "never used"}`}
              </p>
            </div>
            {!t.revokedAt ? (
              <button type="button" className="btn btn-ghost btn-sm self-start sm:self-center" onClick={() => revoke(t)} aria-label={`Revoke ${t.name}`}>
                Revoke
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
