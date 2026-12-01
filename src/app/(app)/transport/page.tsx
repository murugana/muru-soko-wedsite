import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";
import { CoordinatorCard } from "@/components/TransportInfo";
import { getSite } from "@/lib/content";

export const generateMetadata = () => pageMetadata("transport");

export default async function TransportPage() {
  const [page, site] = await Promise.all([loadPage("transport"), getSite()]);
  return <ContentPageView page={page} after={<CoordinatorCard coordinator={site.transportCoordinator} />} />;
}
