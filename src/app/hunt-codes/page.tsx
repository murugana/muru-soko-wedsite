import type { Metadata } from "next";
import { HuntQr } from "@/components/HuntQr";
import { OrnamentRule } from "@/components/ornaments";
import { PrintButton } from "@/components/PrintButton";
import { getSite, getUi } from "@/lib/content";
import { requireStaff } from "@/lib/session";
import { getHuntAdminView } from "@/server/hunt";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Treasure hunt codes" };

/**
 * Admin → Hunt → Print codes: one code per page, titled "<couple> · Treasure hunt" with no step number (so a code
 * doesn't give away where it sits in the hunt); the small number in the corner is for whoever hides them.
 * Outside the (app) group so the printout has no site header or menu.
 */
export default async function HuntCodesPage() {
  await requireStaff();
  const [site, ui, hunt] = await Promise.all([getSite(), getUi(), getHuntAdminView()]);
  const title = `${site.couple.displayNames} · ${ui.hunt.printTitle}`;
  return (
    <main id="main" className="mx-auto max-w-2xl px-4 py-8 print:max-w-none print:p-0">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-ink-soft">
          {hunt.steps.length} {hunt.steps.length === 1 ? "code" : "codes"}, one per page. The small number in the corner is the order to hide them in.
        </p>
        <PrintButton label="Print" />
      </div>
      {hunt.steps.map((s) => (
        <section
          key={s.id}
          className="card relative mb-8 flex flex-col items-center px-8 py-14 text-center break-after-page print:mb-0 print:flex print:h-[100vh] print:justify-center print:border-0 print:shadow-none"
          data-testid="hunt-print-sheet"
        >
          <span className="absolute top-4 right-5 text-xs text-ink-soft" data-testid="hunt-print-number">
            {s.position}
          </span>
          <p className="script text-[2.6rem] leading-none text-gold">{site.couple.displayNames}</p>
          <OrnamentRule motif="kolam" className="mt-4" width="max-w-[12rem]" />
          <h1 className="mt-4 text-3xl font-normal">{ui.hunt.printTitle}</h1>
          <HuntQr token={s.token} className="mt-8 w-full max-w-[18rem]" label={title} />
        </section>
      ))}
    </main>
  );
}
