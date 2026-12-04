"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ViewAsGuest, type ViewAsOption } from "@/components/admin/ViewAsGuest";

/**
 * "View as guest" for admins, below everything on every page (after the footer). Guests and managers never see it:
 * the page HTML is the same for everyone (pages stay static / CDN-cached); in the browser it shows only when the
 * UI-only `ms_role` cookie says admin, then loads the guest list from GET /api/admin/view-as (admins only).
 */
export function AdminViewAs() {
  const pathname = usePathname();
  const [isAdmin, setIsAdmin] = useState(false);
  const [data, setData] = useState<{ guests: ViewAsOption[]; current: ViewAsOption | null } | null>(null);

  useEffect(() => {
    setIsAdmin(/(?:^|;\s*)ms_role=admin(?:;|$)/.test(document.cookie));
  }, [pathname]);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/view-as", { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } catch {
      // Offline or signed out: leave the panel as it was.
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, pathname, load]);

  if (!isAdmin || !data) return null;
  return (
    <section id="view-as" className="mx-auto max-w-3xl px-4 pb-10 sm:px-6" aria-labelledby="view-as-title" data-testid="admin-view-as">
      <div className="card p-5 sm:p-8">
        <h2 id="view-as-title" className="mb-5 text-2xl">
          View as guest
        </h2>
        <ViewAsGuest guests={data.guests} current={data.current} onChange={load} />
      </div>
    </section>
  );
}
