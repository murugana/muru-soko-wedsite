import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginView } from "@/components/LoginView";
import { getSite, getUi } from "@/lib/content";
import { safeHuntPath } from "@/lib/hunt";
import { getHuntSignupCode } from "@/server/hunt";
import { getCurrentGuest } from "@/server/services";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in" };

/**
 * Sign in. `?next=/hunt/<token>` (a treasure hunt code scanned while signed out, see src/proxy.ts): the card says so,
 * offers the hunt's sign-up code to people not on the guest list, and both lead back to the code afterwards.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const raw = (await searchParams).next;
  const next = safeHuntPath(Array.isArray(raw) ? raw[0] : raw);
  if (await getCurrentGuest()) redirect(next ?? "/");
  const [site, ui] = await Promise.all([getSite(), getUi()]);
  let hunt: { next: string; signupHref: string | null } | undefined;
  if (next) {
    const code = await getHuntSignupCode().catch(() => null);
    hunt = { next, signupHref: code ? `/join?code=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}` : null };
  }
  return <LoginView site={site} ui={ui} hunt={hunt} />;
}
