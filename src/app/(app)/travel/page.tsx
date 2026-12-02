import { ArrivalForm } from "@/components/ArrivalForm";
import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { getSite, getUi } from "@/lib/content";

export const generateMetadata = () => pageMetadata("travel");

/** Pre-built (static): the arrival form loads and saves the guest's details itself via /api/me/arrival. */
export default async function Page() {
  const [page, site, ui] = await Promise.all([loadPage("travel"), getSite(), getUi()]);
  return <ContentPageView page={page} after={<ArrivalForm copy={ui.arrival} timeZone={site.timezone} />} />;
}
