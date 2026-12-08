"use client";

import { useEffect, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { PartyView } from "@/lib/types";
import { ArrivalForm } from "./ArrivalForm";
import { DepartureForm } from "./DepartureForm";
import { AddMember, MemberCard } from "./PartyManager";

/**
 * /profile ("Your profile"): the guest's own trip and their party's, all editable —
 * their own card (staying at, events, transport), arrival (the Getting There form), heading back (leave-by time and
 * return flight), then everyone else in the party (anyone in the party can answer for anyone), "Add someone to your
 * party", and a pointer to their room on the Accommodation page.
 */
export function ProfileView({ initial, ui, timeZone }: { initial: PartyView; ui: Pick<UiCopy, "party" | "profile" | "arrival">; timeZone: string }) {
  const [party, setParty] = useState(initial);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const me = party.members.find((m) => m.you) ?? party.members[0];
  const others = party.members.filter((m) => m !== me);
  const [stayBefore, stayAfter] = ui.profile.stayNote.split("{page}");
  const card = (m: typeof me) => <MemberCard key={m.guestId} member={m} party={party} copy={ui.party} hydrated={hydrated} onSaved={setParty} />;
  return (
    <div className="grid gap-8" data-testid="profile" data-hydrated={hydrated ? "true" : undefined}>
      {card(me)}
      <ArrivalForm copy={ui.arrival} timeZone={timeZone} />
      <DepartureForm party={party} copy={ui.profile} timeZone={timeZone} onSaved={setParty} />
      {others.length ? (
        <section className="grid gap-8" aria-labelledby="profile-party-title" data-testid="profile-party">
          <h2 id="profile-party-title" className="text-center text-3xl font-normal">
            {ui.profile.partyTitle}
          </h2>
          {others.map(card)}
        </section>
      ) : null}
      <AddMember party={party} copy={ui.party} hydrated={hydrated} onAdded={setParty} />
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
