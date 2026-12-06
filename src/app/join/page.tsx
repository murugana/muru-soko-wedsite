import type { Metadata } from "next";
import { JoinView } from "@/components/JoinView";
import { getSite, getUi } from "@/lib/content";

export const metadata: Metadata = { title: "Join" };

/** /join: sign up with a code (public; pre-built — the code comes from `?code=` in the browser). */
export default async function JoinPage() {
  const [site, ui] = await Promise.all([getSite(), getUi()]);
  return <JoinView site={site} ui={ui} />;
}
