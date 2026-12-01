import { z } from "zod";
import { createTestEvent } from "@/server/admin-tools";
import { requireAdmin } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    startsInMinutes: z.number().int().min(1).max(24 * 60),
    reminderMinutesBefore: z.number().int().min(0).max(24 * 60),
  })
  .refine((v) => v.reminderMinutesBefore <= v.startsInMinutes, {
    message: "The reminder can't be earlier than now",
    path: ["reminderMinutesBefore"],
  });

/** Create an admin-only test event starting soon, with a reminder. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.response;
  return json({ event: await createTestEvent(parsed.data) }, 201);
});
