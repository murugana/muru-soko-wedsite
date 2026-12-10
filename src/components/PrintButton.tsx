"use client";

/** "Print" on a print-ready page; hidden in the printout itself. */
export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className="btn btn-gold print:hidden" onClick={() => window.print()} data-testid="print">
      {label}
    </button>
  );
}
