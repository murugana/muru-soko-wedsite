import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginView } from "@/components/LoginView";
import { getSite, getUi } from "@/lib/content";
import { getCurrentGuest } from "@/server/services";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  if (await getCurrentGuest()) redirect("/");
  const [site, ui] = await Promise.all([getSite(), getUi()]);
  return <LoginView site={site} ui={ui} />;
}
