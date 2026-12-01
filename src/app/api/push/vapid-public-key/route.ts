import { json } from "@/server/http";
import { getVapidPublicKey } from "@/server/push";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return json({ key: getVapidPublicKey() });
}
