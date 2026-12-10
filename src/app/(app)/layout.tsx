import { AdminViewAs } from "@/components/AdminViewAs";
import { NotifyBanner } from "@/components/NotifyBanner";
import { RefreshOnFocus } from "@/components/RefreshOnFocus";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { getSite, getUi, listPages } from "@/lib/content";

/**
 * Shared chrome for every guest page. Deliberately reads no cookies or database, so pages that don't need
 * personal data can be pre-built and served from the CDN. The login gate is src/proxy.ts; pages that show
 * personal data call requireGuest() themselves (which makes them dynamic). See src/route-policy.json.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [site, ui, pages] = await Promise.all([getSite(), getUi(), listPages()]);
  const links = [
    ...pages.filter((p) => p.menu).map((p) => ({ href: `/${p.slug}`, label: p.title, summary: p.summary })),
    // Your profile (the guest and their party: answers, flights in and out), then Help (support requests): after the content pages, before Notifications.
    { href: "/profile", label: ui.profile.menuLabel, summary: ui.profile.menuSummary },
    { href: "/support", label: ui.support.menuLabel, summary: ui.support.menuSummary },
  ];
  return (
    <>
      <SiteHeader
        site={site}
        links={links}
        huntLink={{ href: "/hunt", label: ui.hunt.menuLabel, summary: ui.hunt.menuSummary }}
      />
      {/* "Turn on notifications" while this device has them off (decided in the browser, so pages stay static). */}
      <NotifyBanner copy={ui.notifyBanner} />
      <main id="main" className="overflow-x-clip">
        {children}
      </main>
      <SiteFooter site={site} ui={ui} />
      {/* Admins only (decided in the browser, so pages stay static): "View as guest", below everything. */}
      <AdminViewAs />
      <RefreshOnFocus />
    </>
  );
}
