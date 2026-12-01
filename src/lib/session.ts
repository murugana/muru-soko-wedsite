/** Server-only auth gate helpers for pages (layouts and pages render in parallel, so each page re-checks). */
import "server-only";
import { redirect } from "next/navigation";
import type { GuestProfile } from "./types";
import { getCurrentGuest } from "@/server/services";

/** The logged-in guest, or redirect to /login. */
export async function requireGuest(): Promise<GuestProfile> {
  const guest = await getCurrentGuest();
  if (!guest) redirect("/login");
  return guest;
}

/** The logged-in admin; guests are sent home, anonymous visitors to /login. */
export async function requireAdmin(): Promise<GuestProfile> {
  const guest = await requireGuest();
  if (guest.role !== "admin") redirect("/");
  return guest;
}
