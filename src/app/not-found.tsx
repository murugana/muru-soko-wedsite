import Link from "next/link";
import { OrnamentRule } from "@/components/ornaments";

export default function NotFound() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center px-5 text-center">
      <div className="card card-framed max-w-md px-8 py-12">
        <p className="eyebrow">Page not found</p>
        <h1 className="mt-3 text-3xl font-normal">This path leads nowhere</h1>
        <OrnamentRule motif="kolam" className="mt-5" width="max-w-[12rem]" />
        <Link href="/" className="btn btn-outline mt-7">
          Back to the schedule
        </Link>
      </div>
    </main>
  );
}
