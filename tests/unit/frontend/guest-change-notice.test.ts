import { guestChangeNotice } from "@/lib/guest-change-notice";
import ui from "../../../content/ui.json";

const copy = ui.guestChanges;
const none = { added: [], updated: [], removed: [] };

describe("guestChangeNotice (admins + managers: guests added / changed / removed)", () => {
  it("names who did it, the guests and which fields changed — never the values", () => {
    expect(
      guestChangeNotice("Asha Boss", { added: ["Priya Sharma", "Ravi Sharma"], updated: [{ name: "Gita Rao", fields: ["room", "arrivalFlight", "arrivalAt", "phone"] }], removed: [] }, copy),
    ).toEqual({
      title: "Guest list updated",
      body: "Asha Boss added Priya Sharma and Ravi Sharma. Asha Boss updated Gita Rao (room, arrival, phone).",
    });
    expect(guestChangeNotice("Asha Boss", { ...none, removed: ["Olga Other"] }, copy)?.body).toBe("Asha Boss removed Olga Other.");
  });

  it("long lists end with 'and N more'; an unknown actor reads 'An admin'; nothing changed → null", () => {
    const added = ["A a", "B b", "C c", "D d", "E e", "F f", "G g"];
    expect(guestChangeNotice(null, { ...none, added }, copy)?.body).toBe("An admin added A a, B b, C c, D d, E e and 2 more.");
    expect(guestChangeNotice("X", none, copy)).toBeNull();
  });
});
