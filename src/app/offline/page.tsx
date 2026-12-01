import type { Metadata } from "next";
import { CityPair, OrnamentRule } from "@/components/ornaments";
import { getSite } from "@/lib/content";

export const metadata: Metadata = { title: "Offline" };

/** Precached by the service worker; shown when a page can't be loaded without a connection. */
export default async function OfflinePage() {
  const site = await getSite();
  return (
    <main id="main" className="grid min-h-dvh place-items-center px-5 text-center">
      <div className="card card-framed max-w-md px-8 py-12">
        <p className="script text-5xl text-gold">{site.couple.displayNames}</p>
        <OrnamentRule motif="heart" className="mt-4" width="max-w-[12rem]" />
        <h1 className="mt-6 text-3xl font-normal">You&rsquo;re offline</h1>
        <p className="mt-3 text-ink-soft italic">
          It looks like the connection dropped — perhaps somewhere over the ocean. Pages you&rsquo;ve opened before are still
          available; this one will load once you&rsquo;re back online.
        </p>
        <a href="/" className="btn btn-outline mt-7">
          Try again
        </a>
        <CityPair className="mt-8" />
      </div>
    </main>
  );
}
