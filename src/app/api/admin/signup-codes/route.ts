import { requireAdmin, requireStaff } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { createSignupCode, listSignupCodes } from "@/server/signup-codes";
import { signupCodeCreateSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** Every sign-up code (admins and managers) → `{ codes: SignupCode[] }`. Who joined with each: the guest list's `signupCodeId`. */
export const GET = handle(async (req: Request) => {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;
  return json({ codes: await listSignupCodes() });
});

/** `{ code?, label?, invitations? }` (no code = a random 6-character one) → 201 `{ code: SignupCode }`; 409 taken. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, signupCodeCreateSchema);
  if (!parsed.ok) return parsed.response;
  return json({ code: await createSignupCode(parsed.data, admin.id) }, 201);
});
