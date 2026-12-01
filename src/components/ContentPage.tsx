import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPage, type ContentPage } from "@/lib/content";
import { Markdown } from "./Markdown";
import { PageBody, PageHeader } from "./SiteChrome";

/**
 * Load a markdown menu page. No session lookup here: the login gate is src/proxy.ts, so pages built only
 * from content/ stay static. Pages that add personal data must call requireGuest() themselves.
 */
export async function loadPage(slug: string): Promise<ContentPage> {
  const page = await getPage(slug);
  if (!page) notFound();
  return page;
}

export async function pageMetadata(slug: string): Promise<Metadata> {
  const page = await getPage(slug);
  return page ? { title: page.title, description: page.summary } : {};
}

/** Standard layout for a markdown menu page; `before`/`after` slot page-specific panels. */
export function ContentPageView({
  page,
  before,
  after,
}: {
  page: ContentPage;
  before?: React.ReactNode;
  after?: React.ReactNode;
}) {
  return (
    <>
      <PageHeader title={page.title} summary={page.summary} />
      <PageBody>
        {before}
        {page.body.trim() ? (
          <section className="card px-6 py-8 sm:px-10 sm:py-10">
            <Markdown>{page.body}</Markdown>
          </section>
        ) : null}
        {after}
      </PageBody>
    </>
  );
}
