import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";

export const generateMetadata = () => pageMetadata("activities");

export default async function Page() {
  return <ContentPageView page={await loadPage("activities")} />;
}
