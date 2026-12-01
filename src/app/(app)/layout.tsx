import { RefreshOnFocus } from "@/components/RefreshOnFocus";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSite, getUi, listPages } from "@/lib/content";
import { requireGuest } from "@/lib/session";

// Everything behind the gate is per-guest; never prerender it.
export const dynamic = "force-dynamic";

/** Auth gate for every guest page: no session → /login. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const guest = await requireGuest();
  const [site, ui, pages] = await Promise.all([getSite(), getUi(), listPages()]);
  const links = pages.map((p) => ({ href: `/${p.slug}`, label: p.title, summary: p.summary }));
  return (
    <>
      <SiteHeader site={site} links={links} isAdmin={guest.role === "admin"} />
      <main id="main" className="overflow-x-clip">
        {children}
      </main>
      <SiteFooter site={site} ui={ui} />
      <RefreshOnFocus />
    </>
  );
}
