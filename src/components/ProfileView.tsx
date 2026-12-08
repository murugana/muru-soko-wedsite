"use client";

import { useEffect, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { PartyView } from "@/lib/types";
import { ArrivalForm } from "./ArrivalForm";
import { DepartureForm } from "./DepartureForm";
import { MemberCard } from "./PartyManager";

/**
 * /profile ("Your profile"): everything about the guest's own trip in one place, all editable —
 * their answers (the same card as on /party), arrival (the Getting There form), heading back (leave-by time and return
 * flight) and a pointer to their room on the Accommodation page.
 */
export function ProfileView({ initial, ui, timeZone }: { initial: PartyView; ui: Pick<UiCopy, "party" | "profile" | "arrival">; timeZone: string }) {
  const [party, setParty] = useState(initial);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const me = party.members.find((m) => m.you) ?? party.members[0];
  const [stayBefore, stayAfter] = ui.profile.stayNote.split("{page}");
  return (
    <div className="grid gap-8" data-testid="profile" data-hydrated={hydrated ? "true" : undefined}>
      <MemberCard member={me} party={party} copy={ui.party} hydrated={hydrated} onSaved={setParty} />
      <ArrivalForm copy={ui.arrival} timeZone={timeZone} />
      <DepartureForm party={party} copy={ui.profile} timeZone={timeZone} onSaved={setParty} />
      <p className="text-center text-sm text-ink-soft">
        {stayBefore}
        {stayAfter !== undefined ? (
          <>
            <a href="/accommodation" className="link">
              {ui.profile.stayPage}
            </a>
            {stayAfter}
          </>
        ) : null}
      </p>
    </div>
  );
}
