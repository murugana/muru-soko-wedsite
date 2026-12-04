/** Server-only auth gate helpers for pages (layouts and pages render in parallel, so each page re-checks). */
import "server-only";
import { redirect } from "next/navigation";
import type { GuestProfile } from "./types";
import { getCurrentGuest, getSessionGuest } from "@/server/services";

/** The logged-in guest (or the guest an admin is viewing as), or redirect to /login. */
export async function requireGuest(): Promise<GuestProfile> {
  const guest = await getCurrentGuest();
  if (!guest) redirect("/login");
  return guest;
}

/** The logged-in admin; guests (and managers) are sent home, anonymous visitors to /login. */
export async function requireAdmin(): Promise<GuestProfile> {
  const guest = await getSessionGuest();
  if (!guest) redirect("/login");
  if (guest.role !== "admin") redirect("/");
  return guest;
}

/** An admin or a manager (read-only admin, helps with support requests) — who may open /admin; guests are sent home. */
export async function requireStaff(): Promise<GuestProfile> {
  const guest = await getSessionGuest();
  if (!guest) redirect("/login");
  if (guest.role !== "admin" && guest.role !== "manager") redirect("/");
  return guest;
}
