import { ContentPageView, loadPage, pageMetadata } from "@/components/ContentPage";

export const generateMetadata = () => pageMetadata("travel");

export default async function Page() {
  return <ContentPageView page={await loadPage("travel")} />;
}
