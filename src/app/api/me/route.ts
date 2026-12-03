import { getUi } from "@/lib/content";
import { readCookie, requireGuest, resolveViewer, SESSION_COOKIE, VIEW_AS_COOKIE } from "@/server/auth";
import { handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/**
 * The guest whose pages are shown (while an admin is viewing as a guest: that guest), plus `viewer` for the burger
 * menu: "Logged in: <real user>" and, only while viewing as someone, "Viewing as <guest>" (copy: content/ui.json).
 */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const [{ real, viewingAs }, ui] = await Promise.all([
    resolveViewer(readCookie(req, SESSION_COOKIE), readCookie(req, VIEW_AS_COOKIE)),
    getUi(),
  ]);
  const copy = ui.menu ?? { loggedIn: "Logged in: {name}", viewingAs: "Viewing as {name}" };
  return json({
    guest,
    viewer: {
      loggedIn: real ? copy.loggedIn.replace("{name}", fullName(real)) : null,
      viewingAs: viewingAs ? copy.viewingAs.replace("{name}", fullName(viewingAs)) : null,
    },
  });
});
